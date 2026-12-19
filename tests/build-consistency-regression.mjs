#!/usr/bin/env node
/* Operation VELOCITY F-02 — Build & Cache Consistency Regression Suite
 *
 * Proves:
 *   BC-01: SW installShell() rejects mismatched-build HTML (e.g. Build 19/20)
 *   BC-02: SW network-first navigation preserves compatible shell cache and blocks stale overwrite
 *   BC-03: SW handleC2Fetch serves live current.json online (never shadowed by stale C2 pack) and offline fallback
 *   BC-04: SW interrupted-update fallback serves prior verified offline assets when new generation is incomplete
 *   BC-05: SW activate() notifies open clients with { type: "atlas:sw-activated", build }
 *   BC-06: Browser bounded 1-shot auto-recovery + zero infinite reload loop + visible manual reload banner
 *   BC-07: Normal Build 21 boot loads 1,180 unified objects, live C2 pack, 0 buildMismatch, 0 errors
 *
 * Uses isolated in-memory VM + isolated Chrome profile & temp copy of dist (never touches Owner browser data).
 * Output path: optional BUILD_CONSISTENCY_EVIDENCE_OUT env var.
 */

import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import crypto from "node:crypto";
import { spawn } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";

const ROOT = path.resolve(import.meta.dirname, "..");
const CHROME = process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const EVIDENCE_OUT = process.env.BUILD_CONSISTENCY_EVIDENCE_OUT || null;
const ORIGIN = "https://alatau.example.test";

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

const urlOf = (input) => (typeof input === "string" ? new URL(input, ORIGIN).href : input.url);
const basic = (body, init) => {
  const response = new Response(body, init);
  Object.defineProperty(response, "type", { value: "basic" });
  Object.defineProperty(response, "url", { value: init?.url || ORIGIN + "/index.html" });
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
  async open(name) { if (!this.map.has(name)) this.map.set(name, new MemoryCache()); return this.map.get(name); }
  async keys() { return [...this.map.keys()]; }
  async delete(name) { return this.map.delete(name); }
}

function createSwVm({ online = true, htmlOverride = null, c2CurrentOverride = null } = {}) {
  const caches = new MemoryCaches();
  const listeners = new Map();
  const pending = [];
  const clientMessages = [];
  const state = { online };
  const swSrc = fs.readFileSync(path.join(ROOT, "sw.js"), "utf8");
  const BUILD = /const BUILD = "([^"]+)"/.exec(swSrc)[1];

  const fetchImpl = async (input) => {
    if (!state.online) throw new Error("network offline");
    const u = new URL(urlOf(input));
    let rel = decodeURIComponent(u.pathname).replace(/^\//, "");
    if (!rel) rel = "index.html";
    if (rel === "index.html" && htmlOverride) {
      return basic(htmlOverride, { status: 200, url: ORIGIN + "/" + rel, headers: { "Content-Type": MIME[".html"] } });
    }
    if (rel === "data/cartographia/current.json" && c2CurrentOverride) {
      return basic(JSON.stringify(c2CurrentOverride), { status: 200, url: ORIGIN + "/" + rel, headers: { "Content-Type": MIME[".json"] } });
    }
    const abs = path.join(ROOT, rel);
    if (!abs.startsWith(ROOT) || !fs.existsSync(abs) || !fs.statSync(abs).isFile()) {
      return new Response("Not found", { status: 404 });
    }
    return basic(fs.readFileSync(abs), {
      status: 200,
      url: ORIGIN + "/" + rel,
      headers: { "Content-Type": MIME[path.extname(abs)] || "application/octet-stream" },
    });
  };

  const sandbox = {
    self: {
      location: new URL(ORIGIN + "/sw.js"),
      addEventListener(type, fn) { (listeners.get(type) || listeners.set(type, []).get(type)).push(fn); },
      skipWaiting: async () => {},
      clients: {
        claim: async () => {},
        matchAll: async () => [{ postMessage: (msg) => clientMessages.push(msg) }],
      },
    },
    caches,
    fetch: fetchImpl,
    crypto: { subtle: crypto.webcrypto.subtle },
    Request, Response, Headers, AbortController, URL, TextDecoder, TextEncoder,
    setTimeout: (fn, ms, ...args) => (ms >= 10000 ? 0 : setTimeout(fn, ms, ...args)),
    clearTimeout, console, Error, JSON, Date, Number, String, Array, Set, Object, Promise, Math,
  };
  vm.createContext(sandbox);
  vm.runInContext(swSrc, sandbox, { filename: "sw.js" });

  async function drain() {
    while (pending.length) await Promise.all(pending.splice(0));
  }
  async function fireInstall() {
    for (const fn of listeners.get("install") || []) fn({ waitUntil: (p) => pending.push(p) });
    await drain();
  }
  async function fireActivate() {
    for (const fn of listeners.get("activate") || []) fn({ waitUntil: (p) => pending.push(p) });
    await drain();
  }
  async function fireFetch(request) {
    let resolved = null;
    for (const fn of listeners.get("fetch") || []) {
      fn({ request, respondWith: (p) => { resolved = p; } });
    }
    return resolved ? await resolved : null;
  }

  return { BUILD, caches, state, clientMessages, fireInstall, fireActivate, fireFetch };
}

function startStaticServer(rootDir) {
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
    return new Promise((res, rej) => {
      const t = setTimeout(() => { this.pending.delete(id); rej(new Error(`CDP timeout: ${method}`)); }, 15000);
      this.pending.set(id, {
        res: (v) => { clearTimeout(t); res(v); },
        rej: (e) => { clearTimeout(t); rej(e); },
      });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async eval(expression) {
    const r = await this.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result?.value;
  }
  close() { try { this.ws.close(); } catch {} }
}

async function launchChrome(url) {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "atlas-bc-prof-"));
  const proc = spawn(CHROME, [
    "--headless=new", "--remote-debugging-port=0", `--user-data-dir=${userDataDir}`,
    "--no-first-run", "--no-default-browser-check", "--window-size=1280,820", url,
  ], { stdio: ["ignore", "pipe", "pipe"] });
  let stderr = "";
  const port = await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error("Chrome launch timeout: " + stderr)), 15000);
    proc.stderr.on("data", (d) => {
      stderr += d.toString();
      const m = stderr.match(/DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)\//);
      if (m) { clearTimeout(t); resolve(Number(m[1])); }
    });
  });
  let target = null;
  for (let i = 0; i < 40; i++) {
    const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    target = list.find((t) => t.type === "page" && t.url.startsWith("http://127.0.0.1"));
    if (target) break;
    await sleep(100);
  }
  const cdp = new CdpClient(target.webSocketDebuggerUrl);
  await cdp.send("Runtime.enable");
  await cdp.send("Page.enable");
  const cleanup = async () => {
    cdp.close();
    if (proc.exitCode === null) {
      proc.kill("SIGTERM");
      await new Promise((r) => { const t = setTimeout(() => { try { proc.kill("SIGKILL"); } catch {} r(); }, 1500); proc.once("exit", () => { clearTimeout(t); r(); }); });
    }
    try { fs.rmSync(userDataDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); } catch {}
  };
  return { cdp, cleanup };
}

async function main() {
  const results = [];
  const record = (id, name, pass, detail) => {
    results.push({ id, name, pass, detail });
    console.log(`${pass ? "PASS" : "FAIL"} ${id}: ${name}`);
    if (!pass) console.log("  DETAIL:", JSON.stringify(detail));
  };

  // BC-01: installShell rejects stale HTML
  {
    const staleHtml = fs.readFileSync(path.join(ROOT, "index.html"), "utf8")
      .replace(/<meta name="atlas-build" content="[^"]+"\s*\/>/, '<meta name="atlas-build" content="19" />');
    const env = createSwVm({ online: true, htmlOverride: staleHtml });
    let errMsg = null;
    try { await env.fireInstall(); } catch (e) { errMsg = e.message; }
    const shellKeys = await (await env.caches.open("atlas-shell-v" + env.BUILD)).keys();
    record("BC-01", "installShell() rejects mismatched-build HTML without polluting shell cache", Boolean(errMsg && errMsg.includes("Несовместимая версия")) && shellKeys.length === 0, {
      errMsg, shellKeysCount: shellKeys.length,
    });
  }

  // BC-02: network-first navigate prevents stale HTML from overwriting compatible shell cache
  {
    const env = createSwVm({ online: true });
    await env.fireInstall();
    const realIndex = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
    const staleHtml = realIndex.replace(/\?v=\d+/g, "?v=19").replace(/content="\d+"/, 'content="19"');
    const env2 = createSwVm({ online: true, htmlOverride: staleHtml });
    // Copy valid v21 shell into env2
    const shell21 = await env2.caches.open("atlas-shell-v" + env2.BUILD);
    await shell21.put(ORIGIN + "/index.html?v=" + env2.BUILD, basic(realIndex, { status: 200, url: ORIGIN + "/index.html", headers: { "Content-Type": MIME[".html"] } }));
    const navReq = { url: ORIGIN + "/", method: "GET", mode: "navigate", headers: new Headers() };
    const res = await env2.fireFetch(navReq);
    const body = await res.text();
    const servedCompatible = body.includes(`content="${env2.BUILD}"`);
    env2.state.online = false;
    const offRes = await env2.fireFetch(navReq);
    const offBody = await offRes.text();
    record("BC-02", "network-first navigate keeps compatible cached HTML when network returns stale build, and works offline", servedCompatible && offBody.includes(`content="${env2.BUILD}"`), {
      servedCompatible, offlineCompatible: offBody.includes(`content="${env2.BUILD}"`),
    });
  }

  // BC-03: live C2 current.json not shadowed by old atlas-c2-v1-<oldPackId> online; offline falls back
  {
    const liveCurrent = JSON.parse(fs.readFileSync(path.join(ROOT, "data/cartographia/current.json"), "utf8"));
    const env = createSwVm({ online: true, c2CurrentOverride: liveCurrent });
    const oldPackId = "mf-523e6ca056dd";
    const metaCache = await env.caches.open("atlas-c2-v1-meta");
    await metaCache.put(ORIGIN + "/c2-pointer.json", new Response(JSON.stringify({ packId: oldPackId, cache: "atlas-c2-v1-" + oldPackId })));
    const oldCache = await env.caches.open("atlas-c2-v1-" + oldPackId);
    await oldCache.put(ORIGIN + "/c2-ready.json", new Response(JSON.stringify({ packId: oldPackId })));
    await oldCache.put(ORIGIN + "/data/cartographia/current.json", new Response(JSON.stringify({ packId: oldPackId })));
    await oldCache.put(ORIGIN + `/data/cartographia/packs/${oldPackId}/base.pmtiles`, new Response("PM"));
    const req = new Request(ORIGIN + "/data/cartographia/current.json");
    const liveJson = await (await env.fireFetch(req)).json();
    env.state.online = false;
    const offJson = await (await env.fireFetch(req)).json();
    record("BC-03", "handleC2Fetch returns live current.json online (no stale pack shadow) & cached offline", liveJson.packId === liveCurrent.packId && offJson.packId === oldPackId, {
      livePack: liveJson.packId, expectedLivePack: liveCurrent.packId, offlineFallbackPack: offJson.packId,
    });
  }

  // BC-04: interrupted update falls back to prior verified atlas-assets-v(N-1)-g1 offline
  {
    const env = createSwVm({ online: false });
    const prevAssets = await env.caches.open("atlas-assets-v20-g1");
    await prevAssets.put(ORIGIN + "/offline-ready?v=20", new Response(JSON.stringify({ build: "20" })));
    await prevAssets.put(ORIGIN + "/assets/test-asset.bin?v=20", new Response("prior-verified-bytes", { headers: { "Content-Type": "application/octet-stream" } }));
    const res = await env.fireFetch(new Request(ORIGIN + `/assets/test-asset.bin?v=${env.BUILD}`));
    const txt = res ? await res.text() : null;
    record("BC-04", "interrupted-update asset fetch falls back offline to prior verified atlas-assets generation", txt === "prior-verified-bytes", { txt });
  }

  // BC-05: activate broadcasts atlas:sw-activated with current BUILD
  {
    const env = createSwVm({ online: true });
    await env.fireActivate();
    const msg = env.clientMessages.find((m) => m?.type === "atlas:sw-activated");
    record("BC-05", "activate() broadcasts atlas:sw-activated with build === BUILD", msg?.build === env.BUILD, { msg, build: env.BUILD });
  }

  // BC-06: Browser mismatch test — single auto-reload then hard stop + visible Reload banner (no infinite loop)
  {
    const tmpDist = fs.mkdtempSync(path.join(os.tmpdir(), "atlas-bc-mismatch-"));
    fs.cpSync(path.join(ROOT, "dist"), tmpDist, { recursive: true });
    const idxPath = path.join(tmpDist, "index.html");
    fs.writeFileSync(idxPath, fs.readFileSync(idxPath, "utf8").replace(/<meta name="atlas-build" content="[^"]+"\s*\/>/, '<meta name="atlas-build" content="19" />'));
    const srv = await startStaticServer(tmpDist);
    const chrome = await launchChrome(srv.origin);
    try {
      await sleep(1800);
      const stateAfterReload = await chrome.cdp.eval(`(() => ({
        mismatch: window.__atlasBuildMismatch || null,
        recovery: (() => { try { return JSON.parse(sessionStorage.getItem("alatau.build-recovery") || "null"); } catch { return null; } })(),
        bannerText: document.getElementById("atlas-build-mismatch-banner")?.textContent || document.getElementById("map-loading")?.textContent || "",
        reloadBtnExists: Boolean(document.querySelector("#atlas-build-mismatch-banner button, #reload-map")),
      }))()`);
      await sleep(800);
      const recoveryLater = await chrome.cdp.eval(`(() => { try { return JSON.parse(sessionStorage.getItem("alatau.build-recovery") || "null"); } catch { return null; } })()`);
      const noLoop = stateAfterReload.recovery?.count === 1 && recoveryLater?.count === 1;
      record("BC-06", "Browser mismatch performs <=1 auto-reload, never loops infinitely, shows manual Reload UI", noLoop && stateAfterReload.mismatch?.source === "html-meta" && stateAfterReload.reloadBtnExists, {
        stateAfterReload, recoveryLater,
      });
    } finally {
      await chrome.cleanup();
      srv.server.close();
      fs.rmSync(tmpDist, { recursive: true, force: true });
    }
  }

  // BC-07: Normal Build 21 boot loads 1,180 unified objects, expected Cartographia pack, 0 mismatch, plus SW broadcast mismatch reaction
  {
    const liveCurrent = JSON.parse(fs.readFileSync(path.join(ROOT, "data/cartographia/current.json"), "utf8"));
    const srv = await startStaticServer(path.join(ROOT, "dist"));
    const chrome = await launchChrome(srv.origin);
    try {
      await chrome.cdp.eval(`new Promise((res, rej) => { const s = Date.now(); const t = setInterval(() => { if (window.__alatauAtlasBridge && window.__alatauCarto?.getState?.().status === "ready") { clearInterval(t); setTimeout(res, 400); } else if (Date.now() - s > 20000) { clearInterval(t); rej(new Error("boot timeout")); } }, 80); })`);
      const boot = await chrome.cdp.eval(`(() => ({
        build: window.__alatauAtlasBridge.build,
        unified: window.__alatauAtlasBridge.getUnifiedCount(),
        mismatch: window.__atlasBuildMismatch || null,
        carto: window.__alatauCarto?.getState?.() || null,
      }))()`);
      // Pre-seed sessionStorage so simulated SW broadcast shows non-blocking banner instead of navigating away mid-eval
      const afterBroadcast = await chrome.cdp.eval(`(() => {
        sessionStorage.setItem("alatau.build-recovery", JSON.stringify({ build: window.__alatauAtlasBridge.build, count: 1, ts: Date.now() }));
        window.__alatauAtlasBridge.reportBuildMismatch("sw-activated", "20");
        return {
          mismatch: window.__atlasBuildMismatch,
          bannerVisible: Boolean(document.getElementById("atlas-build-mismatch-banner")),
        };
      })()`);
      record("BC-07", "Normal Build 21 loads 1,180 objects & live C2 pack; simulated SW mismatch surfaces banner cleanly", boot.unified === 1180 && boot.carto?.packId === liveCurrent.packId && !boot.mismatch && afterBroadcast.mismatch?.observed === "20" && afterBroadcast.bannerVisible, {
        boot, afterBroadcast, expectedPackId: liveCurrent.packId,
      });
    } finally {
      await chrome.cleanup();
      srv.server.close();
    }
  }

  const passed = results.filter((r) => r.pass).length;
  const summary = { passed, total: results.length, allPassed: passed === results.length, checks: results };
  if (EVIDENCE_OUT) {
    fs.mkdirSync(path.dirname(EVIDENCE_OUT), { recursive: true });
    fs.writeFileSync(EVIDENCE_OUT, JSON.stringify(summary, null, 2) + "\n");
  }
  console.log(`\nBUILD CONSISTENCY SUMMARY: ${passed}/${results.length} PASS`);
  process.exit(summary.allPassed ? 0 : 1);
}

main().catch((e) => { console.error(e); process.exit(1); });
