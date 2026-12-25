/* Operation TERRAFORM — Hardened GeoTIFF Inspection & CopDEM Extractor
 * Production-hardened with memory, bounds, NoData, CRS/datum, and LE serialization checks.
 */
#include <stdio.h>
#include <stdlib.h>
#include <stdint.h>
#include <string.h>
#include <math.h>
#include <errno.h>
#include <tiffio.h>

#define TIFFTAG_GEOPIXELSCALE   33550
#define TIFFTAG_GEOTIEPOINTS    33922
#define TIFFTAG_GEOKEYDIRECTORY 34735
#define TIFFTAG_GEODOUBLEPARAMS 34736
#define TIFFTAG_GEOASCIIPARAMS  34737
#define TIFFTAG_GDAL_NODATA     42113

#define MAX_RASTER_DIM 65536u

static const TIFFFieldInfo xtiffFieldInfo[] = {
    { TIFFTAG_GEOPIXELSCALE, -1, -1, TIFF_DOUBLE, FIELD_CUSTOM, 1, 1, "GeoPixelScale" },
    { TIFFTAG_GEOTIEPOINTS, -1, -1, TIFF_DOUBLE, FIELD_CUSTOM, 1, 1, "GeoTiePoints" },
    { TIFFTAG_GEOKEYDIRECTORY, -1, -1, TIFF_SHORT, FIELD_CUSTOM, 1, 1, "GeoKeyDirectory" },
    { TIFFTAG_GEODOUBLEPARAMS, -1, -1, TIFF_DOUBLE, FIELD_CUSTOM, 1, 1, "GeoDoubleParams" },
    { TIFFTAG_GEOASCIIPARAMS, -1, -1, TIFF_ASCII, FIELD_CUSTOM, 0, 0, "GeoAsciiParams" },
    { TIFFTAG_GDAL_NODATA, -1, -1, TIFF_ASCII, FIELD_CUSTOM, 0, 0, "GDALNoData" }
};

static void registerGeoTags(TIFF *tif) {
    TIFFMergeFieldInfo(tif, xtiffFieldInfo, (uint32_t)(sizeof(xtiffFieldInfo) / sizeof(xtiffFieldInfo[0])));
}

typedef struct {
    uint32_t w, h, tw, th;
    uint16_t bps, spp, fmt, comp;
    double scaleX, scaleY;
    double tieI, tieJ, tieX, tieY;
    uint16_t rasterType; // 1 = PixelIsArea, 2 = PixelIsPoint
    uint16_t geoCrs;     // GeoKey 2048 (4326 = WGS84)
    uint16_t vertCrs;    // GeoKey 4096 (5773 = EGM2008)
    int hasGeoTransform;
    int hasNoData;
    double noDataVal;
    float *f32;
    uint8_t *u8;
    uint16_t *u16;
} Raster;

static void free_raster(Raster *r) {
    if (!r) return;
    free(r->f32); r->f32 = NULL;
    free(r->u8);  r->u8  = NULL;
    free(r->u16); r->u16 = NULL;
}

static int safe_mul_size(size_t a, size_t b, size_t *out) {
    if (a == 0 || b == 0) { *out = 0; return 0; }
    if (a > SIZE_MAX / b) return -1;
    *out = a * b;
    return 0;
}

static int is_nodata_f(const Raster *r, float v) {
    if (!isfinite(v)) return 1;
    if (r->hasNoData && fabs((double)v - r->noDataVal) <= 1e-3) return 1;
    return 0;
}

static int write_u16_le_array(const char *path, const uint16_t *arr, size_t count) {
    FILE *fp = fopen(path, "wb");
    if (!fp) {
        fprintf(stderr, "Failed to open output %s: %s\n", path, strerror(errno));
        return -1;
    }
    size_t chunk = 65536;
    uint8_t *buf = (uint8_t *)malloc(chunk * 2);
    if (!buf) { fclose(fp); return -1; }
    size_t off = 0;
    int rc = 0;
    while (off < count) {
        size_t n = count - off;
        if (n > chunk) n = chunk;
        for (size_t i = 0; i < n; i++) {
            uint16_t v = arr[off + i];
            buf[i * 2 + 0] = (uint8_t)(v & 0xffu);
            buf[i * 2 + 1] = (uint8_t)((v >> 8) & 0xffu);
        }
        if (fwrite(buf, 2, n, fp) != n) {
            fprintf(stderr, "Short write to %s\n", path);
            rc = -1;
            break;
        }
        off += n;
    }
    free(buf);
    if (fclose(fp) != 0) rc = -1;
    return rc;
}

static int write_f32_le_array(const char *path, const float *arr, size_t count) {
    FILE *fp = fopen(path, "wb");
    if (!fp) {
        fprintf(stderr, "Failed to open output %s: %s\n", path, strerror(errno));
        return -1;
    }
    size_t chunk = 65536;
    uint8_t *buf = (uint8_t *)malloc(chunk * 4);
    if (!buf) { fclose(fp); return -1; }
    size_t off = 0;
    int rc = 0;
    while (off < count) {
        size_t n = count - off;
        if (n > chunk) n = chunk;
        for (size_t i = 0; i < n; i++) {
            uint32_t bits = 0;
            memcpy(&bits, &arr[off + i], sizeof(bits));
            buf[i * 4 + 0] = (uint8_t)(bits & 0xffu);
            buf[i * 4 + 1] = (uint8_t)((bits >> 8) & 0xffu);
            buf[i * 4 + 2] = (uint8_t)((bits >> 16) & 0xffu);
            buf[i * 4 + 3] = (uint8_t)((bits >> 24) & 0xffu);
        }
        if (fwrite(buf, 4, n, fp) != n) {
            fprintf(stderr, "Short write to %s\n", path);
            rc = -1;
            break;
        }
        off += n;
    }
    free(buf);
    if (fclose(fp) != 0) rc = -1;
    return rc;
}

static int load_raster(const char *path, Raster *r, int mode /* 0=f32, 1=u8, 2=u16, -1=inspect only */) {
    memset(r, 0, sizeof(*r));
    TIFF *tif = TIFFOpen(path, "r");
    if (!tif) { fprintf(stderr, "Failed to open %s\n", path); return -1; }
    registerGeoTags(tif);

    if (!TIFFGetField(tif, TIFFTAG_IMAGEWIDTH, &r->w) ||
        !TIFFGetField(tif, TIFFTAG_IMAGELENGTH, &r->h) ||
        r->w == 0 || r->h == 0 || r->w > MAX_RASTER_DIM || r->h > MAX_RASTER_DIM) {
        fprintf(stderr, "Invalid or oversized raster dimensions in %s (%ux%u)\n", path, r->w, r->h);
        TIFFClose(tif);
        return -1;
    }

    TIFFGetFieldDefaulted(tif, TIFFTAG_BITSPERSAMPLE, &r->bps);
    TIFFGetFieldDefaulted(tif, TIFFTAG_SAMPLESPERPIXEL, &r->spp);
    TIFFGetFieldDefaulted(tif, TIFFTAG_SAMPLEFORMAT, &r->fmt);
    TIFFGetFieldDefaulted(tif, TIFFTAG_COMPRESSION, &r->comp);
    if (!TIFFIsTiled(tif)) {
        r->tw = r->w;
        TIFFGetFieldDefaulted(tif, TIFFTAG_ROWSPERSTRIP, &r->th);
    } else {
        if (!TIFFGetField(tif, TIFFTAG_TILEWIDTH, &r->tw) ||
            !TIFFGetField(tif, TIFFTAG_TILELENGTH, &r->th) ||
            r->tw == 0 || r->th == 0) {
            fprintf(stderr, "Missing tile dimensions in %s\n", path);
            TIFFClose(tif);
            return -1;
        }
    }

    uint32_t nScale = 0; double *scales = NULL;
    uint32_t nTie = 0; double *ties = NULL;
    if (TIFFGetField(tif, TIFFTAG_GEOPIXELSCALE, &nScale, &scales) && nScale >= 2 &&
        TIFFGetField(tif, TIFFTAG_GEOTIEPOINTS, &nTie, &ties) && nTie >= 6 &&
        isfinite(scales[0]) && isfinite(scales[1]) && scales[0] > 0.0 && scales[1] > 0.0) {
        r->scaleX = scales[0];
        r->scaleY = scales[1];
        r->tieI = ties[0]; r->tieJ = ties[1];
        r->tieX = ties[3]; r->tieY = ties[4];
        r->hasGeoTransform = 1;
    }

    char *noDataStr = NULL;
    if (TIFFGetField(tif, TIFFTAG_GDAL_NODATA, &noDataStr) && noDataStr && noDataStr[0]) {
        char *endp = NULL;
        double v = strtod(noDataStr, &endp);
        if (endp != noDataStr && isfinite(v)) {
            r->hasNoData = 1;
            r->noDataVal = v;
        }
    }

    uint32_t nKeys = 0; uint16_t *keys = NULL;
    r->rasterType = 1;
    if (TIFFGetField(tif, TIFFTAG_GEOKEYDIRECTORY, &nKeys, &keys) && nKeys >= 4) {
        uint16_t count = keys[3];
        for (uint16_t k = 0; k < count && (4u + (uint32_t)k * 4u + 3u) < nKeys; k++) {
            uint16_t keyId = keys[4 + k * 4];
            uint16_t tiffTagLoc = keys[4 + k * 4 + 1];
            uint16_t val = keys[4 + k * 4 + 3];
            if (tiffTagLoc == 0) {
                if (keyId == 1025) r->rasterType = val;
                else if (keyId == 2048) r->geoCrs = val;
                else if (keyId == 4096) r->vertCrs = val;
            }
        }
    }

    if (mode == -1) {
        printf("File: %s\n  Size: %ux%u (tile %ux%u, tiled=%d) bps=%u spp=%u fmt=%u comp=%u\n",
               path, r->w, r->h, r->tw, r->th, TIFFIsTiled(tif), r->bps, r->spp, r->fmt, r->comp);
        printf("  Tie(i=%.3f, j=%.3f -> x=%.8f, y=%.8f) Scale(%.12f, %.12f) RasterType=%u (%s) GeoCRS=%u VertCRS=%u NoData=%s(%.3f)\n",
               r->tieI, r->tieJ, r->tieX, r->tieY, r->scaleX, r->scaleY, r->rasterType,
               r->rasterType == 2 ? "PixelIsPoint" : "PixelIsArea",
               r->geoCrs, r->vertCrs, r->hasNoData ? "yes" : "no", r->noDataVal);
        TIFFClose(tif);
        return 0;
    }

    if (!r->hasGeoTransform) {
        fprintf(stderr, "Missing valid GeoPixelScale/GeoTiePoints in %s\n", path);
        TIFFClose(tif);
        return -1;
    }
    if (r->geoCrs != 0 && r->geoCrs != 4326) {
        fprintf(stderr, "Unsupported GeographicTypeGeoKey=%u (expected 4326 WGS84) in %s\n", r->geoCrs, path);
        TIFFClose(tif);
        return -1;
    }
    if (r->vertCrs != 0 && r->vertCrs != 5773) {
        fprintf(stderr, "Unsupported VerticalCSTypeGeoKey=%u (expected 5773 EGM2008) in %s\n", r->vertCrs, path);
        TIFFClose(tif);
        return -1;
    }
    if (r->spp != 1) {
        fprintf(stderr, "Expected single-band raster (spp=1, got %u) in %s\n", r->spp, path);
        TIFFClose(tif);
        return -1;
    }

    size_t npix = 0, elemBytes = (mode == 0) ? sizeof(float) : (mode == 1 ? 1 : sizeof(uint16_t));
    size_t totalBytes = 0;
    if (safe_mul_size((size_t)r->w, (size_t)r->h, &npix) != 0 ||
        safe_mul_size(npix, elemBytes, &totalBytes) != 0) {
        fprintf(stderr, "Allocation size overflow for %s\n", path);
        TIFFClose(tif);
        return -1;
    }

    if (mode == 0) {
        if (r->fmt != 3 || r->bps != 32) {
            fprintf(stderr, "Expected float32 GeoTIFF (fmt=3, bps=32) in %s\n", path);
            TIFFClose(tif); return -1;
        }
        r->f32 = (float *)malloc(totalBytes);
        if (!r->f32) { fprintf(stderr, "Out of memory allocating %zu bytes\n", totalBytes); TIFFClose(tif); return -1; }
    } else if (mode == 1) {
        if (r->bps != 8) {
            fprintf(stderr, "Expected uint8 GeoTIFF (bps=8) in %s\n", path);
            TIFFClose(tif); return -1;
        }
        r->u8 = (uint8_t *)malloc(totalBytes);
        if (!r->u8) { fprintf(stderr, "Out of memory allocating %zu bytes\n", totalBytes); TIFFClose(tif); return -1; }
    } else if (mode == 2) {
        if (r->bps != 16) {
            fprintf(stderr, "Expected uint16 GeoTIFF (bps=16) in %s\n", path);
            TIFFClose(tif); return -1;
        }
        r->u16 = (uint16_t *)malloc(totalBytes);
        if (!r->u16) { fprintf(stderr, "Out of memory allocating %zu bytes\n", totalBytes); TIFFClose(tif); return -1; }
    } else {
        TIFFClose(tif);
        return -1;
    }

    if (TIFFIsTiled(tif)) {
        tsize_t tileBytes = TIFFTileSize(tif);
        if (tileBytes <= 0) { free_raster(r); TIFFClose(tif); return -1; }
        void *buf = _TIFFmalloc(tileBytes);
        if (!buf) { free_raster(r); TIFFClose(tif); return -1; }
        for (uint32_t y = 0; y < r->h; y += r->th) {
            for (uint32_t x = 0; x < r->w; x += r->tw) {
                if (TIFFReadTile(tif, buf, x, y, 0, 0) < 0) {
                    fprintf(stderr, "Tile read error at %u,%u in %s\n", x, y, path);
                    _TIFFfree(buf); free_raster(r); TIFFClose(tif); return -1;
                }
                uint32_t maxJ = (y + r->th > r->h) ? (r->h - y) : r->th;
                uint32_t maxI = (x + r->tw > r->w) ? (r->w - x) : r->tw;
                for (uint32_t j = 0; j < maxJ; j++) {
                    size_t dstOff = (size_t)(y + j) * r->w + x;
                    size_t srcOff = (size_t)j * r->tw;
                    if (mode == 0) memcpy(r->f32 + dstOff, ((const float *)buf) + srcOff, maxI * sizeof(float));
                    else if (mode == 1) memcpy(r->u8 + dstOff, ((const uint8_t *)buf) + srcOff, maxI);
                    else memcpy(r->u16 + dstOff, ((const uint16_t *)buf) + srcOff, maxI * sizeof(uint16_t));
                }
            }
        }
        _TIFFfree(buf);
    } else {
        tsize_t lineBytes = TIFFScanlineSize(tif);
        if (lineBytes <= 0) { free_raster(r); TIFFClose(tif); return -1; }
        void *buf = _TIFFmalloc(lineBytes);
        if (!buf) { free_raster(r); TIFFClose(tif); return -1; }
        for (uint32_t y = 0; y < r->h; y++) {
            if (TIFFReadScanline(tif, buf, y, 0) < 0) {
                fprintf(stderr, "Scanline read error at %u in %s\n", y, path);
                _TIFFfree(buf); free_raster(r); TIFFClose(tif); return -1;
            }
            size_t dstOff = (size_t)y * r->w;
            if (mode == 0) memcpy(r->f32 + dstOff, buf, (size_t)r->w * sizeof(float));
            else if (mode == 1) memcpy(r->u8 + dstOff, buf, r->w);
            else memcpy(r->u16 + dstOff, buf, (size_t)r->w * sizeof(uint16_t));
        }
        _TIFFfree(buf);
    }

    TIFFClose(tif);
    return 0;
}

static float sample_copdem(const Raster *tiles, int nTiles, double lon, double lat) {
    for (int pass = 0; pass < 2; pass++) {
        double pad = pass == 0 ? 0.5 : 1.1;
        for (int t = 0; t < nTiles; t++) {
            const Raster *r = &tiles[t];
            double off = (r->rasterType == 1) ? 0.5 : 0.0;
            double fx = (lon - r->tieX) / r->scaleX + r->tieI - off;
            double fy = (r->tieY - lat) / r->scaleY + r->tieJ - off;
            if (fx >= -pad && fx <= (r->w - 1) + pad && fy >= -pad && fy <= (r->h - 1) + pad) {
                if (fx < 0.0) fx = 0.0;
                if (fx > (double)(r->w - 1)) fx = (double)(r->w - 1);
                if (fy < 0.0) fy = 0.0;
                if (fy > (double)(r->h - 1)) fy = (double)(r->h - 1);
                uint32_t x0 = (uint32_t)floor(fx);
                uint32_t y0 = (uint32_t)floor(fy);
                uint32_t x1 = (x0 + 1 < r->w) ? x0 + 1 : x0;
                uint32_t y1 = (y0 + 1 < r->h) ? y0 + 1 : y0;
                double wx = fx - x0, wy = fy - y0;
                float v00 = r->f32[(size_t)y0 * r->w + x0];
                float v10 = r->f32[(size_t)y0 * r->w + x1];
                float v01 = r->f32[(size_t)y1 * r->w + x0];
                float v11 = r->f32[(size_t)y1 * r->w + x1];
                if (is_nodata_f(r, v00) || is_nodata_f(r, v10) || is_nodata_f(r, v01) || is_nodata_f(r, v11)) {
                    return NAN;
                }
                return (float)((v00 * (1.0 - wx) + v10 * wx) * (1.0 - wy) +
                               (v01 * (1.0 - wx) + v11 * wx) * wy);
            }
        }
    }
    return NAN;
}

typedef struct {
    double west, east, south, north;
    uint32_t nx1s, ny1s;
    uint32_t nx21, ny21;
    double skirtWest, skirtEast;
    uint32_t skirtNx, skirtNy;
    double offsetM, scaleM;
    const char *tilesCsv;
} ExtractOpts;

static int parse_tile_list(const char *csv, char tileNames[32][64], int *outCount) {
    int count = 0;
    if (!csv || !csv[0]) {
        const char *defaults[4] = { "N42_E076.tif", "N42_E077.tif", "N43_E076.tif", "N43_E077.tif" };
        for (int i = 0; i < 4; i++) {
            snprintf(tileNames[i], 64, "%s", defaults[i]);
        }
        *outCount = 4;
        return 0;
    }
    const char *p = csv;
    while (*p) {
        if (count >= 32) {
            fprintf(stderr, "Too many CopDEM tiles (max 32)\n");
            return -1;
        }
        const char *comma = strchr(p, ',');
        size_t len = comma ? (size_t)(comma - p) : strlen(p);
        if (len > 0 && len < 64) {
            memcpy(tileNames[count], p, len);
            tileNames[count][len] = '\0';
            count++;
        } else if (len >= 64) {
            fprintf(stderr, "Tile filename too long\n");
            return -1;
        }
        if (!comma) break;
        p = comma + 1;
    }
    if (count == 0) {
        fprintf(stderr, "Empty --tiles list\n");
        return -1;
    }
    *outCount = count;
    return 0;
}

static int cmd_extract_copdem(const char *rawDir, const char *outDir, const ExtractOpts *opts) {
    char tileNames[32][64];
    int nTiles = 0;
    if (parse_tile_list(opts->tilesCsv, tileNames, &nTiles) != 0) return 1;

    Raster tiles[32];
    memset(tiles, 0, sizeof(tiles));
    char path[1024];
    for (int i = 0; i < nTiles; i++) {
        snprintf(path, sizeof(path), "%s/%s", rawDir, tileNames[i]);
        if (load_raster(path, &tiles[i], 0) != 0) {
            for (int k = 0; k < nTiles; k++) free_raster(&tiles[k]);
            return 1;
        }
    }

    const uint32_t nx = opts->nx1s, ny = opts->ny1s;
    const double west = opts->west, east = opts->east, south = opts->south, north = opts->north;
    const double offset_m = opts->offsetM, scale_m = opts->scaleM;
    const double maxEncodable = offset_m + 65535.0 * scale_m;

    if (nx < 2 || ny < 2 || opts->nx21 < 2 || opts->ny21 < 2 || opts->skirtNx < 2 || opts->skirtNy < 2) {
        fprintf(stderr, "Invalid DEM grid dimensions\n");
        for (int k = 0; k < nTiles; k++) free_raster(&tiles[k]);
        return 1;
    }

    float *f32 = (float *)malloc((size_t)nx * ny * sizeof(float));
    uint16_t *u16 = (uint16_t *)malloc((size_t)nx * ny * sizeof(uint16_t));
    if (!f32 || !u16) {
        free(f32); free(u16);
        for (int k = 0; k < nTiles; k++) free_raster(&tiles[k]);
        fprintf(stderr, "Out of memory allocating AOI DEM buffers\n");
        return 1;
    }

    double minH = 1e9, maxH = -1e9, maxErr = 0.0;
    uint32_t maxI = 0, maxJ = 0;
    uint64_t clippedHi = 0;

    for (uint32_t j = 0; j < ny; j++) {
        double lat = north - (double)j / (ny - 1) * (north - south);
        for (uint32_t i = 0; i < nx; i++) {
            double lon = west + (double)i / (nx - 1) * (east - west);
            float h = sample_copdem(tiles, nTiles, lon, lat);
            if (!isfinite(h) || h < -100.0f || h > 9000.0f) {
                fprintf(stderr, "Invalid/NoData elevation %.3f at (%.6f, %.6f)\n", h, lon, lat);
                free(f32); free(u16);
                for (int k = 0; k < nTiles; k++) free_raster(&tiles[k]);
                return 1;
            }
            size_t idx = (size_t)j * nx + i;
            f32[idx] = h;
            long q = lround((h - offset_m) / scale_m);
            if (q < 0) q = 0;
            if (q > 65535) { q = 65535; clippedHi++; }
            u16[idx] = (uint16_t)q;
            double hq = offset_m + q * scale_m;
            double err = fabs(hq - h);
            if (err > maxErr) maxErr = err;
            if (h < minH) minH = h;
            if (h > maxH) { maxH = h; maxI = i; maxJ = j; }
        }
    }

    if (clippedHi > 0) {
        fprintf(stderr, "WARNING: %llu samples exceeded uint16 ceiling %.1f m (max=%.2f m); adjust --offset-m/--scale-m\n",
                (unsigned long long)clippedHi, maxEncodable, maxH);
    }

    double maxLon = west + (double)maxI / (nx - 1) * (east - west);
    double maxLat = north - (double)maxJ / (ny - 1) * (north - south);
    double refLon = (77.34139 >= west && 77.34139 <= east && 43.11778 >= south && 43.11778 <= north)
        ? 77.34139 : 0.5 * (west + east);
    double refLat = (77.34139 >= west && 77.34139 <= east && 43.11778 >= south && 43.11778 <= north)
        ? 43.11778 : 0.5 * (south + north);
    float hRef = sample_copdem(tiles, nTiles, refLon, refLat);
    printf("AOI DEM (%ux%u, %.4f..%.4f E x %.4f..%.4f N, %d tiles): min=%.3f m, max=%.3f m at (%.6f E, %.6f N), ref(%.4f,%.4f)=%.3f m, maxQuantErr=%.4f m\n",
           nx, ny, west, east, south, north, nTiles, minH, maxH, maxLon, maxLat, refLon, refLat, hRef, maxErr);

    snprintf(path, sizeof(path), "%s/heights-1arcsec-01m.bin", outDir);
    if (write_u16_le_array(path, u16, (size_t)nx * ny) != 0) {
        free(f32); free(u16);
        for (int k = 0; k < nTiles; k++) free_raster(&tiles[k]);
        return 1;
    }
    snprintf(path, sizeof(path), "%s/heights-1arcsec-f32.bin", outDir);
    if (write_f32_le_array(path, f32, (size_t)nx * ny) != 0) {
        free(f32); free(u16);
        for (int k = 0; k < nTiles; k++) free_raster(&tiles[k]);
        return 1;
    }

    const uint32_t lx = opts->nx21, ly = opts->ny21;
    uint16_t *legacy = (uint16_t *)malloc((size_t)lx * ly * sizeof(uint16_t));
    if (!legacy) {
        free(f32); free(u16);
        for (int k = 0; k < nTiles; k++) free_raster(&tiles[k]);
        fprintf(stderr, "Out of memory allocating legacy heights.bin buffer\n");
        return 1;
    }
    for (uint32_t j = 0; j < ly; j++) {
        double fy = ((double)j / (ly - 1)) * (ny - 1);
        uint32_t y0 = (uint32_t)floor(fy);
        if (y0 >= ny - 1) y0 = ny - 2;
        double wy = fy - y0;
        for (uint32_t i = 0; i < lx; i++) {
            double fx = ((double)i / (lx - 1)) * (nx - 1);
            uint32_t x0 = (uint32_t)floor(fx);
            if (x0 >= nx - 1) x0 = nx - 2;
            double wx = fx - x0;
            double h00 = f32[(size_t)y0 * nx + x0];
            double h10 = f32[(size_t)y0 * nx + x0 + 1];
            double h01 = f32[(size_t)(y0 + 1) * nx + x0];
            double h11 = f32[(size_t)(y0 + 1) * nx + x0 + 1];
            double h = (h00 * (1.0 - wx) + h10 * wx) * (1.0 - wy) +
                       (h01 * (1.0 - wx) + h11 * wx) * wy;
            long q = lround(h);
            if (q < 0) q = 0;
            if (q > 65535) q = 65535;
            legacy[(size_t)j * lx + i] = (uint16_t)q;
        }
    }
    snprintf(path, sizeof(path), "%s/heights.bin", outDir);
    if (write_u16_le_array(path, legacy, (size_t)lx * ly) != 0) {
        free(legacy); free(f32); free(u16);
        for (int k = 0; k < nTiles; k++) free_raster(&tiles[k]);
        return 1;
    }
    printf("Legacy heights.bin (%ux%u, uint16 LE metres): bytes=%zu\n", lx, ly, (size_t)lx * ly * 2);
    free(legacy);

    const uint32_t sx = opts->skirtNx, sy = opts->skirtNy;
    const double sWest = opts->skirtWest, sEast = opts->skirtEast;
    uint16_t *skirt = (uint16_t *)malloc((size_t)sx * sy * sizeof(uint16_t));
    if (!skirt) {
        free(f32); free(u16);
        for (int k = 0; k < nTiles; k++) free_raster(&tiles[k]);
        return 1;
    }
    double sMin = 1e9, sMax = -1e9;
    for (uint32_t j = 0; j < sy; j++) {
        double lat = north - (double)j / (sy - 1) * (north - south);
        for (uint32_t i = 0; i < sx; i++) {
            double lon = sWest + (double)i / (sx - 1) * (sEast - sWest);
            float h = sample_copdem(tiles, nTiles, lon, lat);
            if (!isfinite(h) || h < -100.0f || h > 9000.0f) {
                fprintf(stderr, "Invalid/NoData skirt elevation %.3f at (%.6f, %.6f)\n", h, lon, lat);
                free(skirt); free(f32); free(u16);
                for (int k = 0; k < nTiles; k++) free_raster(&tiles[k]);
                return 1;
            }
            long q = lround((h - offset_m) / scale_m);
            if (q < 0) q = 0;
            if (q > 65535) q = 65535;
            skirt[(size_t)j * sx + i] = (uint16_t)q;
            if (h < sMin) sMin = h;
            if (h > sMax) sMax = h;
        }
    }
    printf("East Horizon Skirt (%ux%u, %.3f..%.3f E): min=%.2f m, max=%.2f m, bytes=%zu\n",
           sx, sy, sWest, sEast, sMin, sMax, (size_t)sx * sy * 2);
    snprintf(path, sizeof(path), "%s/horizon-east-15km.bin", outDir);
    int rc = write_u16_le_array(path, skirt, (size_t)sx * sy);

    free(skirt); free(f32); free(u16);
    for (int i = 0; i < nTiles; i++) free_raster(&tiles[i]);
    return rc == 0 ? 0 : 1;
}

int main(int argc, char **argv) {
    if (argc < 3) {
        fprintf(stderr, "Usage:\n  %s inspect <file.tif>\n  %s extract-copdem <raw_dir> <out_dir> [--west W --east E --south S --north N --nx1s X --ny1s Y --nx21 X --ny21 Y --skirt-west W --skirt-east E --skirt-nx X --skirt-ny Y --offset-m O --scale-m S --tiles t1,t2,...]\n", argv[0], argv[0]);
        return 1;
    }
    if (strcmp(argv[1], "inspect") == 0) {
        Raster r;
        return load_raster(argv[2], &r, -1) != 0 ? 1 : 0;
    } else if (strcmp(argv[1], "extract-copdem") == 0 && argc >= 4) {
        ExtractOpts opts = {
            .west = 76.50, .east = 77.60, .south = 42.75, .north = 43.35,
            .nx1s = 2641, .ny1s = 1441,
            .nx21 = 1281, .ny21 = 1025,
            .skirtWest = 77.60, .skirtEast = 77.785,
            .skirtNx = 223, .skirtNy = 457,
            .offsetM = 600.0, .scaleM = 0.1,
            .tilesCsv = NULL,
        };
        for (int i = 4; i < argc; i++) {
            if (i + 1 >= argc) {
                fprintf(stderr, "Missing value for option %s\n", argv[i]);
                return 1;
            }
            if (strcmp(argv[i], "--west") == 0) opts.west = strtod(argv[++i], NULL);
            else if (strcmp(argv[i], "--east") == 0) opts.east = strtod(argv[++i], NULL);
            else if (strcmp(argv[i], "--south") == 0) opts.south = strtod(argv[++i], NULL);
            else if (strcmp(argv[i], "--north") == 0) opts.north = strtod(argv[++i], NULL);
            else if (strcmp(argv[i], "--nx1s") == 0) opts.nx1s = (uint32_t)strtoul(argv[++i], NULL, 10);
            else if (strcmp(argv[i], "--ny1s") == 0) opts.ny1s = (uint32_t)strtoul(argv[++i], NULL, 10);
            else if (strcmp(argv[i], "--nx21") == 0) opts.nx21 = (uint32_t)strtoul(argv[++i], NULL, 10);
            else if (strcmp(argv[i], "--ny21") == 0) opts.ny21 = (uint32_t)strtoul(argv[++i], NULL, 10);
            else if (strcmp(argv[i], "--skirt-west") == 0) opts.skirtWest = strtod(argv[++i], NULL);
            else if (strcmp(argv[i], "--skirt-east") == 0) opts.skirtEast = strtod(argv[++i], NULL);
            else if (strcmp(argv[i], "--skirt-nx") == 0) opts.skirtNx = (uint32_t)strtoul(argv[++i], NULL, 10);
            else if (strcmp(argv[i], "--skirt-ny") == 0) opts.skirtNy = (uint32_t)strtoul(argv[++i], NULL, 10);
            else if (strcmp(argv[i], "--offset-m") == 0) opts.offsetM = strtod(argv[++i], NULL);
            else if (strcmp(argv[i], "--scale-m") == 0) opts.scaleM = strtod(argv[++i], NULL);
            else if (strcmp(argv[i], "--tiles") == 0) opts.tilesCsv = argv[++i];
            else {
                fprintf(stderr, "Unknown option %s\n", argv[i]);
                return 1;
            }
        }
        return cmd_extract_copdem(argv[2], argv[3], &opts);
    }
    fprintf(stderr, "Unknown command or missing arguments\n");
    return 1;
}
