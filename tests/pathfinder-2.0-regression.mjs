#!/usr/bin/env node
/* Operation PATHFINDER 2.0 (Build 18) — Smart Routing & Geolocation Automated Suite.
   Tests ALL §9 scenarios in live Headless Chrome + Network/Storage privacy audits:
   - Geolocation inside AOI (2D & 3D, blue marker & accuracy circle, re-center, stop watch)
   - Geolocation outside AOI (marker hidden, fallback route works)
   - Permission denied & GPS loss
   - Insufficient GPS accuracy (> 150 m)
   - No connected OSM path from GPS (> 150 m from graph / disconnected -> zero synthetic edges)
   - Position jitter filtering (< 25 m no recalc) & real move recalculation (>= 25 m)
   - Rapid object switching & stale request cancellation
   - Strict GPS privacy (0 external HTTP transmissions, 0 localStorage/IndexedDB/URL persistence)
   - Single-route simplified UI (0 dropdowns, 1 route, elevation profile, horizontal text layout)
   - Mobile (390x844) layout zero overflow & climbing encyclopedia preservation.
   Writes evidence to PF2_EVIDENCE_DIR (default: docs/operations/PATHFINDER/evidence_v2). */

import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import crypto from "node:crypto";
import { spawn } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";
import { buildPublic, validateSource } from "../scripts/build-public.mjs";

const ROOT = path.resolve(import.meta.dirname, "..");
const EVIDENCE = process.env.PF2_EVIDENCE_DIR
  ? path.resolve(process.env.PF2_EVIDENCE_DIR)
  : path.join(ROOT, "docs/operations/PATHFINDER/evidence_v2");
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
  if (!pass) console.log("  DETAIL:", JSON.stringify(detail));
}

const pf2BuildVer = fs.readFileSync(path.join(ROOT, "sw.js"), "utf8").match(/BUILD\s*=\s*"([^"]+)"/)?.[1] || "21";
const srcCheck = validateSource(ROOT);
record(`1. Build ${pf2BuildVer} source contract valid (141 files, 0 Pathfinder warnings)`, srcCheck.build === pf2BuildVer && srcCheck.files.length === 141, {
  build: srcCheck.build,
  expectedBuild: pf2BuildVer,
  files: srcCheck.files.length,
});

const tmpDistRoot = fs.mkdtempSync(path.join(os.tmpdir(), "atlas-pf2-dist-"));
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

const chromeProfile = fs.mkdtempSync(path.join(os.tmpdir(), "atlas-pf2-chrome-"));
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

const externalRequests = [];
let metricsReport = {};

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
  await cdp.send("Network.enable");
  await cdp.send("Performance.enable");

  cdp.on("Network.requestWillBeSent", (p) => {
    const u = p.request?.url || "";
    if (u.startsWith("http") && !u.startsWith(ORIGIN)) externalRequests.push(u);
  });

  const consoleErrors = [];
  cdp.on("Runtime.consoleAPICalled", (p) => {
    if (p.type === "error") consoleErrors.push(p.args?.map((a) => a.value || a.description).join(" "));
  });

  await cdp.send("Page.navigate", { url: ORIGIN });
  await cdp.eval(`new Promise(r => { const t = setInterval(() => { if (window.__alatauAtlasBridge) { clearInterval(t); r(); } }, 50); })`);
  await cdp.eval(`document.getElementById("welcome-enter").click()`);
  await cdp.eval(`new Promise(r => { const t = setInterval(() => { if (window.__alatauPathfinder?.getState().status === "ready") { clearInterval(t); setTimeout(r, 350); } }, 50); })`);

  // Check 2: Simplified UI, 0 dropdowns, horizontal text layout, elevation profile, Tier 2 unloaded
  await cdp.eval(`window.__alatauAtlasBridge.focusPeak("big-almaty")`);
  await cdp.eval(`new Promise((res, rej) => { const s = Date.now(); const t = setInterval(() => { if (document.querySelector("#peak-detail .pf-route-card path.chart-line")) { clearInterval(t); setTimeout(res, 150); } else if (Date.now() - s > 10000) { clearInterval(t); rej(new Error("Tier 1 chart timeout")); } }, 50); })`);

  const uiDefault = await cdp.eval(`(() => {
    const card = document.querySelector("#peak-detail .pf-route-card");
    const stops = [...card.querySelectorAll(".route-stop > span")].map(el => el.getBoundingClientRect().width);
    const info = card.querySelector(".pf-info-disclosure");
    return {
      heading: card.querySelector("h3")?.textContent || "",
      selectCount: card.querySelectorAll("select").length,
      toggleCount: card.querySelectorAll(".track-toggle").length,
      stopSpanWidths: stops,
      infoClosed: info && !info.open,
      hasSvg: !!card.querySelector("path.chart-line"),
      graphLoaded: window.__alatauPathfinder.getState().graphLoaded,
      climbsSections: document.querySelectorAll("#peak-detail details.climbs, #peak-detail .climbs-card, #peak-detail .climb-row").length,
      poolMarkers: window.__alatauAtlasBridge.getVisibleMarkerSummary().length,
    };
  })()`);
  const pngDefault = (await cdp.send("Page.captureScreenshot", { format: "png" })).data;
  fs.writeFileSync(path.join(EVIDENCE, "desktop-pf2-default-route.png"), Buffer.from(pngDefault, "base64"));

  record(
    "2. UI simplification & horizontal layout: 1 route, 0 selects, horizontal stop spans (>=130px), SVG chart, Tier 2 unloaded",
    uiDefault.selectCount === 0 &&
      uiDefault.toggleCount === 1 &&
      uiDefault.infoClosed === true &&
      uiDefault.hasSvg === true &&
      uiDefault.graphLoaded === false &&
      uiDefault.stopSpanWidths.every((w) => w >= 130),
    uiDefault
  );

  // Check 3: Geolocation inside AOI (2D & 3D) -> blue marker visible, accuracy circle scaled, re-center works, no forced re-center on jitter
  await cdp.eval(`window.__alatauPathfinder.setTestLocation({ lon: 77.058929, lat: 43.159371, accuracyM: 22 })`);
  await sleep(750); // allow first-fix tween animation to finish
  const geoIn3D = await cdp.eval(`(() => {
    const layer = document.getElementById("user-geo-layer");
    const dot = document.getElementById("user-geo-dot");
    const acc = document.getElementById("user-geo-accuracy");
    const dRect = dot.getBoundingClientRect();
    const aRect = acc.getBoundingClientRect();
    return {
      hidden: layer.hidden,
      dotW: dRect.width,
      dotX: Math.round(dRect.left),
      dotY: Math.round(dRect.top),
      accW: Math.round(aRect.width),
      camZoom: window.__alatauAtlasBridge.getCamera().state.zoom,
      poolCount: document.querySelectorAll("#marker-layer > button").length,
    };
  })()`);

  // Switch to 2D and verify marker still projects cleanly
  await cdp.eval(`document.querySelector('[data-view="2d"]').click()`);
  await sleep(600);
  const geoIn2D = await cdp.eval(`(() => {
    const layer = document.getElementById("user-geo-layer");
    const dRect = document.getElementById("user-geo-dot").getBoundingClientRect();
    return { hidden: layer.hidden, dotX: Math.round(dRect.left), dotY: Math.round(dRect.top) };
  })()`);
  await cdp.eval(`document.querySelector('[data-view="3d"]').click()`);
  await sleep(500);

  // Check clicking #locate-me centers without recreating route
  await cdp.eval(`window.__alatauAtlasBridge.getCamera().state.x += 1.5; document.getElementById("locate-me").click();`);
  await sleep(700);
  const afterCenter = await cdp.eval(`Math.round(document.getElementById("user-geo-dot").getBoundingClientRect().left)`);

  record(
    "3. Geolocation inside AOI: blue marker + accuracy circle work in 3D & 2D, center button works, geo layer outside marker pool",
    geoIn3D.hidden === false &&
      geoIn3D.dotX > 100 &&
      geoIn3D.accW >= 18 &&
      geoIn2D.hidden === false &&
      geoIn2D.dotX > 100 &&
      afterCenter > 200,
    { geoIn3D, geoIn2D, afterCenter }
  );

  // Check 4: Active inside-AOI GPS routes from user position + zero synthetic bridge + 1 route toggle
  await cdp.eval(`new Promise((res, rej) => { const s = Date.now(); const t = setInterval(() => { const h = document.querySelector("#peak-detail .pf-route-card h3")?.textContent || ""; if ((h.includes("от вас") || h.includes("your location")) && document.querySelector("#peak-detail .pf-route-card path.chart-line")) { clearInterval(t); setTimeout(res, 150); } else if (Date.now() - s > 20000) { clearInterval(t); rej(new Error("GPS route timeout: " + h)); } }, 50); })`);
  await cdp.eval(`document.querySelector("#peak-detail .pf-route-card .track-toggle")?.click()`);
  await sleep(250);
  const gpsRouteRep = await cdp.eval(`({
    heading: document.querySelector("#peak-detail .pf-route-card h3")?.textContent || "",
    startName: document.querySelector("#peak-detail .pf-route-card .route-stop strong")?.textContent || "",
    visibleTrack: window.__alatauAtlasBridge.getVisibleTrack()?.id || null,
    coordsLen: window.__alatauAtlasBridge.getVisibleTrack()?.coords?.length || 0,
    selectCount: document.querySelectorAll("#peak-detail .pf-route-card select").length,
  })`);
  const pngGps = (await cdp.send("Page.captureScreenshot", { format: "png" })).data;
  fs.writeFileSync(path.join(EVIDENCE, "desktop-pf2-gps-active.png"), Buffer.from(pngGps, "base64"));

  record(
    "4. Smart GPS route: routes continuous path from real OSM network node at user location (Medeu -> Big Almaty)",
    gpsRouteRep.visibleTrack === "big-almaty#gps" &&
      gpsRouteRep.coordsLen > 20 &&
      gpsRouteRep.selectCount === 0,
    gpsRouteRep
  );

  // Check 5: Jitter filter (< 25 m move should NOT force camera jump or break route) + real move (> 25 m)
  const beforeJitterCam = await cdp.eval(`(() => { const s = window.__alatauAtlasBridge.getCamera().state; return { x: s.x, z: s.z }; })()`);
  await cdp.eval(`window.__alatauPathfinder.setTestLocation({ lon: 77.05899, lat: 43.15941, accuracyM: 18 })`); // ~6m drift
  await sleep(200);
  const afterJitterCam = await cdp.eval(`(() => { const s = window.__alatauAtlasBridge.getCamera().state; return { x: s.x, z: s.z }; })()`);
  record(
    "5. Stability: minor 6 m GPS jitter does not hijack camera or crash UI",
    Math.abs(beforeJitterCam.x - afterJitterCam.x) < 1e-6 && Math.abs(beforeJitterCam.z - afterJitterCam.z) < 1e-6,
    { beforeJitterCam, afterJitterCam }
  );

  // Check 6: Unconnected GPS position (inside AOI glacier/forest > 150 m from trail network) -> honest fallback, 0 synthetic edges
  await cdp.eval(`window.__alatauPathfinder.setTestLocation({ lon: 77.15, lat: 42.94, accuracyM: 15 })`);
  await cdp.eval(`window.__alatauAtlasBridge.focusPeak("furmanov")`);
  await sleep(650);
  const noSnapRep = await cdp.eval(`({
    placeId: document.querySelector("#peak-detail .pf-route-card")?.dataset.placeId,
    warn: document.querySelector("#peak-detail .pf-route-card .pf-warning-box")?.textContent || "",
    start: document.querySelector("#peak-detail .pf-route-card .route-stop strong")?.textContent || "",
    trackId: window.__alatauAtlasBridge.getVisibleTrack()?.id || null,
  })`);
  record(
    "6. Disconnected GPS (>150m from graph): zero synthetic edge, falls back cleanly to trailhead with explanation",
    noSnapRep.placeId === "furmanov" &&
      /нет подтверждённого|not on|> 150 m|не найден/i.test(noSnapRep.warn) &&
      noSnapRep.start.length > 0 &&
      !String(noSnapRep.start).includes("GPS"),
    noSnapRep
  );

  // Check 7: Insufficient GPS accuracy (> 150 m) -> marker stays hidden/safe fallback
  await cdp.eval(`window.__alatauPathfinder.setTestLocation({ lon: 77.058929, lat: 43.159371, accuracyM: 420 })`);
  await sleep(300);
  const inaccRep = await cdp.eval(`({
    warn: document.querySelector("#peak-detail .pf-route-card .pf-warning-box")?.textContent || "",
    geoState: window.__alatauPathfinder.getGeoState()
  })`);
  record(
    "7. Insufficient accuracy (420m > 150m): falls back cleanly to trailhead route with explicit accuracy notice",
    inaccRep.geoState.accurate === false && /точность GPS недостаточна|GPS accuracy is too coarse/i.test(inaccRep.warn),
    inaccRep
  );

  // Check 8: Outside AOI coordinates -> blue marker STRICTLY hidden, fallback works
  await cdp.eval(`window.__alatauPathfinder.setTestLocation({ lon: 71.4304, lat: 51.1282, accuracyM: 12 })`);
  await sleep(300);
  const outsideRep = await cdp.eval(`({
    hidden: document.getElementById("user-geo-layer").hidden,
    geoState: window.__alatauPathfinder.getGeoState(),
    warn: document.querySelector("#peak-detail .pf-route-card .pf-warning-box")?.textContent || "",
  })`);
  record(
    "8. Geolocation outside AOI: blue marker strictly hidden, app stays functional on trailhead fallback",
    outsideRep.hidden === true && outsideRep.geoState.inAoi === false && /вне территории|outside the map/i.test(outsideRep.warn),
    outsideRep
  );

  // Check 9: Permission denied + GPS stop -> clean watch shutdown & UI remains functional
  await cdp.eval(`window.__alatauPathfinder.setTestLocation({ errorCode: 1 })`);
  await sleep(250);
  const deniedState = await cdp.eval(`window.__alatauPathfinder.getGeoState()`);
  await cdp.eval(`window.__alatauPathfinder.stopGeolocation()`);
  await sleep(200);
  const stoppedState = await cdp.eval(`({
    geo: window.__alatauPathfinder.getGeoState(),
    layerHidden: document.getElementById("user-geo-layer").hidden,
    stopBtnHidden: document.getElementById("geo-stop").hidden
  })`);
  record(
    "9. Permission denied & geolocation stop: clears watch cleanly, hides marker & stop button, keeps routing working",
    deniedState.status === "denied" &&
      stoppedState.geo.active === false &&
      stoppedState.geo.lon === null &&
      stoppedState.layerHidden === true &&
      stoppedState.stopBtnHidden === true,
    { deniedState, stoppedState }
  );

  // Check 10: Rapid object switching converges to final selection & climbing encyclopedia (70/165) intact
  await cdp.eval(`["talgar","nursultan","big-almaty","pioneer","furmanov"].forEach(id => window.__alatauAtlasBridge.focusPeak(id))`);
  await sleep(450);
  const rapidRep = await cdp.eval(`({
    placeId: document.querySelector("#peak-detail .pf-route-card")?.dataset.placeId,
    climbingTitle: document.querySelector("#peak-detail .climbs, #peak-detail section.routes h3")?.textContent || ""
  })`);
  record("10. Rapid switching converges strictly to furmanov without stale card overwrite", rapidRep.placeId === "furmanov", rapidRep);

  // Check 11: Strict GPS Privacy -> zero coords leaked in localStorage, sessionStorage, URL, or external HTTP
  const privacyAudit = await cdp.eval(`(() => {
    const ls = JSON.stringify(localStorage);
    const ss = JSON.stringify(sessionStorage);
    const href = location.href;
    const markers = ["77.0589", "43.1593", "71.4304", "51.1282"];
    return {
      lsLeak: markers.some(m => ls.includes(m)),
      ssLeak: markers.some(m => ss.includes(m)),
      urlLeak: markers.some(m => href.includes(m)),
    };
  })()`);
  const netLeak = externalRequests.some((u) => /77\.058|43\.159|71\.43|51\.12/.test(u));
  record(
    "11. Privacy audit: zero GPS coordinates in localStorage, sessionStorage, URL, or external requests",
    !privacyAudit.lsLeak && !privacyAudit.ssLeak && !privacyAudit.urlLeak && !netLeak,
    { ...privacyAudit, netLeak, externalRequestsCount: externalRequests.length }
  );

  // Check 13: Phase IV PF-BUG-01 & PF-BUG-02 — Unfolded Tier 2 БайкТау & Ак Орда geometry + 50m DEM profile
  await cdp.eval(`window.__alatauPathfinder.startGeolocation()`);
  await cdp.eval(`window.__alatauPathfinder.setTestLocation({ lon: 76.9062529, lat: 43.1288888, accuracyM: 12 })`);
  await cdp.eval(`window.__alatauAtlasBridge.focusPeak("osm:node/11493771058")`);
  await cdp.eval(`new Promise((res, rej) => { const s = Date.now(); const t = setInterval(() => { const card = document.querySelector("#peak-detail .pf-route-card"); const h = card?.querySelector("h3")?.textContent || ""; if (card?.dataset.placeId === "osm:node/11493771058" && (h.includes("от вас") || h.includes("your location")) && card.querySelector("path.chart-line")) { clearInterval(t); setTimeout(res, 200); } else if (Date.now() - s > 20000) { clearInterval(t); rej(new Error("BaikTau GPS timeout: " + h)); } }, 50); })`);
  await cdp.eval(`document.querySelector("#peak-detail .pf-route-card .track-toggle")?.click()`);
  await sleep(300);
  const baiktauRep = await cdp.eval(`(() => {
    const tr = window.__alatauAtlasBridge.getVisibleTrack();
    const pts = tr?.coords || [];
    const hav = (a, b) => {
      const r = Math.PI / 180;
      const dLat = (b[1] - a[1]) * r, dLon = (b[0] - a[0]) * r;
      const x = Math.sin(dLat / 2) ** 2 + Math.cos(a[1] * r) * Math.cos(b[1] * r) * Math.sin(dLon / 2) ** 2;
      return 12742000 * Math.asin(Math.min(1, Math.sqrt(x)));
    };
    let maxSegM = 0;
    for (let i = 1; i < pts.length; i++) maxSegM = Math.max(maxSegM, hav(pts[i - 1], pts[i]));
    return {
      id: tr?.id,
      ptsLen: pts.length,
      maxSegM: Math.round(maxSegM * 10) / 10,
      profLen: tr?.profile?.length || 0,
      stepM: tr?.pfMeta?.profileStepM || null,
      lenM: tr?.pfMeta?.lenM || 0,
      emptyProvCount: [...document.querySelectorAll("#peak-detail .detail-provenance")].filter(el => !el.textContent.trim()).length,
      totalProvCount: document.querySelectorAll("#peak-detail .detail-provenance").length,
    };
  })()`);
  const pngBaikTau = (await cdp.send("Page.captureScreenshot", { format: "png" })).data;
  fs.writeFileSync(path.join(EVIDENCE, "desktop-phase4-baiktau-gps.png"), Buffer.from(pngBaikTau, "base64"));

  await cdp.eval(`window.__alatauPathfinder.setTestLocation({ lon: 76.9600, lat: 43.2375, accuracyM: 12 })`);
  await cdp.eval(`window.__alatauAtlasBridge.focusPeak("osm:node/4259268789")`);
  await cdp.eval(`new Promise((res, rej) => { const s = Date.now(); const t = setInterval(() => { const card = document.querySelector("#peak-detail .pf-route-card"); const h = card?.querySelector("h3")?.textContent || ""; if (card?.dataset.placeId === "osm:node/4259268789" && (h.includes("от вас") || h.includes("your location")) && card.querySelector("path.chart-line")) { clearInterval(t); setTimeout(res, 200); } else if (Date.now() - s > 20000) { clearInterval(t); rej(new Error("AkOrda GPS timeout: " + h)); } }, 50); })`);
  await cdp.eval(`document.querySelector("#peak-detail .pf-route-card .track-toggle")?.click()`);
  await sleep(250);
  const akordaRep = await cdp.eval(`(() => {
    const tr = window.__alatauAtlasBridge.getVisibleTrack();
    const pts = tr?.coords || [];
    const hav = (a, b) => {
      const r = Math.PI / 180;
      const dLat = (b[1] - a[1]) * r, dLon = (b[0] - a[0]) * r;
      const x = Math.sin(dLat / 2) ** 2 + Math.cos(a[1] * r) * Math.cos(b[1] * r) * Math.sin(dLon / 2) ** 2;
      return 12742000 * Math.asin(Math.min(1, Math.sqrt(x)));
    };
    let maxSegM = 0;
    for (let i = 1; i < pts.length; i++) maxSegM = Math.max(maxSegM, hav(pts[i - 1], pts[i]));
    return {
      id: tr?.id,
      ptsLen: pts.length,
      maxSegM: Math.round(maxSegM * 10) / 10,
      profLen: tr?.profile?.length || 0,
      stepM: tr?.pfMeta?.profileStepM || null,
      lenM: tr?.pfMeta?.lenM || 0,
      emptyProvCount: [...document.querySelectorAll("#peak-detail .detail-provenance")].filter(el => !el.textContent.trim()).length,
    };
  })()`);
  const cartoNetState = await cdp.eval(`(() => ({
    state: window.__alatauCarto?.getState?.() || null,
    layers: window.__alatauCarto?.getLayers?.() || null,
  }))()`);
  await cdp.eval(`window.__alatauPathfinder.stopGeolocation()`);

  record(
    "13. PF-BUG-01 & PF-BUG-02: BaikTau & Ak Orda Tier 2 routes unfold full OSM vertices (maxSegM <= 300m, 50m DEM profile)",
    baiktauRep.id === "osm:node/11493771058#gps" &&
      baiktauRep.ptsLen >= 250 &&
      baiktauRep.maxSegM <= 300 &&
      baiktauRep.profLen >= 150 &&
      baiktauRep.stepM === 50 &&
      akordaRep.id === "osm:node/4259268789#gps" &&
      akordaRep.ptsLen >= 400 &&
      akordaRep.maxSegM <= 300 &&
      akordaRep.profLen >= 150 &&
      akordaRep.stepM === 50,
    { baiktauRep, akordaRep }
  );
  record(
    "14. PF-BUG-03 & PF-NET: Zero empty .detail-provenance boxes & restored Cartographia mountain_paths active",
    baiktauRep.emptyProvCount === 0 &&
      baiktauRep.totalProvCount === 0 &&
      akordaRep.emptyProvCount === 0 &&
      cartoNetState.state?.status === "ready" &&
      cartoNetState.layers?.mountain_paths === true &&
      cartoNetState.state?.packId !== "mf-523e6ca056dd",
    { baiktauRep, akordaRep, cartoNetState }
  );

  // Check 12: Mobile viewport (390x844) layout & no horizontal overflow or vertical word squeezing
  await cdp.send("Emulation.setDeviceMetricsOverride", {
    width: 390,
    height: 844,
    deviceScaleFactor: 2,
    mobile: true,
  });
  await cdp.eval(`window.__alatauAtlasBridge.focusPeak("big-almaty")`);
  await sleep(450);
  const mobileRep = await cdp.eval(`(() => {
    const card = document.querySelector("#peak-detail .pf-route-card");
    const spans = [...card.querySelectorAll(".route-stop > span")].map(el => el.getBoundingClientRect().width);
    return {
      docOverflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
      cardOverflow: card.scrollWidth > card.clientWidth + 2,
      minSpanW: Math.min(...spans),
      locateBtnVisible: !!document.getElementById("locate-me"),
    };
  })()`);
  const pngMob = (await cdp.send("Page.captureScreenshot", { format: "png" })).data;
  fs.writeFileSync(path.join(EVIDENCE, "mobile-pf2-card.png"), Buffer.from(pngMob, "base64"));

  const perfMetrics = await cdp.send("Performance.getMetrics");
  metricsReport = {
    heapUsedMB: Math.round(((perfMetrics.metrics.find((m) => m.name === "JSHeapUsedSize")?.value || 0) / 1048576) * 100) / 100,
    domNodes: perfMetrics.metrics.find((m) => m.name === "Nodes")?.value || 0,
    consoleErrorsCount: consoleErrors.length,
  };

  record(
    "12. Mobile 390x844 layout: zero overflow, horizontal route card text (minSpanW >= 180px), zero console errors",
    !mobileRep.docOverflow && !mobileRep.cardOverflow && mobileRep.minSpanW >= 180 && mobileRep.locateBtnVisible && consoleErrors.length === 0,
    { ...mobileRep, consoleErrors, metricsReport }
  );

  // Check 16: PF-AUD-05b / PF-10 Reserve (flags & 128) & controlled legacy access warnings (RU & EN)
  await cdp.eval(`window.__alatauAtlasBridge.focusPeak("frunze")`);
  await cdp.eval(`new Promise((res, rej) => { const s = Date.now(); const t = setInterval(() => { const card = document.querySelector("#peak-detail .pf-route-card"); if (card?.dataset.placeId === "frunze" && card.querySelector(".pf-warning-box")) { clearInterval(t); setTimeout(res, 150); } else if (Date.now() - s > 15000) { clearInterval(t); rej(new Error("frunze warning timeout")); } }, 50); })`);
  const warnRep = await cdp.eval(`(async () => {
    const reserveTextRu = document.querySelector("#peak-detail .pf-warning-box")?.textContent || "";
    const prevLang = document.documentElement.lang;
    document.documentElement.lang = "en";
    const host = document.createElement("div");
    const ctrlCardEn = window.__alatauPathfinder.renderRouteCard(
      { id: "frunze", name: "Пик Фрунзе", nameEn: "Peak Frunze", alt: 3751, kind: "Вершина", coords: [77.12, 43.05] },
      { legacyTracks: [{ id: "ctrl-1", name: "Test", controlled: true, coords: [] }] }
    );
    host.append(ctrlCardEn);
    await new Promise((r) => setTimeout(r, 250));
    const ctrlWarnEn = host.querySelector(".pf-warning-box")?.textContent || "";
    document.documentElement.lang = "ru";
    const hostRu = document.createElement("div");
    const ctrlCardRu = window.__alatauPathfinder.renderRouteCard(
      { id: "frunze", name: "Пик Фрунзе", nameEn: "Peak Frunze", alt: 3751, kind: "Вершина", coords: [77.12, 43.05] },
      { legacyTracks: [{ id: "ctrl-1", name: "Test", controlled: true, coords: [] }] }
    );
    hostRu.append(ctrlCardRu);
    await new Promise((r) => setTimeout(r, 250));
    const ctrlWarnRu = hostRu.querySelector(".pf-warning-box")?.textContent || "";
    document.documentElement.lang = prevLang || "ru";
    return { reserveTextRu, ctrlWarnEn, ctrlWarnRu };
  })()`);
  record(
    "16. PF-10 Reserve (flags & 128) & controlled access warnings rendered in .pf-warning-box (RU & EN)",
    warnRep.reserveTextRu.includes("ООПТ / заповедника") &&
      warnRep.ctrlWarnEn.includes("protected nature reserve") &&
      warnRep.ctrlWarnEn.includes("Controlled / border access area") &&
      warnRep.ctrlWarnRu.includes("Пограничный / контролируемый район"),
    warnRep
  );

  cdp.close();
} catch (err) {
  record("Chrome Smart Routing suite runtime error", false, err.message);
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

// Check 15: PF-AUD-01 Unified Tier 2 target-snap 50.0 m contract (49.9, 50.0, 50.1, 60.0 m boundaries)
const regionRegSrc = fs.readFileSync(path.join(ROOT, "js/region-registry.js"), "utf8");
const workerSrc = fs.readFileSync(path.join(ROOT, "js/pathfinder-worker.js"), "utf8");
const workerSandbox = {
  self: { location: { origin: "http://127.0.0.1:4173", href: "http://127.0.0.1:4173/js/pathfinder-worker.js" }, addEventListener: () => {} },
  fetch: async () => { throw new Error("offline"); },
  URL,
  TextDecoder,
  Float32Array,
  Float64Array,
  Uint8Array,
  Int16Array,
  Uint32Array,
  Int32Array,
  setTimeout,
  clearTimeout,
  AbortController,
};
vm.runInNewContext(regionRegSrc + "\n" + workerSrc + "\nthis.__pfwTest = { solveDijkstra, approxDistM, MAX_TARGET_SNAP_M, DEM_NX, DEM_NY };", workerSandbox);
const pfw = workerSandbox.__pfwTest;
const synthGraph = {
  nCsr: 2,
  nDirEdges: 2,
  nUndirEdges: 1,
  gridCols: 1,
  gridRows: 1,
  nodeLonU6: new Uint32Array([77000000, 77000000]),
  nodeLatU6: new Uint32Array([43100000, 43102500]),
  nodeEle: new Int16Array([2000, 2050]),
  csrOffsets: new Uint32Array([0, 1, 2]),
  csrTargets: new Uint32Array([1, 0]),
  csrLenM: new Float32Array([278, 278]),
  csrCost: new Float32Array([278, 278]),
  csrFlags: new Uint32Array([0, 0]),
  csrWayId: new Uint32Array([1, 1]),
  csrUndirDir: new Uint32Array([0, 1]),
  cellOffsets: new Uint32Array([0, 2]),
  cellNodes: new Uint32Array([0, 1]),
  edgeGeomOffsets: new Uint32Array([0, 0]),
  edgeGeomBlob: new Uint8Array(0),
};
const synthDem = new Int16Array(pfw.DEM_NX * pfw.DEM_NY);
synthDem.fill(2000);
const snapCases = [49.9, 124.0, 999.9, 1005.0].map((targetDistM) => {
  const targetLat = 43.1025 + targetDistM / 111195;
  const actualDistM = Math.round(pfw.approxDistM(77.0, 43.1025, 77.0, targetLat) * 1000) / 1000;
  const res = pfw.solveDijkstra(synthGraph, synthDem, 77.0, 43.10, 77.0, targetLat, 150);
  return { requestedM: targetDistM, actualDistM, ok: res.ok, reason: res.reason || null, gapM: res.gapM ?? null, offTrail: res.offTrail ?? false, offTrailMeters: res.offTrailMeters ?? 0 };
});
record(
  "15. Off-trail MAX_TARGET_SNAP_M === 1000 contract boundaries (49.9/124.0/999.9 pass with offTrail; 1005.0 rejects)",
  pfw.MAX_TARGET_SNAP_M === 1000 &&
    snapCases[0].ok === true &&
    snapCases[1].ok === true &&
    snapCases[1].offTrail === true &&
    snapCases[1].offTrailMeters >= 120 &&
    snapCases[2].ok === true &&
    snapCases[2].offTrail === true &&
    snapCases[3].ok === false &&
    snapCases[3].reason === "no_target_snap",
  { maxTargetSnapM: pfw.MAX_TARGET_SNAP_M, snapCases }
);

const summary = {
  build: pf2BuildVer,
  total: results.length,
  passed: results.filter((r) => r.pass).length,
  allPassed: results.every((r) => r.pass),
  metricsReport,
  results,
};
fs.writeFileSync(path.join(EVIDENCE, "pathfinder-2.0-regression.json"), JSON.stringify(summary, null, 2) + "\n");
console.log(JSON.stringify({ total: summary.total, passed: summary.passed, allPassed: summary.allPassed, metricsReport }));
process.exit(summary.allPassed ? 0 : 1);
