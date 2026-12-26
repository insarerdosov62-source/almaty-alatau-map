#!/usr/bin/env node
/*
 * Alatau Atlas — TikTok Photo Mode Carousel Generator (7 slides, 1080x1920, 9:16)
 *
 * Captures real WebGL2 3D terrain & the new "Обзор вблизи" (close-up orbit) views
 * straight from the built Alatau Atlas app (./dist), composites them with the exact
 * project design system (Inter fonts, #i-brand logo, dark alpine palette, hairline
 * guides, TikTok safe zones), and writes:
 *   - promo/tiktok-slides/slide-01.png .. slide-07.png  (1080x1920, DPR 2)
 *   - promo/tiktok-slides/index.html                    (interactive /export-slides gallery)
 *
 * Usage:
 *   node scripts/render-tiktok-slides.mjs               # render 7 PNGs + /export-slides page
 *   node scripts/render-tiktok-slides.mjs --serve       # start local server with /export-slides
 *   node scripts/render-tiktok-slides.mjs --layer=satellite  # use Sentinel-2 4K satellite layer
 */

import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";

const ROOT = path.resolve(import.meta.dirname, "..");
const DIST_DIR = path.join(ROOT, "dist");
const OUT_DIR = path.join(ROOT, "promo", "tiktok-slides");
const CHROME = process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const LAYER_ARG = (process.argv.find((a) => a.startsWith("--layer=")) || "").split("=")[1] || "satellite";
const EXAG_ARG = Number((process.argv.find((a) => a.startsWith("--exag=")) || "").split("=")[1]) || 1.28;
const SERVE_ONLY = process.argv.includes("--serve");
const KEEP_BG = process.argv.includes("--keep-bg");
const SERVE_PORT = Number((process.argv.find((a) => a.startsWith("--port=")) || "").split("=")[1]) || 4179;

const SLIDE_W = 540;
const SLIDE_H = 960;
const DPR = 2; // 540x960 @ 2x = 1080x1920
const CAPTURE_H = 1200; // Extra vertical headroom to position peak comfortably above bottom card
const CROP_TOP = 220;   // Summit centered around y=380px CSS (760px @2x), right in open hero window

// TikTok safe zones in 1080x1920 output px (half in 540x960 CSS px)
const SAFE = { top: 90, right: 70, bottom: 170, left: 30 };

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".geojson": "application/geo+json; charset=utf-8",
  ".pmtiles": "application/vnd.pmtiles",
  ".pf1": "application/octet-stream",
  ".txt": "text/plain; charset=utf-8",
  ".bin": "application/octet-stream",
  ".webp": "image/webp",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
  ".gz": "application/gzip",
};

const SLIDES = [
  {
    id: "slide-01",
    kind: "cover",
    filename: "slide-01.png",
    eyebrow: "ЗАИЛИЙСКИЙ АЛАТАУ • 3D ГИД",
    title: "Топ-5 самых сложных пиков Алматы",
    subtitle: "Вершины, куда не ходят на прогулку",
    cta: "Листай →",
    micro: "ALATAU ATLAS",
    // Wide dramatic hero view looking from Almaty/NW straight into the sunlit Trans-Ili Alatau wall
    camera: { lat: 43.095, lon: 77.195, yaw: 2.66, pitch: 0.14, distKm: 27.5 },
    cropTop: 220,
  },
  {
    id: "slide-02",
    kind: "peak",
    rankIndex: 0,
    filename: "slide-02.png",
    peakId: "osm:node/5578960829", // Real OSM record in data/cartographia catalog
    fallbackCoords: { lat: 43.0454348, lon: 77.104754 },
    badge: "05 / 05",
    title: "Иглы Туюк-Су",
    elevation: "4 213 м",
    grade: "3Б–4Б",
    type: "Скальный гребень",
    fact: "Острые скальные башни, требующие уверенной работы со страховкой и верёвками.",
    nextHint: "Листай →",
    showTrack: false,
    closeup: { yaw: 2.32, pitch: 0.13, distKm: 6.2 },
    cropTop: 225,
    labelOffset: { dx: 0, dy: -46 },
  },
  {
    id: "slide-03",
    kind: "peak",
    rankIndex: 1,
    filename: "slide-03.png",
    peakId: "nursultan",
    badge: "04 / 05",
    title: "Пик Нурсултан (Комсомола)",
    elevation: "4 376 м",
    grade: "2Б–4Б",
    type: "Снежно-ледовый / скалы",
    fact: "Один из главных символов над городом. Крутые склоны, ледники и резкая смена погоды.",
    nextHint: "Листай →",
    showTrack: true,
    closeup: { yaw: 2.72, pitch: 0.13, distKm: 6.8 },
    cropTop: 225,
    labelOffset: { dx: 0, dy: -46 },
  },
  {
    id: "slide-04",
    kind: "peak",
    rankIndex: 2,
    filename: "slide-04.png",
    peakId: "partisan",
    badge: "03 / 05",
    title: "Пик Партизан",
    elevation: "4 390 м",
    grade: "от 3Б",
    type: "Техничный альпинизм",
    fact: "Две отвесные скальные башни над ледником — серьёзный вызов даже для опытных связок.",
    nextHint: "Листай →",
    showTrack: true,
    closeup: { yaw: 2.18, pitch: 0.12, distKm: 6.5 },
    cropTop: 225,
    labelOffset: { dx: 0, dy: -46 },
  },
  {
    id: "slide-05",
    kind: "peak",
    rankIndex: 3,
    filename: "slide-05.png",
    peakId: "kz-96",
    badge: "02 / 05",
    title: "Пик Орджоникидзе",
    elevation: "4 410 м",
    grade: "от 2Б",
    type: "Высочайший в Малоалматинском отроге",
    fact: "Здесь нет простых троп: даже самый лёгкий маршрут требует альпинистской подготовки.",
    nextHint: "Листай →",
    showTrack: true,
    closeup: { yaw: 2.46, pitch: 0.13, distKm: 7.0 },
    cropTop: 225,
    labelOffset: { dx: 0, dy: -46 },
  },
  {
    id: "slide-06",
    kind: "peak",
    rankIndex: 4,
    isCrown: true,
    filename: "slide-06.png",
    peakId: "talgar",
    badge: "01 / 05 • ГЛАВНАЯ ВЕРШИНА",
    title: "Пик Талгар",
    elevation: "4 979 м",
    grade: "3А–5Б",
    type: "Высшая точка Заилийского Алатау",
    fact: "Почти пятитысячник, мощные ледники и многодневная экспедиция в суровых условиях.",
    nextHint: "Финал →",
    showTrack: false,
    closeup: { yaw: 2.58, pitch: 0.11, distKm: 12.2 },
    cropTop: 230,
    labelOffset: { dx: 0, dy: -46 },
  },
  {
    id: "slide-07",
    kind: "cta",
    filename: "slide-07.png",
    brandName: "Alatau Atlas",
    title: "Исследуй все эти пики в 3D",
    subtitle: "Рельеф, высоты, ключевые точки и маршруты Заилийского Алатау прямо в браузере.",
    url: "almaty-alatau-map.pages.dev",
    micro: "Бесплатно • Без скачивания • Ссылка в профиле",
  },
];

function startServer(port = 0) {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const rawUrl = (req.url || "/").split("?")[0];
      const urlPath = decodeURIComponent(rawUrl);

      // Mount /export-slides route cleanly outside dist/
      if (urlPath === "/export-slides" || urlPath === "/export-slides/") {
        const htmlPath = path.join(OUT_DIR, "index.html");
        if (fs.existsSync(htmlPath)) {
          res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
          fs.createReadStream(htmlPath).pipe(res);
          return;
        }
      }
      if (urlPath.startsWith("/export-slides/")) {
        const sub = path.basename(urlPath);
        const absSub = path.join(OUT_DIR, sub);
        if (absSub.startsWith(OUT_DIR) && fs.existsSync(absSub) && fs.statSync(absSub).isFile()) {
          const ct = MIME[path.extname(absSub).toLowerCase()] || "application/octet-stream";
          res.writeHead(200, { "Content-Type": ct, "Cache-Control": "no-store" });
          fs.createReadStream(absSub).pipe(res);
          return;
        }
        res.writeHead(404); res.end("Not found"); return;
      }

      const rel = urlPath === "/" ? "index.html" : urlPath.replace(/^\/+/, "");
      const abs = path.join(DIST_DIR, rel);
      if (!abs.startsWith(DIST_DIR) || !fs.existsSync(abs) || fs.statSync(abs).isDirectory()) {
        res.writeHead(404); res.end(); return;
      }
      const stat = fs.statSync(abs);
      const ct = MIME[path.extname(abs).toLowerCase()] || "application/octet-stream";
      if (req.headers.range) {
        const m = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range);
        if (m) {
          const s = Number(m[1]);
          const e = m[2] ? Math.min(Number(m[2]), stat.size - 1) : stat.size - 1;
          res.writeHead(206, {
            "Content-Type": ct,
            "Content-Range": `bytes ${s}-${e}/${stat.size}`,
            "Accept-Ranges": "bytes",
            "Content-Length": e - s + 1,
          });
          fs.createReadStream(abs, { start: s, end: e }).pipe(res);
          return;
        }
      }
      res.writeHead(200, { "Content-Type": ct, "Content-Length": stat.size, "Accept-Ranges": "bytes" });
      fs.createReadStream(abs).pipe(res);
    });
    server.on("error", reject);
    server.listen(port, "127.0.0.1", () => resolve({ server, port: server.address().port }));
  });
}

class CdpClient {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.nextId = 1;
    this.pending = new Map();
    this.ready = new Promise((res, rej) => {
      this.ws.addEventListener("open", res);
      this.ws.addEventListener("error", rej);
    });
    this.ws.addEventListener("message", (ev) => {
      const m = JSON.parse(String(ev.data));
      if (m.id && this.pending.has(m.id)) {
        const p = this.pending.get(m.id);
        this.pending.delete(m.id);
        if (m.error) p.rej(new Error(m.error.message || JSON.stringify(m.error)));
        else p.res(m.result);
      }
    });
  }
  send(method, params = {}) {
    const id = this.nextId++;
    return new Promise((res, rej) => {
      this.pending.set(id, { res, rej });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async eval(expression) {
    const r = await this.send("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (r.exceptionDetails) {
      throw new Error("JS eval error: " + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
    }
    return r.result?.value;
  }
  async screenshotPng(outPath, clip) {
    const params = { format: "png", captureBeyondViewport: true };
    if (clip) params.clip = clip;
    const { data } = await this.send("Page.captureScreenshot", params);
    const buf = Buffer.from(data, "base64");
    fs.writeFileSync(outPath, buf);
    return buf;
  }
  close() {
    try { this.ws.close(); } catch {}
  }
}

async function launchChrome(winW = SLIDE_W, winH = CAPTURE_H) {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "alatau-tiktok-chrome-"));
  const proc = spawn(CHROME, [
    "--headless=new",
    "--remote-debugging-port=0",
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-background-networking",
    "--disable-crash-reporter",
    "--disable-renderer-backgrounding",
    "--disable-background-timer-throttling",
    "--enable-webgl",
    "--ignore-gpu-blocklist",
    "--use-gl=angle",
    "--use-angle=metal",
    `--window-size=${winW},${winH}`,
    `--user-data-dir=${userDataDir}`,
    "about:blank",
  ], { stdio: ["ignore", "pipe", "pipe"] });

  let wsBase = null;
  let stderrBuf = "";
  proc.stderr.on("data", (d) => {
    stderrBuf += d.toString();
    const m = /DevTools listening on (ws:\/\/[^\s]+)/.exec(stderrBuf);
    if (m) wsBase = m[1];
  });
  for (let i = 0; i < 180 && !wsBase; i++) await sleep(100);
  if (!wsBase) {
    proc.kill("SIGKILL");
    throw new Error("Chrome failed to start:\n" + stderrBuf.slice(-1000));
  }
  const dbgPort = Number(new URL(wsBase).port);
  const targets = await (await fetch(`http://127.0.0.1:${dbgPort}/json/list`)).json();
  const cdp = new CdpClient((targets.find((t) => t.type === "page") || targets[0]).webSocketDebuggerUrl);
  await cdp.ready;
  return {
    cdp,
    async close() {
      cdp.close();
      try { proc.kill("SIGTERM"); } catch {}
      await sleep(200);
      try { proc.kill("SIGKILL"); } catch {}
      try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch {}
    },
  };
}

function escapeHtml(s) {
  return String(s ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function formatCoords(lat, lon) {
  return `${lat.toFixed(4)}° N · ${lon.toFixed(4)}° E`;
}

function extractBrandSvg() {
  const html = fs.readFileSync(path.join(DIST_DIR, "index.html"), "utf8");
  const m = /<symbol id="i-brand" viewBox="([^"]+)"([^>]*)>([\s\S]*?)<\/symbol>/.exec(html);
  if (!m) throw new Error("Could not find #i-brand symbol in index.html");
  return `<svg viewBox="${m[1]}"${m[2]} aria-hidden="true">${m[3]}</svg>`;
}

function extractOrbitSvg() {
  const html = fs.readFileSync(path.join(DIST_DIR, "index.html"), "utf8");
  const m = /<symbol id="i-orbit" viewBox="([^"]+)">([\s\S]*?)<\/symbol>/.exec(html);
  if (!m) return "";
  return `<svg viewBox="${m[1]}" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${m[2]}</svg>`;
}

function extractFontFaceCss(origin) {
  return `
@font-face {
  font-family: Inter;
  src: url("${origin}/assets/fonts/inter-latin.woff2?v=57") format("woff2");
  font-style: normal; font-weight: 100 900; font-display: block;
  unicode-range: U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+2074, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD;
}
@font-face {
  font-family: Inter;
  src: url("${origin}/assets/fonts/inter-cyrillic.woff2?v=57") format("woff2");
  font-style: normal; font-weight: 100 900; font-display: block;
  unicode-range: U+0301, U+0400-045F, U+0490-0491, U+04B0-04B1, U+2116;
}`;
}

function buildSlideHtml({ slide, bgDataUrl, phoneDataUrl, summitPt, coords, origin, brandSvg, orbitSvg }) {
  const fontCss = extractFontFaceCss(origin);

  const sharedCss = `
${fontCss}
:root {
  color-scheme: dark;
  --ink: #edf0e9;
  --muted: #9ea9a1;
  --quiet: #85928b;
  --bg: #141918;
  --bg-deep: #0b100e;
  --panel: #1a201e;
  --line: #343d37;
  --accent: #f1925b;
  --accent-warm: #ffc39b;
  --accent-soft: #e7a378;
  --mono: "SFMono-Regular", Consolas, "Liberation Mono", monospace;
}
* { box-sizing: border-box; margin: 0; padding: 0; }
html, body {
  width: ${SLIDE_W}px;
  height: ${SLIDE_H}px;
  overflow: hidden;
  background: var(--bg-deep);
  color: var(--ink);
  font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
  -webkit-font-smoothing: antialiased;
}
.slide {
  position: relative;
  width: ${SLIDE_W}px;
  height: ${SLIDE_H}px;
  overflow: hidden;
  background: var(--bg-deep);
}
.bg-photo {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}
/* Subtle atmospheric alpine vignette to preserve 3D richness while making text razor sharp */
.scrim-cover {
  position: absolute; inset: 0;
  background:
    linear-gradient(180deg,
      rgba(11, 16, 14, 0.72) 0%,
      rgba(11, 16, 14, 0.22) 22%,
      rgba(11, 16, 14, 0.14) 40%,
      rgba(11, 16, 14, 0.76) 66%,
      rgba(11, 16, 14, 0.94) 84%,
      rgba(10, 14, 12, 0.98) 100%),
    radial-gradient(ellipse 90% 45% at 46% 32%, rgba(241, 146, 91, 0.12) 0%, rgba(0, 0, 0, 0) 70%);
}
.scrim-peak {
  position: absolute; inset: 0;
  background:
    linear-gradient(180deg,
      rgba(11, 16, 14, 0.76) 0%,
      rgba(11, 16, 14, 0.26) 17%,
      rgba(11, 16, 14, 0.04) 36%,
      rgba(11, 16, 14, 0.14) 51%,
      rgba(11, 16, 14, 0.78) 65%,
      rgba(11, 16, 14, 0.95) 82%,
      rgba(10, 14, 12, 0.98) 100%);
}
.scrim-cta {
  position: absolute; inset: 0;
  background:
    radial-gradient(ellipse 85% 52% at 46% 45%, rgba(30, 44, 37, 0.56) 0%, rgba(12, 17, 15, 0.90) 64%, rgba(9, 13, 11, 0.97) 100%),
    radial-gradient(ellipse 65% 32% at 46% 74%, rgba(241, 146, 91, 0.14) 0%, transparent 72%);
}
/* Subtle architectural grid hairlines echoing ground-plane grid */
.guide-frame {
  position: absolute;
  top: ${SAFE.top}px;
  right: ${SAFE.right}px;
  bottom: ${SAFE.bottom}px;
  left: ${SAFE.left}px;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  z-index: 4;
}
.hairline-v {
  position: absolute;
  top: 0; bottom: 0;
  width: 1px;
  background: rgba(237, 240, 233, 0.075);
  pointer-events: none;
  z-index: 2;
}
.hairline-v.left { left: ${SAFE.left}px; }
.hairline-v.right { right: ${SAFE.right}px; }

/* Header matching Alatau Atlas .topbar / .welcome-brand */
.top-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding-bottom: 11px;
  border-bottom: 1px solid rgba(237, 240, 233, 0.13);
}
.brand-lockup {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}
.brand-lockup svg {
  width: 26px;
  height: 22px;
  flex: none;
}
.brand-word {
  font-size: 16px;
  line-height: 1;
  font-weight: 680;
  letter-spacing: -0.065em;
  color: var(--ink);
}
.brand-word strong {
  font-weight: 440;
  letter-spacing: -0.055em;
  color: #e1e5dd;
}
.top-meta {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 9.5px;
  font-weight: 600;
  letter-spacing: 0.12em;
  text-transform: uppercase;
  color: #cbd5cd;
  font-variant-numeric: tabular-nums;
}
.orbit-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 5px 9px;
  border-radius: 999px;
  border: 1px solid rgba(241, 146, 91, 0.56);
  background: rgba(20, 27, 24, 0.80);
  backdrop-filter: blur(10px);
  color: #ffd8be;
  font-size: 8.5px;
  font-weight: 640;
  letter-spacing: 0.13em;
  text-transform: uppercase;
  white-space: nowrap;
}
.orbit-pill svg {
  width: 12px;
  height: 12px;
  color: var(--accent);
}
.eyebrow {
  display: inline-flex;
  align-items: center;
  gap: 9px;
  font-size: 10px;
  line-height: 1.3;
  letter-spacing: 0.16em;
  text-transform: uppercase;
  font-weight: 650;
  color: var(--accent-warm);
}
.eyebrow-rule {
  display: inline-block;
  width: 18px;
  height: 1.5px;
  background: var(--accent);
  flex: none;
}
.swipe-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 6px 12px;
  border-radius: 999px;
  border: 1px solid rgba(241, 146, 91, 0.58);
  background: rgba(26, 32, 30, 0.82);
  color: #ffe0ca;
  font-size: 11px;
  font-weight: 620;
  letter-spacing: 0.01em;
  white-space: nowrap;
}
.micro-brand {
  font-family: var(--mono);
  font-size: 9px;
  letter-spacing: 0.18em;
  text-transform: uppercase;
  color: #9ea9a1;
}

/* Summit reticle projected over exact 3D mountain coordinates */
.summit-pin {
  position: absolute;
  z-index: 3;
  pointer-events: none;
  transform: translate(-50%, -50%);
}
.summit-ring {
  position: relative;
  width: 34px;
  height: 34px;
  border-radius: 50%;
  border: 1.8px solid rgba(241, 146, 91, 0.96);
  box-shadow: 0 0 0 1px rgba(10, 14, 12, 0.65), 0 0 0 6px rgba(241, 146, 91, 0.16), 0 0 22px rgba(0, 0, 0, 0.45);
}
.summit-ring::before,
.summit-ring::after {
  content: "";
  position: absolute;
  background: rgba(255, 224, 202, 0.85);
}
.summit-ring::before { left: 50%; top: -7px; bottom: -7px; width: 1px; transform: translateX(-50%); opacity: 0.45; }
.summit-ring::after { top: 50%; left: -7px; right: -7px; height: 1px; transform: translateY(-50%); opacity: 0.45; }
.summit-dot {
  position: absolute;
  left: 50%; top: 50%;
  width: 7px; height: 7px;
  border-radius: 50%;
  background: #ffd7bd;
  border: 1.5px solid #221b16;
  transform: translate(-50%, -50%);
  box-shadow: 0 0 10px rgba(241, 146, 91, 0.95);
}
.summit-stem {
  position: absolute;
  left: 50%;
  bottom: 100%;
  width: 1px;
  height: 22px;
  background: linear-gradient(180deg, rgba(241, 146, 91, 0.95) 0%, rgba(241, 146, 91, 0.25) 100%);
  transform: translateX(-50%);
}
.summit-tag {
  position: absolute;
  left: 50%;
  bottom: calc(100% + 22px);
  transform: translateX(-50%);
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 4px 9px;
  border-radius: 7px;
  background: rgba(16, 22, 19, 0.88);
  border: 1px solid rgba(241, 146, 91, 0.65);
  box-shadow: 0 8px 20px rgba(0, 0, 0, 0.50);
  white-space: nowrap;
  font-family: var(--mono);
  font-size: 10px;
  font-weight: 600;
  color: #ffe2ce;
  letter-spacing: 0.03em;
}
.summit-tag b {
  color: var(--accent);
  font-weight: 700;
}

/* Cover slide */
.cover-block {
  margin-top: auto;
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.cover-title {
  font-size: 42px;
  line-height: 0.98;
  font-weight: 650;
  letter-spacing: -0.055em;
  color: var(--ink);
  text-wrap: balance;
}
.cover-accent-line {
  width: 46px;
  height: 2px;
  background: var(--accent);
  border-radius: 2px;
}
.cover-sub {
  font-size: 16px;
  line-height: 1.38;
  color: #dce3d9;
  font-weight: 430;
  white-space: nowrap;
}
.cover-stats {
  display: flex;
  align-items: center;
  gap: 14px;
  padding: 10px 13px;
  border-radius: 12px;
  background: rgba(20, 26, 24, 0.80);
  border: 1px solid rgba(154, 178, 160, 0.22);
  backdrop-filter: blur(12px);
}
.cover-stat {
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.cover-stat dt {
  font-size: 8px;
  letter-spacing: 0.14em;
  text-transform: uppercase;
  color: #9ea9a1;
  font-weight: 600;
}
.cover-stat dd {
  font-family: var(--mono);
  font-size: 12.5px;
  font-weight: 650;
  color: #f3f6ef;
}
.cover-stat-sep {
  width: 1px;
  height: 24px;
  background: rgba(237, 240, 233, 0.14);
}
.bottom-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding-top: 12px;
  border-top: 1px solid rgba(237, 240, 233, 0.13);
}

/* Peak HUD card (slides 2-6) */
.peak-card {
  margin-top: auto;
  display: flex;
  flex-direction: column;
  gap: 11px;
  padding: 15px 15px 13px;
  border-radius: 16px;
  background: linear-gradient(180deg, rgba(22, 29, 26, 0.88) 0%, rgba(15, 20, 18, 0.94) 100%);
  border: 1px solid rgba(154, 178, 160, 0.26);
  box-shadow: 0 20px 50px rgba(0, 0, 0, 0.56), inset 0 1px 0 rgba(255, 255, 255, 0.08);
  backdrop-filter: blur(16px);
}
.peak-card.is-crown {
  border-color: rgba(241, 146, 91, 0.62);
  box-shadow: 0 20px 54px rgba(0, 0, 0, 0.62), 0 0 0 1px rgba(241, 146, 91, 0.18), inset 0 1px 0 rgba(255, 214, 186, 0.16);
}
.peak-badge-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.rank-badge {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 4px 8px;
  border-radius: 6px;
  border: 1px solid rgba(241, 146, 91, 0.52);
  background: rgba(241, 146, 91, 0.14);
  color: #ffd3b3;
  font-family: var(--mono);
  font-size: 9.5px;
  font-weight: 700;
  letter-spacing: 0.09em;
  text-transform: uppercase;
  white-space: nowrap;
}
.peak-card.is-crown .rank-badge {
  background: var(--accent);
  border-color: var(--accent);
  color: #211812;
  font-size: 8.8px;
  letter-spacing: 0.07em;
}
.coord-text {
  font-family: var(--mono);
  font-size: 8.5px;
  color: #8f9c92;
  letter-spacing: 0.02em;
  white-space: nowrap;
}
.peak-title {
  font-size: 31px;
  line-height: 1.02;
  font-weight: 660;
  letter-spacing: -0.05em;
  color: var(--ink);
}
.peak-title.is-long {
  font-size: 27px;
}
.peak-title.is-crown {
  font-size: 36px;
}
.metrics-grid {
  display: grid;
  grid-template-columns: minmax(0, 0.88fr) minmax(0, 0.82fr) minmax(0, 1.35fr);
  gap: 8px;
  padding: 9px 0;
  border-top: 1px solid rgba(237, 240, 233, 0.12);
  border-bottom: 1px solid rgba(237, 240, 233, 0.12);
}
.metric {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
}
.metric + .metric {
  padding-left: 8px;
  border-left: 1px solid rgba(237, 240, 233, 0.11);
}
.metric dt {
  font-size: 7.5px;
  letter-spacing: 0.13em;
  text-transform: uppercase;
  color: #96a399;
  font-weight: 620;
}
.metric dd {
  font-size: 12.5px;
  line-height: 1.18;
  font-weight: 640;
  color: #edf0e9;
  font-variant-numeric: tabular-nums;
}
.metric.is-accent dd {
  font-family: var(--mono);
  color: #ffb88a;
  font-size: 13px;
}
.metric.is-type dd {
  font-size: 10.6px;
  font-weight: 560;
  color: #d6dfd7;
}
.peak-fact {
  font-size: 12.6px;
  line-height: 1.44;
  color: #c8d2ca;
  font-weight: 420;
}
.peak-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-top: 1px;
}
.progress-dots {
  display: inline-flex;
  align-items: center;
  gap: 5px;
}
.progress-dots i {
  display: block;
  width: 14px;
  height: 2.5px;
  border-radius: 2px;
  background: rgba(237, 240, 233, 0.20);
}
.progress-dots i.is-done {
  background: rgba(241, 146, 91, 0.45);
}
.progress-dots i.is-active {
  width: 22px;
  background: var(--accent);
}
.next-label {
  font-family: var(--mono);
  font-size: 9.5px;
  font-weight: 600;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  color: #e9a980;
  white-space: nowrap;
}

/* Slide 7 CTA */
.cta-head {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 10px;
  margin-top: 10px;
}
.cta-title {
  font-size: 33px;
  line-height: 1.03;
  font-weight: 660;
  letter-spacing: -0.052em;
  color: var(--ink);
  text-wrap: balance;
}
.cta-sub {
  font-size: 13.5px;
  line-height: 1.42;
  color: #ced7cf;
  max-width: 34ch;
}
.phone-stage {
  display: flex;
  align-items: center;
  justify-content: center;
  flex: 1 1 auto;
  min-height: 0;
  padding: 10px 0;
}
.phone-frame {
  position: relative;
  width: 196px;
  height: 410px;
  padding: 7px;
  border-radius: 30px;
  background: linear-gradient(155deg, #434e47 0%, #1d2421 38%, #0e1311 100%);
  box-shadow:
    0 0 0 1px rgba(241, 146, 91, 0.34),
    0 28px 60px rgba(0, 0, 0, 0.72),
    0 8px 20px rgba(0, 0, 0, 0.50),
    inset 0 1px 0 rgba(255, 255, 255, 0.28);
}
.phone-screen {
  position: relative;
  width: 100%;
  height: 100%;
  border-radius: 23px;
  overflow: hidden;
  background: #141918;
}
.phone-screen img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  object-position: top center;
  display: block;
}
.phone-island {
  position: absolute;
  top: 7px;
  left: 50%;
  width: 52px;
  height: 13px;
  border-radius: 999px;
  background: #060807;
  transform: translateX(-50%);
  z-index: 2;
}
.cta-bottom {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: 9px;
}
.url-pill {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 9px;
  padding: 13px 16px;
  border-radius: 12px;
  background: var(--accent);
  color: #1f1712;
  font-size: 16.5px;
  font-weight: 700;
  letter-spacing: -0.025em;
  box-shadow: 0 14px 36px rgba(241, 146, 91, 0.28), inset 0 1px 0 rgba(255, 232, 214, 0.65);
}
.url-pill svg {
  width: 17px;
  height: 17px;
  flex: none;
}
.cta-micro {
  text-align: center;
  font-size: 10px;
  font-weight: 540;
  letter-spacing: 0.04em;
  color: #b4bfb6;
}
`;

  if (slide.kind === "cover") {
    return `<!doctype html><html lang="ru"><head><meta charset="utf-8"><style>${sharedCss}</style></head><body>
<div class="slide">
  <img class="bg-photo" src="${bgDataUrl}" alt="">
  <div class="scrim-cover"></div>
  <div class="hairline-v left"></div>
  <div class="hairline-v right"></div>
  <div class="guide-frame">
    <div class="top-bar">
      <div class="brand-lockup">${brandSvg}<span class="brand-word">Alatau <strong>Atlas</strong></span></div>
      <div class="top-meta">01 / 07</div>
    </div>
    <div class="cover-block">
      <div class="eyebrow"><span class="eyebrow-rule"></span><span>${escapeHtml(slide.eyebrow)}</span></div>
      <h1 class="cover-title">${escapeHtml(slide.title)}</h1>
      <div class="cover-accent-line"></div>
      <p class="cover-sub">${escapeHtml(slide.subtitle)}</p>
      <dl class="cover-stats">
        <div class="cover-stat"><dt>Высоты</dt><dd>4 213 — 4 979 м</dd></div>
        <div class="cover-stat-sep"></div>
        <div class="cover-stat"><dt>Категории</dt><dd>2Б — 5Б</dd></div>
        <div class="cover-stat-sep"></div>
        <div class="cover-stat"><dt>Формат</dt><dd>3D Рельеф</dd></div>
      </dl>
      <div class="bottom-row">
        <span class="micro-brand">${escapeHtml(slide.micro)}</span>
        <span class="swipe-pill">${escapeHtml(slide.cta)}</span>
      </div>
    </div>
  </div>
</div></body></html>`;
  }

  if (slide.kind === "peak") {
    const px = summitPt ? Math.max(82, Math.min(SLIDE_W - SAFE.right - 36, summitPt.x)) : 248;
    const py = summitPt ? Math.max(SAFE.top + 66, Math.min(470, summitPt.y)) : 330;
    const dots = [0, 1, 2, 3, 4].map((i) => {
      const cls = i === slide.rankIndex ? "is-active" : (i < slide.rankIndex ? "is-done" : "");
      return `<i class="${cls}"></i>`;
    }).join("");
    const titleCls = slide.isCrown ? "peak-title is-crown" : (slide.title.length > 18 ? "peak-title is-long" : "peak-title");

    return `<!doctype html><html lang="ru"><head><meta charset="utf-8"><style>${sharedCss}</style></head><body>
<div class="slide">
  <img class="bg-photo" src="${bgDataUrl}" alt="">
  <div class="scrim-peak"></div>
  <div class="hairline-v left"></div>
  <div class="hairline-v right"></div>

  <div class="summit-pin" style="left:${px.toFixed(1)}px;top:${py.toFixed(1)}px">
    <div class="summit-stem"></div>
    <div class="summit-tag"><b>▲</b><span>${escapeHtml(slide.elevation)}</span></div>
    <div class="summit-ring"><div class="summit-dot"></div></div>
  </div>

  <div class="guide-frame">
    <div class="top-bar">
      <div class="brand-lockup">${brandSvg}<span class="brand-word">Alatau <strong>Atlas</strong></span></div>
      <div class="orbit-pill">${orbitSvg}<span>Обзор вблизи</span></div>
    </div>

    <div class="peak-card${slide.isCrown ? " is-crown" : ""}">
      <div class="peak-badge-row">
        <span class="rank-badge">${escapeHtml(slide.badge)}</span>
        <span class="coord-text">${escapeHtml(coords)}</span>
      </div>
      <h2 class="${titleCls}">${escapeHtml(slide.title)}</h2>
      <dl class="metrics-grid">
        <div class="metric is-accent"><dt>Высота</dt><dd>${escapeHtml(slide.elevation)}</dd></div>
        <div class="metric"><dt>Сложность</dt><dd>${escapeHtml(slide.grade)}</dd></div>
        <div class="metric is-type"><dt>Тип</dt><dd>${escapeHtml(slide.type)}</dd></div>
      </dl>
      <p class="peak-fact">${escapeHtml(slide.fact)}</p>
      <div class="peak-footer">
        <div class="progress-dots">${dots}</div>
        <span class="next-label">${escapeHtml(slide.nextHint)}</span>
      </div>
    </div>
  </div>
</div></body></html>`;
  }

  // Slide 7 — CTA
  return `<!doctype html><html lang="ru"><head><meta charset="utf-8"><style>${sharedCss}</style></head><body>
<div class="slide">
  <img class="bg-photo" src="${bgDataUrl}" alt="" style="filter:blur(6px) brightness(0.62) saturate(0.88); transform:scale(1.06);">
  <div class="scrim-cta"></div>
  <div class="hairline-v left"></div>
  <div class="hairline-v right"></div>
  <div class="guide-frame">
    <div class="top-bar">
      <div class="brand-lockup">${brandSvg}<span class="brand-word">Alatau <strong>Atlas</strong></span></div>
      <div class="top-meta">07 / 07</div>
    </div>

    <div class="cta-head">
      <div class="eyebrow"><span class="eyebrow-rule"></span><span>ИНТЕРАКТИВНЫЙ 3D АТЛАС</span></div>
      <h2 class="cta-title">${escapeHtml(slide.title).replace(/ в 3D$/, "&nbsp;в&nbsp;3D")}</h2>
      <p class="cta-sub">${escapeHtml(slide.subtitle)}</p>
    </div>

    <div class="phone-stage">
      <div class="phone-frame">
        <div class="phone-island"></div>
        <div class="phone-screen">
          <img src="${phoneDataUrl}" alt="Alatau Atlas mobile interface">
        </div>
      </div>
    </div>

    <div class="cta-bottom">
      <div class="url-pill">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/></svg>
        <span>${escapeHtml(slide.url)}</span>
      </div>
      <p class="cta-micro">${escapeHtml(slide.micro)}</p>
    </div>
  </div>
</div></body></html>`;
}

function buildGalleryHtml() {
  const brandSvg = extractBrandSvg();
  const cards = SLIDES.map((s, idx) => `
    <article class="card">
      <div class="preview-wrap" data-slide="${s.filename}">
        <img src="./${s.filename}" alt="${escapeHtml(s.title)}" loading="eager">
        <div class="safe-overlay" aria-hidden="true">
          <div class="sz-top"><span>180px</span></div>
          <div class="sz-bottom"><span>340px (TikTok caption &amp; audio)</span></div>
          <div class="sz-right"><span>140px</span></div>
          <div class="sz-left"><span>60</span></div>
        </div>
      </div>
      <div class="card-meta">
        <div>
          <strong>0${idx + 1} · ${escapeHtml(s.title)}</strong>
          <span>${s.filename} · 1080×1920</span>
        </div>
        <a class="dl-btn" href="./${s.filename}" download="${s.filename}">Скачать PNG</a>
      </div>
    </article>`).join("");

  return `<!doctype html>
<html lang="ru">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Alatau Atlas — TikTok Carousel Export (1080×1920)</title>
<style>
  @font-face { font-family: Inter; src: url("/assets/fonts/inter-latin.woff2?v=57") format("woff2"); font-weight: 100 900; font-display: swap; }
  @font-face { font-family: Inter; src: url("/assets/fonts/inter-cyrillic.woff2?v=57") format("woff2"); font-weight: 100 900; font-display: swap; }
  :root { color-scheme: dark; --bg: #111614; --panel: #1a201e; --line: #343d37; --ink: #edf0e9; --muted: #9ea9a1; --accent: #f1925b; --mono: "SFMono-Regular", Consolas, monospace; }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { background: var(--bg); color: var(--ink); font-family: Inter, -apple-system, sans-serif; min-height: 100vh; padding: 28px 24px 60px; }
  header { max-width: 1460px; margin: 0 auto 24px; padding-bottom: 18px; border-bottom: 1px solid var(--line); display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 16px; }
  .brand { display: flex; align-items: center; gap: 11px; }
  .brand svg { width: 34px; height: 28px; }
  .brand h1 { font-size: 1.25rem; font-weight: 660; letter-spacing: -0.04em; }
  .brand p { font-size: 0.8rem; color: var(--muted); }
  .actions { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; }
  button, .dl-all { display: inline-flex; align-items: center; gap: 8px; height: 40px; padding: 0 16px; border-radius: 9px; font-size: 0.84rem; font-weight: 620; cursor: pointer; text-decoration: none; border: 1px solid var(--line); background: var(--panel); color: var(--ink); }
  button[aria-pressed="true"] { border-color: var(--accent); background: rgba(241,146,91,0.18); color: #ffd9bf; }
  .dl-all { background: var(--accent); border-color: var(--accent); color: #1f1712; }
  .grid { max-width: 1460px; margin: 0 auto; display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: 20px; }
  .card { background: var(--panel); border: 1px solid var(--line); border-radius: 14px; overflow: hidden; display: flex; flex-direction: column; }
  .preview-wrap { position: relative; aspect-ratio: 9 / 16; background: #0a0e0c; overflow: hidden; cursor: zoom-in; }
  .preview-wrap img { width: 100%; height: 100%; object-fit: cover; display: block; }
  .safe-overlay { position: absolute; inset: 0; pointer-events: none; opacity: 0; transition: opacity 0.16s ease; }
  body.show-safe .safe-overlay { opacity: 1; }
  .safe-overlay > div { position: absolute; background: rgba(241, 146, 91, 0.22); border: 1px dashed rgba(255, 195, 155, 0.85); color: #ffe5d2; font: 600 10px/1 var(--mono); display: flex; align-items: center; justify-content: center; text-align: center; }
  .sz-top { top: 0; left: 0; right: 0; height: 9.375%; border-width: 0 0 1px 0 !important; }
  .sz-bottom { bottom: 0; left: 0; right: 0; height: 17.708%; border-width: 1px 0 0 0 !important; }
  .sz-right { top: 9.375%; bottom: 17.708%; right: 0; width: 12.963%; border-width: 0 0 0 1px !important; writing-mode: vertical-rl; }
  .sz-left { top: 9.375%; bottom: 17.708%; left: 0; width: 5.556%; border-width: 0 1px 0 0 !important; writing-mode: vertical-rl; font-size: 8px !important; }
  .card-meta { padding: 12px 13px; display: flex; align-items: center; justify-content: space-between; gap: 10px; border-top: 1px solid var(--line); }
  .card-meta strong { display: block; font-size: 0.82rem; font-weight: 630; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 150px; }
  .card-meta span { font-family: var(--mono); font-size: 0.7rem; color: var(--muted); }
  .dl-btn { padding: 7px 11px; border-radius: 7px; border: 1px solid rgba(241,146,91,0.5); background: rgba(241,146,91,0.12); color: #ffd9bf; text-decoration: none; font-size: 0.76rem; font-weight: 600; white-space: nowrap; }
  .dl-btn:hover { background: rgba(241,146,91,0.26); }
  dialog { background: transparent; border: 0; padding: 0; max-width: 92vw; max-height: 94vh; margin: auto; }
  dialog::backdrop { background: rgba(5, 8, 7, 0.88); backdrop-filter: blur(8px); }
  dialog img { max-height: 92vh; max-width: 92vw; border-radius: 12px; display: block; box-shadow: 0 30px 90px rgba(0,0,0,0.8); }
</style>
</head>
<body>
<header>
  <div class="brand">
    ${brandSvg}
    <div>
      <h1>Alatau Atlas · Экспорт TikTok-карусели</h1>
      <p>7 вертикальных слайдов 1080×1920 (9:16) · Тема: «Топ-5 самых сложных пиков Алматы» · Safe Zones: 180 / 340 / 140 / 60 px</p>
    </div>
  </div>
  <div class="actions">
    <button type="button" id="toggle-safe" aria-pressed="false">Показать Safe Zones</button>
    <button type="button" id="download-all" class="dl-all">Скачать все 7 слайдов</button>
  </div>
</header>
<main class="grid">${cards}</main>
<dialog id="lightbox"><img id="lightbox-img" alt=""></dialog>
<script>
  const files = ${JSON.stringify(SLIDES.map((s) => s.filename))};
  const safeBtn = document.getElementById("toggle-safe");
  safeBtn.onclick = () => {
    const on = document.body.classList.toggle("show-safe");
    safeBtn.setAttribute("aria-pressed", String(on));
  };
  document.getElementById("download-all").onclick = async () => {
    for (const f of files) {
      const a = document.createElement("a");
      a.href = "./" + f;
      a.download = f;
      document.body.append(a);
      a.click();
      a.remove();
      await new Promise((r) => setTimeout(r, 220));
    }
  };
  const lb = document.getElementById("lightbox");
  const lbImg = document.getElementById("lightbox-img");
  document.querySelectorAll(".preview-wrap").forEach((el) => {
    el.onclick = () => { lbImg.src = "./" + el.dataset.slide; lb.showModal(); };
  });
  lb.onclick = () => lb.close();
</script>
</body>
</html>`;
}

async function waitSettleFrames(cdp, count = 14) {
  await cdp.eval(`new Promise((resolve) => {
    let n = 0;
    const step = () => {
      window.__alatauAtlasBridge?.requestDraw?.(true);
      if (++n >= ${count}) resolve(true);
      else requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  })`);
}

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });

  if (SERVE_ONLY) {
    if (!fs.existsSync(path.join(OUT_DIR, "index.html"))) {
      fs.writeFileSync(path.join(OUT_DIR, "index.html"), buildGalleryHtml());
    }
    const { port } = await startServer(SERVE_PORT);
    console.log(`Export gallery ready at: http://127.0.0.1:${port}/export-slides`);
    console.log("Press Ctrl+C to stop.");
    return;
  }

  console.log(`Starting local server for ./dist (layer=${LAYER_ARG})...`);
  const { server, port } = await startServer(0);
  const origin = `http://127.0.0.1:${port}`;
  const { cdp, close } = await launchChrome(SLIDE_W, CAPTURE_H);

  const brandSvg = extractBrandSvg();
  const orbitSvg = extractOrbitSvg();

  try {
    await cdp.send("Page.enable");
    await cdp.send("Runtime.enable");
    await cdp.send("Emulation.setDeviceMetricsOverride", {
      width: SLIDE_W,
      height: CAPTURE_H,
      deviceScaleFactor: DPR,
      mobile: false,
    });

    console.log("Loading live Alatau Atlas WebGL2 app...");
    await cdp.send("Page.navigate", { url: origin + "/" });

    // Wait for first frame, fonts, tracks, and cartographia unified catalog
    for (let i = 0; i < 200; i++) {
      const ok = await cdp.eval(`Boolean(
        window.__atlasFirstFrameAt > 0 &&
        window.__alatauAtlasBridge &&
        window.__alatauAtlasBridge.getRendererType() === "webgl2"
      )`).catch(() => false);
      if (ok) break;
      await sleep(150);
    }

    await cdp.eval(`(async () => {
      document.body.dataset.exportMode = "1";
      window.__atlasEnter?.(true);
      await document.fonts.ready;
      if (window.__alatauTracksReady) {
        try { await Promise.race([window.__alatauTracksReady, new Promise(r => setTimeout(r, 8000))]); } catch {}
      }
      // Maximize rendering quality
      const qSel = document.getElementById("quality-mode");
      if (qSel) { qSel.value = "high"; qSel.dispatchEvent(new Event("change")); }
      const exagEl = document.getElementById("height-scale");
      if (exagEl) { exagEl.value = "${EXAG_ARG}"; exagEl.dispatchEvent(new Event("input")); }
      const layerBtn = document.querySelector('[data-layer="${LAYER_ARG}"]');
      if (layerBtn) layerBtn.click();
      // Enable clean cartographia vectors (trails subtle on satellite, water/roads off on close-up)
      if (window.__alatauCarto?.setLayer) {
        window.__alatauCarto.setLayer("enabled", true);
        window.__alatauCarto.setLayer("roads", ${LAYER_ARG === "relief" ? "true" : "false"});
        window.__alatauCarto.setLayer("water", ${LAYER_ARG === "relief" ? "true" : "false"});
        window.__alatauCarto.setLayer("mountain_paths", true);
        window.__alatauCarto.setLayer("cliffs_ridges", false);
        window.__alatauCarto.setLayer("protected", false);
        window.__alatauCarto.setLayer("ice", false);
      }
      // Hide UI chrome & floating DOM pins so raw WebGL2 renders ultra clean
      const st = document.createElement("style");
      st.id = "tiktok-capture-style";
      st.textContent = \`
        html, body { width: ${SLIDE_W}px !important; height: ${CAPTURE_H}px !important; overflow: hidden !important; margin: 0 !important; background: #0c110f !important; }
        body { --top: 0px !important; --foot: 0px !important; grid-template-rows: minmax(0, 1fr) !important; }
        .workspace { grid-row: 1 / -1 !important; grid-template-columns: minmax(0, 1fr) !important; width: ${SLIDE_W}px !important; height: ${CAPTURE_H}px !important; }
        .stage { grid-column: 1 / -1 !important; grid-row: 1 / -1 !important; width: ${SLIDE_W}px !important; height: ${CAPTURE_H}px !important; }
        .topbar, .statusbar, .sidebar, #sidebar-toggle, .sheet-shade, .mobile-nav, .mobile-quick-chips,
        .map-header, .legend, #map-scale, .view-toggle, .map-tools, #avalanche-legend, #wx-legend,
        #install-nudge, #support-nudge, #welcome, #closeup-hud, #marker-layer, #leader-lines-canvas,
        #carto-labels, #route-endpoints, .atlas-toast, #region-loading, #nav-panel {
          display: none !important; opacity: 0 !important; visibility: hidden !important;
        }
      \`;
      document.head.appendChild(st);
      // Force full DPR 2.0 and non-moving maximum LOD
      const r = window.__alatauAtlasBridge.getRenderer();
      if (r && !r.__tkLocked) {
        r.__tkOrigResize = r.resize.bind(r);
        r.resize = (w, h) => r.__tkOrigResize(w, h, ${DPR});
        const origDraw = r.draw.bind(r);
        r.draw = (cam, state) => origDraw(cam, state ? { ...state, moving: false } : state);
        r.__tkLocked = true;
      }
      window.dispatchEvent(new Event("resize"));
      return true;
    })()`);

    // Wait for cartographia unified catalog (osm:node/5578960829) & detail/satellite textures
    for (let i = 0; i < 80; i++) {
      const ready = await cdp.eval(`Boolean(window.__alatauAtlasBridge.getUnifiedItem("osm:node/5578960829"))`).catch(() => false);
      if (ready) break;
      await sleep(200);
    }
    await sleep(1600);
    await waitSettleFrames(cdp, 18);

    const bgAssets = new Map();
    const peakMeta = new Map();

    // Helper: wait for WebGL2 satellite tiles + carto vectors to settle completely
    async function waitForSatelliteAndFrames(label) {
      await cdp.eval(`(async () => {
        const b = window.__alatauAtlasBridge;
        const r = b.getRenderer();
        const ctrl = b.getCamera()._ctrl;
        if (r?.cartoGpu?.ensureTilesForCamera) {
          try { await r.cartoGpu.ensureTilesForCamera(ctrl); } catch {}
        }
        // Pump frames so satellite tiles request & decode
        const pump = (n) => new Promise((res) => {
          let i = 0;
          const step = () => { b.requestDraw(true); if (++i >= n) res(); else requestAnimationFrame(step); };
          requestAnimationFrame(step);
        });
        await pump(10);
        // Wait until satellite tile layer has zero in-flight requests (up to 9s)
        const st = r?.satTiles;
        const t0 = performance.now();
        while (st && performance.now() - t0 < 9000) {
          const busy = (st.inFlight?.size || 0) + (st.queue?.length || 0);
          const readyCount = st.tiles?.size || st.cache?.size || 0;
          b.requestDraw(true);
          if (busy === 0 && (readyCount > 0 || performance.now() - t0 > 2400)) break;
          await new Promise((res) => setTimeout(res, 180));
        }
        await pump(14);
        return { layer: b.getBaseLayer(), busy: (st?.inFlight?.size || 0), tiles: (st?.tiles?.size || st?.cache?.size || 0) };
      })()`).then((s) => {
        console.log(`  [${label}] settled: layer=${s?.layer}, satBusy=${s?.busy}, satTiles=${s?.tiles}`);
      }).catch(() => {});
    }

    // 1. Capture Slide 1 dramatic ridge hero view
    const cover = SLIDES[0];
    console.log("Capturing raw 3D ridge hero for slide-01...");
    await cdp.eval(`(() => {
      const b = window.__alatauAtlasBridge;
      b.exitCloseUp?.(false);
      b.hideTrack?.(false);
      b.cancelAnimation?.();
      const cam = b.getCamera();
      cam.cameraProjection = "realistic";
      const w = b.toWorld(${cover.camera.lon}, ${cover.camera.lat});
      const ctrl = cam._ctrl;
      ctrl._pivotLocked = false;
      ctrl._userAdjusted = true;
      ctrl.invalidateZoomAnchor();
      ctrl.orbitState.targetX = w.x;
      ctrl.orbitState.targetZ = w.z;
      ctrl.orbitState.yaw = ${cover.camera.yaw};
      ctrl.orbitState.pitch = ${cover.camera.pitch};
      ctrl.orbitState.distanceKm = ${cover.camera.distKm};
      ctrl.refresh();
      b.requestDraw(true);
    })()`);
    await waitForSatelliteAndFrames("slide-01");
    const coverBuf = await cdp.screenshotPng(path.join(OUT_DIR, "_bg-slide-01.png"), {
      x: 0, y: cover.cropTop, width: SLIDE_W, height: SLIDE_H, scale: 1,
    });
    bgAssets.set("slide-01", "data:image/png;base64," + coverBuf.toString("base64"));

    // 2. Capture Slides 2-6 using the NEW "Обзор вблизи" (startCloseUp) feature!
    for (const slide of SLIDES.filter((s) => s.kind === "peak")) {
      console.log(`Capturing 3D close-up ("Обзор вблизи") for ${slide.id}: ${slide.title}...`);
      const info = await cdp.eval(`(async () => {
        const b = window.__alatauAtlasBridge;
        const id = ${JSON.stringify(slide.peakId)};
        const item = b.getUnifiedItem(id) || b.PEAKS.find((p) => p.id === id);
        if (!item) return { found: false };
        b.focusPeak(id);
        await new Promise((r) => setTimeout(r, 80));
        if (${JSON.stringify(Boolean(slide.showTrack))}) {
          const toggle = document.querySelector("#peak-detail .track-toggle");
          if (toggle && toggle.getAttribute("aria-pressed") !== "true") {
            toggle.click();
            await new Promise((r) => setTimeout(r, 60));
          }
        }
        // Invoke the newly introduced close-up overview feature ("Обзор вблизи")
        b.startCloseUp(item, "close");
        // Cancel the automatic fly-in tween cleanly (like a user gesture) so we can frame the exact hero angle while staying in closeup-active mode
        const glC = document.querySelector("#stage canvas");
        if (glC) glC.dispatchEvent(new WheelEvent("wheel", { deltaY: 0, bubbles: true, cancelable: true }));
        b.setCloseUpOrbit(false);
        b.cancelAnimation?.();
        const cam = b.getCamera();
        const ctrl = cam._ctrl;
        const w = b.toWorld(item.lon, item.lat);
        ctrl._pivotLocked = false;
        ctrl._userAdjusted = true;
        ctrl.invalidateZoomAnchor();
        ctrl.orbitState.targetX = w.x;
        ctrl.orbitState.targetZ = w.z;
        ctrl.orbitState.yaw = ${slide.closeup.yaw};
        ctrl.orbitState.pitch = ${slide.closeup.pitch};
        ctrl.orbitState.distanceKm = ${slide.closeup.distKm};
        ctrl.refresh();
        b.requestDraw(true);
        return {
          found: true,
          closeUpActive: b.isCloseUpActive(),
          lat: item.lat,
          lon: item.lon,
          hasTrack: Boolean(b.getVisibleTrack()),
        };
      })()`);

      if (!info?.found) {
        console.warn(`  WARNING: ${slide.peakId} not found in live catalog, falling back to coordinates.`);
      }
      await waitForSatelliteAndFrames(slide.id);

      const proj = await cdp.eval(`(() => {
        const b = window.__alatauAtlasBridge;
        const id = ${JSON.stringify(slide.peakId)};
        const item = b.getUnifiedItem(id) || b.PEAKS.find((p) => p.id === id) || ${JSON.stringify(slide.fallbackCoords || null)};
        if (!item) return null;
        const p = b.projectGeoPoint(item.lon, item.lat);
        const os = b.getCamera()._ctrl?.orbitState;
        return { x: p.x, y: p.y, visible: p.visible, lat: item.lat, lon: item.lon, distKm: os?.distanceKm, pitch: os?.pitch, yaw: os?.yaw };
      })()`);

      const buf = await cdp.screenshotPng(path.join(OUT_DIR, `_bg-${slide.id}.png`), {
        x: 0, y: slide.cropTop, width: SLIDE_W, height: SLIDE_H, scale: 1,
      });
      bgAssets.set(slide.id, "data:image/png;base64," + buf.toString("base64"));
      peakMeta.set(slide.id, {
        summitPt: proj ? { x: proj.x, y: proj.y - slide.cropTop } : null,
        coords: formatCoords(proj?.lat ?? slide.fallbackCoords?.lat ?? 43.05, proj?.lon ?? slide.fallbackCoords?.lon ?? 77.11),
      });
      console.log(`  closeUpActive=${info?.closeUpActive}, hasTrack=${info?.hasTrack}, cam=(d=${proj?.distKm?.toFixed(2)}km, p=${proj?.pitch?.toFixed(2)}, y=${proj?.yaw?.toFixed(2)}), summitScreen=(${proj?.x?.toFixed(1)}, ${(proj?.y - slide.cropTop)?.toFixed(1)})`);
    }

    // 3. Capture real mobile UI screenshot for Slide 7 smartphone mockup
    console.log("Capturing live mobile UI screenshot for slide-07 smartphone...");
    await cdp.eval(`(() => {
      document.getElementById("tiktok-capture-style")?.remove();
      const b = window.__alatauAtlasBridge;
      b.exitCloseUp?.(false);
      b.hideTrack?.(false);
      b.deselect?.();
      const r = b.getRenderer();
      if (r && r.__tkOrigResize) {
        r.resize = (w, h) => r.__tkOrigResize(w, h, ${DPR});
      }
      // Hide install/support nudges so phone UI looks super crisp
      const clean = document.createElement("style");
      clean.id = "phone-ui-clean";
      clean.textContent = "#install-nudge, #support-nudge, .atlas-toast, .mobile-quick-chips { display: none !important; }";
      document.head.appendChild(clean);
    })()`);
    await cdp.send("Emulation.setDeviceMetricsOverride", {
      width: 390,
      height: 820,
      deviceScaleFactor: DPR,
      mobile: true,
    });
    await sleep(350);
    await cdp.eval(`(() => {
      const b = window.__alatauAtlasBridge;
      b.focusPeak("nursultan");
      const cam = b.getCamera();
      const w = b.toWorld(77.12012, 43.08605);
      const ctrl = cam._ctrl;
      ctrl._pivotLocked = false;
      ctrl._userAdjusted = true;
      ctrl.orbitState.targetX = w.x;
      ctrl.orbitState.targetZ = w.z;
      ctrl.orbitState.yaw = 2.72;
      ctrl.orbitState.pitch = 0.34;
      ctrl.orbitState.distanceKm = 7.2;
      ctrl.refresh();
      b.requestDraw(true);
    })()`);
    await waitForSatelliteAndFrames("phone");
    const phoneBuf = await cdp.screenshotPng(path.join(OUT_DIR, "_bg-phone.png"), {
      x: 0, y: 0, width: 390, height: 820, scale: 1,
    });
    const phoneDataUrl = "data:image/png;base64," + phoneBuf.toString("base64");

    // 4. Composite all 7 crisp slides at exact 540x960 @ 2x DPR (= 1080x1920)
    await cdp.send("Emulation.setDeviceMetricsOverride", {
      width: SLIDE_W,
      height: SLIDE_H,
      deviceScaleFactor: DPR,
      mobile: false,
    });

    for (const slide of SLIDES) {
      console.log(`Rendering final ${slide.filename} (1080x1920)...`);
      const meta = peakMeta.get(slide.id) || { summitPt: null, coords: "" };
      const bgDataUrl = slide.kind === "cta" ? bgAssets.get("slide-06") : bgAssets.get(slide.id);
      const html = buildSlideHtml({
        slide,
        bgDataUrl,
        phoneDataUrl,
        summitPt: meta.summitPt,
        coords: meta.coords,
        origin,
        brandSvg,
        orbitSvg,
      });
      const tmpHtmlPath = path.join(OUT_DIR, `_compose-${slide.id}.html`);
      fs.writeFileSync(tmpHtmlPath, html);
      await cdp.send("Page.navigate", { url: origin + `/export-slides/_compose-${slide.id}.html` });
      await sleep(250);
      await cdp.eval(`document.fonts.ready.then(() => Promise.all([...document.images].map(img => img.complete ? null : new Promise(r => { img.onload = r; img.onerror = r; }))))`);
      await waitSettleFrames(cdp, 3);
      await cdp.screenshotPng(path.join(OUT_DIR, slide.filename), {
        x: 0, y: 0, width: SLIDE_W, height: SLIDE_H, scale: 1,
      });
      if (!KEEP_BG) fs.rmSync(tmpHtmlPath, { force: true });
    }

    if (!KEEP_BG) {
      for (const f of fs.readdirSync(OUT_DIR)) {
        if (f.startsWith("_bg-") || f.startsWith("_compose-")) {
          fs.rmSync(path.join(OUT_DIR, f), { force: true });
        }
      }
    }

    fs.writeFileSync(path.join(OUT_DIR, "index.html"), buildGalleryHtml());
    console.log(`\nDONE! Generated 7 slides (1080x1920) + gallery in:\n  ${OUT_DIR}`);
  } finally {
    await close();
    server.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
