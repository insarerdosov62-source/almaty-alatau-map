/* Deterministic Service Worker harness: runs the real sw.js in Node VM with an
   in-memory CacheStorage and controllable HTTP responses. No production deps. */
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import crypto from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";

const ROOT = path.resolve(import.meta.dirname, "..");
const RESULTS_DIR = process.env.SW_NODE_RESULTS_DIR ? path.resolve(process.env.SW_NODE_RESULTS_DIR) : null;
const ORIGIN = "http://127.0.0.1:4173";
const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, "assets-manifest.json"), "utf8"));
const BUILD = (/const\s+BUILD\s*=\s*"([^"]+)"/.exec(fs.readFileSync(path.join(ROOT, "sw.js"), "utf8")) || [])[1] || manifest.build;
const results = { environment: { node: process.version, origin: ORIGIN }, checks: [] };
let failPath = null;
let corruptPath = null;
let hangPath = null;
let offlineAll = false;
let failOnce = false;

const MIME = {
  ".json": "application/json", ".webp": "image/webp", ".png": "image/png",
  ".gif": "image/gif", ".woff2": "font/woff2", ".bin": "application/octet-stream",
  ".gz": "application/gzip", ".txt": "text/plain",
  ".js": "text/javascript", ".css": "text/css", ".html": "text/html; charset=utf-8",
  ".svg": "image/svg+xml", ".geojson": "application/geo+json"
};
function urlOf(input) {
  return typeof input === "string" ? new URL(input, ORIGIN).href : input.url;
}
function contentType(file) {
  const clean = file.split("?")[0];
  return MIME[path.extname(clean).toLowerCase()] || "application/octet-stream";
}
function basic(body, init) {
  const response = new Response(body, init);
  Object.defineProperty(response, "type", { value: "basic" });
  return response;
}
function fileBody(url) {
  const parsed = new URL(urlOf(url), ORIGIN);
  const clean = decodeURIComponent(parsed.pathname).replace(/^\//, "");
  return fs.readFileSync(path.join(ROOT, clean || "index.html"));
}
function fakeFetch(input, init = {}) {
  const url = urlOf(input);
  const parsed = new URL(url, ORIGIN);
  if (offlineAll) {
    return Promise.reject(new Error("offline"));
  }
  if (hangPath && parsed.pathname.includes(hangPath)) {
    return new Promise((_, reject) => {
      if (init.signal) init.signal.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
    });
  }
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      if (init.signal) init.signal.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
      const body = fileBody(url);
      const isAsset = parsed.pathname.includes("/assets/");
      if (isAsset && failPath && parsed.pathname.includes(failPath) && failOnce) {
        failOnce = false;
        reject(new Error("injected network failure: " + failPath));
        return;
      }
      if (isAsset && corruptPath && parsed.pathname.includes(corruptPath)) {
        resolve(basic(new Uint8Array([1, 2, 3]), {
          status: 200, headers: { "Content-Type": contentType(parsed.pathname) }
        }));
        return;
      }
      resolve(basic(body, { status: 200, headers: { "Content-Type": contentType(parsed.pathname) } }));
    }, 0);
    if (init.signal) init.signal.addEventListener("abort", () => { clearTimeout(timer); reject(new Error("aborted")); }, { once: true });
  });
}

class MemoryCache {
  constructor(name) { this.name = name; this.entries = new Map(); }
  async match(request) {
    const found = this.entries.get(urlOf(request));
    return found ? found.clone() : undefined;
  }
  async put(request, response) { this.entries.set(urlOf(request), response.clone()); }
  async delete(request) { return this.entries.delete(urlOf(request)); }
  async keys() { return [...this.entries.keys()].map((url) => new Request(url)); }
}
class MemoryCaches {
  constructor() { this.map = new Map(); }
  async open(name) {
    if (!this.map.has(name)) this.map.set(name, new MemoryCache(name));
    return this.map.get(name);
  }
  async keys() { return [...this.map.keys()]; }
  async delete(name) { return this.map.delete(name); }
}
const caches = new MemoryCaches();
const clients = { matchAll: async () => [] };
const pending = [];
const messages = [];
const sandbox = {
  self: {
    location: { href: ORIGIN + "/sw.js", origin: ORIGIN },
    addEventListener(type, handler) { (this.listeners[type] ||= []).push(handler); },
    listeners: {},
    skipWaiting: async () => {},
    clients
  },
  caches, fetch: fakeFetch, crypto: { subtle: crypto.webcrypto.subtle },
  Request, Response, Headers, AbortController, URL, TextDecoder, TextEncoder,
  setTimeout, clearTimeout, console, Error, JSON, Date, Number, String, Array, Set, Object, Promise
};
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(path.join(ROOT, "sw.js"), "utf8"), sandbox, { filename: "sw.js" });

async function dispatch(type, data = {}) {
  const handlers = sandbox.self.listeners[type] || [];
  for (const handler of handlers) {
    const event = {
      data,
      request: data.request,
      source: { postMessage: (message) => messages.push(message) },
      waitUntil(promise) { pending.push(promise); },
      respondWith(promise) { pending.push(promise); }
    };
    handler(event);
  }
  await drain();
}
async function drain() {
  for (let i = 0; i < 12; i++) {
    const batch = pending.splice(0);
    if (!batch.length) return;
    await Promise.allSettled(batch);
    await delay(0);
  }
}
async function waitFor(predicate, timeout = 8000) {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    await dispatch("message", { type: "atlas:offline-status" });
    const status = messages.filter((m) => m && m.type === "atlas:offline-status").at(-1);
    if (status && predicate(status)) return status;
    await delay(50);
  }
  throw new Error("timeout waiting for offline status: " + JSON.stringify(statusOf()));
}
function record(name, pass, detail) {
  results.checks.push({ name, pass, detail });
}
function statusOf() {
  return messages.filter((m) => m && m.type === "atlas:offline-status").at(-1);
}

// Seed an old cache generation as if a legacy browser profile were upgraded.
const old = await caches.open("map-v13");
await old.put(ORIGIN + "/index.html", new Response("legacy"));
const prevBuild = String(Math.max(14, Number(BUILD) - 1));
const legacy = await caches.open("atlas-assets-v" + prevBuild);
await legacy.put(new URL("./offline-ready?v=" + prevBuild, ORIGIN).href, new Response("{}"));

await dispatch("install");
const shellNames = await caches.keys();
record("install populates shell without leaving stage", shellNames.includes("atlas-shell-v" + BUILD) && !shellNames.includes("atlas-shell-stage-v" + BUILD), { build: BUILD, cacheKeys: shellNames });

failPath = "assets/peaks/koktobe.webp";
failOnce = true;
await dispatch("message", { type: "atlas:prepare-offline" });
const failed = await waitFor((s) => s.status === "error");
record("interrupted pack reports error and keeps old generation", failed.status === "error" && failed.ready === false && (await caches.keys()).includes("map-v13"), {
  status: failed.status, ready: failed.ready, error: failed.error,
  cacheKeys: await caches.keys()
});

failPath = null;
await dispatch("message", { type: "atlas:retry-offline" });
const ready = await waitFor((s) => s.status === "ready" && s.ready === true);
const activeCache = await caches.open(ready.activeCache);
record("retry verifies all files and removes old generations", ready.ready && ready.files === manifest.files.length &&
  (await activeCache.keys()).length === manifest.files.length + 1 &&
  !(await caches.keys()).includes("map-v13") && !(await caches.keys()).includes("atlas-assets-v" + prevBuild), {
    ready: ready.ready, files: ready.files, activeCache: ready.activeCache, cacheKeys: await caches.keys()
  });

// A failed rebuild must not contradict an already verified cache.
failPath = "assets/peaks/koktobe.webp";
failOnce = true;
await dispatch("message", { type: "atlas:verify-offline" });
const stillReady = await waitFor((s) => s.status === "error");
record("failed rebuild preserves ready=true", stillReady.ready === true && stillReady.status === "error", {
  status: stillReady.status, ready: stillReady.ready, error: stillReady.error
});

// Corrupt bytes served with HTTP 200 must be rejected by SHA-256 verification.
failPath = null;
failOnce = false;
corruptPath = "assets/peaks/kz-46.webp";
await dispatch("message", { type: "atlas:retry-offline" });
const corrupt = await waitFor((s) => s.status === "error");
record("corrupt HTTP 200 asset is rejected", corrupt.status === "error" &&
  (/SHA-256|Неверный размер/.test(String(corrupt.error))), {
  error: corrupt.error
});
corruptPath = null;
await dispatch("message", { type: "atlas:retry-offline" });
await waitFor((s) => s.status === "ready" && s.ready === true);

// A hung request is bounded by the worker timeout; previous cache remains ready.
hangPath = "assets-manifest.json";
const timeoutStart = Date.now();
await dispatch("message", { type: "atlas:verify-offline" });
const timedOut = await waitFor((s) => s.status === "error", 20000);
record("hung manifest is bounded by timeout", timedOut.status === "error" && timedOut.ready === true &&
  Date.now() - timeoutStart >= 14000 && Date.now() - timeoutStart < 20000, {
    elapsedMs: Date.now() - timeoutStart, error: timedOut.error
  });
async function dispatchFetch(request) {
  let out = null;
  for (const handler of sandbox.self.listeners.fetch || []) {
    handler({
      request,
      waitUntil(promise) { pending.push(promise); },
      respondWith(promise) { out = promise; }
    });
  }
  const res = out ? await out : undefined;
  await drain();
  return res;
}
hangPath = null;

// Non-default region cartridge caching (with .pmtiles served as application/octet-stream) + offline Range 206.
const kolsayMan = JSON.parse(fs.readFileSync(path.join(ROOT, "regions/kolsay-kaindy/manifest.json"), "utf8"));
const kolsayPmt = kolsayMan.files.find((f) => f.path.endsWith("base.pmtiles"));
const kolsayCur = kolsayMan.files.find((f) => f.path.endsWith("cartographia/current.json"));
await dispatch("message", { type: "atlas:region-download", regionId: "kolsay-kaindy", requestId: "reg-dl-1" });
const regDl = messages.filter((m) => m && m.requestId === "reg-dl-1").at(-1);
record("non-default region caches cleanly with octet-stream pmtiles", Boolean(regDl && regDl.ready === true && regDl.status === "ready" && regDl.files === kolsayMan.files.length && regDl.bytes === kolsayMan.totalBytes), {
  status: regDl?.status, ready: regDl?.ready, files: regDl?.files, bytes: regDl?.bytes, error: regDl?.error
});

offlineAll = true;
const rangeRes = await dispatchFetch(new Request(ORIGIN + "/" + kolsayPmt.path, { headers: { Range: "bytes=0-126" } }));
const rangeBytes = rangeRes ? new Uint8Array(await rangeRes.arrayBuffer()) : new Uint8Array(0);
const magicOk = rangeBytes.length === 127 && new TextDecoder().decode(rangeBytes.subarray(0, 7)) === "PMTiles" && rangeBytes[7] === 3;
record("offline Range request serves 206 from cached region pmtiles", Boolean(rangeRes && rangeRes.status === 206 && rangeRes.headers.get("Content-Range") === `bytes 0-126/${kolsayPmt.bytes}` && magicOk), {
  status: rangeRes?.status, contentRange: rangeRes?.headers?.get("Content-Range"), len: rangeBytes.length, contentType: rangeRes?.headers?.get("Content-Type"), magicOk
});

const curRes = await dispatchFetch(new Request(ORIGIN + "/" + kolsayCur.path));
const curOk = Boolean(curRes && curRes.status === 200 && JSON.parse(await curRes.text()).packId);
record("offline unversioned region current.json hits region cache", curOk, { status: curRes?.status });
offlineAll = false;

// Build-mismatch check: stale region cache must report status="outdated" / ready=false and must not serve offline.
const staleMetaCache = await caches.open("atlas-region-meta");
const staleMapUrl = ORIGIN + "/region-registry-state.json";
const curMapRes = await staleMetaCache.match(staleMapUrl);
const staleMap = curMapRes ? await curMapRes.json() : {};
if (staleMap["kolsay-kaindy"]) staleMap["kolsay-kaindy"].build = "0";
await staleMetaCache.put(staleMapUrl, new Response(JSON.stringify(staleMap), { headers: { "Content-Type": "application/json" } }));
const staleRegCache = await caches.open("atlas-region-kolsay-kaindy");
const staleReadyUrl = ORIGIN + "/region-ready/kolsay-kaindy";
const curReadyRes = await staleRegCache.match(staleReadyUrl);
const staleReady = curReadyRes ? await curReadyRes.json() : {};
staleReady.build = "0";
await staleRegCache.put(staleReadyUrl, new Response(JSON.stringify(staleReady), { headers: { "Content-Type": "application/json" } }));
await dispatch("message", { type: "atlas:region-status", regionId: "kolsay-kaindy", requestId: "reg-stale-1" });
const regStale = messages.filter((m) => m && m.requestId === "reg-stale-1").at(-1);
offlineAll = true;
const staleFetch = await dispatchFetch(new Request(ORIGIN + "/" + kolsayCur.path));
offlineAll = false;
record("stale region cartridge reports outdated and is skipped offline", Boolean(regStale && regStale.status === "outdated" && regStale.ready === false && regStale.build === "0" && (!staleFetch || staleFetch.status !== 200)), {
  status: regStale?.status, ready: regStale?.ready, build: regStale?.build, fetchStatus: staleFetch?.status
});

await dispatch("message", { type: "atlas:region-delete", regionId: "kolsay-kaindy", requestId: "reg-del-1" });
const regDel = messages.filter((m) => m && m.requestId === "reg-del-1").at(-1);
const coreAfterDel = await waitFor((s) => s.ready === true && s.activeCache);
record("deleting non-default region keeps core offline cache intact", Boolean(regDel && regDel.ready === false && coreAfterDel.ready === true), {
  regReady: regDel?.ready, coreReady: coreAfterDel.ready, activeCache: coreAfterDel.activeCache
});

// Cross-region manifest poisoning guard: manifest for kolsay-kaindy referencing another region path must be rejected.
await dispatch("message", {
  type: "atlas:region-download",
  regionId: "kolsay-kaindy",
  manifestUrl: ORIGIN + "/regions/khan-tengri/manifest.json",
  requestId: "reg-cross-1"
});
const regCross = messages.filter((m) => m && m.requestId === "reg-cross-1").at(-1);
record("region download rejects cross-region manifestUrl", Boolean(regCross && regCross.ready === false && regCross.status === "error"), {
  status: regCross?.status, ready: regCross?.ready, error: regCross?.error
});

// Offline GPS routing test using cached graph.pf1 + heights.bin via SW (offlineAll = true, zero network).
await dispatch("message", { type: "atlas:pf-download", requestId: "pf-dl-1" });
const pfDl = messages.filter((m) => m && m.requestId === "pf-dl-1").at(-1);
record("pathfinder pack downloads cleanly for offline GPS routing", Boolean(pfDl && pfDl.ready === true && pfDl.status === "ready"), {
  status: pfDl?.status, ready: pfDl?.ready, packId: pfDl?.packId, bytes: pfDl?.bytes, error: pfDl?.error
});

if (pfDl && pfDl.ready === true) {
  offlineAll = true;
  sandbox.self.navigator = { onLine: false };
  const pfCurRes = await dispatchFetch(new Request(ORIGIN + "/data/pathfinder/current.json"));
  const pfCur = JSON.parse(await pfCurRes.text());
  const pfBase = ORIGIN + "/data/pathfinder/packs/" + encodeURIComponent(pfCur.packId) + "/";
  const pfManRes = await dispatchFetch(new Request(pfBase + "manifest.json"));
  const pfMan = JSON.parse(await pfManRes.text());

  const workerReplies = [];
  const workerSandbox = {
    self: {
      location: { href: ORIGIN + "/js/pathfinder-worker.js", origin: ORIGIN },
      crypto: { subtle: crypto.webcrypto.subtle },
      navigator: { onLine: false },
      listeners: {},
      addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); },
      postMessage(msg) { workerReplies.push(msg); }
    },
    globalThis: null,
    importScripts() {},
    fetch: (url, opts) => dispatchFetch(new Request(url, opts)),
    crypto: { subtle: crypto.webcrypto.subtle },
    Request, Response, Headers, AbortController, URL, TextDecoder, TextEncoder,
    DataView, Uint8Array, Uint16Array, Uint32Array, Int32Array, Float32Array, Float64Array,
    Map, Set, Array, Object, Number, String, Boolean, Math, JSON, Error, Promise, Date,
    setTimeout, clearTimeout, console
  };
  workerSandbox.globalThis = workerSandbox;
  vm.createContext(workerSandbox);
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/region-registry.js"), "utf8"), workerSandbox, { filename: "region-registry.js" });
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/pathfinder-worker.js"), "utf8"), workerSandbox, { filename: "pathfinder-worker.js" });

  const reg = workerSandbox.__alatauRegionRegistry.getActiveRegion();
  const callPfWorker = async (msg) => {
    const startLen = workerReplies.length;
    for (const h of workerSandbox.self.listeners.message || []) {
      await h({ data: msg });
    }
    const started = Date.now();
    while (workerReplies.length === startLen && Date.now() - started < 15000) {
      await delay(10);
    }
    return workerReplies[workerReplies.length - 1];
  };

  const initRep = await callPfWorker({
    id: 1,
    type: "init",
    packId: pfCur.packId,
    baseUrl: pfBase,
    heightsUrl: ORIGIN + "/assets/heights.bin",
    region: { west: reg.bounds.west, east: reg.bounds.east, south: reg.bounds.south, north: reg.bounds.north, base: reg.base, nx21: reg.dem.nx21, ny21: reg.dem.ny21 },
    manifest: pfMan
  });

  // Arbitrary off-trail GPS coordinate (~250 m off Medeu trailhead) -> Shymbulak area
  const gpsStartLon = 77.0589289 + 0.0022;
  const gpsStartLat = 43.1593706 + 0.0018;
  const gpsTargetLon = 77.0804953;
  const gpsTargetLat = 43.1284842;
  const solveRep = await callPfWorker({
    id: 2,
    type: "solveDynamic",
    startLon: gpsStartLon,
    startLat: gpsStartLat,
    targetLon: gpsTargetLon,
    targetLat: gpsTargetLat,
    maxStartSnapM: 1000
  });
  const coordsMatchStart = Boolean(
    solveRep && solveRep.coords && solveRep.coords.length >= 4 &&
    Math.abs(solveRep.coords[0] - gpsStartLon) < 1e-5 &&
    Math.abs(solveRep.coords[1] - gpsStartLat) < 1e-5
  );
  record("offline GPS route solves locally from cached graph.pf1 with off-trail approach", Boolean(
    initRep && initRep.ok && solveRep && solveRep.ok && solveRep.found === true &&
    solveRep.lenM > 200 && solveRep.profile && solveRep.profile.length >= 2 &&
    solveRep.startOffTrail === true && solveRep.startOffTrailMeters > 5 &&
    solveRep.startOffTrailCount === 1 && coordsMatchStart
  ), {
    initOk: initRep?.ok, found: solveRep?.found, reason: solveRep?.reason,
    lenM: solveRep?.lenM, startOffTrailMeters: solveRep?.startOffTrailMeters,
    startOffTrailCount: solveRep?.startOffTrailCount, profileLen: solveRep?.profile?.length,
    coordsMatchStart, error: solveRep?.error
  });
  delete sandbox.self.navigator;
  offlineAll = false;
}

// Turn-by-Turn navigation unit tests: route progress, nearest maneuver, and off-route detector.
{
  const navSandbox = {
    window: null,
    globalThis: null,
    navigator: { onLine: false },
    location: { origin: ORIGIN, href: ORIGIN + "/" },
    document: {
      documentElement: { lang: "ru" },
      baseURI: ORIGIN + "/",
      readyState: "complete",
      hidden: false,
      addEventListener() {},
      getElementById() { return null; },
      querySelector() { return null; }
    },
    CustomEvent: class CustomEvent { constructor(t, o) { this.type = t; this.detail = o?.detail; } },
    URL, TextDecoder, TextEncoder, Map, Set, Array, Object, Number, String, Boolean, Math, JSON, Error, Promise, Date,
    Float32Array, Float64Array, Uint8Array, Uint16Array, Uint32Array, Int32Array,
    setTimeout, clearTimeout, setInterval, clearInterval, console
  };
  navSandbox.window = navSandbox;
  navSandbox.globalThis = navSandbox;
  vm.createContext(navSandbox);
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/region-registry.js"), "utf8"), navSandbox, { filename: "region-registry.js" });
  vm.runInContext(fs.readFileSync(path.join(ROOT, "js/pathfinder.js"), "utf8"), navSandbox, { filename: "pathfinder.js" });

  const nm = navSandbox.__alatauPathfinder?.navMath;
  // Synthetic mountain route: ~200m North -> 90° Right (~200m East) -> 135° Sharp Left (~200m NW)
  const baseLat = 43.1400;
  const baseLon = 77.0600;
  const dLat100 = 100 / 111195;
  const dLon100 = 100 / (111320 * Math.cos((baseLat * Math.PI) / 180));
  const testCoords = [
    [baseLon, baseLat],
    [baseLon, baseLat + dLat100],
    [baseLon, baseLat + 2 * dLat100], // ~200m: 90° right turn (North -> East)
    [baseLon + dLon100, baseLat + 2 * dLat100],
    [baseLon + 2 * dLon100, baseLat + 2 * dLat100], // ~400m: 135° sharp-left turn (East -> NW)
    [baseLon + 2 * dLon100 - 0.7071 * dLon100, baseLat + 2 * dLat100 + 0.7071 * dLat100],
    [baseLon + 2 * dLon100 - 1.4142 * dLon100, baseLat + 2 * dLat100 + 1.4142 * dLat100] // ~600m finish
  ];
  const testProfile = [1800, 1850, 1900, 1950, 2000, 2050, 2100];
  const model = nm?.buildNavRouteModel(testCoords, testProfile, { totalGainM: 300 });

  const pStart = nm?.computeRouteProgress(model, testCoords[0][0], testCoords[0][1]);
  const pMid = nm?.computeRouteProgress(model, baseLon, baseLat + dLat100);
  const pEnd = nm?.computeRouteProgress(model, testCoords[6][0], testCoords[6][1]);
  const progressOk = Boolean(
    model &&
    Math.abs(model.totalLenM - 600) < 12 &&
    pStart && pStart.traveledM < 1 && Math.abs(pStart.remainingM - model.totalLenM) < 1 &&
    Math.abs(pStart.remainingGainM - 300) < 2 && pStart.offRoute === false &&
    pMid && Math.abs(pMid.traveledM - 100) < 3 && Math.abs(pMid.remainingM - 500) < 12 &&
    Math.abs(pMid.elevationM - 1850) < 5 && pMid.remainingGainM > 200 && pMid.remainingGainM < 280 &&
    pMid.remainingHours > 0 && pMid.progressFrac > 0.14 && pMid.progressFrac < 0.20 &&
    pEnd && pEnd.remainingM < 1 && pEnd.arrived === true && pEnd.progressFrac >= 0.99
  );
  record("navigation route progress calculates distance, remaining gain, elevation, and arrival", progressOk, {
    totalLenM: model?.totalLenM,
    pStart: pStart ? { traveledM: pStart.traveledM, remainingM: pStart.remainingM, remainingGainM: pStart.remainingGainM } : null,
    pMid: pMid ? { traveledM: pMid.traveledM, remainingM: pMid.remainingM, elevationM: pMid.elevationM, remainingGainM: pMid.remainingGainM, progressFrac: pMid.progressFrac } : null,
    pEnd: pEnd ? { remainingM: pEnd.remainingM, arrived: pEnd.arrived } : null
  });

  const mAt80 = nm?.findNextManeuver(model?.maneuvers, 80);
  const mAt250 = nm?.findNextManeuver(model?.maneuvers, 250);
  const mAt450 = nm?.findNextManeuver(model?.maneuvers, 450);
  const mAt590 = nm?.findNextManeuver(model?.maneuvers, model.totalLenM - 10);
  const maneuversOk = Boolean(
    model && Array.isArray(model.maneuvers) && model.maneuvers.length >= 3 &&
    mAt80 && mAt80.type === "right" && Math.abs(mAt80.distToManeuverM - 120) < 8 && mAt80.arrived === false &&
    mAt250 && mAt250.type === "sharp-left" && Math.abs(mAt250.distToManeuverM - 150) < 10 && mAt250.arrived === false &&
    mAt450 && mAt450.type === "finish" && Math.abs(mAt450.distToManeuverM - 150) < 12 && mAt450.arrived === false &&
    mAt590 && mAt590.type === "finish" && mAt590.arrived === true
  );
  record("navigation maneuver detector finds right, sharp-left, and finish turns locally", maneuversOk, {
    maneuvers: model?.maneuvers,
    mAt80, mAt250, mAt450, mAt590
  });

  // Off-route detector: 20m east of first N-S segment (on-route) vs 75m east (off-route > 50m)
  const pOn20 = nm?.computeRouteProgress(model, baseLon + 0.20 * dLon100, baseLat + 0.5 * dLat100);
  const pOff75 = nm?.computeRouteProgress(model, baseLon + 0.75 * dLon100, baseLat + 0.5 * dLat100);
  const offRouteOk = Boolean(
    pOn20 && pOn20.offRouteM > 15 && pOn20.offRouteM < 25 &&
    pOn20.offRoute === false && nm.isOffRoute(pOn20, 50) === false &&
    pOff75 && pOff75.offRouteM > 70 && pOff75.offRouteM < 80 &&
    pOff75.offRoute === true && nm.isOffRoute(pOff75, 50) === true
  );
  record("navigation off-route detector triggers accurately beyond 50 m threshold", offRouteOk, {
    pOn20: pOn20 ? { offRouteM: pOn20.offRouteM, offRoute: pOn20.offRoute } : null,
    pOff75: pOff75 ? { offRouteM: pOff75.offRouteM, offRoute: pOff75.offRoute } : null
  });
}

// Cross-origin HD satellite tiles (Esri World Imagery) must NOT be intercepted or cached by SW.
const esriTileUrl = "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/15/11990/23386";
const esriSwRes = await dispatchFetch(new Request(esriTileUrl, { method: "GET", mode: "cors" }));
let esriCachedCount = 0;
for (const cacheName of await caches.keys()) {
  const c = await caches.open(cacheName);
  for (const req of await c.keys()) {
    if (String(req.url || "").includes("arcgisonline.com")) esriCachedCount += 1;
  }
}
record(
  "cross-origin Esri World Imagery tiles bypass SW and are not cached",
  esriSwRes === undefined && esriCachedCount === 0,
  { intercepted: esriSwRes !== undefined, cachedCount: esriCachedCount }
);

// Cross-origin OpenFreeMap TileJSON & vector tiles must NOT be intercepted or cached by SW.
const ofmUrls = [
  "https://tiles.openfreemap.org/planet",
  "https://tiles.openfreemap.org/planet/20250101_001001_pt/10/731/378.pbf",
];
let ofmIntercepted = 0;
for (const u of ofmUrls) {
  const res = await dispatchFetch(new Request(u, { method: "GET", mode: "cors" }));
  if (res !== undefined) ofmIntercepted += 1;
}
let ofmCachedCount = 0;
for (const cacheName of await caches.keys()) {
  const c = await caches.open(cacheName);
  for (const req of await c.keys()) {
    if (String(req.url || "").includes("openfreemap.org")) ofmCachedCount += 1;
  }
}
record(
  "cross-origin OpenFreeMap vector tiles bypass SW and are not cached",
  ofmIntercepted === 0 && ofmCachedCount === 0,
  { intercepted: ofmIntercepted, cachedCount: ofmCachedCount }
);

// Cross-origin Waymarked Trails raster overlay must NOT be intercepted or cached by SW.
const wmtUrl = "https://tile.waymarkedtrails.org/hiking/10/731/378.png";
const wmtRes = await dispatchFetch(new Request(wmtUrl, { method: "GET", mode: "cors" }));
let wmtCachedCount = 0;
for (const cacheName of await caches.keys()) {
  const c = await caches.open(cacheName);
  for (const req of await c.keys()) {
    if (String(req.url || "").includes("waymarkedtrails.org")) wmtCachedCount += 1;
  }
}
record(
  "cross-origin Waymarked Trails overlay bypasses SW and is not cached",
  wmtRes === undefined && wmtCachedCount === 0,
  { intercepted: wmtRes !== undefined, cachedCount: wmtCachedCount }
);

results.summary = {
  total: results.checks.length,
  passed: results.checks.filter((check) => check.pass).length,
  allPassed: results.checks.every((check) => check.pass)
};
if (RESULTS_DIR) {
  fs.mkdirSync(RESULTS_DIR, { recursive: true });
  fs.writeFileSync(path.join(RESULTS_DIR, "sw-node-raw.json"), JSON.stringify(results, null, 2) + "\n");
}
console.log(JSON.stringify(results.summary));
for (const check of results.checks) console.log((check.pass ? "PASS " : "FAIL ") + check.name);
if (!results.summary.allPassed) process.exitCode = 1;
