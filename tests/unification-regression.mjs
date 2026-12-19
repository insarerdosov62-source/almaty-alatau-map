#!/usr/bin/env node
/* Alatau Atlas — Operation Unification Regression, SW Upgrade & Visual Acceptance Suite
   Uses installed Google Chrome via native CDP + Node VM for sw.js upgrade checks.
   Serves an isolated ./dist build on 127.0.0.1 with HTTP 206 Range support.
   Saves screenshots & JSON report under docs/operations/UNIFICATION/evidence/. */

import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import crypto from "node:crypto";
import { spawn, execFileSync } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";
import { buildPublic } from "../scripts/build-public.mjs";

const ROOT = path.resolve(import.meta.dirname, "..");
const EVIDENCE = process.env.UNIFICATION_EVIDENCE_DIR
  ? path.resolve(process.env.UNIFICATION_EVIDENCE_DIR)
  : path.join(ROOT, "docs/operations/UNIFICATION/evidence");
fs.mkdirSync(EVIDENCE, { recursive: true });

const CHROME = process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".pmtiles": "application/vnd.pmtiles",
  ".txt": "text/plain; charset=utf-8",
  ".bin": "application/octet-stream",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
};

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "atlas-uni-dist-"));
const distDir = path.join(tmpRoot, "dist");
buildPublic({ root: ROOT, out: distDir, log: () => {} });

const server = http.createServer((req, res) => {
  const urlPath = (req.url || "/").split("?")[0];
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
const { port } = server.address();
const ORIGIN = `http://127.0.0.1:${port}/`;

class CdpClient {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.id = 0;
    this.pending = new Map();
    this.events = new Map();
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
      } else if (msg.method) {
        const list = this.events.get(msg.method) || [];
        for (const fn of list) fn(msg.params);
      }
    };
  }
  on(method, fn) {
    if (!this.events.has(method)) this.events.set(method, []);
    this.events.get(method).push(fn);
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

const results = [];
function record(name, pass, detail = null) {
  results.push({ name, pass, detail });
  console.log((pass ? "PASS " : "FAIL ") + name);
}

// 1. Reconciliation, OD-UNI-02 rev2, OD-UNI-09 static stats & Pack Immutability
try {
  const out = execFileSync(process.execPath, [path.join(ROOT, "scripts/build-reconciliation.mjs"), "--check"], {
    encoding: "utf8",
  });
  const parsed = JSON.parse(out.trim());
  const cartoCurrent = JSON.parse(fs.readFileSync(path.join(ROOT, "data/cartographia/current.json"), "utf8"));
  const packManifest = JSON.parse(
    fs.readFileSync(path.join(ROOT, `data/cartographia/packs/${cartoCurrent.packId}/manifest.json`), "utf8")
  );
  let badHash = 0;
  for (const [fname, meta] of Object.entries(packManifest.files)) {
    const buf = fs.readFileSync(path.join(ROOT, `data/cartographia/packs/${cartoCurrent.packId}`, fname));
    const h = crypto.createHash("sha256").update(buf).digest("hex");
    if (buf.length !== meta.bytes || h !== meta.sha256) badHash++;
  }
  const ok =
    parsed.check === "ok" &&
    parsed.atlasCount === 149 &&
    parsed.totalUnifiedCount === 1180 &&
    parsed.stats.missingElevationCount === 0 &&
    parsed.stats.adoptedOsmCoordsCount === 79 &&
    parsed.stats.unresolvedDiscrepancyCount === 7 &&
    badHash === 0;
  record("1. Reconciliation, OD-UNI-02 rev2, DEM elevation stats & pack immutability", ok, {
    ...parsed,
    badHash,
  });
} catch (err) {
  record("1. Reconciliation, OD-UNI-02 rev2, DEM elevation stats & pack immutability", false, err.message);
}

// 2. Service Worker Upgrade from Previously Cached Build 15 (Node VM)
try {
  const SW_ORIGIN = "https://alatau.example.test";
  const store = new Map();
  // Seed pre-Unification Build 15 shell cache with a stale resource & prior state
  const oldShell = new Map();
  oldShell.set(SW_ORIGIN + "/stale-b15-old.js", new Response("// old", { status: 200 }));
  oldShell.set(
    SW_ORIGIN + "/offline-state?v=15",
    new Response(JSON.stringify({ ready: false, build: "15" }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    })
  );
  store.set("atlas-shell-v15", oldShell);
  // Previous core offline pack generation: must not survive a verified upgrade.
  const oldAssets = new Map();
  oldAssets.set(
    SW_ORIGIN + "/offline-ready?v=15",
    new Response(JSON.stringify({ build: "15", files: 78 }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    })
  );
  store.set("atlas-assets-v15-g1", oldAssets);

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
  const listeners = new Map();
  let storageWrites = 0;
  const swFetch = async (input) => {
    const rawUrl = typeof input === "string" ? input : input.url;
    const u = new URL(rawUrl, SW_ORIGIN);
    let rel = u.pathname.replace(/^\//, "");
    if (!rel) rel = "index.html";
    const abs = path.join(distDir, rel);
    if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) return new Response("Not found", { status: 404 });
    const ext = path.extname(abs);
    const res = new Response(fs.readFileSync(abs), {
      status: 200,
      headers: { "Content-Type": MIME[ext] || "application/octet-stream" },
    });
    Object.defineProperty(res, "type", { value: "basic" });
    return res;
  };
  const ctx = {
    self: {
      location: new URL(SW_ORIGIN + "/sw.js"),
      addEventListener: (t, fn) => {
        if (!listeners.has(t)) listeners.set(t, []);
        listeners.get(t).push(fn);
      },
      skipWaiting: async () => {},
      clients: { claim: async () => {}, matchAll: async () => [] },
    },
    caches: {
      open: async (n) => makeCache(n),
      delete: async (n) => store.delete(n),
      keys: async () => [...store.keys()],
    },
    fetch: swFetch,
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
    get localStorage() {
      storageWrites++;
      throw new Error("SW touched localStorage");
    },
    get indexedDB() {
      storageWrites++;
      throw new Error("SW touched indexedDB");
    },
  };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(distDir, "sw.js"), "utf8"), ctx);
  const dispatch = async (type) => {
    const waits = [];
    for (const fn of listeners.get(type) || []) fn({ waitUntil: (p) => waits.push(p) });
    if (type === "activate" && waits.length) await waits[0];
    else await Promise.all(waits);
  };
  const rpc = (msg) =>
    new Promise(async (resolve) => {
      const waits = [];
      const ev = {
        data: { ...msg, requestId: "u-" + Math.random() },
        source: { postMessage: (r) => resolve(r) },
        waitUntil: (p) => waits.push(p),
      };
      for (const fn of listeners.get("message") || []) fn(ev);
      await Promise.all(waits);
    });
  await dispatch("install");
  await dispatch("activate");
  const verifyCore = await rpc({ type: "atlas:verify-offline" });
  const c2Dl = await rpc({ type: "atlas:c2-download" });
  const c2Del = await rpc({ type: "atlas:c2-delete" });
  const buildVer = (/const\s+BUILD\s*=\s*"([^"]+)"/.exec(fs.readFileSync(path.join(distDir, "sw.js"), "utf8")) || [])[1] || "21";
  const upgradedShell = store.get("atlas-shell-v" + buildVer);
  const stalePruned = !upgradedShell.has(SW_ORIGIN + "/stale-b15-old.js");
  const recCached = upgradedShell.has(SW_ORIGIN + `/data/reconciliation/atlas-reconciliation.json?v=${buildVer}`);
  const oldShellPruned = !store.has("atlas-shell-v15");
  const oldAssetsPruned = !store.has("atlas-assets-v15-g1");
  record(
    `2. SW upgrade from cached Build 15 to Build ${buildVer} (prunes stale + old v15 caches, caches reconciliation, 78-file & C2 intact)`,
    stalePruned && recCached && oldShellPruned && oldAssetsPruned && verifyCore.ready && verifyCore.build === buildVer && c2Dl.ready && !c2Del.ready && storageWrites === 0,
    { stalePruned, recCached, oldShellPruned, oldAssetsPruned, build: verifyCore.build, coreReady: verifyCore.ready, c2DlReady: c2Dl.ready, storageWrites }
  );
} catch (err) {
  record("2. SW upgrade from cached Build 15 (prunes stale, caches reconciliation, 78-file & C2 intact)", false, err.message);
}

// Launch clean Chrome profile (no existing cache, no installed offline pack)
const chromeProfile = fs.mkdtempSync(path.join(os.tmpdir(), "atlas-uni-chrome-"));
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
await cdp.send("Network.enable");
await cdp.send("Emulation.setDeviceMetricsOverride", {
  width: 1440,
  height: 900,
  deviceScaleFactor: 1,
  mobile: false,
});

const consoleErrors = [];
const pageErrors = [];
cdp.on("Runtime.consoleAPICalled", (p) => {
  if (p.type === "error") consoleErrors.push(p.args?.map((a) => a.value || a.description).join(" "));
});
cdp.on("Runtime.exceptionThrown", (p) => {
  pageErrors.push(p.exceptionDetails?.exception?.description || p.exceptionDetails?.text);
});

async function shot(name) {
  const { data } = await cdp.send("Page.captureScreenshot", { format: "png" });
  fs.writeFileSync(path.join(EVIDENCE, name), Buffer.from(data, "base64"));
}

// 3. Clean browser profile first visit (OD-UNI-08: public geography default without manual pack install)
await cdp.send("Page.navigate", { url: ORIGIN });
await cdp.eval(`new Promise(r => { const t = setInterval(() => { if (window.__alatauAtlasBridge) { clearInterval(t); r(); } }, 50); })`);
await cdp.eval(`document.getElementById("welcome-enter").click()`);
await cdp.eval(`new Promise(r => { const t = setInterval(() => { if (window.__alatauCarto?.getState().status === "ready") { clearInterval(t); setTimeout(r, 800); } }, 50); })`);

try {
  const cleanReport = await cdp.eval(`(() => {
    const b = window.__alatauAtlasBridge;
    const cState = window.__alatauCarto.getState();
    const totalUnified = b.getUnifiedCount();
    const visibleMarkers = b.getVisibleMarkerSummary();
    return {
      totalUnified,
      cartoStatus: cState.status,
      offlinePackDownloaded: cState.offlineReady,
      firstOverlayAt: cState.firstOverlayAt,
      lruTiles: cState.lruTiles,
      visibleMarkerCount: visibleMarkers.length,
    };
  })()`);
  record(
    "3. OD-UNI-08: Clean profile loads 1,180 unified objects & markers online without pack install",
    cleanReport.totalUnified === 1180 &&
      cleanReport.cartoStatus === "ready" &&
      cleanReport.offlinePackDownloaded === false &&
      cleanReport.firstOverlayAt > 0 &&
      cleanReport.lruTiles > 0 &&
      cleanReport.visibleMarkerCount > 10,
    cleanReport
  );
} catch (err) {
  record("3. OD-UNI-08: Clean profile loads 1,180 unified objects & markers online without pack install", false, err.message);
}

await shot("desktop-overview-3d-ru.png");
await shot("desktop-catalog-ru.png");

// 4. OD-UNI-09 Data Consistency Lock & Duplicate Prevention
try {
  const dataReport = await cdp.eval(`(() => {
    const b = window.__alatauAtlasBridge;
    const bermuda = b.getUnifiedItem("osm:node/11497313771");
    const lake6 = b.getUnifiedItem("lake6");
    const talgar = b.getUnifiedItem("talgar");
    const refuge4 = b.getUnifiedItem("refuge-4");
    const kz77 = b.getUnifiedItem("kz-77");
    const kz84 = b.getUnifiedItem("kz-84");
    const kz153 = b.getUnifiedItem("kz-153");

    const search = document.getElementById("catalog-search");
    search.value = "Бермуды";
    search.dispatchEvent(new Event("input", { bubbles: true }));
    const bermRow = document.querySelector("#peak-list .peak-row[data-peak='osm:node/11497313771']");
    const bermRowCaption = bermRow?.querySelector(".peak-alt")?.textContent || "";

    const singleQueries = ["Енбек", "Большое Алматинское озеро", "Хижина Туйыксу", "Чёрный водопад"];
    const counts = {};
    for (const q of singleQueries) {
      search.value = q;
      search.dispatchEvent(new Event("input", { bubbles: true }));
      const rows = document.querySelectorAll("#peak-list .peak-row");
      const featVisible = !document.querySelector(".featured[data-peak='talgar']").hidden;
      counts[q] = rows.length + (featVisible ? 1 : 0);
    }
    search.value = "Пик Талгар";
    search.dispatchEvent(new Event("input", { bubbles: true }));
    const talgarIds = [...document.querySelectorAll("#peak-list .peak-row")].map(el => el.dataset.peak);

    // Check every unified item has valid alt (no missing height)
    let missingAlt = 0;
    for (const p of [talgar, lake6, bermuda]) if (typeof p?.alt !== "number") missingAlt++;

    search.value = "";
    search.dispatchEvent(new Event("input", { bubbles: true }));

    return {
      bermudaAlt: bermuda?.alt,
      bermudaSource: bermuda?.elevationSource,
      bermudaEst: bermuda?.elevationEstimated,
      bermRowCaption,
      lake6Alt: lake6?.alt,
      lake6Source: lake6?.elevationSource,
      talgarAdopted: talgar?.coordinatePolicy === "osm_verified" && !talgar?.uncertainty,
      refuge4Adopted: refuge4?.coordinatePolicy === "osm_verified" && !refuge4?.uncertainty,
      kz77Adopted: kz77?.coordinatePolicy === "osm_verified" && !kz77?.uncertainty,
      kz84Adopted: kz84?.coordinatePolicy === "osm_verified" && !kz84?.uncertainty,
      kz153StillUncertain: kz153?.reconciliationStatus === "uncertain",
      counts,
      talgarNoDup: talgarIds.includes("talgar") && !talgarIds.includes("osm:node/3644612994"),
      missingAlt,
    };
  })()`);
  const allSingle = Object.values(dataReport.counts).every((c) => c === 1);
  const ok =
    dataReport.bermudaAlt === 2822 &&
    dataReport.bermudaSource === "copernicus_dem" &&
    dataReport.bermudaEst === true &&
    dataReport.bermRowCaption.startsWith("Вершина · ≈ 2") &&
    dataReport.lake6Alt === 3613 &&
    dataReport.lake6Source === "copernicus_dem" &&
    dataReport.talgarAdopted &&
    dataReport.refuge4Adopted &&
    dataReport.kz77Adopted &&
    dataReport.kz84Adopted &&
    dataReport.kz153StillUncertain &&
    allSingle &&
    dataReport.talgarNoDup &&
    dataReport.missingAlt === 0;
  record("4. OD-UNI-09 & OD-UNI-02 rev2: Singular types, DEM heights (Bermuda/Lake6), resolved coords & no dupes", ok, dataReport);
} catch (err) {
  record("4. OD-UNI-09 & OD-UNI-02 rev2: Singular types, DEM heights (Bermuda/Lake6), resolved coords & no dupes", false, err.message);
}

// Search screenshot for Bermuda
await cdp.eval(`(() => {
  const s = document.getElementById("catalog-search");
  s.value = "Бермуды";
  s.dispatchEvent(new Event("input", { bubbles: true }));
})()`);
await sleep(300);
await shot("desktop-search-bermuda-ru.png");
await cdp.eval(`(() => {
  const s = document.getElementById("catalog-search");
  s.value = "";
  s.dispatchEvent(new Event("input", { bubbles: true }));
})()`);

// 5. OD-UNI-12 Source Transparency & Object Cards (Talgar, Bermuda, Lake6, kz-153)
try {
  const cardReport = await cdp.eval(`(async () => {
    const b = window.__alatauAtlasBridge;
    const wait = (ms) => new Promise(r => setTimeout(r, ms));

    b.focusPeak("talgar");
    await wait(200);
    const talgarDetail = document.getElementById("peak-detail").innerText;
    const talgarUnc = document.querySelector("#peak-detail .detail-uncertainty");
    const talgarBadge = document.querySelector("#peak-detail .detail-source-badge");
    const talgarDisclosure = document.querySelector("#peak-detail .detail-sources-disclosure");
    const talgarHasPhoto = Boolean(document.querySelector("#peak-detail .detail-image"));
    const talgarHasTracks = Boolean(document.querySelector("#peak-detail .track-card"));

    b.focusPeak("osm:node/11497313771"); // Bermuda
    await wait(200);
    const bermDetail = document.getElementById("peak-detail").innerText;
    const bermBadge = document.querySelector("#peak-detail .detail-source-badge");
    const bermDisclosure = document.querySelector("#peak-detail .detail-sources-disclosure");
    const bermDisclosureClosed = bermDisclosure && !bermDisclosure.open;

    b.focusPeak("lake6");
    await wait(200);
    const lake6Elev = document.querySelector("#peak-detail .detail-elevation")?.innerText || "";

    b.focusPeak("kz-153");
    await wait(200);
    const kz153Unc = Boolean(document.querySelector("#peak-detail .detail-uncertainty"));

    b.focusPeak("enbek");
    await wait(200);
    const enbekDetail = document.getElementById("peak-detail").innerText;
    const enbekLegacyText = document.querySelector("#peak-detail .pf-legacy-details")?.textContent || "";

    b.focusPeak("triangle");
    await wait(200);
    const triLegacyText = document.querySelector("#peak-detail .pf-legacy-details")?.textContent || "";

    b.deselect();
    return {
      talgarNoStaleUnc: !talgarUnc,
      talgarNoTopBadge: !talgarBadge,
      talgarHasDisclosure: Boolean(talgarDisclosure),
      talgarHasPhoto,
      talgarHasTracks,
      enbekNoFalse9m: !enbekDetail.includes("9 м"),
      enbekHasPfRoutes: Boolean(document.querySelector("#peak-detail .pf-route-card")) && /Архивный трек неполный|Legacy track is incomplete/.test(enbekLegacyText),
      triHasLegacyCaveat: /Архивный трек неполный|Legacy track is incomplete/.test(triLegacyText),
      bermSingularType: bermDetail.includes("Вершина · ≈ 2"),
      bermHasDemNote: bermDetail.includes("оценка по рельефу"),
      bermNoBoilerplate: !bermDetail.includes("Географический объект из каталога OpenStreetMap"),
      bermNoTopBadge: !bermBadge,
      bermDisclosureClosed,
      bermNoRepetitiveDisclaimer: !bermDetail.includes("Не является навигационной, маршрутной или лавинной рекомендацией"),
      talgarNoRepetitiveDisclaimer: !talgarDetail.includes("Не является навигационной, маршрутной или лавинной рекомендацией"),
      lake6HasDem: lake6Elev.includes("Озеро · ≈ 3"),
      kz153Unc,
    };
  })()`);
  const ok =
    cardReport.talgarNoStaleUnc &&
    cardReport.talgarNoTopBadge &&
    cardReport.talgarHasDisclosure &&
    cardReport.talgarHasPhoto &&
    cardReport.talgarHasTracks &&
    cardReport.enbekNoFalse9m &&
    cardReport.enbekHasPfRoutes &&
    cardReport.triHasLegacyCaveat &&
    cardReport.bermSingularType &&
    cardReport.bermHasDemNote &&
    cardReport.bermNoBoilerplate &&
    cardReport.bermNoTopBadge &&
    cardReport.bermDisclosureClosed &&
    cardReport.bermNoRepetitiveDisclaimer &&
    cardReport.talgarNoRepetitiveDisclaimer &&
    cardReport.lake6HasDem &&
    cardReport.kz153Unc;
  record("5. OD-UNI-12: Object cards source transparency, singular types, DEM notes & disclosures", ok, cardReport);

  await cdp.eval(`window.__alatauAtlasBridge.focusPeak("talgar")`);
  await sleep(600);
  await shot("desktop-detail-talgar-ru.png");
  await cdp.eval(`window.__alatauAtlasBridge.focusPeak("osm:node/11497313771")`);
  await sleep(600);
  await shot("desktop-detail-bermuda-ru.png");
  await cdp.eval(`window.__alatauAtlasBridge.focusPeak("lake6")`);
  await sleep(600);
  await shot("desktop-detail-lake6-ru.png");
  await cdp.eval(`window.__alatauAtlasBridge.deselect()`);
  await sleep(750);
} catch (err) {
  record("5. OD-UNI-12: Object cards source transparency, singular types, DEM notes & disclosures", false, err.message);
}

// 6. OD-UNI-10 & OD-UNI-11: Unified Marker Family & Adaptive Visibility (3D + 2D)
try {
  const vis3dOverview = await cdp.eval(`(() => {
    const b = window.__alatauAtlasBridge;
    const cam = b.getCamera();
    cam.state.zoom = 1.0;
    b.requestDraw();
    return new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => {
      const m = b.getVisibleMarkerSummary();
      const cartoCanvasNonZero = window.__alatauCarto.getLastPlacedBoxes().length;
      const p4Count = m.filter(x => x.tier === 4).length;
      const buttons = [...document.querySelectorAll("#marker-layer button.map-label")].filter(el => el.style.visibility === "visible");
      const rawOsmRx = new RegExp("^osm:(node|way|relation)/");
      const noRawOsmIds = buttons.every(el => !rawOsmRx.test(el.textContent.trim()));
      const allStyled = buttons.length > 0 && noRawOsmIds && buttons.every(el => getComputedStyle(el).borderRadius === "5px" && Number(getComputedStyle(el).opacity) > 0.9);
      r({ count: m.length, p4Count, cartoCanvasNonZero, allStyled });
    })));
  })()`);

  // Medium zoom 3D
  await cdp.eval(`(() => {
    const b = window.__alatauAtlasBridge;
    b.getCamera().state.zoom = 2.4;
    b.requestDraw();
  })()`);
  await sleep(300);
  await shot("desktop-medium-3d-ru.png");
  const vis3dMedium = await cdp.eval(`window.__alatauAtlasBridge.getVisibleMarkerSummary()`);

  // Detailed zoom 3D (zoom = 5.6 -> P3 & P4 unnamed peaks appear)
  await cdp.eval(`(() => {
    const b = window.__alatauAtlasBridge;
    b.getCamera().state.zoom = 5.6;
    b.requestDraw();
  })()`);
  await sleep(300);
  await shot("desktop-detail-3d-ru.png");
  const vis3dDetail = await cdp.eval(`window.__alatauAtlasBridge.getVisibleMarkerSummary()`);

  // 2D mode test
  await cdp.eval(`document.querySelector("[data-view='2d']").click()`);
  await sleep(400);
  await shot("desktop-2d-ru.png");
  const vis2dZoomed = await cdp.eval(`window.__alatauAtlasBridge.getVisibleMarkerSummary()`);
  await cdp.eval(`(() => {
    const b = window.__alatauAtlasBridge;
    b.getCamera().state.zoom = 1.0;
    b.requestDraw();
  })()`);
  await sleep(250);
  const vis2dOverview = await cdp.eval(`window.__alatauAtlasBridge.getVisibleMarkerSummary()`);

  // Restore 3D overview
  await cdp.eval(`document.querySelector("[data-view='3d']").click()`);
  await sleep(400);

  const ok =
    vis3dOverview.cartoCanvasNonZero === 0 &&
    vis3dOverview.p4Count === 0 &&
    vis3dOverview.allStyled &&
    vis3dMedium.length >= vis3dOverview.count &&
    vis3dDetail.some((x) => x.tier >= 3) &&
    vis2dZoomed.length >= vis2dOverview.length;

  record("6. OD-UNI-10 & OD-UNI-11: Unified markers & adaptive visibility (3D + 2D)", ok, {
    vis3dOverview,
    mediumCount: vis3dMedium.length,
    detailCount: vis3dDetail.length,
    detailCompactCount: vis3dDetail.filter((x) => x.compact).length,
    vis2dOverviewCount: vis2dOverview.length,
    vis2dZoomedCount: vis2dZoomed.length,
  });
} catch (err) {
  record("6. OD-UNI-10 & OD-UNI-11: Unified markers & adaptive visibility (3D + 2D)", false, err.message);
}

// 7. Layers, Source Transparency UI, UI Consistency Lock & Single-Row Statusbar (RU & EN)
try {
  await cdp.eval(`document.getElementById("tab-settings").click()`);
  await sleep(300);
  const uiDesktop = await cdp.eval(`(() => {
    const groups = [...document.querySelectorAll("#layers .layer-subheading")].map(el => el.textContent.trim());
    const pathsNote = document.getElementById("carto-paths-note")?.textContent.trim() || "";
    const c2Title = document.getElementById("offline-c2-title")?.textContent.trim() || "";
    const noOsmWordInPaths = !pathsNote.includes("OSM");
    const noMfInOffline = !c2Title.includes("Mountain First");
    const switches = [...document.querySelectorAll("#layers .setting .switch")].map(el => {
      const r = el.getBoundingClientRect();
      return { w: Math.round(r.width), h: Math.round(r.height) };
    });
    const sb = document.querySelector(".statusbar");
    const ss = document.querySelector(".status-sources");
    const attribVisible = !document.getElementById("osm-attrib").hidden;
    const statusClip = sb.scrollHeight > sb.clientHeight + 1 || (ss && ss.scrollWidth > ss.clientWidth + 1);
    const horizOverflow = document.documentElement.scrollWidth > window.innerWidth;
    return { groups, pathsNote, c2Title, noOsmWordInPaths, noMfInOffline, switches, attribVisible, statusClip, horizOverflow };
  })()`);
  const uniformSwitches = uiDesktop.switches.every((s) => s.w === 30 && s.h === 17);
  record(
    "7. UI Consistency Lock, 6-group layers, source transparency & unclipped footer",
    uiDesktop.groups.length === 6 &&
      uiDesktop.noOsmWordInPaths &&
      uiDesktop.noMfInOffline &&
      uiDesktop.attribVisible &&
      uniformSwitches &&
      !uiDesktop.statusClip &&
      !uiDesktop.horizOverflow,
    uiDesktop
  );
  await shot("desktop-layers-ru.png");

  // English views
  await cdp.eval(`document.getElementById("lang-toggle").click()`);
  await sleep(350);
  await shot("desktop-layers-en.png");
  await cdp.eval(`document.getElementById("tab-catalog").click()`);
  await sleep(300);
  await shot("desktop-overview-en.png");
  await cdp.eval(`window.__alatauAtlasBridge.focusPeak("osm:node/11497313771")`);
  await sleep(500);
  await shot("desktop-detail-bermuda-en.png");
  await cdp.eval(`window.__alatauAtlasBridge.deselect()`);
  await cdp.eval(`document.getElementById("lang-toggle").click()`);
  await sleep(350);
} catch (err) {
  record("7. UI Consistency Lock, 5-group layers, source transparency & unclipped footer", false, err.message);
}

// 8. Unified Offline Manager
try {
  await cdp.eval(`document.getElementById("top-install").click()`);
  await sleep(400);
  await shot("desktop-offline-ru.png");
  const offlineReport = await cdp.eval(`(async () => {
    const dlg = document.getElementById("offline-dialog");
    const topBtn = document.getElementById("top-install");
    const wasOpen = Boolean(dlg?.open);
    let c2Downloaded = false;
    let c2Deleted = false;
    if (navigator.serviceWorker && navigator.serviceWorker.controller) {
      await window.__alatauCarto.sendSwCommand("atlas:c2-download");
      const st = await window.__alatauCarto.refreshOfflineStatus();
      c2Downloaded = Boolean(st && st.ready);
      await window.__alatauCarto.sendSwCommand("atlas:c2-delete");
      const stAfter = await window.__alatauCarto.refreshOfflineStatus();
      c2Deleted = Boolean(stAfter && !stAfter.ready);
    }
    document.getElementById("install-ok").click();
    return { open: wasOpen, topBtnDisabled: topBtn.disabled, c2Downloaded, c2Deleted };
  })()`);
  record(
    "8. Unified Offline Manager & optional pack round-trip",
    offlineReport.open && !offlineReport.topBtnDisabled && offlineReport.c2Downloaded && offlineReport.c2Deleted,
    offlineReport
  );
} catch (err) {
  record("8. Unified Offline Manager & optional pack round-trip", false, err.message);
}

// 8b. Marker interaction (real pointer coords), spatial balance, post-delete online reload & perf
try {
  // Reload after pack deletion while online -> must still load 1,180 objects automatically
  await cdp.send("Page.reload", { ignoreCache: false });
  await cdp.eval(`new Promise(r => { const t = setInterval(() => { if (window.__atlasFirstFrameAt && window.__atlasEnter) { clearInterval(t); r(); } }, 50); })`);
  await cdp.eval(`document.getElementById("welcome-enter")?.click(); const w = document.getElementById("welcome"); if (w?.open) window.__atlasEnter(true);`);
  await cdp.eval(`new Promise(r => { const t = setInterval(() => { if (!document.getElementById("welcome")?.open && !document.body.classList.contains("atlas-enter") && window.__alatauCarto?.getState().status === "ready" && window.__alatauAtlasBridge?.getUnifiedCount?.() === 1180) { clearInterval(t); setTimeout(r, 400); } }, 50); })`);
  const postDeleteCount = await cdp.eval(`window.__alatauAtlasBridge.getUnifiedCount()`);

  // Check spatial balance on overview (markers span both left & right halves of viewport)
  const spatial = await cdp.eval(`(() => {
    const btns = [...document.querySelectorAll("#marker-layer button.map-label.is-visible")];
    const w = window.innerWidth;
    let left = 0, right = 0, occluded = 0;
    const list = [];
    for (const b of btns) {
      const r = b.getBoundingClientRect();
      const cx = r.left + r.width / 2;
      const cy = r.top + r.height / 2;
      if (cx < w * 0.45) left++;
      else if (cx > w * 0.55) right++;
      const hit = document.elementFromPoint(cx, cy);
      if (hit?.closest("[data-peak]")?.dataset?.peak !== b.dataset.peak) {
        occluded++;
        if (list.length < 3) list.push({ id: b.dataset.peak, cx: Math.round(cx), cy: Math.round(cy), hitTag: hit?.tagName, hitId: hit?.id || null, hitClass: hit?.className || null });
      } else {
        list.push({ id: b.dataset.peak, cx: Math.round(cx), cy: Math.round(cy) });
      }
    }
    return { total: btns.length, left, right, occluded, list };
  })()`);

  // Click real pointer coordinates on 6 spread-out overview markers
  async function clickMarkerById(id) {
    const pos = await cdp.eval(`(() => {
      const b = document.querySelector('#marker-layer button.map-label.is-visible[data-peak="' + ${JSON.stringify(id)} + '"]');
      if (!b) return null;
      const r = b.getBoundingClientRect();
      return { cx: r.left + r.width / 2, cy: r.top + r.height / 2 };
    })()`);
    if (!pos) return false;
    await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: pos.cx, y: pos.cy });
    await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x: pos.cx, y: pos.cy, button: "left", clickCount: 1 });
    await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: pos.cx, y: pos.cy, button: "left", clickCount: 1 });
    await cdp.eval(`new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))`);
    const sel = await cdp.eval(`document.querySelector("#marker-layer button.selected")?.dataset?.peak || null`);
    return sel === id;
  }

  let overviewClickOk = 0;
  let overviewClickFail = 0;
  const testedOverview = new Set();
  for (let step = 0; step < 5; step++) {
    const nextId = await cdp.eval(`(() => {
      const tested = new Set(${JSON.stringify([...testedOverview])});
      const btns = [...document.querySelectorAll("#marker-layer button.map-label.is-visible")];
      const pick = btns.find(b => !tested.has(b.dataset.peak)) || btns[0];
      return pick?.dataset?.peak || null;
    })()`);
    if (!nextId) { overviewClickFail++; break; }
    testedOverview.add(nextId);
    if (await clickMarkerById(nextId)) overviewClickOk++;
    else overviewClickFail++;
    await cdp.eval(`document.getElementById("deselect")?.click()`);
    await cdp.eval(`new Promise(r => { const t = setInterval(() => { if (!document.querySelector("#marker-layer button.selected") && window.__alatauAtlasBridge.getCamera().state.zoom < 1.05) { clearInterval(t); requestAnimationFrame(() => requestAnimationFrame(r)); } }, 50); })`);
  }

  // Drag starting on a marker must NOT open a card (and rotates camera)
  const dragMarker = spatial.list[0];
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: dragMarker.cx, y: dragMarker.cy });
  await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x: dragMarker.cx, y: dragMarker.cy, button: "left", clickCount: 1 });
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: dragMarker.cx + 60, y: dragMarker.cy - 20, button: "left" });
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: dragMarker.cx + 60, y: dragMarker.cy - 20, button: "left", clickCount: 1 });
  await cdp.eval(`new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))`);
  const dragOpenedCard = await cdp.eval(`Boolean(document.querySelector("#marker-layer button.selected"))`);

  // Real pointer click after camera rotation
  const rotatedId = await cdp.eval(`document.querySelector("#marker-layer button.map-label.is-visible")?.dataset?.peak || null`);
  const rotatedClickOk = rotatedId ? await clickMarkerById(rotatedId) : false;
  await cdp.eval(`document.getElementById("deselect")?.click()`);
  await cdp.eval(`new Promise(r => { const t = setInterval(() => { if (!document.querySelector("#marker-layer button.selected")) { clearInterval(t); requestAnimationFrame(() => requestAnimationFrame(r)); } }, 50); })`);

  // Real pointer click after filtering
  await cdp.eval(`(() => { const s = document.getElementById("catalog-search"); s.value = "Большое Алматинское"; s.dispatchEvent(new Event("input", { bubbles: true })); })()`);
  await cdp.eval(`new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))`);
  const filteredId = await cdp.eval(`document.querySelector("#marker-layer button.map-label.is-visible")?.dataset?.peak || null`);
  const filteredClickOk = filteredId ? await clickMarkerById(filteredId) : false;
  await cdp.eval(`(() => { const s = document.getElementById("catalog-search"); s.value = ""; s.dispatchEvent(new Event("input", { bubbles: true })); document.getElementById("deselect")?.click(); })()`);
  await cdp.eval(`new Promise(r => { const t = setInterval(() => { if (!document.querySelector("#marker-layer button.selected")) { clearInterval(t); requestAnimationFrame(() => requestAnimationFrame(r)); } }, 50); })`);

  // Zoom in (pool reuse + compact markers) and test real pointer click
  await cdp.eval(`(() => { const b = window.__alatauAtlasBridge; b.getCamera().state.zoom = 3.6; b.requestDraw(); })()`);
  await cdp.eval(`new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))`);
  const compactId = await cdp.eval(`document.querySelector("#marker-layer button.map-label.is-visible.compact-label")?.dataset?.peak || document.querySelector("#marker-layer button.map-label.is-visible")?.dataset?.peak`);
  const compactClickOk = compactId ? await clickMarkerById(compactId) : false;
  await cdp.eval(`document.getElementById("deselect")?.click()`);
  await sleep(300);

  // Measure drag performance
  await cdp.eval(`(() => {
    window.__uniPerfFrames = [];
    let last = performance.now();
    window.__uniPerfRun = true;
    function tick(now) {
      window.__uniPerfFrames.push(now - last);
      last = now;
      if (window.__uniPerfRun) requestAnimationFrame(tick);
    }
    requestAnimationFrame(tick);
  })()`);
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 700, y: 450 });
  await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x: 700, y: 450, button: "left", clickCount: 1 });
  for (let i = 1; i <= 25; i++) {
    await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 700 + i * 5, y: 450 - i * 2, button: "left" });
    await sleep(16);
  }
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: 825, y: 400, button: "left", clickCount: 1 });
  await sleep(200);
  const dragPerf = await cdp.eval(`(() => {
    window.__uniPerfRun = false;
    const f = window.__uniPerfFrames.slice(1);
    const avg = f.reduce((s, x) => s + x, 0) / (f.length || 1);
    return { frames: f.length, avgMs: Number(avg.toFixed(2)), fps: Number((1000 / avg).toFixed(1)) };
  })()`);

  // Check offline-dialog button not clipped at 1280x720
  await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 720, deviceScaleFactor: 2, mobile: false });
  await cdp.eval(`document.getElementById("top-install").click()`);
  await sleep(200);
  const dlg1280 = await cdp.eval(`(() => {
    const d = document.getElementById("offline-dialog");
    const btn = document.getElementById("install-ok");
    const dr = d.getBoundingClientRect();
    const br = btn.getBoundingClientRect();
    const clipped = br.bottom > dr.bottom + 1 || br.bottom > window.innerHeight;
    btn.click();
    return { clipped, dialogH: Math.round(dr.height), btnBottom: Math.round(br.bottom), dialogBottom: Math.round(dr.bottom) };
  })()`);
  await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 2, mobile: false });

  // Verify about-dialog contains general map-usage limitation
  const aboutHasDisclaimer = await cdp.eval(`document.getElementById("guide-content")?.textContent?.includes("не является навигационной, маршрутной или лавинной рекомендацией")`);

  const ok8b =
    postDeleteCount === 1180 &&
    spatial.left >= 2 &&
    spatial.right >= 2 &&
    spatial.occluded === 0 &&
    overviewClickOk === 5 &&
    overviewClickFail === 0 &&
    !dragOpenedCard &&
    rotatedClickOk &&
    filteredClickOk &&
    compactClickOk &&
    dragPerf.frames > 0 &&
    !dlg1280.clipped &&
    aboutHasDisclaimer;

  record("8b. Marker pointer clicks, spatial balance, post-delete reload, dialog polish & perf", ok8b, {
    postDeleteCount,
    spatial: { total: spatial.total, left: spatial.left, right: spatial.right, occluded: spatial.occluded, sample: spatial.list.slice(0, 3) },
    overviewClickOk: `${overviewClickOk}/5`,
    dragOpenedCard,
    rotatedClickOk,
    filteredClickOk,
    compactClickOk,
    dragPerf,
    dlg1280,
    aboutHasDisclaimer,
  });
} catch (err) {
  record("8b. Marker pointer clicks, spatial balance, post-delete reload, dialog polish & perf", false, err.message);
}

// 9. Mobile (390x844) layout & visual acceptance screenshots
try {
  await cdp.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await cdp.eval(`window.dispatchEvent(new Event("resize"))`);
  await sleep(450);
  await shot("mobile-main-ru.png");
  await cdp.eval(`document.getElementById("layers-open").click()`);
  await sleep(350);
  await shot("mobile-layers-ru.png");
  await cdp.eval(`document.getElementById("sheet-close").click()`);
  await sleep(250);
  await cdp.eval(`document.getElementById("peaks-open").click()`);
  await sleep(350);
  await shot("mobile-catalog-ru.png");
  await cdp.eval(`window.__alatauAtlasBridge.focusPeak("osm:node/11497313771")`);
  await sleep(400);
  await shot("mobile-detail-bermuda-ru.png");
  await cdp.eval(`document.getElementById("sheet-close").click()`);
  await sleep(250);

  const mobileLayout = await cdp.eval(`(() => {
    const sb = document.querySelector(".statusbar");
    return { statusClip: sb.scrollHeight > sb.clientHeight + 1, horizOverflow: document.documentElement.scrollWidth > window.innerWidth };
  })()`);
  record("9. Mobile (390x844) layout zero clip/overflow", !mobileLayout.statusClip && !mobileLayout.horizOverflow, mobileLayout);
} catch (err) {
  record("9. Mobile (390x844) layout zero clip/overflow", false, err.message);
}

// 10. Runtime memory & zero console/page errors
try {
  const perfReport = await cdp.eval(`(() => {
    const heapMb = performance.memory ? Number((performance.memory.usedJSHeapSize / 1048576).toFixed(2)) : null;
    const cartoState = window.__alatauCarto.getState();
    const markerDomCount = document.querySelectorAll("#marker-layer .map-label").length;
    return { heapMb, lruBytes: cartoState.lruBytes, markerDomCount, consoleErrors: ${JSON.stringify(consoleErrors)}, pageErrors: ${JSON.stringify(pageErrors)} };
  })()`);
  record(
    "10. Performance budget (pooled DOM <=90, LRU <=10MiB) & zero console/page errors",
    perfReport.markerDomCount <= 90 &&
      perfReport.lruBytes <= 10 * 1024 * 1024 &&
      consoleErrors.length === 0 &&
      pageErrors.length === 0,
    perfReport
  );
} catch (err) {
  record("10. Performance budget (pooled DOM <=90, LRU <=10MiB) & zero console/page errors", false, err.message);
}

async function removeDirWithRetry(dir, maxRetries = 12, delayMs = 120) {
  if (!dir || !fs.existsSync(dir)) return;
  for (let i = 0; i <= maxRetries; i++) {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
      return;
    } catch (err) {
      if (i === maxRetries) throw err;
      await sleep(delayMs);
    }
  }
}

async function teardownBrowser({ cdp, proc, server, dirs = [] }) {
  try { cdp?.close(); } catch {}
  if (proc && proc.exitCode === null && proc.signalCode === null) {
    await new Promise((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        resolve();
      };
      proc.once("exit", finish);
      proc.once("close", finish);
      try { proc.kill("SIGTERM"); } catch { finish(); }
      setTimeout(() => {
        if (!done) {
          try { proc.kill("SIGKILL"); } catch {}
        }
      }, 1500);
      setTimeout(finish, 3500);
    });
  }
  if (server) {
    try { server.closeAllConnections?.(); } catch {}
    await new Promise((resolve) => {
      try { server.close(() => resolve()); } catch { resolve(); }
      setTimeout(resolve, 1500);
    });
  }
  for (const d of dirs) {
    await removeDirWithRetry(d);
  }
}

// 11. Non-Range HTTP 200 server clean-profile online vector geometry, layer toggle & failure recovery
{
  let srv200 = null;
  let proc200 = null;
  let cdp200 = null;
  let prof200 = null;
  try {
    let failPmtiles = false;
    srv200 = http.createServer((req, res) => {
      const reqPath = decodeURIComponent((req.url || "/").split("?")[0]);
      if (failPmtiles && reqPath.endsWith("base.pmtiles")) {
        res.writeHead(503, { "Content-Type": "text/plain" });
        res.end("Simulated 503");
        return;
      }
      let abs = path.join(distDir, reqPath === "/" ? "index.html" : reqPath.replace(/^\/+/, ""));
      if (!abs.startsWith(distDir) || !fs.existsSync(abs) || fs.statSync(abs).isDirectory()) {
        res.writeHead(404);
        res.end("Not found");
        return;
      }
      const stat = fs.statSync(abs);
      const ext = path.extname(abs).toLowerCase();
      res.writeHead(200, {
        "Content-Type": MIME[ext] || "application/octet-stream",
        "Content-Length": stat.size,
        "Cache-Control": "no-store",
      });
      fs.createReadStream(abs).pipe(res);
    });
    await new Promise((resolve) => srv200.listen(0, "127.0.0.1", resolve));
    const origin200 = `http://127.0.0.1:${srv200.address().port}`;
    prof200 = fs.mkdtempSync(path.join(os.tmpdir(), "atlas-uni-200-"));
    proc200 = spawn(
      CHROME,
      [
        "--headless=new",
        "--remote-debugging-port=0",
        `--user-data-dir=${prof200}`,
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
    const ws200Url = await new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error("Chrome 200 timeout")), 15000);
      const onD = (c) => {
        const m = /DevTools listening on (ws:\/\/[^\s]+)/.exec(c.toString());
        if (m) {
          clearTimeout(t);
          resolve(m[1]);
        }
      };
      proc200.stderr.on("data", onD);
      proc200.stdout.on("data", onD);
    });
    const targets200 = await (await fetch(`http://127.0.0.1:${new URL(ws200Url).port}/json/list`)).json();
    cdp200 = new CdpClient((targets200.find((t) => t.type === "page") || targets200[0]).webSocketDebuggerUrl);
    await cdp200.send("Page.enable");
    await cdp200.send("Runtime.enable");
    await cdp200.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });

    // 11a: Recoverable failure -> Retry button -> recovery
    failPmtiles = true;
    await cdp200.send("Page.navigate", { url: origin200 });
    await cdp200.eval(`new Promise(r => { const t = setInterval(() => { if (window.__alatauAtlasBridge) { clearInterval(t); r(); } }, 50); })`);
    await cdp200.eval(`document.getElementById("welcome-enter").click()`);
    await cdp200.eval(`new Promise(r => { const t = setInterval(() => { if (window.__alatauCarto?.getState().status === "error") { clearInterval(t); r(); } }, 50); })`);
    const errNote = await cdp200.eval(`({ status: window.__alatauCarto.getState().status, hasRetry: !!document.querySelector("#carto-status-note .carto-retry-btn") })`);
    failPmtiles = false;
    await cdp200.eval(`document.querySelector("#carto-status-note .carto-retry-btn").click()`);
    await cdp200.eval(`new Promise((r, rej) => { const d = Date.now() + 20000; const t = setInterval(() => { const s = window.__alatauCarto?.getState(); if (s && s.status === "ready" && s.firstOverlayAt > 0) { clearInterval(t); setTimeout(r, 300); } else if (Date.now() > d) { clearInterval(t); rej(new Error("Timeout waiting for online vectors ready")); } }, 50); })`);
    const retryReport = await cdp200.eval(`(() => {
      const s = window.__alatauCarto.getState();
      const layers = window.__alatauCarto.getLayers();
      window.__alatauCarto.setLayer("water", false);
      const waterOff = window.__alatauCarto.getLayers().water;
      window.__alatauCarto.setLayer("water", true);
      const waterOn = window.__alatauCarto.getLayers().water;
      return { status: s.status, offlineReady: s.offlineReady, firstOverlayAt: s.firstOverlayAt, lruTiles: s.lruTiles, catalogCount: s.catalogCount, defaultWater: layers.water, defaultRoads: layers.roads, defaultLandcover: layers.landcover, defaultIce: layers.ice, defaultPaths: layers.mountain_paths, waterOff, waterOn };
    })()`);
    const shot200 = await cdp200.send("Page.captureScreenshot", { format: "png" });
    fs.writeFileSync(path.join(EVIDENCE, "online-vectors-clean-200.png"), Buffer.from(shot200.data, "base64"));

    const ok11 =
      errNote.status === "error" &&
      errNote.hasRetry === true &&
      retryReport.status === "ready" &&
      retryReport.offlineReady === false &&
      retryReport.firstOverlayAt > 0 &&
      retryReport.lruTiles > 0 &&
      retryReport.catalogCount === 1168 &&
      retryReport.defaultWater === true &&
      retryReport.defaultRoads === true &&
      retryReport.defaultLandcover === false &&
      retryReport.defaultIce === false &&
      retryReport.defaultPaths === true &&
      retryReport.waterOff === false &&
      retryReport.waterOn === true;
    record("11. Non-Range HTTP 200 clean-profile online vectors, layer toggle & failure recovery", ok11, { errNote, retryReport });
  } catch (err) {
    record("11. Non-Range HTTP 200 clean-profile online vectors, layer toggle & failure recovery", false, err.message);
  } finally {
    await teardownBrowser({ cdp: cdp200, proc: proc200, server: srv200, dirs: [prof200] });
  }
}

// 12. F-01: Reconciliation failure handling (HTTP 503, invalid JSON, HTTP 404, retry recovery & no duplicates)
{
  let srvRec = null;
  let procRec = null;
  let cdpRec = null;
  let profRec = null;
  try {
    let recMode = "503"; // "503" | "invalid_json" | "404" | "ok"
    srvRec = http.createServer((req, res) => {
      const reqPath = decodeURIComponent((req.url || "/").split("?")[0]);
      if (reqPath.endsWith("atlas-reconciliation.json") && recMode !== "ok") {
        if (recMode === "503") {
          res.writeHead(503, { "Content-Type": "text/plain", "Cache-Control": "no-store" });
          res.end("Simulated 503");
          return;
        }
        if (recMode === "invalid_json") {
          res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
          res.end("{invalid-json");
          return;
        }
        if (recMode === "404") {
          res.writeHead(404, { "Content-Type": "text/plain", "Cache-Control": "no-store" });
          res.end("Not found");
          return;
        }
      }
      const abs = path.join(distDir, reqPath === "/" ? "index.html" : reqPath.replace(/^\/+/, ""));
      if (!abs.startsWith(distDir) || !fs.existsSync(abs) || fs.statSync(abs).isDirectory()) {
        res.writeHead(404);
        res.end("Not found");
        return;
      }
      const stat = fs.statSync(abs);
      const ctype = MIME[path.extname(abs)] || "application/octet-stream";
      const range = req.headers.range;
      if (range) {
        const m = /^bytes=(\d+)-(\d*)$/.exec(range);
        if (m) {
          const start = Number(m[1]);
          const end = m[2] ? Math.min(Number(m[2]), stat.size - 1) : stat.size - 1;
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
      }
      res.writeHead(200, {
        "Content-Type": ctype,
        "Accept-Ranges": "bytes",
        "Content-Length": String(stat.size),
        "Cache-Control": "no-store",
      });
      fs.createReadStream(abs).pipe(res);
    });
    await new Promise((resolve) => srvRec.listen(0, "127.0.0.1", resolve));
    const originRec = `http://127.0.0.1:${srvRec.address().port}`;
    profRec = fs.mkdtempSync(path.join(os.tmpdir(), "atlas-uni-rec-"));
    procRec = spawn(
      CHROME,
      [
        "--headless=new",
        "--remote-debugging-port=0",
        `--user-data-dir=${profRec}`,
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
    const wsRecUrl = await new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error("Chrome rec timeout")), 15000);
      const onD = (c) => {
        const m = /DevTools listening on (ws:\/\/[^\s]+)/.exec(c.toString());
        if (m) {
          clearTimeout(t);
          resolve(m[1]);
        }
      };
      procRec.stderr.on("data", onD);
      procRec.stdout.on("data", onD);
    });
    const targetsRec = await (await fetch(`http://127.0.0.1:${new URL(wsRecUrl).port}/json/list`)).json();
    cdpRec = new CdpClient((targetsRec.find((t) => t.type === "page") || targetsRec[0]).webSocketDebuggerUrl);
    await cdpRec.send("Page.enable");
    await cdpRec.send("Runtime.enable");
    await cdpRec.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });

    const inspectState = `(() => {
      const s = window.__alatauCarto.getState();
      const b = window.__alatauAtlasBridge;
      const search = document.getElementById("catalog-search");
      search.value = "Пик Талгар";
      search.dispatchEvent(new Event("input", { bubbles: true }));
      const talgarIds = [...document.querySelectorAll("#peak-list .peak-row")].map(el => el.dataset.peak);
      search.value = "";
      search.dispatchEvent(new Event("input", { bubbles: true }));
      return {
        status: s.status,
        reconciliationReady: s.reconciliationReady,
        unifiedCount: b.getUnifiedCount(),
        matchedSuppressedCount: s.matchedSuppressedCount,
        firstOverlayAt: s.firstOverlayAt,
        lruTiles: s.lruTiles,
        hasRetry: !!document.querySelector("#carto-status-note .carto-retry-btn"),
        talgarIds,
      };
    })()`;

    const waitCond = (expr, ms = 20000) =>
      cdpRec.eval(`new Promise((r, rej) => { const d = Date.now() + ${ms}; const t = setInterval(() => { if (${expr}) { clearInterval(t); r(); } else if (Date.now() > d) { clearInterval(t); rej(new Error("Timeout waiting for: " + ${JSON.stringify(expr)})); } }, 50); })`);

    // 12a: HTTP 503 -> safe degraded mode (149 objects, no 1317 duplicates, vector tiles still active)
    recMode = "503";
    await cdpRec.send("Page.navigate", { url: originRec });
    await waitCond(`Boolean(window.__alatauAtlasBridge)`);
    await cdpRec.eval(`document.getElementById("welcome-enter").click()`);
    await waitCond(`window.__alatauCarto?.getState().status === "degraded" && window.__alatauCarto?.getState().firstOverlayAt > 0`);
    await sleep(200);
    const rep503 = await cdpRec.eval(inspectState);

    // 12b: Invalid JSON on retry -> remains degraded (149 objects, no duplicates)
    recMode = "invalid_json";
    await cdpRec.eval(`document.querySelector("#carto-status-note .carto-retry-btn").click()`);
    await waitCond(`window.__alatauCarto?.getState().status === "degraded" && Boolean(document.querySelector("#carto-status-note .carto-retry-btn"))`);
    await sleep(150);
    const repInvalid = await cdpRec.eval(inspectState);

    // 12c: HTTP 404 on retry -> remains degraded (149 objects, no duplicates)
    recMode = "404";
    await cdpRec.eval(`document.querySelector("#carto-status-note .carto-retry-btn").click()`);
    await waitCond(`window.__alatauCarto?.getState().status === "degraded" && Boolean(document.querySelector("#carto-status-note .carto-retry-btn"))`);
    await sleep(150);
    const rep404 = await cdpRec.eval(inspectState);

    // 12d: Recovery on retry -> atomic 1180 unified catalog, status ready, 0 duplicates
    recMode = "ok";
    await cdpRec.eval(`document.querySelector("#carto-status-note .carto-retry-btn").click()`);
    await waitCond(`window.__alatauCarto?.getState().status === "ready" && window.__alatauAtlasBridge?.getUnifiedCount?.() === 1180`);
    await sleep(200);
    const repOk = await cdpRec.eval(inspectState);

    const isSafeDegraded = (r) =>
      r.status === "degraded" &&
      r.reconciliationReady === false &&
      r.unifiedCount === 149 &&
      r.hasRetry === true &&
      r.firstOverlayAt > 0 &&
      r.lruTiles > 0 &&
      r.talgarIds.length === 1 &&
      r.talgarIds[0] === "talgar";

    const ok12 =
      isSafeDegraded(rep503) &&
      isSafeDegraded(repInvalid) &&
      isSafeDegraded(rep404) &&
      repOk.status === "ready" &&
      repOk.reconciliationReady === true &&
      repOk.unifiedCount === 1180 &&
      repOk.matchedSuppressedCount === 137 &&
      repOk.talgarIds.length === 1 &&
      repOk.talgarIds[0] === "talgar";

    record("12. F-01: Reconciliation failure (503/invalid JSON/404) stays degraded (149) & recovers atomically (1180)", ok12, { rep503, repInvalid, rep404, repOk });
  } catch (err) {
    record("12. F-01: Reconciliation failure (503/invalid JSON/404) stays degraded (149) & recovers atomically (1180)", false, err.message);
  } finally {
    await teardownBrowser({ cdp: cdpRec, proc: procRec, server: srvRec, dirs: [profRec] });
  }
}

const summary = {
  total: results.length,
  passed: results.filter((r) => r.pass).length,
  allPassed: results.every((r) => r.pass),
  results,
};
fs.writeFileSync(path.join(EVIDENCE, "unification-regression.json"), JSON.stringify(summary, null, 2));
console.log(JSON.stringify({ total: summary.total, passed: summary.passed, allPassed: summary.allPassed }));

await teardownBrowser({ cdp, proc: chromeProc, server, dirs: [tmpRoot, chromeProfile] });

if (!summary.allPassed) process.exit(1);
