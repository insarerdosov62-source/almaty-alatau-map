#!/usr/bin/env node
/* Alatau Atlas Build 15 — Browser, Visual, Offline & Performance Harness
   Uses installed Google Chrome via native CDP (zero external dependencies).
   Serves an isolated ./dist build on 127.0.0.1 with HTTP 206 Range support.
   Saves screenshots & JSON report under docs/operations/BUILD_15/evidence/. */

import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";
import { buildPublic } from "../scripts/build-public.mjs";

const ROOT = path.resolve(import.meta.dirname, "..");
const EVIDENCE = path.join(ROOT, "docs/operations/BUILD_15/evidence");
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
  ".geojson": "application/geo+json; charset=utf-8",
};

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "atlas-b15-dist-"));
const distDir = path.join(tmpRoot, "dist");
buildPublic({ root: ROOT, out: distDir, log: () => {} });

let blockCartoCurrent = false;

const server = http.createServer((req, res) => {
  const urlPath = (req.url || "/").split("?")[0];
  if (blockCartoCurrent && urlPath === "/data/cartographia/current.json") {
    res.writeHead(404);
    res.end("Not found");
    return;
  }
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
  async eval(expr) {
    const res = await this.send("Runtime.evaluate", {
      expression: expr,
      awaitPromise: true,
      returnByValue: true,
    });
    if (res.exceptionDetails) {
      throw new Error(res.exceptionDetails.text || JSON.stringify(res.exceptionDetails));
    }
    return res.result?.value;
  }
  close() {
    this.ws.close();
  }
}

async function launchChrome(extraArgs = []) {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "atlas-b15-chrome-"));
  const args = [
    "--headless=new",
    "--remote-debugging-port=0",
    `--user-data-dir=${userDataDir}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--window-size=1440,900",
    ...extraArgs,
    ORIGIN,
  ];
  const proc = spawn(CHROME, args, { stdio: ["ignore", "pipe", "pipe"] });
  const wsBase = await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error("Chrome startup timeout")), 15000);
    proc.stderr.on("data", (d) => {
      const s = d.toString("utf8");
      const m = /DevTools listening on (ws:\/\/[^\s]+)/.exec(s);
      if (m) {
        clearTimeout(t);
        resolve(m[1]);
      }
    });
  });
  const portMatch = /:(\d+)\//.exec(wsBase);
  const devPort = portMatch[1];
  const targets = await (await fetch(`http://127.0.0.1:${devPort}/json/list`)).json();
  const pageTarget = targets.find((t) => t.type === "page");
  const cdp = new CdpClient(pageTarget.webSocketDebuggerUrl);
  await cdp.send("Page.enable");
  await cdp.send("Runtime.enable");
  await cdp.send("Network.enable");
  return {
    cdp,
    close: async () => {
      cdp.close();
      proc.kill("SIGTERM");
      await sleep(300);
      fs.rmSync(userDataDir, { recursive: true, force: true });
    },
  };
}

async function waitFor(cdp, expr, timeoutMs = 15000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    if (await cdp.eval(expr)) return true;
    await sleep(100);
  }
  const diag = await cdp.eval("JSON.stringify({ dataState: window.__atlasDataState, hasBridge: Boolean(window.__alatauAtlasBridge), hasCarto: Boolean(window.__alatauCarto) })").catch(() => "diag-failed");
  throw new Error("Timeout waiting for: " + expr + " | diag=" + diag);
}

async function screenshot(cdp, name) {
  const { data } = await cdp.send("Page.captureScreenshot", { format: "png" });
  fs.writeFileSync(path.join(EVIDENCE, name), Buffer.from(data, "base64"));
}

const checks = [];
const perf = {};
function record(name, pass, detail = null) {
  checks.push({ name, pass, detail });
  console.log((pass ? "PASS " : "FAIL ") + name);
}

try {
  // === RUN 1: Desktop + Mobile WebGL ===
  const webgl = await launchChrome(["--use-gl=angle", "--use-angle=swiftshader", "--enable-webgl"]);
  const { cdp } = webgl;
  const pageErrors = [];
  cdp.on("Runtime.exceptionThrown", (p) => pageErrors.push(p.exceptionDetails?.text || "exception"));

  await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await waitFor(cdp, "Boolean(document.getElementById('welcome-enter'))");
  await sleep(300);
  await screenshot(cdp, "desktop-welcome.png");

  await cdp.eval("document.getElementById('welcome-enter').click()");
  await waitFor(cdp, "window.__atlasDataState?.ui?.firstFrameAt > 0 && window.__atlasDataState?.cartographia?.status === 'ready'");
  await sleep(500);

  const bootInfo = await cdp.eval(`(() => {
    const st = window.__atlasDataState;
    const bridge = window.__alatauAtlasBridge;
    const carto = window.__alatauCarto;
    const stageRect = document.querySelector(".stage").getBoundingClientRect();
    const hit = document.elementFromPoint(stageRect.left + stageRect.width * 0.72, stageRect.top + stageRect.height * 0.78);
    const cpuHiddenDisplay = getComputedStyle(document.getElementById("terrain-cpu")).display;
    return {
      firstFrameAt: st.ui.firstFrameAt,
      carto: st.cartographia,
      avalanche: window.__alatauAvalanche,
      avSetting: Boolean(document.getElementById("avalanche-setting")),
      osmAttribVisible: !document.getElementById("osm-attrib")?.hidden,
      peaksCount: bridge?.PEAKS?.length || 0,
      tracksCount: st.tracks?.count || 0,
      rendererType: bridge?.getRendererType(),
      hitId: hit?.id || null,
      cpuHiddenDisplay,
      mountainPathsDefault: carto?.getLayers()?.mountain_paths,
      heap: performance.memory ? performance.memory.usedJSHeapSize : null
    };
  })()`);

  perf.desktopWebGL = {
    firstFrameAtMs: Math.round(bootInfo.firstFrameAt * 10) / 10,
    firstOverlayAtMs: bootInfo.carto.firstOverlayAt,
    lastDecodeMs: bootInfo.carto.lastDecodeMs,
    lruBytes: bootInfo.carto.lruBytes,
    jsHeapUsedMiB: bootInfo.heap ? Math.round((bootInfo.heap / 1048576) * 100) / 100 : null,
  };

  const activeCartoPack = JSON.parse(fs.readFileSync(path.join(ROOT, "data/cartographia/current.json"), "utf8")).packId;
  record("webgl: boot, 149 peaks, 126 tracks, Cartographia ready", bootInfo.peaksCount === 149 && bootInfo.tracksCount === 126 && bootInfo.carto.status === "ready" && bootInfo.carto.packId === activeCartoPack, bootInfo);
  record("webgl: active canvas hit-test = terrain-gl (.map-canvas[hidden])", bootInfo.rendererType === "webgl" && bootInfo.hitId === "terrain-gl" && bootInfo.cpuHiddenDisplay === "none", { rendererType: bootInfo.rendererType, hitId: bootInfo.hitId, cpuHiddenDisplay: bootInfo.cpuHiddenDisplay });
  record("webgl: avalanche demo removed & mountain_paths ON by default", bootInfo.avalanche?.enabled === false && !bootInfo.avSetting && bootInfo.mountainPathsDefault === true && bootInfo.osmAttribVisible, bootInfo);
  record("webgl: catalog 1168 & 48 matched peaks suppressed", bootInfo.carto.catalogCount === 1168 && bootInfo.carto.matchedSuppressedCount === 48, bootInfo.carto);
  record("webgl: worker LRU <= 10 MiB", bootInfo.carto.lruBytes <= 10 * 1024 * 1024, { lruBytes: bootInfo.carto.lruBytes });

  await screenshot(cdp, "desktop-carto-active.png");

  // Satellite base layer
  await cdp.eval("document.querySelector('[data-layer=\"satellite\"]').click()");
  await sleep(400);
  await screenshot(cdp, "desktop-carto-satellite.png");
  await cdp.eval("document.querySelector('[data-layer=\"relief\"]').click()");
  await sleep(300);

  // Pure Atlas mode (Cartographia OFF)
  await cdp.eval("(() => { const el = document.getElementById('carto-enabled'); el.checked = false; el.onchange(); })()");
  await sleep(300);
  await screenshot(cdp, "desktop-pure-atlas.png");
  await cdp.eval("(() => { const el = document.getElementById('carto-enabled'); el.checked = true; el.onchange(); })()");
  await sleep(400);

  // Camera drag & wheel zoom + FPS sample
  const camBefore = await cdp.eval("({ ...window.__alatauAtlasBridge.getCamera().state })");
  await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x: 800, y: 450, button: "left", clickCount: 1 });
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 920, y: 410, button: "left" });
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: 920, y: 410, button: "left", clickCount: 1 });
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseWheel", x: 800, y: 450, deltaX: 0, deltaY: -240 });
  await sleep(400);
  const camAfter = await cdp.eval("({ ...window.__alatauAtlasBridge.getCamera().state })");
  record("webgl: camera orbit & wheel zoom responsive", camAfter.yaw !== camBefore.yaw && camAfter.zoom > camBefore.zoom, { camBefore, camAfter });

  // Measure interactive FPS over 40 rAF frames
  const fpsVal = await cdp.eval(`new Promise((resolve) => {
    let frames = 0;
    const t0 = performance.now();
    function tick() {
      frames++;
      window.__alatauAtlasBridge.requestDraw();
      if (frames >= 40) {
        const dt = (performance.now() - t0) / 1000;
        resolve(Math.round(frames / dt));
      } else requestAnimationFrame(tick);
    }
    requestAnimationFrame(tick);
  })`);
  perf.desktopWebGL.rafFps = fpsVal;

  // Optional OSM catalog search + detail card + deselect
  await cdp.eval(`(() => {
    const t = document.getElementById("osm-catalog-toggle");
    t.checked = true;
    t.onchange();
    const s = document.getElementById("catalog-search");
    s.value = "Титова";
    s.dispatchEvent(new Event("input"));
  })()`);
  await sleep(200);
  const osmRowCount = await cdp.eval("document.querySelectorAll('#osm-search-list .osm-row').length");
  await cdp.eval("document.querySelector('#osm-search-list .osm-row')?.click()");
  await sleep(750);
  const osmDetailText = await cdp.eval("document.getElementById('peak-detail')?.textContent || ''");
  const osmCardOk = osmRowCount > 0 && /OpenStreetMap/.test(osmDetailText) && /не верифицирована|unverified|не указана|not specified/i.test(osmDetailText);
  await cdp.eval("document.getElementById('deselect')?.click()");
  await sleep(200);
  record("webgl: optional OSM search & read-only detail card with disclosures", osmCardOk, { osmRowCount });

  // Offline round-trip via real SW in Chrome
  await waitFor(cdp, "Boolean(navigator.serviceWorker.controller)", 15000);
  const swPrep = await cdp.eval(`(async () => {
    const reg = await navigator.serviceWorker.ready;
    const sw = navigator.serviceWorker.controller || reg.active;
    const rpc = (type) => new Promise((resolve) => {
      const requestId = "b15-" + Math.random();
      const onMsg = (ev) => {
        if (ev.data?.requestId === requestId) {
          navigator.serviceWorker.removeEventListener("message", onMsg);
          resolve(ev.data);
        }
      };
      navigator.serviceWorker.addEventListener("message", onMsg);
      sw.postMessage({ type, requestId });
    });
    const core = await rpc("atlas:verify-offline");
    const c2 = await rpc("atlas:c2-download");
    return { core, c2 };
  })()`);
  record("webgl: real SW core + optional Cartographia pack installed", swPrep.core?.ready === true && swPrep.c2?.ready === true, swPrep);

  await cdp.send("Network.emulateNetworkConditions", { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
  const failedReqs = [];
  cdp.on("Network.loadingFailed", (p) => failedReqs.push(p.errorText));
  await cdp.send("Page.reload", { ignoreCache: false });
  await waitFor(cdp, "Boolean(document.getElementById('welcome-enter'))");
  await cdp.eval("document.getElementById('welcome-enter').click()");
  await waitFor(cdp, "window.__atlasDataState?.ui?.firstFrameAt > 0 && window.__atlasDataState?.cartographia?.status === 'ready'");
  await sleep(500);
  record("webgl: offline reload with Cartographia active (0 failed reqs)", failedReqs.length === 0, { failedReqs });
  await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });

  // Mobile 390x844 layout
  await cdp.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true });
  await sleep(600);
  await screenshot(cdp, "mobile-carto-active.png");
  await cdp.eval("document.getElementById('tab-settings')?.click() || document.querySelector('[data-sheet=\"layers\"]')?.click()");
  await sleep(300);
  await screenshot(cdp, "mobile-layers-sheet.png");

  record("webgl: zero uncaught page errors", pageErrors.length === 0, pageErrors);
  await webgl.close();

  // === RUN 2: Forced CPU CanvasTerrain ===
  const cpu = await launchChrome(["--disable-webgl"]);
  await waitFor(cpu.cdp, "Boolean(document.getElementById('welcome-enter'))");
  await cpu.cdp.eval("document.getElementById('welcome-enter').click()");
  await waitFor(cpu.cdp, "window.__atlasDataState?.ui?.firstFrameAt > 0 && window.__atlasDataState?.cartographia?.status === 'ready'", 30000);
  await sleep(500);
  const cpuInfo = await cpu.cdp.eval(`(() => {
    const stageRect = document.querySelector(".stage").getBoundingClientRect();
    const hit = document.elementFromPoint(stageRect.left + stageRect.width * 0.72, stageRect.top + stageRect.height * 0.78);
    const cpuHiddenDisplay = getComputedStyle(document.getElementById("terrain-cpu")).display;
    return {
      rendererType: window.__alatauAtlasBridge?.getRendererType(),
      hitId: hit?.id || null,
      cartoStatus: window.__atlasDataState?.cartographia?.status
    };
  })()`);
  record("cpu: forced CanvasTerrain hit-test = terrain-cpu & Cartographia ready", cpuInfo.rendererType === "canvas2d" && cpuInfo.hitId === "terrain-cpu" && cpuInfo.cartoStatus === "ready", cpuInfo);
  await screenshot(cpu.cdp, "desktop-cpu-renderer.png");
  await cpu.close();

  // === RUN 3: Graceful fallback when data/cartographia/current.json = 404 ===
  blockCartoCurrent = true;
  const fallback = await launchChrome(["--use-gl=angle", "--use-angle=swiftshader", "--enable-webgl"]);
  const fbErrors = [];
  fallback.cdp.on("Runtime.exceptionThrown", (p) => fbErrors.push(p.exceptionDetails?.text || "exception"));
  await waitFor(fallback.cdp, "Boolean(document.getElementById('welcome-enter'))");
  await fallback.cdp.eval("document.getElementById('welcome-enter').click()");
  await waitFor(fallback.cdp, "window.__atlasDataState?.ui?.firstFrameAt > 0 && window.__atlasDataState?.cartographia?.status === 'unavailable'");
  const fbInfo = await fallback.cdp.eval("({ peaks: window.__alatauAtlasBridge?.PEAKS?.length, tracks: window.__atlasDataState?.tracks?.count, carto: window.__atlasDataState?.cartographia?.status })");
  record("fallback: 404 Cartographia degrades gracefully with 0 errors", fbInfo.peaks === 149 && fbInfo.tracks === 126 && fbInfo.carto === "unavailable" && fbErrors.length === 0, { fbInfo, fbErrors });
  await fallback.close();
} finally {
  server.close();
  fs.rmSync(tmpRoot, { recursive: true, force: true });
}

const total = checks.length;
const passed = checks.filter((c) => c.pass).length;
const summary = { total, passed, allPassed: passed === total, perf, checks };
fs.writeFileSync(path.join(EVIDENCE, "build15-browser-visual.json"), JSON.stringify(summary, null, 2));
console.log(JSON.stringify({ total, passed, allPassed: summary.allPassed, perf }));
if (!summary.allPassed) process.exitCode = 1;
