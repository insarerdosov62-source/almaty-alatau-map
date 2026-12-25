/* Operation TERRAFORM — Hardened Terrain Lighting, WorldCover & Biome Generator
 * Production-hardened with strict allocation/fread/PNG error checks, dynamic GeoTIFF tags,
 * overflow-safe int64_t tile indexing, exact WGS84 metric constants, and configurable BOA offset.
 */
#include <stdio.h>
#include <stdlib.h>
#include <stdint.h>
#include <string.h>
#include <math.h>
#include <errno.h>
#include <sys/stat.h>
#include <tiffio.h>
#include <png.h>

static double AOI_WEST  = 76.50;
static double AOI_EAST  = 77.60;
static double AOI_SOUTH = 42.75;
static double AOI_NORTH = 43.35;

static int DEM_W = 2641;
static int DEM_H = 1441;

#define TIFFTAG_GEOPIXELSCALE   33550
#define TIFFTAG_GEOTIEPOINTS    33922
#define TIFFTAG_GEOKEYDIRECTORY 34735
#define TIFFTAG_GDAL_NODATA     42113

static const TIFFFieldInfo wcFieldInfo[] = {
    { TIFFTAG_GEOPIXELSCALE, -1, -1, TIFF_DOUBLE, FIELD_CUSTOM, 1, 1, "GeoPixelScale" },
    { TIFFTAG_GEOTIEPOINTS, -1, -1, TIFF_DOUBLE, FIELD_CUSTOM, 1, 1, "GeoTiePoints" },
    { TIFFTAG_GEOKEYDIRECTORY, -1, -1, TIFF_SHORT, FIELD_CUSTOM, 1, 1, "GeoKeyDirectory" },
    { TIFFTAG_GDAL_NODATA, -1, -1, TIFF_ASCII, FIELD_CUSTOM, 0, 0, "GDALNoData" }
};

static double world_width_m(void) {
    return (AOI_EAST - AOI_WEST) * 111320.0 * cos(((AOI_NORTH + AOI_SOUTH) * M_PI) / 360.0);
}

static double world_depth_m(void) {
    return (AOI_NORTH - AOI_SOUTH) * 111195.0;
}

static int read_exact_file(const char *path, void *dst, size_t expectedBytes) {
    FILE *fp = fopen(path, "rb");
    if (!fp) {
        fprintf(stderr, "Missing input %s: %s\n", path, strerror(errno));
        return -1;
    }
    struct stat st;
    if (fstat(fileno(fp), &st) != 0 || (uint64_t)st.st_size != (uint64_t)expectedBytes) {
        fprintf(stderr, "Size mismatch on %s: got %lld, expected %zu\n",
                path, (long long)st.st_size, expectedBytes);
        fclose(fp);
        return -1;
    }
    size_t got = fread(dst, 1, expectedBytes, fp);
    fclose(fp);
    if (got != expectedBytes) {
        fprintf(stderr, "Short read on %s: got %zu of %zu\n", path, got, expectedBytes);
        return -1;
    }
    return 0;
}

static int write_exact_file(const char *path, const void *src, size_t bytes) {
    FILE *fp = fopen(path, "wb");
    if (!fp) {
        fprintf(stderr, "Cannot open %s: %s\n", path, strerror(errno));
        return -1;
    }
    size_t put = fwrite(src, 1, bytes, fp);
    int rc = (put == bytes) ? 0 : -1;
    if (fclose(fp) != 0) rc = -1;
    if (rc != 0) fprintf(stderr, "Write failed on %s\n", path);
    return rc;
}

static int write_png_common(const char *path, int w, int h, int colorType, size_t rowStride, const uint8_t *pixels) {
    FILE *fp = fopen(path, "wb");
    if (!fp) {
        fprintf(stderr, "Cannot open PNG %s: %s\n", path, strerror(errno));
        return -1;
    }
    png_structp png = png_create_write_struct(PNG_LIBPNG_VER_STRING, NULL, NULL, NULL);
    if (!png) { fclose(fp); return -1; }
    png_infop info = png_create_info_struct(png);
    if (!info) { png_destroy_write_struct(&png, NULL); fclose(fp); return -1; }
    png_bytep *volatile rows = (png_bytep *)malloc(sizeof(png_bytep) * (size_t)h);
    if (!rows) { png_destroy_write_struct(&png, &info); fclose(fp); return -1; }

    if (setjmp(png_jmpbuf(png))) {
        free(rows);
        png_destroy_write_struct(&png, &info);
        fclose(fp);
        return -1;
    }
    png_init_io(png, fp);
    png_set_compression_level(png, 6);
    png_set_IHDR(png, info, (png_uint_32)w, (png_uint_32)h, 8, colorType, PNG_INTERLACE_NONE,
                 PNG_COMPRESSION_TYPE_DEFAULT, PNG_FILTER_TYPE_DEFAULT);
    png_write_info(png, info);
    for (int y = 0; y < h; y++) rows[y] = (png_bytep)(pixels + (size_t)y * rowStride);
    png_write_image(png, rows);
    png_write_end(png, NULL);
    free(rows);
    png_destroy_write_struct(&png, &info);
    if (fclose(fp) != 0) return -1;
    return 0;
}

static int write_png_rgb(const char *path, int w, int h, const uint8_t *rgb) {
    return write_png_common(path, w, h, PNG_COLOR_TYPE_RGB, (size_t)w * 3, rgb);
}

static int write_png_gray(const char *path, int w, int h, const uint8_t *gray) {
    return write_png_common(path, w, h, PNG_COLOR_TYPE_GRAY, (size_t)w, gray);
}

static int write_png_ga(const char *path, int w, int h, const uint8_t *ga) {
    return write_png_common(path, w, h, PNG_COLOR_TYPE_GRAY_ALPHA, (size_t)w * 2, ga);
}

static inline float clampf(float v, float lo, float hi) { return v < lo ? lo : (v > hi ? hi : v); }
static inline float smoothstepf(float e0, float e1, float x) {
    float t = clampf((x - e0) / (e1 - e0), 0.0f, 1.0f);
    return t * t * (3.0f - 2.0f * t);
}

static float sample_dem(const float *h, float fx, float fy) {
    if (fx < 0.0f) fx = 0.0f;
    if (fx > (float)(DEM_W - 1)) fx = (float)(DEM_W - 1);
    if (fy < 0.0f) fy = 0.0f;
    if (fy > (float)(DEM_H - 1)) fy = (float)(DEM_H - 1);
    int x0 = (int)fx, y0 = (int)fy;
    int x1 = x0 + 1 < DEM_W ? x0 + 1 : x0;
    int y1 = y0 + 1 < DEM_H ? y0 + 1 : y0;
    float wx = fx - (float)x0, wy = fy - (float)y0;
    float a = h[(size_t)y0 * DEM_W + x0] * (1.0f - wx) + h[(size_t)y0 * DEM_W + x1] * wx;
    float b = h[(size_t)y1 * DEM_W + x0] * (1.0f - wx) + h[(size_t)y1 * DEM_W + x1] * wx;
    return a * (1.0f - wy) + b * wy;
}

// 1. Bake 1" Normal (RG) + 16-ray Horizon AO (B) + Afternoon WSW Soft Cast Shadow
static int cmd_bake_lighting(const char *demF32Path, const char *outPngPath, const char *outShadowPath, const char *outAoShadowPath) {
    size_t nPix = (size_t)DEM_W * DEM_H;
    float *dem = (float *)malloc(nPix * sizeof(float));
    uint8_t *rgb = (uint8_t *)malloc(nPix * 3);
    uint8_t *shd = (uint8_t *)malloc(nPix);
    uint8_t *ga = (uint8_t *)malloc(nPix * 2);
    if (!dem || !rgb || !shd || !ga) {
        free(dem); free(rgb); free(shd); free(ga);
        fprintf(stderr, "Out of memory in bake-lighting\n");
        return 1;
    }

    // Read raw f32 LE explicitly
    uint8_t *raw = (uint8_t *)malloc(nPix * 4);
    if (!raw || read_exact_file(demF32Path, raw, nPix * 4) != 0) {
        free(raw); free(dem); free(rgb); free(shd); free(ga);
        return 1;
    }
    for (size_t i = 0; i < nPix; i++) {
        uint32_t b = (uint32_t)raw[i * 4 + 0] |
                     ((uint32_t)raw[i * 4 + 1] << 8) |
                     ((uint32_t)raw[i * 4 + 2] << 16) |
                     ((uint32_t)raw[i * 4 + 3] << 24);
        memcpy(&dem[i], &b, sizeof(float));
        if (!isfinite(dem[i])) {
            fprintf(stderr, "NaN/Inf in DEM at index %zu\n", i);
            free(raw); free(dem); free(rgb); free(shd); free(ga);
            return 1;
        }
    }
    free(raw);

    const float dxM = (float)(world_width_m() / (DEM_W - 1));
    const float dzM = (float)(world_depth_m() / (DEM_H - 1));
    const float aoStepsM[10] = { 30.0f, 65.0f, 120.0f, 220.0f, 380.0f, 650.0f, 1050.0f, 1650.0f, 2400.0f, 3400.0f };
    const float sunAz = 245.0f * (float)M_PI / 180.0f;
    const float sunEl = 26.0f * (float)M_PI / 180.0f;
    const float sunDirX = sinf(sunAz);
    const float sunDirZ = -cosf(sunAz);
    const float tanSunEl = tanf(sunEl);

    for (int y = 0; y < DEM_H; y++) {
        int ym = y > 0 ? y - 1 : 0;
        int yp = y + 1 < DEM_H ? y + 1 : DEM_H - 1;
        for (int x = 0; x < DEM_W; x++) {
            int xm = x > 0 ? x - 1 : 0;
            int xp = x + 1 < DEM_W ? x + 1 : DEM_W - 1;
            float hC = dem[(size_t)y * DEM_W + x];
            float hL = dem[(size_t)y * DEM_W + xm];
            float hR = dem[(size_t)y * DEM_W + xp];
            float hU = dem[(size_t)ym * DEM_W + x];
            float hD = dem[(size_t)yp * DEM_W + x];

            float dHdX = (hR - hL) / ((float)(xp - xm) * dxM);
            float dHdZ = (hD - hU) / ((float)(yp - ym) * dzM);
            float nx = -dHdX, ny = 1.0f, nz = -dHdZ;
            float invL = 1.0f / sqrtf(nx * nx + ny * ny + nz * nz);
            nx *= invL; ny *= invL; nz *= invL;

            float aoSum = 0.0f;
            for (int r = 0; r < 16; r++) {
                float phi = (float)r * (float)(2.0 * M_PI / 16.0);
                float rx = cosf(phi), rz = sinf(phi);
                float maxSin = 0.0f;
                for (int s = 0; s < 10; s++) {
                    float distM = aoStepsM[s];
                    float sx = (float)x + (rx * distM) / dxM;
                    float sy = (float)y + (rz * distM) / dzM;
                    float hs = sample_dem(dem, sx, sy);
                    float dh = hs - hC;
                    if (dh > 0.0f) {
                        float sinH = dh / sqrtf(dh * dh + distM * distM);
                        if (sinH > maxSin) maxSin = sinH;
                    }
                }
                aoSum += 1.0f - maxSin;
            }
            float ao = clampf(aoSum / 16.0f, 0.08f, 1.0f);

            float maxExcess = -1.0f;
            for (int s = 1; s <= 48; s++) {
                float t = (float)s / 48.0f;
                float distM = 30.0f + 8500.0f * t * t;
                float sx = (float)x + (sunDirX * distM) / dxM;
                float sy = (float)y + (sunDirZ * distM) / dzM;
                if (sx < 0.0f || sx >= (float)DEM_W || sy < 0.0f || sy >= (float)DEM_H) break;
                float hs = sample_dem(dem, sx, sy);
                float rayH = hC + distM * tanSunEl;
                float excess = (hs - rayH) / distM;
                if (excess > maxExcess) maxExcess = excess;
            }
            float shadow = 1.0f - smoothstepf(-0.025f, 0.035f, maxExcess);

            size_t o3 = ((size_t)y * DEM_W + x) * 3;
            uint8_t aoByte = (uint8_t)lroundf(ao * 255.0f);
            uint8_t shdByte = (uint8_t)lroundf(shadow * 255.0f);
            rgb[o3 + 0] = (uint8_t)lroundf(clampf(nx * 0.5f + 0.5f, 0.0f, 1.0f) * 255.0f);
            rgb[o3 + 1] = (uint8_t)lroundf(clampf(nz * 0.5f + 0.5f, 0.0f, 1.0f) * 255.0f);
            rgb[o3 + 2] = aoByte;
            shd[(size_t)y * DEM_W + x] = shdByte;
            size_t o2 = ((size_t)y * DEM_W + x) * 2;
            ga[o2 + 0] = aoByte;
            ga[o2 + 1] = shdByte;
        }
    }

    int rc = write_png_rgb(outPngPath, DEM_W, DEM_H, rgb);
    rc |= write_png_gray(outShadowPath, DEM_W, DEM_H, shd);
    if (outAoShadowPath) rc |= write_png_ga(outAoShadowPath, DEM_W, DEM_H, ga);
    free(rgb); free(shd); free(ga); free(dem);
    if (rc == 0) printf("Baked lighting RGB %s + Shadow %s (%dx%d)\n", outPngPath, outShadowPath, DEM_W, DEM_H);
    return rc == 0 ? 0 : 1;
}

// 2. Extract ESA WorldCover 2021 v200 AOI window (single or multi-tile composite)
static int load_worldcover_crop(const char *wcTifPath, uint8_t **outCrop, size_t *outCropW, size_t *outCropH,
                                double *outOriginX, double *outOriginY, double *outScaleX, double *outScaleY,
                                double *outPixOff, uint32_t *outTx0, uint32_t *outTy0, uint32_t *outTw, uint32_t *outTh,
                                uint32_t *outNtx, uint32_t *outNty) {
    *outCrop = NULL;
    TIFF *tif = TIFFOpen(wcTifPath, "r");
    if (!tif) { fprintf(stderr, "Cannot open %s\n", wcTifPath); return -1; }
    TIFFMergeFieldInfo(tif, wcFieldInfo, (uint32_t)(sizeof(wcFieldInfo) / sizeof(wcFieldInfo[0])));

    uint32_t w = 0, h = 0, tw = 0, th = 0;
    uint16_t bps = 0, spp = 0;
    if (!TIFFGetField(tif, TIFFTAG_IMAGEWIDTH, &w) ||
        !TIFFGetField(tif, TIFFTAG_IMAGELENGTH, &h) ||
        !TIFFIsTiled(tif) ||
        !TIFFGetField(tif, TIFFTAG_TILEWIDTH, &tw) ||
        !TIFFGetField(tif, TIFFTAG_TILELENGTH, &th) ||
        w == 0 || h == 0 || tw == 0 || th == 0) {
        fprintf(stderr, "Invalid tiled WorldCover GeoTIFF %s\n", wcTifPath);
        TIFFClose(tif); return -1;
    }
    TIFFGetFieldDefaulted(tif, TIFFTAG_BITSPERSAMPLE, &bps);
    TIFFGetFieldDefaulted(tif, TIFFTAG_SAMPLESPERPIXEL, &spp);
    if (bps != 8 || spp != 1) {
        fprintf(stderr, "Unsupported WorldCover sample format bps=%u spp=%u\n", bps, spp);
        TIFFClose(tif); return -1;
    }

    uint32_t nScale = 0; double *scales = NULL;
    uint32_t nTie = 0; double *ties = NULL;
    if (!TIFFGetField(tif, TIFFTAG_GEOPIXELSCALE, &nScale, &scales) || nScale < 2 ||
        !TIFFGetField(tif, TIFFTAG_GEOTIEPOINTS, &nTie, &ties) || nTie < 6 ||
        !isfinite(scales[0]) || !isfinite(scales[1]) || scales[0] <= 0.0 || scales[1] <= 0.0) {
        fprintf(stderr, "Missing GeoPixelScale/GeoTiePoints in %s\n", wcTifPath);
        TIFFClose(tif); return -1;
    }

    uint16_t rasterType = 1, geoCrs = 0;
    uint32_t nKeys = 0; uint16_t *keys = NULL;
    if (TIFFGetField(tif, TIFFTAG_GEOKEYDIRECTORY, &nKeys, &keys) && nKeys >= 4) {
        uint16_t count = keys[3];
        for (uint16_t k = 0; k < count && (4u + (uint32_t)k * 4u + 3u) < nKeys; k++) {
            uint16_t keyId = keys[4 + k * 4];
            uint16_t loc = keys[4 + k * 4 + 1];
            uint16_t val = keys[4 + k * 4 + 3];
            if (loc == 0 && keyId == 1025) rasterType = val;
            if (loc == 0 && keyId == 2048) geoCrs = val;
        }
    }
    if (geoCrs != 0 && geoCrs != 4326) {
        fprintf(stderr, "Unsupported WorldCover GeographicTypeGeoKey=%u\n", geoCrs);
        TIFFClose(tif); return -1;
    }

    double scaleX = scales[0], scaleY = scales[1];
    double originX = ties[3] - ties[0] * scaleX;
    double originY = ties[4] + ties[1] * scaleY;
    double pixOff = (rasterType == 1) ? 0.5 : 0.0;

    int64_t col0 = (int64_t)floor((AOI_WEST - originX) / scaleX) - 1;
    int64_t col1 = (int64_t)ceil((AOI_EAST - originX) / scaleX) + 1;
    int64_t row0 = (int64_t)floor((originY - AOI_NORTH) / scaleY) - 1;
    int64_t row1 = (int64_t)ceil((originY - AOI_SOUTH) / scaleY) + 1;
    if (col0 < 0) col0 = 0;
    if (row0 < 0) row0 = 0;
    if (col1 >= (int64_t)w) col1 = (int64_t)w - 1;
    if (row1 >= (int64_t)h) row1 = (int64_t)h - 1;
    if (col0 > col1 || row0 > row1) {
        TIFFClose(tif);
        return 1; // does not intersect AOI
    }

    uint32_t tx0 = (uint32_t)(col0 / (int64_t)tw), tx1 = (uint32_t)(col1 / (int64_t)tw);
    uint32_t ty0 = (uint32_t)(row0 / (int64_t)th), ty1 = (uint32_t)(row1 / (int64_t)th);
    uint32_t ntx = tx1 - tx0 + 1, nty = ty1 - ty0 + 1;
    size_t cropW = (size_t)ntx * tw, cropH = (size_t)nty * th;
    if (cropW > 32768 || cropH > 32768) {
        fprintf(stderr, "WorldCover crop too large (%zux%zu)\n", cropW, cropH);
        TIFFClose(tif); return -1;
    }

    uint8_t *crop = (uint8_t *)malloc(cropW * cropH);
    tsize_t tileBytes = TIFFTileSize(tif);
    void *tbuf = tileBytes > 0 ? _TIFFmalloc(tileBytes) : NULL;
    if (!crop || !tbuf) {
        free(crop); if (tbuf) _TIFFfree(tbuf); TIFFClose(tif);
        fprintf(stderr, "Out of memory in extract-worldcover\n");
        return -1;
    }

    for (uint32_t ty = ty0; ty <= ty1; ty++) {
        for (uint32_t tx = tx0; tx <= tx1; tx++) {
            if (TIFFReadTile(tif, tbuf, tx * tw, ty * th, 0, 0) < 0) {
                fprintf(stderr, "WorldCover tile read error at %u,%u\n", tx * tw, ty * th);
                free(crop); _TIFFfree(tbuf); TIFFClose(tif);
                return -1;
            }
            for (uint32_t j = 0; j < th; j++) {
                size_t dst = ((size_t)(ty - ty0) * th + j) * cropW + (size_t)(tx - tx0) * tw;
                memcpy(crop + dst, ((const uint8_t *)tbuf) + (size_t)j * tw, tw);
            }
        }
    }
    _TIFFfree(tbuf);
    TIFFClose(tif);

    *outCrop = crop;
    *outCropW = cropW; *outCropH = cropH;
    *outOriginX = originX; *outOriginY = originY;
    *outScaleX = scaleX; *outScaleY = scaleY;
    *outPixOff = pixOff;
    *outTx0 = tx0; *outTy0 = ty0;
    *outTw = tw; *outTh = th;
    *outNtx = ntx; *outNty = nty;
    return 0;
}

static int cmd_extract_worldcover_multi(const char *const *wcPaths, int nPaths, const char *outU8Path) {
    const int outW = 2048, outH = 1638;
    uint8_t *out = (uint8_t *)calloc((size_t)outW * outH, 1);
    if (!out) return 1;

    int usedTiles = 0;
    for (int t = 0; t < nPaths; t++) {
        uint8_t *crop = NULL;
        size_t cropW = 0, cropH = 0;
        double originX = 0, originY = 0, scaleX = 0, scaleY = 0, pixOff = 0.5;
        uint32_t tx0 = 0, ty0 = 0, tw = 0, th = 0, ntx = 0, nty = 0;
        int rc = load_worldcover_crop(wcPaths[t], &crop, &cropW, &cropH,
                                      &originX, &originY, &scaleX, &scaleY, &pixOff,
                                      &tx0, &ty0, &tw, &th, &ntx, &nty);
        if (rc < 0) { free(out); return 1; }
        if (rc == 1) {
            fprintf(stderr, "Skipping non-intersecting WorldCover tile %s\n", wcPaths[t]);
            continue;
        }
        usedTiles++;
        double xBase = (double)((size_t)tx0 * tw);
        double yBase = (double)((size_t)ty0 * th);
        for (int j = 0; j < outH; j++) {
            double lat = AOI_NORTH - (double)j / (outH - 1) * (AOI_NORTH - AOI_SOUTH);
            double gy = (originY - lat) / scaleY - pixOff - yBase;
            int64_t py = (int64_t)llround(gy);
            if (py < 0 || py >= (int64_t)cropH) continue;
            for (int i = 0; i < outW; i++) {
                size_t idx = (size_t)j * outW + i;
                if (out[idx] != 0) continue;
                double lon = AOI_WEST + (double)i / (outW - 1) * (AOI_EAST - AOI_WEST);
                double gx = (lon - originX) / scaleX - pixOff - xBase;
                int64_t px = (int64_t)llround(gx);
                if (px < 0 || px >= (int64_t)cropW) continue;
                uint8_t c = crop[(size_t)py * cropW + (size_t)px];
                if (c != 0) out[idx] = c;
            }
        }
        free(crop);
    }

    if (usedTiles == 0) {
        fprintf(stderr, "No WorldCover tile intersected AOI\n");
        free(out);
        return 1;
    }

    uint64_t counts[256] = {0};
    for (size_t i = 0; i < (size_t)outW * outH; i++) counts[out[i]]++;

    int rc = write_exact_file(outU8Path, out, (size_t)outW * outH);
    if (rc == 0) {
        double total = (double)outW * outH;
        printf("WorldCover AOI (%dx%d, %d tile(s)): Tree(10)=%.1f%% Shrub(20)=%.1f%% Grass(30)=%.1f%% Crop(40)=%.1f%% Urban(50)=%.1f%% Bare(60)=%.1f%% SnowIce(70)=%.1f%% Water(80)=%.2f%%\n",
               outW, outH, usedTiles,
               100.0 * counts[10] / total, 100.0 * counts[20] / total, 100.0 * counts[30] / total,
               100.0 * counts[40] / total, 100.0 * counts[50] / total, 100.0 * counts[60] / total,
               100.0 * counts[70] / total, 100.0 * counts[80] / total);
    }
    free(out);
    return rc == 0 ? 0 : 1;
}

// 3. Procedural Seamless Tileable 512x512 Detail Maps
static inline float hash2(int ix, int iy, int period, int seed) {
    int x = ((ix % period) + period) % period;
    int y = ((iy % period) + period) % period;
    uint32_t h = (uint32_t)(x * 374761393u + y * 668265263u + seed * 1442695041u);
    h = (h ^ (h >> 13)) * 1274126177u;
    return (float)(h ^ (h >> 16)) / 4294967296.0f;
}

static float tile_fbm(float u, float v, int baseP, int octaves, int seed, float stretchY) {
    float sum = 0.0f, amp = 0.5f, norm = 0.0f;
    for (int o = 0; o < octaves; o++) {
        int px = baseP << o;
        int py = (int)fmaxf(2.0f, roundf((float)px * stretchY));
        float x = u * (float)px, y = v * (float)py;
        int ix = (int)floorf(x), iy = (int)floorf(y);
        float fx = x - (float)ix, fy = y - (float)iy;
        float ux = fx * fx * (3.0f - 2.0f * fx);
        float uy = fy * fy * (3.0f - 2.0f * fy);
        int s = seed + o * 97;
        uint32_t x0 = (uint32_t)(((ix % px) + px) % px);
        uint32_t x1 = (uint32_t)((((ix + 1) % px) + px) % px);
        uint32_t y0 = (uint32_t)(((iy % py) + py) % py);
        uint32_t y1 = (uint32_t)((((iy + 1) % py) + py) % py);
        float n00 = hash2((int)x0, (int)y0, 4096, s);
        float n10 = hash2((int)x1, (int)y0, 4096, s);
        float n01 = hash2((int)x0, (int)y1, 4096, s);
        float n11 = hash2((int)x1, (int)y1, 4096, s);
        float n = (n00 * (1.0f - ux) + n10 * ux) * (1.0f - uy) + (n01 * (1.0f - ux) + n11 * ux) * uy;
        sum += amp * n;
        norm += amp;
        amp *= 0.5f;
    }
    return sum / norm;
}

static int cmd_bake_detail_maps(const char *outDir) {
    const int S = 512;
    float *hf = (float *)malloc((size_t)S * S * sizeof(float));
    uint8_t *rgb = (uint8_t *)malloc((size_t)S * S * 3);
    if (!hf || !rgb) { free(hf); free(rgb); return 1; }
    const char *names[4] = { "detail-rock.png", "detail-scree.png", "detail-snow.png", "detail-forest.png" };

    for (int t = 0; t < 4; t++) {
        for (int y = 0; y < S; y++) {
            float v = (float)y / (float)S;
            for (int x = 0; x < S; x++) {
                float u = (float)x / (float)S;
                float val = 0.5f;
                if (t == 0) {
                    float f1 = tile_fbm(u, v, 8, 5, 11, 0.5f);
                    float crack = fabsf(tile_fbm(u + f1 * 0.1f, v, 16, 4, 29, 2.0f) - 0.5f);
                    val = 0.65f * f1 + 0.35f * smoothstepf(0.02f, 0.18f, crack);
                } else if (t == 1) {
                    float base = tile_fbm(u, v, 8, 4, 41, 1.0f);
                    float grit = tile_fbm(u, v, 32, 4, 53, 1.0f);
                    val = 0.4f * base + 0.6f * grit;
                } else if (t == 2) {
                    float drift = tile_fbm(u, v, 4, 4, 71, 2.0f);
                    float grain = tile_fbm(u, v, 24, 3, 83, 1.0f);
                    val = 0.72f * drift + 0.28f * grain;
                } else {
                    float crown = tile_fbm(u, v, 16, 4, 97, 1.0f);
                    float fine = tile_fbm(u, v, 48, 3, 109, 1.0f);
                    val = 0.68f * crown + 0.32f * fine;
                }
                hf[y * S + x] = val;
            }
        }
        float strength = (t == 0) ? 3.2f : (t == 1 ? 2.8f : (t == 2 ? 1.4f : 3.6f));
        for (int y = 0; y < S; y++) {
            int ym = (y - 1 + S) % S, yp = (y + 1) % S;
            for (int x = 0; x < S; x++) {
                int xm = (x - 1 + S) % S, xp = (x + 1) % S;
                float hC = hf[y * S + x];
                float dx = (hf[y * S + xp] - hf[y * S + xm]) * strength;
                float dy = (hf[yp * S + x] - hf[ym * S + x]) * strength;
                float nx = -dx, ny = -dy, nz = 1.0f;
                float inv = 1.0f / sqrtf(nx * nx + ny * ny + nz * nz);
                nx *= inv; ny *= inv;
                size_t o = ((size_t)y * S + x) * 3;
                rgb[o + 0] = (uint8_t)lroundf(clampf(hC, 0.0f, 1.0f) * 255.0f);
                rgb[o + 1] = (uint8_t)lroundf(clampf(nx * 0.5f + 0.5f, 0.0f, 1.0f) * 255.0f);
                rgb[o + 2] = (uint8_t)lroundf(clampf(ny * 0.5f + 0.5f, 0.0f, 1.0f) * 255.0f);
            }
        }
        char p[1024];
        snprintf(p, sizeof(p), "%s/%s", outDir, names[t]);
        if (write_png_rgb(p, S, S, rgb) != 0) { free(hf); free(rgb); return 1; }
        printf("Generated seamless %s (%dx%d)\n", p, S, S);
    }
    free(hf); free(rgb);
    return 0;
}

static int read_u16_le_file(const char *path, uint16_t *dst, size_t count) {
    uint8_t *raw = (uint8_t *)malloc(count * 2);
    if (!raw) return -1;
    if (read_exact_file(path, raw, count * 2) != 0) { free(raw); return -1; }
    for (size_t i = 0; i < count; i++) {
        dst[i] = (uint16_t)raw[i * 2] | ((uint16_t)raw[i * 2 + 1] << 8);
    }
    free(raw);
    return 0;
}

// 4. Fuse WorldCover + RGI7 + Sentinel-2 NDVI/NDSI -> Biome Atlas, Surface Masks & Lazy 4K Satellite
static int cmd_bake_biomes(const char *dataDir, const char *s2Dir, const char *outDir, double boaOffset) {
    const int W = 2048, H = 1638;
    const int SW = 4096, SH = 3272;
    const int SW20 = 2048, SH20 = 1636;

    uint8_t *wc = (uint8_t *)malloc((size_t)W * H);
    uint8_t *rgi = (uint8_t *)malloc((size_t)W * H);
    uint16_t *b04 = (uint16_t *)malloc((size_t)SW * SH * sizeof(uint16_t));
    uint16_t *b03 = (uint16_t *)malloc((size_t)SW * SH * sizeof(uint16_t));
    uint16_t *b02 = (uint16_t *)malloc((size_t)SW * SH * sizeof(uint16_t));
    uint16_t *b08 = (uint16_t *)malloc((size_t)SW * SH * sizeof(uint16_t));
    uint16_t *b11 = (uint16_t *)malloc((size_t)SW20 * SH20 * sizeof(uint16_t));
    uint8_t *biome = (uint8_t *)malloc((size_t)W * H * 3);
    uint8_t *masks = (uint8_t *)malloc((size_t)W * H * 3);
    uint8_t *sat = (uint8_t *)malloc((size_t)SW * SH * 3);

    if (!wc || !rgi || !b04 || !b03 || !b02 || !b08 || !b11 || !biome || !masks || !sat) {
        free(wc); free(rgi); free(b04); free(b03); free(b02); free(b08); free(b11);
        free(biome); free(masks); free(sat);
        fprintf(stderr, "Out of memory in bake-biomes\n");
        return 1;
    }

    char p[1024];
    int ok = 1;
    snprintf(p, sizeof(p), "%s/worldcover-2048x1638.u8", dataDir);
    if (read_exact_file(p, wc, (size_t)W * H) != 0) ok = 0;
    snprintf(p, sizeof(p), "%s/rgi7-mask-2048x1638.u8", dataDir);
    if (ok && read_exact_file(p, rgi, (size_t)W * H) != 0) ok = 0;
    snprintf(p, sizeof(p), "%s/B04_4096x3272.u16", s2Dir);
    if (ok && read_u16_le_file(p, b04, (size_t)SW * SH) != 0) ok = 0;
    snprintf(p, sizeof(p), "%s/B03_4096x3272.u16", s2Dir);
    if (ok && read_u16_le_file(p, b03, (size_t)SW * SH) != 0) ok = 0;
    snprintf(p, sizeof(p), "%s/B02_4096x3272.u16", s2Dir);
    if (ok && read_u16_le_file(p, b02, (size_t)SW * SH) != 0) ok = 0;
    snprintf(p, sizeof(p), "%s/B08_4096x3272.u16", s2Dir);
    if (ok && read_u16_le_file(p, b08, (size_t)SW * SH) != 0) ok = 0;
    snprintf(p, sizeof(p), "%s/B11_2048x1636.u16", s2Dir);
    if (ok && read_u16_le_file(p, b11, (size_t)SW20 * SH20) != 0) ok = 0;

    if (!ok) {
        free(wc); free(rgi); free(b04); free(b03); free(b02); free(b08); free(b11);
        free(biome); free(masks); free(sat);
        return 1;
    }

    const float boa = (float)boaOffset;
    for (int y = 0; y < H; y++) {
        int sy = (int)lround((double)y / (H - 1) * (SH - 1));
        int sy20 = (int)lround((double)y / (H - 1) * (SH20 - 1));
        for (int x = 0; x < W; x++) {
            int sx = (int)lround((double)x / (W - 1) * (SW - 1));
            int sx20 = (int)lround((double)x / (W - 1) * (SW20 - 1));
            size_t sIdx = (size_t)sy * SW + sx;
            size_t s20Idx = (size_t)sy20 * SW20 + sx20;

            float red = fmaxf(0.0f, (float)b04[sIdx] - boa);
            float grn = fmaxf(0.0f, (float)b03[sIdx] - boa);
            float nir = fmaxf(0.0f, (float)b08[sIdx] - boa);
            float swir = fmaxf(0.0f, (float)b11[s20Idx] - boa);
            float ndvi = (nir - red) / fmaxf(nir + red, 1.0f);
            float ndsi = (grn - swir) / fmaxf(grn + swir, 1.0f);

            uint8_t c = wc[(size_t)y * W + x];
            float rgiW = (float)rgi[(size_t)y * W + x] / 255.0f;

            float tree = (c == 10 ? 0.85f : 0.0f) + (c == 10 ? 0.15f * smoothstepf(0.35f, 0.75f, ndvi) : 0.0f);
            float grass = ((c == 20 || c == 30 || c == 40 || c == 90 || c == 100) ? 0.70f : 0.0f)
                        + ((c == 20 || c == 30 || c == 40) ? 0.30f * smoothstepf(0.15f, 0.65f, ndvi) : 0.0f);
            float ndsiSnow = smoothstepf(0.36f, 0.62f, ndsi) * (grn > 1800.0f ? 1.0f : 0.0f);
            float snowIce = fmaxf(rgiW, fmaxf(c == 70 ? 0.85f : 0.0f, ndsiSnow * 0.90f));
            float water = (c == 80) ? 1.0f : 0.0f;
            float urban = (c == 50) ? 1.0f : 0.0f;
            float bare = (c == 60) ? 1.0f : 0.0f;

            size_t o = ((size_t)y * W + x) * 3;
            biome[o + 0] = (uint8_t)lroundf(clampf(tree, 0.0f, 1.0f) * 255.0f);
            biome[o + 1] = (uint8_t)lroundf(clampf(grass, 0.0f, 1.0f) * 255.0f);
            biome[o + 2] = (uint8_t)lroundf(clampf(snowIce, 0.0f, 1.0f) * 255.0f);

            masks[o + 0] = (uint8_t)lroundf(water * 255.0f);
            masks[o + 1] = (uint8_t)lroundf(urban * 255.0f);
            masks[o + 2] = (uint8_t)lroundf(bare * 255.0f);
        }
    }

    // Calibrated reflectance tone-curve ([0..0.85] reflectance) with highlight rolloff
    for (size_t i = 0; i < (size_t)SW * SH; i++) {
        float blackPt = boa > 0.0f ? boa : 180.0f;
        float r = fmaxf(0.0f, ((float)b04[i] - blackPt) / 4800.0f);
        float g = fmaxf(0.0f, ((float)b03[i] - blackPt) / 4800.0f);
        float b = fmaxf(0.0f, ((float)b02[i] - blackPt) / 4800.0f);
        r = r / (1.0f + 0.45f * r);
        g = g / (1.0f + 0.45f * g);
        b = b / (1.0f + 0.45f * b);
        sat[i * 3 + 0] = (uint8_t)lroundf(powf(clampf(r * 1.15f, 0.0f, 1.0f), 1.0f / 2.2f) * 255.0f);
        sat[i * 3 + 1] = (uint8_t)lroundf(powf(clampf(g * 1.15f, 0.0f, 1.0f), 1.0f / 2.2f) * 255.0f);
        sat[i * 3 + 2] = (uint8_t)lroundf(powf(clampf(b * 1.15f, 0.0f, 1.0f), 1.0f / 2.2f) * 255.0f);
    }

    int rc = 0;
    snprintf(p, sizeof(p), "%s/biome-atlas.png", outDir);
    rc |= write_png_rgb(p, W, H, biome);
    snprintf(p, sizeof(p), "%s/surface-masks.png", outDir);
    rc |= write_png_rgb(p, W, H, masks);
    snprintf(p, sizeof(p), "%s/satellite-4k.png", outDir);
    rc |= write_png_rgb(p, SW, SH, sat);

    free(sat); free(biome); free(masks);
    free(wc); free(rgi); free(b04); free(b03); free(b02); free(b08); free(b11);
    if (rc == 0) printf("Baked biome-atlas.png, surface-masks.png, satellite-4k.png (boaOffset=%.1f)\n", boaOffset);
    return rc == 0 ? 0 : 1;
}

int main(int argc, char **argv) {
    int idx = 1;
    while (idx < argc && strncmp(argv[idx], "--", 2) == 0) {
        if (idx + 1 >= argc) {
            fprintf(stderr, "Missing value for option %s\n", argv[idx]);
            return 1;
        }
        if (strcmp(argv[idx], "--west") == 0) AOI_WEST = strtod(argv[++idx], NULL);
        else if (strcmp(argv[idx], "--east") == 0) AOI_EAST = strtod(argv[++idx], NULL);
        else if (strcmp(argv[idx], "--south") == 0) AOI_SOUTH = strtod(argv[++idx], NULL);
        else if (strcmp(argv[idx], "--north") == 0) AOI_NORTH = strtod(argv[++idx], NULL);
        else if (strcmp(argv[idx], "--dem-w") == 0) DEM_W = (int)strtol(argv[++idx], NULL, 10);
        else if (strcmp(argv[idx], "--dem-h") == 0) DEM_H = (int)strtol(argv[++idx], NULL, 10);
        else {
            fprintf(stderr, "Unknown option %s\n", argv[idx]);
            return 1;
        }
        idx++;
    }
    if (DEM_W < 2 || DEM_H < 2 || AOI_EAST <= AOI_WEST || AOI_NORTH <= AOI_SOUTH) {
        fprintf(stderr, "Invalid AOI/DEM configuration\n");
        return 1;
    }
    int rem = argc - idx;
    if (rem < 1) return 1;
    const char *cmd = argv[idx];
    if (strcmp(cmd, "bake-lighting") == 0 && rem >= 4) {
        return cmd_bake_lighting(argv[idx + 1], argv[idx + 2], argv[idx + 3], rem >= 5 ? argv[idx + 4] : NULL);
    }
    if (strcmp(cmd, "extract-worldcover") == 0 && rem >= 3) {
        const char *a1 = argv[idx + 1];
        size_t len1 = strlen(a1);
        int legacyOrder = (rem == 3 && len1 > 4 && strcmp(a1 + len1 - 4, ".tif") == 0);
        if (legacyOrder) {
            const char *single[1] = { a1 };
            return cmd_extract_worldcover_multi(single, 1, argv[idx + 2]);
        }
        return cmd_extract_worldcover_multi((const char *const *)(argv + idx + 2), rem - 2, a1);
    }
    if (strcmp(cmd, "bake-detail-maps") == 0 && rem >= 2) {
        return cmd_bake_detail_maps(argv[idx + 1]);
    }
    if (strcmp(cmd, "bake-biomes") == 0 && rem >= 4) {
        double boaOffset = (rem >= 5) ? strtod(argv[idx + 4], NULL) : 0.0;
        return cmd_bake_biomes(argv[idx + 1], argv[idx + 2], argv[idx + 3], boaOffset);
    }
    fprintf(stderr, "Usage:\n  %s [--west W --east E --south S --north N --dem-w W --dem-h H] bake-lighting <dem_f32.bin> <out_normal_ao.png> <out_shadow.png> [out_ao_shadow.png]\n  %s [...] extract-worldcover <out.u8> <wc1.tif> [wc2.tif ...]\n  %s [...] bake-detail-maps <out_dir>\n  %s [...] bake-biomes <data_dir> <s2_dir> <out_dir> [boa_offset]\n",
            argv[0], argv[0], argv[0], argv[0]);
    return 1;
}
