#!/usr/bin/env node
/* Alatau Atlas Cartographia Integration Verification Suite (originally Build 15)
   Covers:
   1. Static build contract, manifest & pack integrity, avalanche exclusion
   2. Real sw.js Node VM: 78-file mandatory pack, optional atlas-c2-v1-<packId>,
      tampered 1-byte rejection, HTTP 206 Range synthesis, eviction, delete, 0 storage writes
   Evidence is written to BUILD15_EVIDENCE_DIR when set, otherwise to a fresh temp
   directory. The historical docs/operations/BUILD_15/evidence/ archive is never
   overwritten (AEGIS N-02); tests/results/ is never touched. */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import vm from "node:vm";
import { execFileSync } from "node:child_process";

const ROOT = path.resolve(import.meta.dirname, "..");
const EVIDENCE = process.env.BUILD15_EVIDENCE_DIR
  ? path.resolve(process.env.BUILD15_EVIDENCE_DIR)
  : fs.mkdtempSync(path.join(os.tmpdir(), "alatau-build15-evidence-"));
fs.mkdirSync(EVIDENCE, { recursive: true });
const BUILD = (/const\s+BUILD\s*=\s*"([^"]+)"/.exec(fs.readFileSync(path.join(ROOT, "sw.js"), "utf8")) || [])[1] || "21";
const ACTIVE_CARTO_CURRENT = JSON.parse(fs.readFileSync(path.join(ROOT, "data/cartographia/current.json"), "utf8"));
const ACTIVE_CARTO_PACK = ACTIVE_CARTO_CURRENT.packId;
const ACTIVE_CARTO_MANIFEST = JSON.parse(
  fs.readFileSync(path.join(ROOT, `data/cartographia/packs/${ACTIVE_CARTO_PACK}/manifest.json`), "utf8")
);
const EXPECTED_PACK_BYTES = Object.values(ACTIVE_CARTO_MANIFEST.files).reduce((s, m) => s + m.bytes, 0);
const EXPECTED_PMTILES_BYTES = ACTIVE_CARTO_MANIFEST.files["base.pmtiles"].bytes;

const results = [];
function record(name, pass, detail = null) {
  results.push({ name, pass, detail });
  console.log((pass ? "PASS " : "FAIL ") + name);
}

const sha256 = (buf) => crypto.createHash("sha256").update(buf).digest("hex");
const read = (rel) => fs.readFileSync(path.join(ROOT, rel));

// --- PART 1: Static build checks ---
try {
  const jsFiles = [
    "js/app.js",
    "js/cartographia.js",
    "js/cartographia-worker.js",
    "js/pathfinder.js",
    "js/pathfinder-worker.js",
    "js/support.js",
    "js/install.js",
    "js/i18n.js",
    "sw.js",
    "scripts/build-public.mjs",
  ];
  for (const f of jsFiles) {
    execFileSync(process.execPath, ["--check", path.join(ROOT, f)], { stdio: "pipe" });
  }
  record("static: JS syntax checks (10 files)", true);
} catch (err) {
  record("static: JS syntax checks (10 files)", false, err.message);
}

if (!fs.existsSync(path.join(ROOT, ".git"))) {
  record("static: git diff --check (skipped in non-git isolated copy)", true, { gitAbsent: true });
} else {
  try {
    execFileSync("git", ["diff", "--check"], { cwd: ROOT, stdio: "pipe" });
    record("static: git diff --check", true);
  } catch (err) {
    record("static: git diff --check", false, err.message);
  }
}

try {
  const manifest = JSON.parse(read("assets-manifest.json").toString("utf8"));
  let bad = 0;
  for (const entry of manifest.files) {
    const buf = read(entry.path);
    if (buf.length !== entry.bytes || sha256(buf) !== entry.sha256) bad++;
  }
  record(`static: 87-file assets-manifest.json Build ${BUILD} & SHA-256`, manifest.build === BUILD && manifest.files.length === 87 && bad === 0, {
    build: manifest.build,
    files: manifest.files.length,
    bad,
  });
} catch (err) {
  record(`static: 78-file assets-manifest.json Build ${BUILD} & SHA-256`, false, err.message);
}

try {
  const current = JSON.parse(read("data/cartographia/current.json").toString("utf8"));
  const packManifest = JSON.parse(read(`data/cartographia/packs/${current.packId}/manifest.json`).toString("utf8"));
  let bad = 0;
  for (const [name, meta] of Object.entries(packManifest.files)) {
    const buf = read(`data/cartographia/packs/${current.packId}/${name}`);
    if (buf.length !== meta.bytes || sha256(buf) !== meta.sha256) bad++;
  }
  record(`static: ${ACTIVE_CARTO_PACK} 10-file SHA-256 integrity`, current.packId === ACTIVE_CARTO_PACK && bad === 0, {
    packId: current.packId,
    files: Object.keys(packManifest.files).length,
    bad,
  });
} catch (err) {
  record(`static: ${ACTIVE_CARTO_PACK} 10-file SHA-256 integrity`, false, err.message);
}

try {
  const html = read("index.html").toString("utf8");
  const scripts = [...html.matchAll(/<script[^>]+src="([^"]+)"/g)].map((m) => m[1]);
  const expected = `./js/region-registry.js?v=${BUILD},./js/app.js?v=${BUILD},./js/cartographia.js?v=${BUILD},./js/pathfinder.js?v=${BUILD},./js/support.js?v=${BUILD},./js/install.js?v=${BUILD},./js/i18n.js?v=${BUILD}`;
  const hasAvSetting = /id="avalanche-setting"/.test(html);
  const hasOsmAttrib = /id="osm-attrib"/.test(html);
  const hasCartoLabels = /id="carto-labels"/.test(html);
  record(
    `static: index.html script order, Build ${BUILD} URLs & avalanche UI removal`,
    scripts.join(",") === expected && !hasAvSetting && hasOsmAttrib && hasCartoLabels,
    { scripts, hasAvSetting, hasOsmAttrib, hasCartoLabels }
  );
} catch (err) {
  record(`static: index.html script order, Build ${BUILD} URLs & avalanche UI removal`, false, err.message);
}

// --- PART 2: Real sw.js Node VM Checks ---
const ORIGIN = "https://alatau.example.test";
function createSwEnv(fetchImpl) {
  const store = new Map();
  const makeCache = (name) => {
    if (!store.has(name)) store.set(name, new Map());
    const map = store.get(name);
    return {
      async match(req) {
        const key = typeof req === "string" ? req : req.url;
        const val = map.get(key);
        return val ? val.clone() : undefined;
      },
      async put(req, res) {
        const key = typeof req === "string" ? req : req.url;
        const buf = await res.arrayBuffer();
        map.set(key, new Response(buf, { status: res.status, statusText: res.statusText, headers: res.headers }));
      },
      async delete(req) {
        const key = typeof req === "string" ? req : req.url;
        return map.delete(key);
      },
      async keys() {
        return [...map.keys()].map((u) => new Request(u));
      },
    };
  };
  const caches = {
    async open(name) { return makeCache(name); },
    async delete(name) { return store.delete(name); },
    async keys() { return [...store.keys()]; },
  };
  const listeners = new Map();
  let storageAccess = 0;
  const selfObj = {
    location: new URL(ORIGIN + "/sw.js"),
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    skipWaiting: async () => {},
    clients: {
      claim: async () => {},
      matchAll: async () => [],
    },
  };
  const context = {
    self: selfObj,
    caches,
    fetch: fetchImpl,
    Request,
    Response,
    Headers,
    URL,
    TextDecoder,
    TextEncoder,
    AbortController,
    crypto: globalThis.crypto,
    setTimeout,
    clearTimeout,
    get localStorage() { storageAccess++; throw new Error("SW touched localStorage"); },
    get indexedDB() { storageAccess++; throw new Error("SW touched indexedDB"); },
  };
  vm.createContext(context);
  vm.runInContext(read("sw.js").toString("utf8"), context);

  async function dispatch(type, ev = {}) {
    const waits = [];
    ev.waitUntil = (p) => waits.push(p);
    for (const fn of listeners.get(type) || []) fn(ev);
    if (type === "activate" && waits.length > 0) await waits[0];
    else await Promise.all(waits);
  }
  async function rpc(msg) {
    return new Promise(async (resolve) => {
      const waits = [];
      const ev = {
        data: { ...msg, requestId: "req-" + Math.random() },
        source: { postMessage: (res) => resolve(res) },
        waitUntil: (p) => waits.push(p),
      };
      for (const fn of listeners.get("message") || []) fn(ev);
      await Promise.all(waits);
    });
  }
  async function fetchEvent(url, headersObj = {}) {
    let respPromise = null;
    const req = new Request(url, { headers: headersObj });
    const ev = {
      request: req,
      waitUntil: () => {},
      respondWith: (p) => { respPromise = p; },
    };
    for (const fn of listeners.get("fetch") || []) fn(ev);
    return respPromise ? await respPromise : null;
  }
  return { store, dispatch, rpc, fetchEvent, getStorageAccess: () => storageAccess };
}

let tamperPmtiles = false;
const mimeFor = (p) =>
  p.endsWith(".html") ? "text/html; charset=utf-8" :
  p.endsWith(".css") ? "text/css; charset=utf-8" :
  p.endsWith(".js") ? "application/javascript; charset=utf-8" :
  p.endsWith(".json") ? "application/json; charset=utf-8" :
  p.endsWith(".webp") ? "image/webp" :
  p.endsWith(".gif") ? "image/gif" :
  p.endsWith(".png") ? "image/png" :
  p.endsWith(".svg") ? "image/svg+xml" :
  p.endsWith(".woff2") ? "font/woff2" :
  p.endsWith(".bin") ? "application/octet-stream" :
  p.endsWith(".pmtiles") ? "application/vnd.pmtiles" :
  p.endsWith(".txt") ? "text/plain; charset=utf-8" : "application/octet-stream";

const swFetch = async (input) => {
  const rawUrl = typeof input === "string" ? input : input.url;
  const u = new URL(rawUrl, ORIGIN);
  let rel = u.pathname.replace(/^\//, "");
  if (!rel) rel = "index.html";
  const abs = path.join(ROOT, rel);
  if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) {
    return new Response("Not found", { status: 404 });
  }
  let buf = fs.readFileSync(abs);
  if (tamperPmtiles && rel.endsWith("base.pmtiles")) {
    buf = Buffer.from(buf);
    buf[0] ^= 0xff;
  }
  const res = new Response(buf, {
    status: 200,
    headers: { "Content-Type": mimeFor(rel) },
  });
  Object.defineProperty(res, "type", { value: "basic" });
  return res;
};

const env = createSwEnv(swFetch);
await env.dispatch("install");
const shellKeys = [...env.store.keys()];
record(`sw: Build ${BUILD} install populates atlas-shell-v${BUILD} without stage`, shellKeys.includes(`atlas-shell-v${BUILD}`) && !shellKeys.includes(`atlas-shell-stage-v${BUILD}`), shellKeys);

// Seed legacy caches, including the immediately previous build generation
await (await env.store.set("map-v13", new Map()));
await (await env.store.set("atlas-assets-v14", new Map()));
await (await env.store.set("atlas-shell-v15", new Map()));
await (await env.store.set("atlas-assets-v15-g1", new Map()));
await (await env.store.set("avalanche-v1", new Map()));
await env.dispatch("activate");
const offlineRes = await env.rpc({ type: "atlas:verify-offline" });
const afterKeys = [...env.store.keys()];
record(
  "sw: 78-file mandatory pack verified & legacy v13/v14/v15/avalanche-v1 purged",
  offlineRes.ready === true && offlineRes.build === BUILD &&
    !afterKeys.includes("map-v13") && !afterKeys.includes("atlas-assets-v14") &&
    !afterKeys.includes("atlas-shell-v15") && !afterKeys.includes("atlas-assets-v15-g1") &&
    !afterKeys.includes("avalanche-v1"),
  { activeCache: offlineRes.activeCache, afterKeys }
);

const c2Dl = await env.rpc({ type: "atlas:c2-download" });
record(
  "sw: optional Cartographia pack atomic install & SHA-256 verify",
  c2Dl.ready === true && c2Dl.packId === ACTIVE_CARTO_PACK && c2Dl.bytes === EXPECTED_PACK_BYTES,
  c2Dl
);

// Range 206 offline synthesis
const rangeRes = await env.fetchEvent(ORIGIN + `/data/cartographia/packs/${ACTIVE_CARTO_PACK}/base.pmtiles`, { Range: "bytes=0-126" });
const rangeBuf = rangeRes ? new Uint8Array(await rangeRes.arrayBuffer()) : new Uint8Array(0);
record(
  "sw: offline HTTP 206 Partial Content Range synthesis from Cache API",
  rangeRes && rangeRes.status === 206 && rangeBuf.byteLength === 127 && rangeRes.headers.get("Content-Range") === `bytes 0-126/${EXPECTED_PMTILES_BYTES}`,
  { status: rangeRes?.status, len: rangeBuf.byteLength, contentRange: rangeRes?.headers.get("Content-Range") }
);

// Tampered 1-byte rejection preserves prior active pack
tamperPmtiles = true;
const badDl = await env.rpc({ type: "atlas:c2-download" });
tamperPmtiles = false;
const statusAfterBad = await env.rpc({ type: "atlas:c2-status" });
record(
  "sw: 1-byte tampered base.pmtiles rejected & prior active pack preserved",
  badDl.status === "error" && statusAfterBad.ready === true && statusAfterBad.packId === ACTIVE_CARTO_PACK,
  { badDl, statusAfterBad }
);

// Eviction detection
const packMap = env.store.get(`atlas-c2-v1-${ACTIVE_CARTO_PACK}`);
packMap.delete(ORIGIN + `/data/cartographia/packs/${ACTIVE_CARTO_PACK}/base.pmtiles`);
const statusEvicted = await env.rpc({ type: "atlas:c2-status" });
record("sw: cache eviction detected (ready=false, status=evicted)", statusEvicted.ready === false && statusEvicted.status === "evicted", statusEvicted);

// Delete optional pack cleanly without touching core 78-file pack
await env.rpc({ type: "atlas:c2-download" });
const delRes = await env.rpc({ type: "atlas:c2-delete" });
const coreAfterDel = await env.rpc({ type: "atlas:offline-status" });
record(
  "sw: atlas:c2-delete removes optional pack while preserving 78-file core pack",
  delRes.ready === false && coreAfterDel.ready === true && env.getStorageAccess() === 0,
  { delRes, coreAfterDel, storageAccess: env.getStorageAccess() }
);

const total = results.length;
const passed = results.filter((r) => r.pass).length;
const summary = { build: BUILD, total, passed, allPassed: passed === total, results };
fs.writeFileSync(path.join(EVIDENCE, "build15-static-sw.json"), JSON.stringify(summary, null, 2));
console.log(JSON.stringify({ build: BUILD, total, passed, allPassed: summary.allPassed, evidence: EVIDENCE }));
if (!summary.allPassed) process.exitCode = 1;
