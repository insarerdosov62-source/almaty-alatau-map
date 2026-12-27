#!/usr/bin/env node
/**
 * Automated multi-region cartridge integrity & readiness audit for Alatau Atlas.
 * Zero mutations — validates registry, manifests, SHA-256, Cloudflare Pages limits,
 * DEM decoding/encoding bounds, featured IDs, SEO/sitemap parity, and diagnostics.
 *
 * Usage:
 *   node tests/regions-audit.mjs [--strict]
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const STRICT = process.argv.includes("--strict");
const require = createRequire(import.meta.url);
const registry = require(path.join(ROOT, "js/region-registry.js"));

const MAX_REGION_FILES = 500;
const MAX_REGION_FILE_BYTES = 25 * 1024 * 1024; // Cloudflare Pages limit
const MAX_REGION_TOTAL_BYTES = 96 * 1024 * 1024;

const failures = [];
const warnings = [];
let checks = 0;

function check(ok, label, detail = "") {
  checks += 1;
  if (!ok) {
    failures.push(detail ? `${label}: ${detail}` : label);
  }
}

function warn(label, detail = "") {
  warnings.push(detail ? `${label}: ${detail}` : label);
}

function sha256File(filePath) {
  return crypto.createHash("sha256").update(fs.readFileSync(filePath)).digest("hex");
}

function decodeDeltaByteplane(rawBuf, nx, ny, offsetM, scaleM) {
  const n = nx * ny;
  if (rawBuf.length !== n * 2) return null;
  let minM = Infinity;
  let maxM = -Infinity;
  let satLow = 0;
  let satHigh = 0;
  for (let y = 0; y < ny; y += 1) {
    const row = y * nx;
    let acc = 0;
    for (let x = 0; x < nx; x += 1) {
      const i = row + x;
      const d = (rawBuf[i] << 8) | rawBuf[n + i];
      acc = (acc + d) & 0xffff;
      if (acc === 0) satLow += 1;
      else if (acc === 65535) satHigh += 1;
      const m = offsetM + acc * scaleM;
      if (m < minM) minM = m;
      if (m > maxM) maxM = m;
    }
  }
  return { minM, maxM, satLow, satHigh };
}

function main() {
  const assetsManifestPath = path.join(ROOT, "assets-manifest.json");
  const assetsManifest = JSON.parse(fs.readFileSync(assetsManifestPath, "utf8"));
  const build = String(assetsManifest.build || "");
  check(Boolean(build), "assets-manifest.json has build", `got ${build}`);

  const regIds = registry.listRegions();
  const defId = registry.DEFAULT_REGION_ID;
  check(regIds.includes(defId), "DEFAULT_REGION_ID exists in REGIONS", defId);

  // 1. Parity: registry <-> regions/ <-> places/region/ <-> sitemap.xml
  const diskNonDefault = fs
    .readdirSync(path.join(ROOT, "regions"), { withFileTypes: true })
    .filter((d) => d.isDirectory() && !d.name.startsWith("."))
    .map((d) => d.name)
    .sort();
  const regNonDefault = regIds.filter((id) => id !== defId).sort();
  check(
    JSON.stringify(diskNonDefault) === JSON.stringify(regNonDefault),
    "regions/ matches non-default REGIONS",
    `disk=[${diskNonDefault}] reg=[${regNonDefault}]`
  );

  const placesRegionDir = path.join(ROOT, "places/region");
  if (fs.existsSync(placesRegionDir)) {
    const seoRegions = fs
      .readdirSync(placesRegionDir, { withFileTypes: true })
      .filter((d) => d.isDirectory() && !d.name.startsWith("."))
      .map((d) => d.name)
      .sort();
    check(
      JSON.stringify(seoRegions) === JSON.stringify([...regIds].sort()),
      "places/region/ matches REGIONS",
      `seo=[${seoRegions}] reg=[${[...regIds].sort()}]`
    );
  }

  const sitemapPath = path.join(ROOT, "sitemap.xml");
  if (fs.existsSync(sitemapPath)) {
    const sitemap = fs.readFileSync(sitemapPath, "utf8");
    for (const rid of regIds) {
      check(
        sitemap.includes(`/places/region/${rid}/`),
        `sitemap.xml includes region ${rid}`
      );
    }
  }

  // 2. Per-region validation
  const headersText = fs.readFileSync(path.join(ROOT, "_headers"), "utf8");
  for (const hRule of [
    "/regions/:region/manifest.json",
    "/regions/:region/heights.bin",
    "/regions/:region/terraform/*",
    "/regions/:region/data/cartographia/current.json",
    "/regions/:region/data/pathfinder/current.json",
  ]) {
    check(headersText.includes(hRule), `_headers includes ${hRule}`);
  }

  for (const rid of regIds) {
    const r = registry.REGIONS[rid];
    const isDef = rid === defId;
    const b = r.bounds;
    const he = r.horizonEast;
    const d = r.dem;
    const offsetM = Number.isFinite(d.offsetM) ? d.offsetM : 600;
    const scaleM = Number.isFinite(d.scaleM) ? d.scaleM : 0.1;

    // Registry paths exist
    for (const [k, rel] of Object.entries(r.paths)) {
      const abs = path.join(ROOT, rel.replace(/^\.\//, ""));
      check(fs.existsSync(abs), `[${rid}] path.${k} exists`, rel);
    }

    // coordTicks inside bounds
    if (r.coordTicks) {
      for (const lon of r.coordTicks.lon || []) {
        check(lon >= b.west && lon <= b.east, `[${rid}] coordTick lon in bounds`, `${lon}`);
      }
      for (const lat of r.coordTicks.lat || []) {
        check(lat >= b.south && lat <= b.north, `[${rid}] coordTick lat in bounds`, `${lat}`);
      }
    }

    // horizonEast alignment
    if (he) {
      check(
        Math.abs(he.west - b.east) < 1e-9 &&
          Math.abs(he.south - b.south) < 1e-9 &&
          Math.abs(he.north - b.north) < 1e-9,
        `[${rid}] horizonEast aligns seamlessly with bounds`
      );
    }

    // heights.bin exact size + sanity
    const heightsPath = path.join(ROOT, r.paths.heights.replace(/^\.\//, ""));
    const heightsBuf = fs.readFileSync(heightsPath);
    const expHBytes = d.nx21 * d.ny21 * 2;
    check(
      heightsBuf.length === expHBytes,
      `[${rid}] heights.bin exact size`,
      `${heightsBuf.length} != ${expHBytes}`
    );

    // heights-1arcsec.bin.gz decode + saturation check
    const h1sPath = path.join(ROOT, r.paths.heights1s.replace(/^\.\//, ""));
    const h1sRaw = zlib.gunzipSync(fs.readFileSync(h1sPath));
    const h1sStats = decodeDeltaByteplane(h1sRaw, d.nx1s, d.ny1s, offsetM, scaleM);
    check(Boolean(h1sStats), `[${rid}] heights-1arcsec.bin.gz exact size`);
    if (h1sStats) {
      check(
        h1sStats.satLow === 0 && h1sStats.satHigh === 0,
        `[${rid}] heights-1arcsec.bin.gz has zero uint16 saturation`,
        `satLow=${h1sStats.satLow} satHigh=${h1sStats.satHigh}`
      );
      if (r.maxElevation - h1sStats.maxM > 100) {
        warn(
          `[${rid}] maxElevation exceeds decoded h1s max by ${(r.maxElevation - h1sStats.maxM).toFixed(1)} m`,
          `registry=${r.maxElevation} h1sMax=${h1sStats.maxM.toFixed(1)}`
        );
      }
      if (h1sStats.minM < r.base - 150) {
        warn(
          `[${rid}] decoded h1s min is well below base`,
          `base=${r.base} h1sMin=${h1sStats.minM.toFixed(1)}`
        );
      }
    }

    // horizon-east-15km.bin.gz decode
    if (he) {
      const hePath = path.join(ROOT, r.paths.horizonEast.replace(/^\.\//, ""));
      const heRaw = zlib.gunzipSync(fs.readFileSync(hePath));
      check(
        heRaw.length === he.nx * he.ny * 2,
        `[${rid}] horizon-east-15km.bin.gz exact size`,
        `${heRaw.length} != ${he.nx * he.ny * 2}`
      );
    }

    // provenance.json <-> satellite-source.json alignment
    const provPath = path.join(path.dirname(h1sPath), "provenance.json");
    const satSrcPath = path.join(ROOT, r.paths.satelliteSource.replace(/^\.\//, ""));
    const prov = JSON.parse(fs.readFileSync(provPath, "utf8"));
    const satSrc = JSON.parse(fs.readFileSync(satSrcPath, "utf8"));
    check(prov.regionId === rid, `[${rid}] provenance.json regionId matches`);
    check(Boolean(prov.bounds), `[${rid}] provenance.json has bounds`);
    check(
      Boolean(prov.satelliteBase && prov.satelliteBase.sha256 === satSrc.sha256),
      `[${rid}] provenance.json satelliteBase matches satellite-source.json`
    );

    // Cartographia full hash chain + featured IDs exist
    const cartoCurPath = path.join(ROOT, r.paths.cartographiaCurrent.replace(/^\.\//, ""));
    const cartoCur = JSON.parse(fs.readFileSync(cartoCurPath, "utf8"));
    const cartoPackDir = path.join(path.dirname(cartoCurPath), "packs", cartoCur.packId);
    const cartoManPath = path.join(cartoPackDir, "manifest.json");
    const cartoManBuf = fs.readFileSync(cartoManPath);
    const cartoManSha = crypto.createHash("sha256").update(cartoManBuf).digest("hex");
    check(
      cartoCur.manifestBytes === cartoManBuf.length &&
        String(cartoCur.manifestSha256).toLowerCase() === cartoManSha,
      `[${rid}] cartographia current.json -> manifest.json hash chain`
    );
    const cartoPackCurPath = path.join(cartoPackDir, "current.json");
    if (fs.existsSync(cartoPackCurPath)) {
      check(
        fs.readFileSync(cartoPackCurPath, "utf8") === fs.readFileSync(cartoCurPath, "utf8"),
        `[${rid}] cartographia pack current.json matches root current.json`
      );
    }
    const cartoMan = JSON.parse(cartoManBuf.toString("utf8"));
    for (const [fname, meta] of Object.entries(cartoMan.files || {})) {
      const fp = path.join(cartoPackDir, fname);
      check(fs.existsSync(fp), `[${rid}] carto pack file exists`, fname);
      if (!fs.existsSync(fp)) continue;
      check(fs.statSync(fp).size === meta.bytes, `[${rid}] carto pack file bytes`, fname);
      check(
        sha256File(fp) === String(meta.sha256).toLowerCase(),
        `[${rid}] carto pack file sha256`,
        fname
      );
    }
    const catalogPath = path.join(cartoPackDir, "catalog.json");
    const catalog = JSON.parse(fs.readFileSync(catalogPath, "utf8"));
    const featureIds = new Set((catalog.items || []).map((it) => it.feature_id));
    for (const feat of r.featured || []) {
      check(featureIds.has(feat.id), `[${rid}] featured ID in catalog.json`, feat.id);
    }

    // Reconciliation hash chain (required by js/cartographia.js isValidReconciliation)
    const recPath = path.join(ROOT, r.paths.reconciliation.replace(/^\.\//, ""));
    const rec = JSON.parse(fs.readFileSync(recPath, "utf8"));
    check(rec.schema === "alatau-reconciliation/2", `[${rid}] reconciliation schema matches`);
    check(rec.packId === cartoCur.packId, `[${rid}] reconciliation packId matches cartographia`);
    check(
      rec.generatedFrom?.packManifestSha256 === cartoManSha,
      `[${rid}] reconciliation generatedFrom.packManifestSha256 matches pack manifest`
    );

    // Pathfinder full hash chain + routing stats diagnostic
    const pfCurPath = path.join(ROOT, r.paths.pathfinderCurrent.replace(/^\.\//, ""));
    const pfCur = JSON.parse(fs.readFileSync(pfCurPath, "utf8"));
    const pfPackDir = path.join(path.dirname(pfCurPath), "packs", pfCur.packId);
    const pfManPath = path.join(pfPackDir, "manifest.json");
    const pfManBuf = fs.readFileSync(pfManPath);
    const pfManSha = crypto.createHash("sha256").update(pfManBuf).digest("hex");
    check(
      pfCur.manifestBytes === pfManBuf.length &&
        String(pfCur.manifestSha256).toLowerCase() === pfManSha,
      `[${rid}] pathfinder current.json -> manifest.json hash chain`
    );
    const pfProvPath = path.join(pfPackDir, "provenance.json");
    const pfProv = JSON.parse(fs.readFileSync(pfProvPath, "utf8"));
    const routed = pfProv?.stats?.routedObjects ?? 0;
    const totalObj = pfProv?.stats?.totalObjects ?? 0;
    if (routed === 0) {
      warn(`[${rid}] Pathfinder has 0 routed objects`, `0/${totalObj}`);
    } else if (totalObj >= 100 && routed / totalObj < 0.05) {
      warn(`[${rid}] Pathfinder routing coverage < 5%`, `${routed}/${totalObj}`);
    }

    // Offline manifest checks
    const manPath = path.join(ROOT, r.paths.offlineManifest.replace(/^\.\//, ""));
    const man = JSON.parse(fs.readFileSync(manPath, "utf8"));
    check(String(man.build) === build, `[${rid}] manifest.build matches BUILD`, `${man.build} != ${build}`);
    if (!isDef) {
      check(man.regionId === rid, `[${rid}] manifest.regionId matches`, String(man.regionId));
      check(man.files.length <= MAX_REGION_FILES, `[${rid}] manifest file count <= ${MAX_REGION_FILES}`);
      let totalBytes = 0;
      const listed = new Set();
      for (const f of man.files) {
        const fp = path.join(ROOT, f.path);
        check(fs.existsSync(fp), `[${rid}] manifest file exists`, f.path);
        if (!fs.existsSync(fp)) continue;
        const sz = fs.statSync(fp).size;
        check(sz <= MAX_REGION_FILE_BYTES, `[${rid}] file <= 25 MiB (CF Pages)`, `${f.path} (${sz} B)`);
        check(sz === f.bytes, `[${rid}] file byte size matches`, `${f.path}: ${sz} != ${f.bytes}`);
        check(sha256File(fp) === String(f.sha256).toLowerCase(), `[${rid}] file SHA-256 matches`, f.path);
        listed.add(f.path);
        totalBytes += sz;
      }
      check(totalBytes <= MAX_REGION_TOTAL_BYTES, `[${rid}] total bytes <= 96 MiB`, `${totalBytes} B`);
      const actualMiB = totalBytes / 1048576;
      check(
        Math.abs(actualMiB - r.estimatedOfflineMb) <= 1.0,
        `[${rid}] estimatedOfflineMb accurate within 1 MiB`,
        `actual=${actualMiB.toFixed(2)} MiB est=${r.estimatedOfflineMb} MB`
      );

      // No extra files on disk outside manifest
      const regDir = path.join(ROOT, "regions", rid);
      const walk = (dir) => {
        for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
          if (ent.name.startsWith(".")) continue;
          const abs = path.join(dir, ent.name);
          if (ent.isDirectory()) walk(abs);
          else {
            const rel = path.relative(ROOT, abs).split(path.sep).join("/");
            if (rel !== `regions/${rid}/manifest.json`) {
              check(listed.has(rel), `[${rid}] no unlisted file in regions/${rid}`, rel);
            }
          }
        }
      };
      walk(regDir);
    } else {
      let coreBytes = 0;
      for (const f of man.files) {
        const fp = path.join(ROOT, f.path);
        check(fs.existsSync(fp), `[${rid}] core manifest file exists`, f.path);
        if (!fs.existsSync(fp)) continue;
        const sz = fs.statSync(fp).size;
        check(sz === f.bytes, `[${rid}] core file byte size matches`, f.path);
        check(sha256File(fp) === String(f.sha256).toLowerCase(), `[${rid}] core file SHA-256 matches`, f.path);
        coreBytes += sz;
      }
      const cartoPackDir = path.join(path.dirname(cartoCurPath), "packs", cartoCur.packId);
      const pfPackDir = path.join(path.dirname(pfCurPath), "packs", pfCur.packId);
      const sumDir = (dir) =>
        fs.readdirSync(dir).reduce((acc, n) => {
          const p = path.join(dir, n);
          return acc + (fs.statSync(p).isFile() ? fs.statSync(p).size : 0);
        }, 0);
      const totalMiB = (coreBytes + sumDir(cartoPackDir) + sumDir(pfPackDir)) / 1048576;
      check(
        Math.abs(totalMiB - r.estimatedOfflineMb) <= 1.0,
        `[${rid}] estimatedOfflineMb accurate within 1 MiB`,
        `actual=${totalMiB.toFixed(2)} MiB est=${r.estimatedOfflineMb} MB`
      );
    }
  }

  // 3. Diagnostic: bounds overlap check
  const all = registry.listRegionObjects();
  for (let i = 0; i < all.length; i += 1) {
    for (let j = i + 1; j < all.length; j += 1) {
      const a = all[i];
      const b = all[j];
      const ix = Math.min(a.bounds.east, b.bounds.east) - Math.max(a.bounds.west, b.bounds.west);
      const iy = Math.min(a.bounds.north, b.bounds.north) - Math.max(a.bounds.south, b.bounds.south);
      if (ix > 0 && iy > 0) {
        warn(
          `Bounds overlap: ${a.id} <-> ${b.id}`,
          `dLon=${ix.toFixed(4)} deg dLat=${iy.toFixed(4)} deg`
        );
      }
    }
  }

  console.log(`regions-audit: ${checks} checks, ${failures.length} failures, ${warnings.length} warnings`);
  for (const w of warnings) console.log(`  [WARN] ${w}`);
  for (const f of failures) console.error(`  [FAIL] ${f}`);

  if (failures.length || (STRICT && warnings.length)) {
    process.exitCode = 1;
  }
}

main();
