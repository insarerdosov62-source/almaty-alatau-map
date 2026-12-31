import{REGION,WIDTH,DEPTH,EARTH_CURV_K,clamp,toWorld,toGeo}from"./elevation-service.js?v=104";import{RENDERER_BUILD}from"./renderer-interface.js?v=104";import{GpuResourceTracker}from"./gpu-resources.js?v=104";import{createProgram}from"./terrain-core.js?v=104";const _POLY_CLIP_A=new Float64Array(36);const _POLY_CLIP_B=new Float64Array(36);const _SEG_CLIP_OUT=new Float64Array(8);const _DP_ARR_POOL=[];const _DP_NODE_POOL=[];export const CARTO_STYLES=[{col:[0.84,0.86,0.89],op:0.86,cas:[0.12,0.15,0.17],cw:1.1,w:2.4,dOn:0,dOff:0,minZ:1.0,group:"roads"},{col:[0.71,0.75,0.78],op:0.76,cas:[0.12,0.14,0.15],cw:0.9,w:1.7,dOn:0,dOff:0,minZ:1.8,group:"roads"},{col:[0.78,0.70,0.60],op:0.74,cas:[0.12,0.14,0.14],cw:0.8,w:1.4,dOn:6,dOff:3,minZ:2.2,group:"roads"},{col:[0.64,0.68,0.72],op:0.64,cas:[0.12,0.14,0.15],cw:0.7,w:1.2,dOn:0,dOff:0,minZ:7.5,group:"roads"},{col:[0.31,0.70,0.96],op:0.92,cas:[0.06,0.18,0.26],cw:1.0,w:2.0,dOn:0,dOff:0,minZ:1.0,group:"water"},{col:[0.44,0.77,0.98],op:0.84,cas:[0.06,0.18,0.26],cw:0.5,w:1.1,dOn:0,dOff:0,minZ:3.5,group:"water"},{col:[0.29,0.87,0.50],op:0.80,cas:[0.02,0.31,0.23],cw:1.1,w:1.6,dOn:9,dOff:4,minZ:1.0,group:"protected"},{col:[0.44,0.40,0.38],op:0.58,cas:[0.11,0.10,0.09],cw:0.7,w:1.2,dOn:0,dOff:0,minZ:3.5,group:"cliffs_ridges"},{col:[0.91,0.87,0.82],op:0.48,cas:[0.14,0.12,0.11],cw:0.6,w:1.0,dOn:0,dOff:0,minZ:3.5,group:"cliffs_ridges"},{col:[0.56,0.85,0.97],op:0.86,cas:[0.05,0.18,0.28],cw:0.0,w:1.1,dOn:0,dOff:0,minZ:1.0,group:"water"},{col:[0.95,0.82,0.66],op:0.95,cas:[0.17,0.12,0.09],cw:1.1,w:1.85,dOn:5,dOff:3.5,minZ:1.8,group:"mountain_paths"},{col:[0.90,0.84,0.75],op:0.88,cas:[0.15,0.13,0.11],cw:0.8,w:1.35,dOn:2.5,dOff:2.5,minZ:3.5,group:"mountain_paths"},{col:[0.88,0.32,0.32],op:0.92,cas:[0.09,0.11,0.10],cw:1.1,w:2.0,dOn:8,dOff:3,minZ:2.5,group:"infrastructure"},{col:[0.80,0.84,0.88],op:0.92,cas:[0.09,0.11,0.10],cw:1.2,w:2.6,dOn:0,dOff:0,minZ:2.5,group:"infrastructure"},];const VEC_LINE_VS=`#version 300 es
precision highp float;
precision highp int;
layout(location = 0) in vec2 aCorner;
layout(location = 1) in vec4 aPtA;
layout(location = 2) in vec4 aPtB;
layout(location = 3) in float aStyle;
uniform mat4 uViewProj;
uniform vec2 uViewport;
uniform vec3 uEyePos;
uniform float uExag;
uniform float uCurvK;
uniform float uFocalPx;
uniform float uOrthoScale;
uniform float uDpr;
uniform int uIsHorizon;
uniform float uZoom;
uniform vec4 uStyleColOp[14];
uniform vec4 uStyleCasW[14];
uniform vec4 uStyleGeom[14];
uniform int uLayerMask;
out vec2 vLocalPx;
out float vSegLenPx;
out float vDashCoordPx;
flat out vec4 vStyleColOp;
flat out vec4 vStyleCasW;
flat out vec4 vStyleGeom;
vec3 toWorldPos(vec3 p) {
float y = p.y * uExag;
if (uExag > 0.01) {
y += clamp(0.005 * uExag, 0.003, 0.014);
}
if (uCurvK > 0.0) {
vec2 d = p.xz - uEyePos.xz;
y -= uCurvK * dot(d, d);
}
return vec3(p.x, y, p.z);
}
void main() {
int sid = int(aStyle + 0.5);
if (sid < 0 || sid >= 14 || (uLayerMask & (1 << sid)) == 0 || uZoom < uStyleGeom[sid].w) {
gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
vLocalPx = vec2(0.0); vSegLenPx = 0.0; vDashCoordPx = 0.0;
vStyleColOp = vec4(0.0); vStyleCasW = vec4(0.0); vStyleGeom = vec4(0.0);
return;
}
vStyleColOp = uStyleColOp[sid];
vStyleCasW = uStyleCasW[sid];
vStyleGeom = uStyleGeom[sid];
vec3 wA = toWorldPos(aPtA.xyz);
vec3 wB = toWorldPos(aPtB.xyz);
vec3 toEyeA = uEyePos - wA;
vec3 toEyeB = uEyePos - wB;
float distA = length(toEyeA);
float distB = length(toEyeB);
if (uIsHorizon == 1) {
float minD = min(distA, distB);
if (((sid == 3 || sid == 11) && minD > 7.5) || ((sid == 5 || sid == 7 || sid == 8) && minD > 18.0)) {
gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
vLocalPx = vec2(0.0); vSegLenPx = 0.0; vDashCoordPx = 0.0;
return;
}
}
float biasA = clamp(distA * 0.0024, 0.006, 0.042);
float biasB = clamp(distB * 0.0024, 0.006, 0.042);
if (uIsHorizon == 0 && uOrthoScale > 0.0) {
float ob = clamp(0.16 / max(uOrthoScale * 0.04, 1.0), 0.005, 0.036);
biasA = ob; biasB = ob;
}
wA += (toEyeA / max(distA, 1e-4)) * biasA;
wB += (toEyeB / max(distB, 1e-4)) * biasB;
vec4 cA = uViewProj * vec4(wA, 1.0);
vec4 cB = uViewProj * vec4(wB, 1.0);
const float NEAR_W = 0.035;
if (cA.w < NEAR_W && cB.w < NEAR_W) {
gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
vLocalPx = vec2(0.0); vSegLenPx = 0.0; vDashCoordPx = 0.0;
return;
}
float tA = 0.0, tB = 1.0;
if (cA.w < NEAR_W) { tA = (NEAR_W - cA.w) / (cB.w - cA.w); cA = mix(cA, cB, tA); }
else if (cB.w < NEAR_W) { tB = (NEAR_W - cA.w) / (cB.w - cA.w); cB = mix(cA, cB, tB); }
if (
(cA.x < -cA.w * 1.03 && cB.x < -cB.w * 1.03) ||
(cA.x > cA.w * 1.03 && cB.x > cB.w * 1.03) ||
(cA.y < -cA.w * 1.03 && cB.y < -cB.w * 1.03) ||
(cA.y > cA.w * 1.03 && cB.y > cB.w * 1.03) ||
(cA.z > cA.w && cB.z > cB.w)
) {
gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
vLocalPx = vec2(0.0); vSegLenPx = 0.0; vDashCoordPx = 0.0;
return;
}
vec2 halfVp = uViewport * 0.5;
vec2 pxA = (cA.xy / cA.w) * halfVp;
vec2 pxB = (cB.xy / cB.w) * halfVp;
vec2 delta = pxB - pxA;
float segLen = length(delta);
vec2 dir = segLen > 1e-4 ? delta / segLen : vec2(1.0, 0.0);
vec2 perp = vec2(-dir.y, dir.x);
float dpr = max(uDpr, 1.0);
float coreW = uStyleGeom[sid].x * dpr;
float casW = uStyleCasW[sid].w * dpr;
float halfTotal = coreW * 0.5 + casW + 0.45 * dpr;
float capExt = min(halfTotal, max(segLen * 0.5, 0.95 * dpr));
float alongPx = mix(-capExt, segLen + capExt, aCorner.x);
float acrossPx = aCorner.y * halfTotal;
float tSeg = clamp(alongPx / max(segLen, 1e-4), 0.0, 1.0);
vec4 clipBase = mix(cA, cB, tSeg);
vec2 pxTarget = pxA + dir * alongPx + perp * acrossPx;
vec2 pxCenter = mix(pxA, pxB, tSeg);
clipBase.xy += ((pxTarget - pxCenter) / halfVp) * clipBase.w;
gl_Position = clipBase;
vLocalPx = vec2(alongPx, acrossPx);
vSegLenPx = segLen;
float distKm = mix(aPtA.w, aPtB.w, mix(tA, tB, tSeg));
float pxPerKm = uIsHorizon == 1
? ((uFocalPx * dpr) / max(mix(distA, distB, tSeg), 0.25))
: (uOrthoScale > 0.0 ? (uOrthoScale * dpr) : ((uFocalPx * dpr) / max(mix(distA, distB, tSeg), 0.5)));
vDashCoordPx = distKm * pxPerKm;
}
`;const VEC_LINE_FS=`#version 300 es
precision highp float;
precision highp int;
in vec2 vLocalPx;
in float vSegLenPx;
in float vDashCoordPx;
flat in vec4 vStyleColOp;
flat in vec4 vStyleCasW;
flat in vec4 vStyleGeom;
uniform float uDpr;
out vec4 outColor;
void main() {
mediump float dpr = max(uDpr, 1.0);
mediump float dOn = vStyleGeom.y * dpr;
mediump float dOff = vStyleGeom.z * dpr;
if (dOn > 0.0 && dOff > 0.0) {
if (mod(vDashCoordPx, dOn + dOff) > dOn) discard;
}
mediump float coreW = vStyleGeom.x * dpr;
mediump float casW = vStyleCasW.w * dpr;
float proj = clamp(vLocalPx.x, 0.0, vSegLenPx);
mediump float d = length(vec2(vLocalPx.x - proj, vLocalPx.y));
mediump float rCore = coreW * 0.5;
mediump float rOuter = rCore + casW;
mediump float aa = 0.9 * dpr;
mediump float outerMask = 1.0 - smoothstep(rOuter - aa * 0.5, rOuter + aa * 0.5, d);
if (outerMask <= 0.004) discard;
mediump float coreMask = casW > 0.01 ? (1.0 - smoothstep(rCore - aa * 0.5, rCore + aa * 0.5, d)) : 1.0;
mediump vec3 col = mix(vStyleCasW.rgb, vStyleColOp.rgb, coreMask);
outColor = vec4(col, outerMask * vStyleColOp.a);
}
`;const VEC_POLY_VS=`#version 300 es
precision highp float;
precision highp int;
layout(location = 0) in vec3 aPos;
uniform mat4 uViewProj;
uniform vec3 uEyePos;
uniform float uExag;
uniform float uCurvK;
uniform float uBiasKm;
void main() {
float y = aPos.y * uExag;
if (uCurvK > 0.0) {
vec2 d = aPos.xz - uEyePos.xz;
y -= uCurvK * dot(d, d);
}
vec3 w = vec3(aPos.x, y, aPos.z);
vec3 toEye = uEyePos - w;
float d2 = dot(toEye, toEye);
float invD = inversesqrt(max(d2, 1e-8));
float dist = d2 * invD;
w += toEye * (invD * clamp(dist * 0.0014, 0.002, uBiasKm));
gl_Position = uViewProj * vec4(w, 1.0);
}
`;const VEC_POLY_FS=`#version 300 es
precision highp float;
uniform vec4 uColor;
out vec4 outColor;
void main() {
outColor = uColor;
}
`;function lonToTileX(lon,z){return Math.floor(((lon+180)/360)*(1<<z));}
function latToTileY(lat,z){const rad=(lat*Math.PI)/180;return Math.floor(((1-Math.log(Math.tan(rad)+1/Math.cos(rad))/Math.PI)/2)*(1<<z));}
function tileXToLon(x,z){return(x/(1<<z))*360-180;}
function tileYToLat(y,z){return(Math.atan(Math.sinh(Math.PI*(1-(2*y)/(1<<z))))*180)/Math.PI;}
const TILE_SIMPLIFY_M={11:139.5,12:69.8,13:34.9,14:17.4,15:0.44};export class CartoGPURenderer{constructor(gl,tracker=null){this.gl=gl;this.tracker=tracker||new GpuResourceTracker(gl);this.lineProg=createProgram(gl,this.tracker,VEC_LINE_VS,VEC_LINE_FS);this.polyProg=createProgram(gl,this.tracker,VEC_POLY_VS,VEC_POLY_FS);this.lineU={};for(const k of["uViewProj","uViewport","uEyePos","uExag","uCurvK","uFocalPx","uOrthoScale","uDpr","uIsHorizon","uZoom","uStyleColOp","uStyleCasW","uStyleGeom","uLayerMask",]){this.lineU[k]=gl.getUniformLocation(this.lineProg,k);}
this.polyU={};for(const k of["uViewProj","uEyePos","uExag","uCurvK","uBiasKm","uColor"]){this.polyU[k]=gl.getUniformLocation(this.polyProg,k);}
gl.useProgram(this.lineProg);const colOp=new Float32Array(14*4);const casW=new Float32Array(14*4);const geom=new Float32Array(14*4);for(let i=0;i<14;i++){const s=CARTO_STYLES[i];colOp.set([s.col[0],s.col[1],s.col[2],s.op],i*4);casW.set([s.cas[0],s.cas[1],s.cas[2],s.cw],i*4);geom.set([s.w,s.dOn,s.dOff,s.minZ],i*4);}
gl.uniform4fv(this.lineU.uStyleColOp,colOp);gl.uniform4fv(this.lineU.uStyleCasW,casW);gl.uniform4fv(this.lineU.uStyleGeom,geom);this.quadVbo=this.tracker.createBuffer(32);gl.bindBuffer(gl.ARRAY_BUFFER,this.quadVbo);gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([0,-1,1,-1,0,1,1,1]),gl.STATIC_DRAW);const makeLineBatch=()=>{const vao=this.tracker.createVertexArray();const vbo=this.tracker.createBuffer(0);gl.bindVertexArray(vao);gl.bindBuffer(gl.ARRAY_BUFFER,this.quadVbo);gl.enableVertexAttribArray(0);gl.vertexAttribPointer(0,2,gl.FLOAT,false,8,0);gl.bindBuffer(gl.ARRAY_BUFFER,vbo);gl.enableVertexAttribArray(1);gl.vertexAttribPointer(1,4,gl.FLOAT,false,36,0);gl.vertexAttribDivisor(1,1);gl.enableVertexAttribArray(2);gl.vertexAttribPointer(2,4,gl.FLOAT,false,36,16);gl.vertexAttribDivisor(2,1);gl.enableVertexAttribArray(3);gl.vertexAttribPointer(3,1,gl.FLOAT,false,36,32);gl.vertexAttribDivisor(3,1);gl.bindVertexArray(null);return{vao,vbo,count:0,capBytes:0,cpuScratch:new Float32Array(16384)};};this.underBatch=makeLineBatch();this.overBatch=makeLineBatch();const makePolyBatch=()=>{const vao=this.tracker.createVertexArray();const vbo=this.tracker.createBuffer(0);gl.bindVertexArray(vao);gl.bindBuffer(gl.ARRAY_BUFFER,vbo);gl.enableVertexAttribArray(0);gl.vertexAttribPointer(0,3,gl.FLOAT,false,12,0);gl.bindVertexArray(null);return{vao,vbo,verts:0,capBytes:0,cpuScratch:new Float32Array(16384)};};this.waterBatch=makePolyBatch();this.iceBatch=makePolyBatch();this.landBatch=makePolyBatch();this.worker=null;this.ready=false;this.initPromise=null;this.pending=new Map();this.reqId=0;this.tileCache=new Map();this.tileCacheBytes=0;this.maxGpuCacheBytes=32*1024*1024;this.inFlight=new Set();this.activeKeysKey="";this.dirtyRepack=false;this.settlementMap=new Map();this._settlementListCache=null;this.riverMap=new Map();this._riverListCache=null;this.elevationService=null;this._tileBoundsCache=new Map();this._prevLeafKeys=new Set();this._minorRoadMinZ=7.5;this.layersEnabled={roads:true,water:true,protected:true,cliffs_ridges:true,mountain_paths:true,infrastructure:true,ice:false,landcover:false,};this.stats={drawCalls:0,underSegs:0,overSegs:0,polyTris:0,cachedTiles:0,cacheMB:0,repackCpuMs:0,workerDecodeMs:0,vboBytes:0,settlementsCount:0,riversCount:0,};}
async init(pmtilesUrl,elevationService){this.reset();this._disposed=false;this.ready=false;if(elevationService)this.elevationService=elevationService;const resolvedPmtilesUrl=typeof location!=="undefined"?new URL(pmtilesUrl,location.href).href:pmtilesUrl;const workerUrl=new URL(`../cartographia-worker.js?v=${encodeURIComponent(RENDERER_BUILD)}`,import.meta.url);this.worker=new Worker(workerUrl);this.worker.onmessage=(ev)=>{const msg=ev.data;const p=this.pending.get(msg.id);if(p){this.pending.delete(msg.id);if(msg.ok)p.res(msg);else p.rej(new Error(msg.error));}};this.worker.onerror=(err)=>{for(const[,p]of this.pending)p.rej(new Error(err?.message||"Worker error"));this.pending.clear();};const regPayload={west:REGION.west,east:REGION.east,south:REGION.south,north:REGION.north,base:REGION.base,nx1s:REGION.nx1s,ny1s:REGION.ny1s};const pmtilesPromise=this._rpc({type:"init",url:resolvedPmtilesUrl,region:regPayload});let demPromise=Promise.resolve();const demGrid=elevationService?.dem||elevationService;if(demGrid&&demGrid.raw){const demCopy=demGrid.raw.slice();demPromise=this._rpc({type:"initDem",demU16:demCopy,nx:demGrid.nx,ny:demGrid.ny,offsetM:demGrid.offsetM??600,scaleM:demGrid.scaleM??0.1,region:regPayload,},[demCopy.buffer]);}else if(elevationService){throw new Error("CartoGPURenderer requires valid 1-arcsec ElevationGrid raw buffer");}
this.initPromise=Promise.all([pmtilesPromise,demPromise]).then(()=>{this.ready=true;try{const warm=this._desiredTiles({atlasZoom:1});this._fetchMissingTiles(warm.specs,this._onWarmTileReady||null);}catch{}});await this.initPromise;}
_rpc(payload,transfer=[]){const id=++this.reqId;return new Promise((res,rej)=>{this.pending.set(id,{res,rej});this.worker.postMessage({id,...payload},transfer);});}
_ingestSettlements(list){if(!Array.isArray(list)||!list.length)return;let changed=false;for(const s of list){if(!s||!s.name)continue;const hasUv=Number.isFinite(s.u)&&Number.isFinite(s.v);if(hasUv&&(s.u<0||s.u>1||s.v<0||s.v>1))continue;const wx=Number.isFinite(s.wx)?s.wx:toWorld(s.lon,s.lat).x;const wz=Number.isFinite(s.wz)?s.wz:toWorld(s.lon,s.lat).z;const geo=Number.isFinite(s.lon)&&Number.isFinite(s.lat)?{lon:s.lon,lat:s.lat}:toGeo(wx,wz);if(geo.lon<REGION.west-1e-4||geo.lon>REGION.east+1e-4||geo.lat<REGION.south-1e-4||geo.lat>REGION.north+1e-4)continue;const elevM=Number.isFinite(s.elevM)?s.elevM:REGION.base;const tileZ=Number.isFinite(s.tileZ)?s.tileZ:0;let matched=null;for(const existing of this.settlementMap.values()){if(existing.name!==s.name)continue;if((s.id!=null&&existing.id===s.id)||Math.hypot(existing.wx-wx,existing.wz-wz)<0.12){matched=existing;break;}}
if(matched){if(tileZ>(matched.tileZ??0)){Object.assign(matched,{...s,wx,wz,x:wx,z:wz,lon:geo.lon,lat:geo.lat,elevM,unexagKm:(elevM-REGION.base)*0.001,tileZ,});changed=true;}
continue;}
let key=hasUv?`${s.name}|${Number(s.u).toFixed(4)}|${Number(s.v).toFixed(4)}`:`${s.name}|${geo.lon.toFixed(4)}|${geo.lat.toFixed(4)}`;if(this.settlementMap.has(key)){key=`${key}|${this.settlementMap.size}`;}
this.settlementMap.set(key,{...s,wx,wz,x:wx,z:wz,lon:geo.lon,lat:geo.lat,elevM,unexagKm:(elevM-REGION.base)*0.001,tileZ,});changed=true;}
if(changed){this._settlementListCache=null;this.stats.settlementsCount=this.settlementMap.size;}}
getSettlementPoints(){if(!this._settlementListCache){this._settlementListCache=Array.from(this.settlementMap.values());}
return this._settlementListCache;}
_ingestRivers(list){if(!Array.isArray(list)||!list.length)return;let changed=false;for(const r of list){if(!r||!r.name)continue;const hasUv=Number.isFinite(r.u)&&Number.isFinite(r.v);if(hasUv&&(r.u<0||r.u>1||r.v<0||r.v>1))continue;const wx=Number.isFinite(r.wx)?r.wx:toWorld(r.lon,r.lat).x;const wz=Number.isFinite(r.wz)?r.wz:toWorld(r.lon,r.lat).z;const geo=Number.isFinite(r.lon)&&Number.isFinite(r.lat)?{lon:r.lon,lat:r.lat}:toGeo(wx,wz);if(geo.lon<REGION.west-1e-4||geo.lon>REGION.east+1e-4||geo.lat<REGION.south-1e-4||geo.lat>REGION.north+1e-4)continue;const sc=r.subclass||"waterway=river";const rank=sc==="waterway=river"?3:sc==="waterway=canal"?2:1;const mergeKm=sc==="waterway=river"?1.8:0.9;const normName=String(r.name).trim().toLowerCase();const tileZ=Number.isFinite(r.tileZ)?r.tileZ:0;const lenKm=Number.isFinite(r.lenKm)?r.lenKm:0;const elevM=Number.isFinite(r.elevM)?r.elevM:REGION.base;let matched=null;for(const existing of this.riverMap.values()){if(existing._normName!==normName||existing.subclass!==sc)continue;if(Math.hypot(existing.wx-wx,existing.wz-wz)<mergeKm){matched=existing;break;}}
if(matched){if(tileZ>(matched.tileZ??0)||(tileZ===(matched.tileZ??0)&&lenKm>(matched.lenKm??0))){Object.assign(matched,{...r,_normName:normName,_rank:rank,wx,wz,lon:geo.lon,lat:geo.lat,elevM,lenKm,tileZ});changed=true;}
continue;}
if(this.riverMap.size>=800){let dropKey=null,dropItem=null;for(const[k,v]of this.riverMap.entries()){if(!dropItem||v._rank<dropItem._rank||(v._rank===dropItem._rank&&v.lenKm<dropItem.lenKm)){dropKey=k;dropItem=v;}}if(dropItem&&(rank<dropItem._rank||(rank===dropItem._rank&&lenKm<=dropItem.lenKm)))continue;if(dropKey!=null)this.riverMap.delete(dropKey);}
const key=`${normName}|${sc}|${wx.toFixed(2)}|${wz.toFixed(2)}`;this.riverMap.set(key,{...r,_normName:normName,_rank:rank,wx,wz,lon:geo.lon,lat:geo.lat,elevM,lenKm,tileZ});changed=true;}
if(changed){this._riverListCache=null;this.stats.riversCount=this.riverMap.size;}}
getRiverLabels(){if(!this._riverListCache){this._riverListCache=Array.from(this.riverMap.values()).sort((a,b)=>(b._rank-a._rank)||(b.lenKm-a.lenKm));}
return this._riverListCache;}
_cachePut(key,tile){const bytes=tile.underSegs.byteLength+tile.overSegs.byteLength+tile.waterTris.byteLength+tile.iceTris.byteLength+tile.landTris.byteLength;let underMask=0;const uArr=tile.underSegs;for(let i=8;i<uArr.length;i+=9)underMask|=1<<(uArr[i]|0);let overMask=0;const oArr=tile.overSegs;for(let i=8;i<oArr.length;i+=9)overMask|=1<<(oArr[i]|0);if(this.tileCache.has(key)){this.tileCacheBytes-=this.tileCache.get(key).bytes;this.tileCache.delete(key);}
this.tileCache.set(key,{...tile,underMask,overMask,bytes});this.tileCacheBytes+=bytes;while(this.tileCacheBytes>this.maxGpuCacheBytes&&this.tileCache.size>0){const oldest=this.tileCache.keys().next().value;this.tileCacheBytes-=this.tileCache.get(oldest).bytes;this.tileCache.delete(oldest);}
this._ingestSettlements(tile.settlements);this._ingestRivers(tile.rivers);this.stats.cachedTiles=this.tileCache.size;this.stats.cacheMB=this.tileCacheBytes/(1024*1024);}
_tileWorldBounds(z,x,y){const key=`${z}/${x}/${y}`;const cached=this._tileBoundsCache.get(key);if(cached!==undefined)return cached;const halfW=WIDTH*0.5;const halfD=DEPTH*0.5;const lonW=tileXToLon(x,z);const lonE=tileXToLon(x+1,z);const latN=tileYToLat(y,z);const latS=tileYToLat(y+1,z);const nw=toWorld(lonW,latN);const se=toWorld(lonE,latS);if(se.x<=-halfW||nw.x>=halfW||se.z<=-halfD||nw.z>=halfD){this._tileBoundsCache.set(key,null);return null;}
const minX=clamp(nw.x,-halfW,halfW);const maxX=clamp(se.x,-halfW,halfW);const minZ=clamp(nw.z,-halfD,halfD);const maxZ=clamp(se.z,-halfD,halfD);let minRawKm=0.0;let maxRawKm=4.6;const sampler=this.elevationService?.dem?.sampleWorld?(wx,wz)=>this.elevationService.dem.sampleWorld(wx,wz):(typeof this.elevationService?.sample==="function"?(wx,wz)=>this.elevationService.sample(wx,wz):null);if(sampler){minRawKm=Infinity;maxRawKm=-Infinity;const steps=z<=12?3:2;for(let j=0;j<=steps;j++){const sz=minZ+((maxZ-minZ)*j)/steps;for(let i=0;i<=steps;i++){const sx=minX+((maxX-minX)*i)/steps;const elevKm=(sampler(sx,sz)-REGION.base)*0.001;if(elevKm<minRawKm)minRawKm=elevKm;if(elevKm>maxRawKm)maxRawKm=elevKm;}}
if(!Number.isFinite(minRawKm)||!Number.isFinite(maxRawKm)){minRawKm=0.0;maxRawKm=4.6;}}
const bounds={key,z,x,y,minX,maxX,minZ,maxZ,rawMinX:nw.x,rawMaxX:se.x,rawMinZ:nw.z,rawMaxZ:se.z,minRawKm,maxRawKm,childCoords:z<15?[[z+1,x<<1,y<<1],[z+1,(x<<1)+1,y<<1],[z+1,x<<1,(y<<1)+1],[z+1,(x<<1)+1,(y<<1)+1],]:null,childKeys:z<15?[`${z+1}/${x<<1}/${y<<1}`,`${z+1}/${(x<<1)+1}/${y<<1}`,`${z+1}/${x<<1}/${(y<<1)+1}`,`${z+1}/${(x<<1)+1}/${(y<<1)+1}`,]:null,minorKey:z===15?`14/${x>>1}/${y>>1}`:"",};this._tileBoundsCache.set(key,bounds);return bounds;}
_desiredTiles(camera){const atlasZ=Number(camera.atlasZoom??camera.state?.zoom??1);const hasFrustum=typeof camera.boxInFrustum==="function"&&camera.eyePos&&camera.eyePos.length>=3;if(!hasFrustum){const x0=Math.max(0,lonToTileX(REGION.west,11));const x1=Math.max(x0,lonToTileX(REGION.east,11));const y0=Math.max(0,latToTileY(REGION.north,11));const y1=Math.max(y0,latToTileY(REGION.south,11));const specs=[];for(let y=y0;y<=y1;y++){for(let x=x0;x<=x1;x++){specs.push({key:`11/${x}/${y}`,minorOnly:false});}}
return{tileZ:11,atlasZ,specs};}
const is2D=camera.cameraProjection==="2d";const isHorizon=camera.cameraProjection==="realistic"||camera.cameraMode==="horizon";const exag=is2D?0.0:(camera.effectiveExag??camera.exag??1.0);const curvDrop=camera.earthCurvature&&isHorizon?0.45:0.0;const eye=camera.eyePos;const target=camera.targetPos||[0,0,0];const focalPx=Math.max(200,camera.focalPx||1200);const orthoScale=Math.max(1,camera.orthoScalePxPerKm||camera.scale||20);const prevSet=this._prevLeafKeys;const evalNode=(z,x,y)=>{const b=this._tileWorldBounds(z,x,y);if(!b)return null;const minY=(b.minRawKm-0.14)*exag-curvDrop;const maxY=(b.maxRawKm+0.14)*exag+0.08;const pad=prevSet.has(b.key)?0.30:0.08;if(!camera.boxInFrustum(b.minX-pad,minY,b.minZ-pad,b.maxX+pad,maxY,b.maxZ+pad)){return null;}
const cx=clamp(eye[0],b.minX,b.maxX);const cy=clamp(eye[1],minY,maxY);const cz=clamp(eye[2],b.minZ,b.maxZ);const distKm=Math.hypot(eye[0]-cx,eye[1]-cy,eye[2]-cz);const pxPerKm=isHorizon?focalPx/Math.max(0.35,distKm):orthoScale;const tolM=TILE_SIMPLIFY_M[z]??17.4;const errPx=tolM*0.001*pxPerKm;const tx=clamp(target[0],b.minX,b.maxX);const tz=clamp(target[2],b.minZ,b.maxZ);const targetDistKm=Math.hypot(tx-target[0],tz-target[2]);const targetFocus=1.0/(1.0+targetDistKm*targetDistKm*0.25);const eyeFocus=1.0/(1.0+distKm*distKm*0.04);const focus=0.65*targetFocus+0.35*eyeFocus;const prevBonus=prevSet.has(b.key)?0.25:0;return{z,x,y,key:b.key,bounds:b,errPx,pxPerKm,focus,prevBonus,};};const roots=[];const rx0=Math.max(0,lonToTileX(REGION.west,11));const rx1=Math.max(rx0,lonToTileX(REGION.east,11));const ry0=Math.max(0,latToTileY(REGION.north,11));const ry1=Math.max(ry0,latToTileY(REGION.south,11));for(let y=ry0;y<=ry1;y++){for(let x=rx0;x<=rx1;x++){const n=evalNode(11,x,y);if(n)roots.push(n);}}
const pitch=camera.orbitState?.pitch??Math.PI/4;const isHighOverview=atlasZ<1.05&&is2D;const maxZ=(atlasZ>=4.0)?15:14;const maxTotalTiles=Math.max(roots.length,atlasZ<1.8?52:(atlasZ<4.5?48:42));const z15Mode=maxZ===15;const baseThresholdPx=atlasZ<2.2?1.8:(z15Mode?0.90:1.35);const includeMinor=atlasZ>=Math.max(1,(this._minorRoadMinZ??7.5)-1.5);const leaves=roots.slice();const childCache=new Map();const getVisChildren=(n)=>{let vc=childCache.get(n.key);if(vc!==undefined)return vc;const cc=n.bounds.childCoords;if(!cc){childCache.set(n.key,null);return null;}const arr=[];for(let j=0;j<4;j++){const ch=evalNode(cc[j][0],cc[j][1],cc[j][2]);if(ch)arr.push(ch);}vc=arr.length?arr:null;childCache.set(n.key,vc);return vc;};const seenMinor=new Set();if(!isHighOverview&&leaves.length>0&&leaves.length<maxTotalTiles){const maxSplits=maxTotalTiles;for(let sp=0;sp<maxSplits;sp++){let bestIdx=-1,bestScore=0,bestKids=null,bestMinor=0;for(let i=0;i<leaves.length;i++){const n=leaves[i];if(n.z>=maxZ)continue;const ck=n.bounds.childKeys;const childActive=Boolean(ck&&(prevSet.has(ck[0])||prevSet.has(ck[1])||prevSet.has(ck[2])||prevSet.has(ck[3])));const thresh=childActive?Math.max(0.65,baseThresholdPx*0.75):baseThresholdPx;if(n.errPx<=thresh)continue;const kids=getVisChildren(n);if(!kids)continue;const extraMinor=(n.z===14&&includeMinor&&!seenMinor.has(n.key))?1:0;const totalAfter=leaves.length-1+kids.length+extraMinor+seenMinor.size;if(totalAfter>maxTotalTiles)continue;const zBoost=n.z===11?1.65:n.z===12?1.28:n.z===13?1.0:0.9;const score=n.errPx*(0.45+0.55*n.focus)*zBoost+(childActive?0.6:0)+(prevSet.has(n.key)?0:0.05);if(score>bestScore){bestScore=score;bestIdx=i;bestKids=kids;bestMinor=extraMinor;}}if(bestIdx<0)break;const picked=leaves[bestIdx];if(bestMinor)seenMinor.add(picked.key);leaves.splice(bestIdx,1,...bestKids);}}const nextPrev=new Set();const specs=[];let maxLeafZ=11;leaves.sort((a,b)=>b.focus-a.focus||b.z-a.z);for(const n of leaves){nextPrev.add(n.key);if(n.z>maxLeafZ)maxLeafZ=n.z;specs.push({key:n.key,minorOnly:false});}for(const pKey of seenMinor){specs.push({key:pKey,minorOnly:true});}
this._prevLeafKeys=nextPrev;return{tileZ:maxLeafZ,atlasZ,specs};}
_fetchMissingTiles(specs,onTileReady=null){if(this._disposed||!this.worker||!this.ready)return null;const missing=[];for(const s of specs){if(!this.tileCache.has(s.key)&&!this.inFlight.has(s.key))missing.push(s.key);}
if(!missing.length)return null;return Promise.all(missing.map(async(k)=>{this.inFlight.add(k);try{const[z,x,y]=k.split("/").map(Number);const res=await this._rpc({type:"tileGpu",z,x,y});if(this._disposed)return;this.stats.workerDecodeMs=res.decodeMs||0;this._cachePut(k,{underSegs:res.underSegs,overSegs:res.overSegs,waterTris:res.waterTris,iceTris:res.iceTris,landTris:res.landTris,settlements:res.settlements||[],rivers:res.rivers||[],});this.dirtyRepack=true;if(typeof window!=="undefined"){window.__alatauCarto?.recordGpuTileStats?.({decodeMs:res.decodeMs||0,lruBytes:res.lruBytes||0,lruTiles:Math.max(res.lruTiles||0,this.tileCache.size),});}}catch(err){if(!this._disposed&&!/disposed/i.test(String(err?.message||err))){throw err;}}finally{this.inFlight.delete(k);}})).then(()=>{if(!this._disposed&&onTileReady)onTileReady();});}
async ensureTilesForCamera(camera){if(this.initPromise)await this.initPromise;if(!this.worker||!this.ready)return;const{specs}=this._desiredTiles(camera);const p=this._fetchMissingTiles(specs,null);if(p)await p;}
_clipSegToRect(ax,ay,az,ad,bx,by,bz,bd,rect){const dx=bx-ax;const dz=bz-az;if(dx===0&&ax===rect.maxX&&rect.hasRightSibling)return null;if(dz===0&&az===rect.maxZ&&rect.hasBottomSibling)return null;let t0=0.0;let t1=1.0;const clip=(p,q)=>{if(Math.abs(p)<1e-12)return q>=0;const r=q/p;if(p<0){if(r>t1)return false;if(r>t0)t0=r;}else{if(r<t0)return false;if(r<t1)t1=r;}
return true;};if(!clip(-dx,ax-rect.minX))return null;if(!clip(dx,rect.maxX-ax))return null;if(!clip(-dz,az-rect.minZ))return null;if(!clip(dz,rect.maxZ-az))return null;if(t1-t0<=1e-6)return null;_SEG_CLIP_OUT[0]=ax+dx*t0;_SEG_CLIP_OUT[1]=ay+(by-ay)*t0;_SEG_CLIP_OUT[2]=az+dz*t0;_SEG_CLIP_OUT[3]=ad+(bd-ad)*t0;_SEG_CLIP_OUT[4]=ax+dx*t1;_SEG_CLIP_OUT[5]=ay+(by-ay)*t1;_SEG_CLIP_OUT[6]=az+dz*t1;_SEG_CLIP_OUT[7]=ad+(bd-ad)*t1;return _SEG_CLIP_OUT;}
_clipTriToRect(ax,ay,az,bx,by,bz,cx,cy,cz,rect){const minX=ax<bx?(ax<cx?ax:cx):(bx<cx?bx:cx);const maxX=ax>bx?(ax>cx?ax:cx):(bx>cx?bx:cx);if(maxX<=rect.minX||minX>=rect.maxX)return 0;const minZ=az<bz?(az<cz?az:cz):(bz<cz?bz:cz);const maxZ=az>bz?(az>cz?az:cz):(bz>cz?bz:cz);if(maxZ<=rect.minZ||minZ>=rect.maxZ)return 0;if(minX>=rect.minX&&maxX<=rect.maxX&&minZ>=rect.minZ&&maxZ<=rect.maxZ){_POLY_CLIP_A[0]=ax;_POLY_CLIP_A[1]=ay;_POLY_CLIP_A[2]=az;_POLY_CLIP_A[3]=bx;_POLY_CLIP_A[4]=by;_POLY_CLIP_A[5]=bz;_POLY_CLIP_A[6]=cx;_POLY_CLIP_A[7]=cy;_POLY_CLIP_A[8]=cz;return 3;}
_POLY_CLIP_A[0]=ax;_POLY_CLIP_A[1]=ay;_POLY_CLIP_A[2]=az;_POLY_CLIP_A[3]=bx;_POLY_CLIP_A[4]=by;_POLY_CLIP_A[5]=bz;_POLY_CLIP_A[6]=cx;_POLY_CLIP_A[7]=cy;_POLY_CLIP_A[8]=cz;let n=3;const clipAxis=(src,count,dstBuf,axis,isMax,limit)=>{let out=0;const coordIdx=axis;for(let i=0;i<count;i++){const j=i+1<count?i+1:0;const pOff=i*3;const qOff=j*3;const px=src[pOff],py=src[pOff+1],pz=src[pOff+2];const qx=src[qOff],qy=src[qOff+1],qz=src[qOff+2];const pc=src[pOff+coordIdx];const qc=src[qOff+coordIdx];const pIn=isMax?pc<=limit:pc>=limit;const qIn=isMax?qc<=limit:qc>=limit;if(pIn!==qIn){const denom=qc-pc;const t=Math.abs(denom)>1e-15?clamp((limit-pc)/denom,0,1):0;dstBuf[out++]=axis===0?limit:px+(qx-px)*t;dstBuf[out++]=py+(qy-py)*t;dstBuf[out++]=axis===2?limit:pz+(qz-pz)*t;}
if(qIn){dstBuf[out++]=qx;dstBuf[out++]=qy;dstBuf[out++]=qz;}}
return out/3;};n=clipAxis(_POLY_CLIP_A,n,_POLY_CLIP_B,0,false,rect.minX);if(n<3)return 0;n=clipAxis(_POLY_CLIP_B,n,_POLY_CLIP_A,0,true,rect.maxX);if(n<3)return 0;n=clipAxis(_POLY_CLIP_A,n,_POLY_CLIP_B,2,false,rect.minZ);if(n<3)return 0;n=clipAxis(_POLY_CLIP_B,n,_POLY_CLIP_A,2,true,rect.maxZ);return n>=3?n:0;}
_uploadBatch(batch,neededFloats,isLine,activeMask,tiles){const gl=this.gl;if(neededFloats>batch.cpuScratch.length){batch.cpuScratch=new Float32Array(Math.ceil(neededFloats*1.5));}
let dst=batch.cpuScratch;let off=0;const ensureCap=(extra)=>{if(off+extra>dst.length){const next=new Float32Array(Math.ceil((off+extra)*1.5));next.set(dst.subarray(0,off));batch.cpuScratch=next;dst=next;}};if(isLine){const isUnder=batch===this.underBatch;const segField=isUnder?"underSegs":"overSegs";const maskField=isUnder?"underMask":"overMask";for(const item of tiles){const arr=item.tile[segField];if(!arr.length)continue;const tMask=item.tile[maskField]??0x3fff;const minorOnly=item.minorOnly;const clipRects=item.clipRects;if(minorOnly){if((tMask&(1<<3))===0||(activeMask&(1<<3))===0)continue;}else{if((tMask&activeMask)===0)continue;if(!clipRects&&(tMask&activeMask)===tMask){ensureCap(arr.length);dst.set(arr,off);off+=arr.length;continue;}}
for(let i=0;i<arr.length;i+=9){const sid=arr[i+8]|0;if(minorOnly&&sid!==3)continue;if((activeMask&(1<<sid))===0)continue;if(!clipRects||(item.emitAllMinor&&sid===3)){ensureCap(9);dst[off++]=arr[i];dst[off++]=arr[i+1];dst[off++]=arr[i+2];dst[off++]=arr[i+3];dst[off++]=arr[i+4];dst[off++]=arr[i+5];dst[off++]=arr[i+6];dst[off++]=arr[i+7];dst[off++]=arr[i+8];continue;}
const ax=arr[i],ay=arr[i+1],az=arr[i+2],ad=arr[i+3];const bx=arr[i+4],by=arr[i+5],bz=arr[i+6],bd=arr[i+7];for(let r=0;r<clipRects.length;r++){const c=this._clipSegToRect(ax,ay,az,ad,bx,by,bz,bd,clipRects[r]);if(c){ensureCap(9);dst[off++]=c[0];dst[off++]=c[1];dst[off++]=c[2];dst[off++]=c[3];dst[off++]=c[4];dst[off++]=c[5];dst[off++]=c[6];dst[off++]=c[7];dst[off++]=sid;}}}}}else{const field=batch===this.waterBatch?"waterTris":batch===this.iceBatch?"iceTris":"landTris";for(const item of tiles){if(item.minorOnly)continue;const arr=item.tile[field];if(!arr.length)continue;if(!item.clipRects){ensureCap(arr.length);dst.set(arr,off);off+=arr.length;}else{const rects=item.clipRects;for(let i=0;i<arr.length;i+=9){const ax=arr[i],ay=arr[i+1],az=arr[i+2];const bx=arr[i+3],by=arr[i+4],bz=arr[i+5];const cx=arr[i+6],cy=arr[i+7],cz=arr[i+8];for(let r=0;r<rects.length;r++){const nv=this._clipTriToRect(ax,ay,az,bx,by,bz,cx,cy,cz,rects[r]);if(nv<3)continue;const v0x=_POLY_CLIP_A[0],v0y=_POLY_CLIP_A[1],v0z=_POLY_CLIP_A[2];for(let k=1;k<nv-1;k++){const k1=k*3;const k2=k1+3;const x1=_POLY_CLIP_A[k1],y1=_POLY_CLIP_A[k1+1],z1=_POLY_CLIP_A[k1+2];const x2=_POLY_CLIP_A[k2],y2=_POLY_CLIP_A[k2+1],z2=_POLY_CLIP_A[k2+2];const twiceArea=(x1-v0x)*(z2-v0z)-(z1-v0z)*(x2-v0x);if(Math.abs(twiceArea)<=1e-13)continue;ensureCap(9);dst[off++]=v0x;dst[off++]=v0y;dst[off++]=v0z;dst[off++]=x1;dst[off++]=y1;dst[off++]=z1;dst[off++]=x2;dst[off++]=y2;dst[off++]=z2;}}}}}}
const byteLen=off*4;gl.bindBuffer(gl.ARRAY_BUFFER,batch.vbo);if(byteLen>batch.capBytes){batch.capBytes=Math.max(4096,Math.ceil(byteLen*1.5));gl.bufferData(gl.ARRAY_BUFFER,batch.capBytes,gl.DYNAMIC_DRAW);this.tracker.trackBuffer(batch.vbo,batch.capBytes);}
if(off>0){gl.bufferSubData(gl.ARRAY_BUFFER,0,dst.subarray(0,off));}
if(isLine)batch.count=off/9;else batch.verts=off/3;return byteLen;}
_repackVisible(specs,atlasZ,state){const t0=performance.now();const tiles=[];const fallbackRects=new Map();const minorOnlyKeys=new Set();let underMax=0,overMax=0,waterMax=0,iceMax=0,landMax=0;for(const s of specs){const tile=this.tileCache.get(s.key);if(tile){this.tileCache.delete(s.key);this.tileCache.set(s.key,tile);if(s.minorOnly){minorOnlyKeys.add(s.key);}else{tiles.push({tile,minorOnly:false,clipRects:null,emitAllMinor:false});underMax+=tile.underSegs.length;overMax+=tile.overSegs.length;waterMax+=tile.waterTris.length;iceMax+=tile.iceTris.length;landMax+=tile.landTris.length;}}else if(!s.minorOnly){const parts=s.key.split("/");const cz=Number(parts[0]);const cx=Number(parts[1]);const cy=Number(parts[2]);let pz=cz,px=cx,py=cy;let fbTile=null;let fbKey=null;while(pz>11){pz--;px>>=1;py>>=1;const k=`${pz}/${px}/${py}`;const candidate=this.tileCache.get(k);if(candidate){fbTile=candidate;fbKey=k;break;}}
if(!fbTile)continue;this.tileCache.delete(fbKey);this.tileCache.set(fbKey,fbTile);const cb=this._tileWorldBounds(cz,cx,cy);if(!cb)continue;let entry=fallbackRects.get(fbKey);if(!entry){entry={tile:fbTile,rects:[]};fallbackRects.set(fbKey,entry);}
entry.rects.push({minX:cb.rawMinX,maxX:cb.rawMaxX,minZ:cb.rawMinZ,maxZ:cb.rawMaxZ,hasRightSibling:false,hasBottomSibling:false,});}}
for(const[fbKey,entry]of fallbackRects.entries()){const rects=entry.rects;for(let i=0;i<rects.length;i++){for(let j=0;j<rects.length;j++){if(i===j)continue;if(Math.abs(rects[j].minX-rects[i].maxX)<1e-7&&Math.abs(rects[j].minZ-rects[i].minZ)<1e-7){rects[i].hasRightSibling=true;}
if(Math.abs(rects[j].minZ-rects[i].maxZ)<1e-7&&Math.abs(rects[j].minX-rects[i].minX)<1e-7){rects[i].hasBottomSibling=true;}}}
const alsoMinor=minorOnlyKeys.has(fbKey);if(alsoMinor)minorOnlyKeys.delete(fbKey);const t=entry.tile;tiles.push({tile:t,minorOnly:false,clipRects:rects,emitAllMinor:alsoMinor});underMax+=t.underSegs.length;overMax+=t.overSegs.length;waterMax+=t.waterTris.length;iceMax+=t.iceTris.length;landMax+=t.landTris.length;}
for(const mKey of minorOnlyKeys){const t=this.tileCache.get(mKey);if(!t)continue;tiles.push({tile:t,minorOnly:true,clipRects:null,emitAllMinor:false});underMax+=t.underSegs.length;}
const activeMask=this._computeLayerMask(atlasZ,state);const iceOn=this._groupEnabled("ice",state);const landOn=this._groupEnabled("landcover",state);const b0=this._uploadBatch(this.underBatch,underMax,true,activeMask,tiles);const b1=this._uploadBatch(this.overBatch,overMax,true,activeMask,tiles);const b2=this._uploadBatch(this.waterBatch,waterMax,false,activeMask,tiles);let b3=0;if(iceOn)b3=this._uploadBatch(this.iceBatch,iceMax,false,activeMask,tiles);else this.iceBatch.verts=0;let b4=0;if(landOn)b4=this._uploadBatch(this.landBatch,landMax,false,activeMask,tiles);else this.landBatch.verts=0;this.stats.underSegs=this.underBatch.count;this.stats.overSegs=this.overBatch.count;this.stats.polyTris=(this.waterBatch.verts+this.iceBatch.verts+this.landBatch.verts)/3;this.stats.vboBytes=b0+b1+b2+b3+b4;this.stats.repackCpuMs=performance.now()-t0;}
_groupEnabled(group,state){const ov=state?.vectorLayerMask;if(ov&&Object.prototype.hasOwnProperty.call(ov,group)){return Boolean(ov[group]);}
if(group==="ice"||group==="landcover"){const inRelief=!state||(state.surfaceMode==="relief"&&state.cameraProjection!=="2d");if(!inRelief)return true;}
return Boolean(this.layersEnabled[group]);}
_computeLayerMask(atlasZ=99,state=null){let mask=0;for(let i=0;i<CARTO_STYLES.length;i++){if(this._groupEnabled(CARTO_STYLES[i].group,state)&&atlasZ>=CARTO_STYLES[i].minZ){mask|=1<<i;}}
return mask;}
setMinorRoadMinZ(z){this._minorRoadMinZ=z;if(CARTO_STYLES[3].minZ===z)return;CARTO_STYLES[3].minZ=z;if(this.gl&&this.lineProg){const gl=this.gl;gl.useProgram(this.lineProg);const geom=new Float32Array(14*4);for(let i=0;i<14;i++){const s=CARTO_STYLES[i];geom.set([s.w,s.dOn,s.dOff,s.minZ],i*4);}
gl.uniform4fv(this.lineU.uStyleGeom,geom);this.dirtyRepack=true;}}
estimatedGpuBytes(){return(this.underBatch.capBytes+this.overBatch.capBytes+this.waterBatch.capBytes+this.iceBatch.capBytes+this.landBatch.capBytes+32);}
draw(camera,state={},_profile=null,onTileReady=null){const prep=this.prepare(camera,state,onTileReady);return prep?this.drawBatches(camera,state,prep):0;}
prepare(camera,state={},onTileReady=null){if(!this.worker||!this.ready)return null;const{atlasZ,specs}=this._desiredTiles(camera);this._fetchMissingTiles(specs,onTileReady);const layerMask=this._computeLayerMask(atlasZ,state);const iceOn=this._groupEnabled("ice",state);const landOn=this._groupEnabled("landcover",state);const waterOn=this._groupEnabled("water",state);const kKey=specs.map((s)=>(s.minorOnly?`${s.key}:m`:s.key)).join(",")+`|${layerMask}|${waterOn?1:0}${iceOn?1:0}${landOn?1:0}`;if(this.dirtyRepack||kKey!==this.activeKeysKey){this.activeKeysKey=kKey;this.dirtyRepack=false;this._repackVisible(specs,atlasZ,state);}
return{atlasZ,layerMask,iceOn,landOn,waterOn};}
drawBatches(camera,state={},prepared=null){const prep=prepared||this.prepare(camera,state,null);if(!prep)return 0;const{atlasZ,layerMask,iceOn,landOn,waterOn}=prep;const gl=this.gl;const isHorizon=camera.cameraProjection==="realistic"||camera.cameraMode==="horizon";const curvK=camera.earthCurvature&&isHorizon?EARTH_CURV_K:0.0;const orthoScale=!isHorizon?(camera.orthoScalePxPerKm||camera.scale||20):0.0;const exag=camera.effectiveExag??camera.exag??1.0;const dpr=gl.drawingBufferWidth/Math.max(1,camera.cssWidth||camera.w||gl.drawingBufferWidth);gl.enable(gl.BLEND);gl.blendFunc(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA);gl.enable(gl.DEPTH_TEST);gl.depthFunc(gl.LEQUAL);gl.depthMask(false);gl.disable(gl.CULL_FACE);let draws=0;const hasLand=landOn&&this.landBatch.verts>0;const hasIce=iceOn&&this.iceBatch.verts>0;const hasWater=waterOn&&this.waterBatch.verts>0;if(hasLand||hasIce||hasWater){gl.useProgram(this.polyProg);gl.uniformMatrix4fv(this.polyU.uViewProj,false,camera.viewProj);gl.uniform3fv(this.polyU.uEyePos,camera.eyePos);gl.uniform1f(this.polyU.uExag,exag);gl.uniform1f(this.polyU.uCurvK,curvK);const drawPoly=(batch,r,g,b,a,biasKm)=>{gl.bindVertexArray(batch.vao);gl.uniform1f(this.polyU.uBiasKm,biasKm);gl.uniform4f(this.polyU.uColor,r,g,b,a);gl.drawArrays(gl.TRIANGLES,0,batch.verts);draws++;};if(hasLand)drawPoly(this.landBatch,0.18,0.36,0.22,0.16,0.015);if(hasIce)drawPoly(this.iceBatch,0.85,0.94,1.0,0.30,0.018);if(hasWater)drawPoly(this.waterBatch,0.14,0.47,0.71,0.84,0.024);}
if(this.underBatch.count>0||this.overBatch.count>0){gl.useProgram(this.lineProg);gl.uniformMatrix4fv(this.lineU.uViewProj,false,camera.viewProj);gl.uniform2f(this.lineU.uViewport,gl.drawingBufferWidth,gl.drawingBufferHeight);gl.uniform3fv(this.lineU.uEyePos,camera.eyePos);gl.uniform1f(this.lineU.uExag,exag);gl.uniform1f(this.lineU.uCurvK,curvK);gl.uniform1f(this.lineU.uFocalPx,camera.focalPx||1200);gl.uniform1f(this.lineU.uOrthoScale,orthoScale);gl.uniform1f(this.lineU.uDpr,dpr);gl.uniform1i(this.lineU.uIsHorizon,isHorizon?1:0);gl.uniform1f(this.lineU.uZoom,atlasZ);gl.uniform1i(this.lineU.uLayerMask,layerMask);if(this.underBatch.count>0){gl.bindVertexArray(this.underBatch.vao);gl.drawArraysInstanced(gl.TRIANGLE_STRIP,0,4,this.underBatch.count);draws++;}
if(this.overBatch.count>0){gl.bindVertexArray(this.overBatch.vao);gl.drawArraysInstanced(gl.TRIANGLE_STRIP,0,4,this.overBatch.count);draws++;}}
gl.bindVertexArray(null);gl.enable(gl.CULL_FACE);gl.depthMask(true);gl.disable(gl.BLEND);this.stats.drawCalls=draws;return draws;}
reset(){if(this.worker){try{this.worker.terminate();}catch{}this.worker=null;}for(const[,p]of this.pending){p.rej(new Error("CartoGPURenderer reset"));}this.pending.clear();this.inFlight.clear();this.tileCache.clear();this.tileCacheBytes=0;this.settlementMap.clear();this._settlementListCache=null;this.riverMap.clear();this._riverListCache=null;this._tileBoundsCache.clear();this._prevLeafKeys.clear();this.activeKeysKey="";this.dirtyRepack=false;this.elevationService=null;this.initPromise=null;this.ready=false;for(const b of[this.underBatch,this.overBatch]){if(b)b.count=0;}for(const b of[this.waterBatch,this.iceBatch,this.landBatch]){if(b)b.verts=0;}this.stats.underSegs=0;this.stats.overSegs=0;this.stats.polyTris=0;this.stats.cachedTiles=0;this.stats.cacheMB=0;this.stats.settlementsCount=0;this.stats.riversCount=0;}
dispose(){this._disposed=true;this.reset();for(const b of[this.underBatch,this.overBatch,this.waterBatch,this.iceBatch,this.landBatch]){if(b){this.tracker.deleteVertexArray(b.vao);this.tracker.deleteBuffer(b.vbo);b.cpuScratch=null;}}
this.tracker.deleteBuffer(this.quadVbo);this.tracker.deleteProgram(this.lineProg);this.tracker.deleteProgram(this.polyProg);this.ready=false;}}
export const CartographiaGPURenderer=CartoGPURenderer;
