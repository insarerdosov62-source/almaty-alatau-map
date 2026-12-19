/* Installed-Chrome functional/visual/performance harness for Operation Phoenix.
   Requires Playwright only as a test tool (outside production); path is configurable. */
import fs from "node:fs";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

const ROOT = path.resolve(import.meta.dirname, "..");
const RESULTS = path.join(ROOT, "tests", "results");
const ORIGIN = process.env.ATLAS_ORIGIN || "http://127.0.0.1:4173";
const CHROME = process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const PLAYWRIGHT = process.env.PLAYWRIGHT_PATH ||
  "/private/var/folders/tf/828498ss18d_6v0kjzwn5ny80000gn/T/opencode/phoenix-audit-node/node_modules/playwright/index.mjs";
const { chromium } = await import(PLAYWRIGHT);

const checks = [];
const samples = [];
const notes = [];
function record(name, pass, detail) {
  checks.push({ name, pass, detail });
  console.log((pass ? "PASS " : "FAIL ") + name);
}

const browser = await chromium.launch({
  executablePath: CHROME,
  headless: true,
  args: ["--disable-background-timer-throttling", "--disable-renderer-backgrounding"]
});
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, serviceWorkers: "allow" });
const buckets = [];

// Each page gets its own bucket; raw JSON aggregates the real failures observed
// by the listeners instead of the previously unused global arrays.
function wire(page) {
  const bucket = {
    pageErrors: [], console: [], local: [], externalFailures: [], externalConsole: []
  };
  buckets.push(bucket);
  page.on("pageerror", (error) => bucket.pageErrors.push(String(error)));
  page.on("console", (message) => {
    if (message.type() !== "error") return;
    const text = message.text();
    if (/open-meteo|morena|net::ERR_/.test(text)) bucket.externalConsole.push(text);
    else bucket.console.push(text);
  });
  page.on("requestfailed", (request) => {
    const url = request.url();
    const entry = url + " :: " + (request.failure()?.errorText || "");
    if (url.startsWith(ORIGIN)) bucket.local.push(entry);
    else bucket.externalFailures.push(entry);
  });
  return bucket;
}
await context.addInitScript(() => {
  window.__atlasMetrics = {};
  window.addEventListener("atlas:data-state", (event) => {
    const { name, state } = event.detail;
    if (!window.__atlasMetrics[name]) window.__atlasMetrics[name] = performance.now();
    if (name === "ui" && state.shellReadyAt && !window.__atlasMetrics.shellReady)
      window.__atlasMetrics.shellReady = state.shellReadyAt;
    if (name === "ui" && state.firstFrameAt && !window.__atlasMetrics.firstFrame)
      window.__atlasMetrics.firstFrame = state.firstFrameAt;
  });
  window.addEventListener("atlas:offline-status", (event) => {
    if (event.detail.ready && !window.__atlasMetrics.offline)
      window.__atlasMetrics.offline = performance.now();
  });
});

const page = await context.newPage();
const bucket = wire(page);
const t0 = Date.now();
await page.goto(ORIGIN + "/", { waitUntil: "domcontentloaded", timeout: 30000 });
await page.waitForFunction(() => window.__atlasDataState?.ui?.status === "ready", null, { timeout: 40000 });
await page.evaluate(async () => { await window.__alatauTracksReady; });
await page.waitForFunction(() => window.__atlasOfflineStatus?.status === "ready" && window.__atlasOfflineReady === true, null, { timeout: 180000 });

const info = await page.evaluate(() => ({
  metrics: { ...window.__atlasMetrics },
  ui: { ...window.__atlasDataState.ui },
  firstFrameAt: window.__atlasFirstFrameAt,
  tracks: { ...window.__atlasDataState.tracks },
  sources: { ...window.__atlasDataState.sources },
  weather: { ...window.__atlasDataState.weather },
  avalanche: { ...window.__atlasDataState.avalanche },
  offline: { ...window.__atlasOfflineStatus },
  loadingHidden: document.getElementById("map-loading").hidden,
  peaks: document.querySelectorAll("[data-peak]").length,
  scripts: [...document.scripts].map((s) => s.src).filter((s) => s.includes("/js/")),
  controller: !!navigator.serviceWorker.controller,
  nav: (() => {
    const timing = performance.getEntriesByType("navigation")[0];
    return { domContentLoaded: timing?.domContentLoadedEventEnd || 0, responseEnd: timing?.responseEnd || 0 };
  })()
}));
samples.push({ pass: "cold", wallMs: Date.now() - t0, ...info });
record("cold launch reaches UI ready and first frame", info.ui.status === "ready" && info.firstFrameAt > 0 && info.loadingHidden, {
  shellReadyAt: info.ui.shellReadyAt, firstFrameAt: info.firstFrameAt
});
record("routes settle with explicit ready state", info.tracks.status === "ready" && info.tracks.count === 126, info.tracks);
record("script order preserved", info.scripts.map((s) => s.split("/").pop()).join(",") === "app.js?v=14,support.js?v=14,install.js?v=14,i18n.js?v=14", info.scripts);
record("offline pack validated and ready", info.offline.ready === true && info.offline.status === "ready" && info.offline.files === 78, info.offline);
record("no local page/console/request errors", bucket.pageErrors.length === 0 && bucket.console.length === 0 && bucket.local.length === 0, {
  pageErrors: bucket.pageErrors, consoleErrors: bucket.console, localFailures: bucket.local
});

// Visual state: welcome, then the map after routes and fonts.
await page.evaluate(() => document.fonts.ready);
await page.screenshot({ path: path.join(RESULTS, "welcome.png"), fullPage: false });
await page.evaluate(() => window.__atlasEnter(true));
await sleep(900);
await page.locator('[data-peak="talgar"]:visible').first().click({ timeout: 10000 });
await page.locator("#peak-detail .track-card").waitFor({ state: "visible", timeout: 10000 });
await page.evaluate(() => document.fonts.ready);
await page.screenshot({ path: path.join(RESULTS, "map.png"), fullPage: false });
record("peak selection renders mapped route card", await page.locator("#peak-detail .track-card").count() === 1, {});

// Warnings and actuality labels must remain visible/unpromoted.
await page.evaluate(() => {
  const toggle = document.getElementById("avalanche-toggle");
  toggle.checked = true;
  toggle.dispatchEvent(new Event("change", { bubbles: true }));
});
await sleep(300);
const avText = await page.locator("#av-badges, #av-note, #av-hint").allTextContents();
record("avalanche sample/expired warnings retained", /ПРИМЕР ДАННЫХ/.test(avText.join(" ")) && /устарел|нет данных/i.test(avText.join(" ")), avText);

// Language + localStorage persistence.
await page.locator("#lang-toggle").click();
const langAfter = await page.evaluate(() => ({ lang: document.documentElement.lang, saved: localStorage.getItem("alatau.lang") }));
await page.locator("#lang-toggle").click();
const sentinel = { "atlas.test.sentinel": "phoenix-2", "unknown.vendor.key": "keep-me" };
await page.evaluate((values) => {
  for (const [key, value] of Object.entries(values)) localStorage.setItem(key, value);
}, sentinel);

// Second tab: shared worker/cache must remain consistent.
const tab = await context.newPage();
wire(tab);
await tab.goto(ORIGIN + "/", { waitUntil: "domcontentloaded" });
await tab.waitForFunction(() => window.__atlasDataState?.ui?.status === "ready", null, { timeout: 40000 });
await tab.waitForFunction(() => window.__atlasOfflineStatus?.ready === true, null, { timeout: 180000 });
const tabStatus = await tab.evaluate(() => window.__atlasOfflineStatus);
record("two tabs share one ready offline state", tabStatus.ready === true && tabStatus.activeCache === info.offline.activeCache, {
  first: info.offline.activeCache, second: tabStatus.activeCache
});
await tab.close();

// Offline restart: shell, routes, weather caption and localStorage survive.
await context.setOffline(true);
await page.reload({ waitUntil: "domcontentloaded" });
await page.waitForFunction(() => window.__atlasDataState?.ui?.status === "ready", null, { timeout: 40000 });
const offlineInfo = await page.evaluate(() => ({
  loadingHidden: document.getElementById("map-loading").hidden,
  tracks: window.__atlasDataState.tracks.status,
  offline: window.__atlasOfflineStatus?.ready,
  sentinel: {
    "atlas.test.sentinel": localStorage.getItem("atlas.test.sentinel"),
    "unknown.vendor.key": localStorage.getItem("unknown.vendor.key"),
    "alatau.lang": localStorage.getItem("alatau.lang")
  },
  wxCaption: document.getElementById("wx-offline").textContent
}));
await page.screenshot({ path: path.join(RESULTS, "offline-map.png"), fullPage: false });
record("offline restart preserves map, routes, offline flag and localStorage",
  offlineInfo.loadingHidden && offlineInfo.tracks === "ready" && offlineInfo.offline === true &&
  offlineInfo.sentinel["atlas.test.sentinel"] === "phoenix-2" &&
  offlineInfo.sentinel["unknown.vendor.key"] === "keep-me" &&
  offlineInfo.sentinel["alatau.lang"] === "ru", offlineInfo);
await context.setOffline(false);

// Warm reload timing sample (same profile, warm HTTP + warm SW caches).
const warmPage = await context.newPage();
wire(warmPage);
await warmPage.goto(ORIGIN + "/", { waitUntil: "domcontentloaded", timeout: 30000 });
await warmPage.waitForFunction(() => window.__atlasDataState?.ui?.status === "ready", null, { timeout: 40000 });
await warmPage.evaluate(async () => { await window.__alatauTracksReady; });
const warm = await warmPage.evaluate(() => ({
  metrics: { ...window.__atlasMetrics },
  ui: { ...window.__atlasDataState.ui },
  firstFrameAt: window.__atlasFirstFrameAt,
  tracks: { ...window.__atlasDataState.tracks },
  offline: { ...window.__atlasOfflineStatus }
}));
samples.push({ pass: "warm", ...warm });
record("language toggle persists to localStorage", langAfter.lang === "en" && langAfter.saved === "en", langAfter);
await warmPage.close();

// Cache migration in a fresh profile with a seeded legacy generation.
const migrationContext = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: "allow" });
await migrationContext.addInitScript((origin) => {
  if (window.__atlasSeeded) return;
  window.__atlasSeeded = true;
  caches.open("map-v13").then((cache) => cache.put(origin + "/index.html", new Response("legacy"))).catch(() => {});
}, ORIGIN);
const migrationPage = await migrationContext.newPage();
await migrationPage.goto(ORIGIN + "/", { waitUntil: "domcontentloaded" });
await migrationPage.waitForFunction(() => window.__atlasOfflineStatus?.ready === true, null, { timeout: 180000 });
const migration = await migrationPage.evaluate(async () => ({
  keys: await caches.keys(),
  status: window.__atlasOfflineStatus
}));
record("legacy map-v13 removed after verified v14 pack",
  !migration.keys.includes("map-v13") && /^atlas-assets-v14-g\d+$/.test(migration.status.activeCache), migration);
await migrationContext.close();

notes.push({
  externalFailures: buckets.flatMap((entry) => entry.externalFailures),
  externalConsole: buckets.flatMap((entry) => entry.externalConsole)
});
const raw = {
  generatedAt: new Date().toISOString(),
  environment: {
    chrome: await browser.version(),
    executable: CHROME,
    playwright: PLAYWRIGHT,
    origin: ORIGIN,
    viewport: { width: 1440, height: 900 }
  },
  checks,
  samples,
  notes,
  errors: {
    pageErrors: buckets.flatMap((entry) => entry.pageErrors),
    consoleErrors: buckets.flatMap((entry) => entry.console),
    localFailures: buckets.flatMap((entry) => entry.local)
  }
};
fs.writeFileSync(path.join(RESULTS, "browser-raw.json"), JSON.stringify(raw, null, 2) + "\n");
await browser.close();
const failed = checks.filter((check) => !check.pass);
console.log(JSON.stringify({ total: checks.length, passed: checks.length - failed.length, allPassed: failed.length === 0 }));
if (failed.length) process.exitCode = 1;
