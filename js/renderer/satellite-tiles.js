import {
  REGION,
  WIDTH,
  DEPTH,
  FLOOR,
  EARTH_CURV_K,
  clamp,
  getActiveRegion,
} from "./elevation-service.js?v=84";
import { PATCH_N, TERRAIN_COMMON_VS, createProgram } from "./terrain-core.js?v=84";
import { computeAtmosphereParams } from "./sky-atmosphere.js?v=84";

const MAX_MERC_LAT = 85.05112878;
const MAX_MATCH_INSTANCES = 1024;
const EST_TILE_BYTES = Math.round(256 * 256 * 4 * 1.333);

export const DEFAULT_TILE_CONFIG = Object.freeze({
  enabled: true,
  urlTemplate:
    "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
  minZoom: 13,
  maxZoom: 17,
  maxTiles: 192,
  maxInFlight: 12,
  maxVisibleTiles: 64,
  fadeMs: 240,
  errorCooldownMs: 30000,
  tileTimeoutMs: 8000,
  tileSize: 256,
  attribution: "Tiles © Esri — World Imagery, Maxar, Earthstar Geographics",
  attributionUrl: "https://www.esri.com/",
});

export function lonToTileX(lon, z) {
  const n = 1 << z;
  return clamp(Math.floor(((lon + 180) / 360) * n), 0, n - 1);
}

export function latToTileY(lat, z) {
  const clamped = clamp(lat, -MAX_MERC_LAT, MAX_MERC_LAT);
  const rad = (clamped * Math.PI) / 180;
  const n = 1 << z;
  const y = ((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * n;
  return clamp(Math.floor(y), 0, n - 1);
}

export function tileXToLon(x, z) {
  return (x / (1 << z)) * 360 - 180;
}

export function tileYToLat(y, z) {
  const n = Math.PI - (2 * Math.PI * y) / (1 << z);
  return (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
}

export function tileBoundsGeo(z, x, y) {
  return {
    west: tileXToLon(x, z),
    east: tileXToLon(x + 1, z),
    north: tileYToLat(y, z),
    south: tileYToLat(y + 1, z),
  };
}

export function tileBoundsUV(geo, region = REGION) {
  const lonSpan = Math.max(1e-6, region.east - region.west);
  const latSpan = Math.max(1e-6, region.north - region.south);
  return {
    u0: (geo.west - region.west) / lonSpan,
    u1: (geo.east - region.west) / lonSpan,
    v0: (region.north - geo.north) / latSpan,
    v1: (region.north - geo.south) / latSpan,
  };
}

export function buildTileUrl(template, z, x, y) {
  return String(template || "")
    .replace("{z}", String(z))
    .replace("{x}", String(x))
    .replace("{y}", String(y));
}

export function desiredTileZoomForDistance(distKm, camera, dpr = 1, cfg = DEFAULT_TILE_CONFIG, region = REGION) {
  const minZ = cfg.minZoom ?? 13;
  const maxZ = cfg.maxZoom ?? 17;
  if (!camera) return minZ;
  const midLat = ((region.north + region.south) * 0.5 * Math.PI) / 180;
  const eqKmPerPxZ0 = 156.54303392 * Math.cos(midLat);
  const effDpr = clamp(Number(dpr) || 1, 1, 2.0);
  const cssPxPerKm =
    camera.cameraProjection === "realistic"
      ? (camera.focalPx || 900) / Math.max(0.5, distKm)
      : camera.orthoScalePxPerKm || camera.scale || 20;
  const pxPerKm = Math.max(1, cssPxPerKm * effDpr);
  const idealZ = Math.log2(eqKmPerPxZ0 * pxPerKm);
  return clamp(Math.floor(idealZ + 0.45), minZ, maxZ);
}

export function chooseTileZoom(camera, dpr = 1, cfg = DEFAULT_TILE_CONFIG, region = REGION) {
  if (!camera) return null;
  const minZ = cfg.minZoom ?? 13;
  const midLat = ((region.north + region.south) * 0.5 * Math.PI) / 180;
  const eqKmPerPxZ0 = 156.54303392 * Math.cos(midLat);
  const effDpr = clamp(Number(dpr) || 1, 1, 2.0);
  const cssPxPerKm =
    camera.cameraProjection === "realistic"
      ? (camera.focalPx || 900) / Math.max(0.5, camera.orbitState?.distanceKm || 100)
      : camera.orthoScalePxPerKm || camera.scale || 20;
  const pxPerKm = Math.max(1, cssPxPerKm * effDpr);
  const idealZ = Math.log2(eqKmPerPxZ0 * pxPerKm);
  if (idealZ < minZ - 0.25) return null;
  return desiredTileZoomForDistance(camera.orbitState?.distanceKm || 100, camera, dpr, cfg, region);
}

function shouldActivateLod(closestDistKm, camera, dpr, cfg, region) {
  if (!camera) return false;
  if (camera.cameraProjection !== "realistic") {
    return chooseTileZoom(camera, dpr, cfg, region) !== null;
  }
  const midLat = ((region.north + region.south) * 0.5 * Math.PI) / 180;
  const eqKmPerPxZ0 = 156.54303392 * Math.cos(midLat);
  const effDpr = clamp(Number(dpr) || 1, 1, 2.0);
  const pxPerKm = Math.max(1, ((camera.focalPx || 900) / Math.max(0.5, closestDistKm)) * effDpr);
  // Keep full-range overview on the seamless summer Sentinel-2 4K texture; activate Clarity tiles once zoomed closer.
  const idealZ = Math.log2(eqKmPerPxZ0 * pxPerKm);
  return idealZ >= (cfg.minZoom ?? 13) + 0.10;
}

const TILE_FS = `#version 300 es
precision highp float;
precision highp int;

uniform sampler2D uNormalAOShadow;
uniform sampler2D uTileTex;
uniform sampler2D uSatelliteTex;
uniform int uHasBaseSat;
uniform vec3 uEyePos;
uniform vec3 uSunDir;
uniform float uHazeStrength;
uniform float uSkyBlend;
uniform float uWarmth;
uniform float uContours;
uniform float uAlpha;
uniform int uLightingEnhanced;
uniform int uAtmosTier;
uniform int uIsTabletop;
uniform vec4 uTileUvBounds;
uniform vec4 uTileGeo;
uniform vec4 uRegionGeo;

in vec2 vUV;
in float vElevM;
in float vSkirt;
in float vDepth;
in vec3 vWorldPos;
in float vOptDistKm;

out vec4 outColor;

float mercatorY(float latDeg) {
  float r = radians(clamp(latDeg, -85.05112878, 85.05112878));
  return (1.0 - log(tan(r) + 1.0 / cos(r)) / 3.14159265) * 0.5;
}

void main() {
  if (vSkirt > 0.5) discard;
  if (vUV.x < uTileUvBounds.x || vUV.x > uTileUvBounds.z ||
      vUV.y < uTileUvBounds.y || vUV.y > uTileUvBounds.w) {
    discard;
  }
  float lon = mix(uRegionGeo.x, uRegionGeo.z, vUV.x);
  float lat = mix(uRegionGeo.w, uRegionGeo.y, vUV.y);
  float tileU = (lon - uTileGeo.x) / max(1e-6, uTileGeo.z - uTileGeo.x);
  float mercTop = mercatorY(uTileGeo.w);
  float mercBot = mercatorY(uTileGeo.y);
  float tileV = (mercatorY(lat) - mercTop) / max(1e-6, mercBot - mercTop);
  vec2 tUV = clamp(vec2(tileU, tileV), 0.002, 0.998);

  mediump vec4 naos = texture(uNormalAOShadow, vUV);
  mediump float nx = naos.r * 2.0 - 1.0;
  mediump float nz = naos.g * 2.0 - 1.0;
  mediump float ny = sqrt(max(0.0, 1.0 - nx * nx - nz * nz));
  mediump vec3 nShade = normalize(vec3(nx, ny, nz));
  mediump float ao = naos.b;

  mediump vec3 tileLin = texture(uTileTex, tUV).rgb;
  // Subtle micro-contrast sharpening on high-res tiles (crisper trees, boulders, trails without haloing)
  mediump vec3 tileBlur = textureLod(uTileTex, tUV, 1.15).rgb;
  mediump vec3 sharpLin = max(vec3(0.0), tileLin + (tileLin - tileBlur) * 0.24);
  mediump vec3 albedoLin = sharpLin;
  if (uHasBaseSat == 1) {
    // Harmonize coarse seasonal tint & exposure toward the seamless summer Sentinel-2 base while keeping 100% of z=13..17 detail
    mediump vec3 tileLow = textureLod(uTileTex, tUV, 4.5).rgb;
    mediump vec3 baseLow = textureLod(uSatelliteTex, vUV, 1.5).rgb;
    mediump float tileLowLum = dot(tileLow, vec3(0.2126, 0.7152, 0.0722));
    mediump float baseLowLum = dot(baseLow, vec3(0.2126, 0.7152, 0.0722));
    mediump float tileLum = dot(sharpLin, vec3(0.2126, 0.7152, 0.0722));
    mediump float lumScale = clamp((baseLowLum + 0.035) / (tileLowLum + 0.035), 0.72, 1.38);
    mediump vec3 rawRatio = (baseLow + vec3(0.030)) / (tileLow + vec3(0.030));
    mediump vec3 chromaRatio = clamp(rawRatio / max(lumScale, 0.001), 0.62, 1.52);
    mediump vec3 harmLin = sharpLin * (chromaRatio * mix(1.0, lumScale, 0.58));
    mediump float snowGuard = 1.0 - smoothstep(0.50, 0.88, max(tileLum, baseLowLum)) * 0.45;
    albedoLin = mix(sharpLin, harmLin, 0.78 * snowGuard);
  }
  const mediump vec3 kBaseDir = normalize(vec3(-0.55, 0.68, -0.48));
  mediump float baseNdl = clamp(dot(nShade, kBaseDir) * 0.5 + 0.5, 0.0, 1.0);
  mediump float baseHemi = 0.5 + 0.5 * nShade.y;
  mediump float baseHill = mix(0.26, 1.18, baseNdl) * mix(0.70, 1.06, baseHemi);
  mediump float baseAo = mix(1.0, ao, 0.20);
  mediump vec3 litLin = albedoLin * mix(1.0, baseHill * baseAo, 0.22) * 1.05;

  if (uLightingEnhanced == 1) {
    mediump vec3 sunDir = uSunDir;
    mediump float ndl = max(0.0, dot(nShade, sunDir));
    mediump float wrapNdl = max(0.0, (dot(nShade, sunDir) + 0.12) / 1.12);
    mediump float direct = mix(ndl, wrapNdl, 0.22);
    mediump vec3 sunCol = mix(vec3(1.14, 1.04, 0.86), vec3(1.24, 0.92, 0.58), uWarmth);
    mediump vec3 skyCol = vec3(0.14, 0.22, 0.36);
    mediump vec3 bounceCol = vec3(0.04, 0.05, 0.05);
    mediump float aoSoft = 0.34 + 0.66 * ao;
    mediump float shadowFill = (1.0 - clamp(direct * 2.2, 0.0, 1.0)) * aoSoft;
    mediump vec3 enhIrradiance = sunCol * direct * 1.18
      + skyCol * ao * baseHemi * 0.48
      + bounceCol * (1.0 - baseHemi) * ao * 0.28
      + vec3(0.036, 0.044, 0.052) * shadowFill;
    litLin = mix(litLin, albedoLin * enhIrradiance, 0.30);
    if (uHazeStrength > 0.01) {
      mediump float fogStart = (uIsTabletop == 1) ? 14.0 : mix(12.0, 7.5, uSkyBlend);
      mediump float dEff = max(0.0, vOptDistKm - fogStart);
      if (dEff > 0.01) {
        mediump float hScale = exp(-max(0.0, vElevM - 700.0) / 2600.0);
        mediump float dens = (uAtmosTier >= 2 ? 0.0115 * (0.35 + 0.65 * hScale) : 0.0085) * uHazeStrength;
        mediump float maxFog = (uIsTabletop == 1) ? 0.06 : mix(0.14, 0.44, uSkyBlend);
        mediump float panoMix = (uIsTabletop == 1) ? 0.08 : mix(0.10, 0.85, smoothstep(0.05, 0.85, uSkyBlend));
        mediump float fogAmt = min(1.0 - exp(-dEff * dens), maxFog) * panoMix;
        mediump vec3 hazeLin = mix(vec3(0.22, 0.34, 0.54), vec3(0.36, 0.42, 0.52), uWarmth);
        if (vOptDistKm > 10.0 && uWarmth > 0.001) {
          mediump vec3 viewDir = normalize(uEyePos - vWorldPos);
          mediump float sunCos = max(0.0, dot(-viewDir, sunDir));
          mediump float sc2 = sunCos * sunCos;
          mediump float sc4 = sc2 * sc2;
          mediump float mie = sc4 * sc4 * 0.12 * uWarmth * smoothstep(10.0, 35.0, vOptDistKm);
          hazeLin += vec3(0.30, 0.22, 0.10) * mie;
        }
        litLin = mix(litLin, hazeLin, fogAmt);
      }
    }
  }

  mediump vec3 mapped = clamp((litLin * 0.94 * (2.51 * litLin * 0.94 + 0.03)) / (litLin * 0.94 * (2.43 * litLin * 0.94 + 0.59) + 0.14), 0.0, 1.0);
  mediump vec3 sq = sqrt(mapped);
  mediump vec3 srgbOut = sq * 0.85 + sqrt(sq) * 0.15;
  if (uContours > 0.01) {
    float band = abs(fract((vElevM * 0.001) * 5.0 + 0.5) - 0.5);
    float w = clamp(fwidth(vElevM * 0.001) * 4.0, 0.016, 0.22);
    mediump float line = 1.0 - smoothstep(0.0, w, band);
    srgbOut = mix(srgbOut, vec3(0.12, 0.18, 0.14), line * 0.55 * uContours);
  }
  outColor = vec4(srgbOut, uAlpha);
}
`;

export class SatelliteTileLayer {
  constructor(gl, tracker, caps = {}, options = {}) {
    this.gl = gl;
    this.tracker = tracker;
    this.caps = caps;
    const regionCfg = getActiveRegion?.()?.satelliteTiles || {};
    this.config = Object.freeze({ ...DEFAULT_TILE_CONFIG, ...regionCfg, ...options });
    this.maxTiles = Math.max(8, Math.min(256, Number(this.config.maxTiles) || 192));
    this.cache = new Map();
    this.inFlight = new Map();
    this.failedAt = new Map();
    this._protectedKeys = null;
    this.anisoExt = caps.anisotropyExt
      ? gl.getExtension("EXT_texture_filter_anisotropic") ||
        gl.getExtension("WEBKIT_EXT_texture_filter_anisotropic")
      : null;
    this.prog = createProgram(gl, tracker, TERRAIN_COMMON_VS, TILE_FS);
    this.u = {};
    for (const name of [
      "uViewProj",
      "uHeightMap",
      "uWorldSize",
      "uHeightTexSize",
      "uEyePos",
      "uExag",
      "uPatchN",
      "uCurvK",
      "uBaseM",
      "uUseRG8",
      "uNormalAOShadow",
      "uTileTex",
      "uSatelliteTex",
      "uHasBaseSat",
      "uSunDir",
      "uHazeStrength",
      "uSkyBlend",
      "uWarmth",
      "uContours",
      "uAlpha",
      "uLightingEnhanced",
      "uAtmosTier",
      "uIsTabletop",
      "uTileUvBounds",
      "uTileGeo",
      "uRegionGeo",
    ]) {
      this.u[name] = gl.getUniformLocation(this.prog, name);
    }
    this.vao = null;
    this.instVbo = null;
    this._boundVbo = null;
    this._boundIbo = null;
    this._matchBuf = new Float32Array(MAX_MATCH_INSTANCES * 8);
    this._lastAniso = 0;
    this._generation = 0;
    this.consecutiveErrors = 0;
    this.globalCooldownUntil = 0;
    this.lastDrawCount = 0;
    this.disposed = false;
  }

  get stats() {
    return {
      cachedTiles: this.cache.size,
      maxTiles: this.maxTiles,
      inFlight: this.inFlight.size,
      activeTiles: this.lastDrawCount,
      estimatedBytes: this.estimatedGpuBytes(),
    };
  }

  resetErrorState() {
    this.failedAt.clear();
    this.consecutiveErrors = 0;
    this.globalCooldownUntil = 0;
  }

  estimatedGpuBytes() {
    let total = 0;
    for (const entry of this.cache.values()) total += entry.estBytes;
    return total;
  }

  _ensureVao(terrainCore) {
    const gl = this.gl;
    if (this.vao && this._boundVbo === terrainCore.vbo && this._boundIbo === terrainCore.ibo) {
      return;
    }
    if (this.vao) this.tracker.deleteVertexArray(this.vao);
    if (!this.instVbo) {
      this.instVbo = this.tracker.createBuffer(this._matchBuf.byteLength);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.instVbo);
      gl.bufferData(gl.ARRAY_BUFFER, this._matchBuf.byteLength, gl.DYNAMIC_DRAW);
    }
    this.vao = this.tracker.createVertexArray();
    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, terrainCore.vbo);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 12, 0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, terrainCore.ibo);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.instVbo);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 32, 0);
    gl.vertexAttribDivisor(1, 1);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 4, gl.FLOAT, false, 32, 16);
    gl.vertexAttribDivisor(2, 1);
    gl.bindVertexArray(null);
    this._boundVbo = terrainCore.vbo;
    this._boundIbo = terrainCore.ibo;
  }

  _touch(entry) {
    this.cache.delete(entry.key);
    this.cache.set(entry.key, entry);
  }

  _evictIfNeeded(protectedKeys = null) {
    if (this.cache.size <= this.maxTiles) return;
    for (const [key, entry] of this.cache.entries()) {
      if (this.cache.size <= this.maxTiles) break;
      if (protectedKeys && protectedKeys.has(key)) continue;
      this.cache.delete(key);
      if (entry && entry.tex) this.tracker.deleteTexture(entry.tex);
    }
    if (this.cache.size <= this.maxTiles) return;
    for (const [key, entry] of this.cache.entries()) {
      if (this.cache.size <= this.maxTiles) break;
      this.cache.delete(key);
      if (entry && entry.tex) this.tracker.deleteTexture(entry.tex);
    }
  }

  _uploadTileTexture(source, w, h) {
    const gl = this.gl;
    const estBytes = w > 0 && h > 0 ? Math.round(w * h * 4 * 1.333) : EST_TILE_BYTES;
    const tex = this.tracker.createTexture(estBytes);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.SRGB8_ALPHA8, gl.RGBA, gl.UNSIGNED_BYTE, source);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    if (this.anisoExt && this.caps.maxAnisotropy > 1 && this._lastAniso > 1) {
      gl.texParameterf(
        gl.TEXTURE_2D,
        this.anisoExt.TEXTURE_MAX_ANISOTROPY_EXT,
        Math.min(this._lastAniso, this.caps.maxAnisotropy)
      );
    }
    return { tex, estBytes };
  }

  _isSafeTileUrl(url) {
    try {
      const parsed = new URL(url);
      return parsed.protocol === "https:";
    } catch {
      return false;
    }
  }

  abortStale(wantedKeys = null, _force = false) {
    for (const [key, ctrl] of this.inFlight.entries()) {
      if (!wantedKeys || !wantedKeys.has(key)) {
        try {
          ctrl.abort();
        } catch {}
        this.inFlight.delete(key);
      }
    }
  }

  _requestTile(z, x, y, notifyReady) {
    if (this.disposed || !this.config.enabled) return;
    if (typeof navigator !== "undefined" && navigator.onLine === false) return;
    if (typeof globalThis !== "undefined" && globalThis.__alatauNavActive) return;
    const now = Date.now();
    if (this.globalCooldownUntil && now < this.globalCooldownUntil) return;
    const key = `${z}/${x}/${y}`;
    if (this.cache.has(key) || this.inFlight.has(key)) return;
    if (this.inFlight.size >= (this.config.maxInFlight || 10)) return;
    const prevFail = this.failedAt.get(key) || 0;
    if (prevFail && now - prevFail < (this.config.errorCooldownMs || 30000)) return;
    const url = buildTileUrl(this.config.urlTemplate, z, x, y);
    if (!this._isSafeTileUrl(url)) return;

    const gen = this._generation;
    let controller = typeof AbortController === "function" ? new AbortController() : null;
    let activeEntry = controller || { abort() {} };
    this.inFlight.set(key, activeEntry);

    const finishError = ({ countTowardCooldown = true } = {}) => {
      if (gen !== this._generation) return;
      if (this.inFlight.get(key) === activeEntry) {
        this.inFlight.delete(key);
      }
      const ts = Date.now();
      this.failedAt.set(key, ts);
      if (countTowardCooldown) {
        this.consecutiveErrors += 1;
        if (this.consecutiveErrors >= 5) {
          this.globalCooldownUntil = ts + (this.config.errorCooldownMs || 30000);
        }
      }
    };

    const commitBitmap = (source, w, h) => {
      if (gen !== this._generation || this.disposed) {
        if (gen === this._generation && this.inFlight.get(key) === activeEntry) {
          this.inFlight.delete(key);
        }
        try {
          source?.close?.();
        } catch {}
        return;
      }
      if (this.inFlight.get(key) === activeEntry) {
        this.inFlight.delete(key);
      }
      try {
        const geo = tileBoundsGeo(z, x, y);
        const uv = tileBoundsUV(geo, REGION);
        const { tex, estBytes } = this._uploadTileTexture(source, w, h);
        const entry = {
          key,
          z,
          x,
          y,
          tex,
          estBytes,
          aniso: this._lastAniso,
          loadedAt: typeof performance !== "undefined" ? performance.now() : Date.now(),
          geo,
          uv,
        };
        const prev = this.cache.get(key);
        if (prev && prev.tex) this.tracker.deleteTexture(prev.tex);
        this.cache.set(key, entry);
        this.failedAt.delete(key);
        this.consecutiveErrors = 0;
        this.globalCooldownUntil = 0;
        this._evictIfNeeded(this._protectedKeys);
        if (typeof notifyReady === "function") notifyReady();
      } catch {
        this.failedAt.set(key, Date.now());
      } finally {
        try {
          source?.close?.();
        } catch {}
      }
    };

    if (typeof fetch === "function" && typeof createImageBitmap === "function") {
      const timeoutMs = Math.max(1000, Number(this.config.tileTimeoutMs) || 8000);
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        try {
          controller?.abort();
        } catch {}
      }, timeoutMs);
      fetch(url, { mode: "cors", credentials: "omit", signal: controller ? controller.signal : undefined })
        .then((res) => {
          if (!res || !res.ok) {
            const httpErr = new Error("HTTP " + (res?.status || 0));
            httpErr.status = res?.status || 0;
            throw httpErr;
          }
          const ct = res.headers?.get?.("content-type") || "";
          if (ct && !ct.toLowerCase().startsWith("image/")) {
            throw new Error("Non-image content-type");
          }
          return res.blob();
        })
        .then((blob) => createImageBitmap(blob))
        .then((bmp) => {
          if (!bmp || bmp.width <= 0 || bmp.height <= 0) {
            try {
              bmp?.close?.();
            } catch {}
            throw new Error("Empty tile bitmap");
          }
          commitBitmap(bmp, bmp.width, bmp.height);
        })
        .catch((err) => {
          if (err && err.name === "AbortError" && !timedOut) {
            if (gen === this._generation && this.inFlight.get(key) === activeEntry) {
              this.inFlight.delete(key);
            }
            return;
          }
          finishError({ countTowardCooldown: err?.status !== 404 });
        })
        .finally(() => {
          clearTimeout(timer);
        });
    } else if (typeof Image === "function") {
      const timeoutMs = Math.max(1000, Number(this.config.tileTimeoutMs) || 8000);
      const img = new Image();
      let settled = false;
      let timer = 0;
      const cleanup = () => {
        if (timer) {
          clearTimeout(timer);
          timer = 0;
        }
        img.onload = null;
        img.onerror = null;
      };
      activeEntry = {
        abort() {
          if (settled) return;
          settled = true;
          cleanup();
          try {
            img.src = "";
          } catch {}
        },
      };
      this.inFlight.set(key, activeEntry);
      timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        cleanup();
        try {
          img.src = "";
        } catch {}
        finishError({ countTowardCooldown: true });
      }, timeoutMs);
      img.crossOrigin = "anonymous";
      img.onload = () => {
        if (settled) return;
        settled = true;
        cleanup();
        commitBitmap(img, img.naturalWidth || 256, img.naturalHeight || 256);
      };
      img.onerror = () => {
        if (settled) return;
        settled = true;
        cleanup();
        finishError({ countTowardCooldown: true });
      };
      img.src = url;
    } else {
      finishError();
    }
  }

  _findFallbackAncestor(z, x, y) {
    const minZ = this.config.minZoom ?? 13;
    for (let pz = z - 1; pz >= minZ; pz--) {
      const shift = z - pz;
      const key = `${pz}/${x >> shift}/${y >> shift}`;
      const entry = this.cache.get(key);
      if (entry) return entry;
    }
    return null;
  }

  _tileFrustumDist(camera, terrainCore, z, tx, ty) {
    const exag = Math.max(0.0, camera.effectiveExag ?? camera.exag ?? 1.0);
    const curvK =
      camera.earthCurvature && camera.cameraProjection === "realistic" ? EARTH_CURV_K : 0.0;
    const halfW = WIDTH * 0.5;
    const halfD = DEPTH * 0.5;
    const ex = camera.eyePos[0];
    const ey = camera.eyePos[1];
    const ez = camera.eyePos[2];
    const demMinKm = terrainCore.dem ? (terrainCore.dem.minM - REGION.base) * 0.001 : FLOOR;
    const demMaxKm = terrainCore.dem ? (terrainCore.dem.maxM - REGION.base) * 0.001 : 4.5;
    const geo = tileBoundsGeo(z, tx, ty);
    const uv = tileBoundsUV(geo, REGION);
    const minX = Math.max(-halfW, (uv.u0 - 0.5) * WIDTH);
    const maxX = Math.min(halfW, (uv.u1 - 0.5) * WIDTH);
    const minZ = Math.max(-halfD, (uv.v0 - 0.5) * DEPTH);
    const maxZ = Math.min(halfD, (uv.v1 - 0.5) * DEPTH);
    if (maxX <= minX || maxZ <= minZ) return null;
    let minY = demMinKm * exag - 0.25;
    const maxY = demMaxKm * exag + 0.15;
    if (curvK > 0) {
      const mx = (minX + maxX) * 0.5;
      const mz = (minZ + maxZ) * 0.5;
      const d2 =
        (Math.abs(mx - ex) + (maxX - minX) * 0.5) ** 2 +
        (Math.abs(mz - ez) + (maxZ - minZ) * 0.5) ** 2;
      minY -= curvK * d2;
    }
    if (!camera.boxInFrustum(minX, minY, minZ, maxX, maxY, maxZ)) return null;
    const cx = clamp(ex, minX, maxX);
    const cz = clamp(ez, minZ, maxZ);
    const cy = clamp(ey, demMinKm * exag, demMaxKm * exag);
    return Math.hypot(cx - ex, cy - ey, cz - ez);
  }

  _collectLodTiles(camera, terrainCore, dpr) {
    const minZ = this.config.minZoom ?? 13;
    const maxZ = this.config.maxZoom ?? 17;
    const maxVisible = this.config.maxVisibleTiles || 64;
    const midLat = ((REGION.north + REGION.south) * 0.5 * Math.PI) / 180;
    const eqKmPerPxZ0 = 156.54303392 * Math.cos(midLat);
    const effDpr = clamp(Number(dpr) || 1, 1, 2.0);
    const isRealistic = camera.cameraProjection === "realistic";
    const xMin = lonToTileX(REGION.west, minZ);
    const xMax = lonToTileX(REGION.east, minZ);
    const yMin = latToTileY(REGION.north, minZ);
    const yMax = latToTileY(REGION.south, minZ);

    const roots = [];
    let closestDistKm = Infinity;
    for (let ty = yMin; ty <= yMax; ty++) {
      for (let tx = xMin; tx <= xMax; tx++) {
        const d = this._tileFrustumDist(camera, terrainCore, minZ, tx, ty);
        if (d === null) continue;
        roots.push({ z: minZ, x: tx, y: ty, distKm: d });
        if (d < closestDistKm) closestDistKm = d;
      }
    }
    if (roots.length === 0 || !shouldActivateLod(closestDistKm, camera, effDpr, this.config, REGION)) {
      return [];
    }

    const idealZAt = (distKm) => {
      const cssPxPerKm = isRealistic
        ? (camera.focalPx || 900) / Math.max(0.5, distKm)
        : camera.orthoScalePxPerKm || camera.scale || 20;
      return Math.log2(eqKmPerPxZ0 * Math.max(1, cssPxPerKm * effDpr));
    };

    // Keep only roots that actually benefit from Esri detail so distant ridges stay on the
    // seamless Sentinel-2 base instead of starving close oblique tiles at z=13.
    const qualRoots = [];
    for (const r of roots) {
      const idealZ = idealZAt(r.distKm);
      if (idealZ >= minZ - 0.15) {
        qualRoots.push({
          key: `${r.z}/${r.x}/${r.y}`,
          z: r.z,
          x: r.x,
          y: r.y,
          distKm: r.distKm,
          deficit: idealZ - r.z,
        });
      }
    }
    if (qualRoots.length === 0) return [];

    // Sort closest-first and reserve budget so near tiles can refine up to z=15..17.
    qualRoots.sort((a, b) => a.distKm - b.distKm);
    const maxInitialRoots = Math.max(12, Math.floor(maxVisible * 0.45));
    const leaves = qualRoots.slice(0, maxInitialRoots);

    const SPLIT_THRESHOLD = 0.32;
    while (leaves.length < maxVisible) {
      let bestIdx = -1;
      let bestDeficit = SPLIT_THRESHOLD;
      for (let i = 0; i < leaves.length; i++) {
        const l = leaves[i];
        if (l.z < maxZ && l.deficit > bestDeficit) {
          bestDeficit = l.deficit;
          bestIdx = i;
        }
      }
      if (bestIdx < 0) break;
      const parent = leaves[bestIdx];
      const nz = parent.z + 1;
      const cx = parent.x * 2;
      const cy = parent.y * 2;
      const children = [];
      for (let oy = 0; oy < 2; oy++) {
        for (let ox = 0; ox < 2; ox++) {
          const cd = this._tileFrustumDist(camera, terrainCore, nz, cx + ox, cy + oy);
          if (cd === null) continue;
          children.push({
            key: `${nz}/${cx + ox}/${cy + oy}`,
            z: nz,
            x: cx + ox,
            y: cy + oy,
            distKm: cd,
            deficit: idealZAt(cd) - nz,
          });
        }
      }
      if (children.length === 0 || leaves.length - 1 + children.length > maxVisible) {
        parent.deficit = -Infinity;
        continue;
      }
      leaves.splice(bestIdx, 1, ...children);
    }

    // Sort front-to-back so near tiles get network priority.
    leaves.sort((a, b) => a.distKm - b.distKm);
    return leaves;
  }

  draw(terrainCore, materials, camera, state, profile, nInst, preAtmos = null, notifyReady = null) {
    if (
      this.disposed ||
      !this.config.enabled ||
      state.hdSatellite === false ||
      (typeof navigator !== "undefined" && navigator.onLine === false) ||
      state.surfaceMode !== "satellite" ||
      !terrainCore?.quadtree ||
      !materials?.normalAoTex ||
      nInst <= 0
    ) {
      this.abortStale(null);
      this.lastDrawCount = 0;
      return 0;
    }

    const dpr = typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1;
    const wanted = this._collectLodTiles(camera, terrainCore, Math.min(dpr, 2.0));
    if (wanted.length === 0) {
      this.abortStale(null);
      this.lastDrawCount = 0;
      return 0;
    }

    const baseAniso = Math.max(1, Number(profile?.aniso) || 2);
    const profileAniso = profile?.id === "eco" ? baseAniso : Math.max(baseAniso, 8);
    this._lastAniso = profileAniso;
    const wantedSet = new Set(wanted.map((t) => t.key));
    this._protectedKeys = wantedSet;
    this.abortStale(wantedSet);

    const drawMap = new Map();
    for (const item of wanted) {
      const cached = this.cache.get(item.key);
      if (cached) {
        this._touch(cached);
        drawMap.set(cached.key, cached);
      } else {
        this._requestTile(item.z, item.x, item.y, notifyReady);
        const parent = this._findFallbackAncestor(item.z, item.x, item.y);
        if (parent && !drawMap.has(parent.key)) {
          this._touch(parent);
          drawMap.set(parent.key, parent);
        }
      }
    }
    this._protectedKeys = new Set([...wantedSet, ...drawMap.keys()]);
    if (drawMap.size === 0) {
      this.lastDrawCount = 0;
      return 0;
    }

    // Draw coarser parent fallbacks first, then target-zoom tiles on top.
    const drawList = [...drawMap.values()].sort((a, b) => a.z - b.z);
    this._ensureVao(terrainCore);

    const gl = this.gl;
    const atmos = preAtmos || computeAtmosphereParams(camera, state);
    const exag = camera.effectiveExag ?? camera.exag ?? 1.0;
    const curvK =
      camera.earthCurvature && camera.cameraProjection === "realistic" ? EARTH_CURV_K : 0.0;
    const isTabletop =
      camera.cameraProjection === "tabletop" || camera.cameraProjection === "2d" ? 1 : 0;
    const now = typeof performance !== "undefined" ? performance.now() : Date.now();
    const fadeMs = Math.max(1, this.config.fadeMs || 220);
    const instSrc = terrainCore.instanceData;
    const matchBuf = this._matchBuf;
    let needsFadeRedraw = false;
    let drawCalls = 0;

    gl.useProgram(this.prog);
    gl.bindVertexArray(this.vao);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, terrainCore.heightTex);
    gl.uniform1i(this.u.uHeightMap, 0);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, materials.normalAoTex);
    gl.uniform1i(this.u.uNormalAOShadow, 1);
    gl.uniform1i(this.u.uTileTex, 2);
    const hasBaseSat = Boolean(materials.hasSat && materials.satTex);
    gl.activeTexture(gl.TEXTURE3);
    gl.bindTexture(gl.TEXTURE_2D, materials.satTex || null);
    gl.uniform1i(this.u.uSatelliteTex, 3);
    gl.uniform1i(this.u.uHasBaseSat, hasBaseSat ? 1 : 0);

    gl.uniformMatrix4fv(this.u.uViewProj, false, camera.viewProj);
    gl.uniform2f(this.u.uWorldSize, WIDTH, DEPTH);
    gl.uniform2f(this.u.uHeightTexSize, terrainCore.dem.nx, terrainCore.dem.ny);
    gl.uniform3fv(this.u.uEyePos, camera.eyePos);
    gl.uniform1f(this.u.uExag, exag);
    gl.uniform1f(this.u.uPatchN, PATCH_N);
    gl.uniform1f(this.u.uCurvK, curvK);
    gl.uniform1f(this.u.uBaseM, REGION.base);
    gl.uniform1i(this.u.uUseRG8, terrainCore.useRG8 ? 1 : 0);
    gl.uniform3fv(this.u.uSunDir, atmos.sunDir);
    gl.uniform1f(this.u.uHazeStrength, atmos.hazeStrength);
    gl.uniform1f(this.u.uSkyBlend, atmos.skyBlend);
    gl.uniform1f(this.u.uWarmth, atmos.warmth);
    gl.uniform1f(this.u.uContours, state.contours ? 1.0 : 0.0);
    gl.uniform1i(
      this.u.uLightingEnhanced,
      state.lightingEnhanced && camera.cameraProjection !== "2d" ? 1 : 0
    );
    gl.uniform1i(this.u.uAtmosTier, profile?.atmosTier ?? 2);
    gl.uniform1i(this.u.uIsTabletop, isTabletop);
    gl.uniform4f(this.u.uRegionGeo, REGION.west, REGION.south, REGION.east, REGION.north);

    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.depthMask(false);
    gl.depthFunc(gl.LEQUAL);
    gl.enable(gl.POLYGON_OFFSET_FILL);
    gl.polygonOffset(0.5, 1.0);

    gl.activeTexture(gl.TEXTURE2);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.instVbo);
    const maxInst = Math.min(nInst, terrainCore.maxInstances || nInst);

    for (const entry of drawList) {
      const { u0, v0, u1, v1 } = entry.uv;
      let matchCount = 0;
      for (let i = 0; i < maxInst && matchCount < MAX_MATCH_INSTANCES; i++) {
        const sOff = i * 8;
        const pU0 = instSrc[sOff];
        const pV0 = instSrc[sOff + 1];
        const pU1 = pU0 + instSrc[sOff + 2];
        const pV1 = pV0 + instSrc[sOff + 3];
        if (pU1 < u0 || pU0 > u1 || pV1 < v0 || pV0 > v1) continue;
        const dOff = matchCount * 8;
        matchBuf[dOff] = instSrc[sOff];
        matchBuf[dOff + 1] = instSrc[sOff + 1];
        matchBuf[dOff + 2] = instSrc[sOff + 2];
        matchBuf[dOff + 3] = instSrc[sOff + 3];
        matchBuf[dOff + 4] = instSrc[sOff + 4];
        matchBuf[dOff + 5] = instSrc[sOff + 5];
        matchBuf[dOff + 6] = instSrc[sOff + 6];
        matchBuf[dOff + 7] = instSrc[sOff + 7];
        matchCount++;
      }
      if (matchCount === 0) continue;

      const alpha = clamp((now - entry.loadedAt) / fadeMs, 0, 1);
      if (alpha < 0.999) needsFadeRedraw = true;

      gl.bufferSubData(gl.ARRAY_BUFFER, 0, matchBuf.subarray(0, matchCount * 8));
      gl.bindTexture(gl.TEXTURE_2D, entry.tex);
      if (this.anisoExt && this.caps.maxAnisotropy > 1 && entry.aniso !== profileAniso) {
        entry.aniso = profileAniso;
        gl.texParameterf(
          gl.TEXTURE_2D,
          this.anisoExt.TEXTURE_MAX_ANISOTROPY_EXT,
          Math.min(profileAniso, this.caps.maxAnisotropy)
        );
      }
      gl.uniform4f(this.u.uTileUvBounds, u0, v0, u1, v1);
      gl.uniform4f(this.u.uTileGeo, entry.geo.west, entry.geo.south, entry.geo.east, entry.geo.north);
      gl.uniform1f(this.u.uAlpha, alpha);
      gl.drawElementsInstanced(
        gl.TRIANGLES,
        terrainCore.patch.indices.length,
        gl.UNSIGNED_SHORT,
        0,
        matchCount
      );
      drawCalls++;
    }

    gl.disable(gl.POLYGON_OFFSET_FILL);
    gl.depthMask(true);
    gl.disable(gl.BLEND);
    gl.bindVertexArray(null);

    this.lastDrawCount = drawCalls;
    if (needsFadeRedraw && typeof notifyReady === "function") notifyReady();
    return drawCalls;
  }

  clearCache() {
    this._generation += 1;
    this.abortStale(null);
    for (const entry of this.cache.values()) {
      if (entry && entry.tex) this.tracker.deleteTexture(entry.tex);
    }
    this.cache.clear();
    this.failedAt.clear();
    this._protectedKeys = null;
    this.consecutiveErrors = 0;
    this.globalCooldownUntil = 0;
    this.lastDrawCount = 0;
  }

  setRegionConfig(region) {
    this.clearCache();
    const regionCfg = region?.satelliteTiles || getActiveRegion?.()?.satelliteTiles || {};
    this.config = Object.freeze({ ...DEFAULT_TILE_CONFIG, ...regionCfg });
    this.maxTiles = Math.max(8, Math.min(256, Number(this.config.maxTiles) || 192));
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.clearCache();
    if (this.vao) this.tracker.deleteVertexArray(this.vao);
    if (this.instVbo) this.tracker.deleteBuffer(this.instVbo);
    if (this.prog) this.tracker.deleteProgram(this.prog);
    this.vao = null;
    this.instVbo = null;
    this.prog = null;
  }
}
