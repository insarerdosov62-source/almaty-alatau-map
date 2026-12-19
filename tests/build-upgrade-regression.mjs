#!/usr/bin/env node
/* Build 17 -> Build 18 upgrade regression (Node VM, real sw.js).
   Proves that:
   - an old Build 17 shell/state is not treated as the current version;
   - a verified Build 18 install prunes the old v17 shell and core pack caches;
   - optional Cartographia (C2) and Pathfinder (PF) caches survive the core upgrade;
   - a failed Build 18 rebuild leaves the old v17 caches in place (no partial cleanup).
   No network, no browser, no writes outside a temp dir. */

import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import crypto from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";

const ROOT = path.resolve(import.meta.dirname, "..");
const ORIGIN = "https://alatau.example.test";
const BUILD = /const BUILD = "([^"]+)"/.exec(fs.readFileSync(path.join(ROOT, "sw.js"), "utf8"))[1];
const MANIFEST = JSON.parse(fs.readFileSync(path.join(ROOT, "assets-manifest.json"), "utf8"));
const results = [];
const record = (name, pass, detail) => {
  results.push({ name, pass, detail });
  console.log((pass ? "PASS " : "FAIL ") + name);
};

const CARTO_PACK = JSON.parse(fs.readFileSync(path.join(ROOT, "data/cartographia/current.json"), "utf8")).packId;
const PF_PACK = JSON.parse(fs.readFileSync(path.join(ROOT, "data/pathfinder/current.json"), "utf8")).packId;

if (BUILD !== "23" || MANIFEST.build !== "23") {
  record("contract: sw.js and assets-manifest.json are Build 23", false, { BUILD, manifestBuild: MANIFEST.build });
} else {
  record("contract: sw.js and assets-manifest.json are Build 23", true, { BUILD });
}

const MIME = {
  ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8", ".json": "application/json; charset=utf-8",
  ".webp": "image/webp", ".gif": "image/gif", ".png": "image/png",
  ".svg": "image/svg+xml", ".woff2": "font/woff2", ".bin": "application/octet-stream",
  ".pmtiles": "application/vnd.pmtiles", ".txt": "text/plain; charset=utf-8"
};
const urlOf = (input) => (typeof input === "string" ? new URL(input, ORIGIN).href : input.url);
const basic = (body, init) => {
  const response = new Response(body, init);
  Object.defineProperty(response, "type", { value: "basic" });
  return response;
};

class MemoryCache {
  constructor() { this.entries = new Map(); }
  async match(req) { const found = this.entries.get(urlOf(req)); return found ? found.clone() : undefined; }
  async put(req, res) { this.entries.set(urlOf(req), res.clone()); }
  async delete(req) { return this.entries.delete(urlOf(req)); }
  async keys() { return [...this.entries.keys()].map((url) => new Request(url)); }
}
class MemoryCaches {
  constructor() { this.map = new Map(); }
  async open(name) { if (!this.map.has(name)) this.map.set(name, new MemoryCache(name)); return this.map.get(name); }
  async keys() { return [...this.map.keys()]; }
  async delete(name) { return this.map.delete(name); }
}

function createEnv({ failPath = null } = {}) {
  const caches = new MemoryCaches();
  const listeners = new Map();
  const pending = [];
  const messages = [];
  const fetchImpl = async (input) => {
    const url = new URL(urlOf(input));
    let rel = decodeURIComponent(url.pathname).replace(/^\//, "");
    if (!rel) rel = "index.html";
    if (failPath && rel.includes(failPath)) throw new Error("injected failure: " + failPath);
    const abs = path.join(ROOT, rel);
    if (!abs.startsWith(ROOT) || !fs.existsSync(abs) || !fs.statSync(abs).isFile())
      return new Response("Not found", { status: 404 });
    return basic(fs.readFileSync(abs), { status: 200, headers: { "Content-Type": MIME[path.extname(abs)] || "application/octet-stream" } });
  };
  const sandbox = {
    self: {
      location: { href: ORIGIN + "/sw.js" },
      addEventListener(type, fn) { (listeners.get(type) || listeners.set(type, []).get(type)).push(fn); },
      skipWaiting: async () => {},
      clients: { claim: async () => {}, matchAll: async () => [] }
    },
    caches, fetch: fetchImpl,
    crypto: { subtle: crypto.webcrypto.subtle },
    Request, Response, Headers, AbortController, URL, TextDecoder, TextEncoder,
    // Do not keep Node alive for the 20 s activation fallback / retry timers.
    setTimeout: (fn, ms, ...args) => (ms >= 10000 ? 0 : setTimeout(fn, ms, ...args)),
    clearTimeout, console, Error, JSON, Date, Number, String, Array, Set, Object, Promise, Math
  };
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(ROOT, "sw.js"), "utf8"), sandbox, { filename: "sw.js" });
  async function drain() {
    for (let i = 0; i < 20; i++) {
      const batch = pending.splice(0);
      if (!batch.length) return;
      await Promise.allSettled(batch);
      await delay(0);
    }
  }
  async function dispatch(type, data = {}) {
    for (const fn of listeners.get(type) || []) {
      fn({
        data, request: data.request,
        source: { postMessage: (message) => messages.push(message) },
        waitUntil(promise) { pending.push(promise); },
        respondWith(promise) { pending.push(promise); }
      });
    }
    await drain();
  }
  async function rpc(message) {
    messages.length = 0;
    const requestId = "req-" + Math.random();
    await dispatch("message", { ...message, requestId });
    for (let i = 0; i < 1500; i++) {
      const reply = messages.find((value) => value && value.requestId === requestId);
      if (reply) return reply;
      await delay(10);
    }
    throw new Error("timeout waiting for " + message.type);
  }
  return { caches, dispatch, rpc, messages };
}

async function seedOldProfile(caches, fromBuild = "19") {
  const shell = await caches.open(`atlas-shell-v${fromBuild}`);
  await shell.put(ORIGIN + `/offline-state?v=${fromBuild}`, new Response(JSON.stringify({ ready: true, build: fromBuild, files: 78 }), { headers: { "Content-Type": "application/json" } }));
  await shell.put(ORIGIN + `/index.html?v=${fromBuild}`, new Response(`old build ${fromBuild} shell`));
  const assets = await caches.open(`atlas-assets-v${fromBuild}-g1`);
  await assets.put(ORIGIN + `/offline-ready?v=${fromBuild}`, new Response(JSON.stringify({ build: fromBuild, files: 78 }), { headers: { "Content-Type": "application/json" } }));
  const c2 = await caches.open(`atlas-c2-v1-${CARTO_PACK}`);
  await c2.put(ORIGIN + `/data/cartographia/packs/${CARTO_PACK}/base.pmtiles`, new Response("optional-pack"));
  const pf = await caches.open(`atlas-pf-v1-${PF_PACK}`);
  await pf.put(ORIGIN + `/data/pathfinder/packs/${PF_PACK}/routes-geom.pf1`, new Response("pf-pack"));
}

/* ---------- 1. Successful upgrades (Build 21 -> 23 and Build 22 -> 23) ---------- */
for (const fromBuild of ["21", "22"]) {
  try {
    const env = createEnv();
    await seedOldProfile(env.caches, fromBuild);
    const before = await env.rpc({ type: "atlas:offline-status" });
    record(`old Build ${fromBuild} state is not reported as current before the upgrade`, before.build === BUILD && before.ready === false, before);

    await env.dispatch("install");
    await env.dispatch("activate");
    const ready = await env.rpc({ type: "atlas:verify-offline" });
    const keys = await env.caches.keys();
    const shell = await env.caches.open(`atlas-shell-v${BUILD}`);
    const shellIndex = await shell.match(ORIGIN + `/index.html?v=${BUILD}`);
    const shellRec = await shell.match(ORIGIN + `/data/reconciliation/atlas-reconciliation.json?v=${BUILD}`);
    const oldShellGone = !keys.includes(`atlas-shell-v${fromBuild}`);
    const oldAssetsGone = !keys.includes(`atlas-assets-v${fromBuild}-g1`);
    const c2Kept = keys.includes(`atlas-c2-v1-${CARTO_PACK}`);
    const pfKept = keys.includes(`atlas-pf-v1-${PF_PACK}`);
    const active = new RegExp(`^atlas-assets-v${BUILD}-g\\d+$`).test(ready.activeCache || "");

    record(`verified upgrade (${fromBuild} -> ${BUILD}) reports Build ${BUILD} and active pack`, ready.ready === true && ready.build === BUILD && active, {
      ready: ready.ready, build: ready.build, activeCache: ready.activeCache, files: ready.files
    });
    record(`v${BUILD} shell (${fromBuild} -> ${BUILD}) contains canonical index and reconciliation`, !!shellIndex && !!shellRec, {
      shellIndex: !!shellIndex, reconciliation: !!shellRec
    });
    record(`v${fromBuild} shell and core pack caches are pruned after verified upgrade`, oldShellGone && oldAssetsGone, {
      cacheKeys: keys
    });
    record(`optional Cartographia & Pathfinder packs survive ${fromBuild} -> ${BUILD} upgrade`, c2Kept && pfKept, { cacheKeys: keys });
  } catch (error) {
    console.error(`upgrade (${fromBuild} -> ${BUILD}) failure:`, error && error.stack ? error.stack : error);
    record(`successful Build ${fromBuild} -> Build ${BUILD} upgrade`, false, String(error && error.stack ? error.stack : error));
  }
}

/* ---------- 2. Failed upgrade keeps the old caches ---------- */
try {
  const env = createEnv({ failPath: "assets/peaks/koktobe.webp" });
  await seedOldProfile(env.caches, "22");
  await env.dispatch("install");
  await env.dispatch("activate");
  const failed = await env.rpc({ type: "atlas:verify-offline" });
  const keys = await env.caches.keys();
  record(`failed Build ${BUILD} rebuild keeps the old v22 caches (no partial cleanup)`,
    failed.status === "error" && keys.includes("atlas-shell-v22") && keys.includes("atlas-assets-v22-g1") && keys.includes(`atlas-c2-v1-${CARTO_PACK}`) && keys.includes(`atlas-pf-v1-${PF_PACK}`),
    { status: failed.status, error: failed.error, cacheKeys: keys });
} catch (error) {
  console.error("failed-rebuild check error: " + (error && error.stack ? error.stack : error));
  record(`failed Build ${BUILD} rebuild keeps the old v22 caches (no partial cleanup)`, false, String(error && error.stack ? error.stack : error));
}

const summary = { build: BUILD, total: results.length, passed: results.filter((r) => r.pass).length, allPassed: results.every((r) => r.pass) };
console.log(JSON.stringify(summary));
if (!summary.allPassed) process.exitCode = 1;
