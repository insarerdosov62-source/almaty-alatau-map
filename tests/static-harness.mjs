/* Static integrity/syntax/preservation checks. Uses only Node built-ins + git. */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";

const ROOT = path.resolve(import.meta.dirname, "..");
const RESULTS_DIR = process.env.STATIC_RESULTS_DIR ? path.resolve(process.env.STATIC_RESULTS_DIR) : null;
const results = { generatedAt: new Date().toISOString(), checks: [] };
function record(name, pass, detail) {
  results.checks.push({ name, pass, detail });
  console.log((pass ? "PASS " : "FAIL ") + name);
}
function read(relative) { return fs.readFileSync(path.join(ROOT, relative)); }
function git(args) {
  return execFileSync("git", args, { cwd: ROOT, encoding: "utf8", maxBuffer: 32 * 1024 * 1024 });
}

// Syntax.
for (const file of [
  "js/region-registry.js", "js/world-2d.js", "js/app.js", "js/cartographia.js", "js/cartographia-worker.js",
  "js/pathfinder.js", "js/pathfinder-worker.js", "js/i18n.js",
  "js/support.js", "js/install.js", "sw.js",
  "tests/browser-harness.mjs", "tests/sw-node-harness.mjs", "tests/offline-commands-browser.mjs"
]) {
  try {
    execFileSync(process.execPath, ["--check", path.join(ROOT, file)], { stdio: "pipe" });
    record("syntax " + file, true, {});
  } catch (error) {
    record("syntax " + file, false, String(error.stderr || error));
  }
}
try {
  git(["diff", "--check"]);
  record("git diff --check", true, {});
} catch (error) {
  record("git diff --check", false, String(error.stderr || error));
}

// SHA-256 manifest: exact file set, bytes and digest.
const swSrc = read("sw.js").toString("utf8");
const swBuild = (/const\s+BUILD\s*=\s*"([^"]+)"/.exec(swSrc) || [])[1] || "";
const appSrc = read("js/app.js").toString("utf8");
const assetBuild = (/const\s+ASSET_BUILD\s*=\s*"([^"]+)"/.exec(appSrc) || [])[1] || "";
const manifest = JSON.parse(read("assets-manifest.json").toString("utf8"));
const problems = [];
const seen = new Set();
let totalBytes = 0;
for (const file of manifest.files) {
  if (seen.has(file.path)) problems.push("duplicate " + file.path);
  seen.add(file.path);
  const bytes = read(file.path);
  totalBytes += bytes.length;
  const digest = crypto.createHash("sha256").update(bytes).digest("hex");
  if (bytes.length !== file.bytes) problems.push("size " + file.path);
  if (digest !== file.sha256.toLowerCase()) problems.push("hash " + file.path);
  if (!fs.existsSync(path.join(ROOT, file.path))) problems.push("missing " + file.path);
}
const onDisk = [];
function walk(dir, prefix = "") {
  for (const entry of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
    const relative = prefix + entry.name;
    if (entry.isDirectory()) walk(path.join(dir, entry.name), relative + "/");
    else onDisk.push("assets/" + relative);
  }
}
walk("assets");
const unlisted = onDisk.filter((file) => !seen.has(file));
const missing = [...seen].filter((file) => !onDisk.includes(file));
record("manifest SHA-256 + bytes + file set", Boolean(swBuild) && manifest.build === swBuild && assetBuild === swBuild && problems.length === 0 && unlisted.length === 0 && missing.length === 0, {
  build: manifest.build, swBuild, assetBuild, files: manifest.files.length, totalBytes, problems, unlisted, missing
});

// Original HTML IDs are a strong no-regression signal for markup/features.
const originalHtml = git(["show", "HEAD:index.html"]);
const currentHtml = read("index.html").toString("utf8");
function ids(html) {
  // IDs created dynamically inside the original inline script live in js/app.js now.
  return [...html.replace(/<script[\s\S]*?<\/script>/g, "")
    .matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
}
const originalIds = new Set(ids(originalHtml));
const currentIds = ids(currentHtml);
const missingIds = [...originalIds].filter((id) => !currentIds.includes(id));
const duplicates = currentIds.filter((id, index) => currentIds.indexOf(id) !== index);
record("original HTML IDs preserved, no duplicates", missingIds.length === 0 && duplicates.length === 0, {
  original: originalIds.size, current: currentIds.length, missingIds, duplicates
});

// Deferred scripts remain in their exact contract order with matching ?v=BUILD.
const scripts = [...currentHtml.matchAll(/<script[^>]+src="([^"]+)"/g)].map((match) => match[1]);
const expectedScripts = [
  `./js/region-registry.js?v=${swBuild}`,
  `./js/vendor/pmtiles.js?v=${swBuild}`,
  `./js/vendor/maplibre-gl-csp.js?v=${swBuild}`,
  `./js/world-2d.js?v=${swBuild}`,
  `./js/app.js?v=${swBuild}`,
  `./js/cartographia.js?v=${swBuild}`,
  `./js/pathfinder.js?v=${swBuild}`,
  `./js/support.js?v=${swBuild}`,
  `./js/install.js?v=${swBuild}`,
  `./js/i18n.js?v=${swBuild}`
];
record("deferred script order unchanged", scripts.join(",") === expectedScripts.join(","), { scripts, expectedScripts });
record("no production dependency manifest added", !fs.existsSync(path.join(ROOT, "package.json")), {});

// Warnings and data-actuality markers must remain present.
const app = read("js/app.js").toString("utf8");
const i18n = read("js/i18n.js").toString("utf8");
const avalanche = JSON.parse(read("data/avalanche-zones.geojson").toString("utf8"));
const requiredMarkers = ["sampleBadge", "expired", "noData", "offline", "illustrative", "Не является официальным прогнозом", "не значит безопасно"];
const missingMarkers = requiredMarkers.filter((marker) => !app.includes(marker) && !i18n.includes(marker));
record("avalanche/weather warning markers retained", missingMarkers.length === 0, {
  missingMarkers, avalancheStatus: avalanche.status, validTo: avalanche.validTo,
  expiredAtCurrentDate: Date.now() >= Date.parse(avalanche.validTo)
});

results.summary = {
  total: results.checks.length,
  passed: results.checks.filter((check) => check.pass).length,
  allPassed: results.checks.every((check) => check.pass)
};
if (RESULTS_DIR) {
  fs.mkdirSync(RESULTS_DIR, { recursive: true });
  fs.writeFileSync(path.join(RESULTS_DIR, "static-raw.json"), JSON.stringify(results, null, 2) + "\n");
}
console.log(JSON.stringify(results.summary));
if (!results.summary.allPassed) process.exitCode = 1;
