#!/usr/bin/env node
/**
 * Shared multi-region configuration resolver for Alatau Atlas build scripts.
 * Reads canonical region definitions from js/region-registry.js and computes
 * isolated working cache dirs, output dirs, DEM/WorldCover tile lists, and
 * Cartographia territory contracts without mutating almaty-main defaults.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_ROOT = path.resolve(SCRIPT_DIR, "../..");
const require = createRequire(import.meta.url);

export function loadRegistry(root = DEFAULT_ROOT) {
  const regPath = path.join(root, "js/region-registry.js");
  return require(regPath);
}

export function listRegionIds(root = DEFAULT_ROOT) {
  return loadRegistry(root).listRegions();
}

export function parseRegionIdFromArgs(argv = process.argv.slice(2), env = process.env) {
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--region") {
      const val = argv[i + 1];
      if (!val || val.startsWith("--")) {
        throw new Error("--region requires a region id");
      }
      return val.trim();
    }
    if (arg.startsWith("--region=")) {
      const val = arg.slice("--region=".length).trim();
      if (!val) throw new Error("--region= requires a non-empty region id");
      return val;
    }
  }
  const fromEnv = (env.REGION_ID || "").trim();
  return fromEnv || "almaty-main";
}

function toE7(deg) {
  return Math.round(Number(deg) * 1e7);
}

function fmtLatTile(lat) {
  const hemi = lat >= 0 ? "N" : "S";
  return `${hemi}${String(Math.abs(lat)).padStart(2, "0")}`;
}

function fmtLonTile(lon) {
  const hemi = lon >= 0 ? "E" : "W";
  return `${hemi}${String(Math.abs(lon)).padStart(3, "0")}`;
}

export function computeCopdemTiles(bounds, horizonEast) {
  const west = bounds.west;
  const east = horizonEast ? Math.max(bounds.east, horizonEast.east) : bounds.east;
  const south = bounds.south;
  const north = bounds.north;
  const latMin = Math.floor(south);
  const latMax = Math.floor(north - 1e-9);
  const lonMin = Math.floor(west);
  const lonMax = Math.floor(east - 1e-9);
  const tiles = [];
  for (let lat = latMin; lat <= latMax; lat += 1) {
    for (let lon = lonMin; lon <= lonMax; lon += 1) {
      const latTag = fmtLatTile(lat);
      const lonTag = fmtLonTile(lon);
      const file = `${latTag}_${lonTag}.tif`;
      const stem = `Copernicus_DSM_COG_10_${latTag}_00_${lonTag}_00_DEM`;
      tiles.push({
        lat,
        lon,
        file,
        url: `https://copernicus-dem-30m.s3.amazonaws.com/${stem}/${stem}.tif`,
      });
    }
  }
  return tiles;
}

export function computeWorldcoverTiles(bounds) {
  const latMin = Math.floor(bounds.south / 3) * 3;
  const latMax = Math.floor((bounds.north - 1e-9) / 3) * 3;
  const lonMin = Math.floor(bounds.west / 3) * 3;
  const lonMax = Math.floor((bounds.east - 1e-9) / 3) * 3;
  const tiles = [];
  for (let lat = latMin; lat <= latMax; lat += 3) {
    for (let lon = lonMin; lon <= lonMax; lon += 3) {
      const tag = `${fmtLatTile(lat)}${fmtLonTile(lon)}`;
      const file = `ESA_WorldCover_10m_2021_v200_${tag}_Map.tif`;
      tiles.push({
        lat,
        lon,
        tag,
        file,
        url: `https://esa-worldcover.s3.eu-central-1.amazonaws.com/v200/2021/map/${file}`,
      });
    }
  }
  return tiles;
}

export function resolveRegionConfig(regionId = "almaty-main", options = {}) {
  const root = path.resolve(options.root || DEFAULT_ROOT);
  const env = options.env || process.env;
  const registry = loadRegistry(root);
  const validIds = registry.listRegions();
  const id = (regionId || registry.DEFAULT_REGION_ID).trim();
  if (!validIds.includes(id)) {
    throw new Error(`Unknown region "${id}". Valid regions: ${validIds.join(", ")}`);
  }
  const region = registry.REGIONS[id];
  const isDefault = id === registry.DEFAULT_REGION_ID;
  const bounds = {
    west: region.bounds.west,
    east: region.bounds.east,
    south: region.bounds.south,
    north: region.bounds.north,
  };
  const horizonEast = region.horizonEast
    ? {
        west: region.horizonEast.west,
        east: region.horizonEast.east,
        south: region.horizonEast.south,
        north: region.horizonEast.north,
        nx: region.horizonEast.nx,
        ny: region.horizonEast.ny,
      }
    : {
        west: bounds.east,
        east: Number((bounds.east + 0.18).toFixed(4)),
        south: bounds.south,
        north: bounds.north,
        nx: 217,
        ny: 369,
      };
  const dem = {
    nx21: region.dem.nx21,
    ny21: region.dem.ny21,
    nx1s: region.dem.nx1s,
    ny1s: region.dem.ny1s,
  };
  const boundsE7 = {
    westE7: toE7(bounds.west),
    eastE7: toE7(bounds.east),
    southE7: toE7(bounds.south),
    northE7: toE7(bounds.north),
  };

  const baseCartoRoot =
    env.ALATAU_CARTO_DATA_ROOT || path.join(os.homedir(), "Desktop/alatau-cartographia-data");
  const osmSourceDir = env.OSM_SOURCE_DIR || path.join(baseCartoRoot, "g2-b/01-source");
  const labBaseRaw = path.join(root, "experiments/terraform/lab/data/raw");
  const labDataDir = isDefault
    ? path.join(root, "experiments/terraform/lab/data")
    : path.join(root, "experiments/terraform/lab/data/regions", id);
  const s2RawDir = isDefault
    ? path.join(labBaseRaw, "sentinel2")
    : path.join(labDataDir, "raw/sentinel2");

  const regionOutDir = isDefault ? null : path.join(root, "regions", id);
  const resolveRel = (relPath) => path.resolve(root, relPath.replace(/^\.\//, ""));

  const cartoDataRoot = isDefault ? baseCartoRoot : path.join(baseCartoRoot, "regions", id);
  const g2bDir = env.DATA_G2B || path.join(cartoDataRoot, "g2-b");
  const g3Dir = env.DATA_G3 || path.join(cartoDataRoot, "g3");

  const cartoCurrentPath = resolveRel(region.paths.cartographiaCurrent);
  const pfCurrentPath = resolveRel(region.paths.pathfinderCurrent);

  const areaFactor =
    ((bounds.east - bounds.west) * (bounds.north - bounds.south)) /
    ((77.6 - 76.5) * (43.35 - 42.75));
  const pfGridCols = isDefault ? 54 : Math.max(16, Math.round(54 * ((bounds.east - bounds.west) / 1.1)));
  const pfGridRows = isDefault ? 38 : Math.max(12, Math.round(38 * ((bounds.north - bounds.south) / 0.6)));

  const buildOffsetM = Number.isFinite(region.dem?.offsetM)
    ? region.dem.offsetM
    : Number.isFinite(region.demOffsetM)
      ? region.demOffsetM
      : 600;
  const buildScaleM = Number.isFinite(region.dem?.scaleM)
    ? region.dem.scaleM
    : Number.isFinite(region.demScaleM)
      ? region.demScaleM
      : 0.1;

  const rawRgi = env.RGI_REGION ?? region.rgiRegion;
  const rgiRegion = rawRgi === null || rawRgi === false || String(rawRgi || "").toLowerCase() === "none"
    ? "none"
    : String(rawRgi || "13_central_asia").trim();
  if (rgiRegion !== "none" && !/^[a-z0-9_]+$/i.test(rgiRegion)) {
    throw new Error(`Invalid rgiRegion "${rgiRegion}" (allowed: "none" or [a-z0-9_]+)`);
  }
  const osmSource = (env.SOURCE_PBF || region.osmSource || "").trim() || null;

  return {
    id,
    isDefault,
    status: region.status,
    root,
    bounds,
    boundsE7,
    bbox: `${bounds.west},${bounds.south},${bounds.east},${bounds.north}`,
    base: region.base,
    maxElevation: region.maxElevation,
    areaKm2: region.areaKm2,
    areaFactor: Number(areaFactor.toFixed(4)),
    dem,
    demEncoding: { offsetM: buildOffsetM, scaleM: buildScaleM },
    rgiRegion,
    osmSource,
    horizonEast,
    pfGrid: { cols: pfGridCols, rows: pfGridRows },
    copdemTiles: computeCopdemTiles(bounds, horizonEast),
    worldcoverTiles: computeWorldcoverTiles(bounds),
    paths: region.paths,
    sharedRaw: {
      copdemDir: path.join(labBaseRaw, "copdem"),
      worldcoverDir: path.join(labBaseRaw, "worldcover"),
      rgi7Dir: path.join(labBaseRaw, "rgi7"),
      osmSourceDir,
    },
    workDirs: {
      labDataDir,
      s2RawDir,
      cartoDataRoot,
      g2bDir,
      g3Dir,
    },
    outputs: {
      regionDir: regionOutDir,
      terraformDir: path.dirname(resolveRel(region.paths.heights1s)),
      heightsBin: resolveRel(region.paths.heights),
      demSourceJson: resolveRel(region.paths.demSource),
      satelliteSourceJson: resolveRel(region.paths.satelliteSource),
      cartoDir: path.dirname(cartoCurrentPath),
      cartoCurrentJson: cartoCurrentPath,
      reconciliationJson: resolveRel(region.paths.reconciliation),
      pfDir: path.dirname(pfCurrentPath),
      pfCurrentJson: pfCurrentPath,
      summitTracksJson: resolveRel(region.paths.summitTracks),
      peakCreditsJson: resolveRel(region.paths.peakCredits),
      offlineManifestJson: resolveRel(region.paths.offlineManifest),
    },
    contractPath: isDefault
      ? path.join(root, "experiments/cartographia/contract.json")
      : path.join(g2bDir, "contract.json"),
  };
}

export function buildTerritoryContract(cfg) {
  const rel = (absPath) => path.relative(cfg.root, absPath).split(path.sep).join("/");
  return {
    schema: "cartographia/territory-contract/1",
    id: cfg.isDefault ? "alatau-territory/1" : `alatau-region-${cfg.id}/1`,
    regionId: cfg.id,
    crs: "EPSG:4326",
    datum: "WGS84",
    coordinateOrder: ["longitude", "latitude"],
    integerScale: 10000000,
    integerType: "int32",
    bounds: {
      westE7: cfg.boundsE7.westE7,
      eastE7: cfg.boundsE7.eastE7,
      southE7: cfg.boundsE7.southE7,
      northE7: cfg.boundsE7.northE7,
      westDegrees: cfg.bounds.west,
      eastDegrees: cfg.bounds.east,
      southDegrees: cfg.bounds.south,
      northDegrees: cfg.bounds.north,
    },
    boundaryInclusive: true,
    bufferMetres: 0,
    dem: {
      file: rel(cfg.outputs.heightsBin),
      width: cfg.dem.nx21,
      height: cfg.dem.ny21,
      dtype: "uint16",
      endian: "little",
      layout:
        "row-major, top to bottom (north first), left to right (west first), inclusive node positions, no NODATA",
      units: "metres",
      expectedBytes: cfg.dem.nx21 * cfg.dem.ny21 * 2,
      verticalDatum: "EGM2008",
    },
    render: {
      baseMetres: cfg.base,
      xAxisPositive: "east",
      zAxisPositive: "south",
    },
    projection: {
      widthFormula: "(east - west) * 111.32 * cos((north + south) * PI / 360)",
      depthFormula: "(north - south) * 111.195",
      toWorld: {
        x: "((lon - west) / (east - west) - 0.5) * WIDTH",
        z: "((north - lat) / (north - south) - 0.5) * DEPTH",
      },
      toGeo: {
        lon: "west + (x / WIDTH + 0.5) * (east - west)",
        lat: "north - (z / DEPTH + 0.5) * (north - south)",
      },
    },
    sources: {
      demMetadata: rel(cfg.outputs.demSourceJson),
      satelliteMetadata: rel(cfg.outputs.satelliteSourceJson),
      tracks: rel(cfg.outputs.summitTracksJson),
      credits: rel(cfg.outputs.peakCreditsJson),
    },
  };
}

function shellQuote(val) {
  return `'${String(val).replace(/'/g, "'\\''")}'`;
}

function runCli() {
  const argv = process.argv.slice(2);
  let format = "json";
  let contractOut = null;
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--format" && argv[i + 1]) format = argv[++i];
    else if (argv[i].startsWith("--format=")) format = argv[i].slice("--format=".length);
    else if (argv[i] === "--write-contract" && argv[i + 1]) contractOut = argv[++i];
    else if (argv[i].startsWith("--write-contract=")) contractOut = argv[i].slice("--write-contract=".length);
  }
  const regionId = parseRegionIdFromArgs(argv);
  const cfg = resolveRegionConfig(regionId);
  if (contractOut) {
    const outPath = path.resolve(contractOut);
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, JSON.stringify(buildTerritoryContract(cfg), null, 2) + "\n");
  }
  if (format === "env") {
    const pairs = {
      REGION_ID: cfg.id,
      REGION_IS_DEFAULT: cfg.isDefault ? "1" : "0",
      REGION_BBOX: cfg.bbox,
      REGION_G2B_DIR: cfg.workDirs.g2bDir,
      REGION_G3_DIR: cfg.workDirs.g3Dir,
      REGION_OSM_SOURCE_DIR: cfg.sharedRaw.osmSourceDir,
      REGION_CONTRACT_PATH: contractOut ? path.resolve(contractOut) : cfg.contractPath,
      REGION_HEIGHTS_BIN: cfg.outputs.heightsBin,
      REGION_TRACKS_JSON: cfg.outputs.summitTracksJson,
      REGION_TERRAFORM_DIR: cfg.outputs.terraformDir,
      REGION_CARTO_DIR: cfg.outputs.cartoDir,
      REGION_RECON_JSON: cfg.outputs.reconciliationJson,
      REGION_PF_DIR: cfg.outputs.pfDir,
      REGION_MANIFEST_JSON: cfg.outputs.offlineManifestJson,
      REGION_RGI: cfg.rgiRegion,
      ...(cfg.osmSource ? { SOURCE_PBF: cfg.osmSource } : {}),
    };
    for (const [k, v] of Object.entries(pairs)) {
      process.stdout.write(`${k}=${shellQuote(v)}\n`);
    }
    return;
  }
  if (format === "contract") {
    process.stdout.write(JSON.stringify(buildTerritoryContract(cfg), null, 2) + "\n");
    return;
  }
  process.stdout.write(JSON.stringify(cfg, null, 2) + "\n");
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  try {
    runCli();
  } catch (err) {
    console.error(`region-config error: ${err.message}`);
    process.exitCode = 1;
  }
}
