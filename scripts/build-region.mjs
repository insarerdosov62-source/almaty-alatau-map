#!/usr/bin/env node
/**
 * Multi-region cartridge build orchestrator for Alatau Atlas.
 *
 * Usage:
 *   node scripts/build-region.mjs --region <id> [--skip-fetch] [--dry-run] [--scene-url <url>]
 *
 * Pipeline stages:
 *   1. Sentinel-2 L2A COG fetch (skipped when --skip-fetch)
 *   2. RGI 7.0 glacier mask extraction
 *   3. Copernicus DEM + WorldCover + Terrain/Texture build (auto-downloads missing raw tiles unless --skip-fetch)
 *   4. Cartographia G2-B OSM extraction from shared kz-kg-merged.osm.pbf
 *   5. Cartographia G3 canonicalization & determinism verification
 *   6. Cartographia pack build (PMTiles + catalog + empty reconciliation for non-default regions)
 *   7. Pathfinder routing pack build
 *   8. Generate regions/<id>/manifest.json with SHA-256 and sizes for Service Worker offline caching
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { parseRegionIdFromArgs, resolveRegionConfig } from "./lib/region-config.mjs";

const MAX_REGION_FILES = 500;
// Match Cloudflare Pages single-file limit (25 MiB).
const MAX_REGION_FILE_BYTES = 25 * 1024 * 1024;
const MAX_REGION_TOTAL_BYTES = 96 * 1024 * 1024;
const FORBIDDEN_EXTS = new Set([".md", ".log", ".tmp", ".bak", ".orig", ".rej", ".map", ".part"]);

function sha256File(filePath) {
  return crypto.createHash("sha256").update(fs.readFileSync(filePath)).digest("hex");
}

function guessMime(relPath) {
  const lower = relPath.toLowerCase();
  if (lower.endsWith(".json")) return "application/json";
  if (lower.endsWith(".webp")) return "image/webp";
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
  if (lower.endsWith(".svg")) return "image/svg+xml";
  if (lower.endsWith(".txt")) return "text/plain";
  if (lower.endsWith(".gz")) return "application/gzip";
  if (lower.endsWith(".pmtiles")) return "application/vnd.pmtiles";
  if (lower.endsWith(".bin") || lower.endsWith(".pf1")) return "application/octet-stream";
  return "application/octet-stream";
}

function readBuildNumber(root) {
  const manifest = JSON.parse(fs.readFileSync(path.join(root, "assets-manifest.json"), "utf8"));
  return manifest.build || "37";
}

function ensureRegionStubFiles(cfg) {
  if (cfg.isDefault) return;
  fs.mkdirSync(path.dirname(cfg.outputs.summitTracksJson), { recursive: true });
  if (!fs.existsSync(cfg.outputs.summitTracksJson)) {
    fs.writeFileSync(cfg.outputs.summitTracksJson, "[]\n");
  }
  fs.mkdirSync(path.dirname(cfg.outputs.peakCreditsJson), { recursive: true });
  if (!fs.existsSync(cfg.outputs.peakCreditsJson)) {
    fs.writeFileSync(cfg.outputs.peakCreditsJson, "{}\n");
  }
}

function activePackIdOf(currentJsonPath) {
  if (!fs.existsSync(currentJsonPath)) return null;
  try {
    const parsed = JSON.parse(fs.readFileSync(currentJsonPath, "utf8"));
    return parsed && typeof parsed.packId === "string" ? parsed.packId : null;
  } catch {
    return null;
  }
}

function walkFiles(baseDir, relPrefix, out) {
  for (const entry of fs.readdirSync(baseDir, { withFileTypes: true })) {
    if (entry.name.startsWith(".")) continue;
    const abs = path.join(baseDir, entry.name);
    const rel = `${relPrefix}/${entry.name}`;
    const stat = fs.lstatSync(abs);
    if (stat.isSymbolicLink()) {
      throw new Error(`Refusing symlink in region output: ${rel}`);
    }
    if (stat.isDirectory()) {
      walkFiles(abs, rel, out);
    } else if (stat.isFile()) {
      const ext = path.extname(entry.name).toLowerCase();
      if (FORBIDDEN_EXTS.has(ext)) continue;
      out.push({ abs, rel });
    }
  }
}

function generateRegionManifest(cfg) {
  const regionDir = cfg.outputs.regionDir;
  if (!regionDir || !fs.existsSync(regionDir)) {
    throw new Error(`Region directory missing: ${regionDir}`);
  }
  const activeCartoPack = activePackIdOf(cfg.outputs.cartoCurrentJson);
  const activePfPack = activePackIdOf(cfg.outputs.pfCurrentJson);

  const collected = [];
  walkFiles(regionDir, `regions/${cfg.id}`, collected);
  const files = [];
  let totalBytes = 0;

  for (const item of collected.sort((a, b) => a.rel.localeCompare(b.rel))) {
    if (item.rel === `regions/${cfg.id}/manifest.json`) continue;
    const cartoMatch = new RegExp(`^regions/${cfg.id}/data/cartographia/packs/([^/]+)/`).exec(item.rel);
    if (cartoMatch && activeCartoPack && cartoMatch[1] !== activeCartoPack) continue;
    const pfMatch = new RegExp(`^regions/${cfg.id}/data/pathfinder/packs/([^/]+)/`).exec(item.rel);
    if (pfMatch && activePfPack && pfMatch[1] !== activePfPack) continue;

    const bytes = fs.statSync(item.abs).size;
    if (bytes > MAX_REGION_FILE_BYTES) {
      throw new Error(`Region file exceeds Cloudflare Pages / SW single-file limit (25 MiB): ${item.rel} (${bytes} B)`);
    }
    totalBytes += bytes;
    files.push({
      path: item.rel,
      bytes,
      sha256: sha256File(item.abs),
      mime: guessMime(item.rel),
    });
  }

  if (!files.length) throw new Error(`No files found for region manifest in ${regionDir}`);
  if (files.length > MAX_REGION_FILES) {
    throw new Error(`Region manifest has ${files.length} files (limit ${MAX_REGION_FILES})`);
  }
  if (totalBytes > MAX_REGION_TOTAL_BYTES) {
    throw new Error(`Region total size ${totalBytes} exceeds SW budget ${MAX_REGION_TOTAL_BYTES}`);
  }

  const manifest = {
    schema: "alatau.region.manifest/1",
    regionId: cfg.id,
    build: readBuildNumber(cfg.root),
    generated: new Date().toISOString(),
    bounds: cfg.bounds,
    base: cfg.base,
    dem: cfg.dem,
    totalBytes,
    files,
  };
  const outPath = cfg.outputs.offlineManifestJson;
  fs.writeFileSync(outPath, JSON.stringify(manifest, null, 2) + "\n");
  console.log(
    `[${cfg.id}] Wrote ${path.relative(cfg.root, outPath)}: ${files.length} files, ${(totalBytes / 1048576).toFixed(2)} MiB`
  );
  return manifest;
}

function parseCli(argv) {
  const opts = {
    regionId: parseRegionIdFromArgs(argv),
    skipFetch: argv.includes("--skip-fetch"),
    dryRun: argv.includes("--dry-run"),
    sceneUrl: null,
    utmZone: null,
    osmPbf: null,
    rgiRegion: null,
  };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--scene-url" && argv[i + 1]) opts.sceneUrl = argv[++i];
    else if (argv[i].startsWith("--scene-url=")) opts.sceneUrl = argv[i].slice("--scene-url=".length);
    else if (argv[i] === "--utm-zone" && argv[i + 1]) opts.utmZone = argv[++i];
    else if (argv[i].startsWith("--utm-zone=")) opts.utmZone = argv[i].slice("--utm-zone=".length);
    else if (argv[i] === "--osm-pbf" && argv[i + 1]) opts.osmPbf = argv[++i];
    else if (argv[i].startsWith("--osm-pbf=")) opts.osmPbf = argv[i].slice("--osm-pbf=".length);
    else if (argv[i] === "--rgi-region" && argv[i + 1]) opts.rgiRegion = argv[++i];
    else if (argv[i].startsWith("--rgi-region=")) opts.rgiRegion = argv[i].slice("--rgi-region=".length);
    else if (argv[i] === "--help" || argv[i] === "-h") {
      console.log("Usage: node scripts/build-region.mjs --region <id> [--skip-fetch] [--dry-run] [--scene-url URL] [--utm-zone N] [--osm-pbf PATH] [--rgi-region ID|none]");
      process.exit(0);
    }
  }
  return opts;
}

function main() {
  const opts = parseCli(process.argv.slice(2));
  const envOverrides = { ...process.env };
  if (opts.osmPbf) envOverrides.SOURCE_PBF = path.resolve(opts.osmPbf);
  if (opts.rgiRegion) envOverrides.RGI_REGION = opts.rgiRegion;
  const cfg = resolveRegionConfig(opts.regionId, { env: envOverrides });

  const steps = [];
  if (!opts.skipFetch) {
    const s2Args = ["experiments/terraform/lab/tools/fetch_s2_cog.mjs", "--region", cfg.id, "--skip-existing"];
    if (opts.sceneUrl) s2Args.push("--scene-url", opts.sceneUrl);
    if (opts.utmZone) s2Args.push("--utm-zone", opts.utmZone);
    steps.push({ name: "fetch-sentinel2", cmd: "node", args: s2Args });
  }
  const rgiArgs = ["experiments/terraform/lab/tools/extract_rgi7.mjs", "--region", cfg.id];
  if (cfg.rgiRegion) rgiArgs.push("--rgi-region", cfg.rgiRegion);
  steps.push({
    name: "extract-rgi7",
    cmd: "node",
    args: rgiArgs,
  });
  const assetArgs = ["scripts/terraform/build-assets.mjs", "--region", cfg.id];
  if (opts.skipFetch) assetArgs.push("--skip-fetch");
  steps.push({ name: "build-terraform-assets", cmd: "node", args: assetArgs });
  steps.push({
    name: "cartographia-g2b",
    cmd: "bash",
    args: ["experiments/cartographia/g2-b/tools/run-g2b.sh", "--region", cfg.id],
  });
  steps.push({
    name: "cartographia-g3",
    cmd: "bash",
    args: ["experiments/cartographia/g3/tools/run-g3.sh", "--region", cfg.id],
  });
  steps.push({
    name: "build-cartographia",
    cmd: "python3",
    args: ["scripts/build-cartographia.py", "--region", cfg.id, "--prune-old-packs"],
  });
  steps.push({
    name: "build-pathfinder",
    cmd: "python3",
    args: ["scripts/build-pathfinder.py", "--region", cfg.id],
  });

  if (opts.dryRun) {
    console.log(
      JSON.stringify(
        {
          dryRun: true,
          regionId: cfg.id,
          isDefault: cfg.isDefault,
          bounds: cfg.bounds,
          bbox: cfg.bbox,
          dem: cfg.dem,
          copdemTiles: cfg.copdemTiles.map((t) => t.file),
          worldcoverTiles: cfg.worldcoverTiles.map((t) => t.file),
          pfGrid: cfg.pfGrid,
          workDirs: cfg.workDirs,
          outputs: cfg.outputs,
          steps: steps.map((s) => `${s.cmd} ${s.args.join(" ")}`),
          postStep: cfg.isDefault
            ? "almaty-main uses root assets-manifest.json (not overwritten by build-region.mjs)"
            : `generate ${path.relative(cfg.root, cfg.outputs.offlineManifestJson)}`,
        },
        null,
        2
      )
    );
    return;
  }

  const t0 = Date.now();
  console.log(`=== Building Alatau Atlas region: ${cfg.id} (${cfg.bbox}) ===`);
  ensureRegionStubFiles(cfg);

  for (const step of steps) {
    console.log(`\n--- [${cfg.id}] Stage: ${step.name} ---`);
    const stepEnv = { ...envOverrides, REGION_ID: cfg.id, RGI_REGION: cfg.rgiRegion };
    if (cfg.osmSource) stepEnv.SOURCE_PBF = cfg.osmSource;
    execFileSync(step.cmd, step.args, {
      cwd: cfg.root,
      stdio: "inherit",
      env: stepEnv,
    });
  }

  if (!cfg.isDefault) {
    console.log(`\n--- [${cfg.id}] Stage: generate-region-manifest ---`);
    generateRegionManifest(cfg);
  } else {
    console.log(
      "\nNote: almaty-main built into assets/ and data/. Update assets-manifest.json separately if intended."
    );
  }

  const elapsedSec = ((Date.now() - t0) / 1000).toFixed(1);
  console.log(`\n=== Region ${cfg.id} build complete in ${elapsedSec}s ===`);
}

try {
  main();
} catch (err) {
  console.error(`REGION BUILD FAILED: ${err && err.message ? err.message : err}`);
  process.exitCode = 1;
}
