import{REGION,WIDTH,DEPTH,FLOOR,EARTH_CURV_K}from"./elevation-service.js?v=109";import{PATCH_N,TERRAIN_COMMON_VS,createProgram}from"./terrain-core.js?v=109";import{computeAtmosphereParams}from"./sky-atmosphere.js?v=109";const TERRAIN_PBR_FS=`#version 300 es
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
uniform sampler2D uBiomeAtlas;
uniform sampler2D uMasks;
uniform sampler2DArray uDetailArr;
uniform sampler2D uSatelliteTex;
uniform vec3 uEyePos;
uniform vec3 uSunDir;
uniform float uExag;
uniform float uShadowWeight;
uniform float uContours;
uniform float uHazeStrength;
uniform float uSkyBlend;
uniform float uWarmth;
uniform int uSurfaceMode;
uniform int uDetailTier;
uniform int uLightingEnhanced;
uniform int uAtmosTier;
uniform int uIsTabletop;
uniform int uLodDebug;
uniform int uHasSat;
uniform float uAltMinM;
uniform float uAltMaxM;
in vec2 vUV;
in float vElevM;
in float vSkirt;
in float vDepth;
in vec3 vWorldPos;
in float vOptDistKm;
out vec4 outColor;
vec3 lodColor(float depth) {
int d = int(depth + 0.5);
if (d <= 2) return vec3(0.20, 0.45, 0.85);
if (d == 3) return vec3(0.18, 0.72, 0.78);
if (d == 4) return vec3(0.28, 0.78, 0.42);
if (d == 5) return vec3(0.85, 0.78, 0.25);
if (d == 6) return vec3(0.95, 0.50, 0.20);
return vec3(0.92, 0.24, 0.30);
}
vec3 sampleRockBiplanar(vec3 wpKm, vec3 nWorld, float closeFade) {
const float FREQ = 10.0;
if (uDetailTier >= 2 && closeFade > 0.05 && nWorld.y < 0.60) {
float invExag = 1.0 / max(uExag, 1.0);
vec2 wallUV = abs(nWorld.x) > abs(nWorld.z)
? vec2(wpKm.z, wpKm.y * invExag)
: vec2(wpKm.x, wpKm.y * invExag);
vec3 dTop = texture(uDetailArr, vec3(wpKm.xz * FREQ, 0.0)).rgb;
vec3 dWall = texture(uDetailArr, vec3(wallUV * FREQ, 0.0)).rgb;
float wallW = smoothstep(0.60, 0.36, nWorld.y);
return mix(dTop, dWall, wallW);
}
return texture(uDetailArr, vec3(wpKm.xz * FREQ, 0.0)).rgb;
}
vec3 altitudePaletteSrgb(float elevM) {
float span = max(100.0, uAltMaxM - uAltMinM);
float t = clamp((elevM - uAltMinM) / span, 0.0, 1.0);
vec3 c0 = vec3(0.24, 0.38, 0.27);
vec3 c1 = vec3(0.42, 0.48, 0.29);
vec3 c2 = vec3(0.58, 0.49, 0.36);
vec3 c3 = vec3(0.55, 0.55, 0.58);
vec3 c4 = vec3(0.88, 0.92, 0.96);
vec3 col = mix(c0, c1, smoothstep(0.0, 0.26, t));
col = mix(col, c2, smoothstep(0.26, 0.52, t));
col = mix(col, c3, smoothstep(0.52, 0.76, t));
return mix(col, c4, smoothstep(0.76, 0.96, t));
}
vec3 acesToneMap(vec3 x) {
return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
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
mediump vec4 naos = texture(uNormalAOShadow, vUV);
mediump float nx = naos.r * 2.0 - 1.0;
mediump float nz = naos.g * 2.0 - 1.0;
mediump float ny = sqrt(max(0.0, 1.0 - nx * nx - nz * nz));
mediump vec3 nPhys = normalize(vec3(nx, ny, nz));
mediump float ao = naos.b;
mediump float shd = naos.a;
float sharpFade = (uDetailTier >= 1) ? (1.0 - smoothstep(18.0, 52.0, vOptDistKm)) : 0.0;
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
nPhys = normalize(mix(nPhys, nSharp, sharpFade * (inPatch ? 0.94 : 0.62)));
float avgDiag = 0.25 * (hTL + hTR + hBL + hBR);
float lapM = (hC - avgDiag) * 1000.0;
ridgeCurv = clamp(lapM / (inPatch ? 5.5 : 14.0), -1.0, 1.0) * sharpFade;
hPixM = mix(hC, avgDiag, inPatch ? 0.20 : 0.42) * 1000.0 + uBaseM;
vec2 sOff = (1.0 / max(vec2(1.0), uHeightTexSize - 1.0)) * 0.90;
vec2 s0 = texture(uNormalAOShadow, clamp(vUV + vec2(-sOff.x, -sOff.y), 0.0, 1.0)).ba;
vec2 s1 = texture(uNormalAOShadow, clamp(vUV + vec2( sOff.x, -sOff.y), 0.0, 1.0)).ba;
vec2 s2 = texture(uNormalAOShadow, clamp(vUV + vec2(-sOff.x,  sOff.y), 0.0, 1.0)).ba;
vec2 s3 = texture(uNormalAOShadow, clamp(vUV + vec2( sOff.x,  sOff.y), 0.0, 1.0)).ba;
vec2 sAvg = vec2(ao, shd) * 0.36 + (s0 + s1 + s2 + s3) * 0.16;
ao = mix(ao, sAvg.x, sharpFade * 0.65);
shd = mix(shd, sAvg.y, sharpFade * 0.85);
if (uDetailTier >= 2 && uLightingEnhanced == 1 && uSurfaceMode != 1) {
  vec2 sunHoriz = uSunDir.xz;
  float shLen = length(sunHoriz);
  if (shLen > 0.05) {
    vec2 sunStepUV = (sunHoriz / shLen) * vec2(1.0 / max(1e-4, uWorldSize.x), 1.0 / max(1e-4, uWorldSize.y));
    float sunSlope = max(0.05, uSunDir.y) / max(0.05, uExag);
    float baseStepKm = inPatch ? 0.008 : 0.035;
    float occ = 0.0;
    float m1 = baseStepKm * 1.4;
    float m2 = baseStepKm * 3.4;
    float m3 = baseStepKm * 6.8;
    float m4 = baseStepKm * 12.5;
    occ = max(occ, (sampleHeightKmFS(vUV + sunStepUV * m1) - (hC + sunSlope * m1)) / (m1 * 0.32));
    occ = max(occ, (sampleHeightKmFS(vUV + sunStepUV * m2) - (hC + sunSlope * m2)) / (m2 * 0.32));
    occ = max(occ, (sampleHeightKmFS(vUV + sunStepUV * m3) - (hC + sunSlope * m3)) / (m3 * 0.32));
    occ = max(occ, (sampleHeightKmFS(vUV + sunStepUV * m4) - (hC + sunSlope * m4)) / (m4 * 0.32));
    float dynShd = 1.0 - clamp(occ, 0.0, 1.0);
    shd = mix(shd, min(shd, dynShd), sharpFade * (inPatch ? 0.85 : 0.65));
  }
}
}
mediump vec3 nShade = uExag > 1.01 ? normalize(vec3(nPhys.x * uExag, nPhys.y, nPhys.z * uExag)) : nPhys;
mediump float castShadow = mix(1.0, 0.44 + 0.56 * shd, uShadowWeight);
mediump float closeFade = uDetailTier >= 1 ? (1.0 - smoothstep(3.5, 16.0, vOptDistKm)) : 0.0;
mediump float mesoFade = uDetailTier >= 1 ? (1.0 - smoothstep(12.0, 46.0, vOptDistKm)) : 0.0;
mediump vec3 albedoLin = vec3(0.20);
mediump float waterMask = 0.0;
mediump float snowMask = 0.0;
mediump float baseShadeStrength = 0.90;
mediump float baseAoStrength = 0.50;
mediump float satModeWeight = 0.0;
if (uSurfaceMode == 0 || (uSurfaceMode == 1 && uHasSat == 0)) {
mediump vec3 bio = texture(uBiomeAtlas, vUV).rgb;
mediump vec3 msk = texture(uMasks, vUV).rgb;
waterMask = msk.r * smoothstep(0.88, 0.96, nPhys.y);
// Steep cliffs & convex wind-scoured ridges shed snow into exposed rock; concave couloirs trap snow
mediump float wallW = 1.0 - smoothstep(0.44, 0.82, nPhys.y);
mediump float cliffRockMask = clamp(wallW + max(0.0, ridgeCurv) * 0.42 - max(0.0, -ridgeCurv) * 0.35, 0.0, 1.0);
mediump float snowCouloir = clamp(-ridgeCurv * 0.45, 0.0, 0.35) * smoothstep(2600.0, 3800.0, vElevM) * (1.0 - wallW * 0.65);
mediump float snowRaw = clamp(bio.b * (1.0 - cliffRockMask * 0.82) + snowCouloir * (bio.b + msk.b * 0.55), 0.0, 1.0);
mediump float screeW = msk.b * smoothstep(0.55, 0.88, nPhys.y) * (1.0 - snowRaw);
mediump float rockW = clamp(msk.b * (1.0 - smoothstep(0.55, 0.88, nPhys.y)) + bio.b * cliffRockMask * 0.84 + wallW * 0.35 * (1.0 - waterMask), 0.0, 1.0);
mediump float treeW = bio.r * (1.0 - wallW * 0.80);
mediump float grassW = bio.g * (1.0 - wallW * 0.65);
mediump float urbanW = msk.g * (1.0 - treeW * 0.5);
mediump float wSum = max(treeW + grassW + screeW + rockW + snowRaw + urbanW + waterMask, 1e-4);
treeW /= wSum; grassW /= wSum; screeW /= wSum; rockW /= wSum; snowRaw /= wSum; urbanW /= wSum; waterMask /= wSum;
snowMask = snowRaw;
// Modernized SwissTopo / alpine cartographic palette
mediump vec3 cForest = vec3(0.0);
if (treeW > 0.001) cForest = mix(vec3(0.14, 0.25, 0.17), vec3(0.21, 0.31, 0.20), smoothstep(1300.0, 2550.0, vElevM));
mediump vec3 cGrass = vec3(0.0);
if (grassW > 0.001) {
  cGrass = mix(vec3(0.39, 0.44, 0.28), vec3(0.30, 0.40, 0.24), smoothstep(1100.0, 2350.0, vElevM));
  cGrass = mix(cGrass, vec3(0.42, 0.41, 0.32), smoothstep(2650.0, 3500.0, vElevM));
}
mediump vec3 cScree = vec3(0.0);
if (screeW > 0.001) cScree = mix(vec3(0.44, 0.42, 0.39), vec3(0.53, 0.51, 0.48), smoothstep(2700.0, 4100.0, vElevM));
mediump vec3 cRock = vec3(0.0);
if (rockW > 0.001) {
  mediump vec3 granite = mix(vec3(0.33, 0.34, 0.36), vec3(0.46, 0.47, 0.49), smoothstep(2400.0, 4500.0, vElevM));
  // Subtle tilted geological rock strata along elevation + world position
  float strataPhase = hPixM * 0.055 + vWorldPos.x * 2.4 - vWorldPos.z * 1.9;
  float strataBand = sin(strataPhase) * 0.5 + sin(strataPhase * 2.7 + 1.3) * 0.3 + sin(strataPhase * 6.1) * 0.2;
  mediump vec3 warmTint = mix(vec3(0.92, 0.94, 0.98), vec3(1.09, 1.04, 0.97), strataBand * 0.5 + 0.5);
  cRock = granite * mix(vec3(1.0), warmTint, (0.35 + 0.55 * wallW) * mesoFade);
}
// Glacial ice-blue undertone on steep/shadowed ice walls vs bright alpine snow
mediump float iceTintW = clamp(wallW * 0.65 + (1.0 - shd) * 0.35, 0.0, 1.0);
mediump vec3 cSnow = mix(vec3(0.88, 0.91, 0.95), vec3(0.70, 0.82, 0.93), iceTintW * 0.42);
mediump vec3 cUrban = vec3(0.38, 0.37, 0.35);
mediump vec3 cWater = vec3(0.07, 0.32, 0.45);
mediump vec3 nPerturb = vec3(0.0);
if (uDetailTier >= 1 && mesoFade > 0.01) {
const float DOM_FREQ = 12.0;
const float HI_FREQ = 48.0;
mediump float hiW = (uDetailTier >= 2) ? closeFade * 0.62 : 0.0;
int detKind = 0;
float detLayer = 0.0;
float detFreq = 10.0;
mediump float wScreeUrb = screeW + urbanW;
mediump float wVeg = treeW + grassW;
mediump float bestW = rockW * (1.0 + wallW * 0.65);
if (snowRaw > bestW) { bestW = snowRaw; detKind = 1; detLayer = 2.0; detFreq = DOM_FREQ; }
if (wScreeUrb > bestW) { bestW = wScreeUrb; detKind = 2; detLayer = 1.0; detFreq = DOM_FREQ; }
if (wVeg > bestW) { bestW = wVeg; detKind = 3; detLayer = 3.0; detFreq = DOM_FREQ; }
if (waterMask > 0.55) { detKind = -1; }
if (detKind >= 0) {
float invExag = 1.0 / max(uExag, 1.0);
vec2 wallUV = abs(nPhys.x) > abs(nPhys.z) ? vec2(vWorldPos.z, vWorldPos.y * invExag) : vec2(vWorldPos.x, vWorldPos.y * invExag);
mediump vec3 det = texture(uDetailArr, vec3(vWorldPos.xz * detFreq, detLayer)).rgb;
if (wallW > 0.04 && (detKind == 0 || detKind == 1 || detKind == 2)) {
  mediump vec3 dWall = texture(uDetailArr, vec3(wallUV * detFreq, detLayer)).rgb;
  det = mix(det, dWall, wallW);
}
mediump vec2 dN = vec2(0.0);
if (detKind == 0) {
cRock *= mix(1.0, 0.52 + 0.96 * det.r, mesoFade);
dN = (det.gb * 2.0 - 1.0) * (1.15 + 0.35 * wallW) * mesoFade;
} else if (detKind == 1) {
cSnow *= mix(1.0, 0.88 + 0.24 * det.r, mesoFade);
dN = (det.gb * 2.0 - 1.0) * 0.38 * mesoFade;
} else if (detKind == 2) {
cScree *= mix(1.0, 0.62 + 0.76 * det.r, mesoFade);
cUrban *= mix(1.0, 0.76 + 0.48 * det.r, mesoFade);
dN = (det.gb * 2.0 - 1.0) * 0.72 * mesoFade;
} else {
cForest *= mix(1.0, 0.62 + 0.76 * det.r, mesoFade);
cGrass *= mix(1.0, 0.76 + 0.48 * det.r, mesoFade);
dN = (det.gb * 2.0 - 1.0) * (treeW * 0.68 + grassW * 0.28) * mesoFade;
}
if (hiW > 0.01) {
vec2 hiUV = mix(vWorldPos.xz, wallUV, wallW);
mediump vec3 hdet = texture(uDetailArr, vec3(hiUV * HI_FREQ, detLayer)).rgb;
if (detKind == 0) {
cRock *= mix(1.0, 0.68 + 0.64 * hdet.r, hiW);
dN += (hdet.gb * 2.0 - 1.0) * 0.58 * hiW;
} else if (detKind == 1) {
cSnow *= mix(1.0, 0.92 + 0.16 * hdet.r, hiW);
dN += (hdet.gb * 2.0 - 1.0) * 0.22 * hiW;
} else if (detKind == 2) {
cScree *= mix(1.0, 0.72 + 0.56 * hdet.r, hiW);
cUrban *= mix(1.0, 0.84 + 0.32 * hdet.r, hiW);
dN += (hdet.gb * 2.0 - 1.0) * 0.42 * hiW;
} else {
cForest *= mix(1.0, 0.74 + 0.52 * hdet.r, hiW);
cGrass *= mix(1.0, 0.82 + 0.36 * hdet.r, hiW);
dN += (hdet.gb * 2.0 - 1.0) * (treeW * 0.30 + grassW * 0.18) * hiW;
}
}
mediump vec3 nWallPerturb = abs(nPhys.x) > abs(nPhys.z) ? vec3(0.0, dN.y, dN.x) : vec3(dN.x, dN.y, 0.0);
nPerturb = mix(vec3(dN.x, 0.0, dN.y), nWallPerturb, wallW);
}
}
mediump vec3 albedoSrgb = cForest * treeW + cGrass * grassW + cScree * screeW + cRock * rockW + cSnow * snowRaw + cUrban * urbanW + cWater * waterMask;
float curvGain = (ridgeCurv >= 0.0 ? ridgeCurv * 0.26 : ridgeCurv * 0.30) * (1.0 - waterMask);
albedoSrgb = clamp(albedoSrgb * (1.0 + curvGain), 0.0, 1.0);
ao = clamp(ao * (1.0 + min(0.0, ridgeCurv) * 0.32 * (1.0 - waterMask)), 0.20, 1.0);
// High-pass satellite micro-normals & cavity AO (4K Sentinel-2, slope/mask gated)
if (uHasSat == 1 && uDetailTier >= 1 && mesoFade > 0.01) {
  mediump float satSlopeG = smoothstep(0.92, 0.54, nPhys.y);
  mediump float satSheerT = 1.0 - smoothstep(0.32, 0.08, nPhys.y) * 0.52;
  mediump float satSurfG = clamp(rockW + screeW * 0.85 + snowRaw * 0.52, 0.0, 1.0) * (1.0 - waterMask) * (1.0 - urbanW * 0.85) * (1.0 - (treeW + grassW * 0.65) * 0.78);
  mediump float satMicroW = satSlopeG * satSheerT * satSurfG * mesoFade;
  if (satMicroW > 0.01) {
    const vec2 kSatStep = vec2(1.0 / 4096.0, 1.0 / 3272.0);
    mediump vec3 kLum = vec3(0.2126, 0.7152, 0.0722);
    mediump float lC = dot(texture(uSatelliteTex, vUV).rgb, kLum);
    mediump float lL = dot(texture(uSatelliteTex, clamp(vUV + vec2(-kSatStep.x, 0.0), 0.0, 1.0)).rgb, kLum);
    mediump float lR = dot(texture(uSatelliteTex, clamp(vUV + vec2( kSatStep.x, 0.0), 0.0, 1.0)).rgb, kLum);
    mediump float lU = dot(texture(uSatelliteTex, clamp(vUV + vec2(0.0, -kSatStep.y), 0.0, 1.0)).rgb, kLum);
    mediump float lD = dot(texture(uSatelliteTex, clamp(vUV + vec2(0.0,  kSatStep.y), 0.0, 1.0)).rgb, kLum);
    mediump float lBlur = dot(textureLod(uSatelliteTex, vUV, 2.5).rgb, kLum);
    mediump float hp = clamp(lC - lBlur, -0.35, 0.35);
    mediump vec2 satGrad = clamp(vec2(lR - lL, lD - lU) * 3.8, vec2(-0.55), vec2(0.55)) * satMicroW;
    nPerturb += vec3(-satGrad.x, 0.0, -satGrad.y);
    mediump float cav = clamp(hp * 1.45, -0.26, 0.20) * satMicroW;
    albedoSrgb = clamp(albedoSrgb * (1.0 + cav), 0.0, 1.0);
    ao = clamp(ao * (1.0 + min(0.0, hp) * 0.55 * satMicroW), 0.16, 1.0);
    baseAoStrength = max(baseAoStrength, mix(0.56, 0.76, satMicroW));
  }
}
albedoLin = albedoSrgb * albedoSrgb;
nShade = normalize(nShade + nPerturb);
baseShadeStrength = 0.94;
baseAoStrength = max(baseAoStrength, 0.56);
} else if (uSurfaceMode == 1) {
mediump vec3 satLin = texture(uSatelliteTex, vUV).rgb;
mediump vec3 msk = texture(uMasks, vUV).rgb;
mediump vec3 bio = texture(uBiomeAtlas, vUV).rgb;
waterMask = msk.r * smoothstep(0.88, 0.96, nPhys.y);
mediump float satMicroW = 0.0;
if (uDetailTier >= 1 && closeFade > 0.02) {
mediump vec3 dr = sampleRockBiplanar(vWorldPos, nPhys, closeFade);
mediump vec2 dN = (dr.gb * 2.0 - 1.0) * 0.36 * closeFade;
nShade = normalize(nShade + vec3(dN.x, 0.0, dN.y));
satLin *= mix(1.0, 0.86 + 0.28 * dr.r, closeFade * 0.48);
}
if (uHasSat == 1 && uDetailTier >= 1 && mesoFade > 0.01) {
  mediump float satSlopeG = smoothstep(0.92, 0.54, nPhys.y);
  mediump float satSheerT = 1.0 - smoothstep(0.32, 0.08, nPhys.y) * 0.52;
  mediump float satSurfG = clamp(msk.b + bio.b * 0.55 + (1.0 - smoothstep(0.75, 0.90, nPhys.y)) * 0.55, 0.0, 1.0) * (1.0 - waterMask) * (1.0 - msk.g * 0.85) * (1.0 - (bio.r + bio.g * 0.65) * 0.78);
  satMicroW = satSlopeG * satSheerT * satSurfG * mesoFade;
  if (satMicroW > 0.01) {
    const vec2 kSatStep = vec2(1.0 / 4096.0, 1.0 / 3272.0);
    mediump vec3 kLum = vec3(0.2126, 0.7152, 0.0722);
    mediump float lC = dot(satLin, kLum);
    mediump float lL = dot(texture(uSatelliteTex, clamp(vUV + vec2(-kSatStep.x, 0.0), 0.0, 1.0)).rgb, kLum);
    mediump float lR = dot(texture(uSatelliteTex, clamp(vUV + vec2( kSatStep.x, 0.0), 0.0, 1.0)).rgb, kLum);
    mediump float lU = dot(texture(uSatelliteTex, clamp(vUV + vec2(0.0, -kSatStep.y), 0.0, 1.0)).rgb, kLum);
    mediump float lD = dot(texture(uSatelliteTex, clamp(vUV + vec2(0.0,  kSatStep.y), 0.0, 1.0)).rgb, kLum);
    mediump float lBlur = dot(textureLod(uSatelliteTex, vUV, 2.5).rgb, kLum);
    mediump float hp = clamp(lC - lBlur, -0.35, 0.35);
    mediump vec2 satGrad = clamp(vec2(lR - lL, lD - lU) * 3.0, vec2(-0.46), vec2(0.46)) * satMicroW;
    nShade = normalize(nShade + vec3(-satGrad.x, 0.0, -satGrad.y));
    satLin *= clamp(1.0 + clamp(hp * 0.90, -0.18, 0.16) * satMicroW, 0.78, 1.18);
    ao = clamp(ao * (1.0 + min(0.0, hp) * 0.45 * satMicroW), 0.20, 1.0);
  }
}
satLin *= 1.0 + ridgeCurv * 0.12 * (1.0 - waterMask);
albedoLin = satLin;
castShadow = 1.0;
baseShadeStrength = mix(0.26, 0.50, satMicroW);
baseAoStrength = mix(0.26, 0.52, satMicroW);
satModeWeight = 1.0;
} else if (uSurfaceMode == 2) {
mediump float ridgeTint = 0.5 + 0.5 * nShade.y;
mediump vec3 plainSrgb = mix(vec3(0.40, 0.43, 0.39), vec3(0.52, 0.54, 0.49), ridgeTint);
if (uDetailTier >= 1 && mesoFade > 0.02) {
mediump vec3 dr = sampleRockBiplanar(vWorldPos, nPhys, closeFade);
mediump vec2 dN = (dr.gb * 2.0 - 1.0) * 0.42 * mesoFade;
nShade = normalize(nShade + vec3(dN.x, 0.0, dN.y));
plainSrgb *= mix(1.0, 0.88 + 0.24 * dr.r, mesoFade * 0.45);
}
plainSrgb = clamp(plainSrgb * (1.0 + (ridgeCurv >= 0.0 ? ridgeCurv * 0.14 : ridgeCurv * 0.30)), 0.0, 1.0);
ao = clamp(ao * (1.0 + min(0.0, ridgeCurv) * 0.34), 0.12, 1.0);
albedoLin = plainSrgb * plainSrgb;
baseShadeStrength = 1.00;
baseAoStrength = 0.78;
} else {
mediump vec3 altSrgb = altitudePaletteSrgb(vElevM);
if (uDetailTier >= 1 && mesoFade > 0.02) {
mediump vec3 dr = sampleRockBiplanar(vWorldPos, nPhys, closeFade);
mediump vec2 dN = (dr.gb * 2.0 - 1.0) * 0.30 * mesoFade;
nShade = normalize(nShade + vec3(dN.x, 0.0, dN.y));
}
altSrgb = clamp(altSrgb * (1.0 + (ridgeCurv >= 0.0 ? ridgeCurv * 0.12 : ridgeCurv * 0.24)), 0.0, 1.0);
ao = clamp(ao * (1.0 + min(0.0, ridgeCurv) * 0.28), 0.14, 1.0);
albedoLin = altSrgb * altSrgb;
baseShadeStrength = 0.96;
baseAoStrength = 0.68;
}
mediump vec3 litLin = albedoLin;
if (uLightingEnhanced == 0 || uSurfaceMode == 1) {
const mediump vec3 kBaseDir = normalize(vec3(-0.55, 0.68, -0.48));
mediump float baseNdl = clamp(dot(nShade, kBaseDir) * 0.5 + 0.5, 0.0, 1.0);
mediump float baseHemi = 0.5 + 0.5 * nShade.y;
mediump float baseHill = mix(0.26, 1.18, baseNdl) * mix(0.70, 1.06, baseHemi);
mediump float baseAo = mix(1.0, ao, baseAoStrength);
litLin = albedoLin * mix(1.0, baseHill * baseAo, baseShadeStrength);
if (uSurfaceMode == 1) litLin *= 1.05;
}
if (uLightingEnhanced == 1) {
mediump vec3 sunDir = uSunDir;
mediump vec3 crossDir = normalize(vec3(-sunDir.x * 0.75 + 0.25, 0.62, -sunDir.z * 0.75 - 0.25));
mediump float ndl = max(0.0, dot(nShade, sunDir));
mediump float wrapNdl = max(0.0, (dot(nShade, sunDir) + 0.16) / 1.16);
mediump float direct = mix(ndl, wrapNdl, 0.18) * castShadow;
mediump float crossNdl = max(0.0, dot(nShade, crossDir));
mediump vec3 sunCol = mix(vec3(1.22, 1.12, 0.95), vec3(1.30, 0.98, 0.64), uWarmth);
mediump vec3 skyCol = vec3(0.24, 0.34, 0.50);
mediump vec3 bounceCol = vec3(0.11, 0.10, 0.09);
mediump float skyHemi = 0.5 + 0.5 * nShade.y;
mediump float aoSoft = 0.36 + 0.64 * ao;
mediump float shadowFill = (1.0 - clamp(direct * 1.5, 0.0, 1.0)) * aoSoft;
mediump vec3 enhIrradiance = sunCol * direct * 1.04
+ vec3(0.28, 0.37, 0.52) * crossNdl * 0.54 * aoSoft
+ skyCol * aoSoft * skyHemi * 0.50
+ bounceCol * (1.0 - skyHemi) * aoSoft * 0.26
+ vec3(0.08, 0.11, 0.16) * shadowFill;
mediump vec3 enhLitLin = albedoLin * enhIrradiance;
bool needView = (waterMask > 0.2 || snowMask > 0.25);
mediump vec3 viewDir = needView ? normalize(uEyePos - vWorldPos) : vec3(0.0);
if (needView) {
mediump vec3 halfVec = normalize(sunDir + viewDir);
if (waterMask > 0.2) {
mediump float hv = max(0.0, dot(nShade, halfVec));
mediump float h4 = hv * hv; h4 *= h4;
mediump float h16 = h4 * h4; h16 *= h16;
mediump float h32 = h16 * h16;
mediump float spec = h32 * h32 * h32 * castShadow;
enhLitLin += sunCol * spec * waterMask * 0.62;
} else {
mediump float hv = max(0.0, dot(nShade, halfVec));
mediump float h2 = hv * hv; mediump float h4 = h2 * h2; mediump float h8 = h4 * h4;
mediump float spec = h8 * h8 * h8 * h4 * castShadow;
enhLitLin += sunCol * spec * snowMask * 0.11;
}
}
litLin = mix(enhLitLin, mix(litLin, enhLitLin, 0.30), satModeWeight);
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
if (!needView) viewDir = normalize(uEyePos - vWorldPos);
mediump float sunCos = max(0.0, dot(-viewDir, sunDir));
mediump float sc2 = sunCos * sunCos; mediump float sc4 = sc2 * sc2;
mediump float mie = sc4 * sc4 * 0.12 * uWarmth * smoothstep(10.0, 35.0, vOptDistKm);
hazeLin += vec3(0.30, 0.22, 0.10) * mie;
}
litLin = mix(litLin, hazeLin, fogAmt);
}
}
}
mediump vec3 mapped = acesToneMap(litLin * 1.12);
mediump vec3 sq = sqrt(mapped);
mediump vec3 srgbOut = sq * 0.92 + sqrt(sq) * 0.08;
if (uContours > 0.01) {
float cElevM = hasHPix ? hPixM : (sampleHeightKmFS(vUV) * 1000.0 + uBaseM);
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
mediump float contourAlpha = clamp(max(majorLine * 0.46, max(minorLine * 0.23, fineLine * 0.10)), 0.0, 0.50) * uContours;
// SwissTopo-style adaptive contour ink: warm sepia on rock/grass, crisp glacier-blue on snow/ice
mediump vec3 contourInk = mix(vec3(0.30, 0.24, 0.19), vec3(0.18, 0.42, 0.66), smoothstep(0.35, 0.72, snowMask));
srgbOut = mix(srgbOut, contourInk, contourAlpha);
}
if (uLodDebug == 1) {
srgbOut = mix(srgbOut, lodColor(vDepth), 0.45);
}
outColor = vec4(srgbOut, 1.0);
}
`;const WALL_VS=`#version 300 es
precision highp float;
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec4 aWallMeta;
uniform mat4 uViewProj;
uniform vec3 uEyePos;
uniform float uExag;
uniform float uCurvK;
uniform float uFloorKm;
uniform float uBaseKm;
out vec2 vUV;
out float vElevKm;
out float vFace;
out float vTop;
void main() {
float isTop = aWallMeta.w;
float y = mix(uFloorKm, aPos.y * uExag, isTop);
if (uCurvK > 0.0) {
vec2 d = aPos.xz - uEyePos.xz;
y -= uCurvK * dot(d, d);
}
gl_Position = uViewProj * vec4(aPos.x, y, aPos.z, 1.0);
vUV = aWallMeta.xy;
vFace = aWallMeta.z;
vTop = isTop;
vElevKm = mix(uFloorKm / max(uExag, 0.01), aPos.y, isTop) + uBaseKm;
}
`;const WALL_FS=`#version 300 es
precision highp float;
in vec2 vUV;
in float vElevKm;
in float vFace;
in float vTop;
uniform float uWallAlpha;
out vec4 outColor;
void main() {
float facing = vFace < 1.5 ? 0.92 : (vFace < 2.5 ? 0.86 : (vFace < 3.5 ? 0.80 : 1.05));
float border = 1.0 - smoothstep(0.0, 0.092, abs(fract(vElevKm * 2.0 + 0.5) - 0.5));
float thin = 1.0 - smoothstep(0.0, 0.115, abs(fract(vElevKm * 8.0 + 0.5) - 0.5));
vec3 stone = mix(vec3(0.145, 0.169, 0.145), vec3(0.365, 0.361, 0.289), vTop * 0.76);
stone *= facing * (0.96 + 0.035 * sin(18.0 * vUV.x + 12.0 * vUV.y));
stone += vec3(0.09, 0.10, 0.074) * border + vec3(0.022, 0.028, 0.018) * thin;
stone = mix(stone, vec3(0.55, 0.59, 0.46), smoothstep(0.986, 1.0, vTop) * 0.39);
float a = clamp(uWallAlpha, 0.0, 1.0);
outColor = vec4(stone * a, a);
}
`;const EAST_SKIRT_VS=`#version 300 es
precision highp float;
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec4 aSkirtMeta;
uniform mat4 uViewProj;
uniform vec3 uEyePos;
uniform float uExag;
uniform float uCurvK;
uniform float uBaseM;
out vec2 vUV;
out vec2 vNormalXZ;
out float vElevM;
out float vOptDistKm;
out vec3 vWorldPos;
void main() {
float y = aPos.y * uExag;
vec3 rawPos = vec3(aPos.x, y, aPos.z);
float optDist = length(rawPos - uEyePos);
if (uCurvK > 0.0) {
vec2 d = aPos.xz - uEyePos.xz;
y -= uCurvK * dot(d, d);
}
vec3 wp = vec3(aPos.x, y, aPos.z);
gl_Position = uViewProj * vec4(wp, 1.0);
vUV = aSkirtMeta.xy;
vNormalXZ = aSkirtMeta.zw;
vElevM = aPos.y * 1000.0 + uBaseM;
vOptDistKm = optDist;
vWorldPos = wp;
}
`;const EAST_SKIRT_FS=`#version 300 es
precision highp float;
in vec2 vUV;
in vec2 vNormalXZ;
in float vElevM;
in float vOptDistKm;
in vec3 vWorldPos;
uniform sampler2D uBiomeAtlas;
uniform sampler2D uMasks;
uniform sampler2D uNormalAOShadow;
uniform vec3 uEyePos;
uniform vec3 uSunDir;
uniform float uExag;
uniform float uShadowWeight;
uniform float uHazeStrength;
uniform float uSkyBlend;
uniform float uWarmth;
uniform float uSkirtFade;
uniform int uLightingEnhanced;
uniform int uIsTabletop;
uniform int uSurfaceMode;
uniform float uAltMinM;
uniform float uAltMaxM;
out vec4 outColor;
vec3 acesToneMap(vec3 x) {
return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}
vec3 skirtAltSrgb(float hM) {
float span = max(100.0, uAltMaxM - uAltMinM);
float t = clamp((hM - uAltMinM) / span, 0.0, 1.0);
vec3 c0 = vec3(0.24, 0.38, 0.27);
vec3 c1 = vec3(0.42, 0.48, 0.29);
vec3 c2 = vec3(0.58, 0.49, 0.36);
vec3 c3 = vec3(0.55, 0.55, 0.58);
vec3 c4 = vec3(0.88, 0.92, 0.96);
vec3 col = mix(c0, c1, smoothstep(0.0, 0.26, t));
col = mix(col, c2, smoothstep(0.26, 0.52, t));
col = mix(col, c3, smoothstep(0.52, 0.76, t));
return mix(col, c4, smoothstep(0.76, 0.96, t));
}
void main() {
float latFade = mix(1.0, smoothstep(0.0, 0.18, vUV.y) * smoothstep(1.0, 0.82, vUV.y), smoothstep(0.02, 0.25, vUV.x));
float alpha = clamp(uSkirtFade, 0.0, 1.0) * (1.0 - smoothstep(0.28, 0.92, vUV.x)) * latFade;
if (alpha <= 0.01) discard;
float nx = vNormalXZ.x * max(uExag, 0.01);
float nz = vNormalXZ.y * max(uExag, 0.01);
float ny = sqrt(max(0.02, 1.0 - min(0.98, vNormalXZ.x * vNormalXZ.x + vNormalXZ.y * vNormalXZ.y)));
vec3 n = normalize(vec3(nx, ny, nz));
vec2 edgeUV = vec2(0.999, clamp(vUV.y, 0.001, 0.999));
vec3 edgeBio = texture(uBiomeAtlas, edgeUV).rgb;
vec3 edgeMsk = texture(uMasks, edgeUV).rgb;
vec4 edgeNaos = texture(uNormalAOShadow, edgeUV);
float edgeAO = edgeNaos.b;
float edgeShadow = mix(1.0, 0.50 + 0.50 * edgeNaos.a, uShadowWeight);
float edgeRock = edgeMsk.b * (1.0 - smoothstep(0.55, 0.88, n.y)) + edgeBio.b * (1.0 - smoothstep(0.48, 0.72, n.y)) * 0.88;
float edgeScree = edgeMsk.b * smoothstep(0.55, 0.88, n.y) * (1.0 - edgeBio.b);
float edgeW = max(edgeBio.r + edgeBio.g + edgeScree + edgeRock + edgeBio.b, 1e-4);
vec3 edgeSrgb = (
mix(vec3(0.16, 0.26, 0.17), vec3(0.22, 0.31, 0.20), smoothstep(1400.0, 2600.0, vElevM)) * edgeBio.r +
mix(vec3(0.41, 0.43, 0.29), vec3(0.31, 0.40, 0.25), smoothstep(1100.0, 2400.0, vElevM)) * edgeBio.g +
mix(vec3(0.42, 0.39, 0.35), vec3(0.50, 0.47, 0.43), smoothstep(2800.0, 4000.0, vElevM)) * edgeScree +
mix(vec3(0.35, 0.34, 0.32), vec3(0.45, 0.43, 0.41), smoothstep(2500.0, 4500.0, vElevM)) * edgeRock +
vec3(0.84, 0.87, 0.90) * edgeBio.b
) / edgeW;
float slopeRock = 1.0 - smoothstep(0.48, 0.78, n.y);
float snow = smoothstep(3650.0, 4450.0, vElevM) * smoothstep(0.55, 0.86, n.y);
vec3 cForest = mix(vec3(0.09, 0.19, 0.12), vec3(0.14, 0.25, 0.16), smoothstep(1200.0, 2300.0, vElevM));
vec3 cGrass = vec3(0.26, 0.33, 0.21);
vec3 low = mix(cForest, cGrass, smoothstep(1900.0, 2900.0, vElevM));
vec3 rock = mix(vec3(0.24, 0.23, 0.22), vec3(0.32, 0.31, 0.31), smoothstep(2400.0, 3800.0, vElevM));
vec3 colSrgb = mix(low, rock, max(smoothstep(2300.0, 3250.0, vElevM), slopeRock * 0.88));
colSrgb = mix(colSrgb, vec3(0.84, 0.87, 0.90), snow);
colSrgb = mix(edgeSrgb, colSrgb, smoothstep(0.0, 0.14, vUV.x));
if (uSurfaceMode == 2) colSrgb = mix(vec3(0.42, 0.45, 0.41), vec3(0.51, 0.53, 0.48), 0.5 + 0.5 * n.y);
else if (uSurfaceMode == 3) colSrgb = skirtAltSrgb(vElevM);
float seamT = smoothstep(0.0, 0.14, vUV.x);
float ao = mix(edgeAO, 0.82, seamT);
float castShadow = mix(edgeShadow, 1.0, seamT);
vec3 albedoLin = colSrgb * colSrgb;
const vec3 kBaseDir = normalize(vec3(-0.55, 0.68, -0.48));
float baseNdl = clamp(dot(n, kBaseDir) * 0.5 + 0.5, 0.0, 1.0);
float baseHemi = 0.5 + 0.5 * n.y;
vec3 litLin = albedoLin * mix(0.26, 1.18, baseNdl) * mix(0.70, 1.06, baseHemi) * mix(1.0, ao, 0.50);
if (uLightingEnhanced == 1) {
vec3 sunDir = normalize(uSunDir);
vec3 crossDir = normalize(vec3(-sunDir.x * 0.75 + 0.25, 0.62, -sunDir.z * 0.75 - 0.25));
vec3 viewDir = normalize(uEyePos - vWorldPos);
float ndl = max(0.0, dot(n, sunDir));
float wrapNdl = max(0.0, (dot(n, sunDir) + 0.16) / 1.16);
float direct = mix(ndl, wrapNdl, 0.18) * castShadow;
float crossNdl = max(0.0, dot(n, crossDir));
vec3 sunCol = mix(vec3(1.16, 1.08, 0.94), vec3(1.26, 0.96, 0.64), uWarmth);
vec3 skyCol = vec3(0.28, 0.35, 0.46);
float aoSoft = 0.42 + 0.58 * ao;
float shadowFill = (1.0 - clamp(direct * 1.5, 0.0, 1.0)) * aoSoft;
litLin = albedoLin * (sunCol * direct * 0.98 + vec3(0.32, 0.38, 0.48) * crossNdl * 0.56 * aoSoft + skyCol * aoSoft * baseHemi * 0.48 + vec3(0.10, 0.11, 0.13) * shadowFill);
if (uHazeStrength > 0.01) {
float dEff = max(0.0, vOptDistKm - mix(18.0, 12.0, uSkyBlend));
float hScale = exp(-max(0.0, vElevM - 700.0) / 2600.0);
float dens = 0.0092 * (0.35 + 0.65 * hScale) * uHazeStrength;
float fogAmt = min(1.0 - exp(-dEff * dens), 0.34) * smoothstep(0.05, 0.85, uSkyBlend);
vec3 hazeLin = mix(vec3(0.22, 0.34, 0.54), vec3(0.36, 0.42, 0.52), uWarmth);
float sunCos = max(0.0, dot(-viewDir, sunDir));
float mie = pow(sunCos, 8.0) * 0.12 * uWarmth * smoothstep(10.0, 35.0, vOptDistKm);
hazeLin += vec3(0.30, 0.22, 0.10) * mie;
litLin = mix(litLin, hazeLin, fogAmt);
}
}
vec3 mapped = acesToneMap(litLin * 1.12);
vec3 sq = sqrt(clamp(mapped, 0.0, 1.0));
vec3 srgbOut = sq * 0.92 + sqrt(sq) * 0.08;
outColor = vec4(srgbOut * alpha, alpha);
}
`;function getAltitudeRangeM(){const reg=(typeof window!=="undefined"?window.__alatauRegionRegistry?.getActiveRegion?.():null)||REGION;const altMinM=Number.isFinite(reg?.base)?Math.round(reg.base/100)*100:700;const altMaxM=Number.isFinite(reg?.maxElevation)?Math.round(reg.maxElevation/100)*100:5000;return{altMinM,altMaxM:Math.max(altMinM+100,altMaxM)};}
export class TerrainMaterials{constructor(gl,tracker,caps){this.gl=gl;this.tracker=tracker;this.caps=caps;this.prog=createProgram(gl,tracker,TERRAIN_COMMON_VS,TERRAIN_PBR_FS);this.u={};for(const name of["uViewProj","uHeightMap","uPatchHeightMap","uPatchTexSize","uPatchUV","uPatchEnabled","uWorldSize","uHeightTexSize","uEyePos","uExag","uPatchN","uCurvK","uBaseM","uUseRG8","uNormalAOShadow","uBiomeAtlas","uMasks","uDetailArr","uSatelliteTex","uSunDir","uShadowWeight","uContours","uHazeStrength","uSkyBlend","uWarmth","uSurfaceMode","uDetailTier","uLightingEnhanced","uAtmosTier","uIsTabletop","uLodDebug","uHasSat","uAltMinM","uAltMaxM",]){this.u[name]=gl.getUniformLocation(this.prog,name);}
this.wallProg=createProgram(gl,tracker,WALL_VS,WALL_FS);this.wallU={};for(const name of["uViewProj","uEyePos","uExag","uCurvK","uFloorKm","uBaseKm","uWallAlpha"]){this.wallU[name]=gl.getUniformLocation(this.wallProg,name);}
this.skirtProg=createProgram(gl,tracker,EAST_SKIRT_VS,EAST_SKIRT_FS);this.skirtU={};for(const name of["uViewProj","uEyePos","uExag","uCurvK","uBaseM","uBiomeAtlas","uMasks","uNormalAOShadow","uSunDir","uShadowWeight","uHazeStrength","uSkyBlend","uWarmth","uSkirtFade","uLightingEnhanced","uIsTabletop","uSurfaceMode","uAltMinM","uAltMaxM",]){this.skirtU[name]=gl.getUniformLocation(this.skirtProg,name);}
this.normalAoTex=null;this.biomeTex=null;this.masksTex=null;this.detailArrTex=null;this.satTex=null;this.hasSat=false;this.anisoExt=caps.anisotropyExt?(gl.getExtension("EXT_texture_filter_anisotropic")||gl.getExtension("WEBKIT_EXT_texture_filter_anisotropic")):null;this._appliedAniso=0;this._appliedBaseAniso=0;this._appliedSatAniso=0;this._lastProfileAniso=4;}
_uploadTex2D(imgOrData,internalFmt,fmt,w,h,mipmap=true,minFilter=null){const gl=this.gl;const estBytes=Math.round(w*h*4*(mipmap?1.333:1.0));const tex=this.tracker.createTexture(estBytes);gl.bindTexture(gl.TEXTURE_2D,tex);gl.pixelStorei(gl.UNPACK_ALIGNMENT,1);if(ArrayBuffer.isView(imgOrData)){gl.texImage2D(gl.TEXTURE_2D,0,internalFmt,w,h,0,fmt,gl.UNSIGNED_BYTE,imgOrData);}else{gl.texImage2D(gl.TEXTURE_2D,0,internalFmt,fmt,gl.UNSIGNED_BYTE,imgOrData);}
if(mipmap){gl.generateMipmap(gl.TEXTURE_2D);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,minFilter||gl.LINEAR_MIPMAP_LINEAR);}else{gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);}
gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);return tex;}
init(assets){const gl=this.gl;const t=assets.textures;if(this.normalAoTex)this.tracker.deleteTexture(this.normalAoTex);this.normalAoTex=this._uploadTex2D(t.normalAoShadowRGBA,gl.RGBA8,gl.RGBA,t.normalWidth,t.normalHeight,true,gl.LINEAR_MIPMAP_LINEAR);if(this.biomeTex)this.tracker.deleteTexture(this.biomeTex);this.biomeTex=this._uploadTex2D(t.biomeAtlas,gl.RGBA8,gl.RGBA,t.biomeAtlas.width,t.biomeAtlas.height,true,gl.LINEAR_MIPMAP_LINEAR);if(this.masksTex)this.tracker.deleteTexture(this.masksTex);this.masksTex=this._uploadTex2D(t.surfaceMasks,gl.RGBA8,gl.RGBA,t.surfaceMasks.width,t.surfaceMasks.height,true,gl.LINEAR_MIPMAP_LINEAR);this._appliedBaseAniso=0;if(t.details&&t.details.length===4){this.setDetailTextures(t.details);}else{const gl=this.gl;if(this.detailArrTex)this.tracker.deleteTexture(this.detailArrTex);this.detailArrTex=this.tracker.createTexture(64);gl.bindTexture(gl.TEXTURE_2D_ARRAY,this.detailArrTex);gl.pixelStorei(gl.UNPACK_ALIGNMENT,1);const neutral=new Uint8Array([128,128,128,255,128,128,128,255,128,128,128,255,128,128,128,255]);gl.texImage3D(gl.TEXTURE_2D_ARRAY,0,gl.RGBA8,1,1,4,0,gl.RGBA,gl.UNSIGNED_BYTE,neutral);gl.texParameteri(gl.TEXTURE_2D_ARRAY,gl.TEXTURE_MIN_FILTER,gl.LINEAR);gl.texParameteri(gl.TEXTURE_2D_ARRAY,gl.TEXTURE_MAG_FILTER,gl.LINEAR);gl.texParameteri(gl.TEXTURE_2D_ARRAY,gl.TEXTURE_WRAP_S,gl.REPEAT);gl.texParameteri(gl.TEXTURE_2D_ARRAY,gl.TEXTURE_WRAP_T,gl.REPEAT);this._appliedAniso=0;}
if(!this.satTex){this.satTex=this._uploadTex2D(new Uint8Array([80,90,80,255]),gl.SRGB8_ALPHA8,gl.RGBA,1,1,false);}}
setDetailTextures(details){if(!details||details.length!==4)return;const gl=this.gl;if(this.detailArrTex)this.tracker.deleteTexture(this.detailArrTex);const sz=details[0].width;this.detailArrTex=this.tracker.createTexture(Math.round(sz*sz*4*4*1.333));gl.bindTexture(gl.TEXTURE_2D_ARRAY,this.detailArrTex);gl.pixelStorei(gl.UNPACK_ALIGNMENT,1);gl.texImage3D(gl.TEXTURE_2D_ARRAY,0,gl.RGBA8,sz,sz,4,0,gl.RGBA,gl.UNSIGNED_BYTE,null);for(let layer=0;layer<4;layer++){gl.texSubImage3D(gl.TEXTURE_2D_ARRAY,0,0,0,layer,sz,sz,1,gl.RGBA,gl.UNSIGNED_BYTE,details[layer]);}
gl.generateMipmap(gl.TEXTURE_2D_ARRAY);gl.texParameteri(gl.TEXTURE_2D_ARRAY,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);gl.texParameteri(gl.TEXTURE_2D_ARRAY,gl.TEXTURE_MAG_FILTER,gl.LINEAR);gl.texParameteri(gl.TEXTURE_2D_ARRAY,gl.TEXTURE_WRAP_S,gl.REPEAT);gl.texParameteri(gl.TEXTURE_2D_ARRAY,gl.TEXTURE_WRAP_T,gl.REPEAT);this._appliedAniso=0;}
setLazySatellite(imageBitmap){if(!imageBitmap)return;const gl=this.gl;if(this.satTex)this.tracker.deleteTexture(this.satTex);this.satTex=this._uploadTex2D(imageBitmap,gl.SRGB8_ALPHA8,gl.RGBA,imageBitmap.width,imageBitmap.height,true);this._appliedSatAniso=0;if(this.anisoExt&&this.caps.maxAnisotropy>1){const satAniso=Math.max(1,Math.min(this._lastProfileAniso||4,this.caps.maxAnisotropy));this._appliedSatAniso=satAniso;gl.bindTexture(gl.TEXTURE_2D,this.satTex);gl.texParameterf(gl.TEXTURE_2D,this.anisoExt.TEXTURE_MAX_ANISOTROPY_EXT,satAniso);}
this.hasSat=true;}
drawTerrain(terrainCore,camera,state,profile,nInst,preAtmos=null){const gl=this.gl;const atmos=preAtmos||computeAtmosphereParams(camera,state);const exag=camera.effectiveExag??camera.exag??1.0;const curvK=camera.earthCurvature&&camera.cameraProjection==="realistic"?EARTH_CURV_K:0.0;const isTabletop=camera.cameraProjection==="tabletop"||camera.cameraProjection==="2d"?1:0;const surfaceIdx=state.surfaceMode==="satellite"?1:state.surfaceMode==="plain"?2:state.surfaceMode==="altitude"?3:0;const profileAniso=Math.max(4,Number(profile?.aniso)||4);this._lastProfileAniso=profileAniso;if(this.anisoExt&&this.caps.maxAnisotropy>1){const baseAniso=Math.min(profileAniso,this.caps.maxAnisotropy);if(baseAniso!==this._appliedBaseAniso){this._appliedBaseAniso=baseAniso;for(const tex of[this.normalAoTex,this.biomeTex,this.masksTex]){if(!tex)continue;gl.bindTexture(gl.TEXTURE_2D,tex);gl.texParameterf(gl.TEXTURE_2D,this.anisoExt.TEXTURE_MAX_ANISOTROPY_EXT,baseAniso);}}const detailAniso=state.moving?Math.min(4,this.caps.maxAnisotropy):baseAniso;if(detailAniso!==this._appliedAniso){this._appliedAniso=detailAniso;gl.bindTexture(gl.TEXTURE_2D_ARRAY,this.detailArrTex);gl.texParameterf(gl.TEXTURE_2D_ARRAY,this.anisoExt.TEXTURE_MAX_ANISOTROPY_EXT,detailAniso);}if(this.satTex&&this.hasSat){const satAniso=baseAniso;if(satAniso!==this._appliedSatAniso){this._appliedSatAniso=satAniso;gl.bindTexture(gl.TEXTURE_2D,this.satTex);gl.texParameterf(gl.TEXTURE_2D,this.anisoExt.TEXTURE_MAX_ANISOTROPY_EXT,satAniso);}}}
gl.useProgram(this.prog);gl.bindVertexArray(terrainCore.vao);gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,terrainCore.heightTex);gl.uniform1i(this.u.uHeightMap,0);gl.activeTexture(gl.TEXTURE1);gl.bindTexture(gl.TEXTURE_2D,this.normalAoTex);gl.uniform1i(this.u.uNormalAOShadow,1);gl.activeTexture(gl.TEXTURE2);gl.bindTexture(gl.TEXTURE_2D,this.biomeTex);gl.uniform1i(this.u.uBiomeAtlas,2);gl.activeTexture(gl.TEXTURE3);gl.bindTexture(gl.TEXTURE_2D,this.masksTex);gl.uniform1i(this.u.uMasks,3);gl.activeTexture(gl.TEXTURE4);gl.bindTexture(gl.TEXTURE_2D_ARRAY,this.detailArrTex);gl.uniform1i(this.u.uDetailArr,4);gl.activeTexture(gl.TEXTURE5);gl.bindTexture(gl.TEXTURE_2D,this.satTex);gl.uniform1i(this.u.uSatelliteTex,5);const usePatch=Boolean(terrainCore.patchHeightTex&&terrainCore.demPatch&&profile?.id!=="eco");gl.activeTexture(gl.TEXTURE6);gl.bindTexture(gl.TEXTURE_2D,usePatch?terrainCore.patchHeightTex:terrainCore.heightTex);gl.uniform1i(this.u.uPatchHeightMap,6);gl.uniform1i(this.u.uPatchEnabled,usePatch?1:0);if(usePatch){const p=terrainCore.demPatch;gl.uniform2f(this.u.uPatchTexSize,p.grid.nx,p.grid.ny);gl.uniform4f(this.u.uPatchUV,p.u0,p.v0,p.u1,p.v1);}else{gl.uniform2f(this.u.uPatchTexSize,1,1);gl.uniform4f(this.u.uPatchUV,0,0,0,0);}gl.uniformMatrix4fv(this.u.uViewProj,false,camera.viewProj);gl.uniform2f(this.u.uWorldSize,WIDTH,DEPTH);gl.uniform2f(this.u.uHeightTexSize,terrainCore.dem.nx,terrainCore.dem.ny);gl.uniform3fv(this.u.uEyePos,camera.eyePos);gl.uniform1f(this.u.uExag,exag);gl.uniform1f(this.u.uPatchN,PATCH_N);gl.uniform1f(this.u.uCurvK,curvK);gl.uniform1f(this.u.uBaseM,REGION.base);gl.uniform1i(this.u.uUseRG8,terrainCore.useRG8?1:0);gl.uniform3fv(this.u.uSunDir,atmos.sunDir);gl.uniform1f(this.u.uShadowWeight,atmos.shadowWeight);gl.uniform1f(this.u.uContours,state.contours?1.0:0.0);gl.uniform1f(this.u.uHazeStrength,atmos.hazeStrength);gl.uniform1f(this.u.uSkyBlend,atmos.skyBlend);gl.uniform1f(this.u.uWarmth,atmos.warmth);gl.uniform1i(this.u.uSurfaceMode,surfaceIdx);const effDetailTier=state.moving?Math.min(profile.detailTier??2,1):(profile.detailTier??2);gl.uniform1i(this.u.uDetailTier,effDetailTier);gl.uniform1i(this.u.uLightingEnhanced,state.lightingEnhanced&&camera.cameraProjection!=="2d"?1:0);gl.uniform1i(this.u.uAtmosTier,profile.atmosTier??2);gl.uniform1i(this.u.uIsTabletop,isTabletop);gl.uniform1i(this.u.uLodDebug,state.lodDebug?1:0);gl.uniform1i(this.u.uHasSat,this.hasSat?1:0);const{altMinM,altMaxM}=getAltitudeRangeM();gl.uniform1f(this.u.uAltMinM,altMinM);gl.uniform1f(this.u.uAltMaxM,altMaxM);gl.enable(gl.POLYGON_OFFSET_FILL);gl.polygonOffset(1.0,2.0);gl.drawElementsInstanced(gl.TRIANGLES,terrainCore.patch.indices.length,gl.UNSIGNED_SHORT,0,nInst);gl.disable(gl.POLYGON_OFFSET_FILL);let drawCalls=1;let extraTris=0;if(terrainCore.wallVao&&camera.cameraProjection!=="2d"&&atmos.platformAlpha>=0.999){gl.useProgram(this.wallProg);gl.bindVertexArray(terrainCore.wallVao);gl.uniformMatrix4fv(this.wallU.uViewProj,false,camera.viewProj);gl.uniform3fv(this.wallU.uEyePos,camera.eyePos);gl.uniform1f(this.wallU.uExag,exag);gl.uniform1f(this.wallU.uCurvK,curvK);gl.uniform1f(this.wallU.uFloorKm,FLOOR);gl.uniform1f(this.wallU.uBaseKm,REGION.base/1000);gl.uniform1f(this.wallU.uWallAlpha,1.0);if(terrainCore.wallFaces&&typeof camera.boxInFrustum==="function"){for(const f of terrainCore.wallFaces){if(!camera.boxInFrustum(f.minX,FLOOR-0.5,f.minZ,f.maxX,f.maxTopKm*exag+0.15,f.maxZ))continue;gl.drawElements(gl.TRIANGLES,f.count,gl.UNSIGNED_SHORT,f.offset*2);drawCalls++;extraTris+=f.count/3;}}else{gl.drawElements(gl.TRIANGLES,terrainCore.wallCount,gl.UNSIGNED_SHORT,0);drawCalls++;extraTris+=terrainCore.wallCount/3;}}
gl.bindVertexArray(null);return{drawCalls,extraTris};}
drawHorizonOverlay(terrainCore,camera,state,atmos){if(!atmos||camera.cameraProjection==="2d")return{drawCalls:0,extraTris:0};const gl=this.gl;const isRealistic=camera.cameraProjection==="realistic";const exag=camera.effectiveExag??camera.exag??1.0;const curvK=camera.earthCurvature&&isRealistic?EARTH_CURV_K:0.0;const surfaceIdx={relief:0,satellite:1,plain:2,altitude:3}[state.surfaceMode]??0;let drawCalls=0;let extraTris=0;if(terrainCore.wallVao&&isRealistic&&atmos.platformAlpha<0.999&&atmos.platformAlpha>0.01){gl.enable(gl.BLEND);gl.blendFunc(gl.ONE,gl.ONE_MINUS_SRC_ALPHA);gl.depthMask(false);gl.useProgram(this.wallProg);gl.bindVertexArray(terrainCore.wallVao);gl.uniformMatrix4fv(this.wallU.uViewProj,false,camera.viewProj);gl.uniform3fv(this.wallU.uEyePos,camera.eyePos);gl.uniform1f(this.wallU.uExag,exag);gl.uniform1f(this.wallU.uCurvK,curvK);gl.uniform1f(this.wallU.uFloorKm,FLOOR);gl.uniform1f(this.wallU.uBaseKm,REGION.base/1000);gl.uniform1f(this.wallU.uWallAlpha,atmos.platformAlpha);gl.drawElements(gl.TRIANGLES,terrainCore.wallCount,gl.UNSIGNED_SHORT,0);gl.depthMask(true);gl.disable(gl.BLEND);drawCalls++;extraTris+=terrainCore.wallCount/3;}
const skirtFade=atmos.skirtFade??0;if(terrainCore.skirtVao&&state.horizonSkirt&&isRealistic&&skirtFade>0.01){gl.enable(gl.BLEND);gl.blendFunc(gl.ONE,gl.ONE_MINUS_SRC_ALPHA);gl.depthMask(false);gl.useProgram(this.skirtProg);gl.bindVertexArray(terrainCore.skirtVao);gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,this.biomeTex);gl.uniform1i(this.skirtU.uBiomeAtlas,0);gl.activeTexture(gl.TEXTURE1);gl.bindTexture(gl.TEXTURE_2D,this.masksTex);gl.uniform1i(this.skirtU.uMasks,1);gl.activeTexture(gl.TEXTURE2);gl.bindTexture(gl.TEXTURE_2D,this.normalAoTex);gl.uniform1i(this.skirtU.uNormalAOShadow,2);gl.uniformMatrix4fv(this.skirtU.uViewProj,false,camera.viewProj);gl.uniform3fv(this.skirtU.uEyePos,camera.eyePos);gl.uniform1f(this.skirtU.uExag,exag);gl.uniform1f(this.skirtU.uCurvK,curvK);gl.uniform1f(this.skirtU.uBaseM,REGION.base);gl.uniform3fv(this.skirtU.uSunDir,atmos.sunDir);gl.uniform1f(this.skirtU.uShadowWeight,atmos.shadowWeight);gl.uniform1f(this.skirtU.uHazeStrength,atmos.hazeStrength);gl.uniform1f(this.skirtU.uSkyBlend,atmos.skyBlend);gl.uniform1f(this.skirtU.uWarmth,atmos.warmth);gl.uniform1f(this.skirtU.uSkirtFade,skirtFade);gl.uniform1i(this.skirtU.uLightingEnhanced,state.lightingEnhanced?1:0);gl.uniform1i(this.skirtU.uIsTabletop,0);gl.uniform1i(this.skirtU.uSurfaceMode,surfaceIdx);const{altMinM,altMaxM}=getAltitudeRangeM();gl.uniform1f(this.skirtU.uAltMinM,altMinM);gl.uniform1f(this.skirtU.uAltMaxM,altMaxM);gl.drawElements(gl.TRIANGLES,terrainCore.skirtCount,gl.UNSIGNED_SHORT,0);gl.depthMask(true);gl.disable(gl.BLEND);drawCalls++;extraTris+=terrainCore.skirtCount/3;}
gl.bindVertexArray(null);return{drawCalls,extraTris};}
clearRegionTextures(){for(const tex of[this.normalAoTex,this.biomeTex,this.masksTex,this.detailArrTex,this.satTex]){if(tex)this.tracker.deleteTexture(tex);}this.normalAoTex=null;this.biomeTex=null;this.masksTex=null;this.detailArrTex=null;this.satTex=null;this.hasSat=false;this._appliedAniso=0;this._appliedBaseAniso=0;this._appliedSatAniso=0;}
dispose(){this.clearRegionTextures();if(this.prog)this.tracker.deleteProgram(this.prog);if(this.wallProg)this.tracker.deleteProgram(this.wallProg);if(this.skirtProg)this.tracker.deleteProgram(this.skirtProg);this.prog=null;this.wallProg=null;this.skirtProg=null;}}
