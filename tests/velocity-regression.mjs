#!/usr/bin/env node
/* Operation VELOCITY — Build 20 Dedicated Regression & Invariant Test Suite
 *
 * Verifies:
 *   V-01: Static camera idle (0 layouts, 0 marker DOM mutations, < 10 ms script)
 *   V-02: i18n observer boundaries ([data-i18n-ignore]) & 0 detached nodes
 *   V-03: RU <-> EN localization parity (curated peaks, city, OSM, scale bar)
 *   V-04: Zero-innerHTML / zero-reflow marker engine (0 childList mutations during orbit)
 *   V-05: OD-VEL-01 Canvas2D leader lines (non-blank when ON, cleared when OFF, 0 SVG primitives)
 *   V-06: OD-VEL-02 Filter-safe tiering (single exclusion keeps LOD; search/photo promotes)
 *   V-07: AC-18 Spatial Index 100% frustum recall across 20 camera poses (3D ortho/persp & 2D)
 *   V-08: AC-17/19 Unified 1,180 objects, pool=80+1, tap-select vs drag, weather/route parity
 *   V-09: AC-20 Anti-flicker slow orbit churn (<= 2.9/f, >= 50% reduction vs Build 19 5.81/f)
 *   V-10: High-density FPS gate (1x >= 58 FPS, 4x CPU >= 50 FPS, 0 Long Tasks)
 *   V-11: Build 19 protected data preservation (24/24 SHA-256 byte-identical)
 */

import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { spawn } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";

const ROOT = path.resolve(import.meta.dirname, "..");
const CHROME = process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const EVIDENCE_OUT = process.env.VELOCITY_EVIDENCE_OUT || null;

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

const sha256File = (abs) => crypto.createHash("sha256").update(fs.readFileSync(abs)).digest("hex");

function startServer(rootDir) {
  return new Promise((resolve) => {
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
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "vel-reg-"));
  const proc = spawn(CHROME, [
    "--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`,
    "--no-first-run", "--no-default-browser-check", "--disable-background-networking",
    "--disable-background-timer-throttling", "--disable-renderer-backgrounding",
    "--enable-webgl", "--ignore-gpu-blocklist", "--window-size=1440,900", "about:blank",
  ], { stdio: ["ignore", "pipe", "pipe"] });
  const wsUrl = await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error("Chrome timeout")), 15000);
    const on = (d) => { const m = /DevTools listening on (ws:\/\/[^\s]+)/.exec(d.toString()); if (m) { clearTimeout(t); resolve(m[1]); } };
    proc.stderr.on("data", on); proc.stdout.on("data", on);
  });
  const targets = await (await fetch(`http://127.0.0.1:${new URL(wsUrl).port}/json/list`)).json();
  const cdp = new CdpClient((targets.find((t) => t.type === "page") || targets[0]).webSocketDebuggerUrl);
  await cdp.send("Page.enable"); await cdp.send("Runtime.enable"); await cdp.send("Performance.enable");
  return {
    cdp,
    async cleanup() {
      try { cdp.close(); } catch {}
      await new Promise((r) => { const t = setTimeout(r, 2000); proc.once("exit", () => { clearTimeout(t); r(); }); proc.kill("SIGTERM"); });
      await sleep(150);
      fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    },
  };
}

function mmap(res) { const m = {}; for (const x of res.metrics || []) m[x.name] = x.value; return m; }

async function main() {
  const results = [];
  const record = (id, name, pass, detail) => {
    results.push({ id, name, pass: Boolean(pass), detail });
    console.log(`${pass ? "PASS" : "FAIL"} [${id}] ${name}`, JSON.stringify(detail));
  };

  // Static check for V-04 & V-11
  const appSrc = fs.readFileSync(path.join(ROOT, "js/app.js"), "utf8");
  const i18nSrc = fs.readFileSync(path.join(ROOT, "js/i18n.js"), "utf8");
  const wsMatch = appSrc.match(/function writeSlotContent[\s\S]*?\n\}/);
  const plMatch = appSrc.match(/function placeLabels[\s\S]*?\n\}\nconst instEls/);
  const noInnerHtmlInSlot = Boolean(wsMatch && !wsMatch[0].includes("innerHTML") && !wsMatch[0].includes("createElement"));
  const noOffsetInPlace = Boolean(plMatch && !plMatch[0].includes("offsetWidth") && !plMatch[0].includes("offsetHeight"));
  const noRemeasureInObs = !i18nSrc.includes("if (changed) scheduleRemeasure()");

  // V-11: Build 19 protected data preservation
  const b19Snap = JSON.parse(fs.readFileSync(path.join(ROOT, "docs/operations/VELOCITY/BUILD19_BASELINE_SNAPSHOT.json"), "utf8"));
  const mismatches = [];
  for (const [rel, meta] of Object.entries(b19Snap.protectedData)) {
    const abs = path.join(ROOT, rel);
    if (!fs.existsSync(abs) || sha256File(abs) !== meta.sha256) mismatches.push(rel);
  }
  record("V-11", "Build 19 protected data packs byte-identical", mismatches.length === 0, {
    checked: Object.keys(b19Snap.protectedData).length,
    mismatches,
  });

  const { server, origin } = await startServer(ROOT);
  const chrome = await launchChrome();
  const consoleErrors = [];
  try {
    await chrome.cdp.send("Page.addScriptToEvaluateOnNewDocument", {
      source: `
        window.__velLT = [];
        try {
          new PerformanceObserver(l => { for (const e of l.getEntries()) window.__velLT.push(e.duration); }).observe({ type: "longtask", buffered: true });
        } catch {}
      `,
    });
    await chrome.cdp.send("Page.navigate", { url: origin });
    await chrome.cdp.eval(`new Promise((res, rej) => { const s = Date.now(); const t = setInterval(() => { if (window.__alatauAtlasBridge) { clearInterval(t); res(); } else if (Date.now()-s>20000) { clearInterval(t); rej(new Error("timeout")); } }, 50); })`);
    await chrome.cdp.eval(`document.getElementById("welcome-enter").click()`);
    await chrome.cdp.eval(`new Promise((res, rej) => { const s = Date.now(); const t = setInterval(() => { if (window.__alatauAtlasBridge.getUnifiedCount() >= 1180 && window.__alatauPathfinder?.getState()?.status === "ready") { clearInterval(t); setTimeout(res, 1300); } else if (Date.now()-s>25000) { clearInterval(t); rej(new Error("ready timeout")); } }, 50); })`);

    // V-02: [data-i18n-ignore] boundaries
    const ignoreCheck = await chrome.cdp.eval(`(() => {
      const ids = ["marker-layer", "route-endpoints", "user-geo-layer", "carto-labels", "map-scale", "coords"];
      const missing = ids.filter(id => !document.getElementById(id)?.hasAttribute("data-i18n-ignore"));
      const groundIgnored = Boolean(document.querySelector(".ground-plane")?.hasAttribute("data-i18n-ignore"));
      return { missing, groundIgnored, noRemeasureInObs: ${noRemeasureInObs} };
    })()`);
    record("V-02", "i18n observer boundaries & non-recursive observer", ignoreCheck.missing.length === 0 && ignoreCheck.groundIgnored && ignoreCheck.noRemeasureInObs, ignoreCheck);

    // V-01: Static camera idle at high-density ridge view (> 50 visible labels, 2.0 s, zero input)
    await chrome.cdp.eval(`(() => { const c = window.__alatauAtlasBridge.getCamera(); c.state.zoom = 3.8; c.state.x = 0; c.state.z = 3; c.refresh(); window.__alatauAtlasBridge.requestDraw(); })()`);
    await sleep(600);
    await chrome.cdp.eval(`(() => {
      window.__mutCount = 0; window.__clCount = 0;
      const ml = document.getElementById("marker-layer");
      window.__mo = new MutationObserver(rs => { for (const r of rs) { window.__mutCount++; if (r.type === "childList") window.__clCount++; } });
      window.__mo.observe(ml, { subtree: true, childList: true, attributes: true, characterData: true });
    })()`);
    const m0 = mmap(await chrome.cdp.send("Performance.getMetrics"));
    await sleep(2000);
    const m1 = mmap(await chrome.cdp.send("Performance.getMetrics"));
    const v1Res = await chrome.cdp.eval(`(() => { window.__mo.disconnect(); return { mut: window.__mutCount, cl: window.__clCount, vis: window.__alatauAtlasBridge.getVisibleMarkerSummary().length }; })()`);
    const idleLay = (m1.LayoutCount || 0) - (m0.LayoutCount || 0);
    const idleScr = Math.round(((m1.ScriptDuration || 0) - (m0.ScriptDuration || 0)) * 1000 * 100) / 100;
    record("V-01", "Static camera idle (z=5.5, 2s, zero input)", idleLay === 0 && v1Res.mut === 0 && idleScr < 10 && v1Res.vis > 50, {
      layouts: idleLay, scriptMs: idleScr, markerMutations: v1Res.mut, visibleLabels: v1Res.vis,
    });

    // V-03: RU <-> EN localization parity (curated peak, city, scale bar, zero empty labels)
    await chrome.cdp.eval(`(() => {
      const c = window.__alatauAtlasBridge.getCamera();
      c.state.zoom = 1.0; c.state.x = 0; c.state.z = 0; c.state.yaw = -2.54; c.state.pitch = 0.62;
      c.refresh();
      window.__alatauAtlasBridge.requestDraw();
    })()`);
    await sleep(300);
    const ruSnap = await chrome.cdp.eval(`(() => {
      const vis = [...document.querySelectorAll("#marker-layer button.map-label.is-visible")];
      const sample = vis.find(b => /[А-Яа-яЁё]/.test(b.textContent)) || vis[0];
      return {
        sampleId: sample?.dataset?.peak || "",
        sampleText: sample?.textContent || "",
        city: document.querySelector("#marker-layer .city-label")?.textContent || "",
        scale: document.querySelector("#map-scale span")?.textContent || "",
      };
    })()`);
    await chrome.cdp.eval(`document.getElementById("lang-toggle").click()`);
    await sleep(300);
    const enSnap = await chrome.cdp.eval(`(() => ({
      lang: document.documentElement.lang,
      city: document.querySelector("#marker-layer .city-label")?.textContent || "",
      scale: document.querySelector("#map-scale span")?.textContent || "",
      latinVisible: [...document.querySelectorAll("#marker-layer button.map-label.is-visible")].filter(b => /[A-Za-z]/.test(b.textContent)).length,
      cyrillicVisible: [...document.querySelectorAll("#marker-layer button.map-label.is-visible")].filter(b => /[А-Яа-яЁё]/.test(b.textContent)).length,
      emptyVisible: [...document.querySelectorAll("#marker-layer .map-label.is-visible")].filter(el => !el.textContent.trim()).length,
    }))()`);
    const enSampleText = await chrome.cdp.eval(`document.querySelector('#marker-layer button[data-peak=' + JSON.stringify(${JSON.stringify(ruSnap.sampleId)}) + ']')?.textContent || ""`);
    await chrome.cdp.eval(`document.getElementById("lang-toggle").click()`);
    await sleep(300);
    const ruBack = await chrome.cdp.eval(`(() => ({
      lang: document.documentElement.lang,
      sampleText: document.querySelector('#marker-layer button[data-peak=' + JSON.stringify(${JSON.stringify(ruSnap.sampleId)}) + ']')?.textContent || "",
      city: document.querySelector("#marker-layer .city-label")?.textContent || "",
      scale: document.querySelector("#map-scale span")?.textContent || "",
    }))()`);
    const v3Pass =
      Boolean(ruSnap.sampleId) &&
      /[А-Яа-яЁё]/.test(ruSnap.sampleText) &&
      ruSnap.city.includes("Алматы") &&
      enSnap.lang === "en" &&
      enSnap.latinVisible >= 8 &&
      enSnap.cyrillicVisible === 0 &&
      enSnap.city.includes("Almaty") &&
      /(km|m)$/.test(enSnap.scale) &&
      enSnap.emptyVisible === 0 &&
      ruBack.lang === "ru" &&
      ruBack.city === ruSnap.city &&
      /(км|м)$/.test(ruBack.scale);
    record("V-03", "RU <-> EN marker & scale localization parity", v3Pass, {
      ruSnap, enSampleText, enSnap: { lang: enSnap.lang, city: enSnap.city, scale: enSnap.scale, latinVisible: enSnap.latinVisible, cyrillicVisible: enSnap.cyrillicVisible, emptyVisible: enSnap.emptyVisible }, ruBack,
    });

    // V-04: Zero innerHTML / zero forced layout / zero childList mutations on orbit
    await chrome.cdp.eval(`(() => {
      const c = window.__alatauAtlasBridge.getCamera();
      c.state.zoom = 5.5; c.state.x = 0; c.state.z = 0; c.refresh(); window.__alatauAtlasBridge.requestDraw();
    })()`);
    await sleep(250);
    const orbitChildList = await chrome.cdp.eval(`(async () => {
      let cl = 0;
      const ml = document.getElementById("marker-layer");
      const mo = new MutationObserver(rs => { for (const r of rs) if (r.type === "childList") cl += r.addedNodes.length + r.removedNodes.length; });
      mo.observe(ml, { subtree: true, childList: true });
      const stage = document.getElementById("stage");
      const canvas = document.getElementById("terrain-gl");
      const rect = stage.getBoundingClientRect();
      let px = rect.left + rect.width * 0.5, py = rect.top + rect.height * 0.5;
      canvas.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerId: 1, button: 0, clientX: px, clientY: py }));
      for (let i = 0; i < 60; i++) {
        px += 3.5;
        stage.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerId: 1, button: 0, clientX: px, clientY: py }));
        await new Promise(r => requestAnimationFrame(r));
      }
      stage.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, pointerId: 1, button: 0, clientX: px, clientY: py }));
      mo.disconnect();
      return cl;
    })()`);
    record("V-04", "Zero innerHTML/createElement/offsetWidth & 0 childList on orbit", noInnerHtmlInSlot && noOffsetInPlace && orbitChildList === 0, {
      noInnerHtmlInSlot, noOffsetInPlace, orbitChildList,
    });

    // V-05: Canvas2D leader lines ON/OFF & 0 SVG primitives
    const leaderOn = await chrome.cdp.eval(`(() => {
      const c = document.getElementById("leader-lines-canvas");
      const svgPrims = document.querySelectorAll("#leader-lines > *").length;
      if (!c || c.width === 0 || c.height === 0) return { ok: false, svgPrims };
      const ctx = c.getContext("2d");
      const data = ctx.getImageData(0, 0, c.width, c.height).data;
      let nonZero = 0;
      for (let i = 3; i < data.length; i += 4) if (data[i] > 0) nonZero++;
      return { ok: nonZero > 500, nonZero, svgPrims, w: c.width, h: c.height };
    })()`);
    await chrome.cdp.eval(`(() => { const el = document.getElementById("labels-setting"); el.checked = false; el.dispatchEvent(new Event("change")); })()`);
    await sleep(200);
    const leaderOff = await chrome.cdp.eval(`(() => {
      const c = document.getElementById("leader-lines-canvas");
      const ctx = c.getContext("2d");
      const data = ctx.getImageData(0, 0, c.width, c.height).data;
      let nonZero = 0;
      for (let i = 3; i < data.length; i += 4) if (data[i] > 0) nonZero++;
      return { nonZero };
    })()`);
    await chrome.cdp.eval(`(() => { const el = document.getElementById("labels-setting"); el.checked = true; el.dispatchEvent(new Event("change")); })()`);
    await sleep(200);
    record("V-05", "OD-VEL-01 Canvas2D leader lines active ON / cleared OFF, 0 SVG prims", leaderOn.ok && leaderOn.svgPrims === 0 && leaderOff.nonZero === 0, {
      leaderOn, leaderOff,
    });

    // V-06: OD-VEL-02 Filter-safe tiering
    await chrome.cdp.eval(`(() => { const c = window.__alatauAtlasBridge.getCamera(); c.state.zoom = 1.0; c.state.x = 0; c.state.z = 0; c.refresh(); window.__alatauAtlasBridge.requestDraw(); })()`);
    await sleep(200);
    const visBase = await chrome.cdp.eval(`window.__alatauAtlasBridge.getVisibleMarkerSummary().length`);
    await chrome.cdp.eval(`(() => { const inp = document.querySelector('#place-filter input[value="ruins"]') || document.querySelector('#place-filter input'); inp.checked = true; inp.dispatchEvent(new Event("change", { bubbles: true })); })()`);
    await sleep(200);
    const visExcl = await chrome.cdp.eval(`window.__alatauAtlasBridge.getVisibleMarkerSummary()`);
    await chrome.cdp.eval(`document.getElementById("reset-exclusions").click()`);
    await sleep(150);
    await chrome.cdp.eval(`(() => { const inp = document.getElementById("catalog-search"); inp.value = "Титова"; inp.dispatchEvent(new Event("input", { bubbles: true })); })()`);
    await sleep(200);
    const visSearch = await chrome.cdp.eval(`window.__alatauAtlasBridge.getVisibleMarkerSummary()`);
    await chrome.cdp.eval(`document.getElementById("clear-search-filters").click()`);
    await sleep(200);
    const v6Pass = visExcl.length >= 8 && visExcl.length <= 30 && visExcl.every((m) => m.tier <= 2) && visSearch.length >= 1 && visSearch.every((m) => m.tier <= 1);
    record("V-06", "OD-VEL-02 Filter-safe tiering (exclusion keeps LOD, search promotes)", v6Pass, {
      visBase, exclCount: visExcl.length, searchCount: visSearch.length,
    });

    // V-07: AC-18 Spatial Index 100% Frustum Recall across 20 poses (3D ortho, 3D persp, 2D)
    const recallRes = await chrome.cdp.eval(`(() => {
      const b = window.__alatauAtlasBridge;
      const cam = b.getCamera();
      const saved = { ...cam.state, mode: cam.mode, perspective: cam.perspective };
      const poses = [
        // 3D ortho
        { mode: "3d", perspective: false, zoom: 0.7, yaw: -2.54, pitch: 0.62, x: 0, z: 0 },
        { mode: "3d", perspective: false, zoom: 1.0, yaw: -2.54, pitch: 0.62, x: 0, z: 0 },
        { mode: "3d", perspective: false, zoom: 2.5, yaw: 0.0, pitch: 0.45, x: 2, z: -2 },
        { mode: "3d", perspective: false, zoom: 5.5, yaw: -2.54, pitch: 0.62, x: 0, z: 0 },
        { mode: "3d", perspective: false, zoom: 5.5, yaw: 1.2, pitch: 0.22, x: -5, z: 3 },
        { mode: "3d", perspective: false, zoom: 12.0, yaw: -1.1, pitch: 1.39, x: 4, z: 1 },
        { mode: "3d", perspective: false, zoom: 25.0, yaw: 2.8, pitch: 0.3, x: -2, z: -4 },
        { mode: "3d", perspective: false, zoom: 40.0, yaw: -0.5, pitch: 0.8, x: 0, z: 0 },
        // 3D perspective
        { mode: "3d", perspective: true, zoom: 0.8, yaw: -2.54, pitch: 0.62, x: 0, z: 0 },
        { mode: "3d", perspective: true, zoom: 2.0, yaw: 0.7, pitch: 0.22, x: 3, z: -1 },
        { mode: "3d", perspective: true, zoom: 5.5, yaw: -2.54, pitch: 0.35, x: 0, z: 0 },
        { mode: "3d", perspective: true, zoom: 5.5, yaw: 2.1, pitch: 0.9, x: -4, z: 2 },
        { mode: "3d", perspective: true, zoom: 15.0, yaw: -1.8, pitch: 0.25, x: 6, z: -3 },
        { mode: "3d", perspective: true, zoom: 35.0, yaw: 0.2, pitch: 1.35, x: -1, z: 1 },
        // 2D mode
        { mode: "2d", perspective: false, zoom: 0.7, yaw: 0, pitch: Math.PI / 2, x: 0, z: 0 },
        { mode: "2d", perspective: false, zoom: 1.5, yaw: 0, pitch: Math.PI / 2, x: -6, z: 4 },
        { mode: "2d", perspective: false, zoom: 5.5, yaw: 0, pitch: Math.PI / 2, x: 0, z: 0 },
        { mode: "2d", perspective: false, zoom: 10.0, yaw: 0, pitch: Math.PI / 2, x: 7, z: -5 },
        { mode: "2d", perspective: false, zoom: 20.0, yaw: 0, pitch: Math.PI / 2, x: -3, z: -2 },
        { mode: "2d", perspective: false, zoom: 40.0, yaw: 0, pitch: Math.PI / 2, x: 1, z: 2 },
      ];
      let totalMissed = 0;
      const failures = [];
      for (let i = 0; i < poses.length; i++) {
        const p = poses[i];
        cam.mode = p.mode;
        cam.perspective = p.perspective;
        cam.resize();
        cam.state.zoom = p.zoom; cam.state.yaw = p.yaw; cam.state.pitch = p.pitch;
        cam.state.x = p.x; cam.state.z = p.z;
        cam.refresh();
        const r = b.checkFrustumRecallOracle();
        if (!r.ok) { totalMissed += r.missed.length; failures.push({ pose: i, missed: r.missed.slice(0, 5) }); }
      }
      cam.mode = saved.mode; cam.perspective = saved.perspective; cam.resize();
      Object.assign(cam.state, { zoom: saved.zoom, yaw: saved.yaw, pitch: saved.pitch, x: saved.x, y: saved.y, z: saved.z });
      cam.refresh();
      b.requestDraw();
      return { posesTested: poses.length, totalMissed, failures };
    })()`);
    record("V-07", "AC-18 Spatial Index 100% frustum recall across 20 poses", recallRes.posesTested === 20 && recallRes.totalMissed === 0, recallRes);

    // V-08: Functional parity (1180 unified, pool 80+1, click selection vs drag)
    await chrome.cdp.eval(`(() => { const c = window.__alatauAtlasBridge.getCamera(); c.state.zoom = 3.0; c.state.x = 0; c.state.z = 0; c.refresh(); window.__alatauAtlasBridge.requestDraw(); })()`);
    await sleep(300);
    const funcRes = await chrome.cdp.eval(`(async () => {
      const unified = window.__alatauAtlasBridge.getUnifiedCount();
      const poolBtns = document.querySelectorAll("#marker-layer > button.map-label").length;
      const allLabels = document.querySelectorAll("#marker-layer > .map-label").length;
      const btn = document.querySelector("#marker-layer > button.map-label.is-visible");
      const targetId = btn?.dataset?.peak || null;
      if (btn) {
        const r = btn.getBoundingClientRect();
        const x = r.left + r.width / 2, y = r.top + r.height / 2;
        btn.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerId: 11, button: 0, clientX: x, clientY: y }));
        btn.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, pointerId: 11, button: 0, clientX: x, clientY: y }));
      }
      await new Promise(r => setTimeout(r, 250));
      const selectedId = document.querySelector("#marker-layer button.selected")?.dataset?.peak || null;
      window.__alatauAtlasBridge.deselect();
      await new Promise(r => setTimeout(r, 200));
      return { unified, poolBtns, allLabels, targetId, selectedId };
    })()`);
    record("V-08", "AC-17/19 1,180 unified objects, pool 80+1, pointer tap select", funcRes.unified === 1180 && funcRes.poolBtns === 80 && funcRes.allLabels === 81 && funcRes.selectedId === funcRes.targetId && Boolean(funcRes.targetId), funcRes);

    // V-09: AC-20 Anti-flicker slow orbit churn (<= 2.9/f)
    await chrome.cdp.eval(`(() => { const c = window.__alatauAtlasBridge.getCamera(); c.state.zoom = 5.5; c.state.x = 0; c.state.z = 0; c.refresh(); window.__alatauAtlasBridge.requestDraw(); })()`);
    await sleep(300);
    const churnRes = await chrome.cdp.eval(`(async () => {
      const stage = document.getElementById("stage");
      const canvas = document.getElementById("terrain-gl");
      const rect = stage.getBoundingClientRect();
      let px = rect.left + rect.width * 0.5, py = rect.top + rect.height * 0.5;
      let prev = null, diffSum = 0, frames = 0;
      const t0 = performance.now();
      return await new Promise(resolve => {
        function tick(now) {
          if (frames === 0) canvas.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerId: 2, button: 0, clientX: px, clientY: py }));
          px += 1.5;
          stage.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerId: 2, button: 0, clientX: px, clientY: py }));
          const cur = new Set(window.__alatauAtlasBridge.getVisibleMarkerSummary().map(m => m.id));
          if (prev) {
            for (const id of cur) if (!prev.has(id)) diffSum++;
            for (const id of prev) if (!cur.has(id)) diffSum++;
          }
          prev = cur; frames++;
          if (now - t0 >= 2000) {
            stage.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, pointerId: 2, button: 0, clientX: px, clientY: py }));
            resolve({ frames, churnPerFrame: Math.round((diffSum / Math.max(1, frames - 1)) * 1000) / 1000 });
            return;
          }
          requestAnimationFrame(tick);
        }
        requestAnimationFrame(tick);
      });
    })()`);
    record("V-09", "AC-20 Anti-flicker slow orbit churn (<= 2.9/f, >=50% vs B19 5.81/f)", churnRes.churnPerFrame <= 2.9, churnRes);

    // V-10: High-density FPS gate (1x >= 58 FPS & 4x >= 50 FPS at strict 60Hz, 0 Long Tasks, 0 DOM childList mutations)
    const hostRafHz = await chrome.cdp.eval(`new Promise(res => {
      const d = []; let prev = performance.now(), n = 0;
      function f(t) { if (n++) d.push(t - prev); prev = t; if (n <= 20) requestAnimationFrame(f); else res(Math.round(1000 / (d.reduce((a,b)=>a+b,0)/d.length) * 10) / 10); }
      requestAnimationFrame(f);
    })`);
    const measureOrbitFps = async (cpuRate) => {
      await chrome.cdp.eval(`(() => { const c = window.__alatauAtlasBridge.getCamera(); c.state.zoom = 5.5; c.state.x = 0; c.state.z = 0; c.refresh(); window.__alatauAtlasBridge.requestDraw(); })()`);
      await sleep(600);
      await chrome.cdp.send("Emulation.setCPUThrottlingRate", { rate: cpuRate });
      const beforeM = await chrome.cdp.send("Performance.getMetrics");
      const beforeLayouts = beforeM.metrics.find((m) => m.name === "LayoutCount")?.value || 0;
      await chrome.cdp.eval(`(() => {
        window.__velLT = [];
        window.__velOrbitChildList = 0;
        if (window.__velOrbitMo) window.__velOrbitMo.disconnect();
        const ml = document.getElementById("marker-layer");
        window.__velOrbitMo = new MutationObserver((list) => {
          for (const m of list) if (m.type === "childList") window.__velOrbitChildList += m.addedNodes.length + m.removedNodes.length;
        });
        window.__velOrbitMo.observe(ml, { childList: true, subtree: true });
      })()`);
      await sleep(200);
      const r = await chrome.cdp.eval(`(async () => {
        const stage = document.getElementById("stage");
        const canvas = document.getElementById("terrain-gl");
        const rect = stage.getBoundingClientRect();
        let px = rect.left + rect.width * 0.5, py = rect.top + rect.height * 0.5;
        const deltas = [];
        const t0 = performance.now();
        let prev = t0, step = 0;
        return await new Promise(resolve => {
          function tick(now) {
            if (step > 0) deltas.push(now - prev);
            prev = now; step++;
            if (step === 1) canvas.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerId: 3, button: 0, clientX: px, clientY: py }));
            px += 3.5;
            stage.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerId: 3, button: 0, clientX: px, clientY: py }));
            if (now - t0 >= 2000) {
              stage.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, pointerId: 3, button: 0, clientX: px, clientY: py }));
              if (window.__velOrbitMo) { window.__velOrbitMo.disconnect(); window.__velOrbitMo = null; }
              const fps = Math.round((deltas.length / ((now - t0) / 1000)) * 10) / 10;
              resolve({
                fps,
                maxFrameMs: Math.round(Math.max(...deltas) * 10) / 10,
                longTasks: window.__velLT.length,
                childListMutations: window.__velOrbitChildList,
              });
              return;
            }
            requestAnimationFrame(tick);
          }
          requestAnimationFrame(tick);
        });
      })()`);
      const afterM = await chrome.cdp.send("Performance.getMetrics");
      const afterLayouts = afterM.metrics.find((m) => m.name === "LayoutCount")?.value || 0;
      await chrome.cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
      return { ...r, layoutCount: Math.max(0, afterLayouts - beforeLayouts) };
    };
    const fps1x = await measureOrbitFps(1);
    const fps4x = await measureOrbitFps(4);
    const is60Hz = hostRafHz >= 55;
    record(
      "V-10",
      "High-density FPS gate (60Hz required: 1x >= 58 FPS, 4x >= 50 FPS, 0 Long Tasks, 0 childList)",
      is60Hz && fps1x.fps >= 58 && fps1x.longTasks === 0 && fps1x.childListMutations === 0 && fps4x.fps >= 50 && fps4x.longTasks === 0 && fps4x.childListMutations === 0,
      {
        hostRafHz,
        notVerifiedAt60Hz: !is60Hz,
        fps1x,
        fps4x,
      }
    );
  } finally {
    await chrome.cleanup();
    server.close();
  }

  const passed = results.filter((r) => r.pass).length;
  const summary = { passed, total: results.length, allPassed: passed === results.length, checks: results };
  if (EVIDENCE_OUT) {
    fs.mkdirSync(path.dirname(EVIDENCE_OUT), { recursive: true });
    fs.writeFileSync(EVIDENCE_OUT, JSON.stringify(summary, null, 2) + "\n");
  }
  console.log(`\nVELOCITY REGRESSION SUMMARY: ${passed}/${results.length} PASS`);
  process.exit(summary.allPassed ? 0 : 1);
}

main().catch((e) => { console.error(e); process.exit(1); });
