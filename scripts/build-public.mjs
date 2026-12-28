#!/usr/bin/env node
/*
 * Foundation Phase II — deterministic public build.
 *
 * The build is an allowlist, not a denylist. Only the files named here can ever
 * reach the output directory. The output is assembled in a sibling temporary
 * directory, verified recursively, then swapped into place. A failed build never
 * leaves a half-written `dist` and never deletes an unrelated directory.
 *
 * No production dependency is used: only Node built-ins.
 *
 * Usage:
 *   node scripts/build-public.mjs                  # build ./dist
 *   node scripts/build-public.mjs --out /tmp/site  # build elsewhere
 *   node scripts/build-public.mjs --self-test      # positive + negative tests
 *   node scripts/build-public.mjs --check          # build to a temp dir, verify, remove
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_ROOT = path.resolve(SCRIPT_DIR, "..");
export const DEFAULT_OUT = "dist";
export const ALLOWLIST_VERSION = 1;

// Root files that are part of the public site. Keep this list explicit.
export const ROOT_FILES = Object.freeze([
  "index.html",
  "sw.js",
  "manifest.json",
  "assets-manifest.json",
  "_headers",
  "robots.txt",
  "sitemap.xml",
  "google70a669cc3868949c.html",
  "icon-192.png",
  "icon-512.png"
]);

// Directories that may contain published files. AEG-10: only `assets` is governed by a manifest;
// css/js/data are governed by the explicit lists below, so a new file there is never published silently.
export const PUBLIC_DIRS = Object.freeze(["css", "js", "assets", "data"]);

// AEG-10: explicit code/style list. Adding a file here is a reviewed change to the public surface.
export const PUBLIC_CODE_FILES = Object.freeze([
  "css/main.css",
  "css/vendor/maplibre-gl.css",
  "js/vendor/maplibre-gl-csp.js",
  "js/vendor/maplibre-gl-csp-worker.js",
  "js/vendor/pmtiles.js",
  "js/world-2d.js",
  "js/region-registry.js",
  "js/app.js",
  "js/cartographia.js",
  "js/cartographia-worker.js",
  "js/pathfinder.js",
  "js/pathfinder-worker.js",
  "js/support.js",
  "js/install.js",
  "js/i18n.js",
  "js/renderer/renderer-interface.js",
  "js/renderer/gpu-resources.js",
  "js/renderer/elevation-service.js",
  "js/renderer/asset-loader.js",
  "js/renderer/terrain-core.js",
  "js/renderer/sky-atmosphere.js",
  "js/renderer/terrain-materials.js",
  "js/renderer/satellite-tiles.js",
  "js/renderer/camera-controller.js",
  "js/renderer/route-gpu.js",
  "js/renderer/carto-gpu.js",
  "js/renderer/quality-manager.js",
  "js/renderer/gl2-renderer.js"
]);

// AEG-10: fixed data files; the active Cartographia & Pathfinder pack directories are derived
// from current.json and signed manifests (see publicDataFiles).
export const PUBLIC_DATA_FILES = Object.freeze([
  "data/reconciliation/atlas-reconciliation.json",
  "data/cartographia/current.json",
  "data/pathfinder/current.json",
  "data/world/manifest.json"
]);

// Never copied and never accepted in an output tree.
export const FORBIDDEN_SEGMENTS = Object.freeze([
  ".git", ".github", ".DS_Store", "node_modules", "docs", "tests", "scripts",
  "coverage", "dist", ".cache"
]);
export const FORBIDDEN_EXTENSIONS = Object.freeze([
  ".md", ".log", ".tmp", ".bak", ".orig", ".rej", ".map"
]);

export const EXCLUDED_PUBLIC_FILES = Object.freeze([
  "data/avalanche-zones.geojson"
]);

const REQUIRED_FILES = Object.freeze([
  ...ROOT_FILES,
  ...PUBLIC_CODE_FILES,
  "assets/data/summit-tracks.json",
  "assets/peaks/credits.json",
  "assets/dem-source.json",
  "assets/satellite-source.json",
  "data/reconciliation/atlas-reconciliation.json",
  "data/cartographia/current.json",
  "data/pathfinder/current.json",
  "data/world/manifest.json"
]);

function toPosix(value) {
  return value.split(path.sep).join("/");
}

function sha256(buffer) {
  return crypto.createHash("sha256").update(buffer).digest("hex");
}

function fail(message) {
  throw new Error(message);
}

function assertInsideRoot(relative) {
  if (!relative || path.isAbsolute(relative)) fail("Недопустимый путь: " + relative);
  const normalized = path.posix.normalize(toPosix(relative));
  if (normalized === ".." || normalized.startsWith("../") || normalized.includes("/../"))
    fail("Выход за пределы дерева запрещён: " + relative);
  return normalized;
}

export function isAllowed(relative) {
  const rel = assertInsideRoot(relative);
  if (ROOT_FILES.includes(rel)) return true;
  if (rel.startsWith("regions/")) return true;
  if (rel.startsWith("places/")) return true;
  return PUBLIC_DIRS.some((dir) => rel.startsWith(dir + "/"));
}

// Exact set of data files that may be published, derived from current.json + pack manifest.
export function publicDataFiles(root) {
  const set = new Set(PUBLIC_DATA_FILES);
  let current;
  try {
    current = JSON.parse(readFile(root, "data/cartographia/current.json").toString("utf8"));
  } catch (error) {
    fail("data/cartographia/current.json не читается: " + error.message);
  }
  if (!current || typeof current.packId !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(current.packId))
    fail("Некорректный packId в current.json");
  const packDir = "data/cartographia/packs/" + current.packId;
  set.add(packDir + "/manifest.json");
  let manifest;
  try {
    manifest = JSON.parse(readFile(root, packDir + "/manifest.json").toString("utf8"));
  } catch (error) {
    fail("manifest пакета Cartographia не читается: " + error.message);
  }
  if (!manifest || typeof manifest.files !== "object" || Array.isArray(manifest.files) || !manifest.files)
    fail("Некорректный manifest пакета Cartographia");
  for (const name of Object.keys(manifest.files)) {
    if (!name || name.includes("/") || name.includes("..")) fail("Недопустимое имя файла пакета: " + name);
    set.add(packDir + "/" + name);
  }
  // The pack-local pointer copy is part of the pack when present.
  if (fs.existsSync(path.join(root, packDir, "current.json"))) set.add(packDir + "/current.json");

  let pfCurrent;
  try {
    pfCurrent = JSON.parse(readFile(root, "data/pathfinder/current.json").toString("utf8"));
  } catch (error) {
    fail("data/pathfinder/current.json не читается: " + error.message);
  }
  if (!pfCurrent || typeof pfCurrent.packId !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(pfCurrent.packId))
    fail("Некорректный packId в data/pathfinder/current.json");
  const pfDir = "data/pathfinder/packs/" + pfCurrent.packId;
  set.add(pfDir + "/manifest.json");
  let pfManifest;
  try {
    pfManifest = JSON.parse(readFile(root, pfDir + "/manifest.json").toString("utf8"));
  } catch (error) {
    fail("manifest пакета Pathfinder не читается: " + error.message);
  }
  if (!pfManifest || typeof pfManifest.files !== "object" || Array.isArray(pfManifest.files) || !pfManifest.files)
    fail("Некорректный manifest пакета Pathfinder");
  for (const name of Object.keys(pfManifest.files)) {
    if (!name || name.includes("/") || name.includes("..")) fail("Недопустимое имя файла Pathfinder: " + name);
    set.add(pfDir + "/" + name);
  }
  if (fs.existsSync(path.join(root, pfDir, "current.json"))) set.add(pfDir + "/current.json");

  let worldManifest;
  try {
    worldManifest = JSON.parse(readFile(root, "data/world/manifest.json").toString("utf8"));
  } catch (error) {
    fail("data/world/manifest.json не читается: " + error.message);
  }
  if (!worldManifest || !Array.isArray(worldManifest.files) || !worldManifest.files.length)
    fail("Некорректный data/world/manifest.json");
  for (const entry of worldManifest.files) {
    if (!entry || typeof entry.path !== "string" || !entry.path.startsWith("data/world/") || entry.path.includes(".."))
      fail("Недопустимый путь в data/world/manifest.json: " + (entry && entry.path));
    set.add(entry.path);
  }
  return set;
}

export function isForbidden(relative) {
  const rel = assertInsideRoot(relative);
  const segments = rel.split("/");
  if (segments.some((segment) => FORBIDDEN_SEGMENTS.includes(segment))) return true;
  if (segments.some((segment) => segment.startsWith(".") && segment !== ".")) return true;
  return FORBIDDEN_EXTENSIONS.includes(path.extname(rel).toLowerCase());
}

function readFile(root, relative) {
  return fs.readFileSync(path.join(root, relative));
}

function lstat(root, relative) {
  return fs.lstatSync(path.join(root, relative));
}

function walk(root, relativeDir, out) {
  const absolute = path.join(root, relativeDir);
  for (const entry of fs.readdirSync(absolute, { withFileTypes: true })) {
    const relative = toPosix(path.join(relativeDir, entry.name));
    const stat = fs.lstatSync(path.join(root, relative));
    if (stat.isSymbolicLink()) fail("Символические ссылки запрещены: " + relative);
    if (stat.isDirectory()) {
      walk(root, relative, out);
    } else if (stat.isFile()) {
      out.push(relative);
    } else {
      fail("Неподдерживаемый тип файла: " + relative);
    }
  }
}

function collectRegionFiles(root) {
  const regionsRoot = path.join(root, "regions");
  if (!fs.existsSync(regionsRoot)) return [];
  const rootStat = fs.lstatSync(regionsRoot);
  if (rootStat.isSymbolicLink()) fail("Символические ссылки запрещены: regions");
  if (!rootStat.isDirectory()) fail("Ожидался каталог: regions");
  const out = [];
  for (const entry of fs.readdirSync(regionsRoot, { withFileTypes: true })) {
    if (entry.name.startsWith(".")) continue;
    const rid = entry.name;
    if (!/^[a-z0-9-]+$/i.test(rid)) fail("Недопустимый каталог региона: regions/" + rid);
    const rAbs = path.join(regionsRoot, rid);
    const rStat = fs.lstatSync(rAbs);
    if (rStat.isSymbolicLink()) fail("Символические ссылки запрещены: regions/" + rid);
    if (!rStat.isDirectory()) continue;
    const rFiles = [];
    walk(root, "regions/" + rid, rFiles);
    let activeCarto = null;
    let activePf = null;
    const cartoCur = path.join(rAbs, "data/cartographia/current.json");
    if (fs.existsSync(cartoCur)) {
      const c = JSON.parse(fs.readFileSync(cartoCur, "utf8"));
      if (c && typeof c.packId === "string") activeCarto = c.packId;
    }
    const pfCur = path.join(rAbs, "data/pathfinder/current.json");
    if (fs.existsSync(pfCur)) {
      const c = JSON.parse(fs.readFileSync(pfCur, "utf8"));
      if (c && typeof c.packId === "string") activePf = c.packId;
    }
    for (const rel of rFiles) {
      if (EXCLUDED_PUBLIC_FILES.includes(rel)) continue;
      const cm = /^regions\/[^/]+\/data\/cartographia\/packs\/([^/]+)\//.exec(rel);
      if (cm && activeCarto && cm[1] !== activeCarto) continue;
      const pm = /^regions\/[^/]+\/data\/pathfinder\/packs\/([^/]+)\//.exec(rel);
      if (pm && activePf && pm[1] !== activePf) continue;
      out.push(rel);
    }
  }
  return out;
}

const MAX_REGION_FILES = 500;
// Match Cloudflare Pages single-file limit (25 MiB).
const MAX_REGION_FILE_BYTES = 25 * 1024 * 1024;
const MAX_REGION_TOTAL_BYTES = 96 * 1024 * 1024;

function assertRegionCartridges(root, files, expectedBuild = null) {
  const regionFiles = files.filter((rel) => rel.startsWith("regions/"));
  if (!regionFiles.length) return [];
  const byRegion = new Map();
  for (const rel of regionFiles) {
    const rid = rel.split("/")[1];
    if (!byRegion.has(rid)) byRegion.set(rid, new Set());
    byRegion.get(rid).add(rel);
  }
  const warnings = [];
  for (const [rid, fileSet] of byRegion.entries()) {
    const manRel = "regions/" + rid + "/manifest.json";
    if (!fileSet.has(manRel)) {
      warnings.push("Region cartridge regions/" + rid + " has no manifest.json");
      continue;
    }
    const manifest = JSON.parse(readFile(root, manRel).toString("utf8"));
    if (!manifest || !Array.isArray(manifest.files) || !manifest.files.length) {
      fail("Некорректный manifest региона: " + manRel);
    }
    if (String(manifest.regionId || "") !== rid) {
      fail("Несовпадение regionId в " + manRel + ": " + manifest.regionId + " != " + rid);
    }
    if (expectedBuild && manifest.build && String(manifest.build) !== String(expectedBuild)) {
      fail("Версия картриджа региона не совпадает с BUILD (" + expectedBuild + "): " + manRel + " (" + manifest.build + ")");
    }
    if (manifest.files.length > MAX_REGION_FILES) {
      fail("Слишком много файлов в картридже региона " + rid + ": " + manifest.files.length);
    }
    const listed = new Set();
    let totalBytes = 0;
    for (const entry of manifest.files) {
      if (!entry || typeof entry.path !== "string" || !entry.path.startsWith("regions/" + rid + "/")) {
        fail("Недопустимый путь в manifest региона " + rid + ": " + (entry && entry.path));
      }
      if (!fileSet.has(entry.path)) fail("Файл региона отсутствует на диске: " + entry.path);
      const buf = readFile(root, entry.path);
      if (buf.length > MAX_REGION_FILE_BYTES) {
        fail("Файл региона превышает лимит 25 MiB (Cloudflare Pages): " + entry.path);
      }
      if (buf.length !== entry.bytes) fail("Размер файла региона не совпадает: " + entry.path);
      if (sha256(buf) !== String(entry.sha256).toLowerCase()) fail("SHA-256 файла региона не совпадает: " + entry.path);
      listed.add(entry.path);
      totalBytes += buf.length;
    }
    if (totalBytes > MAX_REGION_TOTAL_BYTES) {
      fail("Суммарный размер картриджа региона превышает 96 MiB: " + rid + " (" + totalBytes + " B)");
    }
    for (const rel of fileSet) {
      if (rel !== manRel && !listed.has(rel)) {
        fail("Файл региона не указан в " + manRel + ": " + rel);
      }
    }
  }
  return warnings;
}

function collectPlaceFiles(root) {
  const placesRoot = path.join(root, "places");
  if (!fs.existsSync(placesRoot)) return [];
  const rootStat = fs.lstatSync(placesRoot);
  if (rootStat.isSymbolicLink()) fail("Символические ссылки запрещены: places");
  if (!rootStat.isDirectory()) fail("Ожидался каталог: places");
  const raw = [];
  walk(root, "places", raw);
  const out = [];
  for (const rel of raw) {
    if (rel.split("/").some((segment) => segment.startsWith("."))) continue;
    if (!rel.endsWith(".html")) fail("Недопустимый файл в places/ (ожидается .html): " + rel);
    out.push(rel);
  }
  return out;
}

export function collectSourceFiles(root = DEFAULT_ROOT) {
  const files = [];
  for (const relative of ROOT_FILES) {
    const absolute = path.join(root, relative);
    if (!fs.existsSync(absolute)) fail("Отсутствует обязательный файл: " + relative);
    const stat = fs.lstatSync(absolute);
    if (stat.isSymbolicLink()) fail("Символические ссылки запрещены: " + relative);
    if (!stat.isFile()) fail("Ожидался файл: " + relative);
    files.push(relative);
  }
  for (const dir of PUBLIC_DIRS) {
    const absolute = path.join(root, dir);
    if (!fs.existsSync(absolute)) fail("Отсутствует публичный каталог: " + dir);
    const stat = fs.lstatSync(absolute);
    if (stat.isSymbolicLink()) fail("Символические ссылки запрещены: " + dir);
    if (!stat.isDirectory()) fail("Ожидался каталог: " + dir);
    walk(root, dir, files);
  }
  files.push(...collectRegionFiles(root));
  files.push(...collectPlaceFiles(root));
  const dataAllowed = publicDataFiles(root);
  const filtered = files.filter((relative) => {
    if (EXCLUDED_PUBLIC_FILES.includes(relative)) return false;
    if (/^data\/(?:cartographia\/packs\/mf-[0-9a-f]{12}|pathfinder\/packs\/pf-[0-9a-f]{12})\//.test(relative) && !dataAllowed.has(relative)) {
      return false;
    }
    return true;
  });
  for (const relative of filtered) {
    if (!isAllowed(relative)) fail("Файл вне allowlist: " + relative);
    if (isForbidden(relative)) fail("Запрещённый файл в публичном дереве: " + relative);
    if ((relative.startsWith("css/") || relative.startsWith("js/")) && !PUBLIC_CODE_FILES.includes(relative))
      fail("Файл вне явного списка кода (AEG-10): " + relative);
    if (relative.startsWith("data/") && !dataAllowed.has(relative))
      fail("Файл вне явного списка data (AEG-10): " + relative);
  }
  for (const relative of [...PUBLIC_CODE_FILES, ...dataAllowed]) {
    if (!filtered.includes(relative)) fail("Отсутствует файл из явного списка: " + relative);
  }
  return [...new Set(filtered)].sort();
}

function parseManifest(root) {
  let manifest;
  try {
    manifest = JSON.parse(readFile(root, "assets-manifest.json").toString("utf8"));
  } catch (error) {
    fail("assets-manifest.json не читается: " + error.message);
  }
  if (!manifest || typeof manifest.build !== "string" || !Array.isArray(manifest.files))
    fail("assets-manifest.json имеет неверную структуру");
  const seen = new Set();
  for (const file of manifest.files) {
    if (!file || typeof file.path !== "string" || !file.path)
      fail("Некорректная запись manifest: " + JSON.stringify(file));
    if (seen.has(file.path)) fail("Дубликат в manifest: " + file.path);
    seen.add(file.path);
    if (!Number.isInteger(file.bytes) || file.bytes < 0)
      fail("Некорректный размер в manifest: " + file.path);
    if (typeof file.sha256 !== "string" || !/^[a-f0-9]{64}$/i.test(file.sha256))
      fail("Некорректный SHA-256 в manifest: " + file.path);
  }
  return manifest;
}

function extractSwBuild(source) {
  const match = source.match(/const\s+BUILD\s*=\s*"([^"]+)"/);
  return match ? match[1] : null;
}

function extractAppBuild(source) {
  const match = source.match(/const\s+ASSET_BUILD\s*=\s*"([^"]+)"/);
  return match ? match[1] : null;
}

function versionUrls(source) {
  // Only local asset URLs count. External links such as youtube.com/watch?v=... are not build versions.
  return [...source.matchAll(/(?:\.\/|\.\.\/)[^"'\s)]*?\?v=([0-9]+)/g)].map((match) => match[1]);
}

function assertVersionContract(root, build) {
  const sw = readFile(root, "sw.js").toString("utf8");
  const app = readFile(root, "js/app.js").toString("utf8");
  const html = readFile(root, "index.html").toString("utf8");
  const css = readFile(root, "css/main.css").toString("utf8");
  const manifest = parseManifest(root);

  if (manifest.build !== build) fail("manifest build " + manifest.build + " != " + build);
  if (extractSwBuild(sw) !== build) fail("sw.js BUILD не совпадает с manifest");
  if (extractAppBuild(app) !== build) fail("js/app.js ASSET_BUILD не совпадает с manifest");
  const metaBuild = html.match(/<meta\s+name=["']atlas-build["']\s+content=["']([^"']+)["']/i);
  if (!metaBuild || metaBuild[1] !== build) fail("index.html meta[name=atlas-build] не совпадает с manifest");
  const cartoBuild = readFile(root, "js/cartographia.js").toString("utf8").match(/const\s+BUILD\s*=\s*"([^"]+)"/);
  if (!cartoBuild || cartoBuild[1] !== build) fail("js/cartographia.js BUILD не совпадает с manifest");
  const pfBuild = readFile(root, "js/pathfinder.js").toString("utf8").match(/const\s+PF_BUILD\s*=\s*"([^"]+)"/);
  if (!pfBuild || pfBuild[1] !== build) fail("js/pathfinder.js PF_BUILD не совпадает с manifest");
  const rendererBuild = readFile(root, "js/renderer/renderer-interface.js").toString("utf8").match(/const\s+RENDERER_BUILD\s*=\s*"([^"]+)"/);
  if (!rendererBuild || rendererBuild[1] !== build) fail("js/renderer/renderer-interface.js RENDERER_BUILD не совпадает с manifest");

  const htmlVersions = versionUrls(html);
  if (htmlVersions.length === 0) fail("index.html не содержит версионированных URL");
  if (htmlVersions.some((version) => version !== build))
    fail("index.html содержит чужую версию: " + [...new Set(htmlVersions)].join(","));

  const shellBlock = sw.match(/const\s+APP_SHELL\s*=\s*\[([\s\S]*?)\];/);
  const shellText = shellBlock ? shellBlock[1] : "";
  for (const relative of PUBLIC_CODE_FILES) {
    const source = readFile(root, relative).toString("utf8");
    const versions = versionUrls(source);
    if (versions.some((version) => version !== build))
      fail(relative + " содержит чужую версию: " + [...new Set(versions)].join(","));
    if (relative.endsWith(".js")) {
      for (const m of source.matchAll(/\b(?:import|export)\s+(?:[^"']*?\s+from\s+)?["'](\.[^"']+\.js(?:\?[^"']*)?)["']/g)) {
        const rawSpec = m[1];
        const resolved = new URL(rawSpec, "https://atlas.local/" + relative);
        if (resolved.searchParams.get("v") !== build) {
          fail(relative + " содержит неверсионированный ES-импорт (G-TF-11): " + rawSpec);
        }
        const shellNeedle = "./" + resolved.pathname.replace(/^\//, "");
        if (!shellText.includes(shellNeedle)) {
          fail("sw.js APP_SHELL не покрывает транзитивный ES-импорт " + shellNeedle + " из " + relative);
        }
      }
    }
  }
  // css/main.css legitimately may have no ?v= URL, but any it has must match.
  if (css.length === 0) fail("css/main.css пуст");
  return build;
}

function assertAssetManifestMatchesTree(root, files) {
  const manifest = parseManifest(root);
  const manifestPaths = new Set(manifest.files.map((file) => file.path));
  const assetFiles = files.filter((relative) => relative.startsWith("assets/"));
  for (const relative of assetFiles) {
    if (!manifestPaths.has(relative)) fail("Ресурс отсутствует в manifest: " + relative);
    const bytes = readFile(root, relative);
    const entry = manifest.files.find((file) => file.path === relative);
    if (bytes.length !== entry.bytes) fail("Размер ресурса не совпадает: " + relative);
    if (sha256(bytes) !== entry.sha256.toLowerCase()) fail("SHA-256 не совпадает: " + relative);
  }
  for (const relative of manifestPaths) {
    if (!assetFiles.includes(relative)) fail("Файл manifest отсутствует на диске: " + relative);
  }
  return manifest;
}

// AEG-11: a report-only CSP in _headers must carry the hash of every inline script in index.html,
// so an edited inline loader cannot silently drift away from the policy.
function assertHeaderPolicy(root) {
  const headers = readFile(root, "_headers").toString("utf8");
  const csp = headers.match(/Content-Security-Policy(?:-Report-Only)?:\s*(.+)/);
  if (!csp) return;
  const html = readFile(root, "index.html").toString("utf8");
  const inline = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].map((match) => match[1]);
  for (const body of inline) {
    const token = "'sha256-" + crypto.createHash("sha256").update(body, "utf8").digest("base64") + "'";
    if (!csp[1].includes(token)) fail("_headers: CSP не содержит хеш inline-скрипта index.html (AEG-11): " + token);
  }
}

function assertServiceWorkerReferences(root, files) {
  const source = readFile(root, "sw.js").toString("utf8");
  const block = source.match(/const\s+APP_SHELL\s*=\s*\[([\s\S]*?)\];/);
  if (!block) fail("sw.js: APP_SHELL не найден");
  const references = [...block[1].matchAll(/"\.\/([^"?]+)/g)].map((match) => match[1])
    .filter((reference) => reference && reference !== "");
  const present = new Set(files);
  for (const reference of references) {
    if (reference === "" || reference === "offline-state" || reference === "offline-ready") continue;
    if (!present.has(reference)) fail("sw.js ссылается на отсутствующий файл: " + reference);
  }
  return references;
}

function assertCartographiaPack(root, files) {
  if (!files.includes("data/cartographia/current.json")) {
    fail("Отсутствует data/cartographia/current.json");
  }
  const current = JSON.parse(readFile(root, "data/cartographia/current.json").toString("utf8"));
  if (!current || typeof current.packId !== "string" || !current.packId) {
    fail("Некорректный data/cartographia/current.json");
  }
  const packDir = "data/cartographia/packs/" + current.packId;
  const manifestPath = packDir + "/manifest.json";
  if (!files.includes(manifestPath)) fail("Отсутствует manifest пакета Cartographia: " + manifestPath);
  const manBytes = readFile(root, manifestPath);
  if (typeof current.manifestSha256 !== "string" || !/^[a-f0-9]{64}$/i.test(current.manifestSha256))
    fail("current.json: manifestSha256 обязателен (AEG-09)");
  if (sha256(manBytes) !== current.manifestSha256.toLowerCase()) {
    fail("SHA-256 manifest.json не совпадает с current.json");
  }
  if (Number.isInteger(current.manifestBytes) && current.manifestBytes !== manBytes.length)
    fail("manifestBytes в current.json не совпадает с размером manifest.json");
  const manifest = JSON.parse(manBytes.toString("utf8"));
  if (manifest.packId !== current.packId || !manifest.files || typeof manifest.files !== "object") {
    fail("Некорректный manifest пакета Cartographia");
  }
  for (const [name, meta] of Object.entries(manifest.files)) {
    const rel = packDir + "/" + name;
    if (!files.includes(rel)) fail("Отсутствует файл пакета Cartographia: " + rel);
    const bytes = readFile(root, rel);
    if (bytes.length !== meta.bytes) fail("Размер файла пакета не совпадает: " + rel);
    if (sha256(bytes) !== String(meta.sha256).toLowerCase()) fail("SHA-256 файла пакета не совпадает: " + rel);
  }
  // The pack-local pointer copy is published too, so it must be byte-identical to the root pointer.
  const packCurrent = packDir + "/current.json";
  if (files.includes(packCurrent)) {
    if (sha256(readFile(root, packCurrent)) !== sha256(readFile(root, "data/cartographia/current.json")))
      fail("pack current.json не совпадает с data/cartographia/current.json (AEG-09)");
  }
  // AEG-09: reconciliation must be bound to exactly this pack and manifest.
  const rec = JSON.parse(readFile(root, "data/reconciliation/atlas-reconciliation.json").toString("utf8"));
  if (!rec || rec.schema !== "alatau-reconciliation/2") fail("reconciliation: неподдерживаемая схема");
  if (rec.packId !== current.packId) fail("reconciliation.packId не совпадает с current.json");
  if (!rec.generatedFrom || String(rec.generatedFrom.packManifestSha256).toLowerCase() !== current.manifestSha256.toLowerCase())
    fail("reconciliation.generatedFrom.packManifestSha256 не совпадает с manifest пакета");
  const warnings = [];
  try {
    const provenance = JSON.parse(readFile(root, packDir + "/provenance.json").toString("utf8"));
    if (provenance && provenance.g2bExtractSha256 == null)
      warnings.push("AEG-13: provenance.json of pack " + current.packId + " has no g2bExtractSha256 (input digest not recorded)");
  } catch { /* provenance is optional for fixtures */ }
  return warnings;
}

function assertPathfinderPack(root, files) {
  if (!files.includes("data/pathfinder/current.json")) {
    fail("Отсутствует data/pathfinder/current.json");
  }
  const current = JSON.parse(readFile(root, "data/pathfinder/current.json").toString("utf8"));
  if (!current || typeof current.packId !== "string" || !current.packId) {
    fail("Некорректный data/pathfinder/current.json");
  }
  const packDir = "data/pathfinder/packs/" + current.packId;
  const manifestPath = packDir + "/manifest.json";
  if (!files.includes(manifestPath)) fail("Отсутствует manifest пакета Pathfinder: " + manifestPath);
  const manBytes = readFile(root, manifestPath);
  if (typeof current.manifestSha256 !== "string" || !/^[a-f0-9]{64}$/i.test(current.manifestSha256))
    fail("data/pathfinder/current.json: manifestSha256 обязателен (AEG-09)");
  if (sha256(manBytes) !== current.manifestSha256.toLowerCase()) {
    fail("SHA-256 Pathfinder manifest.json не совпадает с current.json");
  }
  if (Number.isInteger(current.manifestBytes) && current.manifestBytes !== manBytes.length)
    fail("manifestBytes в data/pathfinder/current.json не совпадает с размером manifest.json");
  const manifest = JSON.parse(manBytes.toString("utf8"));
  if (manifest.packId !== current.packId || !manifest.files || typeof manifest.files !== "object") {
    fail("Некорректный manifest пакета Pathfinder");
  }
  for (const [name, meta] of Object.entries(manifest.files)) {
    const rel = packDir + "/" + name;
    if (!files.includes(rel)) fail("Отсутствует файл пакета Pathfinder: " + rel);
    const bytes = readFile(root, rel);
    if (bytes.length !== meta.bytes) fail("Размер файла Pathfinder не совпадает: " + rel);
    if (sha256(bytes) !== String(meta.sha256).toLowerCase()) fail("SHA-256 файла Pathfinder не совпадает: " + rel);
  }
  const packCurrent = packDir + "/current.json";
  if (files.includes(packCurrent)) {
    if (sha256(readFile(root, packCurrent)) !== sha256(readFile(root, "data/pathfinder/current.json")))
      fail("pack current.json Pathfinder не совпадает с data/pathfinder/current.json (AEG-09)");
  }
  const warnings = [];
  if (files.includes(packDir + "/provenance.json")) {
    const prov = JSON.parse(readFile(root, packDir + "/provenance.json").toString("utf8"));
    if (!prov || !prov.inputs || !prov.inputs.g2bPbfSha256)
      warnings.push("AEG-13: Pathfinder provenance.json missing g2bPbfSha256");
    if (prov && prov.stats && prov.stats.syntheticEdgesCount !== 0)
      fail("Pathfinder provenance reports non-zero syntheticEdgesCount");
  }
  return warnings;
}

const MAX_WORLD_FILES = 128;
const MAX_WORLD_FILE_BYTES = 25 * 1024 * 1024;
const MAX_WORLD_TOTAL_BYTES = 32 * 1024 * 1024;

function assertWorldPack(root, files, expectedBuild = null) {
  if (!files.includes("data/world/manifest.json")) fail("Отсутствует data/world/manifest.json");
  const manifest = JSON.parse(readFile(root, "data/world/manifest.json").toString("utf8"));
  if (!manifest || manifest.schema !== "alatau-world-pack/1" || !Array.isArray(manifest.files) || !manifest.files.length)
    fail("Некорректный data/world/manifest.json");
  if (expectedBuild && manifest.build && String(manifest.build) !== String(expectedBuild))
    fail("Версия data/world/manifest.json не совпадает с BUILD (" + expectedBuild + "): " + manifest.build);
  if (manifest.files.length > MAX_WORLD_FILES)
    fail("Слишком много файлов в data/world/manifest.json: " + manifest.files.length);
  const listed = new Set();
  let totalBytes = 0;
  for (const entry of manifest.files) {
    if (!entry || typeof entry.path !== "string" || !entry.path.startsWith("data/world/") || entry.path.includes(".."))
      fail("Недопустимый путь в data/world/manifest.json: " + (entry && entry.path));
    if (listed.has(entry.path)) fail("Дубликат в data/world/manifest.json: " + entry.path);
    if (!files.includes(entry.path)) fail("Файл data/world отсутствует на диске: " + entry.path);
    const buf = readFile(root, entry.path);
    if (buf.length > MAX_WORLD_FILE_BYTES)
      fail("Файл data/world превышает лимит 25 MiB (Cloudflare Pages): " + entry.path);
    if (buf.length !== entry.bytes) fail("Размер файла data/world не совпадает: " + entry.path);
    if (sha256(buf) !== String(entry.sha256).toLowerCase()) fail("SHA-256 файла data/world не совпадает: " + entry.path);
    listed.add(entry.path);
    totalBytes += buf.length;
  }
  if (totalBytes > MAX_WORLD_TOTAL_BYTES)
    fail("Суммарный размер data/world превышает 32 MiB: " + totalBytes + " B");
  return [];
}

export function validateSource(root = DEFAULT_ROOT) {
  const files = collectSourceFiles(root);
  const manifest = assertAssetManifestMatchesTree(root, files);
  const build = assertVersionContract(root, manifest.build);
  const references = assertServiceWorkerReferences(root, files);
  assertHeaderPolicy(root);
  const warnings = [
    ...assertCartographiaPack(root, files),
    ...assertPathfinderPack(root, files),
    ...assertWorldPack(root, files, build),
    ...assertRegionCartridges(root, files, build),
  ];
  for (const excluded of EXCLUDED_PUBLIC_FILES) {
    if (files.includes(excluded)) fail("Исключённый файл попал в публичное дерево: " + excluded);
  }
  for (const required of REQUIRED_FILES) {
    if (!files.includes(required)) fail("Отсутствует обязательный публичный файл: " + required);
  }
  return { files, manifest, build, references, warnings };
}

function walkOutput(out) {
  const files = [];
  if (!fs.existsSync(out)) fail("Выходной каталог не существует: " + out);
  const stat = fs.lstatSync(out);
  if (stat.isSymbolicLink()) fail("Выходной каталог не может быть симлинком: " + out);
  if (!stat.isDirectory()) fail("Выходной путь не является каталогом: " + out);
  walk(out, "", files);
  return files.sort();
}

export function verifyPublicTree(root, out, expectedFiles) {
  const actual = walkOutput(out);
  const expected = [...expectedFiles].sort();
  const missing = expected.filter((relative) => !actual.includes(relative));
  const extra = actual.filter((relative) => !expected.includes(relative));
  if (missing.length) fail("В сборке отсутствуют файлы: " + missing.join(", "));
  if (extra.length) fail("В сборке есть лишние/устаревшие файлы: " + extra.join(", "));
  for (const relative of actual) {
    if (isForbidden(relative)) fail("Запрещённый файл в сборке: " + relative);
    const sourceBytes = readFile(root, relative);
    const outputBytes = readFile(out, relative);
    if (sourceBytes.length !== outputBytes.length)
      fail("Размер не совпадает после копирования: " + relative);
    if (sha256(sourceBytes) !== sha256(outputBytes))
      fail("Байты не совпадают после копирования: " + relative);
  }
  for (const required of REQUIRED_FILES) {
    if (!actual.includes(required)) fail("В сборке нет обязательного файла: " + required);
  }
  const build = assertVersionContract(out, parseManifest(out).build);
  assertAssetManifestMatchesTree(out, actual);
  assertServiceWorkerReferences(out, actual);
  return { files: actual, build };
}

// AEG-08: digest of the exact public byte set. Lines are "<sha256>  <path>\n" sorted by path;
// the ledger digest is the SHA-256 of that UTF-8 text (same method as the AEGIS audit).
export function computeLedger(root, files) {
  const lines = [...files].sort().map((relative) => sha256(readFile(root, relative)) + "  " + relative);
  return { lines, sha256: sha256(Buffer.from(lines.map((line) => line + "\n").join(""), "utf8")) };
}

// AEG-08: compare an existing output directory with the current source tree, reporting every difference.
export function verifyDist({ root = DEFAULT_ROOT, out = path.join(root, DEFAULT_OUT) } = {}) {
  const resolvedRoot = path.resolve(root);
  const resolvedOut = path.resolve(out);
  const source = validateSource(resolvedRoot);
  const problems = [];
  if (!fs.existsSync(resolvedOut)) return { fresh: false, problems: ["output directory does not exist: " + resolvedOut], sourceLedgerSha256: computeLedger(resolvedRoot, source.files).sha256 };
  const actual = walkOutput(resolvedOut);
  for (const relative of source.files) {
    if (!actual.includes(relative)) { problems.push("missing in dist: " + relative); continue; }
    const a = sha256(readFile(resolvedRoot, relative)), b = sha256(readFile(resolvedOut, relative));
    if (a !== b) problems.push("bytes differ: " + relative + " (source " + a.slice(0, 16) + ", dist " + b.slice(0, 16) + ")");
  }
  for (const relative of actual) if (!source.files.includes(relative)) problems.push("unexpected in dist: " + relative);
  const sourceLedger = computeLedger(resolvedRoot, source.files);
  const distLedger = computeLedger(resolvedOut, actual);
  const marker = readMarker(resolvedOut);
  if (!marker) problems.push("build marker missing or does not name this output (not produced by build-public)");
  else if (marker.ledgerSha256 && marker.ledgerSha256 !== distLedger.sha256) problems.push("dist changed after it was built (marker ledger mismatch)");
  else if (!marker.ledgerSha256) problems.push("build marker predates ledger support; rebuild with the current build-public");
  return { fresh: problems.length === 0, problems, sourceLedgerSha256: sourceLedger.sha256, distLedgerSha256: distLedger.sha256, build: source.build };
}

function ensureSafeOutput(out) {
  const resolved = path.resolve(out);
  if (resolved === path.parse(resolved).root) fail("Нельзя использовать корень файловой системы");
  if (resolved === path.resolve(DEFAULT_ROOT)) fail("Нельзя использовать корень репозитория как output");
  if (resolved.startsWith(path.resolve(DEFAULT_ROOT) + path.sep + ".git"))
    fail("Нельзя писать внутрь .git");
  if (fs.existsSync(resolved)) {
    const stat = fs.lstatSync(resolved);
    if (stat.isSymbolicLink()) fail("Output не может быть симлинком: " + resolved);
    if (!stat.isDirectory()) fail("Output существует и не является каталогом: " + resolved);
  }
  return resolved;
}

function markerFor(out) {
  return out + ".build-public.json";
}

function readMarker(out) {
  const marker = markerFor(out);
  if (!fs.existsSync(marker)) return null;
  try {
    const value = JSON.parse(fs.readFileSync(marker, "utf8"));
    return value && value.out === out ? value : null;
  } catch {
    return null;
  }
}

function replaceOutput(out, temp) {
  const previous = out + ".old-" + process.pid + "-" + Date.now();
  let moved = false;
  if (fs.existsSync(out)) {
    const stat = fs.lstatSync(out);
    if (stat.isSymbolicLink()) fail("Output не может быть симлинком: " + out);
    if (!stat.isDirectory()) fail("Output существует и не является каталогом: " + out);
    const entries = fs.readdirSync(out);
    if (entries.length > 0 && !readMarker(out)) {
      fail("Отказ заменять непустой каталог без маркера сборки: " + out +
        " (удалите его вручную или укажите другой --out)");
    }
    fs.renameSync(out, previous);
    moved = true;
  }
  try {
    fs.renameSync(temp, out);
  } catch (error) {
    if (moved) fs.renameSync(previous, out);
    throw error;
  }
  if (moved) fs.rmSync(previous, { recursive: true, force: true });
}

export function buildPublic({ root = DEFAULT_ROOT, out = path.join(root, DEFAULT_OUT), log = console.log } = {}) {
  const resolvedRoot = path.resolve(root);
  const resolvedOut = ensureSafeOutput(out);
  if (resolvedOut === resolvedRoot) fail("Нельзя использовать корень репозитория как output");
  const source = validateSource(resolvedRoot);
  const temp = resolvedOut + ".tmp-" + process.pid + "-" + crypto.randomBytes(4).toString("hex");
  if (fs.existsSync(temp)) fs.rmSync(temp, { recursive: true, force: true });
  fs.mkdirSync(temp, { recursive: true });
  try {
    for (const relative of source.files) {
      const destination = path.join(temp, relative);
      fs.mkdirSync(path.dirname(destination), { recursive: true });
      fs.copyFileSync(path.join(resolvedRoot, relative), destination);
    }
    const verified = verifyPublicTree(resolvedRoot, temp, source.files);
    replaceOutput(resolvedOut, temp);
    const summary = {
      out: resolvedOut,
      build: verified.build,
      files: verified.files.length,
      bytes: verified.files.reduce((total, relative) => total + fs.statSync(path.join(resolvedOut, relative)).size, 0),
      generatedAt: new Date().toISOString(),
      allowlistVersion: ALLOWLIST_VERSION,
      ledgerSha256: computeLedger(resolvedOut, verified.files).sha256,
      warnings: source.warnings,
      filesList: verified.files
    };
    fs.writeFileSync(markerFor(resolvedOut), JSON.stringify(summary, null, 2) + "\n");
    log("Built " + summary.files + " files (" + summary.bytes + " bytes) into " + resolvedOut + "; ledger " + summary.ledgerSha256);
    for (const warning of source.warnings) log("WARNING " + warning);
    return summary;
  } catch (error) {
    fs.rmSync(temp, { recursive: true, force: true });
    throw error;
  }
}

function writeFixture(root, relative, content) {
  const absolute = path.join(root, relative);
  fs.mkdirSync(path.dirname(absolute), { recursive: true });
  fs.writeFileSync(absolute, content);
}

function makeFixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "foundation-build-"));
  const assets = {
    "assets/data/summit-tracks.json": JSON.stringify([{ peak: "talgar", coords: [[1, 2], [3, 4]] }]),
    "assets/ui/brand.svg": "<svg xmlns=\"http://www.w3.org/2000/svg\"></svg>",
    "assets/peaks/credits.json": "{}",
    "assets/dem-source.json": "{}",
    "assets/satellite-source.json": "{}"
  };
  for (const [relative, content] of Object.entries(assets)) writeFixture(root, relative, content);
  const manifest = {
    build: "15",
    generated: "2026-12-03T00:00:00.000Z",
    files: Object.entries(assets).map(([relative, content]) => ({
      path: relative,
      bytes: Buffer.byteLength(content),
      sha256: sha256(Buffer.from(content)),
      mime: relative.endsWith(".json") ? "application/json" : "image/svg+xml"
    }))
  };
  writeFixture(root, "assets-manifest.json", JSON.stringify(manifest, null, 2));
  writeFixture(root, "index.html", "<!doctype html><meta name=\"atlas-build\" content=\"15\" /><link rel=stylesheet href=./css/main.css?v=15><script src=./js/app.js?v=15></script>");
  writeFixture(root, "sw.js", "const BUILD = \"15\";\nconst APP_SHELL = [\"./index.html\", \"./css/main.css?v=15\", \"./css/vendor/maplibre-gl.css?v=15\", \"./js/vendor/maplibre-gl-csp.js?v=15\", \"./js/vendor/maplibre-gl-csp-worker.js?v=15\", \"./js/vendor/pmtiles.js?v=15\", \"./js/world-2d.js?v=15\", \"./js/region-registry.js?v=15\", \"./js/app.js?v=15\", \"./js/cartographia.js?v=15\", \"./js/cartographia-worker.js?v=15\", \"./js/pathfinder.js?v=15\", \"./js/pathfinder-worker.js?v=15\", \"./assets/ui/brand.svg?v=15\"];\n");
  writeFixture(root, "manifest.json", "{}");
  writeFixture(root, "_headers", "/index.html\n  Cache-Control: public, max-age=0\n");
  writeFixture(root, "robots.txt", "User-agent: *\nAllow: /\n");
  writeFixture(root, "sitemap.xml", "<urlset></urlset>");
  writeFixture(root, "google70a669cc3868949c.html", "google-site-verification: test");
  writeFixture(root, "icon-192.png", "png192");
  writeFixture(root, "icon-512.png", "png512");
  writeFixture(root, "css/main.css", ":root { color-scheme: dark; }");
  writeFixture(root, "css/vendor/maplibre-gl.css", ".maplibregl-map{}");
  writeFixture(root, "js/vendor/maplibre-gl-csp.js", "// maplibre csp\n");
  writeFixture(root, "js/vendor/maplibre-gl-csp-worker.js", "// maplibre worker\n");
  writeFixture(root, "js/vendor/pmtiles.js", "// pmtiles\n");
  writeFixture(root, "js/world-2d.js", "// world 2d\n");
  writeFixture(root, "js/region-registry.js", "// region registry\n");
  writeFixture(root, "js/app.js", "const ASSET_BUILD = \"15\";\n");
  writeFixture(root, "js/cartographia.js", "const BUILD = \"15\";\n");
  writeFixture(root, "js/cartographia-worker.js", "// worker\n");
  writeFixture(root, "js/pathfinder.js", "const PF_BUILD = \"15\";\n");
  writeFixture(root, "js/pathfinder-worker.js", "// pathfinder worker\n");
  writeFixture(root, "js/support.js", "// support\n");
  writeFixture(root, "js/install.js", "// install\n");
  writeFixture(root, "js/i18n.js", "// i18n\n");
  writeFixture(root, "js/renderer/renderer-interface.js", "export const RENDERER_BUILD = \"15\";\n");
  for (const mod of [
    "gpu-resources.js", "elevation-service.js", "asset-loader.js", "terrain-core.js",
    "sky-atmosphere.js", "terrain-materials.js", "satellite-tiles.js", "camera-controller.js", "route-gpu.js",
    "carto-gpu.js", "quality-manager.js", "gl2-renderer.js"
  ]) {
    writeFixture(root, "js/renderer/" + mod, "// " + mod + "\n");
  }
  writeFixture(root, "data/avalanche-zones.geojson", JSON.stringify({ type: "FeatureCollection", features: [] }));
  const packPmtiles = Buffer.from("PMTiles\x03");
  const packManifest = JSON.stringify({
    packId: "test-pack",
    files: {
      "base.pmtiles": { bytes: packPmtiles.length, sha256: sha256(packPmtiles) }
    }
  });
  writeFixture(root, "data/cartographia/packs/test-pack/base.pmtiles", packPmtiles);
  writeFixture(root, "data/cartographia/packs/test-pack/manifest.json", packManifest);
  writeFixture(root, "data/cartographia/current.json", JSON.stringify({
    packId: "test-pack",
    manifestSha256: sha256(Buffer.from(packManifest))
  }));
  const pfIndex = Buffer.from(JSON.stringify({ schema: "alatau.pathfinder.routes-index/1", objects: {} }));
  const pfManifest = JSON.stringify({
    packId: "pf-test",
    files: {
      "routes-index.json": { bytes: pfIndex.length, sha256: sha256(pfIndex) }
    }
  });
  writeFixture(root, "data/pathfinder/packs/pf-test/routes-index.json", pfIndex);
  writeFixture(root, "data/pathfinder/packs/pf-test/manifest.json", pfManifest);
  writeFixture(root, "data/pathfinder/current.json", JSON.stringify({
    packId: "pf-test",
    manifestSha256: sha256(Buffer.from(pfManifest))
  }));
  writeFixture(root, "data/reconciliation/atlas-reconciliation.json", JSON.stringify({
    schema: "alatau-reconciliation/2", packId: "test-pack",
    generatedFrom: { packManifestSha256: sha256(Buffer.from(packManifest)) },
    links: [], uncertain: [], atlasOnly: []
  }));
  const worldPmtiles = Buffer.from("PMTiles\x03");
  writeFixture(root, "data/world/world-base.pmtiles", worldPmtiles);
  writeFixture(root, "data/world/manifest.json", JSON.stringify({
    schema: "alatau-world-pack/1",
    build: "15",
    files: [{
      path: "data/world/world-base.pmtiles",
      bytes: worldPmtiles.length,
      sha256: sha256(worldPmtiles),
      mime: "application/vnd.pmtiles"
    }]
  }));
  return root;
}

export function runSelfTest(log = console.log) {
  const results = [];
  const check = (name, fn) => {
    try {
      fn();
      results.push({ name, pass: true });
      log("PASS " + name);
    } catch (error) {
      results.push({ name, pass: false, error: String(error && error.message ? error.message : error) });
      log("FAIL " + name + " — " + (error && error.message ? error.message : error));
    }
  };
  const root = makeFixture();
  const out = path.join(root, "dist");
  try {
    check("positive build copies allowlist and preserves bytes", () => {
      const summary = buildPublic({ root, out, log: () => {} });
      if (summary.files !== 52) throw new Error("unexpected file count " + summary.files);
      if (fs.existsSync(path.join(out, "data/avalanche-zones.geojson"))) {
        throw new Error("excluded avalanche file leaked into dist");
      }
      const expected = validateSource(root).files;
      verifyPublicTree(root, out, expected);
    });

    check("rebuild removes stale files", () => {
      writeFixture(out, "assets/stale.webp", "stale");
      const summary = buildPublic({ root, out, log: () => {} });
      if (fs.existsSync(path.join(out, "assets/stale.webp"))) throw new Error("stale file survived");
      if (summary.files !== 52) throw new Error("unexpected file count " + summary.files);
    });

    check("symlink in source is rejected", () => {
      const link = path.join(root, "assets/link.webp");
      fs.symlinkSync(path.join(root, "assets/ui/brand.svg"), link);
      let failed = false;
      try { buildPublic({ root, out, log: () => {} }); } catch (error) { failed = /Символические ссылки/.test(error.message); }
      fs.unlinkSync(link);
      if (!failed) throw new Error("symlink was not rejected");
    });

    check("markdown/log files in public tree are rejected", () => {
      writeFixture(root, "assets/notes.md", "# internal");
      let failed = false;
      try { buildPublic({ root, out, log: () => {} }); } catch (error) { failed = /Запрещённый файл/.test(error.message); }
      fs.rmSync(path.join(root, "assets/notes.md"));
      if (!failed) throw new Error("markdown file was not rejected");
    });

    check("asset not listed in manifest is rejected", () => {
      writeFixture(root, "assets/extra.webp", "extra");
      let failed = false;
      try { buildPublic({ root, out, log: () => {} }); } catch (error) { failed = /manifest/.test(error.message); }
      fs.rmSync(path.join(root, "assets/extra.webp"));
      if (!failed) throw new Error("unlisted asset was not rejected");
    });

    check("docs are not copied", () => {
      writeFixture(root, "docs/STATUS.md", "# internal");
      const summary = buildPublic({ root, out, log: () => {} });
      if (summary.filesList.some((relative) => relative.startsWith("docs/")))
        throw new Error("docs leaked into output");
      fs.rmSync(path.join(root, "docs"), { recursive: true, force: true });
    });

    check("unknown non-empty output without marker is refused", () => {
      const unknown = path.join(root, "unknown");
      writeFixture(unknown, "keep.txt", "user data");
      let failed = false;
      try { buildPublic({ root, out: unknown, log: () => {} }); } catch (error) { failed = /без маркера/.test(error.message); }
      if (!failed) throw new Error("unknown output was replaced");
    });

    check("repository root cannot be used as output", () => {
      let failed = false;
      try { buildPublic({ root, out: root, log: () => {} }); } catch (error) { failed = /корень репозитория/.test(error.message); }
      if (!failed) throw new Error("root output was accepted");
    });

    check("verification catches a forbidden file in output", () => {
      writeFixture(out, "docs/STATUS.md", "# internal");
      let failed = false;
      try { verifyPublicTree(root, out, validateSource(root).files); } catch (error) { failed = /лишние|Запрещённый/.test(error.message); }
      fs.rmSync(path.join(out, "docs"), { recursive: true, force: true });
      if (!failed) throw new Error("forbidden output file was accepted");
    });
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
  const passed = results.filter((result) => result.pass).length;
  const summary = { total: results.length, passed, allPassed: passed === results.length, results };
  log(JSON.stringify({ total: summary.total, passed: summary.passed, allPassed: summary.allPassed }));
  return summary;
}

function parseArgs(argv) {
  const args = { out: null, selfTest: false, check: false, verifyDist: false, ledger: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--out") {
      args.out = argv[++index];
      if (!args.out) fail("--out требует значение");
    } else if (arg === "--self-test") {
      args.selfTest = true;
    } else if (arg === "--check") {
      args.check = true;
    } else if (arg === "--verify-dist") {
      args.verifyDist = true;
    } else if (arg === "--ledger") {
      args.ledger = true;
    } else if (arg === "--help" || arg === "-h") {
      console.log("Usage: node scripts/build-public.mjs [--out DIR] [--check] [--verify-dist [--out DIR]] [--ledger] [--self-test]");
      process.exit(0);
    } else {
      fail("Неизвестный аргумент: " + arg);
    }
  }
  return args;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  try {
    const args = parseArgs(process.argv.slice(2));
    if (args.selfTest) {
      const summary = runSelfTest();
      if (!summary.allPassed) process.exitCode = 1;
    } else if (args.check) {
      const temp = fs.mkdtempSync(path.join(os.tmpdir(), "foundation-check-"));
      const out = path.join(temp, "dist");
      const summary = buildPublic({ out, log: (line) => console.log(line) });
      fs.rmSync(temp, { recursive: true, force: true });
      // AEG-08: also report on the dist directory that could actually be uploaded (informational here;
      // `--verify-dist` is the strict, exit-code gate to run before any hand-off).
      const existing = path.join(DEFAULT_ROOT, DEFAULT_OUT);
      let existingDist = "absent";
      if (fs.existsSync(existing)) {
        const verdict = verifyDist({ root: DEFAULT_ROOT, out: existing });
        existingDist = verdict.fresh ? "fresh" : "STALE: " + verdict.problems.length + " problem(s); run --verify-dist";
      }
      console.log(JSON.stringify({ check: "ok", files: summary.files, bytes: summary.bytes, build: summary.build, ledgerSha256: summary.ledgerSha256, existingDist }));
    } else if (args.verifyDist) {
      const verdict = verifyDist({ root: DEFAULT_ROOT, out: args.out || path.join(DEFAULT_ROOT, DEFAULT_OUT) });
      console.log(JSON.stringify(verdict, null, 2));
      if (!verdict.fresh) process.exitCode = 1;
    } else if (args.ledger) {
      const source = validateSource(DEFAULT_ROOT);
      const ledger = computeLedger(DEFAULT_ROOT, source.files);
      console.log(JSON.stringify({ files: source.files.length, build: source.build, ledgerSha256: ledger.sha256 }));
    } else {
      buildPublic({ out: args.out || path.join(DEFAULT_ROOT, DEFAULT_OUT) });
    }
  } catch (error) {
    console.error("BUILD FAILED: " + (error && error.message ? error.message : error));
    process.exitCode = 1;
  }
}
