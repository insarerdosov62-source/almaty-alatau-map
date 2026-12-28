#!/usr/bin/env node
/* Operation AEGIS Phase II — targeted security regression suite (Node VM, synthetic data only).
   Covers AEG-01..AEG-16 code paths that can be exercised without a browser.
   No network, no storage, never writes into tests/results/.
   Evidence is written to a per-run directory so no previous run is overwritten
   (docs/operations/AEGIS/evidence/runs/<timestamp>/aegis-regression.json);
   override with AEGIS_EVIDENCE_DIR. */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import crypto from "node:crypto";
import { buildPublic, verifyDist, computeLedger, validateSource } from "../scripts/build-public.mjs";

const ROOT = path.resolve(import.meta.dirname, "..");
// The cache/URL contract follows the build under test; the version itself is
// asserted by build-public and the Build 15/16 integration suite.
const BUILD = JSON.parse(fs.readFileSync(path.join(ROOT, "assets-manifest.json"), "utf8")).build;
const RUN_ID = new Date().toISOString().replace(/[:.]/g, "-");
const EVIDENCE = process.env.AEGIS_EVIDENCE_DIR || path.join(ROOT, "docs/operations/AEGIS/evidence/runs", RUN_ID);
fs.mkdirSync(EVIDENCE, { recursive: true });
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");
const readJson = (rel) => JSON.parse(read(rel));
const sha = (buf) => crypto.createHash("sha256").update(buf).digest("hex");

const results = [];
async function check(id, name, fn) {
  try {
    const detail = await fn();
    results.push({ id, name, pass: true, detail: detail ?? null });
    console.log("PASS " + id + " " + name);
  } catch (error) {
    results.push({ id, name, pass: false, detail: String(error && error.stack ? error.stack : error) });
    console.log("FAIL " + id + " " + name + " — " + (error && error.message ? error.message : error));
  }
}
const assert = (cond, msg) => { if (!cond) throw new Error(msg || "assertion failed"); };
const eq = (a, b, msg) => assert(JSON.stringify(a) === JSON.stringify(b), (msg || "mismatch") + ": " + JSON.stringify(a) + " !== " + JSON.stringify(b));
const rejects = async (fn, re, msg) => {
  let err = null;
  try { await fn(); } catch (e) { err = e; }
  assert(err, (msg || "expected rejection") + " (nothing thrown)");
  if (re) assert(re.test(String(err.message || err)), (msg || "wrong error") + ": " + err.message);
};

function between(source, startMarker, endMarker) {
  const a = source.indexOf(startMarker);
  const b = source.indexOf(endMarker, a);
  assert(a >= 0 && b > a, "marker not found: " + startMarker);
  return source.slice(a, b);
}

const appSrc = read("js/app.js");
const swSrc = read("sw.js");
const workerSrc = read("js/cartographia-worker.js");

/* ---------- AEG-01 / AEG-02: DOM safety and URL policy ---------- */
const sanitizer = vm.runInNewContext(
  between(appSrc, "const escapeHtml =", "const placeHeight") + "\n({ escapeHtml, safeUrl })",
  /* `URL` is a browser/Node global but is not injected into a fresh vm context; the module under
     test relies on it (as it does in the browser), so the harness must provide it. */
  { URL }
);

await check("AEG-02", "safeUrl accepts https, rejects script/data/blob/file/relative/whitespace schemes", () => {
  const { safeUrl } = sanitizer;
  eq(safeUrl("https://example.org/a?b=1"), "https://example.org/a?b=1");
  for (const bad of ["javascript:alert(1)", "JaVaScRiPt:alert(1)", " https://example.org", "https://exa mple.org", "data:text/html,<b>", "blob:https://x/1", "file:///etc/passwd", "//evil.example", "/relative", "", null, undefined, 42, "https://a.b/\n", "vbscript:x"]) {
    eq(safeUrl(bad), "", "must reject " + JSON.stringify(bad));
  }
  eq(safeUrl("http://creativecommons.org/publicdomain/zero/1.0/deed.en"), "", "http blocked by default");
  eq(safeUrl("http://creativecommons.org/publicdomain/zero/1.0/deed.en", true), "http://creativecommons.org/publicdomain/zero/1.0/deed.en");
  eq(safeUrl("javascript:alert(1)", true), "", "allowHttp never permits javascript:");
  eq(safeUrl("https://x.example/" + "a".repeat(3000)), "", "length cap");
});

await check("AEG-02", "escapeHtml escapes markup, quotes and ampersands", () => {
  eq(sanitizer.escapeHtml(`<img src=x onerror="a()">&'`), "&lt;img src=x onerror=&quot;a()&quot;&gt;&amp;&#39;");
  eq(sanitizer.escapeHtml(null), "");
});

await check("AEG-02", "every URL in shipped track/credit data passes the new policy (no silent link loss)", () => {
  const { safeUrl } = sanitizer;
  const tracks = readJson("assets/data/summit-tracks.json");
  const list = Array.isArray(tracks) ? tracks : Object.values(tracks).flat();
  let https = 0, bad = [];
  for (const t of list) {
    for (const f of ["record", "surveySource", "relationUrl", "context", "source"]) {
      if (t[f] == null) continue;
      if (safeUrl(t[f])) https++; else bad.push(f + ":" + String(t[f]).slice(0, 40));
    }
  }
  assert(bad.length === 0, "tracks lost links: " + bad.slice(0, 5).join(", "));
  const credits = readJson("assets/peaks/credits.json");
  let httpCredits = 0, rejected = [];
  for (const entry of Object.values(credits)) for (const f of ["source", "licenseUrl"]) {
    if (!entry[f]) continue;
    if (/^http:/.test(entry[f])) httpCredits++;
    if (!safeUrl(entry[f], true)) rejected.push(entry[f]);
  }
  assert(rejected.length === 0, "credits rejected: " + rejected.join(","));
  return { trackHttpsLinks: https, creditHttpLinks: httpCredits };
});

await check("AEG-01", "marker label: hostile OSM name is a text node, never markup", () => {
  const src = between(appSrc, "function writeSlotContent(", "function isRouteEndpointObj(");
  const button = { innerHTMLAssignments: [], dataset: {}, classList: { toggle() {} }, setAttribute() {}, title: "", childNodes: [], firstChild: null,
    set innerHTML(v) { this.innerHTMLAssignments.push(v); } };
  const nameSpan = { innerHTMLAssignments: [], childNodes: [], firstChild: null, set innerHTML(v) { this.innerHTMLAssignments.push(v); } };
  const iconSvg = { style: { display: "" } };
  const waterIcon = { hidden: true, childNodes: [], firstChild: null };
  const waterTextNode = { nodeValue: "" };
  const textNode = { nodeValue: "" };
  const hostile = `<img src=x onerror=alert(1)>"&<b>`;
  const ctx = {
    normLang: (l) => (l === true ? "en" : l || "ru"),
    ACTIVE_REGION: { featured: [] },
    displayTitleOf: () => hostile,
    localizeMarkerText: (t) => t,
    getMarkerLabelText: () => hostile,
    getMarkerEleText: () => "",
    caption: () => "",
    placeHeight: () => "",
    symbolGlyph: () => "≈",
    symbolSvgId: () => "",
    setTextNode: (el, txt) => { const n = { nodeType: 3, nodeValue: txt }; el.firstChild = n; el.childNodes = [n]; },
  };
  vm.runInNewContext(src + "\nthis.writeSlotContent = writeSlotContent;", ctx);
  const slot = { button, nameSpan, iconSvg, waterIcon, waterTextNode, textNode, lastPeakId: "", lastFeatured: false, lastCompact: false, lastAria: "", lastTitle: "", lastGlyph: "", lastText: "" };
  ctx.writeSlotContent(slot, { id: "osm:node/1", sourceType: "osm", label: hostile }, false, false, "k");
  eq(button.innerHTMLAssignments.length, 0);
  eq(nameSpan.innerHTMLAssignments.length, 0);
  eq(slot.textNode.nodeValue, hostile);
});

await check("AEG-01", "static: no catalog/OSM-derived string is concatenated into an HTML sink", () => {
  assert(!/"<h2>" \+ title/.test(appSrc), "title still concatenated into <h2>");
  assert(!/detail-subtitle">' \+ alts/.test(appSrc), "alternative names still concatenated");
  assert(!/"<span>" \+ labelText/.test(appSrc), "marker label still concatenated");
  assert(!/'<a href="'\+p\.(source|checkSource)/.test(appSrc), "p.source/p.checkSource still concatenated into href");
  assert(!/href="' \+ url \+ '"/.test(appSrc), "external() still concatenates raw url");
  assert(/replaceAll\('"', "&quot;"\)/.test(appSrc), "escapeHtml must escape quotes");
});

/* ---------- AEG-03: all-or-nothing reconciliation validation ---------- */
const REGION = { west: 76.5, east: 77.6, south: 42.75, north: 43.35 };
const validator = vm.runInNewContext(
  between(appSrc, "const UNIFIED_LIMITS =", "function applyUnifiedData(") + "\n({ validateUnifiedData })", { REGION, Object, Array, Number, Map, Set }
).validateUnifiedData;
const recRaw = readJson("data/reconciliation/atlas-reconciliation.json");
const ACTIVE_CARTO_PACK = readJson("data/cartographia/current.json").packId;
const catRaw = readJson(`data/cartographia/packs/${ACTIVE_CARTO_PACK}/catalog.json`);
/* `links`/`uncertain` hold objects with atlasId; `atlasOnly` is a list of bare Atlas ids. */
const atlasIds = new Set([
  ...[...recRaw.links, ...recRaw.uncertain].map((l) => l.atlasId),
  ...recRaw.atlasOnly.map((l) => (typeof l === "string" ? l : l.atlasId)),
]);
const byPeakId = new Map([...atlasIds].map((id) => [id, {}]));
const fresh = () => ({ rec: structuredClone(recRaw), cat: structuredClone(catRaw) });

await check("AEG-03", "real shipped reconciliation + catalog pass validation (149 atlas ids, 1168 OSM items)", () => {
  assert(atlasIds.size === 149, "atlas ids " + atlasIds.size);
  const { rec, cat } = fresh();
  /* OSM `ele` tags surface as numeric names.alt; the validator must accept that known numeric
     field while still rejecting non-text display names. */
  const numericAlt = cat.items.filter((it) => it.names && typeof it.names.alt === "number").length;
  assert(numericAlt > 0, "catalog has no numeric names.alt; compatibility branch untested");
  validator(rec, cat, byPeakId);
  validator(rec, null, byPeakId);
  validator(null, null, byPeakId);
  return { atlas: atlasIds.size, osm: cat.items.length, links: rec.links.length, numericAlt };
});

const mutations = {
  "unknown atlasId in link": (r) => { r.rec.links[0].atlasId = "does-not-exist"; },
  "atlasId linked twice": (r) => { r.rec.links[1].atlasId = r.rec.links[0].atlasId; },
  "adopted coord outside AOI": (r) => { const l = r.rec.links.find((x) => x.coordinatePolicy === "osm_verified"); l.coord.lat = 51.5; },
  "adopted coord NaN/null": (r) => { const l = r.rec.links.find((x) => x.coordinatePolicy === "osm_verified"); l.coord.lon = null; },
  "adopted coord missing": (r) => { const l = r.rec.links.find((x) => x.coordinatePolicy === "osm_verified"); delete l.coord; },
  "link to missing OSM object": (r) => { r.rec.links[0].osmFeatureId = "osm:node/0"; },
  "duplicate catalog feature_id": (r) => { r.cat.items[1].feature_id = r.cat.items[0].feature_id; },
  "catalog id collides with atlas id": (r) => { r.cat.items[0].feature_id = [...atlasIds][0]; },
  "anchor not integer": (r) => { r.cat.items[0].anchor_e7 = [1.5, 2.5]; },
  "anchor outside AOI": (r) => { r.cat.items[0].anchor_e7 = [1000000000, 500000000]; },
  "name not a string": (r) => { r.cat.items[0].names = { name: { x: 1 } }; },
  "name absurdly long": (r) => { r.cat.items[0].names = { name: "x".repeat(5000) }; },
  "ele_m impossible": (r) => { r.cat.items[0].ele_m = 123456; },
  "ele_m NaN-like string": (r) => { r.cat.items[0].ele_m = "9"; },
  "osm DEM value out of range": (r) => { const k = Object.keys(r.rec.osmDemElevations)[0]; r.rec.osmDemElevations[k] = -9999; },
  "osm DEM for unknown id": (r) => { r.rec.osmDemElevations["osm:node/0"] = 2000; },
  "atlas DEM for unknown id": (r) => { r.rec.atlasDemElevations["nope"] = 2000; },
  "distM negative": (r) => { r.rec.links[0].distM = -5; },
  "links not an array": (r) => { r.rec.links = {}; },
  "too many links": (r) => { r.rec.links = new Array(2000).fill(r.rec.links[0]); },
  "items too many": (r) => { r.cat.items = new Array(6000).fill(r.cat.items[0]); },
  "catalog without reconciliation": (r) => { r.rec = null; },
};
for (const [name, mutate] of Object.entries(mutations)) {
  await check("AEG-03", "rejected before any mutation: " + name, async () => {
    const r = fresh(); mutate(r);
    await rejects(() => validator(r.rec, r.cat, byPeakId), /unified data rejected/, name);
  });
}

await check("AEG-03", "validator is pure: input objects and Atlas ids are untouched after a rejection", () => {
  const r = fresh(); r.rec.links[0].atlasId = "does-not-exist";
  const before = JSON.stringify(r);
  try { validator(r.rec, r.cat, byPeakId); } catch { /* expected */ }
  eq(JSON.stringify(r), before, "validator mutated its input");
  assert(/validateUnifiedData\(reconciliation, osmCatalog, byPeakId\);\s*\/\* throws before any mutation \*\//.test(appSrc), "applyUnifiedData must validate first");
  const applyBody = between(appSrc, "function applyUnifiedData(", "window.__alatauAtlasBridge");
  assert(applyBody.indexOf("validateUnifiedData(") < applyBody.indexOf("p.alt = atlasDem"), "validation must precede first mutation");
});

/* ---------- AEG-03 / AEG-09: loader linkage in cartographia.js ---------- */
await check("AEG-03/09", "cartographia.js: strict schema, mandatory packId, digest-bound reconciliation", () => {
  const src = read("js/cartographia.js");
  const ctx = {};
  vm.runInNewContext(between(src, 'const RECONCILIATION_SCHEMA =', "async function sha256Hex") + "\nthis.f = isValidReconciliation; this.set = (v) => { expectedManifestSha = v; };", ctx);
  const good = { schema: "alatau-reconciliation/2", packId: "p1", generatedFrom: { packManifestSha256: "a".repeat(64) }, links: [], uncertain: [] };
  assert(ctx.f(good, "p1", "a".repeat(64)) === true, "valid table rejected");
  for (const [name, mut] of Object.entries({
    "schema prefix only": { schema: "alatau-reconciliation/" },
    "schema other version": { schema: "alatau-reconciliation/1" },
    "packId missing": { packId: undefined },
    "packId other": { packId: "p2" },
    "digest other": { generatedFrom: { packManifestSha256: "b".repeat(64) } },
    "digest missing": { generatedFrom: undefined },
    "links not array": { links: null },
  })) assert(ctx.f({ ...good, ...mut }, "p1", "a".repeat(64)) === false, "accepted: " + name);
  assert(ctx.f(good, "", "a".repeat(64)) === false && ctx.f(good, undefined, "a".repeat(64)) === false, "missing expected packId accepted");
});

/* ---------- AEG-16: weather ---------- */
const wxCoreSrc = between(appSrc, "/* AEGIS AEG-16 weather-core begin", "/* AEGIS AEG-16 weather-core end */");
const wx = vm.runInNewContext(wxCoreSrc + "\n({ wxNormalizeHourly, wxSerializeCache, wxParseCache, wxClean, WX_CACHE_VERSION })", {
  wxSiteKey: (s) => s.lat + "," + s.lon, Error, Math, Number, Array, JSON,
});
const site = { lat: 43.1, lon: 77.1 };
const hourly = (temps, rain) => ({ time: temps.map((_, i) => 1800000000 + i * 3600), temperature_2m: temps, precipitation_probability: rain || temps.map(() => 10) });

await check("AEG-16", "missing temperature survives save/restore as null, 0 and negatives stay numbers", () => {
  const saved = wx.wxSerializeCache([[site, hourly([null, 0, -2.2, 0.04, undefined])]], 1800000000000);
  const text = JSON.stringify(saved);
  const row = JSON.parse(text).entries[0][1];
  eq(row.temperature_2m, [null, 0, -2.2, 0, null], "serialized series");
  const parsed = wx.wxParseCache(text);
  assert(parsed && !parsed.legacy, "v2 cache parsed as legacy");
  eq(parsed.entries[0][1].temperature_2m, [null, 0, -2.2, 0, null], "restored series");
  assert(Object.is(parsed.entries[0][1].temperature_2m[1], 0), "real 0 °C must stay a number");
  eq(saved.version, 2);
});

await check("AEG-16", "invalid values (strings, NaN, impossible range) become null and are counted, not shown as numbers", () => {
  const h = wx.wxNormalizeHourly(hourly(["12", NaN, 500, -200, 7], [101, -1, "x", 50, null]));
  eq(h.temperature_2m, [null, null, null, null, 7]);
  eq(h.precipitation_probability, [null, null, null, 50, null]);
  /* 7 present-but-unusable values are rejected; the absent precipitation reading is counted
     separately as missing, so a provider gap is never conflated with a corrupt value. */
  eq([h.invalid, h.missing], [7, 1], "invalid/missing counts");
});

await check("AEG-16", "structurally invalid series are rejected (length mismatch, missing array, bad time)", async () => {
  for (const bad of [
    { time: [1, 2], temperature_2m: [1], precipitation_probability: [1, 2] },
    { time: [1], temperature_2m: [1] },
    { time: [NaN], temperature_2m: [1], precipitation_probability: [1] },
    { time: [], temperature_2m: [], precipitation_probability: [] },
    null,
  ]) await rejects(() => wx.wxNormalizeHourly(bad), /forecast/);
});

await check("AEG-16", "legacy (unversioned) cache: temperatures not trusted, precipitation kept, flagged", () => {
  const legacy = JSON.stringify({ savedAt: 1800000000000, entries: [["43.1,77.1", { time: [1800000000, 1800003600], temperature_2m: [0, 0], precipitation_probability: [5, 6] }]] });
  const p = wx.wxParseCache(legacy);
  assert(p.legacy === true, "not flagged legacy");
  eq(p.entries[0][1].temperature_2m, [null, null]);
  eq(p.entries[0][1].precipitation_probability, [5, 6]);
});

await check("AEG-16", "unsupported cache version, corrupt JSON and empty cache are refused", () => {
  assert(wx.wxParseCache(JSON.stringify({ version: 3, savedAt: 1, entries: [["k", hourly([1])]] })) === null, "future version accepted");
  assert(wx.wxParseCache("{not json") === null);
  assert(wx.wxParseCache(null) === null);
  assert(wx.wxParseCache(JSON.stringify({ version: 2, savedAt: "x", entries: [["k", hourly([1])]] })) === null);
  assert(wx.wxParseCache(JSON.stringify({ version: 2, savedAt: 1, entries: [["k", { time: [1], temperature_2m: [1] }]] })) === null, "entry without precipitation accepted");
});

await check("AEG-16", "render path: stale / legacy / missing states are distinguishable from 0 °C", () => {
  assert(/WX_STALE_MS/.test(appSrc) && /устарел/.test(appSrc), "stale marker missing");
  assert(/if\s*\(\s*!wxData\s*\|\|\s*wxLegacy/.test(appSrc) && /без температуры \(старый формат\)/.test(appSrc), "legacy temperature must not be rendered");
  assert(/Number\.isFinite\(/.test(appSrc), "missing temperature finite check missing");
  assert(!/Math\.round\(v\*10\)\/10\)/.test(between(appSrc, "function saveWeatherCache", "function cachedWeatherEntries")), "arithmetic rounding of raw values in save path");
});

/* ---------- Worker: AEG-04 / AEG-05 ---------- */
function makeWorker(fetchImpl, { fullCap } = {}) {
  let code = between(workerSrc, "const RANGE_TIMEOUT_MS", "function tileBoundsUV");
  const ctx = { ACTIVE_REGION: { dem: { nx1s: 2341, ny1s: 1369 } }, fetch: fetchImpl, pmtilesUrl: "https://t.example/base.pmtiles", fullArchiveBuf: null, AbortController, Uint8Array, Number, Error, String, Math, setTimeout, clearTimeout, MAX_FULL_ARCHIVE_BYTES: fullCap ?? 32 * 1024 * 1024 };
  vm.createContext(ctx);
  vm.runInContext(code.replace("const MAX_RANGE_BYTES", "var MAX_RANGE_BYTES") + "\nthis.fetchRange = fetchRange; this.reset = () => { fullArchiveBuf = null; };", ctx);
  return ctx;
}
const archive = new Uint8Array(4000).map((_, i) => i % 251);
const total = archive.length;
function rangeServer(mut = {}) {
  return async (_url, init) => {
    const m = /^bytes=(\d+)-(\d+)$/.exec(init.headers.Range);
    const start = Number(m[1]); const end = Math.min(Number(m[2]), total - 1);
    let body = archive.slice(start, end + 1);
    const headers = { "Content-Range": `bytes ${start}-${end}/${total}`, ...(mut.headers || {}) };
    if (mut.noContentRange) delete headers["Content-Range"];
    if (mut.body) body = mut.body(body);
    return new Response(body, { status: mut.status || 206, headers });
  };
}

await check("AEG-04", "worker accepts an exact 206 and returns exactly the requested bytes", async () => {
  const w = makeWorker(rangeServer());
  const got = await w.fetchRange(100, 50);
  eq(Array.from(got), Array.from(archive.slice(100, 150)));
  const tail = await w.fetchRange(3990, 100); // clamped by server at EOF, still consistent
  eq(tail.length, 10);
});
for (const [name, mut, re] of [
  ["Content-Range missing", { noContentRange: true }, /Content-Range/],
  ["Content-Range wrong start", { headers: { "Content-Range": `bytes 101-149/${total}` } }, /does not match/],
  ["Content-Range wrong unit", { headers: { "Content-Range": `items 100-149/${total}` } }, /Content-Range/],
  ["Content-Range larger than request", { headers: { "Content-Range": `bytes 100-200/${total}` } }, /does not match/],
  ["Content-Range total inconsistent", { headers: { "Content-Range": `bytes 100-149/120` } }, /inconsistent/],
  ["short body", { body: (b) => b.slice(0, b.length - 3) }, /does not match Content-Range/],
  ["long body (truncation attack)", { body: (b) => new Uint8Array([...b, 1, 2, 3, 4]) }, /exceeds/],
  ["server short without EOF", { headers: { "Content-Range": `bytes 100-139/${total}` }, body: (b) => b.slice(0, 40) }, /shorter than the requested/],
]) {
  await check("AEG-04", "worker rejects 206: " + name, async () => {
    const w = makeWorker(rangeServer(mut));
    await rejects(() => w.fetchRange(100, 50), re, name);
  });
}
await check("AEG-05", "worker bounds: absurd Range length / negative offsets refused before any fetch", async () => {
  let calls = 0;
  const w = makeWorker(async () => { calls++; return new Response("x"); });
  for (const [s, l] of [[0, 1e12], [-1, 10], [0, 0], [NaN, 5], [2 ** 60, 5]]) await rejects(() => w.fetchRange(s, l), /safe bounds/);
  eq(calls, 0, "fetch must not happen");
});
await check("AEG-05", "worker HTTP 200 fallback: Content-Length over cap rejected before reading the body", async () => {
  let pulled = 0;
  const stream = new ReadableStream({ pull(c) { pulled++; c.enqueue(new Uint8Array(1024)); } });
  const w = makeWorker(async () => new Response(stream, { status: 200, headers: { "Content-Length": "999999999" } }), { fullCap: 4096 });
  await rejects(() => w.fetchRange(0, 127), /exceeds/);
  assert(pulled <= 2, "body was consumed (" + pulled + " pulls)");
});
await check("AEG-05", "worker HTTP 200 fallback: unknown length is cut off mid-stream at the cap (infinite body)", async () => {
  let pulled = 0;
  const stream = new ReadableStream({ pull(c) { pulled++; c.enqueue(new Uint8Array(1024)); } });
  const w = makeWorker(async () => new Response(stream, { status: 200 }), { fullCap: 4096 });
  await rejects(() => w.fetchRange(0, 127), /exceeds/);
  assert(pulled < 50, "stream read far past the cap: " + pulled);
});
await check("AEG-04", "worker HTTP 200 fallback still works within the cap (compatibility)", async () => {
  const w = makeWorker(async () => new Response(archive, { status: 200 }));
  const got = await w.fetchRange(10, 20);
  eq(Array.from(got), Array.from(archive.slice(10, 30)));
  const again = await w.fetchRange(500, 5); // served from the in-memory archive, no new fetch
  eq(Array.from(again), Array.from(archive.slice(500, 505)));
});
await check("AEG-05", "worker read deadline aborts a stalled body", async () => {
  const code = between(workerSrc, "const RANGE_TIMEOUT_MS", "function tileBoundsUV").replace("const RANGE_TIMEOUT_MS = 30000", "const RANGE_TIMEOUT_MS = 80").replace("const MAX_RANGE_BYTES", "var MAX_RANGE_BYTES");
  const ctx = { ACTIVE_REGION: { dem: { nx1s: 2341, ny1s: 1369 } }, fetch: (_u, init) => new Promise((_, rej) => init.signal.addEventListener("abort", () => rej(new Error("aborted")))), pmtilesUrl: "x", fullArchiveBuf: null, AbortController, Uint8Array, Number, Error, String, Math, setTimeout, clearTimeout, MAX_FULL_ARCHIVE_BYTES: 1e6 };
  vm.createContext(ctx); vm.runInContext(code + "\nthis.fetchRange = fetchRange;", ctx);
  await rejects(() => ctx.fetchRange(0, 10), /aborted/);
});

/* ---------- Service worker harness ---------- */
const ORIGIN = "https://alatau.example.test";
const PACK = ACTIVE_CARTO_PACK;
const PACK_BASE = ORIGIN + "/data/cartographia/packs/" + PACK + "/";
const MIME = { ".html": "text/html; charset=utf-8", ".css": "text/css", ".js": "application/javascript", ".json": "application/json", ".webp": "image/webp", ".png": "image/png", ".gif": "image/gif", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".bin": "application/octet-stream", ".gz": "application/gzip", ".pmtiles": "application/vnd.pmtiles", ".txt": "text/plain" };

function createSw({ fetchImpl, putHook } = {}) {
  const store = new Map();
  const log = { fetches: [], puts: [] };
  const makeCache = (name) => {
    if (!store.has(name)) store.set(name, new Map());
    const map = store.get(name);
    return {
      async match(req) { const v = map.get(typeof req === "string" ? req : req.url); return v ? v.clone() : undefined; },
      async put(req, res) {
        const key = typeof req === "string" ? req : req.url;
        if (putHook) await putHook(name, key);
        const buf = await res.arrayBuffer();
        log.puts.push([name, key]);
        map.set(key, new Response(buf, { status: res.status, statusText: res.statusText, headers: res.headers }));
      },
      async delete(req) { return map.delete(typeof req === "string" ? req : req.url); },
      async keys() { return [...map.keys()].map((u) => new Request(u)); },
    };
  };
  const caches = { async open(n) { return makeCache(n); }, async delete(n) { return store.delete(n); }, async keys() { return [...store.keys()]; } };
  const listeners = new Map();
  const selfObj = { location: new URL(ORIGIN + "/sw.js"), addEventListener(t, f) { (listeners.get(t) || listeners.set(t, []).get(t)).push(f); }, skipWaiting: async () => {}, clients: { claim: async () => {}, matchAll: async () => [] } };
  const baseFetch = async (input, init) => {
    const req = typeof input === "string" ? new Request(input) : input;
    log.fetches.push(req.url);
    if (fetchImpl) { const r = await fetchImpl(req, init); if (r) return r; }
    const u = new URL(req.url);
    let rel = u.pathname.replace(/^\//, "") || "index.html";
    const abs = path.join(ROOT, rel);
    if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) return basic(new Response("nf", { status: 404 }));
    return basic(new Response(fs.readFileSync(abs), { status: 200, headers: { "Content-Type": MIME[path.extname(rel)] || "application/octet-stream" } }));
  };
  const ctx = { self: selfObj, caches, fetch: baseFetch, Request, Response, Headers, URL, TextDecoder, TextEncoder, AbortController, crypto: globalThis.crypto, setTimeout, clearTimeout, Uint8Array, ArrayBuffer, Promise, Number, String, Array, Object, JSON, Math, Date, Error, Set, Map };
  vm.createContext(ctx);
  vm.runInContext(swSrc, ctx);
  const dispatch = async (type, ev = {}) => { const waits = []; ev.waitUntil = (p) => waits.push(p); for (const f of listeners.get(type) || []) f(ev); await Promise.all(waits); };
  const rpc = (msg) => new Promise(async (resolve) => {
    const waits = [];
    const ev = { data: { ...msg, requestId: "r" + Math.random() }, source: { postMessage: resolve }, waitUntil: (p) => waits.push(p) };
    for (const f of listeners.get("message") || []) f(ev);
    await Promise.all(waits);
  });
  const fetchEvent = async (url, { headers = {}, mode } = {}) => {
    let respPromise = null; const waits = [];
    const req = new Request(url, { headers });
    if (mode) Object.defineProperty(req, "mode", { value: mode });
    const ev = { request: req, waitUntil: (p) => waits.push(p), respondWith: (p) => { respPromise = p; } };
    for (const f of listeners.get("fetch") || []) f(ev);
    const res = respPromise ? await respPromise : null;
    await Promise.allSettled(waits);
    return res;
  };
  return { store, log, dispatch, rpc, fetchEvent };
}
function basic(res) { Object.defineProperty(res, "type", { value: "basic" }); return res; }

const packFileUrl = (name) => PACK_BASE + name;
const packBytes = () => fs.readFileSync(path.join(ROOT, "data/cartographia/packs", PACK, "base.pmtiles"));
const ptrOf = async (sw) => { const c = sw.store.get("atlas-c2-v1-meta"); const r = c && c.get(ORIGIN + "/c2-pointer.json"); return r ? JSON.parse(await r.clone().text()) : null; };

/* AEG-06 */
await check("AEG-06", "re-installing the same pack builds a new generation, keeps the old one until commit, then removes it", async () => {
  const sw = createSw();
  const first = await sw.rpc({ type: "atlas:c2-download" });
  assert(first.ready === true && first.packId === PACK, JSON.stringify(first));
  const p1 = await ptrOf(sw);
  eq(p1.cache, "atlas-c2-v1-" + PACK);
  const second = await sw.rpc({ type: "atlas:c2-download" });
  assert(second.ready === true, JSON.stringify(second));
  const p2 = await ptrOf(sw);
  assert(p2.cache !== p1.cache && p2.cache.startsWith("atlas-c2-v1-" + PACK + "-r"), "no new generation: " + p2.cache);
  assert(!sw.store.has(p1.cache), "old generation not cleaned after commit");
  assert(sw.store.has(p2.cache), "new generation missing");
  const res = await sw.fetchEvent(packFileUrl("base.pmtiles"), { headers: { Range: "bytes=0-7" } });
  eq(res.status, 206);
});

await check("AEG-06", "quota failure while copying a re-install leaves the previously ready pack readable", async () => {
  let failing = false;
  const sw = createSw({ putHook: async (name) => { if (failing && /-r[0-9a-z]+$/.test(name)) throw new Error("QuotaExceededError"); } });
  await sw.rpc({ type: "atlas:c2-download" });
  const before = await ptrOf(sw);
  failing = true;
  const bad = await sw.rpc({ type: "atlas:c2-download" });
  failing = false;
  eq(bad.status, "error"); assert(/Quota/.test(bad.error), bad.error);
  const after = await ptrOf(sw);
  eq(after, before, "pointer moved despite failure");
  const st = await sw.rpc({ type: "atlas:c2-status" });
  assert(st.ready === true && st.packId === PACK, "previous pack not ready: " + JSON.stringify(st));
  const res = await sw.fetchEvent(packFileUrl("base.pmtiles"), { headers: { Range: "bytes=0-7" } });
  eq(res.status, 206);
  eq(new Uint8Array(await res.arrayBuffer()).length, 8);
  assert([...sw.store.keys()].every((k) => !/-r[0-9a-z]+$/.test(k)), "half-built generation left behind: " + [...sw.store.keys()]);
  assert(!sw.store.has("atlas-c2-v1-stage"), "stage left behind");
});

await check("AEG-06", "two concurrent install commands share one run; install + delete are serialized", async () => {
  const sw = createSw();
  const [a, b] = await Promise.all([sw.rpc({ type: "atlas:c2-download" }), sw.rpc({ type: "atlas:c2-download" })]);
  assert(a.ready && b.ready, "both must end ready");
  eq(sw.log.fetches.filter((u) => u.endsWith("base.pmtiles")).length, 1, "pack fetched more than once");
  const sw2 = createSw();
  const dl = sw2.rpc({ type: "atlas:c2-download" });
  const del = sw2.rpc({ type: "atlas:c2-delete" });
  const [d1, d2] = await Promise.all([dl, del]);
  assert(d1.ready === true, "download result: " + JSON.stringify(d1));
  assert(d2.ready === false && d2.status === "not-installed", "delete must run after download: " + JSON.stringify(d2));
  const left = [...sw2.store.keys()].filter((k) => k.startsWith("atlas-c2-v1-"));
  /* c2-status re-opens the (empty) meta cache to read a pointer, so that name may exist again;
     no generation, stage or pointer may survive the delete. */
  assert(left.every((k) => k === "atlas-c2-v1-meta"), "c2 caches left after serialized delete: " + left.join(","));
  assert((await ptrOf(sw2)) === null, "pointer survived delete");
  assert((await sw2.rpc({ type: "atlas:c2-status" })).status === "not-installed");
});

await check("AEG-06", "legacy pointer without `cache` field is still honoured", async () => {
  const sw = createSw();
  await sw.rpc({ type: "atlas:c2-download" });
  const meta = await (await sw.store.get("atlas-c2-v1-meta")).get(ORIGIN + "/c2-pointer.json").clone().json();
  const legacy = { packId: meta.packId, bytes: meta.bytes, verifiedAt: meta.verifiedAt };
  sw.store.get("atlas-c2-v1-meta").set(ORIGIN + "/c2-pointer.json", new Response(JSON.stringify(legacy)));
  const st = await sw.rpc({ type: "atlas:c2-status" });
  assert(st.ready === true, JSON.stringify(st));
});

/* AEG-09 / AEG-05 (C2) */
const curUrl = ORIGIN + "/data/cartographia/current.json";
const curBytes = fs.readFileSync(path.join(ROOT, "data/cartographia/current.json"));
await check("AEG-09", "C2 install refuses current.json without manifestSha256 (digest is mandatory)", async () => {
  const noDigest = { ...JSON.parse(curBytes.toString()) }; delete noDigest.manifestSha256;
  const sw = createSw({ fetchImpl: async (req) => req.url === curUrl ? basic(new Response(JSON.stringify(noDigest), { headers: { "Content-Type": "application/json" } })) : null });
  const res = await sw.rpc({ type: "atlas:c2-download" });
  eq(res.status, "error"); assert(/manifestSha256/.test(res.error), res.error);
});
await check("AEG-09", "C2 install refuses a manifest whose digest differs from current.json", async () => {
  const sw = createSw({ fetchImpl: async (req) => req.url === PACK_BASE + "manifest.json" ? basic(new Response(fs.readFileSync(path.join(ROOT, "data/cartographia/packs", PACK, "manifest.json")).toString().replace("g4-manifest", "g4-manifesx"), { headers: { "Content-Type": "application/json" } })) : null });
  const res = await sw.rpc({ type: "atlas:c2-download" });
  eq(res.status, "error"); assert(/SHA-256 mismatch/.test(res.error), res.error);
});

await check("AEG-05", "C2: body longer than declared is cut off at the declared size; pack not installed; old pack kept", async () => {
  let attack = false, cancelled = false;
  const sw = createSw({ fetchImpl: async (req) => {
    if (attack && req.url.endsWith("base.pmtiles")) {
      let n = 0;
      const body = new ReadableStream({ pull(c) { if (n++ > 400) return c.close(); c.enqueue(new Uint8Array(65536)); }, cancel() { cancelled = true; } });
      return basic(new Response(body, { status: 200 }));
    }
    return null;
  } });
  await sw.rpc({ type: "atlas:c2-download" });
  attack = true;
  const res = await sw.rpc({ type: "atlas:c2-download" });
  eq(res.status, "error"); assert(/exceeds size budget/.test(res.error), res.error);
  assert(cancelled, "network read was not cancelled");
  const st = await sw.rpc({ type: "atlas:c2-status" });
  assert(st.ready === true, "previous pack lost");
});
await check("AEG-05", "C2: oversized Content-Length rejected without reading the body", async () => {
  let pulled = 0;
  const sw = createSw({ fetchImpl: async (req) => {
    if (req.url.endsWith("base.pmtiles")) {
      const body = new ReadableStream({ pull(c) { pulled++; c.enqueue(new Uint8Array(1024)); } });
      return basic(new Response(body, { status: 200, headers: { "Content-Length": "900000000" } }));
    }
    return null;
  } });
  const res = await sw.rpc({ type: "atlas:c2-download" });
  eq(res.status, "error"); assert(/exceeds size budget/.test(res.error), res.error);
  assert(pulled <= 2, "body consumed: " + pulled);
});
await check("AEG-05", "core pack: manifest over budget (file count / total / duplicate) is refused", async () => {
  const real = JSON.parse(fs.readFileSync(path.join(ROOT, "assets-manifest.json"), "utf8"));
  const variants = {
    "too many files": { ...real, files: Array.from({ length: 600 }, (_, i) => ({ path: "assets/f" + i, bytes: 1, sha256: "a".repeat(64) })) },
    "total over budget": { ...real, files: real.files.map((f, i) => i === 0 ? { ...f, bytes: 30 * 1024 * 1024 } : { ...f, bytes: 30 * 1024 * 1024 }).slice(0, 5) },
    "duplicate path": { ...real, files: [real.files[0], real.files[0]] },
    "single file over budget": { ...real, files: [{ ...real.files[0], bytes: 64 * 1024 * 1024 }] },
  };
  for (const [name, manifest] of Object.entries(variants)) {
    const sw = createSw({ fetchImpl: async (req) => req.url.includes("assets-manifest.json") ? basic(new Response(JSON.stringify(manifest), { headers: { "Content-Type": "application/json" } })) : null });
    await sw.dispatch("install");
    await sw.dispatch("activate");
    const st = await sw.rpc({ type: "atlas:verify-offline" });
    assert(st.status === "error" && st.ready === false, name + ": " + JSON.stringify(st));
  }
});
await check("AEG-05", "core pack: resource longer than its manifest entry is aborted mid-stream", async () => {
  let cancelled = false;
  const sw = createSw({ fetchImpl: async (req) => {
    if (req.url.includes("/assets/heights.bin")) {
      const body = new ReadableStream({ pull(c) { c.enqueue(new Uint8Array(1 << 20)); }, cancel() { cancelled = true; } });
      return basic(new Response(body, { status: 200 }));
    }
    return null;
  } });
  await sw.dispatch("install"); await sw.dispatch("activate");
  const st = await sw.rpc({ type: "atlas:verify-offline" });
  assert(st.status === "error" && /size budget|heights\.bin/.test(st.error), JSON.stringify(st));
  assert(cancelled, "oversized body was not cancelled");
});
await check("AEG-05", "core pack: happy path unchanged (87-file pack verified, ready)", async () => {
  const sw = createSw();
  await sw.dispatch("install"); await sw.dispatch("activate");
  const st = await sw.rpc({ type: "atlas:verify-offline" });
  assert(st.ready === true && st.files === 87, JSON.stringify(st));
  return { files: st.files };
});

/* AEG-07 */
await check("AEG-07", "shell cache: only the canonical HTML document replaces the cached index", async () => {
  const marker = "<!--canonical-->";
  const sw = createSw({ fetchImpl: async (req) => {
    const u = new URL(req.url);
    if (u.pathname === "/other.json") return basic(new Response('{"x":1}', { headers: { "Content-Type": "application/json" } }));
    if (u.pathname === "/other.html") return basic(new Response("<html>other</html>", { headers: { "Content-Type": "text/html" } }));
    if (u.pathname === "/" && !u.search) return basic(new Response(marker + "<html>ok</html>", { headers: { "Content-Type": "text/html; charset=utf-8" } }));
    if (u.pathname === "/" && u.search) return basic(new Response("<html>query</html>", { headers: { "Content-Type": "text/html" } }));
    return null;
  } });
  await sw.dispatch("install");
  const shell = () => sw.store.get("atlas-shell-v" + BUILD).get(ORIGIN + "/index.html?v=" + BUILD).clone().text();
  const original = await shell();
  await sw.fetchEvent(ORIGIN + "/other.json", { mode: "navigate" });
  await sw.fetchEvent(ORIGIN + "/other.html", { mode: "navigate" });
  await sw.fetchEvent(ORIGIN + "/?utm=1", { mode: "navigate" });
  eq(await shell(), original, "non-canonical navigation replaced the shell");
  await sw.fetchEvent(ORIGIN + "/", { mode: "navigate" });
  assert((await shell()).startsWith(marker), "canonical navigation must refresh the shell");
});
await check("AEG-07", "shell cache: canonical URL with a non-HTML response is not cached", async () => {
  const sw = createSw({ fetchImpl: async (req) => new URL(req.url).pathname === "/" && !new URL(req.url).search && req.mode === "navigate" ? basic(new Response('{"oops":1}', { headers: { "Content-Type": "application/json" } })) : null });
  await sw.dispatch("install");
  const before = await sw.store.get("atlas-shell-v" + BUILD).get(ORIGIN + "/index.html?v=" + BUILD).clone().text();
  await sw.fetchEvent(ORIGIN + "/", { mode: "navigate" });
  eq(await sw.store.get("atlas-shell-v" + BUILD).get(ORIGIN + "/index.html?v=" + BUILD).clone().text(), before);
});
await check("AEG-07", "runtime cache: only declared static paths in canonical form are cached (no query variants / stray paths)", async () => {
  const sw = createSw({ fetchImpl: async (req) => {
    const u = new URL(req.url);
    if (u.pathname.startsWith("/zzz/") || u.pathname.startsWith("/assets/rt-") || u.pathname === "/data/internal.json" || u.pathname === "/random.json")
      return basic(new Response("data", { headers: { "Content-Type": "application/json" } }));
    return null;
  } });
  await sw.dispatch("install"); await sw.dispatch("activate");
  const cached = async (url) => { await sw.fetchEvent(url); return sw.log.puts.some(([, k]) => k === url); };
  assert(!(await cached(ORIGIN + "/random.json")), "stray root path cached");
  assert(!(await cached(ORIGIN + "/zzz/a.json")), "unknown dir cached");
  assert(!(await cached(ORIGIN + "/data/internal.json")), "data path cached by runtime handler");
  assert(!(await cached(ORIGIN + "/assets/rt-a.webp?foo=1")), "query variant cached");
  assert(!(await cached(ORIGIN + "/assets/rt-a.webp?v=14")), "wrong build variant cached");
  assert(await cached(ORIGIN + "/assets/rt-a.webp?v=" + BUILD), "canonical versioned asset must still be cached");
  assert(await cached(ORIGIN + "/assets/rt-b.webp"), "plain declared asset must still be cached");
});

/* AEG-14 */
await check("AEG-14", "offline Range: syntax checked before the archive body is read; exact 206/416 semantics", async () => {
  const sw = createSw();
  await sw.rpc({ type: "atlas:c2-download" });
  const url = packFileUrl("base.pmtiles");
  const total = packBytes().length;
  const r = async (h) => sw.fetchEvent(url, { headers: { Range: h } });
  const ok = await r("bytes=10-19");
  eq(ok.status, 206); eq(ok.headers.get("Content-Range"), `bytes 10-19/${total}`); eq(ok.headers.get("Content-Length"), "10");
  eq(Array.from(new Uint8Array(await ok.arrayBuffer())), Array.from(packBytes().subarray(10, 20)));
  const open = await r("bytes=" + (total - 5) + "-");
  eq(open.status, 206); eq(open.headers.get("Content-Range"), `bytes ${total - 5}-${total - 1}/${total}`);
  const clamp = await r("bytes=" + (total - 5) + "-" + (total + 1000));
  eq(clamp.headers.get("Content-Range"), `bytes ${total - 5}-${total - 1}/${total}`);
  for (const bad of ["bytes=abc", "bytes=5-2", "items=0-5", "bytes=0-5,10-20", "bytes=-5", "bytes=99999999999999999999-"]) {
    const res = await r(bad); eq(res.status, 416, bad);
  }
  const beyond = await r("bytes=" + total + "-" + (total + 5));
  eq(beyond.status, 416); eq(beyond.headers.get("Content-Range"), `bytes */${total}`);
  const whole = await sw.fetchEvent(url);
  eq(whole.status, 200);
  assert(/\.blob\(\)/.test(between(swSrc, "async function serveRangeFromCached", "\n}\n")), "Range path must slice a Blob");
  assert(!/arrayBuffer\(\)/.test(between(swSrc, "async function serveRangeFromCached", "\n}\n")), "Range path must not materialize an ArrayBuffer");
});

/* ---------- AEG-08 / AEG-10 / AEG-12: release artifact + privacy ---------- */
function copyPublicTree() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "aegis-src-"));
  for (const rel of ["index.html", "sw.js", "manifest.json", "assets-manifest.json", "_headers", "robots.txt", "sitemap.xml", "google70a669cc3868949c.html", "icon-192.png", "icon-512.png", "css", "js", "assets", "data"])
    fs.cpSync(path.join(ROOT, rel), path.join(tmp, rel), { recursive: true });
  return tmp;
}
const quiet = { log: () => {} };
const buildFails = (root, re, msg) => { let err = null; try { buildPublic({ root, out: path.join(root, "dist-x"), ...quiet }); } catch (e) { err = e; } assert(err && re.test(err.message), msg + ": " + (err ? err.message : "build succeeded")); };

await check("AEG-10", "new unlisted JS/CSS/data files stop the build (explicit allowlists)", () => {
  const tmp = copyPublicTree();
  try {
    buildPublic({ root: tmp, out: path.join(tmp, "dist-x"), ...quiet }); // baseline passes
    for (const [rel, re] of [
      ["js/internal-notes.js", /явного списка кода/],
      ["css/extra.css", /явного списка кода/],
      ["data/internal.json", /явного списка data/],
      ["data/notes.txt", /явного списка data/],
      ["data/cartographia/packs/old-pack/manifest.json", /явного списка data/],
      ["data/world/DRAFT.json", /явного списка data/],
    ]) {
      fs.mkdirSync(path.dirname(path.join(tmp, rel)), { recursive: true });
      fs.writeFileSync(path.join(tmp, rel), "{}");
      buildFails(tmp, re, rel);
      fs.rmSync(path.join(tmp, rel));
    }
    fs.rmSync(path.join(tmp, "data/cartographia/packs/old-pack"), { recursive: true, force: true });
    const draftInPack = `data/cartographia/packs/${ACTIVE_CARTO_PACK}/DRAFT.json`;
    fs.writeFileSync(path.join(tmp, draftInPack), "{}");
    buildPublic({ root: tmp, out: path.join(tmp, "dist-x"), ...quiet });
    assert(!fs.existsSync(path.join(tmp, "dist-x", draftInPack)), "unlisted file inside active pack leaked into dist");
    fs.rmSync(path.join(tmp, draftInPack));
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});
await check("AEG-10", "a missing listed file also stops the build", () => {
  const tmp = copyPublicTree();
  try { fs.rmSync(path.join(tmp, "js/support.js")); buildFails(tmp, /Отсутствует/, "missing js/support.js"); } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});
await check("AEG-09", "build stops when reconciliation is not bound to the pack manifest, or current.json lacks the digest", () => {
  const tmp = copyPublicTree();
  try {
    const recPath = path.join(tmp, "data/reconciliation/atlas-reconciliation.json");
    const rec = JSON.parse(fs.readFileSync(recPath, "utf8")); const orig = JSON.stringify(rec);
    rec.generatedFrom.packManifestSha256 = "0".repeat(64); fs.writeFileSync(recPath, JSON.stringify(rec)); buildFails(tmp, /packManifestSha256/, "digest mismatch");
    rec.generatedFrom.packManifestSha256 = recRaw.generatedFrom.packManifestSha256; rec.packId = "other"; fs.writeFileSync(recPath, JSON.stringify(rec)); buildFails(tmp, /packId/, "packId mismatch");
    const old = JSON.parse(orig); old.schema = "alatau-reconciliation/1"; fs.writeFileSync(recPath, JSON.stringify(old)); buildFails(tmp, /схема/, "schema");
    fs.writeFileSync(recPath, orig);
    const curPath = path.join(tmp, "data/cartographia/current.json"); const cur = JSON.parse(fs.readFileSync(curPath, "utf8"));
    delete cur.manifestSha256; fs.writeFileSync(curPath, JSON.stringify(cur)); buildFails(tmp, /manifestSha256 обязателен/, "digest optional");
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});
await check("AEG-11", "CSP header must match expected mode (default enforced) and carry inline script hash (drift stops the build)", () => {
  const cspMode = (process.env.AEGIS_CSP_MODE || "enforced").toLowerCase();
  const hstsMode = (process.env.AEGIS_HSTS_MODE || "present").toLowerCase();
  assert(cspMode === "report-only" || cspMode === "enforced", `invalid AEGIS_CSP_MODE: ${cspMode} (expected "report-only" or "enforced")`);
  assert(hstsMode === "absent" || hstsMode === "present", `invalid AEGIS_HSTS_MODE: ${hstsMode} (expected "absent" or "present")`);
  const tmp = copyPublicTree();
  try {
    const html = path.join(tmp, "index.html");
    fs.writeFileSync(html, fs.readFileSync(html, "utf8").replace("<script>", "<script>/*edited*/"));
    buildFails(tmp, /хеш inline-скрипта/, "inline drift");
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  const headers = read("_headers");
  assert(/Referrer-Policy:/.test(headers) && /Permissions-Policy:/.test(headers), "headers missing");
  const hasReportOnly = /^\s*Content-Security-Policy-Report-Only:/im.test(headers);
  const enforcedMatch = headers.match(/^\s*Content-Security-Policy:\s*(.+)$/im);
  const hasEnforced = Boolean(enforcedMatch);
  if (cspMode === "report-only") {
    assert(hasReportOnly, "report-only CSP header missing (set AEGIS_CSP_MODE=enforced for Stage 12 preview)");
    assert(!hasEnforced, "CSP must stay report-only until preview verification (set AEGIS_CSP_MODE=enforced for Stage 12 preview)");
    assert(!/report-(uri|to)/i.test(headers), "report-only CSP must not send reports to any endpoint");
  } else {
    assert(hasEnforced, "enforced Content-Security-Policy header missing (AEGIS_CSP_MODE=enforced)");
    assert(!hasReportOnly, "Content-Security-Policy-Report-Only must be removed once enforced CSP is active");
    assert(/frame-ancestors\s+'none'/i.test(enforcedMatch[1]), "enforced CSP must keep frame-ancestors 'none'");
    const connectSrcMatch = enforcedMatch[1].match(/connect-src\s+([^;]+)/i);
    assert(connectSrcMatch && /\bhttps:\/\/tiles\.openfreemap\.org\b/i.test(connectSrcMatch[1]), "enforced CSP connect-src must allow https://tiles.openfreemap.org");
    assert(!/\*/.test(connectSrcMatch[1]), "enforced CSP connect-src must not use wildcards");
  }
  // Enforceable protections that do not depend on CSP mode.
  assert(/X-Content-Type-Options:\s*nosniff/i.test(headers), "nosniff missing");
  assert(/X-Frame-Options:\s*DENY/i.test(headers), "frame denial missing");
  const hasHsts = /^\s*Strict-Transport-Security:/im.test(headers);
  if (hstsMode === "absent") {
    assert(!hasHsts, "HSTS must wait for verified HTTPS configuration (set AEGIS_HSTS_MODE=present for Stage 12 preview)");
  } else {
    assert(hasHsts, "Strict-Transport-Security header missing (AEGIS_HSTS_MODE=present)");
  }
  return { cspMode, hstsMode, hasReportOnly, hasEnforced, hasHsts };
});

await check("AEG-08", "ledger is deterministic and identifies the exact output bytes", () => {
  const a = fs.mkdtempSync(path.join(os.tmpdir(), "aegis-l1-")), b = fs.mkdtempSync(path.join(os.tmpdir(), "aegis-l2-"));
  try {
    const s1 = buildPublic({ root: ROOT, out: path.join(a, "dist"), ...quiet });
    const s2 = buildPublic({ root: ROOT, out: path.join(b, "dist"), ...quiet });
    eq(s1.ledgerSha256, s2.ledgerSha256);
    const expectedFiles = validateSource(ROOT).files;
    eq(s1.ledgerSha256, computeLedger(ROOT, expectedFiles).sha256);
    eq(s1.files, expectedFiles.length);
    assert(s1.files >= 400, "unexpectedly small public file count: " + s1.files);
    return { ledgerSha256: s1.ledgerSha256, files: s1.files };
  } finally { fs.rmSync(a, { recursive: true, force: true }); fs.rmSync(b, { recursive: true, force: true }); }
});
await check("AEG-08", "verifyDist: fresh build passes; stale JS, tampering after build, extra/missing files and a missing marker all fail", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "aegis-vd-"));
  try {
    const out = path.join(tmp, "dist");
    buildPublic({ root: ROOT, out, ...quiet });
    const ok = verifyDist({ root: ROOT, out });
    assert(ok.fresh && ok.problems.length === 0, JSON.stringify(ok.problems));
    // 1. stale file (the AEG-08 scenario): older JS bytes under the same build
    const target = path.join(out, "js/app.js"); const orig = fs.readFileSync(target);
    fs.writeFileSync(target, Buffer.concat([orig, Buffer.from("\n// stale\n")]));
    let v = verifyDist({ root: ROOT, out });
    assert(!v.fresh && v.problems.some((p) => /bytes differ: js\/app\.js/.test(p)) && v.problems.some((p) => /marker ledger mismatch/.test(p)), JSON.stringify(v.problems));
    fs.writeFileSync(target, orig);
    // 2. extra and missing files
    fs.writeFileSync(path.join(out, "assets/leak.txt"), "x");
    v = verifyDist({ root: ROOT, out }); assert(v.problems.some((p) => /unexpected in dist: assets\/leak\.txt/.test(p)));
    fs.rmSync(path.join(out, "assets/leak.txt"));
    fs.rmSync(path.join(out, "js/support.js"));
    v = verifyDist({ root: ROOT, out }); assert(v.problems.some((p) => /missing in dist: js\/support\.js/.test(p)));
    fs.copyFileSync(path.join(ROOT, "js/support.js"), path.join(out, "js/support.js"));
    // 3. marker removed: not provably produced by build-public
    fs.rmSync(out + ".build-public.json");
    v = verifyDist({ root: ROOT, out }); assert(!v.fresh && v.problems.some((p) => /marker/.test(p)), JSON.stringify(v.problems));
    // 4. nonexistent directory
    assert(!verifyDist({ root: ROOT, out: path.join(tmp, "nope") }).fresh);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

await check("AEG-12", "public set contains no docs/operations archives, no G2-B inventory, no e-mail-like strings, no local paths", () => {
  const files = validateSource(ROOT).files;
  assert(files.every((f) => !f.startsWith("docs/") && !f.startsWith("experiments/") && !f.includes("G2-B")), "internal path published");
  assert(files.filter((f) => /inventory/i.test(f)).every((f) => /^(?:regions\/[a-z0-9-]+\/)?data\/cartographia\/packs\/[^/]+\/inventory\.json$/.test(f)), "unexpected inventory file published");
  let emailLike = 0, localPaths = 0;
  const emailRe = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+\.[A-Za-z0-9.-]+/g;
  for (const f of files) {
    if (/\.(webp|png|woff2|bin|gz|pmtiles|pf1|pbf|jpg|jpeg|ico)$/i.test(f)) continue;
    const text = fs.readFileSync(path.join(ROOT, f), "utf8");
    emailLike += (text.match(emailRe) || []).length;
    localPaths += (text.match(/\/Users\/[A-Za-z0-9._-]+\//g) || []).length;
  }
  eq(emailLike, 0, "e-mail-like strings in public text");
  eq(localPaths, 0, "local absolute paths in public files");
  return { emailLikeStringsInPublicText: emailLike, localPaths }; // counts only, values are never printed
});

/* ---------- AEG-13 / AEG-15 ---------- */
await check("AEG-13", "build verifies recorded g2bExtractSha256 and warns whenever an extract digest is missing; pack builder refuses missing digest unless allowed", () => {
  const py = read("experiments/cartographia/g4/tools/build_pack.py");
  assert(/def require_input_digest/.test(py) && /--allow-missing-input-digest/.test(py), "pack builder guard missing");
  assert(/require_input_digest\(g3_meta\.get\("extractSha256"\)/.test(py), "guard not applied to provenance chain");
  const prov = readJson(`data/cartographia/packs/${ACTIVE_CARTO_PACK}/provenance.json`);
  const recorded = prov.g2bExtractSha256 || prov.chain?.g2bExtractSha256;
  assert(typeof recorded === "string" && /^[0-9a-f]{64}$/.test(recorded), "active pack missing g2bExtractSha256 digest");

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "aegis-w-"));
  const pubTmp = copyPublicTree();
  try {
    const sClean = buildPublic({ root: ROOT, out: path.join(tmp, "dist"), ...quiet });
    assert(!sClean.warnings.some((w) => /AEG-13/.test(w)), "unexpected AEG-13 warning when digest is recorded");

    const packDirTmp = path.join(pubTmp, "data/cartographia/packs", ACTIVE_CARTO_PACK);
    const pPath = path.join(packDirTmp, "provenance.json");
    const pMissing = JSON.parse(fs.readFileSync(pPath, "utf8"));
    pMissing.g2bExtractSha256 = null;
    if (pMissing.chain) pMissing.chain.g2bExtractSha256 = null;
    const pBuf = Buffer.from(JSON.stringify(pMissing, null, 2));
    fs.writeFileSync(pPath, pBuf);
    const manPath = path.join(packDirTmp, "manifest.json");
    const manObj = JSON.parse(fs.readFileSync(manPath, "utf8"));
    manObj.files["provenance.json"] = { bytes: pBuf.length, sha256: sha(pBuf) };
    const manBuf = Buffer.from(JSON.stringify(manObj, null, 2));
    fs.writeFileSync(manPath, manBuf);
    const manSha = sha(manBuf);
    for (const cPath of [path.join(packDirTmp, "current.json"), path.join(pubTmp, "data/cartographia/current.json")]) {
      const cObj = JSON.parse(fs.readFileSync(cPath, "utf8"));
      cObj.manifestSha256 = manSha;
      cObj.manifestBytes = manBuf.length;
      fs.writeFileSync(cPath, JSON.stringify(cObj, null, 2));
    }
    const rPath = path.join(pubTmp, "data/reconciliation/atlas-reconciliation.json");
    const rObj = JSON.parse(fs.readFileSync(rPath, "utf8"));
    rObj.generatedFrom.packManifestSha256 = manSha;
    fs.writeFileSync(rPath, JSON.stringify(rObj, null, 2));
    const sWarn = buildPublic({ root: pubTmp, out: path.join(tmp, "dist-miss"), ...quiet });
    assert(sWarn.warnings.some((w) => /AEG-13/.test(w)), "missing g2bExtractSha256 warning not surfaced");
    return { recorded, warnOnMissing: sWarn.warnings };
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
    fs.rmSync(pubTmp, { recursive: true, force: true });
  }
});
await check("AEG-15", "reconciliation builder refuses to execute fragments with process/module/eval primitives and bounds run time", () => {
  const src = read("scripts/build-reconciliation.mjs");
  assert(/AEG-15/.test(src) && /timeout: 5000/.test(src) && /forbidden/.test(src), "guard missing");
  const re = /\brequire\s*\(|\bimport\s*\(|\bprocess\b|\beval\s*\(|\bglobalThis\b|\bFunction\s*\(/;
  const appSnippet = between(appSrc, "const PEAKS = [", "const MAX_ZOOM = 48;") + between(appSrc, "const routeAudit = ", "const tracksByPeak = new Map();");
  assert(!re.test(appSnippet), "current fragment trips its own guard");
  for (const evil of ["process.exit(1)", "require('fs')", "import('x')", "eval('1')", "globalThis.x", "Function('return 1')"]) assert(re.test(evil), evil);
});

/* ---------- invariants preserved ---------- */
await check("INV", "architectural invariants unchanged: 1926 unified, 137 suppressed, 126 tracks (digest), verified Mountain First pack files", () => {
  eq(recRaw.generatedFrom.totalUnifiedCount, 1926);
  eq(recRaw.generatedFrom.stats.suppressedOsmDuplicatesCount, 137);
  const tracksBuf = fs.readFileSync(path.join(ROOT, "assets/data/summit-tracks.json"));
  eq(sha(tracksBuf), "15831018f90182bdaa61a05e325df3a8e9fbf86bfb564d18f226b1f3f9b496f1");
  const tracks = JSON.parse(tracksBuf.toString());
  eq((Array.isArray(tracks) ? tracks : Object.values(tracks).flat()).length, 126);
  const packDir = path.join(ROOT, "data/cartographia/packs", PACK);
  const man = JSON.parse(fs.readFileSync(path.join(packDir, "manifest.json"), "utf8"));
  let ok = 0;
  for (const [n, m] of Object.entries(man.files)) { const b = fs.readFileSync(path.join(packDir, n)); if (b.length === m.bytes && sha(b) === m.sha256) ok++; }
  ok += (sha(fs.readFileSync(path.join(packDir, "manifest.json"))) === JSON.parse(read("data/cartographia/current.json")).manifestSha256 ? 1 : 0);
  ok += fs.existsSync(path.join(packDir, "current.json")) ? 1 : 0;
  eq(ok, Object.keys(man.files).length + 2);
  assert(ok >= 10, "unexpectedly few pack files: " + ok);
});

const passed = results.filter((r) => r.pass).length;
const summary = { suite: "AEGIS Phase II targeted regression", generatedAt: new Date().toISOString(), node: process.version, total: results.length, passed, allPassed: passed === results.length, results };
fs.writeFileSync(path.join(EVIDENCE, "aegis-regression.json"), JSON.stringify(summary, null, 2));
console.log(JSON.stringify({ total: summary.total, passed, allPassed: summary.allPassed }));
process.exitCode = summary.allPassed ? 0 : 1;
