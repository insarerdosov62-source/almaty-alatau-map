import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const CURRENT_PTR = JSON.parse(fs.readFileSync(path.join(ROOT, "data/cartographia/current.json"), "utf8"));
const ACTIVE_PACK_ID = CURRENT_PTR.packId;
const PACK_DIR = path.join(ROOT, "data/cartographia/packs", ACTIVE_PACK_ID);
const HEIGHTS_PATH = path.join(ROOT, "assets/heights.bin");
const OUT_PATH = path.join(ROOT, "data/reconciliation/atlas-reconciliation.json");

const REGION = Object.freeze({
  west: 76.75,
  east: 77.4,
  south: 42.92,
  north: 43.3,
  nx: 1281,
  ny: 1025,
  base: 704,
});
const WIDTH =
  (REGION.east - REGION.west) * 111.32 * Math.cos(((REGION.north + REGION.south) * Math.PI) / 360);
const DEPTH = (REGION.north - REGION.south) * 111.195;

function loadDemSampler() {
  const buf = fs.readFileSync(HEIGHTS_PATH);
  if (buf.byteLength !== REGION.nx * REGION.ny * 2) {
    throw new Error(`Invalid heights.bin size: ${buf.byteLength}`);
  }
  const vals = new Uint16Array(REGION.nx * REGION.ny);
  for (let i = 0; i < vals.length; i++) vals[i] = buf.readUInt16LE(i * 2);

  return function sampleDem(lon, lat) {
    if (
      !Number.isFinite(lon) ||
      !Number.isFinite(lat) ||
      lon < REGION.west ||
      lon > REGION.east ||
      lat < REGION.south ||
      lat > REGION.north
    ) {
      return null;
    }
    const x = ((lon - REGION.west) / (REGION.east - REGION.west) - 0.5) * WIDTH;
    const z = ((REGION.north - lat) / (REGION.north - REGION.south) - 0.5) * DEPTH;
    const gx = Math.max(0, Math.min(1, x / WIDTH + 0.5)) * (REGION.nx - 1);
    const gz = Math.max(0, Math.min(1, z / DEPTH + 0.5)) * (REGION.ny - 1);
    const i = Math.min(REGION.nx - 2, Math.floor(gx));
    const j = Math.min(REGION.ny - 2, Math.floor(gz));
    const fx = gx - i;
    const fz = gz - j;
    const k = j * REGION.nx + i;
    const a = vals[k] * (1 - fx) + vals[k + 1] * fx;
    const b = vals[k + REGION.nx] * (1 - fx) + vals[k + REGION.nx + 1] * fx;
    const metres = Math.round(a * (1 - fz) + b * fz);
    return Number.isFinite(metres) && metres >= 400 && metres <= 6000 ? metres : null;
  };
}

function haversineM(lat1, lon1, lat2, lon2) {
  const R = 6371000;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function sha256File(filePath) {
  return crypto.createHash("sha256").update(fs.readFileSync(filePath)).digest("hex");
}

function loadAppData() {
  const appSource = fs.readFileSync(path.join(ROOT, "js/app.js"), "utf8");
  const startIdx = appSource.indexOf("const PEAKS = [");
  const midEndIdx = appSource.indexOf("const MAX_ZOOM = 48;");
  const locStartIdx = appSource.indexOf("const routeAudit = ");
  const endIdx = appSource.indexOf("const tracksByPeak = new Map();");
  if (startIdx < 0 || midEndIdx < 0 || locStartIdx < 0 || endIdx < 0) {
    throw new Error("Could not locate PEAKS / summitLocations bounds in js/app.js");
  }
  const snippet = appSource.slice(startIdx, midEndIdx) + "\n" + appSource.slice(locStartIdx, endIdx);
  const context = {
    window: { addEventListener: () => {}, dispatchEvent: () => {} },
    document: {},
    CustomEvent: function () {},
    performance: { now: () => 0 },
    REGION,
    CITY: { id: "almaty", name: "Алматы", lat: 43.238, lon: 76.945 },
    clamp: (v, lo, hi) => Math.max(lo, Math.min(hi, v)),
    Map,
    Object,
    Array,
    Math,
  };
  // AEG-15: the snippet is source text of the checkout. A vm context is not a security boundary, so
  // refuse fragments that reach for process/module/eval primitives and bound the run time.
  // Run this script only on a checkout whose diff you have reviewed (SECURITY LOCK §3).
  const forbidden = /\brequire\s*\(|\bimport\s*\(|\bprocess\b|\beval\s*\(|\bglobalThis\b|\bFunction\s*\(/;
  const hit = forbidden.exec(snippet);
  if (hit) throw new Error("Refusing to execute js/app.js fragment: forbidden token '" + hit[0] + "' (AEG-15)");
  vm.runInNewContext(snippet + "\nthis.__OUT = { PEAKS, summitLocations, routeAudit };", context, { timeout: 5000 });
  return context.__OUT;
}

function buildReconciliation() {
  const sampleDem = loadDemSampler();
  const { PEAKS, summitLocations } = loadAppData();
  const catalog = JSON.parse(fs.readFileSync(path.join(PACK_DIR, "catalog.json"), "utf8"));
  const atlasLinks = JSON.parse(fs.readFileSync(path.join(PACK_DIR, "atlas-links.json"), "utf8"));
  const packManifestSha256 = sha256File(path.join(PACK_DIR, "manifest.json"));

  const osmById = new Map(catalog.items.map((item) => [item.feature_id, item]));
  const peakById = new Map(PEAKS.map((p) => [p.id, p]));
  const g3CandidateByPeakId = new Map(
    atlasLinks.unlinkedCandidates.map((entry) => [entry.peakId, entry.candidate])
  );

  // Explicit reconciliation decisions under OD-UNI-01 and OD-UNI-02 Revision 2
  const MANUAL_LINKS = new Map([
    // Bucket D — Polygon/Relation lakes (preserve Atlas shoreline/viewpoint coords)
    ["bao", { osmFeatureId: "osm:relation/3427772", bucket: "D", coordinatePolicy: "atlas_preserved", uncertainty: null }],
    ["lake6", { osmFeatureId: "osm:way/229195776", bucket: "D", coordinatePolicy: "atlas_preserved", uncertainty: null }],
    ["titovlake", { osmFeatureId: "osm:relation/17217831", bucket: "D", coordinatePolicy: "atlas_preserved", uncertainty: null }],
    ["13bis", { osmFeatureId: "osm:way/1064801874", bucket: "D", coordinatePolicy: "atlas_preserved", uncertainty: null }],
    ["lake-scotland", { osmFeatureId: "osm:way/1064801873", bucket: "D", coordinatePolicy: "atlas_preserved", uncertainty: null }],

    // Bucket E — Named rescue huts whose curated tracks in summit-tracks.json already end at OSM hut coordinates
    [
      "refuge-4",
      {
        osmFeatureId: "osm:node/10016058824",
        bucket: "E",
        coordinatePolicy: "osm_verified",
        evidence: "Curated track endpoint in summit-tracks.json matches OSM hut within 0m vs 270m MCHS list pin.",
        uncertainty: null,
      },
    ],
    [
      "refuge-5",
      {
        osmFeatureId: "osm:node/10016063867",
        bucket: "E",
        coordinatePolicy: "osm_verified",
        evidence: "Curated track endpoint in summit-tracks.json matches OSM hut within 55m vs 280m MCHS list pin.",
        uncertainty: null,
      },
    ],

    // Bucket F — Enbek (OD-UNI-01 Option A)
    [
      "enbek",
      {
        osmFeatureId: "osm:node/1740533642",
        bucket: "F",
        coordinatePolicy: "osm_verified",
        evidence: "Copernicus DEM summit 1913m at 16m from OSM node (1911.7m); matches tourist 1907m vs 1842m at 2GIS pin.",
        uncertainty: null,
      },
    ],

    // Bucket G — Large discrepancy (>150m): adopt OSM for DEM/track-verified matches; keep uncertain for unverified
    [
      "talgar",
      {
        osmFeatureId: "osm:node/3644612994",
        bucket: "G",
        coordinatePolicy: "osm_verified",
        evidence: "Global Alatau DEM max (4961m) is 19m from OSM node (4957m) vs 136m from legacy Atlas coords (4949m).",
        uncertainty: null,
      },
    ],
    [
      "kz-157",
      {
        osmFeatureId: "osm:node/1740532526",
        bucket: "G",
        coordinatePolicy: "osm_verified",
        evidence: "OSM pass node sits on cross-border pass saddle (DEM 3507m vs stated 3520m).",
        uncertainty: null,
      },
    ],
    [
      "kz-167",
      {
        osmFeatureId: "osm:node/3152613310",
        bucket: "G",
        coordinatePolicy: "osm_verified",
        evidence: "OSM pass DEM (3824m) matches stated 3830m within 6m vs 3861m at Atlas coords.",
        uncertainty: null,
      },
    ],
    ["kz-149", { osmFeatureId: "osm:node/1740226422", bucket: "G", coordinatePolicy: "atlas_preserved", uncertainty: "position_discrepancy" }],
    ["kz-156", { osmFeatureId: "osm:node/3659917475", bucket: "G", coordinatePolicy: "atlas_preserved", uncertainty: "position_discrepancy" }],
    ["kz-86", { osmFeatureId: "osm:node/1740226787", bucket: "G", coordinatePolicy: "atlas_preserved", uncertainty: "position_discrepancy" }],
  ]);

  // Bucket C — Spelling/alias variants (OD-UNI-05 Option A: preserve Atlas display name verbatim, add OSM spelling as alias)
  const BUCKET_C_ALIASES = new Map([
    ["kz-158", ["Городецкого", "Перевал Городецкого"]],
    ["kz-166", ["Жосалыкезен", "Жосалы-Кезень"]],
    ["kz-173", ["Лунина Южный"]],
    ["kz-177", ["Коккельбель"]],
    ["kz-181", ["Тыс"]],
    ["refuge-0", ["Хижина Туйыксу", "Туйыксу"]],
    ["refuge-3", ["Хижина Шукыр", "Шукыр"]],
  ]);

  // Bucket H — Wrong-match / ambiguous passes
  const BUCKET_H = new Map([
    [
      "kz-77",
      {
        osmFeatureId: "osm:node/1740532426",
        status: "confirmed",
        coordinatePolicy: "osm_verified",
        suppressOsmDuplicate: true,
        uncertainty: null,
        evidence: "Atlas pin sat at 4099m on peak ridge; OSM pass 1740532426 sits in saddle at 3959m matching 4000m pass.",
      },
    ],
    [
      "kz-84",
      {
        osmFeatureId: "osm:node/1740226828",
        status: "confirmed",
        coordinatePolicy: "osm_verified",
        suppressOsmDuplicate: true,
        uncertainty: null,
        evidence: "Atlas pin sat at 3844m near Lastochkino Gnezdo; OSM pass 1740226828 sits on ridge saddle at 4131m matching 4250m pass.",
      },
    ],
    [
      "kz-95",
      {
        osmFeatureId: "osm:node/1740226696",
        status: "uncertain",
        coordinatePolicy: "atlas_preserved",
        suppressOsmDuplicate: true,
        uncertainty: "position_discrepancy",
        note: "G3 candidate pointed to summit kz-94; linked to OSM pass 1740226696 with Atlas coordinates preserved (DEM 3951m vs OSM 4100m).",
      },
    ],
    [
      "kz-135",
      {
        osmFeatureId: "osm:node/5578960849",
        status: "uncertain",
        coordinatePolicy: "atlas_preserved",
        suppressOsmDuplicate: true,
        uncertainty: "position_discrepancy",
        note: "OSM pass Суровый 425.9m from Atlas coordinates; Atlas coordinates preserved.",
      },
    ],
    [
      "kz-153",
      {
        osmFeatureId: null,
        candidateOsmFeatureId: "osm:node/1740226333",
        status: "uncertain",
        coordinatePolicy: "atlas_preserved",
        suppressOsmDuplicate: false,
        uncertainty: "identity_unverified",
        note: "Pre-existing routeAudit identity flag; G3 candidate is pass Конституции (891.5m).",
      },
    ],
    [
      "kz-53",
      {
        osmFeatureId: null,
        candidateOsmFeatureId: g3CandidateByPeakId.get("kz-53")?.featureId || null,
        status: "uncertain",
        coordinatePolicy: "atlas_preserved",
        suppressOsmDuplicate: false,
        uncertainty: "identity_unverified",
        note: "Pre-existing routeAudit identity flag (Трапеция vs Трапеция Высокий).",
      },
    ],
  ]);

  // Bucket I — Legacy Atlas objects absent from MF OSM catalog
  const ATLAS_ONLY = new Set([
    "ayusai",
    "aksai",
    "medeu",
    "yunnat",
    "camp-0",
    "camp-1",
    "camp-2",
    "camp-4",
    "camp-6",
    "camp-7",
  ]);

  const links = [];
  const uncertain = [];
  const atlasOnly = [];

  for (const peak of PEAKS) {
    const id = peak.id;

    if (ATLAS_ONLY.has(id)) {
      atlasOnly.push(id);
      continue;
    }

    if (BUCKET_H.has(id)) {
      const spec = BUCKET_H.get(id);
      const targetId = spec.osmFeatureId || spec.candidateOsmFeatureId;
      const osm = targetId ? osmById.get(targetId) : null;
      if (targetId && !osm) throw new Error(`Missing OSM feature ${targetId} for ${id}`);
      const oLat = osm ? osm.anchor_e7[1] / 1e7 : null;
      const oLon = osm ? osm.anchor_e7[0] / 1e7 : null;
      const distM = osm ? Math.round(haversineM(peak.lat, peak.lon, oLat, oLon) * 10) / 10 : null;

      if (spec.status === "confirmed" && spec.coordinatePolicy === "osm_verified" && osm) {
        links.push({
          atlasId: id,
          bucket: "H",
          osmFeatureId: spec.osmFeatureId,
          status: "confirmed",
          suppressOsmDuplicate: true,
          coordinatePolicy: "osm_verified",
          coord: { lat: oLat, lon: oLon },
          referenceCoord: { lat: peak.lat, lon: peak.lon, source: "atlas" },
          distM,
          evidence: spec.evidence,
          uncertainty: null,
        });
      } else {
        uncertain.push({
          atlasId: id,
          bucket: "H",
          osmFeatureId: spec.osmFeatureId,
          candidateOsmFeatureId: spec.candidateOsmFeatureId || null,
          status: "uncertain",
          suppressOsmDuplicate: spec.suppressOsmDuplicate,
          coordinatePolicy: "atlas_preserved",
          distM,
          uncertainty: spec.uncertainty,
          note: spec.note,
        });
      }
      continue;
    }

    if (MANUAL_LINKS.has(id)) {
      const spec = MANUAL_LINKS.get(id);
      const osm = osmById.get(spec.osmFeatureId);
      if (!osm) throw new Error(`Missing OSM feature ${spec.osmFeatureId} for ${id}`);
      const oLat = osm.anchor_e7[1] / 1e7;
      const oLon = osm.anchor_e7[0] / 1e7;
      const refLat = peak.referenceLocation ? peak.referenceLocation[1] : peak.lat;
      const refLon = peak.referenceLocation ? peak.referenceLocation[0] : peak.lon;
      const distM = Math.round(haversineM(refLat, refLon, oLat, oLon) * 10) / 10;
      const entry = {
        atlasId: id,
        bucket: spec.bucket,
        osmFeatureId: spec.osmFeatureId,
        status: "confirmed",
        suppressOsmDuplicate: true,
        coordinatePolicy: spec.coordinatePolicy,
        distM,
        uncertainty: spec.uncertainty ?? null,
      };
      if (spec.coordinatePolicy === "osm_verified") {
        entry.coord = { lat: oLat, lon: oLon };
        entry.referenceCoord = {
          lat: refLat,
          lon: refLon,
          source: id === "enbek" ? "2gis" : id.startsWith("refuge-") ? "mchs" : "atlas",
        };
      }
      if (spec.evidence) entry.evidence = spec.evidence;
      links.push(entry);
      continue;
    }

    if (summitLocations.has(id)) {
      const [osmNodeId] = summitLocations.get(id);
      const osmFeatureId = `osm:node/${osmNodeId}`;
      const osm = osmById.get(osmFeatureId);
      if (!osm) throw new Error(`Missing summitLocation OSM feature ${osmFeatureId} for ${id}`);
      links.push({
        atlasId: id,
        bucket: "A",
        osmFeatureId,
        status: "confirmed",
        suppressOsmDuplicate: true,
        coordinatePolicy: "summit_location_preserved",
        distM: 0,
        uncertainty: null,
      });
      continue;
    }

    // Buckets B & C: Reliably confirmed <= 150m matches -> OD-UNI-02 Revision 2 prefers OSM coordinates
    const cand = g3CandidateByPeakId.get(id);
    if (!cand || !cand.featureId) {
      throw new Error(`Unclassified peak ${id} (${peak.name})`);
    }
    const osm = osmById.get(cand.featureId);
    if (!osm) throw new Error(`Missing G3 candidate ${cand.featureId} for ${id}`);
    const oLat = osm.anchor_e7[1] / 1e7;
    const oLon = osm.anchor_e7[0] / 1e7;
    const bucket =
      BUCKET_C_ALIASES.has(id) || ["kz-125", "kz-130", "refuge-2", "refuge-9"].includes(id)
        ? "C"
        : "B";
    const entry = {
      atlasId: id,
      bucket,
      osmFeatureId: cand.featureId,
      status: "confirmed",
      suppressOsmDuplicate: true,
      coordinatePolicy: "osm_verified",
      coord: { lat: oLat, lon: oLon },
      referenceCoord: { lat: peak.lat, lon: peak.lon, source: "atlas" },
      distM: Math.round(cand.distM * 10) / 10,
      uncertainty: null,
    };
    if (BUCKET_C_ALIASES.has(id)) {
      entry.extraAliases = BUCKET_C_ALIASES.get(id);
    }
    links.push(entry);
  }

  // Strict verification invariants
  const allSeenAtlas = new Set();
  const allLinkedOsm = new Set();
  const suppressedOsmIds = new Set();
  const adoptedCoordByAtlasId = new Map();

  for (const row of [...links, ...uncertain]) {
    if (!peakById.has(row.atlasId)) throw new Error(`Dangling atlasId: ${row.atlasId}`);
    if (allSeenAtlas.has(row.atlasId)) throw new Error(`Duplicate atlasId: ${row.atlasId}`);
    allSeenAtlas.add(row.atlasId);
    if (row.osmFeatureId) {
      if (!osmById.has(row.osmFeatureId)) throw new Error(`Dangling osmFeatureId: ${row.osmFeatureId}`);
      if (allLinkedOsm.has(row.osmFeatureId)) {
        throw new Error(`Many-to-one OSM collision on ${row.osmFeatureId} (atlasId=${row.atlasId})`);
      }
      allLinkedOsm.add(row.osmFeatureId);
    }
    if (row.suppressOsmDuplicate && row.osmFeatureId) {
      suppressedOsmIds.add(row.osmFeatureId);
    }
    if (row.coordinatePolicy === "osm_verified" && row.coord) {
      adoptedCoordByAtlasId.set(row.atlasId, row.coord);
    }
  }
  for (const id of atlasOnly) {
    if (!peakById.has(id)) throw new Error(`Dangling atlasOnly id: ${id}`);
    if (allSeenAtlas.has(id)) throw new Error(`Duplicate atlasId in atlasOnly: ${id}`);
    allSeenAtlas.add(id);
  }
  if (allSeenAtlas.size !== PEAKS.length) {
    throw new Error(`Coverage mismatch: ${allSeenAtlas.size} vs ${PEAKS.length}`);
  }

  // OD-UNI-09: DEM elevation normalization for all unified items missing source height
  const atlasDemElevations = {};
  const osmDemElevations = {};
  let sourceElevationCount = 0;
  let demEstimatedCount = 0;
  let missingElevationCount = 0;

  for (const peak of PEAKS) {
    if (typeof peak.alt === "number" && Number.isFinite(peak.alt)) {
      sourceElevationCount++;
    } else {
      const coord = adoptedCoordByAtlasId.get(peak.id) || { lat: peak.lat, lon: peak.lon };
      const dem = sampleDem(coord.lon, coord.lat);
      if (dem != null) {
        atlasDemElevations[peak.id] = dem;
        demEstimatedCount++;
      } else {
        missingElevationCount++;
      }
    }
  }

  let nonSuppressedOsmCount = 0;
  for (const it of catalog.items) {
    if (suppressedOsmIds.has(it.feature_id)) continue;
    nonSuppressedOsmCount++;
    if (typeof it.ele_m === "number" && Number.isFinite(it.ele_m)) {
      sourceElevationCount++;
    } else {
      const dem = sampleDem(it.anchor_e7[0] / 1e7, it.anchor_e7[1] / 1e7);
      if (dem != null) {
        osmDemElevations[it.feature_id] = dem;
        demEstimatedCount++;
      } else {
        missingElevationCount++;
      }
    }
  }

  const bucketCounts = {};
  for (const row of [...links, ...uncertain]) {
    bucketCounts[row.bucket] = (bucketCounts[row.bucket] || 0) + 1;
  }
  bucketCounts.I = atlasOnly.length;

  const adoptedOsmCoordsCount = [...links, ...uncertain].filter(
    (r) => r.coordinatePolicy === "osm_verified"
  ).length;
  const unresolvedDiscrepancyCount = [...links, ...uncertain].filter(
    (r) => Boolean(r.uncertainty)
  ).length;

  return {
    schema: "alatau-reconciliation/2",
    packId: ACTIVE_PACK_ID,
    generatedFrom: {
      atlasCount: PEAKS.length,
      osmCatalogCount: catalog.items.length,
      nonSuppressedOsmCount,
      totalUnifiedCount: PEAKS.length + nonSuppressedOsmCount,
      packManifestSha256,
      bucketCounts,
      stats: {
        sourceElevationCount,
        demEstimatedCount,
        missingElevationCount,
        summitLocationsExistingCount: summitLocations.size,
        adoptedOsmCoordsCount,
        unresolvedDiscrepancyCount,
        suppressedOsmDuplicatesCount: suppressedOsmIds.size,
      },
    },
    links,
    uncertain,
    atlasOnly,
    atlasDemElevations,
    osmDemElevations,
  };
}

const data = buildReconciliation();
const json = JSON.stringify(data, null, 2) + "\n";

if (process.argv.includes("--check")) {
  if (!fs.existsSync(OUT_PATH)) {
    console.error("FAIL: Missing", OUT_PATH);
    process.exit(1);
  }
  const existing = fs.readFileSync(OUT_PATH, "utf8");
  if (existing !== json) {
    console.error("FAIL: Existing reconciliation JSON differs from deterministic build");
    process.exit(1);
  }
  console.log(
    JSON.stringify({
      check: "ok",
      atlasCount: data.generatedFrom.atlasCount,
      totalUnifiedCount: data.generatedFrom.totalUnifiedCount,
      links: data.links.length,
      uncertain: data.uncertain.length,
      atlasOnly: data.atlasOnly.length,
      buckets: data.generatedFrom.bucketCounts,
      stats: data.generatedFrom.stats,
      bytes: Buffer.byteLength(json),
    })
  );
} else {
  fs.mkdirSync(path.dirname(OUT_PATH), { recursive: true });
  fs.writeFileSync(OUT_PATH, json, "utf8");
  console.log(
    JSON.stringify({
      written: path.relative(ROOT, OUT_PATH),
      atlasCount: data.generatedFrom.atlasCount,
      totalUnifiedCount: data.generatedFrom.totalUnifiedCount,
      links: data.links.length,
      uncertain: data.uncertain.length,
      atlasOnly: data.atlasOnly.length,
      buckets: data.generatedFrom.bucketCounts,
      stats: data.generatedFrom.stats,
      bytes: Buffer.byteLength(json),
    })
  );
}
