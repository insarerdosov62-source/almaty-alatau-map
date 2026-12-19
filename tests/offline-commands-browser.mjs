/* Installed-Chrome regression harness for __alatauOffline.retry()/verify().
   Covers requestId correlation, bounded settlement, concurrency and the
   no-active-worker error path. Playwright is test-only, outside production. */
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const RESULTS = path.join(ROOT, "tests", "results");
const ORIGIN = process.env.ATLAS_ORIGIN || "http://127.0.0.1:4173";
const CHROME = process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const PLAYWRIGHT = process.env.PLAYWRIGHT_PATH ||
  "/private/var/folders/tf/828498ss18d_6v0kjzwn5ny80000gn/T/opencode/phoenix-audit-node/node_modules/playwright/index.mjs";
const { chromium } = await import(PLAYWRIGHT);

const checks = [];
const buckets = [];
function record(name, pass, detail) {
  checks.push({ name, pass, detail });
  console.log((pass ? "PASS " : "FAIL ") + name);
}
function wire(page) {
  const bucket = { pageErrors: [], console: [], local: [] };
  buckets.push(bucket);
  page.on("pageerror", (error) => bucket.pageErrors.push(String(error)));
  page.on("console", (message) => {
    if (message.type() === "error") bucket.console.push(message.text());
  });
  page.on("requestfailed", (request) => {
    if (request.url().startsWith(ORIGIN))
      bucket.local.push(request.url() + " :: " + (request.failure()?.errorText || ""));
  });
}
function isStatus(result) {
  return !!result && typeof result === "object" && Number.isInteger(result.requestId) &&
    typeof result.status === "string" && typeof result.ready === "boolean";
}
const boundedCall = (page, method, timeoutMs = 60000) => page.evaluate(async ({ name, limit }) => {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error("offline command timeout")), limit);
  });
  try { return await Promise.race([window.__alatauOffline[name](), timeout]); }
  finally { clearTimeout(timer); }
}, { name: method, limit: timeoutMs });
const sentCommands = (page) => page.evaluate(() => window.__sentOfflineCommands.slice());

const browser = await chromium.launch({
  executablePath: CHROME,
  headless: true,
  args: ["--disable-background-timer-throttling", "--disable-renderer-backgrounding"]
});
const context = await browser.newContext({
  viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, serviceWorkers: "allow"
});
await context.addInitScript(() => {
  window.__sentOfflineCommands = [];
  if (typeof ServiceWorker === "undefined") return;
  const original = ServiceWorker.prototype.postMessage;
  ServiceWorker.prototype.postMessage = function (message, ...rest) {
    if (message && typeof message.type === "string" && message.type.startsWith("atlas:")) {
      window.__sentOfflineCommands.push({ type: message.type, requestId: message.requestId });
    }
    return original.call(this, message, ...rest);
  };
});

const page = await context.newPage();
wire(page);
await page.goto(ORIGIN + "/", { waitUntil: "domcontentloaded", timeout: 30000 });
await page.waitForFunction(() => window.__atlasDataState?.ui?.status === "ready", null, { timeout: 40000 });
await page.waitForFunction(() => window.__atlasOfflineStatus?.status === "ready" && window.__atlasOfflineReady === true, null, { timeout: 180000 });

const retryResult = await boundedCall(page, "retry");
const retrySent = (await sentCommands(page)).filter((entry) => entry.type === "atlas:retry-offline").at(-1);
record("retry() resolves with its own requestId and status object",
  isStatus(retryResult) && !!retrySent && retryResult.requestId === retrySent.requestId &&
  retryResult.ready === true && retryResult.files === 78,
  { result: retryResult, sent: retrySent });

const verifyResult = await boundedCall(page, "verify");
const verifySent = (await sentCommands(page)).filter((entry) => entry.type === "atlas:verify-offline").at(-1);
record("verify() resolves with its own requestId and status object",
  isStatus(verifyResult) && !!verifySent && verifyResult.requestId === verifySent.requestId &&
  verifyResult.ready === true && verifyResult.files === 78,
  { result: verifyResult, sent: verifySent });

const before = (await sentCommands(page)).length;
const concurrent = await page.evaluate(async () => {
  const bounded = (promise) => {
    let timer;
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error("offline command timeout")), 60000);
    });
    return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
  };
  return Promise.all([
    bounded(window.__alatauOffline.retry()),
    bounded(window.__alatauOffline.verify()),
    bounded(window.__alatauOffline.status())
  ]);
});
const concurrentSent = (await sentCommands(page)).slice(before);
const byType = (type) => concurrentSent.filter((entry) => entry.type === type).at(-1);
const expected = [byType("atlas:retry-offline"), byType("atlas:verify-offline"), byType("atlas:offline-status")];
const ids = concurrent.map((result) => result && result.requestId);
record("concurrent commands settle independently with distinct requestIds",
  expected.every((sent) => !!sent) && ids.every((id, i) => Number.isInteger(id) && id === expected[i].requestId) &&
  new Set(ids).size === 3 && concurrent.every(isStatus),
  { results: concurrent, sent: concurrentSent });

const offlineMirror = await page.evaluate(() => ({
  dataState: { ...window.__atlasDataState.offline }, worker: { ...window.__atlasOfflineStatus }
}));
record("offline data state mirrors the worker status",
  offlineMirror.dataState.status === offlineMirror.worker.status &&
  offlineMirror.dataState.ready === offlineMirror.worker.ready &&
  offlineMirror.dataState.build === offlineMirror.worker.build && offlineMirror.dataState.at > 0,
  offlineMirror);
await context.close();

// No active worker: all three helpers must settle with the documented null result.
const failedContext = await browser.newContext({ serviceWorkers: "allow" });
await failedContext.addInitScript(() => {
  if (!navigator.serviceWorker) return;
  Object.defineProperty(navigator.serviceWorker, "ready", {
    configurable: true,
    get() { return Promise.reject(new Error("simulated missing worker")); }
  });
});
const failedPage = await failedContext.newPage();
wire(failedPage);
await failedPage.goto(ORIGIN + "/", { waitUntil: "domcontentloaded", timeout: 30000 });
await failedPage.waitForFunction(() => !!window.__alatauOffline, null, { timeout: 10000 });
const failedResults = await boundedCall(failedPage, "retry", 10000);
const failedStatus = await boundedCall(failedPage, "verify", 10000);
const failedNoWorker = await boundedCall(failedPage, "status", 10000);
record("commands settle with null when no service worker is active",
  failedResults === null && failedStatus === null && failedNoWorker === null,
  { retry: failedResults, verify: failedStatus, status: failedNoWorker });
await failedContext.close();

const raw = {
  generatedAt: new Date().toISOString(),
  environment: {
    chrome: await browser.version(), executable: CHROME, playwright: PLAYWRIGHT,
    origin: ORIGIN, viewport: { width: 1440, height: 900 }
  },
  checks,
  errors: {
    pageErrors: buckets.flatMap((entry) => entry.pageErrors),
    consoleErrors: buckets.flatMap((entry) => entry.console),
    localFailures: buckets.flatMap((entry) => entry.local)
  }
};
fs.mkdirSync(RESULTS, { recursive: true });
fs.writeFileSync(path.join(RESULTS, "offline-commands-raw.json"), JSON.stringify(raw, null, 2) + "\n");
await browser.close();
const failed = checks.filter((check) => !check.pass);
console.log(JSON.stringify({ total: checks.length, passed: checks.length - failed.length, allPassed: failed.length === 0 }));
if (failed.length) process.exitCode = 1;
