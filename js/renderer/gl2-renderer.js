import{REGION,WIDTH,DEPTH,EARTH_CURV_K}from"./elevation-service.js?v=109";import{GpuResourceTracker}from"./gpu-resources.js?v=109";import{detectGraphicsCapabilities,normalizeRenderState}from"./renderer-interface.js?v=109";import{TerrainCore,PATCH_N,TERRAIN_COMMON_VS,createProgram}from"./terrain-core.js?v=109";import{computeAtmosphereParams}from"./sky-atmosphere.js?v=109";const PREVIEW_FS=`#version 300 es
precision highp float;
precision highp int;
in vec2 vUV;
in float vElevM;
in float vSkirt;
in float vDepth;
in vec3 vWorldPos;
in float vOptDistKm;

uniform sampler2D uHeightMap;
uniform vec2 uHeightTexSize;
uniform vec2 uWorldSize;
uniform float uExag;
uniform int uUseRG8;
uniform int uLodDebug;

out vec4 outColor;

float readH(vec2 uv) {
  vec2 cuv = clamp(uv, 0.0, 1.0);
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

vec3 lodColor(float depth) {
  int d = int(depth + 0.5);
  if (d <= 2) return vec3(0.20, 0.45, 0.85);
  if (d == 3) return vec3(0.18, 0.72, 0.78);
  if (d == 4) return vec3(0.28, 0.78, 0.42);
  if (d == 5) return vec3(0.85, 0.78, 0.25);
  if (d == 6) return vec3(0.95, 0.50, 0.20);
  return vec3(0.92, 0.24, 0.30);
}

void main() {
  vec2 duv = 1.0 / (uHeightTexSize - 1.0);
  float hL = readH(vUV - vec2(duv.x, 0.0));
  float hR = readH(vUV + vec2(duv.x, 0.0));
  float hD = readH(vUV - vec2(0.0, duv.y));
  float hU = readH(vUV + vec2(0.0, duv.y));
  vec3 n = normalize(vec3((hL - hR) / (2.0 * duv.x * uWorldSize.x), 1.0, (hU - hD) / (2.0 * duv.y * uWorldSize.y)));
  float ndl = clamp(dot(n, normalize(vec3(-0.48, 0.78, -0.40))) * 0.5 + 0.5, 0.0, 1.0);
  vec3 col = mix(vec3(0.22, 0.25, 0.23), vec3(0.76, 0.75, 0.72), smoothstep(1400.0, 4200.0, vElevM));
  col *= mix(0.62, 1.12, ndl);
  if (uLodDebug == 1) col = mix(col, lodColor(vDepth), 0.45);
  outColor = vec4(col, 1.0);
}
`;export class GL2TerrainRenderer{constructor(canvas,options={}){this.kind="webgl2-terraform";this.canvas=canvas;this.options=options;this.caps=detectGraphicsCapabilities(canvas);this.gl=canvas.getContext("webgl2",{alpha:true,antialias:Boolean(options.antialias),depth:true,premultipliedAlpha:true,preserveDrawingBuffer:Boolean(options.preserveDrawingBuffer),powerPreference:"high-performance",});if(!this.gl)throw new Error("WebGL2 context unavailable");this.tracker=new GpuResourceTracker(this.gl);this.terrainCore=new TerrainCore(this.gl,this.tracker,this.caps);this.materials=null;this.satTiles=null;this.sky=null;this.routeGpu=null;this.cartoGpu=null;this.qualityMgr=null;this.previewProg=createProgram(this.gl,this.tracker,TERRAIN_COMMON_VS,PREVIEW_FS);this.previewU={uViewProj:this.gl.getUniformLocation(this.previewProg,"uViewProj"),uHeightMap:this.gl.getUniformLocation(this.previewProg,"uHeightMap"),uWorldSize:this.gl.getUniformLocation(this.previewProg,"uWorldSize"),uHeightTexSize:this.gl.getUniformLocation(this.previewProg,"uHeightTexSize"),uEyePos:this.gl.getUniformLocation(this.previewProg,"uEyePos"),uExag:this.gl.getUniformLocation(this.previewProg,"uExag"),uPatchN:this.gl.getUniformLocation(this.previewProg,"uPatchN"),uCurvK:this.gl.getUniformLocation(this.previewProg,"uCurvK"),uBaseM:this.gl.getUniformLocation(this.previewProg,"uBaseM"),uUseRG8:this.gl.getUniformLocation(this.previewProg,"uUseRG8"),uPatchHeightMap:this.gl.getUniformLocation(this.previewProg,"uPatchHeightMap"),uPatchTexSize:this.gl.getUniformLocation(this.previewProg,"uPatchTexSize"),uPatchUV:this.gl.getUniformLocation(this.previewProg,"uPatchUV"),uPatchEnabled:this.gl.getUniformLocation(this.previewProg,"uPatchEnabled"),uLodDebug:this.gl.getUniformLocation(this.previewProg,"uLodDebug"),};this.cssWidth=1;this.cssHeight=1;this.dpr=1;this.profile={id:"high",ssePx:1.50,dprMotion:1.35,dprSettle:1.50,detailTier:2,atmosTier:2,aniso:8,minorRoadMinZ:6.5,};const gpuTimerDebug=Boolean(options.enableGpuTimer||(typeof location!=="undefined"&&/[?&](?:profile=gpu|gpuTimer=1)\b/.test(location.search))||(typeof window!=="undefined"&&window.__atlasDebugGpuTimer));this.gpuTimerEnabled=gpuTimerDebug;this.timerExt=gpuTimerDebug?this.gl.getExtension("EXT_disjoint_timer_query_webgl2"):null;this.pendingQueries=[];this._querySeq=0;this._frameSeq=0;this.lastGpuMs=null;this.lastGpuQueryId=0;this.disjointCount=0;this.passProfileMode=null;this.disposed=false;this.suspended=false;this.contextLost=false;this._explicitlyLost=false;this._loseExt=null;this._onLostCb=null;this._onRestoredCb=null;this._handleContextLost=(e)=>{if(e&&typeof e.preventDefault==="function")e.preventDefault();this.contextLost=true;if(typeof this._onLostCb==="function")this._onLostCb(e);};this._handleContextRestored=(e)=>{this.contextLost=false;this._explicitlyLost=false;if(typeof this._onRestoredCb==="function")this._onRestoredCb(e);};if(this.canvas&&typeof this.canvas.addEventListener==="function"){this.canvas.addEventListener("webglcontextlost",this._handleContextLost);this.canvas.addEventListener("webglcontextrestored",this._handleContextRestored);}}
isWebGL2(){return true;}
isSuspended(){return Boolean(this.suspended);}
isContextLost(){return Boolean(this.contextLost||this.gl?.isContextLost?.());}
async init(assets){if(this.disposed||this.isContextLost()){this.contextLost=true;this.assets=null;throw new Error("WebGL2 context lost before init");}this.assets=assets;this.terrainCore.setElevation(assets.elevationService,Boolean(this.options.forceRG8));if(this.materials)this.materials.init(assets);if(this.isContextLost()){this.contextLost=true;this.clearRegionResources();throw new Error("WebGL2 context lost during init");}this.suspended=false;}
attachSubsystems({materials=null,satTiles=null,sky=null,routeGpu=null,cartoGpu=null,qualityMgr=null}={}){this.materials=materials;this.satTiles=satTiles;this.sky=sky;this.routeGpu=routeGpu;this.cartoGpu=cartoGpu;this.qualityMgr=qualityMgr;}
resize(cssWidth,cssHeight,dprCap=1.5){const w=Math.max(1,Math.round(cssWidth));const h=Math.max(1,Math.round(cssHeight));const deviceDpr=typeof window!=="undefined"?(window.devicePixelRatio||1):1;const effDpr=Math.min(deviceDpr,dprCap);const pw=Math.max(1,Math.round(w*effDpr));const ph=Math.max(1,Math.round(h*effDpr));this.cssWidth=w;this.cssHeight=h;this.dpr=effDpr;if(this.disposed||this.suspended||this.contextLost||this.gl.isContextLost())return;if(this.canvas.width!==pw||this.canvas.height!==ph){this.canvas.width=pw;this.canvas.height=ph;}
this.gl.viewport(0,0,pw,ph);}
applyQualityProfile(profile){if(profile)this.profile={...this.profile,...profile};}
setActiveRoute(coords,styleOpts={}){if(!this.routeGpu)return;if(!coords||coords.length<2){this.routeGpu.clearRoute();return;}if(!this.assets||!this.assets.elevationService)return;this.routeGpu.setRoute(coords,this.assets.elevationService,styleOpts);}
setLazySatellite(imageBitmap){if(this.materials)this.materials.setLazySatellite(imageBitmap);}
setDetailTextures(details){if(this.materials)this.materials.setDetailTextures(details);}
getSettlementPoints(){return this.cartoGpu?this.cartoGpu.getSettlementPoints():[];}
getRiverLabels(){return this.cartoGpu?this.cartoGpu.getRiverLabels():[];}
estimatedVramMB(){const msaa=this.options.antialias?(this.caps.maxSamples?Math.min(4,this.caps.maxSamples):4):0;return this.tracker.estimatedVramMB({widthPx:this.canvas.width,heightPx:this.canvas.height,cssW:this.cssWidth||1120,cssH:this.cssHeight||800,msaaSamples:msaa,cartoGpuBytes:this.cartoGpu?this.cartoGpu.estimatedGpuBytes():0,});}
_pollGpuTimers(){if(!this.gpuTimerEnabled||!this.timerExt){this.lastGpuMs=null;this.lastGpuQueryId=0;return{disjoint:false,completed:[]};}
const gl=this.gl;const disjoint=Boolean(gl.getParameter(this.timerExt.GPU_DISJOINT_EXT));if(disjoint){for(const entry of this.pendingQueries)this.tracker.deleteQuery(entry.query);this.pendingQueries.length=0;this.disjointCount++;return{disjoint:true,completed:[]};}
const completed=[];while(this.pendingQueries.length>0){const entry=this.pendingQueries[0];const avail=gl.getQueryParameter(entry.query,gl.QUERY_RESULT_AVAILABLE);if(!avail)break;const ns=gl.getQueryParameter(entry.query,gl.QUERY_RESULT);const gpuMs=ns/1e6;this.lastGpuMs=gpuMs;this.lastGpuQueryId=entry.id;completed.push({id:entry.id,frameId:entry.frameId,gpuMs});this.pendingQueries.shift();this.tracker.deleteQuery(entry.query);}
return{disjoint:false,completed};}
draw(camera,rawState={}){if(this.disposed||this.suspended||this.contextLost||!this.terrainCore.quadtree)return null;if(this.gl.isContextLost()){this.contextLost=true;return null;}const gl=this.gl;const state=normalizeRenderState(rawState);const tCpu0=performance.now();const frameId=++this._frameSeq;const timerPoll=this._pollGpuTimers();const profMode=this.passProfileMode;const routeBounds=this.routeGpu&&this.routeGpu.hasRoute?this.routeGpu.bounds:null;const allowPatch=Boolean(this.terrainCore.patchHeightTex&&this.profile.id!=="eco");if(this.assets?.elevationService)this.assets.elevationService.usePatch=allowPatch;const nInst=this.terrainCore.selectAndUpload(camera,this.profile.ssePx,routeBounds,allowPatch);let cartoPrep=null;if(this.cartoGpu&&state.showVectors&&profMode!=="terrain_only"&&profMode!=="no_carto"){const notifyReady=()=>{if(typeof window!=="undefined")window.__alatauAtlasBridge?.requestDraw?.();};cartoPrep=typeof this.cartoGpu.prepare==="function"?this.cartoGpu.prepare(camera,state,notifyReady):null;}
let activeQuery=null;let activeQueryId=0;if(this.gpuTimerEnabled&&this.timerExt){activeQuery=this.tracker.createQuery();if(activeQuery){activeQueryId=++this._querySeq;gl.beginQuery(this.timerExt.TIME_ELAPSED_EXT,activeQuery);}}
gl.enable(gl.DEPTH_TEST);gl.depthFunc(gl.LEQUAL);gl.depthMask(true);gl.enable(gl.CULL_FACE);gl.cullFace(gl.BACK);gl.clearColor(0.0,0.0,0.0,0.0);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);let drawCalls=0;let triangles=this.terrainCore.stats.triangles;const atmos=computeAtmosphereParams(camera,state);if(this.materials){const res=this.materials.drawTerrain(this.terrainCore,camera,state,this.profile,nInst,atmos);drawCalls+=res.drawCalls;triangles+=res.extraTris||0;}else{gl.useProgram(this.previewProg);gl.bindVertexArray(this.terrainCore.vao);gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,this.terrainCore.heightTex);gl.uniform1i(this.previewU.uHeightMap,0);gl.uniformMatrix4fv(this.previewU.uViewProj,false,camera.viewProj);gl.uniform2f(this.previewU.uWorldSize,WIDTH,DEPTH);gl.uniform2f(this.previewU.uHeightTexSize,this.terrainCore.dem.nx,this.terrainCore.dem.ny);gl.uniform3fv(this.previewU.uEyePos,camera.eyePos);gl.uniform1f(this.previewU.uExag,camera.effectiveExag??camera.exag??1.0);gl.uniform1f(this.previewU.uPatchN,PATCH_N);gl.uniform1f(this.previewU.uCurvK,camera.earthCurvature&&camera.cameraProjection==="realistic"?EARTH_CURV_K:0.0);gl.uniform1f(this.previewU.uBaseM,REGION.base);gl.uniform1i(this.previewU.uUseRG8,this.terrainCore.useRG8?1:0);gl.activeTexture(gl.TEXTURE6);gl.bindTexture(gl.TEXTURE_2D,this.terrainCore.heightTex);gl.uniform1i(this.previewU.uPatchHeightMap,6);gl.uniform1i(this.previewU.uPatchEnabled,0);gl.uniform2f(this.previewU.uPatchTexSize,1,1);gl.uniform4f(this.previewU.uPatchUV,0,0,0,0);gl.uniform1i(this.previewU.uLodDebug,state.lodDebug?1:0);gl.drawElementsInstanced(gl.TRIANGLES,this.terrainCore.patch.indices.length,gl.UNSIGNED_SHORT,0,nInst);drawCalls+=1;}
let satTileDrawCalls=0;if(this.satTiles&&this.materials){if(state.surfaceMode==="satellite"&&state.hdSatellite!==false&&profMode!=="terrain_only"){satTileDrawCalls=this.satTiles.draw(this.terrainCore,this.materials,camera,state,this.profile,nInst,atmos,()=>{if(typeof window!=="undefined")window.__alatauAtlasBridge?.requestDraw?.();});drawCalls+=satTileDrawCalls;}else if(typeof this.satTiles.abortStale==="function"){this.satTiles.abortStale(null);}}
if(this.sky&&profMode!=="terrain_only"){this.sky.drawBackground(camera,state,false,atmos);}
if(this.materials&&typeof this.materials.drawHorizonOverlay==="function"&&profMode!=="terrain_only"){const ov=this.materials.drawHorizonOverlay(this.terrainCore,camera,state,atmos);drawCalls+=ov.drawCalls;triangles+=ov.extraTris;}
if(this.cartoGpu&&state.showVectors&&profMode!=="terrain_only"&&profMode!=="no_carto"){if(cartoPrep&&typeof this.cartoGpu.drawBatches==="function"){drawCalls+=this.cartoGpu.drawBatches(camera,state,cartoPrep);}else{drawCalls+=this.cartoGpu.draw(camera,state,this.profile,()=>{if(typeof window!=="undefined")window.__alatauAtlasBridge?.requestDraw?.();});}}
if(this.routeGpu&&state.showRoute&&this.routeGpu.hasRoute&&profMode!=="terrain_only"&&profMode!=="no_route"){drawCalls+=this.routeGpu.draw(camera,state);}
gl.bindVertexArray(null);if(activeQuery){gl.endQuery(this.timerExt.TIME_ELAPSED_EXT);this.pendingQueries.push({query:activeQuery,id:activeQueryId,frameId});}
return{cpuMs:performance.now()-tCpu0,cpuSelectMs:this.terrainCore.stats.cpuSelectMs,gpuMs:this.lastGpuMs,gpuQueryId:this.lastGpuQueryId,gpuDisjoint:timerPoll.disjoint,gpuCompleted:timerPoll.completed,drawCalls,satTileDrawCalls,instances:nInst,triangles,vramMB:this.estimatedVramMB(),useRG8:this.terrainCore.useRG8,heightFormat:this.terrainCore.heightFormat,profileId:this.profile.id,groundAlpha:atmos.groundAlpha,};}
onContextLost(cb){this._onLostCb=cb;}
onContextRestored(cb){this._onRestoredCb=cb;}
suspendContext({loseContext=false}={}){if(this.disposed)return;this.suspended=true;this.clearRegionResources();if(this.canvas){this.canvas.width=1;this.canvas.height=1;}if(loseContext&&this.gl&&!this.gl.isContextLost()){try{this._loseExt=this._loseExt||this.gl.getExtension("WEBGL_lose_context");if(this._loseExt){this._explicitlyLost=true;this._loseExt.loseContext();}}catch{}}}
resumeContext(){if(this.disposed)return{ok:false,needsReinit:false,contextLost:true,restoring:false};let restoring=false;if(this._explicitlyLost&&this._loseExt){try{this._loseExt.restoreContext();restoring=true;}catch{}}const lost=this.isContextLost();if(lost){return{ok:false,needsReinit:true,contextLost:true,restoring:Boolean(restoring)};}this.suspended=false;if(this.cssWidth>0&&this.cssHeight>0){this.resize(this.cssWidth,this.cssHeight,this.dpr||1.5);}return{ok:true,needsReinit:!this.assets||!this.terrainCore.quadtree,contextLost:false,restoring:false};}
clearRegionResources(){for(const entry of this.pendingQueries)this.tracker.deleteQuery(entry.query);this.pendingQueries.length=0;if(this.satTiles&&typeof this.satTiles.clearCache==="function")this.satTiles.clearCache();if(this.routeGpu&&typeof this.routeGpu.clearRoute==="function")this.routeGpu.clearRoute();if(this.cartoGpu&&typeof this.cartoGpu.reset==="function")this.cartoGpu.reset();if(this.materials&&typeof this.materials.clearRegionTextures==="function")this.materials.clearRegionTextures();if(this.terrainCore&&typeof this.terrainCore.clearElevation==="function")this.terrainCore.clearElevation();this.assets=null;}
dispose(){if(this.disposed)return;this.disposed=true;this.suspended=true;if(this.canvas&&typeof this.canvas.removeEventListener==="function"){this.canvas.removeEventListener("webglcontextlost",this._handleContextLost);this.canvas.removeEventListener("webglcontextrestored",this._handleContextRestored);}for(const entry of this.pendingQueries)this.tracker.deleteQuery(entry.query);this.pendingQueries.length=0;if(this.cartoGpu&&typeof this.cartoGpu.dispose==="function")this.cartoGpu.dispose();if(this.routeGpu&&typeof this.routeGpu.dispose==="function")this.routeGpu.dispose();if(this.sky&&typeof this.sky.dispose==="function")this.sky.dispose();if(this.satTiles&&typeof this.satTiles.dispose==="function")this.satTiles.dispose();if(this.materials&&typeof this.materials.dispose==="function")this.materials.dispose();if(this.terrainCore&&typeof this.terrainCore.dispose==="function")this.terrainCore.dispose();this.tracker.disposeAll();}}
