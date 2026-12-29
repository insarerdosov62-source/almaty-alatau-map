/* Operation TERRAFORM — Adaptive Quadtree Terrain Engine (2:1 Balanced, Fixed Depth-7 Morph, R16F/RG8, East Skirt) */
import {
  REGION,
  HORIZON_EAST,
  WIDTH,
  DEPTH,
  HORIZON_EAST_WIDTH,
  FLOOR,
  EARTH_CURV_K,
  clamp,
} from "./elevation-service.js?v=83";

export const PATCH_N = 16;
export const MAX_QUAD_DEPTH = 7;

export function buildPatchGeometry(N = PATCH_N) {
  const stride = N + 1;
  const topVerts = stride * stride;
  const skirtVerts = 4 * stride;
  const verts = new Float32Array((topVerts + skirtVerts) * 3);
  let vi = 0;
  for (let gz = 0; gz <= N; gz++) {
    for (let gx = 0; gx <= N; gx++) {
      verts[vi++] = gx;
      verts[vi++] = gz;
      verts[vi++] = 0.0;
    }
  }
  const skirtStarts = [vi / 3];
  for (let i = 0; i <= N; i++) { verts[vi++] = i; verts[vi++] = 0; verts[vi++] = 1.0; }
  skirtStarts.push(vi / 3);
  for (let i = 0; i <= N; i++) { verts[vi++] = N; verts[vi++] = i; verts[vi++] = 1.0; }
  skirtStarts.push(vi / 3);
  for (let i = 0; i <= N; i++) { verts[vi++] = i; verts[vi++] = N; verts[vi++] = 1.0; }
  skirtStarts.push(vi / 3);
  for (let i = 0; i <= N; i++) { verts[vi++] = 0; verts[vi++] = i; verts[vi++] = 1.0; }

  const indices = [];
  for (let gz = 0; gz < N; gz++) {
    for (let gx = 0; gx < N; gx++) {
      const a = gz * stride + gx;
      const b = a + 1;
      const c = a + stride;
      const d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
  }
  for (let i = 0; i < N; i++) {
    const t0 = i, t1 = i + 1, b0 = skirtStarts[0] + i, b1 = b0 + 1;
    indices.push(t0, t1, b0, t1, b1, b0);
  }
  for (let i = 0; i < N; i++) {
    const t0 = i * stride + N, t1 = (i + 1) * stride + N, b0 = skirtStarts[1] + i, b1 = b0 + 1;
    indices.push(t0, t1, b0, t1, b1, b0);
  }
  for (let i = 0; i < N; i++) {
    const t0 = N * stride + i, t1 = t0 + 1, b0 = skirtStarts[2] + i, b1 = b0 + 1;
    indices.push(t0, b0, t1, t1, b0, b1);
  }
  for (let i = 0; i < N; i++) {
    const t0 = i * stride, t1 = (i + 1) * stride, b0 = skirtStarts[3] + i, b1 = b0 + 1;
    indices.push(t0, b0, t1, t1, b0, b1);
  }

  return {
    vertices: verts,
    indices: new Uint16Array(indices),
    topTris: N * N * 2,
    totalTris: indices.length / 3,
  };
}

export class TerrainQuadtree {
  constructor(demGrid, maxDepth = MAX_QUAD_DEPTH) {
    this.dem = demGrid;
    this.maxDepth = maxDepth;
    this.levels = Array.from({ length: maxDepth + 1 }, (_, d) => {
      const side = 1 << d;
      return new Array(side * side);
    });
    this.splitLists = Array.from({ length: maxDepth + 1 }, () => []);
    this.root = this._buildNode(0, 0, 0, 0, 0, 1, 1, null);
    this._allNodes = [];
    for (let d = 0; d <= maxDepth; d++) {
      for (const n of this.levels[d]) this._allNodes.push(n);
    }
  }

  _buildNode(depth, ix, iz, u0, v0, u1, v1, parent) {
    const node = {
      depth,
      ix,
      iz,
      u0,
      v0,
      u1,
      v1,
      minX: (u0 - 0.5) * WIDTH,
      maxX: (u1 - 0.5) * WIDTH,
      minZ: (v0 - 0.5) * DEPTH,
      maxZ: (v1 - 0.5) * DEPTH,
      minY: Infinity,
      maxY: -Infinity,
      geoErrorKm: 0,
      parentGeoErrorKm: parent ? parent.geoErrorKm : 0,
      parent,
      children: null,
      wasSplit: false,
      splitFlag: false,
    };

    const side = 1 << depth;
    this.levels[depth][iz * side + ix] = node;

    const nx = this.dem.nx;
    const ny = this.dem.ny;
    const metres = this.dem.metres;

    if (depth === this.maxDepth) {
      const i0 = Math.max(0, Math.floor(u0 * (nx - 1)));
      const i1 = Math.min(nx - 1, Math.ceil(u1 * (nx - 1)));
      const j0 = Math.max(0, Math.floor(v0 * (ny - 1)));
      const j1 = Math.min(ny - 1, Math.ceil(v1 * (ny - 1)));
      let lo = Infinity;
      let hi = -Infinity;
      for (let j = j0; j <= j1; j++) {
        const row = j * nx;
        for (let i = i0; i <= i1; i++) {
          const m = metres[row + i];
          if (m < lo) lo = m;
          if (m > hi) hi = m;
        }
      }
      node.minY = (lo - REGION.base) * 0.001;
      node.maxY = (hi - REGION.base) * 0.001;
      node.geoErrorKm = 0.0005; // 0.5 m leaf baseline; morph uses parentGeoErrorKm!
      return node;
    }

    const um = (u0 + u1) * 0.5;
    const vm = (v0 + v1) * 0.5;
    const c0 = this._buildNode(depth + 1, ix * 2, iz * 2, u0, v0, um, vm, node);
    const c1 = this._buildNode(depth + 1, ix * 2 + 1, iz * 2, um, v0, u1, vm, node);
    const c2 = this._buildNode(depth + 1, ix * 2, iz * 2 + 1, u0, vm, um, v1, node);
    const c3 = this._buildNode(depth + 1, ix * 2 + 1, iz * 2 + 1, um, vm, u1, v1, node);
    node.children = [c0, c1, c2, c3];
    node.minY = Math.min(c0.minY, c1.minY, c2.minY, c3.minY);
    node.maxY = Math.max(c0.maxY, c1.maxY, c2.maxY, c3.maxY);

    // Combined RMS + ridge-peak geometric error (only subtract 0.6 m DSM noise floor below 1,200 m)
    let sumSq = 0;
    let peakErr = 0;
    let nSamp = 0;
    const halfQ = 0.5 / PATCH_N;
    const du = (u1 - u0) * halfQ;
    const dv = (v1 - v0) * halfQ;
    const stride = Math.max(1, Math.floor(PATCH_N / 8));
    for (let gz = 0; gz < PATCH_N; gz += stride) {
      const v = v0 + (v1 - v0) * ((gz + 0.5) / PATCH_N);
      const z = (v - 0.5) * DEPTH;
      for (let gx = 0; gx < PATCH_N; gx += stride) {
        const u = u0 + (u1 - u0) * ((gx + 0.5) / PATCH_N);
        const x = (u - 0.5) * WIDTH;
        const hM = this.dem.sampleWorld(x, z);
        const hExact = (hM - REGION.base) * 0.001;
        const hA = (this.dem.sampleWorld(((u - du) - 0.5) * WIDTH, ((v - dv) - 0.5) * DEPTH) - REGION.base) * 0.001;
        const hB = (this.dem.sampleWorld(((u + du) - 0.5) * WIDTH, ((v + dv) - 0.5) * DEPTH) - REGION.base) * 0.001;
        const noiseFloor = hM < 1200 ? 0.0006 : 0.0;
        const e = Math.max(0, Math.abs(hExact - 0.5 * (hA + hB)) - noiseFloor);
        sumSq += e * e;
        if (e > peakErr) peakErr = e;
        nSamp++;
      }
    }
    const rmsDiff = nSamp > 0 ? Math.sqrt(sumSq / nSamp) : 0;
    const childMax = Math.max(c0.geoErrorKm, c1.geoErrorKm, c2.geoErrorKm, c3.geoErrorKm);
    node.geoErrorKm = Math.max(rmsDiff, 0.35 * peakErr, childMax * 1.05);
    for (const ch of node.children) ch.parentGeoErrorKm = node.geoErrorKm;
    return node;
  }

  _nodeSsePx(node, errorKm, camera, ex, ey, ez, exag, focalPx, isOrtho, scaleOrtho, curv) {
    if (errorKm <= 0) return 0;
    if (isOrtho) {
      return errorKm * exag * scaleOrtho;
    }
    const minY = node.minY * exag - (curv > 0 ? 0.35 : 0);
    const maxY = node.maxY * exag;
    const cx = clamp(ex, node.minX, node.maxX);
    const cy = clamp(ey, minY, maxY);
    const cz = clamp(ez, node.minZ, node.maxZ);
    const dist = Math.max(0.35, Math.hypot(cx - ex, cy - ey, cz - ez));
    return (errorKm * exag * focalPx) / dist;
  }

  _effectiveSseThreshold(node, baseSsePx, routeBounds) {
    if (!routeBounds) return baseSsePx;
    if (
      node.maxX >= routeBounds.minX &&
      node.minX <= routeBounds.maxX &&
      node.maxZ >= routeBounds.minZ &&
      node.minZ <= routeBounds.maxZ
    ) {
      return Math.min(baseSsePx, 1.35);
    }
    return baseSsePx;
  }

  select(camera, sseThresholdPx, outInstances, maxInstances = 2048, routeBounds = null) {
    const ex = camera.eyePos[0];
    const ey = camera.eyePos[1];
    const ez = camera.eyePos[2];
    const exag = Math.max(0.0, camera.effectiveExag ?? camera.exag ?? 1.0);
    const sseExag = Math.max(0.35, exag); // Preserve crisp ridge tessellation even in flat 2D!
    const focalPx = camera.focalPx || 800;
    const isOrtho = camera.cameraProjection === "tabletop" || camera.cameraProjection === "2d" || !camera.perspective;
    const scaleOrtho = camera.orthoScalePxPerKm || camera.scale || 20;
    const curv = camera.earthCurvature && camera.cameraProjection === "realistic" ? EARTH_CURV_K : 0;

    for (let i = 0; i < this._allNodes.length; i++) this._allNodes[i].splitFlag = false;
    for (let d = 0; d <= this.maxDepth; d++) this.splitLists[d].length = 0;

    // Pass 1: SSE selection + temporal hysteresis (0.90 merge / 1.05 split)
    const selectVisit = (node) => {
      let minY = node.minY * exag;
      let maxY = node.maxY * exag;
      if (curv > 0) {
        const cx = (node.minX + node.maxX) * 0.5;
        const cz = (node.minZ + node.maxZ) * 0.5;
        const d2Max =
          (Math.abs(cx - ex) + (node.maxX - node.minX) * 0.5) ** 2 +
          (Math.abs(cz - ez) + (node.maxZ - node.minZ) * 0.5) ** 2;
        minY -= curv * d2Max;
      }
      if (!camera.boxInFrustum(node.minX, minY - 0.5, node.minZ, node.maxX, maxY + 0.15, node.maxZ)) {
        node.wasSplit = false;
        return;
      }

      if (!node.children) return;
      const effThresh = this._effectiveSseThreshold(node, sseThresholdPx, routeBounds);
      const ssePx = this._nodeSsePx(node, node.geoErrorKm, camera, ex, ey, ez, sseExag, focalPx, isOrtho, scaleOrtho, curv);
      const splitLimit = node.wasSplit ? effThresh * 0.90 : effThresh * 1.05;
      if (ssePx > splitLimit) {
        node.splitFlag = true;
        node.wasSplit = true;
        this.splitLists[node.depth].push(node);
        for (let i = 0; i < 4; i++) selectVisit(node.children[i]);
      } else {
        node.wasSplit = false;
      }
    };
    selectVisit(this.root);

    // Pass 2: Strict 2:1 neighbor balance propagation bottom-up (depth 6 -> 1)
    for (let d = this.maxDepth - 1; d >= 1; d--) {
      const side = 1 << d;
      const lvl = this.levels[d];
      const list = this.splitLists[d];
      for (let i = 0; i < list.length; i++) {
        const node = list[i];
        const ix = node.ix;
        const iz = node.iz;
        if (iz > 0) {
          const nb = lvl[(iz - 1) * side + ix];
          if (nb.parent && !nb.parent.splitFlag) {
            nb.parent.splitFlag = true;
            this.splitLists[d - 1].push(nb.parent);
          }
        }
        if (iz + 1 < side) {
          const nb = lvl[(iz + 1) * side + ix];
          if (nb.parent && !nb.parent.splitFlag) {
            nb.parent.splitFlag = true;
            this.splitLists[d - 1].push(nb.parent);
          }
        }
        if (ix > 0) {
          const nb = lvl[iz * side + (ix - 1)];
          if (nb.parent && !nb.parent.splitFlag) {
            nb.parent.splitFlag = true;
            this.splitLists[d - 1].push(nb.parent);
          }
        }
        if (ix + 1 < side) {
          const nb = lvl[iz * side + (ix + 1)];
          if (nb.parent && !nb.parent.splitFlag) {
            nb.parent.splitFlag = true;
            this.splitLists[d - 1].push(nb.parent);
          }
        }
      }
    }

    // Pass 3: Front-to-back balanced leaf emission with parent-ratio morph & edge-stitch mask
    let count = 0;
    const emitVisit = (node) => {
      if (count >= maxInstances) return;
      let minY = node.minY * exag;
      let maxY = node.maxY * exag;
      if (curv > 0) {
        const cx = (node.minX + node.maxX) * 0.5;
        const cz = (node.minZ + node.maxZ) * 0.5;
        const d2Max =
          (Math.abs(cx - ex) + (node.maxX - node.minX) * 0.5) ** 2 +
          (Math.abs(cz - ez) + (node.maxZ - node.minZ) * 0.5) ** 2;
        minY -= curv * d2Max;
      }
      if (!camera.boxInFrustum(node.minX, minY - 0.5, node.minZ, node.maxX, maxY + 0.15, node.maxZ)) {
        return;
      }

      if (node.splitFlag && node.children) {
        const mx = (node.minX + node.maxX) * 0.5;
        const mz = (node.minZ + node.maxZ) * 0.5;
        const d0 = (mx * 0.5 + node.minX * 0.5 - ex) ** 2 + (mz * 0.5 + node.minZ * 0.5 - ez) ** 2;
        const d1 = (mx * 0.5 + node.maxX * 0.5 - ex) ** 2 + (mz * 0.5 + node.minZ * 0.5 - ez) ** 2;
        const d2 = (mx * 0.5 + node.minX * 0.5 - ex) ** 2 + (mz * 0.5 + node.maxZ * 0.5 - ez) ** 2;
        const d3 = (mx * 0.5 + node.maxX * 0.5 - ex) ** 2 + (mz * 0.5 + node.maxZ * 0.5 - ez) ** 2;
        let i0 = 0, i1 = 1, i2 = 2, i3 = 3;
        let k0 = d0, k1 = d1, k2 = d2, k3 = d3, tmpI, tmpK;
        if (k0 > k1) { tmpK = k0; k0 = k1; k1 = tmpK; tmpI = i0; i0 = i1; i1 = tmpI; }
        if (k2 > k3) { tmpK = k2; k2 = k3; k3 = tmpK; tmpI = i2; i2 = i3; i3 = tmpI; }
        if (k0 > k2) { tmpK = k0; k0 = k2; k2 = tmpK; tmpI = i0; i0 = i2; i2 = tmpI; }
        if (k1 > k3) { tmpK = k1; k1 = k3; k3 = tmpK; tmpI = i1; i1 = i3; i3 = tmpI; }
        if (k1 > k2) { tmpK = k1; k1 = k2; k2 = tmpK; tmpI = i1; i1 = i2; i2 = tmpI; }
        emitVisit(node.children[i0]);
        emitVisit(node.children[i1]);
        emitVisit(node.children[i2]);
        emitVisit(node.children[i3]);
        return;
      }

      let morph = 0.0;
      let edgeMask = 0;
      if (node.depth > 0 && node.parent) {
        const effThresh = this._effectiveSseThreshold(node.parent, sseThresholdPx, routeBounds);
        const parentSsePx = this._nodeSsePx(
          node.parent,
          node.parentGeoErrorKm,
          camera,
          ex,
          ey,
          ez,
          sseExag,
          focalPx,
          isOrtho,
          scaleOrtho,
          curv
        );
        const parentRatio = effThresh > 0 ? parentSsePx / effThresh : 2.0;
        morph = clamp((1.25 - parentRatio) / 0.25, 0.0, 1.0);

        const side = 1 << node.depth;
        const lvl = this.levels[node.depth];
        const { ix, iz } = node;
        if (iz > 0 && lvl[(iz - 1) * side + ix].parent && !lvl[(iz - 1) * side + ix].parent.splitFlag) edgeMask |= 1;
        if (ix + 1 < side && lvl[iz * side + ix + 1].parent && !lvl[iz * side + ix + 1].parent.splitFlag) edgeMask |= 2;
        if (iz + 1 < side && lvl[(iz + 1) * side + ix].parent && !lvl[(iz + 1) * side + ix].parent.splitFlag) edgeMask |= 4;
        if (ix > 0 && lvl[iz * side + ix - 1].parent && !lvl[iz * side + ix - 1].parent.splitFlag) edgeMask |= 8;
      }

      const off = count * 8;
      outInstances[off + 0] = node.u0;
      outInstances[off + 1] = node.v0;
      outInstances[off + 2] = node.u1 - node.u0;
      outInstances[off + 3] = node.v1 - node.v0;
      outInstances[off + 4] = morph;
      outInstances[off + 5] = node.depth;
      outInstances[off + 6] = clamp((node.maxX - node.minX) * 0.03, 0.025, 0.30);
      outInstances[off + 7] = edgeMask;
      count++;
    };
    emitVisit(this.root);
    return count;
  }
}

export const TERRAIN_COMMON_VS = `#version 300 es
precision highp float;
precision highp int;

layout(location = 0) in vec3 aGrid;      // gx, gz, isSkirt
layout(location = 1) in vec4 aInstUV;    // u0, v0, uSize, vSize
layout(location = 2) in vec4 aInstMeta;  // morph, depth, skirtDepthKm, edgeMask

uniform mat4 uViewProj;
uniform sampler2D uHeightMap;
uniform vec2 uWorldSize;
uniform vec2 uHeightTexSize;
uniform vec3 uEyePos;
uniform float uExag;
uniform float uPatchN;
uniform float uCurvK;
uniform float uBaseM;
uniform int uUseRG8;

out vec2 vUV;
out float vElevM;
out float vSkirt;
out float vDepth;
out vec3 vWorldPos;
out float vOptDistKm;

float sampleHeightKm(vec2 uv) {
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

void main() {
  vec2 uv = aInstUV.xy + (aGrid.xy / uPatchN) * aInstUV.zw;
  float gx = aGrid.x, gz = aGrid.y;
  float oddX = mod(gx, 2.0), oddZ = mod(gz, 2.0);
  bool isOdd = (oddX > 0.5 || oddZ > 0.5);
  float localMorph = aInstMeta.x;
  if (aGrid.z < 0.5 && isOdd) {
    int mask = int(aInstMeta.w + 0.5);
    if ((gz < 0.5 && (mask & 1) != 0) ||
        (gx > uPatchN - 0.5 && (mask & 2) != 0) ||
        (gz > uPatchN - 0.5 && (mask & 4) != 0) ||
        (gx < 0.5 && (mask & 8) != 0)) {
      localMorph = 1.0;
    }
  }

  float hKm;
  if (aGrid.z < 0.5 && isOdd && localMorph > 0.001) {
    vec2 duv = aInstUV.zw / uPatchN;
    vec2 uvA = uv + vec2(-oddX, -oddZ) * duv;
    vec2 uvB = uv + vec2( oddX,  oddZ) * duv;
    float hCoarse = 0.5 * (
      sampleHeightKm(uvA) +
      sampleHeightKm(uvB)
    );
    if (localMorph >= 0.999) {
      hKm = hCoarse;
    } else {
      hKm = mix(sampleHeightKm(uv), hCoarse, localMorph);
    }
  } else {
    hKm = sampleHeightKm(uv);
  }
  float y = hKm * uExag - aGrid.z * aInstMeta.z;
  float x = (uv.x - 0.5) * uWorldSize.x;
  float z = (uv.y - 0.5) * uWorldSize.y;
  vec3 rawPos = vec3(x, y, z);
  float optDist = length(rawPos - uEyePos);

  if (uCurvK > 0.0) {
    vec2 d = vec2(x, z) - uEyePos.xz;
    y -= uCurvK * dot(d, d);
  }

  vec3 wp = vec3(x, y, z);
  gl_Position = uViewProj * vec4(wp, 1.0);
  vUV = uv;
  vElevM = hKm * 1000.0 + uBaseM;
  vSkirt = aGrid.z;
  vDepth = aInstMeta.y;
  vWorldPos = wp;
  vOptDistKm = optDist;
}
`;

export function compileShader(gl, tracker, type, src) {
  const s = tracker ? tracker.createShader(type) : gl.createShader(type);
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(s) || "Shader compile error";
    if (tracker) tracker.deleteShader(s); else gl.deleteShader(s);
    throw new Error(log);
  }
  return s;
}

export function createProgram(gl, tracker, vsSrc, fsSrc) {
  const vs = compileShader(gl, tracker, gl.VERTEX_SHADER, vsSrc);
  const fs = compileShader(gl, tracker, gl.FRAGMENT_SHADER, fsSrc);
  const p = tracker ? tracker.createProgram() : gl.createProgram();
  gl.attachShader(p, vs);
  gl.attachShader(p, fs);
  gl.linkProgram(p);
  gl.detachShader(p, vs);
  gl.detachShader(p, fs);
  if (tracker) {
    tracker.deleteShader(vs);
    tracker.deleteShader(fs);
  } else {
    gl.deleteShader(vs);
    gl.deleteShader(fs);
  }
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
    const log = gl.getProgramInfoLog(p) || "Program link error";
    if (tracker) tracker.deleteProgram(p); else gl.deleteProgram(p);
    throw new Error(log);
  }
  return p;
}

export class TerrainCore {
  constructor(gl, tracker, capabilities) {
    this.gl = gl;
    this.tracker = tracker;
    this.caps = capabilities;
    this.patch = buildPatchGeometry(PATCH_N);
    this.maxInstances = 4096;
    this.instanceData = new Float32Array(this.maxInstances * 8);

    this.vao = tracker.createVertexArray();
    gl.bindVertexArray(this.vao);

    this.vbo = tracker.createBuffer(this.patch.vertices.byteLength);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo);
    gl.bufferData(gl.ARRAY_BUFFER, this.patch.vertices, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 12, 0);

    this.ibo = tracker.createBuffer(this.patch.indices.byteLength);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.ibo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, this.patch.indices, gl.STATIC_DRAW);

    this.instVbo = tracker.createBuffer(this.instanceData.byteLength);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.instVbo);
    gl.bufferData(gl.ARRAY_BUFFER, this.instanceData.byteLength, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 32, 0);
    gl.vertexAttribDivisor(1, 1);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 4, gl.FLOAT, false, 32, 16);
    gl.vertexAttribDivisor(2, 1);

    gl.bindVertexArray(null);

    this.heightTex = null;
    this.useRG8 = false;
    this.heightFormat = "none";
    this.quadtree = null;
    this.dem = null;
    this.skirtVao = null;
    this.skirtVbo = null;
    this.skirtIbo = null;
    this.skirtCount = 0;

    this.wallVao = null;
    this.wallVbo = null;
    this.wallIbo = null;
    this.wallCount = 0;
    this.wallFaces = null;

    this.stats = {
      instances: 0,
      triangles: 0,
      cpuSelectMs: 0,
    };
  }

  setElevation(elevationService, forceRG8 = false) {
    const gl = this.gl;
    const dem = elevationService.dem;
    this.dem = dem;
    this.quadtree = new TerrainQuadtree(dem, MAX_QUAD_DEPTH);

    if (this.heightTex) this.tracker.deleteTexture(this.heightTex);
    // Sampling uses exact 4-tap texelFetch with NEAREST filter; OES_texture_float_linear is not required in WebGL2.
    const canR32F = !forceRG8 && this.caps.maxVertexTextureUnits > 0;
    gl.activeTexture(gl.TEXTURE0);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);

    if (canR32F) {
      const f32 = dem.toRelativeKmFloat32();
      this.heightTex = this.tracker.createTexture(f32.byteLength);
      gl.bindTexture(gl.TEXTURE_2D, this.heightTex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.R32F, dem.nx, dem.ny, 0, gl.RED, gl.FLOAT, f32);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      this.useRG8 = false;
      this.heightFormat = "R32F";
    } else {
      const rg8 = dem.toRelativeKmRG8();
      this.heightTex = this.tracker.createTexture(rg8.byteLength);
      gl.bindTexture(gl.TEXTURE_2D, this.heightTex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG8, dem.nx, dem.ny, 0, gl.RG, gl.UNSIGNED_BYTE, rg8);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      this.useRG8 = true;
      this.heightFormat = "RG8";
    }
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

    if (elevationService.eastSkirt) {
      this._buildEastSkirt(elevationService.eastSkirt, elevationService.dem);
    }
    this._buildPlatformWalls(elevationService.dem);
  }

  clearElevation() {
    if (this.heightTex) { this.tracker.deleteTexture(this.heightTex); this.heightTex = null; }
    if (this.skirtVao) { this.tracker.deleteVertexArray(this.skirtVao); this.skirtVao = null; }
    if (this.skirtVbo) { this.tracker.deleteBuffer(this.skirtVbo); this.skirtVbo = null; }
    if (this.skirtIbo) { this.tracker.deleteBuffer(this.skirtIbo); this.skirtIbo = null; }
    if (this.wallVao) { this.tracker.deleteVertexArray(this.wallVao); this.wallVao = null; }
    if (this.wallVbo) { this.tracker.deleteBuffer(this.wallVbo); this.wallVbo = null; }
    if (this.wallIbo) { this.tracker.deleteBuffer(this.wallIbo); this.wallIbo = null; }
    this.skirtCount = 0;
    this.wallCount = 0;
    this.wallFaces = null;
    this.quadtree = null;
    this.dem = null;
    this.useRG8 = false;
    this.heightFormat = "none";
    this.stats.instances = 0;
    this.stats.triangles = 0;
  }

  _buildEastSkirt(skirtGrid, mainDem = null) {
    const gl = this.gl;
    const fullNx = HORIZON_EAST.nx;
    const fullNy = HORIZON_EAST.ny;
    const step = 2;
    const cols = [];
    for (let i = 0; i < fullNx; i += step) cols.push(i);
    if (cols[cols.length - 1] !== fullNx - 1) cols.push(fullNx - 1);
    const rows = [];
    for (let j = 0; j < fullNy; j += step) rows.push(j);
    if (rows[rows.length - 1] !== fullNy - 1) rows.push(fullNy - 1);

    const nx = cols.length;
    const ny = rows.length;
    const dxKm = HORIZON_EAST_WIDTH / (fullNx - 1);
    const dzKm = DEPTH / (fullNy - 1);
    // Copy raw array so column i=0 welds seamlessly to main terrain East edge (iz = round(v * (dem.ny-1)))
    const mArr = new Float32Array(skirtGrid.metres);
    if (mainDem && mainDem.metres) {
      const dLastX = mainDem.nx - 1;
      const dLastY = mainDem.ny - 1;
      for (let j = 0; j < fullNy; j++) {
        const iz = Math.min(dLastY, Math.round((j / (fullNy - 1)) * dLastY));
        const edgeM = mainDem.metres[iz * mainDem.nx + dLastX];
        const orig0 = mArr[j * fullNx];
        const delta = edgeM - orig0;
        mArr[j * fullNx] = edgeM;
        if (fullNx > 1) mArr[j * fullNx + 1] += delta * 0.65;
        if (fullNx > 2) mArr[j * fullNx + 2] += delta * 0.30;
      }
    }
    const verts = new Float32Array(nx * ny * 7);
    let vi = 0;
    for (let r = 0; r < ny; r++) {
      const j = rows[r];
      const v = j / (fullNy - 1);
      const z = (v - 0.5) * DEPTH;
      const jm = Math.max(0, j - 1);
      const jp = Math.min(fullNy - 1, j + 1);
      const spanZ = Math.max(1, jp - jm) * dzKm;
      for (let c = 0; c < nx; c++) {
        const i = cols[c];
        const u = i / (fullNx - 1);
        const x = WIDTH * 0.5 + u * HORIZON_EAST_WIDTH;
        const hM = mArr[j * fullNx + i];
        const im = Math.max(0, i - 1);
        const ip = Math.min(fullNx - 1, i + 1);
        const spanX = Math.max(1, ip - im) * dxKm;
        const dhx = (mArr[j * fullNx + ip] - mArr[j * fullNx + im]) * 0.001 / spanX;
        const dhz = (mArr[jp * fullNx + i] - mArr[jm * fullNx + i]) * 0.001 / spanZ;
        const nLen = Math.hypot(dhx, 1.0, dhz) || 1;
        verts[vi++] = x;
        verts[vi++] = (hM - REGION.base) * 0.001;
        verts[vi++] = z;
        verts[vi++] = u;
        verts[vi++] = v;
        verts[vi++] = -dhx / nLen;
        verts[vi++] = -dhz / nLen;
      }
    }
    const indices = new Uint16Array((nx - 1) * (ny - 1) * 6);
    let ki = 0;
    for (let j = 0; j < ny - 1; j++) {
      for (let i = 0; i < nx - 1; i++) {
        const a = j * nx + i;
        const b = a + 1;
        const c = a + nx;
        const d = c + 1;
        indices[ki++] = a; indices[ki++] = c; indices[ki++] = b;
        indices[ki++] = b; indices[ki++] = c; indices[ki++] = d;
      }
    }

    if (this.skirtVao) this.tracker.deleteVertexArray(this.skirtVao);
    if (this.skirtVbo) this.tracker.deleteBuffer(this.skirtVbo);
    if (this.skirtIbo) this.tracker.deleteBuffer(this.skirtIbo);

    this.skirtVao = this.tracker.createVertexArray();
    gl.bindVertexArray(this.skirtVao);
    this.skirtVbo = this.tracker.createBuffer(verts.byteLength);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.skirtVbo);
    gl.bufferData(gl.ARRAY_BUFFER, verts, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 28, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 28, 12);

    this.skirtIbo = this.tracker.createBuffer(indices.byteLength);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.skirtIbo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);
    gl.bindVertexArray(null);
    this.skirtCount = indices.length;
  }

  _buildPlatformWalls(dem) {
    if (!dem || !dem.metres) return;
    const gl = this.gl;
    const lastX = dem.nx - 1;
    const lastZ = dem.ny - 1;
    const stepX = Math.max(1, Math.ceil(lastX / 640));
    const stepZ = Math.max(1, Math.ceil(lastZ / 512));

    const cols = [];
    for (let ix = 0; ix < lastX; ix += stepX) cols.push(ix);
    if (cols[cols.length - 1] !== lastX) cols.push(lastX);

    const rows = [];
    for (let iz = 0; iz < lastZ; iz += stepZ) rows.push(iz);
    if (rows[rows.length - 1] !== lastZ) rows.push(lastZ);

    const verts = [];
    const indices = [];
    const faces = [];

    const pushVert = (ix, iz, faceId, isTop) => {
      const u = ix / lastX;
      const v = iz / lastZ;
      const x = (u - 0.5) * WIDTH;
      const z = (v - 0.5) * DEPTH;
      const hKm = isTop ? (dem.metres[iz * dem.nx + ix] - REGION.base) * 0.001 : FLOOR;
      verts.push(x, hKm, z, u, v, faceId, isTop ? 1.0 : 0.0);
      return hKm;
    };

    const hw = WIDTH * 0.5;
    const hd = DEPTH * 0.5;
    // Faces: 1=North (iz=0, -Z out), 2=East (ix=lastX, +X out), 3=South (iz=lastZ, +Z out), 4=West (ix=0, -X out)
    for (let face = 1; face <= 4; face++) {
      const alongX = face === 1 || face === 3;
      const seq = alongX ? cols : rows;
      const start = verts.length / 7;
      const idxOffset = indices.length;
      let maxTopKm = -Infinity;
      for (let i = 0; i < seq.length; i++) {
        const ix = alongX ? seq[i] : (face === 2 ? lastX : 0);
        const iz = alongX ? (face === 1 ? 0 : lastZ) : seq[i];
        const topKm = pushVert(ix, iz, face, true);
        if (topKm > maxTopKm) maxTopKm = topKm;
        pushVert(ix, iz, face, false);
        if (i < seq.length - 1) {
          const a = start + i * 2;
          const b = a + 1;
          const c = a + 2;
          const d = a + 3;
          // Outward CCW winding so gl.CULL_FACE(gl.BACK) preserves exterior walls cleanly
          if (face === 1 || face === 2) {
            indices.push(a, c, b, c, d, b);
          } else {
            indices.push(a, b, c, c, b, d);
          }
        }
      }
      const idxCount = indices.length - idxOffset;
      const pad = 0.02;
      faces.push({
        offset: idxOffset,
        count: idxCount,
        minX: face === 2 ? hw - pad : -hw - pad,
        maxX: face === 4 ? -hw + pad : hw + pad,
        minZ: face === 3 ? hd - pad : -hd - pad,
        maxZ: face === 1 ? -hd + pad : hd + pad,
        maxTopKm: Number.isFinite(maxTopKm) ? maxTopKm : 4.5,
      });
    }

    const vArr = new Float32Array(verts);
    const iArr = new Uint16Array(indices);
    if (this.wallVao) this.tracker.deleteVertexArray(this.wallVao);
    if (this.wallVbo) this.tracker.deleteBuffer(this.wallVbo);
    if (this.wallIbo) this.tracker.deleteBuffer(this.wallIbo);

    this.wallVao = this.tracker.createVertexArray();
    gl.bindVertexArray(this.wallVao);
    this.wallVbo = this.tracker.createBuffer(vArr.byteLength);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.wallVbo);
    gl.bufferData(gl.ARRAY_BUFFER, vArr, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 28, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 28, 12);

    this.wallIbo = this.tracker.createBuffer(iArr.byteLength);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.wallIbo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, iArr, gl.STATIC_DRAW);
    gl.bindVertexArray(null);
    this.wallCount = iArr.length;
    this.wallFaces = faces;
  }

  selectAndUpload(camera, ssePx, routeBounds = null) {
    const t0 = performance.now();
    const nInst = this.quadtree.select(camera, ssePx, this.instanceData, this.maxInstances, routeBounds);
    this.stats.cpuSelectMs = performance.now() - t0;
    this.stats.instances = nInst;
    this.stats.triangles = nInst * this.patch.totalTris;
    const gl = this.gl;
    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.instVbo);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.instanceData.subarray(0, nInst * 8));
    return nInst;
  }

  dispose() {
    this.clearElevation();
    if (this.vao) { this.tracker.deleteVertexArray(this.vao); this.vao = null; }
    if (this.vbo) { this.tracker.deleteBuffer(this.vbo); this.vbo = null; }
    if (this.ibo) { this.tracker.deleteBuffer(this.ibo); this.ibo = null; }
    if (this.instVbo) { this.tracker.deleteBuffer(this.instVbo); this.instVbo = null; }
  }
}
