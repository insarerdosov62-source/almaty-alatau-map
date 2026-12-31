import{createProgram}from"./terrain-core.js?v=104";import{WIDTH}from"./elevation-service.js?v=104";export const SUN_PRESETS=Object.freeze({afternoon:{azDeg:245,elDeg:26,warmth:0.35,shadowWeight:1.0},golden:{azDeg:252,elDeg:14,warmth:0.78,shadowWeight:0.85},morning:{azDeg:110,elDeg:28,warmth:0.40,shadowWeight:0.0},noon:{azDeg:175,elDeg:58,warmth:0.05,shadowWeight:0.15},});export function sunDirFromDeg(azDeg,elDeg){const az=(azDeg*Math.PI)/180;const el=(elDeg*Math.PI)/180;const ce=Math.cos(el);return[Math.sin(az)*ce,Math.sin(el),-Math.cos(az)*ce];}
function smooth01(t){const c=t<0?0:t>1?1:t;return c*c*(3-2*c);}
export function computeAtmosphereParams(camera,state){const preset=SUN_PRESETS[state.sunPreset]||SUN_PRESETS.afternoon;const sunDir=sunDirFromDeg(preset.azDeg,preset.elDeg);const isRealistic=camera.cameraProjection==="realistic";const is2D=camera.cameraProjection==="2d";const pitch=camera.orbitState.pitch;const distKm=camera.orbitState.distanceKm;let skyBlend=0.0;if(isRealistic){const distT=smooth01((46.0-distKm)/11.0);const pitchT=smooth01((0.34-pitch)/0.11);skyBlend=distT*pitchT;}
const platformAlpha=is2D?0.0:(isRealistic?Math.max(0.0,Math.min(1.0,1.0-smooth01((skyBlend-0.12)/0.60))):1.0);const groundAlpha=is2D?0.0:Math.max(0.0,Math.min(1.0,1.0-skyBlend*1.8));const fwdX=-(camera.eyeDir?.[0]??0);const eyeX=camera.eyePos?.[0]??0;const lookEast=smooth01((fwdX+0.08)/0.38);const behindEastEdge=smooth01((WIDTH*0.42-eyeX)/6.0);const skirtFade=isRealistic?smooth01((skyBlend-0.18)/0.55)*lookEast*behindEastEdge:0.0;return{sunDir,warmth:preset.warmth,shadowWeight:preset.shadowWeight,skyBlend,platformAlpha,groundAlpha,skirtFade,hazeStrength:!is2D&&state.lightingEnhanced?1.0:0.0,};}
const SKY_VS=`#version 300 es
precision highp float;
out vec2 vNdc;
void main() {
vec2 pos = vec2((gl_VertexID == 1) ? 3.0 : -1.0, (gl_VertexID == 2) ? 3.0 : -1.0);
gl_Position = vec4(pos, 0.9999, 1.0);
vNdc = pos;
}
`;const SKY_FS=`#version 300 es
precision highp float;
in vec2 vNdc;
uniform vec3 uCamRight;
uniform vec3 uCamUp;
uniform vec3 uCamForward;
uniform float uTanHalfFov;
uniform float uAspect;
uniform vec3 uSunDir;
uniform float uSkyBlend;
uniform float uWarmth;
uniform float uHazeStrength;
out vec4 outColor;
vec3 acesToneMap(vec3 x) {
return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}
void main() {
vec3 dir = normalize(
uCamForward +
uCamRight * (vNdc.x * uAspect * uTanHalfFov) +
uCamUp * (vNdc.y * uTanHalfFov)
);
float elev = clamp(dir.y, -0.25, 1.0);
float horizonT = pow(1.0 - clamp(elev, 0.0, 1.0), 2.4);
vec3 zenithLin = mix(vec3(0.025, 0.085, 0.26), vec3(0.035, 0.072, 0.20), uWarmth);
vec3 horizonLin = mix(vec3(0.24, 0.38, 0.62), vec3(0.38, 0.45, 0.56), uWarmth);
vec3 groundLin = vec3(0.020, 0.030, 0.026);
vec3 skyLin = mix(zenithLin, horizonLin, horizonT);
if (elev < 0.0) {
skyLin = mix(horizonLin, groundLin, smoothstep(0.0, -0.18, elev));
}
vec3 sunDir = normalize(uSunDir);
float sunCos = max(0.0, dot(dir, sunDir));
vec3 sunGlow = mix(vec3(0.85, 0.72, 0.50), vec3(0.95, 0.58, 0.28), uWarmth);
skyLin += sunGlow * (pow(sunCos, 10.0) * 0.14 + pow(sunCos, 96.0) * 0.32) * (0.15 + 0.85 * uHazeStrength);
vec3 skySrgb = pow(acesToneMap(skyLin), vec3(1.0 / 2.2));
outColor = vec4(skySrgb * uSkyBlend, uSkyBlend);
}
`;export class SkyAtmosphere{constructor(gl,tracker){this.gl=gl;this.tracker=tracker;this.prog=createProgram(gl,tracker,SKY_VS,SKY_FS);this.vao=tracker.createVertexArray();this.u={uCamRight:gl.getUniformLocation(this.prog,"uCamRight"),uCamUp:gl.getUniformLocation(this.prog,"uCamUp"),uCamForward:gl.getUniformLocation(this.prog,"uCamForward"),uTanHalfFov:gl.getUniformLocation(this.prog,"uTanHalfFov"),uAspect:gl.getUniformLocation(this.prog,"uAspect"),uSunDir:gl.getUniformLocation(this.prog,"uSunDir"),uSkyBlend:gl.getUniformLocation(this.prog,"uSkyBlend"),uWarmth:gl.getUniformLocation(this.prog,"uWarmth"),uHazeStrength:gl.getUniformLocation(this.prog,"uHazeStrength"),};}
drawBackground(camera,state,clearFirst=true,preAtmos=null){const gl=this.gl;const atmos=preAtmos||computeAtmosphereParams(camera,state);if(clearFirst){gl.clearColor(0.0,0.0,0.0,0.0);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);}
if(camera.cameraProjection!=="realistic"||atmos.skyBlend<=0.01)return atmos;gl.depthMask(false);gl.depthFunc(gl.LEQUAL);gl.enable(gl.BLEND);gl.blendFunc(gl.ONE,gl.ONE_MINUS_SRC_ALPHA);gl.useProgram(this.prog);gl.bindVertexArray(this.vao);const fovDeg=camera.cameraProjection==="realistic"?camera.orbitState.vFovDeg:32.0;const fovRad=(fovDeg*Math.PI)/180;const forward=[-camera.eyeDir[0],-camera.eyeDir[1],-camera.eyeDir[2]];gl.uniform3fv(this.u.uCamRight,camera.rightVec);gl.uniform3fv(this.u.uCamUp,camera.upVec);gl.uniform3fv(this.u.uCamForward,forward);gl.uniform1f(this.u.uTanHalfFov,Math.tan(fovRad*0.5));gl.uniform1f(this.u.uAspect,camera.w/Math.max(1,camera.h));gl.uniform3fv(this.u.uSunDir,atmos.sunDir);gl.uniform1f(this.u.uSkyBlend,atmos.skyBlend);gl.uniform1f(this.u.uWarmth,atmos.warmth);gl.uniform1f(this.u.uHazeStrength,atmos.hazeStrength);gl.drawArrays(gl.TRIANGLES,0,3);gl.bindVertexArray(null);gl.disable(gl.BLEND);gl.depthMask(true);return atmos;}
dispose(){if(this.vao)this.tracker.deleteVertexArray(this.vao);if(this.prog)this.tracker.deleteProgram(this.prog);this.vao=null;this.prog=null;}}
