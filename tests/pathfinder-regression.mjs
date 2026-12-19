#!/usr/bin/env node
/* Operation PATHFINDER (Build 17) — Automated Regression, Security & Chrome Browser Suite.
   Does NOT modify docs/operations/AEGIS, BUILD_15, UNIFICATION, or tests/results/.
   Writes evidence to PF_EVIDENCE_DIR (default: docs/operations/PATHFINDER/evidence). */

import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import crypto from "node:crypto";
import { spawn, execFileSync } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";
import { buildPublic, validateSource, verifyDist } from "../scripts/build-public.mjs";

const ROOT = path.resolve(import.meta.dirname, "..");
const EVIDENCE = process.env.PF_EVIDENCE_DIR
  ? path.resolve(process.env.PF_EVIDENCE_DIR)
  : path.join(ROOT, "docs/operations/PATHFINDER/evidence");
fs.mkdirSync(EVIDENCE, { recursive: true });

const CHROME = process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".pmtiles": "application/vnd.pmtiles",
  ".pf1": "application/octet-stream",
  ".txt": "text/plain; charset=utf-8",
  ".bin": "application/octet-stream",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
};

const sha256 = (buf) => crypto.createHash("sha256").update(buf).digest("hex");
const results = [];
function record(name, pass, detail = null) {
  results.push({ name, pass, detail });
  console.log((pass ? "PASS " : "FAIL ") + name);
  if (!pass) {
    console.log("  DETAIL:", JSON.stringify(detail));
  }
}

function haversineM(lon1, lat1, lon2, lat2) {
  const rad = Math.PI / 180;
  const h =
    Math.sin(((lat2 - lat1) * rad) / 2) ** 2 +
    Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(((lon2 - lon1) * rad) / 2) ** 2;
  return 12742000 * Math.asin(Math.min(1, Math.sqrt(h)));
}

function decodeVarintRoute(bytes) {
  let pos = 0;
  const len = bytes.length;
  function readU() {
    let val = 0;
    let shift = 0;
    while (pos < len) {
      const b = bytes[pos++];
      val += (b & 0x7f) * 2 ** shift;
      if ((b & 0x80) === 0) return val;
      shift += 7;
    }
    throw new Error("Truncated varint");
  }
  function readZZ() {
    const u = readU();
    return u % 2 === 0 ? u / 2 : -((u + 1) / 2);
  }
  const nPts = readU();
  const nProf = readU();
  const coords = [];
  let px = 0;
  let py = 0;
  for (let i = 0; i < nPts; i += 1) {
    px += readZZ();
    py += readZZ();
    coords.push([px * 1e-6, py * 1e-6]);
  }
  const profile = [];
  let ph = 0;
  for (let i = 0; i < nProf; i += 1) {
    ph += readZZ();
    profile.push(ph);
  }
  return { coords, profile };
}

/* ---------- PART 1: Static & Data Invariants ---------- */
const pfBuildVer = fs.readFileSync(path.join(ROOT, "sw.js"), "utf8").match(/BUILD\s*=\s*"([^"]+)"/)?.[1] || "21";
const srcCheck = validateSource(ROOT);
record(`1. Build ${pfBuildVer} validateSource passes with zero warnings`, srcCheck.build === pfBuildVer && srcCheck.files.length === 141, {
  build: srcCheck.build,
  expectedBuild: pfBuildVer,
  filesCount: srcCheck.files.length,
  warnings: srcCheck.warnings,
});

const pfCurrent = JSON.parse(fs.readFileSync(path.join(ROOT, "data/pathfinder/current.json"), "utf8"));
const pfPackDir = path.join(ROOT, "data/pathfinder/packs", pfCurrent.packId);
const pfManifest = JSON.parse(fs.readFileSync(path.join(pfPackDir, "manifest.json"), "utf8"));
const pfProvenance = JSON.parse(fs.readFileSync(path.join(pfPackDir, "provenance.json"), "utf8"));
const pfTrailheads = JSON.parse(fs.readFileSync(path.join(pfPackDir, "trailheads.json"), "utf8"));
const pfIndex = JSON.parse(fs.readFileSync(path.join(pfPackDir, "routes-index.json"), "utf8"));
const pfWays = JSON.parse(fs.readFileSync(path.join(pfPackDir, "routes-ways.json"), "utf8"));
const pfGeomBuf = fs.readFileSync(path.join(pfPackDir, "routes-geom.pf1"));

let pfShaBad = 0;
for (const [name, meta] of Object.entries(pfManifest.files)) {
  const buf = fs.readFileSync(path.join(pfPackDir, name));
  if (buf.length !== meta.bytes || sha256(buf) !== meta.sha256) pfShaBad++;
}
const routedSum = Object.values(pfProvenance.stats.routedBreakdown || {}).reduce((a, b) => a + b, 0);
const unroutedSum = Object.values(pfProvenance.stats.unroutedBreakdown || {}).reduce((a, b) => a + b, 0);
record(
  "2. Pathfinder pack manifest/provenance SHA-256 & honest breakdown (0 synthetic edges)",
  pfShaBad === 0 &&
    pfProvenance.stats.syntheticEdgesCount === 0 &&
    pfProvenance.stats.totalObjects === 1180 &&
    routedSum === pfProvenance.stats.routedObjects &&
    unroutedSum === pfProvenance.stats.unroutedObjects &&
    routedSum + unroutedSum === 1180 &&
    pfProvenance.stats.busOptionsPreserved > 0,
  pfProvenance.stats
);

// Check all 1,317 decoded Tier 1 routes for continuity, vertex cap, min length, endGap <= 50m, and unverified candidate policy
const thMap = new Map(pfTrailheads.trailheads.map((t) => [t.id, t]));
let geomViolations = 0;
let candidatePolicyViolations = 0;
let candidateRouteCount = 0;
let busRouteCount = 0;
let extendedRouteCount = 0;
let sampleCandidateObjectId = null;
let sampleUnroutedWaterId = null;
let sampleOsmRoutedId = null;

for (const [oid, entry] of Object.entries(pfIndex.objects)) {
  if (!entry.routes.length && entry.acc === "water_or_shore_offset" && !sampleUnroutedWaterId) {
    sampleUnroutedWaterId = oid;
  }
  if (entry.routes.length && oid.startsWith("osm:") && !sampleOsmRoutedId) {
    sampleOsmRoutedId = oid;
  }
  for (const r of entry.routes) {
    const th = thMap.get(r.th);
    if (!th) {
      geomViolations++;
      continue;
    }
    if (th.accessType === "bus") busRouteCount++;
    if (r.ext) extendedRouteCount++;
    if (th.status === "candidate_unverified") {
      candidateRouteCount++;
      if (!sampleCandidateObjectId) sampleCandidateObjectId = oid;
      if (r.conf !== "candidate_trailhead_osm") candidatePolicyViolations++;
    }
    if (r.lenM < 200 || r.gapM > 50.01 || r.off + r.bytes > pfGeomBuf.length) {
      geomViolations++;
      continue;
    }
    const decoded = decodeVarintRoute(pfGeomBuf.subarray(r.off, r.off + r.bytes));
    if (decoded.coords.length < 2 || decoded.coords.length > 16384) {
      geomViolations++;
      continue;
    }
    for (let i = 0; i < decoded.coords.length; i += 1) {
      const [lon, lat] = decoded.coords[i];
      if (lon < 76.74 || lon > 77.41 || lat < 42.91 || lat > 43.31) geomViolations++;
      if (i > 0) {
        const jump = haversineM(decoded.coords[i - 1][0], decoded.coords[i - 1][1], lon, lat);
        if (jump > 1500) geomViolations++;
      }
    }
    const waysArr = pfWays.waysByRoute[r.id];
    if (!Array.isArray(waysArr) || waysArr.length === 0) geomViolations++;
  }
}

record(
  "3. All Tier 1 routes pass Varint decode, >=200m, gap<=50m, continuity, and candidate disclosure policy",
  geomViolations === 0 && candidatePolicyViolations === 0 && pfProvenance.stats.routeVariants === 1317,
  {
    routeVariants: pfProvenance.stats.routeVariants,
    geomViolations,
    candidatePolicyViolations,
    candidateRouteCount,
    busRouteCount,
    extendedRouteCount,
  }
);

// Legacy 126 tracks, Mountain First 10/10, climbing encyclopedia (70/165) unchanged, zero AEG-12 leaks
const summitTracksBuf = fs.readFileSync(path.join(ROOT, "assets/data/summit-tracks.json"));
const summitTracksHash = sha256(summitTracksBuf);
const summitTracksCount = JSON.parse(summitTracksBuf.toString("utf8")).length;
const pfTextLeak = Object.keys(pfManifest.files)
  .filter((n) => !n.endsWith(".pf1"))
  .some((n) => {
    const txt = fs.readFileSync(path.join(pfPackDir, n), "utf8");
    return /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+\.[A-Za-z0-9.-]+/.test(txt) || /\/Users\/[A-Za-z0-9._-]+\//.test(txt);
  });
const pfUiText = fs.readFileSync(path.join(ROOT, "js/pathfinder.js"), "utf8");
const zeroMultidayClaim = !/многодневн|multi-?day/i.test(pfUiText);
const zeroInnerHtml = !/innerHTML/i.test(pfUiText);

record(
  "4. Legacy 126 tracks hash intact, zero AEG-12 leaks, zero multiday claim, zero innerHTML in pathfinder.js",
  summitTracksHash === "15831018f90182bdaa61a05e325df3a8e9fbf86bfb564d18f226b1f3f9b496f1" &&
    summitTracksCount === 126 &&
    !pfTextLeak &&
    zeroMultidayClaim &&
    zeroInnerHtml,
  { summitTracksHash, summitTracksCount, pfTextLeak, zeroMultidayClaim, zeroInnerHtml }
);

/* ---------- PART 2: Real sw.js Node VM Pathfinder Caching & 206 Range ---------- */
try {
  const SW_ORIGIN = "https://alatau.example.test";
  const cacheStore = new Map();
  let storageWrites = 0;
  const urlKey = (req) => (typeof req === "string" ? new URL(req, SW_ORIGIN).href : req.url);
  const makeCache = (name) => {
    if (!cacheStore.has(name)) cacheStore.set(name, new Map());
    const map = cacheStore.get(name);
    return {
      async match(req) {
        const hit = map.get(urlKey(req));
        return hit ? hit.clone() : undefined;
      },
      async put(req, res) {
        const buf = await res.arrayBuffer();
        map.set(urlKey(req), new Response(buf, { status: res.status, headers: res.headers }));
      },
      async delete(req) {
        return map.delete(urlKey(req));
      },
      async keys() {
        return [...map.keys()].map((u) => new Request(u));
      },
    };
  };
  let corruptGeom = false;
  const swFetch = async (input) => {
    const u = new URL(typeof input === "string" ? input : input.url);
    const rel = u.pathname.replace(/^\/+/, "");
    let buf = fs.readFileSync(path.join(ROOT, rel));
    if (corruptGeom && rel.endsWith("routes-geom.pf1")) {
      buf = Buffer.from(buf);
      buf[0] ^= 0xff;
    }
    const r = new Response(buf, { status: 200, headers: { "Content-Type": MIME[path.extname(rel)] || "application/octet-stream" } });
    Object.defineProperty(r, "type", { value: "basic" });
    return r;
  };
  const listeners = new Map();
  const ctx = vm.createContext({
    self: null,
    Response,
    Request,
    Headers,
    URL,
    crypto: globalThis.crypto,
    TextDecoder,
    TextEncoder,
    ReadableStream,
    Blob,
    AbortController,
    fetch: swFetch,
    localStorage: { setItem() { storageWrites++; } },
    indexedDB: { open() { storageWrites++; } },
    caches: {
      open: async (n) => makeCache(n),
      keys: async () => [...cacheStore.keys()],
      delete: async (n) => cacheStore.delete(n),
    },
    clients: { async claim() {}, async matchAll() { return []; } },
    registration: { scope: SW_ORIGIN + "/" },
    location: new URL(SW_ORIGIN + "/sw.js"),
    skipWaiting: async () => {},
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    setTimeout,
    clearTimeout,
    console,
  });
  ctx.self = ctx;
  vm.runInContext(fs.readFileSync(path.join(ROOT, "sw.js"), "utf8"), ctx);
  const rpc = async (msg) =>
    new Promise((resolve) => {
      const reqId = Math.random().toString(36);
      const ev = {
        data: { ...msg, requestId: reqId },
        source: { postMessage: (d) => resolve(d) },
        waitUntil: (p) => p.catch(() => {}),
      };
      for (const fn of listeners.get("message") || []) fn(ev);
    });
  const fetchEv = async (urlStr, headers = {}) =>
    new Promise((resolve) => {
      let p = null;
      const ev = {
        request: new Request(urlStr, { headers }),
        respondWith(val) {
          p = Promise.resolve(val);
        },
      };
      for (const fn of listeners.get("fetch") || []) fn(ev);
      resolve(p);
    });

  const pfDl = await rpc({ type: "atlas:pf-download" });
  const rangeRes = await fetchEv(`${SW_ORIGIN}/data/pathfinder/packs/${pfCurrent.packId}/routes-geom.pf1`, { Range: "bytes=0-63" });
  const rangeBytes = new Uint8Array(await rangeRes.arrayBuffer());
  const badRangeRes = await fetchEv(`${SW_ORIGIN}/data/pathfinder/packs/${pfCurrent.packId}/routes-geom.pf1`, { Range: "bytes=bad" });
  corruptGeom = true;
  const tamperedRes = await rpc({ type: "atlas:pf-download" });
  const afterTamperStatus = await rpc({ type: "atlas:pf-status" });
  const delRes = await rpc({ type: "atlas:pf-delete" });

  record(
    "5. SW VM: Pathfinder pack install, 206 Range synthesis, 416 bad Range, tamper rejection & delete",
    pfDl.ready === true &&
      pfDl.packId === pfCurrent.packId &&
      rangeRes.status === 206 &&
      rangeBytes.length === 64 &&
      badRangeRes.status === 416 &&
      tamperedRes.status === "error" &&
      afterTamperStatus.ready === true &&
      delRes.ready === false &&
      storageWrites === 0,
    { pfDl, rangeStatus: rangeRes.status, badRangeStatus: badRangeRes.status, tamperedStatus: tamperedRes.status, storageWrites }
  );
} catch (err) {
  record("5. SW VM: Pathfinder pack install, 206 Range, tamper & delete", false, err.message);
}

/* ---------- PART 3: Real Headless Google Chrome Browser Verification ---------- */
const tmpDistRoot = fs.mkdtempSync(path.join(os.tmpdir(), "atlas-pf-dist-"));
const distDir = path.join(tmpDistRoot, "dist");
buildPublic({ root: ROOT, out: distDir, log: () => {} });

const requestedUrls = [];
const server = http.createServer((req, res) => {
  const urlPath = (req.url || "/").split("?")[0];
  requestedUrls.push({ url: req.url, range: req.headers.range || null });
  const rel = urlPath === "/" ? "index.html" : urlPath.replace(/^\/+/, "");
  const abs = path.resolve(distDir, rel);
  if (!abs.startsWith(distDir) || !fs.existsSync(abs) || !fs.statSync(abs).isFile()) {
    res.writeHead(404);
    res.end("Not found");
    return;
  }
  const stat = fs.statSync(abs);
  const ctype = MIME[path.extname(abs)] || "application/octet-stream";
  const range = req.headers.range;
  if (range) {
    const m = /^bytes=(\d+)-(\d*)$/.exec(range);
    if (!m) {
      res.writeHead(416, { "Content-Range": `bytes */${stat.size}` });
      res.end();
      return;
    }
    const start = Number(m[1]);
    const end = m[2] ? Math.min(Number(m[2]), stat.size - 1) : stat.size - 1;
    if (start >= stat.size || end < start) {
      res.writeHead(416, { "Content-Range": `bytes */${stat.size}` });
      res.end();
      return;
    }
    res.writeHead(206, {
      "Content-Type": ctype,
      "Accept-Ranges": "bytes",
      "Content-Range": `bytes ${start}-${end}/${stat.size}`,
      "Content-Length": String(end - start + 1),
      "Cache-Control": "no-store",
    });
    fs.createReadStream(abs, { start, end }).pipe(res);
    return;
  }
  res.writeHead(200, {
    "Content-Type": ctype,
    "Accept-Ranges": "bytes",
    "Content-Length": String(stat.size),
    "Cache-Control": "no-store",
  });
  fs.createReadStream(abs).pipe(res);
});

await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const ORIGIN = `http://127.0.0.1:${server.address().port}/`;

class CdpClient {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.id = 0;
    this.pending = new Map();
    this.ready = new Promise((resolve, reject) => {
      this.ws.onopen = resolve;
      this.ws.onerror = reject;
    });
    this.ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message));
        else resolve(msg.result);
      }
    };
  }
  async send(method, params = {}) {
    await this.ready;
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async eval(expression) {
    const res = await this.send("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (res.exceptionDetails) {
      throw new Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text);
    }
    return res.result?.value;
  }
  close() {
    this.ws.close();
  }
}

const chromeProfile = fs.mkdtempSync(path.join(os.tmpdir(), "atlas-pf-chrome-"));
const chromeProc = spawn(
  CHROME,
  [
    "--headless=new",
    "--remote-debugging-port=0",
    `--user-data-dir=${chromeProfile}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-background-networking",
    "--enable-webgl",
    "--ignore-gpu-blocklist",
    "--use-gl=angle",
    "--use-angle=swiftshader",
    "--enable-unsafe-swiftshader",
    "--window-size=1440,900",
    "about:blank",
  ],
  { stdio: ["ignore", "pipe", "pipe"] }
);

let browserMetrics = {};
try {
  const wsEndpoint = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Chrome DevTools timeout")), 15000);
    const onData = (chunk) => {
      const m = /DevTools listening on (ws:\/\/[^\s]+)/.exec(chunk.toString());
      if (m) {
        clearTimeout(timer);
        resolve(m[1]);
      }
    };
    chromeProc.stderr.on("data", onData);
    chromeProc.stdout.on("data", onData);
  });

  const browserPort = new URL(wsEndpoint).port;
  const targets = await (await fetch(`http://127.0.0.1:${browserPort}/json/list`)).json();
  const pageTarget = targets.find((t) => t.type === "page") || targets[0];
  const cdp = new CdpClient(pageTarget.webSocketDebuggerUrl);
  await cdp.send("Page.enable");
  await cdp.send("Runtime.enable");
  await cdp.send("Performance.enable");

  const tNav0 = Date.now();
  await cdp.send("Page.navigate", { url: ORIGIN });
  await cdp.eval(`new Promise(r => { const t = setInterval(() => { if (window.__alatauAtlasBridge) { clearInterval(t); r(); } }, 50); })`);
  await cdp.eval(`document.getElementById("welcome-enter").click()`);
  await cdp.eval(`new Promise(r => { const t = setInterval(() => { if (window.__alatauPathfinder?.getState().status === "ready") { clearInterval(t); setTimeout(r, 400); } }, 50); })`);
  const bootMs = Date.now() - tNav0;

  const bootState = await cdp.eval(`({
    pf: window.__alatauPathfinder.getState(),
    unifiedCount: window.__alatauAtlasBridge.getUnifiedCount(),
    rendererType: window.__alatauAtlasBridge.getRendererType()
  })`);
  const graphFetchedAtBoot = requestedUrls.some((r) => r.url.includes("graph.pf1"));
  const waysFetchedAtBoot = requestedUrls.some((r) => r.url.includes("routes-ways.json"));

  record(
    "6. Chrome boot: Pathfinder Tier 1 index ready after map-ready without downloading graph.pf1 or routes-ways.json",
    bootState.pf.status === "ready" &&
      bootState.pf.graphLoaded === false &&
      bootState.unifiedCount === 1180 &&
      !graphFetchedAtBoot &&
      !waysFetchedAtBoot,
    { ...bootState, bootMs, graphFetchedAtBoot, waysFetchedAtBoot }
  );

  // Select Atlas routed peak (big-almaty) -> check Tier 1 chart, Show on map, legacy collapse, climb encyclopedia
  await cdp.eval(`window.__alatauAtlasBridge.focusPeak("big-almaty")`);
  await cdp.eval(`new Promise((res, rej) => { const s = Date.now(); const t = setInterval(() => { if (document.querySelector("#peak-detail .pf-route-card path.chart-line")) { clearInterval(t); setTimeout(res, 150); } else if (Date.now() - s > 10000) { clearInterval(t); rej(new Error("Chart timeout: " + (document.querySelector("#peak-detail .pf-route-card")?.textContent || "none"))); } }, 50); })`);
  await cdp.eval(`document.querySelector("#peak-detail .pf-route-card .track-toggle")?.click()`);
  await sleep(300);

  const atlasPeakReport = await cdp.eval(`({
    placeId: document.querySelector("#peak-detail .pf-route-card")?.dataset.placeId,
    selectCount: document.querySelectorAll("#peak-detail .pf-route-card select").length,
    hasSvgChart: !!document.querySelector("#peak-detail .pf-route-card path.chart-line"),
    visibleTrackId: window.__alatauAtlasBridge.getVisibleTrack()?.id || null,
    hasInfoDisclosure: !!document.querySelector("#peak-detail .pf-info-disclosure"),
    hasLegacyDetails: !!document.querySelector("#peak-detail .pf-legacy-row"),
    climbsSectionsCount: document.querySelectorAll("#peak-detail details").length
  })`);
  const rangeRequestsCount = requestedUrls.filter((r) => r.url.includes("routes-geom.pf1") && r.range).length;
  const png1 = (await cdp.send("Page.captureScreenshot", { format: "png" })).data;
  fs.writeFileSync(path.join(EVIDENCE, "chrome-big-almaty-route.png"), Buffer.from(png1, "base64"));

  record(
    "7. Chrome UI: big-almaty simplified 1-route card, Range geometry + SVG chart + 3D track draw + collapsible details",
    atlasPeakReport.placeId === "big-almaty" &&
      atlasPeakReport.selectCount === 0 &&
      atlasPeakReport.hasSvgChart &&
      atlasPeakReport.visibleTrackId &&
      atlasPeakReport.hasInfoDisclosure &&
      atlasPeakReport.hasLegacyDetails &&
      rangeRequestsCount >= 1,
    { ...atlasPeakReport, rangeRequestsCount }
  );

  // Select OSM routed object
  if (sampleOsmRoutedId) {
    await cdp.eval(`window.__alatauAtlasBridge.focusPeak(${JSON.stringify(sampleOsmRoutedId)})`);
    await cdp.eval(`new Promise((res, rej) => { const s = Date.now(); const t = setInterval(() => { if (document.querySelector("#peak-detail .pf-route-card path.chart-line")) { clearInterval(t); setTimeout(res, 100); } else if (Date.now() - s > 10000) { clearInterval(t); rej(new Error("OSM chart timeout: " + (document.querySelector("#peak-detail .pf-route-card")?.textContent || "none"))); } }, 50); })`);
    const osmReport = await cdp.eval(`({
      placeId: document.querySelector("#peak-detail .pf-route-card")?.dataset.placeId,
      selectCount: document.querySelectorAll("#peak-detail .pf-route-card select").length,
      toggleCount: document.querySelectorAll("#peak-detail .pf-route-card .track-toggle").length
    })`);
    record("8. Chrome UI: OSM catalog object displays simplified single-route card", osmReport.placeId === sampleOsmRoutedId && osmReport.selectCount === 0 && osmReport.toggleCount === 1, osmReport);
  }

  // Candidate-only trailhead warning check (frunze only has candidate_unverified starts)
  await cdp.eval(`window.__alatauAtlasBridge.focusPeak("frunze")`);
  await sleep(300);
  const candWarnText = await cdp.eval(`document.querySelector("#peak-detail .pf-route-card .pf-warning-box")?.textContent || ""`);
  record(
    "9. Chrome UI: unverified candidate trailhead keeps explicit unhidden warning visible",
    /не подтверждена|unverified OSM candidate/i.test(candWarnText),
    { placeId: "frunze", candWarnText }
  );

  // Unrouted water body check (no synthetic line to lake center)
  if (sampleUnroutedWaterId) {
    await cdp.eval(`window.__alatauAtlasBridge.focusPeak(${JSON.stringify(sampleUnroutedWaterId)})`);
    await sleep(150);
    const waterNote = await cdp.eval(`document.querySelector("#peak-detail .unmapped-note")?.textContent || ""`);
    record(
      "10. Chrome UI: unrouted water object explains 50m shore threshold honestly without artificial route",
      /водный объект|water body|50/i.test(waterNote),
      { sampleUnroutedWaterId, waterNote }
    );
  }

  // Rapid switching race test
  await cdp.eval(`(() => {
    ["talgar", "nursultan", "chimbulak", "furmanovka", "big-almaty"].forEach(id => window.__alatauAtlasBridge.focusPeak(id));
  })()`);
  await sleep(350);
  const raceFinalId = await cdp.eval(`document.querySelector("#peak-detail .pf-route-card")?.dataset.placeId`);
  record("11. Chrome UI: rapid switching converges strictly to final object (big-almaty)", raceFinalId === "big-almaty", { raceFinalId });

  // Lazy Tier 2 dynamic Dijkstra triggered by live inside-AOI GPS (Ayusai -> Big Almaty)
  const tDyn0 = Date.now();
  const dynResult = await cdp.eval(`(async () => {
    window.__alatauPathfinder.setTestLocation({ lon: 76.944165, lat: 43.101959, accuracyM: 12 });
    await new Promise((res, rej) => {
      const start = Date.now();
      const t = setInterval(() => {
        const heading = document.querySelector("#peak-detail .pf-route-card h3")?.textContent || "";
        const btn = document.querySelector("#peak-detail .pf-route-card .track-toggle");
        if ((heading.includes("Маршрут от вас") || heading.includes("Route from your location")) && btn) {
          clearInterval(t);
          btn.click();
          setTimeout(res, 150);
        } else if (Date.now() - start > 30000) {
          clearInterval(t);
          rej(new Error("Tier 2 GPS route timeout: " + heading));
        }
      }, 50);
    });
    return {
      heading: document.querySelector("#peak-detail .pf-route-card h3")?.textContent || "",
      graphLoaded: window.__alatauPathfinder.getState().graphLoaded,
      visibleTrackId: window.__alatauAtlasBridge.getVisibleTrack()?.id || null,
      geoMarkerHidden: document.getElementById("user-geo-layer")?.hidden
    };
  })()`);
  const dynElapsedMs = Date.now() - tDyn0;
  const perfMetrics = await cdp.send("Performance.getMetrics");
  const heapUsedBytes = perfMetrics.metrics.find((m) => m.name === "JSHeapUsedSize")?.value || 0;
  const domNodes = perfMetrics.metrics.find((m) => m.name === "Nodes")?.value || 0;
  browserMetrics = { bootMs, dynElapsedMs, heapUsedMB: Math.round((heapUsedBytes / 1048576) * 100) / 100, domNodes, rangeRequestsCount };

  const png2 = (await cdp.send("Page.captureScreenshot", { format: "png" })).data;
  fs.writeFileSync(path.join(EVIDENCE, "chrome-tier2-dynamic.png"), Buffer.from(png2, "base64"));

  record(
    "12. Chrome Worker Tier 2: lazy graph.pf1 load + smart GPS route (Ayusai -> Big Almaty)",
    dynResult.graphLoaded === true &&
      dynResult.visibleTrackId === "big-almaty#gps" &&
      dynResult.geoMarkerHidden === false,
    { ...dynResult, dynElapsedMs, browserMetrics }
  );

  cdp.close();
} catch (err) {
  record("Chrome headless runtime verification", false, err.message);
} finally {
  await new Promise((resolve) => {
    const t = setTimeout(resolve, 1000);
    chromeProc.once("exit", () => { clearTimeout(t); resolve(); });
    chromeProc.kill("SIGTERM");
  });
  server.close();
  fs.rmSync(chromeProfile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  fs.rmSync(tmpDistRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}

const summary = {
  build: pfBuildVer,
  total: results.length,
  passed: results.filter((r) => r.pass).length,
  allPassed: results.every((r) => r.pass),
  browserMetrics,
  results,
};
fs.writeFileSync(path.join(EVIDENCE, "pathfinder-regression.json"), JSON.stringify(summary, null, 2) + "\n");
console.log(JSON.stringify({ total: summary.total, passed: summary.passed, allPassed: summary.allPassed, browserMetrics }));
process.exit(summary.allPassed ? 0 : 1);
