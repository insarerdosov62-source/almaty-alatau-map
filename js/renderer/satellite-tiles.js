import {
  REGION,
  WIDTH,
  DEPTH,
  FLOOR,
  EARTH_CURV_K,
  clamp,
  getActiveRegion,
} from "./elevation-service.js?v=109";
import { PATCH_N, TERRAIN_COMMON_VS, createProgram } from "./terrain-core.js?v=109";
import { computeAtmosphereParams } from "./sky-atmosphere.js?v=109";

const MAX_MERC_LAT = 85.05112878;
const MAX_MATCH_INSTANCES = 1024;
const EST_TILE_BYTES = Math.round(256 * 256 * 4 * 1.333);

export const DEFAULT_TILE_CONFIG = Object.freeze({
  enabled: true,
  urlTemplate:
    "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
  minZoom: 11,
  maxZoom: 17,
  maxTiles: 384,
  maxInFlight: 16,
  maxVisibleTiles: 144,
  fadeMs: 180,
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
  // Activate Esri tiles earlier across mid-range overview and oblique views while keeping far horizon on Sentinel-2 4K.
  const idealZ = Math.log2(eqKmPerPxZ0 * pxPerKm);
  return idealZ >= (cfg.minZoom ?? 12) - 0.25;
}

const TILE_FS = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2DArray;

uniform highp sampler2D uHeightMap;
uniform highp sampler2D uPatchHeightMap;
uniform vec2 uPatchTexSize;
uniform vec4 uPatchUV;
uniform int uPatchEnabled;
uniform vec2 uWorldSize;
uniform vec2 uHeightTexSize;
uniform float uBaseM;
uniform int uUseRG8;
uniform sampler2D uNormalAOShadow;
uniform sampler2D uTileTex;
uniform sampler2D uSatelliteTex;
uniform sampler2DArray uDetailArr;
uniform int uHasBaseSat;
uniform int uDetailTier;
uniform float uExag;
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

float sampleHeightKmFS(vec2 uv) {
  vec2 cuv = clamp(uv, 0.0, 1.0);
  if (uPatchEnabled == 1 &&
      cuv.x >= uPatchUV.x && cuv.x <= uPatchUV.z &&
      cuv.y >= uPatchUV.y && cuv.y <= uPatchUV.w) {
    vec2 puv = clamp((cuv - uPatchUV.xy) / max(vec2(1e-6), uPatchUV.zw - uPatchUV.xy), 0.0, 1.0);
    vec2 ppx = puv * (uPatchTexSize - 1.0);
    ivec2 pi0 = ivec2(clamp(floor(ppx), vec2(0.0), uPatchTexSize - 2.0));
    vec2 pf = ppx - vec2(pi0);
    float p00 = texelFetch(uPatchHeightMap, pi0, 0).r;
    float p10 = texelFetch(uPatchHeightMap, pi0 + ivec2(1, 0), 0).r;
    float p01 = texelFetch(uPatchHeightMap, pi0 + ivec2(0, 1), 0).r;
    float p11 = texelFetch(uPatchHeightMap, pi0 + ivec2(1, 1), 0).r;
    return mix(mix(p00, p10, pf.x), mix(p01, p11, pf.x), pf.y);
  }
  vec2 px = cuv * (uHeightTexSize - 1.0);
  ivec2 i0 = ivec2(clamp(floor(px), vec2(0.0), uHeightTexSize - 2.0));
  vec2 f = px - vec2(i0);
  if (uUseRG8 == 0) {
    float h00 = texelFetch(uHeightMap, i0, 0).r;
    float h10 = texelFetch(uHeightMap, i0 + ivec2(1, 0), 0).r;
    float h01 = texelFetch(uHeightMap, i0 + ivec2(0, 1), 0).r;
    float h11 = texelFetch(uHeightMap, i0 + ivec2(1, 1), 0).r;
    return mix(mix(h00, h10, f.x), mix(h01, h11, f.x), f.y);
  }
  vec2 c00 = texelFetch(uHeightMap, i0, 0).rg;
  vec2 c10 = texelFetch(uHeightMap, i0 + ivec2(1, 0), 0).rg;
  vec2 c01 = texelFetch(uHeightMap, i0 + ivec2(0, 1), 0).rg;
  vec2 c11 = texelFetch(uHeightMap, i0 + ivec2(1, 1), 0).rg;
  float h00 = (c00.r * 65280.0 + c00.g * 255.0) / 65535.0 * 6.5 - 0.5;
  float h10 = (c10.r * 65280.0 + c10.g * 255.0) / 65535.0 * 6.5 - 0.5;
  float h01 = (c01.r * 65280.0 + c01.g * 255.0) / 65535.0 * 6.5 - 0.5;
  float h11 = (c11.r * 65280.0 + c11.g * 255.0) / 65535.0 * 6.5 - 0.5;
  return mix(mix(h00, h10, f.x), mix(h01, h11, f.x), f.y);
}

void main() {
  float lon = mix(uRegionGeo.x, uRegionGeo.z, vUV.x);
  float lat = mix(uRegionGeo.w, uRegionGeo.y, vUV.y);
  float tileU = (lon - uTileGeo.x) / max(1e-6, uTileGeo.z - uTileGeo.x);
  float mercTop = mercatorY(uTileGeo.w);
  float mercBot = mercatorY(uTileGeo.y);
  float tileV = (mercatorY(lat) - mercTop) / max(1e-6, mercBot - mercTop);
  vec2 tUV = clamp(vec2(tileU, tileV), 0.002, 0.998);
  vec2 dtx = clamp(dFdx(tUV) * 0.75, vec2(-0.015), vec2(0.015));
  vec2 dty = clamp(dFdy(tUV) * 0.75, vec2(-0.015), vec2(0.015));
  if (vSkirt > 0.5) discard;
  if (vUV.x < uTileUvBounds.x || vUV.x > uTileUvBounds.z ||
      vUV.y < uTileUvBounds.y || vUV.y > uTileUvBounds.w) {
    discard;
  }

  mediump vec4 naos = texture(uNormalAOShadow, vUV);
  mediump float nx = naos.r * 2.0 - 1.0;
  mediump float nz = naos.g * 2.0 - 1.0;
  mediump float ny = sqrt(max(0.0, 1.0 - nx * nx - nz * nz));
  mediump vec3 nPhys = normalize(vec3(nx, ny, nz));
  mediump float ao = naos.b;
  mediump float shd = naos.a;
  float sharpFade = (uDetailTier >= 1) ? (1.0 - smoothstep(18.0, 52.0, vOptDistKm)) : 0.0;
  float closeFade = (uDetailTier >= 1) ? (1.0 - smoothstep(4.5, 22.0, vOptDistKm)) : 0.0;
  float ultraFade = (uDetailTier >= 2) ? (1.0 - smoothstep(2.0, 10.0, vOptDistKm)) : 0.0;
  float hPixM = vElevM;
  bool hasHPix = false;
  float ridgeCurv = 0.0;
  if (sharpFade > 0.01) {
    bool inPatch = (uPatchEnabled == 1 && vUV.x >= uPatchUV.x && vUV.x <= uPatchUV.z && vUV.y >= uPatchUV.y && vUV.y <= uPatchUV.w);
    vec2 duv = inPatch
      ? (uPatchUV.zw - uPatchUV.xy) / max(vec2(1.0), uPatchTexSize - 1.0)
      : 1.0 / max(vec2(1.0), uHeightTexSize - 1.0);
    float hC = sampleHeightKmFS(vUV);
    hasHPix = true;
    vec2 dNorm = inPatch ? duv * 1.0 : duv * 1.15;
    float xL = max(0.0, vUV.x - dNorm.x);
    float xR = min(1.0, vUV.x + dNorm.x);
    float yU = max(0.0, vUV.y - dNorm.y);
    float yD = min(1.0, vUV.y + dNorm.y);
    float hTL = sampleHeightKmFS(vec2(xL, yU));
    float hTR = sampleHeightKmFS(vec2(xR, yU));
    float hBL = sampleHeightKmFS(vec2(xL, yD));
    float hBR = sampleHeightKmFS(vec2(xR, yD));
    float spanX = max(1e-5, (xR - xL) * uWorldSize.x);
    float spanZ = max(1e-5, (yD - yU) * uWorldSize.y);
    float dHdX = 0.5 * ((hTR + hBR) - (hTL + hBL)) / spanX;
    float dHdZ = 0.5 * ((hBL + hBR) - (hTL + hTR)) / spanZ;
    vec3 nSharp = normalize(vec3(-dHdX, 1.0, -dHdZ));
    nPhys = normalize(mix(nPhys, nSharp, sharpFade * (inPatch ? 0.92 : 0.42)));
    float avgDiag = 0.25 * (hTL + hTR + hBL + hBR);
    float lapM = (hC - avgDiag) * 1000.0;
    ridgeCurv = clamp(lapM / (inPatch ? 6.0 : 18.0), -1.0, 1.0) * sharpFade;
    hPixM = mix(hC, avgDiag, inPatch ? 0.20 : 0.48) * 1000.0 + uBaseM;
    vec2 sOff = (1.0 / max(vec2(1.0), uHeightTexSize - 1.0)) * 0.90;
    vec2 s0 = texture(uNormalAOShadow, clamp(vUV + vec2(-sOff.x, -sOff.y), 0.0, 1.0)).ba;
    vec2 s1 = texture(uNormalAOShadow, clamp(vUV + vec2( sOff.x, -sOff.y), 0.0, 1.0)).ba;
    vec2 s2 = texture(uNormalAOShadow, clamp(vUV + vec2(-sOff.x,  sOff.y), 0.0, 1.0)).ba;
    vec2 s3 = texture(uNormalAOShadow, clamp(vUV + vec2( sOff.x,  sOff.y), 0.0, 1.0)).ba;
    vec2 sAvg = vec2(ao, shd) * 0.36 + (s0 + s1 + s2 + s3) * 0.16;
    ao = mix(ao, sAvg.x, sharpFade * 0.65);
    shd = mix(shd, sAvg.y, sharpFade * 0.85);
  }
  mediump vec3 nShade = uExag > 1.01 ? normalize(vec3(nPhys.x * uExag, nPhys.y, nPhys.z * uExag)) : nPhys;
  mediump float castShadow = mix(1.0, 0.62 + 0.38 * shd, 0.65);

  mediump float wallW = 1.0 - smoothstep(0.42, 0.80, nPhys.y);
  mediump float sheerWall = 1.0 - smoothstep(0.24, 0.52, nPhys.y);
  mediump vec3 tileLin = texture(uTileTex, tUV).rgb;
  // Soften stretched vertical stripes on sheer (>60 deg) walls while keeping 100% crisp imagery on ridges & valleys
  if (sheerWall > 0.02) {
    mediump vec3 tileSoft = textureLod(uTileTex, tUV, 2.0).rgb;
    tileLin = mix(tileLin, tileSoft, sheerWall * 0.48);
  }
  // Oblique-safe screen-space unsharp mask (tapered on sheer walls so stretched stripes aren't amplified)
  mediump vec3 tileBlur = 0.25 * (
    texture(uTileTex, clamp(tUV + dtx, 0.002, 0.998)).rgb +
    texture(uTileTex, clamp(tUV - dtx, 0.002, 0.998)).rgb +
    texture(uTileTex, clamp(tUV + dty, 0.002, 0.998)).rgb +
    texture(uTileTex, clamp(tUV - dty, 0.002, 0.998)).rgb
  );
  mediump vec3 sharpLin = max(vec3(0.0), tileLin + (tileLin - tileBlur) * (0.28 * (1.0 - sheerWall * 0.75)));
  mediump vec3 albedoLin = sharpLin;
  if (uHasBaseSat == 1) {
    // Harmonize coarse seasonal tint & exposure toward the seamless summer Sentinel-2 base while keeping 100% of z=13..17 detail
    mediump vec3 tileLow = textureLod(uTileTex, tUV, 4.5).rgb;
    mediump vec3 baseLow = textureLod(uSatelliteTex, vUV, 1.5).rgb;
    mediump float tileLowLum = dot(tileLow, vec3(0.2126, 0.7152, 0.0722));
    mediump float baseLowLum = dot(baseLow, vec3(0.2126, 0.7152, 0.0722));
    mediump float tileLum = dot(sharpLin, vec3(0.2126, 0.7152, 0.0722));
    mediump float lumScale = clamp((baseLowLum + 0.035) / (tileLowLum + 0.035), 0.76, 1.32);
    mediump vec3 rawRatio = (baseLow + vec3(0.030)) / (tileLow + vec3(0.030));
    mediump vec3 chromaRatio = clamp(rawRatio / max(lumScale, 0.001), 0.72, 1.35);
    mediump vec3 harmLin = sharpLin * (chromaRatio * mix(1.0, lumScale, 0.55));
    mediump float snowGuard = 1.0 - smoothstep(0.50, 0.88, max(tileLum, baseLowLum)) * 0.50;
    albedoLin = mix(sharpLin, harmLin, 0.72 * snowGuard);
  }
  // Balanced biplanar micro-detail on steep faces (clean on pale Dolomites limestone & dark Alps granite alike)
  if (closeFade > 0.01) {
    mediump float albLum = dot(albedoLin, vec3(0.2126, 0.7152, 0.0722));
    mediump float snowLike = smoothstep(mix(0.38, 0.68, wallW), mix(0.65, 0.90, wallW), albLum);
    mediump float detLayer = snowLike > 0.55 ? 2.0 : 0.0;
    float invExag = 1.0 / max(uExag, 1.0);
    vec2 wallUV = abs(nPhys.x) > abs(nPhys.z)
      ? vec2(vWorldPos.z, vWorldPos.y * invExag)
      : vec2(vWorldPos.x, vWorldPos.y * invExag);
    mediump vec3 dTop = texture(uDetailArr, vec3(vWorldPos.xz * 10.0, detLayer)).rgb;
    mediump vec3 dDet = dTop;
    if (wallW > 0.02) {
      mediump vec3 dWall = texture(uDetailArr, vec3(wallUV * 10.0, detLayer)).rgb;
      dDet = mix(dTop, dWall, wallW);
    }
    if (ultraFade > 0.01) {
      vec2 hiUV = mix(vWorldPos.xz, wallUV, wallW);
      mediump vec3 dHi = texture(uDetailArr, vec3(hiUV * 26.0, detLayer)).rgb;
      dDet = mix(dDet, dHi, ultraFade * 0.34);
    }
    mediump float rockStrength = closeFade * (0.28 + 0.56 * wallW);
    mediump float modContrast = mix(0.84 + 0.32 * dDet.r, 0.94 + 0.12 * dDet.r, snowLike);
    albedoLin *= mix(1.0, modContrast, rockStrength * 0.45);
    mediump float nAmp = mix(0.36, 0.14, snowLike) * rockStrength;
    mediump vec2 dN = (dDet.gb * 2.0 - 1.0) * nAmp;
    mediump vec3 nWallPerturb = abs(nPhys.x) > abs(nPhys.z)
      ? vec3(0.0, dN.y, dN.x)
      : vec3(dN.x, dN.y, 0.0);
    nShade = normalize(nShade + mix(vec3(dN.x, 0.0, dN.y), nWallPerturb, wallW));
  }
  mediump float curvGain = ridgeCurv >= 0.0 ? ridgeCurv * 0.14 : ridgeCurv * 0.20;
  albedoLin *= clamp(1.0 + curvGain, 0.76, 1.18);
  ao = clamp(ao * (1.0 + min(0.0, ridgeCurv) * 0.24), 0.24, 1.0);

  // High-pass HD tile micro-normals & cavity AO (slope & rock/ice gated, tapered on sheer walls)
  mediump float hdMicroW = 0.0;
  if (uDetailTier >= 1 && sharpFade > 0.01) {
    mediump float hdSlopeG = smoothstep(0.92, 0.54, nPhys.y);
    mediump float hdSheerT = 1.0 - sheerWall * 0.58;
    mediump float hdGreenCut = 1.0 - clamp((albedoLin.g - max(albedoLin.r, albedoLin.b)) * 4.5, 0.0, 0.85);
    hdMicroW = hdSlopeG * hdSheerT * hdGreenCut * sharpFade;
    if (hdMicroW > 0.01) {
      const vec2 kTileStep = vec2(1.0 / 256.0);
      mediump vec3 kLum = vec3(0.2126, 0.7152, 0.0722);
      mediump float lC = dot(sharpLin, kLum);
      mediump float lL = dot(texture(uTileTex, clamp(tUV + vec2(-kTileStep.x, 0.0), 0.002, 0.998)).rgb, kLum);
      mediump float lR = dot(texture(uTileTex, clamp(tUV + vec2( kTileStep.x, 0.0), 0.002, 0.998)).rgb, kLum);
      mediump float lU = dot(texture(uTileTex, clamp(tUV + vec2(0.0, -kTileStep.y), 0.002, 0.998)).rgb, kLum);
      mediump float lD = dot(texture(uTileTex, clamp(tUV + vec2(0.0,  kTileStep.y), 0.002, 0.998)).rgb, kLum);
      mediump float lBlur = dot(textureLod(uTileTex, tUV, 2.2).rgb, kLum);
      mediump float hp = clamp(lC - lBlur, -0.35, 0.35);
      mediump vec2 hdGrad = clamp(vec2(lR - lL, lD - lU) * 2.8, vec2(-0.42), vec2(0.42)) * hdMicroW;
      nShade = normalize(nShade + vec3(-hdGrad.x, 0.0, -hdGrad.y));
      albedoLin *= clamp(1.0 + clamp(hp * 0.75, -0.16, 0.14) * hdMicroW, 0.80, 1.16);
      ao = clamp(ao * (1.0 + min(0.0, hp) * 0.42 * hdMicroW), 0.20, 1.0);
    }
  }

  const mediump vec3 kBaseDir = normalize(vec3(-0.55, 0.68, -0.48));
  mediump float baseNdl = clamp(dot(nShade, kBaseDir) * 0.5 + 0.5, 0.0, 1.0);
  mediump float baseHemi = 0.5 + 0.5 * nShade.y;
  mediump float baseHill = mix(0.26, 1.18, baseNdl) * mix(0.70, 1.06, baseHemi);
  mediump float baseAo = mix(1.0, ao, mix(0.28, 0.52, hdMicroW));
  mediump vec3 litLin = albedoLin * mix(1.0, baseHill * baseAo, mix(0.30, 0.54, hdMicroW)) * 1.05;

  if (uLightingEnhanced == 1) {
    mediump vec3 sunDir = uSunDir;
    mediump vec3 crossDir = normalize(vec3(-sunDir.x * 0.75 + 0.25, 0.62, -sunDir.z * 0.75 - 0.25));
    mediump float ndl = max(0.0, dot(nShade, sunDir));
    mediump float wrapNdl = max(0.0, (dot(nShade, sunDir) + 0.16) / 1.16);
    mediump float direct = mix(ndl, wrapNdl, 0.18) * castShadow;
    mediump float crossNdl = max(0.0, dot(nShade, crossDir));
    mediump vec3 sunCol = mix(vec3(1.16, 1.08, 0.94), vec3(1.26, 0.96, 0.64), uWarmth);
    mediump vec3 skyCol = vec3(0.28, 0.35, 0.46);
    mediump vec3 bounceCol = vec3(0.10, 0.10, 0.09);
    mediump float aoSoft = 0.42 + 0.58 * ao;
    mediump float shadowFill = (1.0 - clamp(direct * 1.5, 0.0, 1.0)) * aoSoft;
    mediump vec3 enhIrradiance = sunCol * direct * 0.98
      + vec3(0.32, 0.38, 0.48) * crossNdl * 0.56 * aoSoft
      + skyCol * aoSoft * baseHemi * 0.48
      + bounceCol * (1.0 - baseHemi) * aoSoft * 0.28
      + vec3(0.10, 0.11, 0.13) * shadowFill;
    litLin = mix(litLin, albedoLin * enhIrradiance, 0.30);
    if (uHazeStrength > 0.01) {
      mediump float fogStart = (uIsTabletop == 1) ? 20.0 : mix(18.0, 12.0, uSkyBlend);
      mediump float dEff = max(0.0, vOptDistKm - fogStart);
      if (dEff > 0.01) {
        mediump float hScale = exp(-max(0.0, vElevM - 700.0) / 2600.0);
        mediump float dens = (uAtmosTier >= 2 ? 0.0092 * (0.35 + 0.65 * hScale) : 0.0068) * uHazeStrength;
        mediump float maxFog = (uIsTabletop == 1) ? 0.04 : mix(0.09, 0.34, uSkyBlend);
        mediump float panoMix = (uIsTabletop == 1) ? 0.06 : mix(0.08, 0.78, smoothstep(0.05, 0.85, uSkyBlend));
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

  mediump vec3 mapped = clamp((litLin * 1.12 * (2.51 * litLin * 1.12 + 0.03)) / (litLin * 1.12 * (2.43 * litLin * 1.12 + 0.59) + 0.14), 0.0, 1.0);
  mediump vec3 sq = sqrt(mapped);
  mediump vec3 srgbOut = sq * 0.92 + sqrt(sq) * 0.08;
  if (uContours > 0.01) {
    float cElevM = hPixM;
    if (!hasHPix) {
      vec2 duv = 1.0 / max(vec2(1.0), uHeightTexSize - 1.0);
      float hC = sampleHeightKmFS(vUV);
      vec2 dNorm = duv * 1.15;
      float xL = max(0.0, vUV.x - dNorm.x);
      float xR = min(1.0, vUV.x + dNorm.x);
      float yU = max(0.0, vUV.y - dNorm.y);
      float yD = min(1.0, vUV.y + dNorm.y);
      float avgDiag = 0.25 * (
        sampleHeightKmFS(vec2(xL, yU)) +
        sampleHeightKmFS(vec2(xR, yU)) +
        sampleHeightKmFS(vec2(xL, yD)) +
        sampleHeightKmFS(vec2(xR, yD))
      );
      cElevM = mix(hC, avgDiag, 0.48) * 1000.0 + uBaseM;
    }
    float fwM = max(fwidth(cElevM), 0.05);
    float majorDist = abs(fract(cElevM / 100.0 + 0.5) - 0.5) * 100.0;
    float majorFade = 1.0 - smoothstep(28.0, 56.0, fwM);
    mediump float majorLine = (1.0 - smoothstep(fwM * 0.25, fwM * 0.85, majorDist)) * majorFade;
    float minorDist = abs(fract(cElevM / 20.0 + 0.5) - 0.5) * 20.0;
    float minorFade = 1.0 - smoothstep(5.0, 11.5, fwM);
    mediump float minorLine = (1.0 - smoothstep(fwM * 0.18, fwM * 0.62, minorDist)) * minorFade;
    float fineDist = abs(fract(cElevM / 10.0 + 0.5) - 0.5) * 10.0;
    float fineFade = 1.0 - smoothstep(1.4, 3.4, fwM);
    mediump float fineLine = (1.0 - smoothstep(fwM * 0.14, fwM * 0.50, fineDist)) * fineFade;
    mediump float contourAlpha = clamp(max(majorLine * 0.44, max(minorLine * 0.22, fineLine * 0.10)), 0.0, 0.48) * uContours;
    srgbOut = mix(srgbOut, vec3(0.30, 0.25, 0.21), contourAlpha);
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
    this.maxTiles = Math.max(8, Math.min(512, Number(this.config.maxTiles) || 384));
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
      "uPatchHeightMap",
      "uPatchTexSize",
      "uPatchUV",
      "uPatchEnabled",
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
      "uDetailArr",
      "uHasBaseSat",
      "uDetailTier",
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
    this._prevSplitKeys = new Set();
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
    const minZ = this.config.minZoom ?? 11;
    // Pass 1: evict unprotected, non-root tiles (LRU order)
    for (const [key, entry] of this.cache.entries()) {
      if (this.cache.size <= this.maxTiles) break;
      if (protectedKeys && protectedKeys.has(key)) continue;
      if (entry && entry.z <= minZ) continue;
      this.cache.delete(key);
      if (entry && entry.tex) this.tracker.deleteTexture(entry.tex);
    }
    // Pass 2: evict unprotected root tiles if still over budget
    if (this.cache.size > this.maxTiles) {
      for (const [key, entry] of this.cache.entries()) {
        if (this.cache.size <= this.maxTiles) break;
        if (protectedKeys && protectedKeys.has(key)) continue;
        this.cache.delete(key);
        if (entry && entry.tex) this.tracker.deleteTexture(entry.tex);
      }
    }
    // Pass 3: hard cap fallback
    if (this.cache.size > this.maxTiles) {
      for (const [key, entry] of this.cache.entries()) {
        if (this.cache.size <= this.maxTiles) break;
        this.cache.delete(key);
        if (entry && entry.tex) this.tracker.deleteTexture(entry.tex);
      }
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

  abortStale(wantedKeys = null, camera = null, terrainCore = null) {
    if (!wantedKeys) {
      for (const [key, rec] of this.inFlight.entries()) {
        try {
          rec?.ctrl?.abort?.();
        } catch {}
        this.inFlight.delete(key);
      }
      return;
    }
    const maxInFlight = this.config.maxInFlight || 16;
    const staleInView = [];
    for (const [key, rec] of this.inFlight.entries()) {
      if (wantedKeys.has(key)) continue;
      // Always abort tiles that have left the camera view so bandwidth stays on visible terrain.
      const outOfView =
        camera && terrainCore
          ? this._tileFrustumDist(camera, terrainCore, rec.z, rec.x, rec.y) === null
          : false;
      if (outOfView) {
        try {
          rec?.ctrl?.abort?.();
        } catch {}
        this.inFlight.delete(key);
      } else {
        staleInView.push([key, rec]);
      }
    }
    // Keep still-visible in-flight tiles finishing unless queue is congested; only drop oldest extras to free slots.
    if (this.inFlight.size >= maxInFlight && staleInView.length > 0) {
      const needFree = Math.min(staleInView.length, Math.max(2, this.inFlight.size - Math.floor(maxInFlight * 0.75)));
      for (let i = 0; i < needFree; i++) {
        const [key, rec] = staleInView[i];
        try {
          rec?.ctrl?.abort?.();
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
    let activeEntry = { ctrl: controller || { abort() {} }, z, x, y };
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
        ctrl: {
          abort() {
            if (settled) return;
            settled = true;
            cleanup();
            try {
              img.src = "";
            } catch {}
          },
        },
        z,
        x,
        y,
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
    const minZ = this.config.minZoom ?? 11;
    for (let pz = z - 1; pz >= minZ; pz--) {
      const shift = z - pz;
      const key = `${pz}/${x >> shift}/${y >> shift}`;
      const entry = this.cache.get(key);
      if (entry) return entry;
    }
    return null;
  }

  _findFallbackDescendants(z, x, y, maxDelta = 2) {
    const maxZ = Math.min(this.config.maxZoom ?? 17, z + maxDelta);
    const found = [];
    let fullCover = false;
    const visit = (cz, cx, cy) => {
      const key = `${cz}/${cx}/${cy}`;
      const entry = this.cache.get(key);
      if (entry) {
        found.push(entry);
        return true;
      }
      if (cz >= maxZ) return false;
      const nz = cz + 1;
      const bx = cx * 2;
      const by = cy * 2;
      let all = true;
      if (!visit(nz, bx, by)) all = false;
      if (!visit(nz, bx + 1, by)) all = false;
      if (!visit(nz, bx, by + 1)) all = false;
      if (!visit(nz, bx + 1, by + 1)) all = false;
      return all;
    };
    if (z < maxZ) {
      const nz = z + 1;
      const bx = x * 2;
      const by = y * 2;
      let all = true;
      if (!visit(nz, bx, by)) all = false;
      if (!visit(nz, bx + 1, by)) all = false;
      if (!visit(nz, bx, by + 1)) all = false;
      if (!visit(nz, bx + 1, by + 1)) all = false;
      fullCover = all && found.length > 0;
    }
    return { entries: found, fullCover };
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
    const geo = tileBoundsGeo(z, tx, ty);
    const uv = tileBoundsUV(geo, REGION);
    const minX = Math.max(-halfW, (uv.u0 - 0.5) * WIDTH);
    const maxX = Math.min(halfW, (uv.u1 - 0.5) * WIDTH);
    const minZ = Math.max(-halfD, (uv.v0 - 0.5) * DEPTH);
    const maxZ = Math.min(halfD, (uv.v1 - 0.5) * DEPTH);
    if (maxX <= minX || maxZ <= minZ) return null;

    // Sample local 5-point elevation bounds for accurate oblique distance & frustum tests
    let demMinKm = terrainCore.dem ? (terrainCore.dem.minM - REGION.base) * 0.001 : FLOOR;
    let demMaxKm = terrainCore.dem ? (terrainCore.dem.maxM - REGION.base) * 0.001 : 4.5;
    if (terrainCore.dem && typeof terrainCore.dem.sampleNormalized === "function") {
      const cu0 = clamp(uv.u0, 0, 1);
      const cu1 = clamp(uv.u1, 0, 1);
      const cv0 = clamp(uv.v0, 0, 1);
      const cv1 = clamp(uv.v1, 0, 1);
      const cum = 0.5 * (cu0 + cu1);
      const cvm = 0.5 * (cv0 + cv1);
      const d = terrainCore.dem;
      const s0 = d.sampleNormalized(cu0, cv0);
      const s1 = d.sampleNormalized(cu1, cv0);
      const s2 = d.sampleNormalized(cu0, cv1);
      const s3 = d.sampleNormalized(cu1, cv1);
      const s4 = d.sampleNormalized(cum, cvm);
      let loM = Math.min(s0, s1, s2, s3, s4);
      let hiM = Math.max(s0, s1, s2, s3, s4);
      const dp = terrainCore.demPatch;
      if (dp && dp.grid && cu1 >= dp.u0 && cu0 <= dp.u1 && cv1 >= dp.v0 && cv0 <= dp.v1) {
        if (dp.grid.maxM > hiM) hiM = dp.grid.maxM;
        if (dp.grid.minM < loM) loM = dp.grid.minM;
      }
      // Generous local ridge/valley padding so steep spires inside a tile never get frustum-culled
      const padKm = z <= 12 ? 1.2 : z === 13 ? 0.85 : z === 14 ? 0.55 : 0.35;
      demMinKm = Math.max(demMinKm, (loM - REGION.base) * 0.001 - padKm);
      demMaxKm = Math.min(demMaxKm + 0.25, (hiM - REGION.base) * 0.001 + padKm);
    }

    let minY = demMinKm * exag - 0.25;
    const maxY = demMaxKm * exag + 0.30;
    if (curvK > 0) {
      const mx = (minX + maxX) * 0.5;
      const mz = (minZ + maxZ) * 0.5;
      const d2 =
        (Math.abs(mx - ex) + (maxX - minX) * 0.5) ** 2 +
        (Math.abs(mz - ez) + (maxZ - minZ) * 0.5) ** 2;
      minY -= curvK * d2;
    }
    // Slight horizontal guard band keeps edge tiles active while orbiting so they don't blink out
    const hPad = Math.min(0.6, (maxX - minX) * 0.12);
    if (!camera.boxInFrustum(minX - hPad, minY, minZ - hPad, maxX + hPad, maxY, maxZ + hPad)) {
      return null;
    }
    const cx = clamp(ex, minX, maxX);
    const cz = clamp(ez, minZ, maxZ);
    const cy = clamp(ey, demMinKm * exag, demMaxKm * exag);
    return Math.hypot(cx - ex, cy - ey, cz - ez);
  }

  _collectLodTiles(camera, terrainCore, dpr, profile = null) {
    const minZ = this.config.minZoom ?? 11;
    const maxZ = this.config.maxZoom ?? 17;
    const maxVisible = this.config.maxVisibleTiles || 144;
    const midLat = ((REGION.north + REGION.south) * 0.5 * Math.PI) / 180;
    const eqKmPerPxZ0 = 156.54303392 * Math.cos(midLat);
    const effDpr = clamp(Number(dpr) || 1, 1, 2.0);
    const isRealistic = camera.cameraProjection === "realistic";
    const tierId = profile?.id || "balanced";
    // Angle-independent LOD bias (distance-only): prevents full-scene zoom cascading when tilting pitch!
    const lodBias = tierId === "eco" ? 0.0 : tierId === "high" ? 0.35 : 0.20;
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
      this._prevSplitKeys.clear();
      return [];
    }

    const idealZAt = (distKm) => {
      const cssPxPerKm = isRealistic
        ? (camera.focalPx || 900) / Math.max(0.45, distKm)
        : camera.orthoScalePxPerKm || camera.scale || 20;
      return Math.log2(eqKmPerPxZ0 * Math.max(1, cssPxPerKm * effDpr)) + lodBias;
    };

    // Keep ALL visible minZ roots (at minZ=11 there are ~16-30 roots total, covering every angle!)
    roots.sort((a, b) => a.distKm - b.distKm);
    const maxInitialRoots = Math.max(24, maxVisible - 36);
    const leaves = roots.slice(0, maxInitialRoots).map((r) => ({
      key: `${r.z}/${r.x}/${r.y}`,
      z: r.z,
      x: r.x,
      y: r.y,
      distKm: r.distKm,
      deficit: idealZAt(r.distKm) - r.z,
    }));

    // Hysteresis deadband: tiles already split stay split until deficit < -0.18; new splits require > +0.22
    const SPLIT_NEW = 0.22;
    const KEEP_SPLIT = -0.18;
    const prevSplits = this._prevSplitKeys;
    const nextSplits = new Set();

    while (leaves.length < maxVisible) {
      let bestIdx = -1;
      let bestScore = 0;
      for (let i = 0; i < leaves.length; i++) {
        const l = leaves[i];
        if (l.z >= maxZ) continue;
        const thresh = prevSplits.has(l.key) ? KEEP_SPLIT : SPLIT_NEW;
        const margin = l.deficit - thresh;
        if (margin > bestScore) {
          bestScore = margin;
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
      nextSplits.add(parent.key);
      leaves.splice(bestIdx, 1, ...children);
    }

    this._prevSplitKeys = nextSplits;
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
    const wanted = this._collectLodTiles(camera, terrainCore, Math.min(dpr, 2.0), profile);
    if (wanted.length === 0) {
      this.abortStale(null);
      this.lastDrawCount = 0;
      return 0;
    }

    const baseAniso = Math.max(1, Number(profile?.aniso) || 2);
    const profileAniso = profile?.id === "eco" ? baseAniso : Math.max(baseAniso, 8);
    this._lastAniso = profileAniso;
    const now = typeof performance !== "undefined" ? performance.now() : Date.now();
    const fadeMs = Math.max(1, this.config.fadeMs || 180);
    const wantedSet = new Set(wanted.map((t) => t.key));
    this._protectedKeys = wantedSet;
    this.abortStale(wantedSet, camera, terrainCore);

    const drawMap = new Map();
    const minZ = this.config.minZoom ?? 11;
    const maxInFlight = this.config.maxInFlight || 16;
    const addFallback = (z, x, y) => {
      let hasAny = false;
      const desc = this._findFallbackDescendants(z, x, y, 2);
      for (const d of desc.entries) {
        hasAny = true;
        if (!drawMap.has(d.key)) {
          this._touch(d);
          drawMap.set(d.key, { entry: d, isFallback: true });
        }
      }
      if (!desc.fullCover) {
        const parent = this._findFallbackAncestor(z, x, y);
        if (parent) {
          hasAny = true;
          if (!drawMap.has(parent.key)) {
            this._touch(parent);
            drawMap.set(parent.key, { entry: parent, isFallback: true });
          }
        }
      }
      return hasAny;
    };

    for (const item of wanted) {
      const cached = this.cache.get(item.key);
      if (cached) {
        this._touch(cached);
        drawMap.set(cached.key, { entry: cached, isFallback: false });
        // Keep crisp fallback underneath while a newly arrived tile crossfades in (zero blurry flash)
        if (now - cached.loadedAt < fadeMs) {
          addFallback(item.z, item.x, item.y);
        }
      } else {
        this._requestTile(item.z, item.x, item.y, notifyReady);
        const hadFallback = addFallback(item.z, item.x, item.y);
        // Cold-start safety: if no ancestor/descendant is cached yet, prefetch the coarse root so coverage fills fast
        if (!hadFallback && item.z > minZ + 1 && this.inFlight.size < maxInFlight - 2) {
          const shift = item.z - minZ;
          this._requestTile(minZ, item.x >> shift, item.y >> shift, notifyReady);
        }
      }
    }
    this._protectedKeys = new Set([...wantedSet, ...drawMap.keys()]);
    if (drawMap.size === 0) {
      this.lastDrawCount = 0;
      return 0;
    }

    // Draw fallbacks first (coarser -> finer), then target tiles on top (coarser -> finer)
    const drawList = [...drawMap.values()].sort((a, b) => {
      if (a.isFallback !== b.isFallback) return a.isFallback ? -1 : 1;
      return a.entry.z - b.entry.z;
    });
    this._ensureVao(terrainCore);

    const gl = this.gl;
    const atmos = preAtmos || computeAtmosphereParams(camera, state);
    const exag = camera.effectiveExag ?? camera.exag ?? 1.0;
    const curvK =
      camera.earthCurvature && camera.cameraProjection === "realistic" ? EARTH_CURV_K : 0.0;
    const isTabletop =
      camera.cameraProjection === "tabletop" || camera.cameraProjection === "2d" ? 1 : 0;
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
    const hasDetailArr = Boolean(materials.detailArrTex);
    if (hasDetailArr) {
      gl.activeTexture(gl.TEXTURE4);
      gl.bindTexture(gl.TEXTURE_2D_ARRAY, materials.detailArrTex);
    }
    gl.uniform1i(this.u.uDetailArr, 4);
    const effDetailTier = hasDetailArr
      ? (state.moving ? Math.min(profile?.detailTier ?? 2, 1) : (profile?.detailTier ?? 2))
      : 0;
    gl.uniform1i(this.u.uDetailTier, effDetailTier);
    const usePatch = Boolean(terrainCore.patchHeightTex && terrainCore.demPatch && profile?.id !== "eco");
    gl.activeTexture(gl.TEXTURE6);
    gl.bindTexture(gl.TEXTURE_2D, usePatch ? terrainCore.patchHeightTex : terrainCore.heightTex);
    gl.uniform1i(this.u.uPatchHeightMap, 6);
    gl.uniform1i(this.u.uPatchEnabled, usePatch ? 1 : 0);
    if (usePatch) {
      const p = terrainCore.demPatch;
      gl.uniform2f(this.u.uPatchTexSize, p.grid.nx, p.grid.ny);
      gl.uniform4f(this.u.uPatchUV, p.u0, p.v0, p.u1, p.v1);
    } else {
      gl.uniform2f(this.u.uPatchTexSize, 1, 1);
      gl.uniform4f(this.u.uPatchUV, 0, 0, 0, 0);
    }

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

    gl.activeTexture(gl.TEXTURE2);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.instVbo);
    const maxInst = Math.min(nInst, terrainCore.maxInstances || nInst);

    for (const rec of drawList) {
      const entry = rec.entry;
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

      const alpha = rec.isFallback ? 1.0 : clamp((now - entry.loadedAt) / fadeMs, 0, 1);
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
    this._prevSplitKeys.clear();
    this._protectedKeys = null;
    this.consecutiveErrors = 0;
    this.globalCooldownUntil = 0;
    this.lastDrawCount = 0;
  }

  setRegionConfig(region) {
    this.clearCache();
    const regionCfg = region?.satelliteTiles || getActiveRegion?.()?.satelliteTiles || {};
    this.config = Object.freeze({ ...DEFAULT_TILE_CONFIG, ...regionCfg });
    this.maxTiles = Math.max(8, Math.min(512, Number(this.config.maxTiles) || 384));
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
