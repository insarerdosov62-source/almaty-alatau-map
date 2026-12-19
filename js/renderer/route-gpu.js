import{REGION,WIDTH,DEPTH,EARTH_CURV_K,arcMetres,toWorld}from"./elevation-service.js?v=23";import{createProgram}from"./terrain-core.js?v=23";const TEX_ROW_W=2048;const STRIP_VS=`#version 300 es
precision highp float;
precision highp int;
uniform sampler2D uPtsTex;
uniform int uNumVerts;
uniform mat4 uViewProj;
uniform vec2 uViewport;
uniform vec3 uEyePos;
uniform float uExag;
uniform float uCurvK;
uniform float uCorePx;
uniform float uCasingPx;
uniform float uOrthoScale;
uniform int uIsHorizon;
out float vAcrossPx;
out float vDistKm;
out float vEdgeCapPx;
vec4 fetchPt(int idx) {
return texelFetch(uPtsTex, ivec2(idx & 2047, idx >> 11), 0);
}
vec3 toWorldPos(vec4 pt) {
float y = pt.y * uExag;
if (uExag > 0.01) {
y += clamp(0.008 * uExag, 0.005, 0.020);
}
if (uCurvK > 0.0) {
vec2 d = pt.xz - uEyePos.xz;
y -= uCurvK * dot(d, d);
}
return vec3(pt.x, y, pt.z);
}
vec4 projectPt(vec4 pt) {
vec3 w = toWorldPos(pt);
vec3 toEye = uEyePos - w;
float dist = length(toEye);
float bias = clamp(dist * 0.0032, 0.008, 0.048);
if (uIsHorizon == 0 && uOrthoScale > 0.0) {
bias = clamp(0.20 / max(uOrthoScale * 0.04, 1.0), 0.007, 0.048);
}
w += (toEye / max(dist, 1e-4)) * bias;
return uViewProj * vec4(w, 1.0);
}
vec2 clipToPx(vec4 c) {
float w = max(c.w, 0.035);
return (c.xy / w) * (uViewport * 0.5);
}
void main() {
int idx = gl_VertexID / 2;
float side = (gl_VertexID & 1) == 0 ? -1.0 : 1.0;
vec4 pCur = fetchPt(idx);
vec4 pPrev = fetchPt(max(0, idx - 1));
vec4 pNext = fetchPt(min(uNumVerts - 1, idx + 1));
vec4 cCur = projectPt(pCur);
vec4 cPrev = projectPt(pPrev);
vec4 cNext = projectPt(pNext);
if (cCur.w < 0.035) {
if (cNext.w >= 0.035) {
float t = (0.035 - cCur.w) / (cNext.w - cCur.w);
cCur = mix(cCur, cNext, t);
} else if (cPrev.w >= 0.035) {
float t = (0.035 - cCur.w) / (cPrev.w - cCur.w);
cCur = mix(cCur, cPrev, t);
} else {
gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
vAcrossPx = 0.0; vDistKm = 0.0; vEdgeCapPx = 0.0;
return;
}
}
if (cPrev.w < 0.035 && cCur.w >= 0.035) {
float t = (0.035 - cPrev.w) / (cCur.w - cPrev.w);
cPrev = mix(cPrev, cCur, t);
}
if (cNext.w < 0.035 && cCur.w >= 0.035) {
float t = (0.035 - cNext.w) / (cCur.w - cNext.w);
cNext = mix(cNext, cCur, t);
}
vec2 pxCur = clipToPx(cCur);
vec2 pxPrev = clipToPx(cPrev);
vec2 pxNext = clipToPx(cNext);
vec2 d0 = idx > 0 ? pxCur - pxPrev : pxNext - pxCur;
vec2 d1 = idx < uNumVerts - 1 ? pxNext - pxCur : pxCur - pxPrev;
float l0 = length(d0);
float l1 = length(d1);
vec2 t0 = l0 > 1e-4 ? d0 / l0 : (l1 > 1e-4 ? d1 / l1 : vec2(1.0, 0.0));
vec2 t1 = l1 > 1e-4 ? d1 / l1 : t0;
vec2 n0 = vec2(-t0.y, t0.x);
vec2 n1 = vec2(-t1.y, t1.x);
vec2 miter = n0 + n1;
float mLen = length(miter);
vec2 extrudeDir = mLen > 1e-3 ? miter / mLen : n0;
float dotM = dot(extrudeDir, n0);
float miterScale = dotM > 0.45 ? min(1.0 / dotM, 2.0) : 1.0;
float halfTotal = uCorePx * 0.5 + uCasingPx + 1.0;
vec2 offsetPx = extrudeDir * (side * halfTotal * miterScale);
cCur.xy += (offsetPx / (uViewport * 0.5)) * cCur.w;
gl_Position = cCur;
vAcrossPx = side * halfTotal;
vDistKm = pCur.w;
vEdgeCapPx = halfTotal;
}
`;const STRIP_FS=`#version 300 es
precision highp float;
precision highp int;
in float vAcrossPx;
in float vDistKm;
in float vEdgeCapPx;
uniform float uCorePx;
uniform float uCasingPx;
uniform vec3 uCoreColor;
uniform vec3 uCasingColor;
uniform float uAlpha;
uniform int uOccludedHint;
out vec4 outColor;
void main() {
float d = abs(vAcrossPx);
float rCore = uCorePx * 0.5;
float rOuter = rCore + uCasingPx;
float aa = 0.9;
float outerMask = 1.0 - smoothstep(rOuter - aa * 0.5, rOuter + aa * 0.5, d);
float coreMask = 1.0 - smoothstep(rCore - aa * 0.5, rCore + aa * 0.5, d);
vec3 col = mix(uCasingColor, uCoreColor, coreMask);
float dashMask = 1.0;
if (uOccludedHint == 1) {
dashMask = step(0.45, fract(vDistKm * 12.0));
}
outColor = vec4(col, outerMask * uAlpha * dashMask);
}
`;const ENDPOINT_VS=`#version 300 es
precision highp float;
precision highp int;
layout(location = 0) in vec2 aCorner;
layout(location = 1) in vec4 aPoint;
uniform mat4 uViewProj;
uniform vec2 uViewport;
uniform vec3 uEyePos;
uniform float uExag;
uniform float uCurvK;
uniform float uRadiusPx;
out vec2 vLocalPx;
out float vIsEnd;
void main() {
float y = aPoint.y * uExag;
if (uCurvK > 0.0) {
vec2 d = aPoint.xz - uEyePos.xz;
y -= uCurvK * dot(d, d);
}
vec3 w = vec3(aPoint.x, y, aPoint.z);
vec3 toEye = uEyePos - w;
float dist = length(toEye);
w += (toEye / max(dist, 1e-4)) * clamp(dist * 0.004, 0.008, 0.05);
vec4 c = uViewProj * vec4(w, 1.0);
if (c.w < 0.04) {
gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
vLocalPx = vec2(0.0);
vIsEnd = aPoint.w;
return;
}
float r = uRadiusPx + 2.5;
c.xy += (aCorner * r / (uViewport * 0.5)) * c.w;
gl_Position = c;
vLocalPx = aCorner * r;
vIsEnd = aPoint.w;
}
`;const ENDPOINT_FS=`#version 300 es
precision highp float;
precision highp int;
in vec2 vLocalPx;
in float vIsEnd;
uniform float uRadiusPx;
out vec4 outColor;
void main() {
float d = length(vLocalPx);
float outerR = uRadiusPx + 1.5;
float alpha = 1.0 - smoothstep(outerR - 0.8, outerR + 0.8, d);
if (alpha < 0.01) discard;
float innerMask = 1.0 - smoothstep(uRadiusPx - 0.6, uRadiusPx + 0.6, d);
vec3 fill = vIsEnd > 0.5 ? vec3(1.0, 0.55, 0.26) : vec3(0.18, 0.80, 0.55);
vec3 ring = vec3(0.08, 0.10, 0.09);
outColor = vec4(mix(ring, fill, innerMask), alpha);
}
`;export function subdivideRouteToTerrain(coords,elevationService,maxStepM=20){if(!coords||coords.length<2)return null;const pts=[];let cumKm=0;let minX=Infinity,maxX=-Infinity,minZ=Infinity,maxZ=-Infinity;const halfW=WIDTH*0.5;const halfD=DEPTH*0.5;const pushGeo=(lon,lat,distKm)=>{const raw=toWorld(lon,lat);const x=Math.max(-halfW,Math.min(halfW,raw.x));const z=Math.max(-halfD,Math.min(halfD,raw.z));if(pts.length>=4&&Math.hypot(x-pts[pts.length-4],z-pts[pts.length-2])<1e-5){return;}
if(x<minX)minX=x;if(x>maxX)maxX=x;if(z<minZ)minZ=z;if(z>maxZ)maxZ=z;const elevM=elevationService.sampleWorld(x,z);pts.push(x,(elevM-REGION.base)*0.001,z,distKm);};pushGeo(coords[0][0],coords[0][1],0);for(let i=1;i<coords.length;i++){const a=coords[i-1];const b=coords[i];const segM=arcMetres(a,b);const steps=Math.max(1,Math.ceil(segM/maxStepM));for(let s=1;s<=steps;s++){const t=s/steps;const lon=a[0]+(b[0]-a[0])*t;const lat=a[1]+(b[1]-a[1])*t;pushGeo(lon,lat,cumKm+(segM*t)*0.001);}
cumKm+=segM*0.001;}
return{vertices:new Float32Array(pts),numVerts:pts.length/4,totalKm:cumKm,originalVerts:coords.length,maxVertexDeviationM:0.0,bounds:{minX:minX-0.5,maxX:maxX+0.5,minZ:minZ-0.5,maxZ:maxZ+0.5},};}
export class ActiveRouteGPURenderer{constructor(gl,tracker){this.gl=gl;this.tracker=tracker;this.prog=createProgram(gl,tracker,STRIP_VS,STRIP_FS);this.u={};for(const k of["uPtsTex","uNumVerts","uViewProj","uViewport","uEyePos","uExag","uCurvK","uCorePx","uCasingPx","uOrthoScale","uIsHorizon","uCoreColor","uCasingColor","uAlpha","uOccludedHint",]){this.u[k]=gl.getUniformLocation(this.prog,k);}
this.epProg=createProgram(gl,tracker,ENDPOINT_VS,ENDPOINT_FS);this.epU={};for(const k of["uViewProj","uViewport","uEyePos","uExag","uCurvK","uRadiusPx"]){this.epU[k]=gl.getUniformLocation(this.epProg,k);}
this.vao=tracker.createVertexArray();this.ptsTex=tracker.createTexture(0);const quad=new Float32Array([-1,-1,1,-1,-1,1,1,1]);this.epQuadVbo=tracker.createBuffer(quad.byteLength);gl.bindBuffer(gl.ARRAY_BUFFER,this.epQuadVbo);gl.bufferData(gl.ARRAY_BUFFER,quad,gl.STATIC_DRAW);this.epVbo=tracker.createBuffer(32);this.epVao=tracker.createVertexArray();gl.bindVertexArray(this.epVao);gl.bindBuffer(gl.ARRAY_BUFFER,this.epQuadVbo);gl.enableVertexAttribArray(0);gl.vertexAttribPointer(0,2,gl.FLOAT,false,8,0);gl.bindBuffer(gl.ARRAY_BUFFER,this.epVbo);gl.bufferData(gl.ARRAY_BUFFER,32,gl.DYNAMIC_DRAW);gl.enableVertexAttribArray(1);gl.vertexAttribPointer(1,4,gl.FLOAT,false,16,0);gl.vertexAttribDivisor(1,1);gl.bindVertexArray(null);this.numVerts=0;this.hasRoute=false;this.bounds=null;this.styleOpts={};}
setRoute(coords,elevationService,styleOpts={}){this.styleOpts=styleOpts||{};if(!coords||coords.length<2){this.hasRoute=false;this.numVerts=0;this.bounds=null;return;}
const sub=subdivideRouteToTerrain(coords,elevationService,styleOpts.maxStepM??20);const gl=this.gl;const rows=Math.max(1,Math.ceil(sub.numVerts/TEX_ROW_W));const padded=new Float32Array(TEX_ROW_W*rows*4);padded.set(sub.vertices);gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,this.ptsTex);gl.pixelStorei(gl.UNPACK_ALIGNMENT,4);gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA32F,TEX_ROW_W,rows,0,gl.RGBA,gl.FLOAT,padded);this.tracker.trackTexture(this.ptsTex,padded.byteLength);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.NEAREST);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.NEAREST);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);const v=sub.vertices;const lastOff=(sub.numVerts-1)*4;const epData=new Float32Array([v[0],v[1],v[2],0.0,v[lastOff],v[lastOff+1],v[lastOff+2],1.0,]);gl.bindBuffer(gl.ARRAY_BUFFER,this.epVbo);gl.bufferSubData(gl.ARRAY_BUFFER,0,epData);this.numVerts=sub.numVerts;this.hasRoute=this.numVerts>=2;this.bounds=sub.bounds;}
draw(camera,state={}){if(!this.hasRoute)return 0;const gl=this.gl;const dpr=Math.max(1,gl.drawingBufferWidth/Math.max(1,camera.w));const corePx=(this.styleOpts.corePx??4.2)*dpr;const casingPx=(this.styleOpts.casingPx??1.6)*dpr;const occludedHint=Boolean(state.routeOccludedHint);const isHorizon=camera.cameraProjection==="realistic"?1:0;const curvK=camera.earthCurvature&&isHorizon?EARTH_CURV_K:0.0;const orthoScale=!isHorizon?(camera.orthoScalePxPerKm||20):0.0;const exag=camera.effectiveExag??camera.exag??1.0;gl.enable(gl.BLEND);gl.blendFunc(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA);gl.enable(gl.DEPTH_TEST);gl.depthMask(false);gl.disable(gl.CULL_FACE);gl.useProgram(this.prog);gl.bindVertexArray(this.vao);gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,this.ptsTex);gl.uniform1i(this.u.uPtsTex,0);gl.uniform1i(this.u.uNumVerts,this.numVerts);gl.uniformMatrix4fv(this.u.uViewProj,false,camera.viewProj);gl.uniform2f(this.u.uViewport,gl.drawingBufferWidth,gl.drawingBufferHeight);gl.uniform3fv(this.u.uEyePos,camera.eyePos);gl.uniform1f(this.u.uExag,exag);gl.uniform1f(this.u.uCurvK,curvK);gl.uniform1f(this.u.uCorePx,corePx);gl.uniform1f(this.u.uCasingPx,casingPx);gl.uniform1f(this.u.uOrthoScale,orthoScale);gl.uniform1i(this.u.uIsHorizon,isHorizon);gl.uniform3f(this.u.uCoreColor,1.0,0.55,0.26);gl.uniform3f(this.u.uCasingColor,0.08,0.10,0.09);let draws=0;if(occludedHint){gl.depthFunc(gl.GREATER);gl.uniform1f(this.u.uAlpha,0.24);gl.uniform1i(this.u.uOccludedHint,1);gl.drawArrays(gl.TRIANGLE_STRIP,0,this.numVerts*2);draws++;}
gl.depthFunc(gl.LEQUAL);gl.uniform1f(this.u.uAlpha,1.0);gl.uniform1i(this.u.uOccludedHint,0);gl.drawArrays(gl.TRIANGLE_STRIP,0,this.numVerts*2);draws++;gl.useProgram(this.epProg);gl.bindVertexArray(this.epVao);gl.uniformMatrix4fv(this.epU.uViewProj,false,camera.viewProj);gl.uniform2f(this.epU.uViewport,gl.drawingBufferWidth,gl.drawingBufferHeight);gl.uniform3fv(this.epU.uEyePos,camera.eyePos);gl.uniform1f(this.epU.uExag,exag);gl.uniform1f(this.epU.uCurvK,curvK);gl.uniform1f(this.epU.uRadiusPx,Math.max(5.5*dpr,corePx*1.45));gl.drawArraysInstanced(gl.TRIANGLE_STRIP,0,4,2);draws++;gl.bindVertexArray(null);gl.enable(gl.CULL_FACE);gl.depthMask(true);gl.disable(gl.BLEND);return draws;}
dispose(){if(this.vao)this.tracker.deleteVertexArray(this.vao);if(this.ptsTex)this.tracker.deleteTexture(this.ptsTex);if(this.epQuadVbo)this.tracker.deleteBuffer(this.epQuadVbo);if(this.epVbo)this.tracker.deleteBuffer(this.epVbo);if(this.epVao)this.tracker.deleteVertexArray(this.epVao);if(this.prog)this.tracker.deleteProgram(this.prog);if(this.epProg)this.tracker.deleteProgram(this.epProg);this.vao=null;this.ptsTex=null;this.epQuadVbo=null;this.epVbo=null;this.epVao=null;this.prog=null;this.epProg=null;}}
