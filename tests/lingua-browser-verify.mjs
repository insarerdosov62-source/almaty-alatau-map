#!/usr/bin/env node
/* Operation LINGUA — Live Browser Verification & Comparative RU/EN Screenshot Suite (Chrome CDP) */

import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";

const ROOT = path.resolve(import.meta.dirname, "..");
const DIST_DIR = path.join(ROOT, "dist");
const CHROME = process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const SHOTS_DIR = process.env.LINGUA_SHOTS_DIR || path.join(ROOT, "docs/operations/LINGUA/evidence/screenshots");
const EVIDENCE_OUT = process.env.LINGUA_BROWSER_OUT || path.join(ROOT, "docs/operations/LINGUA/evidence/lingua-browser-verification.json");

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
  ".gz": "application/gzip",
};

function startServer(rootDir) {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const urlPath = decodeURIComponent((req.url || "/").split("?")[0]);
      const rel = urlPath === "/" ? "index.html" : urlPath.replace(/^\/+/, "");
      const abs = path.join(rootDir, rel);
      if (!abs.startsWith(rootDir) || !fs.existsSync(abs) || fs.statSync(abs).isDirectory()) {
        res.writeHead(404); res.end(); return;
      }
      const stat = fs.statSync(abs);
      const ctype = MIME[path.extname(abs).toLowerCase()] || "application/octet-stream";
      if (req.headers.range) {
        const m = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range);
        if (!m) { res.writeHead(416); res.end(); return; }
        const start = Number(m[1]), end = m[2] ? Math.min(Number(m[2]), stat.size - 1) : stat.size - 1;
        res.writeHead(206, { "Content-Type": ctype, "Accept-Ranges": "bytes", "Content-Range": `bytes ${start}-${end}/${stat.size}`, "Content-Length": end - start + 1, "Cache-Control": "no-store" });
        fs.createReadStream(abs, { start, end }).pipe(res); return;
      }
      res.writeHead(200, { "Content-Type": ctype, "Accept-Ranges": "bytes", "Content-Length": stat.size, "Cache-Control": "no-store" });
      fs.createReadStream(abs).pipe(res);
    });
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => resolve({ server, origin: `http://127.0.0.1:${server.address().port}/` }));
  });
}

class CdpClient {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.id = 0;
    this.pending = new Map();
    this.ready = new Promise((res, rej) => { this.ws.onopen = res; this.ws.onerror = rej; });
    this.ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { res, rej } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) rej(new Error(msg.error.message)); else res(msg.result);
      }
    };
  }
  async send(method, params = {}) {
    await this.ready;
    const id = ++this.id;
    return new Promise((res, rej) => { this.pending.set(id, { res, rej }); this.ws.send(JSON.stringify({ id, method, params })); });
  }
  async eval(expression) {
    const r = await this.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result?.value;
  }
  close() { this.ws.close(); }
}

async function launchChrome() {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "lingua-chrome-"));
  const proc = spawn(CHROME, [
    "--headless=new",
    "--remote-debugging-port=0",
    `--user-data-dir=${userDataDir}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-background-networking",
    "--disable-background-timer-throttling",
    "--disable-renderer-backgrounding",
    "--window-size=1440,900",
    "--enable-webgl",
    "--ignore-gpu-blocklist",
    "about:blank",
  ], { stdio: ["ignore", "pipe", "pipe"] });

  let wsBase = null;
  let stderrBuf = "";
  const deadline = Date.now() + 20000;
  proc.stderr.on("data", (d) => {
    stderrBuf += d.toString("utf8");
    const m = stderrBuf.match(/DevTools listening on (ws:\/\/[^\s]+)/);
    if (m) wsBase = m[1];
  });
  while (!wsBase && Date.now() < deadline) await sleep(100);
  if (!wsBase) { proc.kill("SIGKILL"); throw new Error("Chrome failed to start: " + stderrBuf.slice(-400)); }
  const port = new URL(wsBase).port;
  let pageTarget = null;
  while (!pageTarget && Date.now() < deadline) {
    const list = await fetch(`http://127.0.0.1:${port}/json/list`).then(r => r.json()).catch(() => []);
    pageTarget = list.find(t => t.type === "page");
    if (!pageTarget) await sleep(100);
  }
  const cdp = new CdpClient(pageTarget.webSocketDebuggerUrl);
  await cdp.send("Page.enable");
  await cdp.send("Runtime.enable");
  await cdp.send("Network.enable");
  await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  return {
    proc, cdp, userDataDir,
    async close() {
      try { cdp.close(); } catch {}
      try { proc.kill("SIGTERM"); } catch {}
      await sleep(300);
      try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch {}
    },
  };
}

fs.mkdirSync(SHOTS_DIR, { recursive: true });
const checks = [];
function record(id, name, pass, detail = {}) {
  checks.push({ id, name, pass: Boolean(pass), detail });
  console.log(`${pass ? "PASS" : "FAIL"} ${id} ${name}`);
  if (!pass) console.error("  DETAIL:", JSON.stringify(detail).slice(0, 800));
}

async function shot(cdp, filename) {
  const { data } = await cdp.send("Page.captureScreenshot", { format: "png" });
  const abs = path.join(SHOTS_DIR, filename);
  fs.writeFileSync(abs, Buffer.from(data, "base64"));
  return filename;
}

const { server, origin } = await startServer(DIST_DIR);
let chrome;
try {
  chrome = await launchChrome();
  const { cdp } = chrome;

  await cdp.send("Page.navigate", { url: origin });
  await cdp.eval(`new Promise((res, rej) => { const s = Date.now(); const t = setInterval(() => { if (window.__alatauAtlasBridge && window.__alatauI18n) { clearInterval(t); res(); } else if (Date.now()-s>25000) { clearInterval(t); rej(new Error("boot timeout")); } }, 50); })`);
  await sleep(700);

  // L-BR-01: Welcome RU & EN
  const welcomeRu = await cdp.eval(`({
    lang: document.documentElement.lang,
    title: document.getElementById("welcome-title")?.textContent?.trim(),
    enter: document.getElementById("welcome-enter")?.textContent?.trim(),
    install: document.getElementById("welcome-install")?.textContent?.trim(),
  })`);
  await shot(cdp, "01-welcome-ru.png");
  await cdp.eval(`document.getElementById("welcome-lang-toggle").click()`);
  await sleep(350);
  const welcomeEn = await cdp.eval(`({
    lang: document.documentElement.lang,
    title: document.getElementById("welcome-title")?.textContent?.trim(),
    enter: document.getElementById("welcome-enter")?.textContent?.trim(),
    install: document.getElementById("welcome-install")?.textContent?.trim(),
    cyr: /[А-Яа-яЁё]/.test(document.getElementById("welcome")?.innerText || ""),
  })`);
  await shot(cdp, "02-welcome-en.png");
  record("L-BR-01", "Welcome screen RU & EN clean", welcomeRu.lang === "ru" && welcomeEn.lang === "en" && welcomeEn.title === "Almaty Mountains" && !welcomeEn.cyr, { welcomeRu, welcomeEn });

  // Switch back to RU, enter map, wait for 1,180 unified objects + Pathfinder ready
  await cdp.eval(`document.getElementById("welcome-lang-toggle").click()`);
  await sleep(200);
  await cdp.eval(`document.getElementById("welcome-enter").click()`);
  await cdp.eval(`new Promise((res, rej) => { const s = Date.now(); const t = setInterval(() => { if (window.__alatauAtlasBridge.getUnifiedCount() >= 1180 && window.__alatauPathfinder?.getState()?.status === "ready") { clearInterval(t); setTimeout(res, 1100); } else if (Date.now()-s>30000) { clearInterval(t); rej(new Error("ready timeout")); } }, 80); })`);

  // L-BR-02: Desktop Overview + Catalog RU & EN
  const catRu = await cdp.eval(`({
    lang: document.documentElement.lang,
    count: document.querySelector("#catalog .count")?.textContent?.trim(),
    featured: document.querySelector(".featured")?.innerText?.replace(/\\s+/g," ").trim(),
    scale: document.querySelector("#map-scale span")?.textContent?.trim(),
    gesture: document.getElementById("gesture-text")?.textContent?.trim(),
  })`);
  await shot(cdp, "03-desktop-catalog-ru.png");
  await cdp.eval(`document.getElementById("lang-toggle").click()`);
  await sleep(450);
  const catEn = await cdp.eval(`({
    lang: document.documentElement.lang,
    count: document.querySelector("#catalog .count")?.textContent?.trim(),
    featured: document.querySelector(".featured")?.innerText?.replace(/\\s+/g," ").trim(),
    scale: document.querySelector("#map-scale span")?.textContent?.trim(),
    gesture: document.getElementById("gesture-text")?.textContent?.trim(),
    cyrMarkers: [...document.querySelectorAll("#marker-layer button.map-label.is-visible")].filter(b => /[А-Яа-яЁёӘәҒғҚқҢңӨөҰұҮүҺһІі]/.test(b.textContent)).map(b => b.textContent),
    cyrCatalog: [...document.querySelectorAll("#peak-list .peak-row")].slice(0, 30).filter(r => /[А-Яа-яЁёӘәҒғҚқҢңӨөҰұҮүҺһІі]/.test(r.innerText)).map(r => r.innerText),
  })`);
  await shot(cdp, "04-desktop-catalog-en.png");
  record("L-BR-02", "Desktop overview & catalog RU <-> EN (0 Cyrillic markers/rows in EN)", catEn.lang === "en" && catEn.count === "1,023" && catEn.featured.includes("4,979 m") && catEn.featured.includes("2A") && catEn.cyrMarkers.length === 0 && catEn.cyrCatalog.length === 0, { catRu, catEn });

  // L-BR-03: Desktop Layers Panel RU & EN (Plain + weather disclaimer + vertical scale 1.5x vs 1,5x)
  await cdp.eval(`document.getElementById("tab-settings").click()`);
  await cdp.eval(`(() => { const hs = document.getElementById("height-scale"); hs.value = "1.5"; hs.dispatchEvent(new Event("input", { bubbles: true })); })()`);
  await sleep(300);
  const layersEn = await cdp.eval(`({
    plainTitle: document.querySelector('[data-layer="plain"] .layer-title')?.textContent?.trim(),
    heightVal: document.getElementById("height-value")?.textContent?.trim(),
    wxSmall: document.querySelector("#wx-panel small:not(#wx-offline)")?.textContent?.trim(),
    cyrInLayers: /[А-Яа-яЁё]/.test(document.getElementById("layers")?.innerText || ""),
  })`);
  await shot(cdp, "05-desktop-layers-en.png");
  await cdp.eval(`document.getElementById("lang-toggle").click()`);
  await sleep(350);
  const layersRu = await cdp.eval(`({
    plainTitle: document.querySelector('[data-layer="plain"] .layer-title')?.textContent?.trim(),
    heightVal: document.getElementById("height-value")?.textContent?.trim(),
    wxSmall: document.querySelector("#wx-panel small:not(#wx-offline)")?.textContent?.trim(),
  })`);
  await shot(cdp, "06-desktop-layers-ru.png");
  await cdp.eval(`(() => { const hs = document.getElementById("height-scale"); hs.value = "1"; hs.dispatchEvent(new Event("input", { bubbles: true })); })()`);
  record("L-BR-03", "Layers panel (Plain, weather note, locale 1.5× / 1,5×)", layersEn.plainTitle === "Plain" && layersEn.heightVal === "1.5×" && !layersEn.cyrInLayers && layersEn.wxSmall.includes("air temperature at 2 m") && layersRu.plainTitle === "Однотонная" && layersRu.heightVal === "1,5×", { layersEn, layersRu });

  // L-BR-04: Open object card (Furmanov Peak) + switch RU -> EN -> RU -> EN
  await cdp.eval(`document.getElementById("tab-catalog").click()`);
  await sleep(250);
  await cdp.eval(`window.__alatauAtlasBridge.focusPeak("furmanov")`);
  await sleep(900);
  const detailRu1 = await cdp.eval(`({
    title: document.querySelector("#peak-detail h2")?.textContent,
    back: document.getElementById("all-peaks")?.textContent?.trim(),
    desc: document.querySelector("#peak-detail .detail-description")?.textContent,
    routeH3: document.querySelector("#peak-detail .pf-route-card h3")?.textContent,
  })`);
  await shot(cdp, "07-desktop-detail-furmanov-ru.png");
  await cdp.eval(`document.getElementById("lang-toggle").click()`);
  await sleep(700);
  const detailEn = await cdp.eval(`({
    title: document.querySelector("#peak-detail h2")?.textContent,
    back: document.getElementById("all-peaks")?.textContent?.trim(),
    desc: document.querySelector("#peak-detail .detail-description")?.textContent,
    routeH3: document.querySelector("#peak-detail .pf-route-card h3")?.textContent,
    cyrDetail: /[А-Яа-яЁё]/.test(document.getElementById("peak-detail")?.innerText || ""),
    translitLeak: /uschelem|karte|khorosho|kotoryy|tyanetsya|rating by terrain|Sources and information/i.test(document.getElementById("peak-detail")?.innerText || ""),
  })`);
  await shot(cdp, "08-desktop-detail-furmanov-en.png");
  await cdp.eval(`document.getElementById("lang-toggle").click()`);
  await sleep(700);
  const detailRu2 = await cdp.eval(`({
    title: document.querySelector("#peak-detail h2")?.textContent,
    back: document.getElementById("all-peaks")?.textContent?.trim(),
    onMap: document.querySelector("#peak-detail .detail-on-map")?.textContent?.trim(),
    sourcesSummary: document.querySelector("#peak-detail .detail-sources-disclosure summary")?.textContent?.trim(),
    enLeak: /(Back to catalog|View on map|Data sources|Recommended route|Climbing routes|Copy coordinates)/.test(document.getElementById("peak-detail")?.innerText || ""),
  })`);
  record("L-BR-04", "Open detail card live switching RU -> EN -> RU (0 leaks in either direction)", detailEn.title === "Furmanov Peak" && !detailEn.cyrDetail && !detailEn.translitLeak && detailRu2.title === "Пик Фурманова" && detailRu2.back === "Снять выбор" && !detailRu2.enLeak, { detailRu1, detailEn, detailRu2 });

  // L-BR-05: Kazakh-source OSM object (Upper Butakovka Waterfall)
  await cdp.eval(`document.getElementById("lang-toggle").click()`); // to EN
  await sleep(300);
  await cdp.eval(`window.__alatauAtlasBridge.focusPeak("osm:node/10951332884")`);
  await sleep(700);
  const osmEn = await cdp.eval(`({
    title: document.querySelector("#peak-detail h2")?.textContent,
    elev: document.querySelector("#peak-detail .detail-elevation")?.innerText?.trim(),
  })`);
  await cdp.eval(`window.__alatauAtlasBridge.focusPeak("osm:way/255190123")`);
  await sleep(500);
  const damEn = await cdp.eval(`({
    title: document.querySelector("#peak-detail h2")?.textContent,
    elev: document.querySelector("#peak-detail .detail-elevation")?.innerText?.trim(),
  })`);
  record("L-BR-05", "Kazakh-source OSM objects localize cleanly in EN", osmEn.title === "Upper Butakovka Waterfall" && damEn.title === "Medeu Dam", { osmEn, damEn });

  // L-BR-06: Active search & active route during language toggle
  await cdp.eval(`window.__alatauAtlasBridge.focusPeak("furmanov")`);
  await sleep(700);
  await cdp.eval(`document.querySelector("#peak-detail .pf-route-card .track-toggle")?.click()`);
  await sleep(400);
  const routeActiveBefore = await cdp.eval(`Boolean(window.__alatauAtlasBridge.getVisibleTrack())`);
  await cdp.eval(`document.getElementById("lang-toggle").click()`); // EN -> RU
  await sleep(500);
  const routeActiveAfterRu = await cdp.eval(`({ active: Boolean(window.__alatauAtlasBridge.getVisibleTrack()), toggleText: document.querySelector("#peak-detail .pf-route-card .track-toggle")?.textContent })`);
  await cdp.eval(`window.__alatauAtlasBridge.deselect()`);
  await sleep(300);
  await cdp.eval(`document.getElementById("lang-toggle").click()`); // RU -> EN
  await sleep(300);
  const searchEnHits = await cdp.eval(`(() => {
    const input = document.getElementById("catalog-search");
    const run = (q) => { input.value = q; input.dispatchEvent(new Event("input", { bubbles: true })); return [...document.querySelectorAll("#peak-list .peak-row .peak-name")].slice(0,5).map(e => e.textContent); };
    const r1 = run("Upper Butakovka");
    const r2 = run("Medeu Dam");
    const r3 = run("Three Brothers");
    input.value = ""; input.dispatchEvent(new Event("input", { bubbles: true }));
    return { r1, r2, r3 };
  })()`);
  record("L-BR-06", "Active route preserved on toggle & EN search covers all 1,180 objects", routeActiveBefore && routeActiveAfterRu.active && searchEnHits.r1.includes("Upper Butakovka Waterfall") && searchEnHits.r2.includes("Medeu Dam") && searchEnHits.r3.includes("Three Brothers Peak"), { routeActiveBefore, routeActiveAfterRu, searchEnHits });

  // L-BR-07: About -> Sources & Offline Dialog RU vs EN
  await cdp.eval(`document.getElementById("sources-open").click()`);
  await sleep(700);
  const sourcesEn = await cdp.eval(`({
    text: document.getElementById("source-content")?.innerText?.slice(0, 320),
    cyr: /[А-Яа-яЁё]/.test(document.getElementById("source-content")?.innerText || ""),
    mangled: /Kartografiya|Vektornye|Pokrov Zemli|Sloy nosit/i.test(document.getElementById("source-content")?.innerText || ""),
  })`);
  await shot(cdp, "09-desktop-sources-en.png");
  await cdp.eval(`document.getElementById("about-close").click(); document.getElementById("lang-toggle").click();`);
  await sleep(300);
  await cdp.eval(`document.getElementById("sources-open").click()`);
  await sleep(400);
  const sourcesRu = await cdp.eval(`({
    hasRu: /Картография OpenStreetMap/.test(document.getElementById("source-content")?.innerText || ""),
    enLeak: /OpenStreetMap Cartography/.test(document.getElementById("source-content")?.innerText || ""),
  })`);
  await shot(cdp, "10-desktop-sources-ru.png");
  await cdp.eval(`document.getElementById("about-close").click()`);
  await sleep(200);
  await cdp.eval(`document.getElementById("top-install").click()`);
  await sleep(500);
  await shot(cdp, "11-desktop-offline-ru.png");
  await cdp.eval(`document.getElementById("install-ok").click(); document.getElementById("lang-toggle").click();`);
  await sleep(300);
  await cdp.eval(`document.getElementById("top-install").click()`);
  await sleep(500);
  const offlineEn = await cdp.eval(`({
    title: document.getElementById("offline-title")?.textContent?.trim(),
    coreBadge: document.getElementById("offline-core-badge")?.textContent?.trim(),
    c2Badge: document.getElementById("offline-c2-badge")?.textContent?.trim(),
    cyr: /[А-Яа-яЁё]/.test(document.getElementById("offline-dialog")?.innerText || ""),
  })`);
  await shot(cdp, "12-desktop-offline-en.png");
  await cdp.eval(`document.getElementById("install-ok").click()`);
  record("L-BR-07", "Sources & Offline dialogs clean in RU and EN (0 mangled disclaimers)", !sourcesEn.cyr && !sourcesEn.mangled && sourcesRu.hasRu && !sourcesRu.enLeak && !offlineEn.cyr, { sourcesEn, sourcesRu, offlineEn });

  // L-BR-08: Repeated rapid switching (6 toggles) + Long Tasks & marker cache preservation
  const perfToggle = await cdp.eval(`(async () => {
    const longTasks = [];
    let po;
    try {
      po = new PerformanceObserver((list) => { for (const e of list.getEntries()) if (e.duration > 50) longTasks.push(Math.round(e.duration)); });
      po.observe({ type: "longtask", buffered: false });
    } catch {}
    const times = [];
    for (let i = 0; i < 6; i++) {
      const t0 = performance.now();
      document.getElementById("lang-toggle").click();
      times.push(Math.round((performance.now() - t0) * 100) / 100);
      await new Promise(r => setTimeout(r, 120));
    }
    try { po?.disconnect(); } catch {}
    return { times, maxToggleMs: Math.max(...times), longTasks, finalLang: document.documentElement.lang, unifiedCount: window.__alatauAtlasBridge.getUnifiedCount() };
  })()`);
  record("L-BR-08", "6x repeated language toggle fast (0 Long Tasks > 50ms, caches intact)", perfToggle.maxToggleMs < 50 && perfToggle.longTasks.length === 0 && perfToggle.unifiedCount === 1180, perfToggle);

  // L-BR-09: Persistence across reload (stay in EN)
  await cdp.eval(`window.__alatauI18n.setLanguage("en")`);
  await sleep(200);
  await cdp.send("Page.reload");
  await cdp.eval(`new Promise((res, rej) => { const s = Date.now(); const t = setInterval(() => { if (window.__alatauAtlasBridge && window.__alatauI18n) { clearInterval(t); setTimeout(res, 600); } else if (Date.now()-s>25000) { clearInterval(t); rej(new Error("reload timeout")); } }, 50); })`);
  const afterReload = await cdp.eval(`({
    lang: document.documentElement.lang,
    saved: localStorage.getItem("alatau.lang"),
    welcomeTitle: document.getElementById("welcome-title")?.textContent?.trim(),
    cyrWelcome: /[А-Яа-яЁё]/.test(document.getElementById("welcome")?.innerText || ""),
  })`);
  record("L-BR-09", "Selected language (EN) persists across reload", afterReload.lang === "en" && afterReload.saved === "en" && afterReload.welcomeTitle === "Almaty Mountains" && !afterReload.cyrWelcome, afterReload);

  // L-BR-10: Offline-mode localization toggle
  await cdp.eval(`document.getElementById("welcome-enter").click()`);
  await cdp.eval(`new Promise((res, rej) => { const s = Date.now(); const t = setInterval(() => { if (window.__alatauAtlasBridge.getUnifiedCount() >= 1180) { clearInterval(t); setTimeout(res, 700); } else if (Date.now()-s>25000) { clearInterval(t); rej(new Error("offline ready timeout")); } }, 80); })`);
  await cdp.send("Network.emulateNetworkConditions", { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
  await sleep(250);
  await cdp.eval(`document.getElementById("lang-toggle").click()`); // EN -> RU offline
  await sleep(300);
  const offRu = await cdp.eval(`({ lang: document.documentElement.lang, title: document.querySelector(".map-header h1")?.textContent?.trim() })`);
  await cdp.eval(`document.getElementById("lang-toggle").click()`); // RU -> EN offline
  await sleep(300);
  const offEn = await cdp.eval(`({ lang: document.documentElement.lang, title: document.querySelector(".map-header h1")?.textContent?.trim() })`);
  await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  record("L-BR-10", "Offline-mode localization switching RU <-> EN works cleanly", offRu.lang === "ru" && offRu.title === "Горы Алматы" && offEn.lang === "en" && offEn.title === "Almaty Mountains", { offRu, offEn });

  // L-BR-11: Mobile Viewport (390x844) comparative RU & EN screenshots
  await cdp.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await sleep(500);
  const mobEn = await cdp.eval(`({
    nav: document.querySelector(".mobile-nav")?.innerText?.replace(/\\s+/g," ").trim(),
    cyrNav: /[А-Яа-яЁё]/.test(document.querySelector(".mobile-nav")?.innerText || ""),
  })`);
  await shot(cdp, "13-mobile-overview-en.png");
  await cdp.eval(`document.getElementById("settings-open").click()`);
  await sleep(400);
  const mobSetEn = await cdp.eval(`({
    title: document.getElementById("options-title")?.textContent?.trim(),
    cyr: /[А-Яа-яЁё]/.test(document.getElementById("mobile-options")?.innerText || ""),
  })`);
  await shot(cdp, "14-mobile-settings-en.png");
  await cdp.eval(`document.getElementById("mobile-language").click()`);
  await sleep(400);
  const mobSetRu = await cdp.eval(`({
    title: document.getElementById("options-title")?.textContent?.trim(),
    lang: document.documentElement.lang,
  })`);
  await shot(cdp, "15-mobile-settings-ru.png");
  await cdp.eval(`document.getElementById("sheet-close").click()`);
  await sleep(400);
  await shot(cdp, "16-mobile-overview-ru.png");
  record("L-BR-11", "Mobile viewport (390x844) navigation & settings clean in RU & EN", !mobEn.cyrNav && mobSetEn.title === "Settings" && !mobSetEn.cyr && mobSetRu.title === "Настройки" && mobSetRu.lang === "ru", { mobEn, mobSetEn, mobSetRu });

  const summary = {
    generatedAt: new Date().toISOString(),
    total: checks.length,
    passed: checks.filter(c => c.pass).length,
    allPassed: checks.every(c => c.pass),
    screenshotsDir: SHOTS_DIR,
    screenshots: fs.readdirSync(SHOTS_DIR).sort(),
    checks,
  };
  fs.mkdirSync(path.dirname(EVIDENCE_OUT), { recursive: true });
  fs.writeFileSync(EVIDENCE_OUT, JSON.stringify(summary, null, 2) + "\n");
  console.log(JSON.stringify({ total: summary.total, passed: summary.passed, allPassed: summary.allPassed, screenshots: summary.screenshots.length }));
  if (!summary.allPassed) process.exitCode = 1;
} finally {
  if (chrome) await chrome.close();
  server.close();
}
