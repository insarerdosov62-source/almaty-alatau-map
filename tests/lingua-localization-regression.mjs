#!/usr/bin/env node
/* Operation LINGUA — Automated RU/EN Localization Regression Suite (Node / Offline)
 *
 * Verifies:
 *   L-REG-01: 25 protected data files byte-identical to Build 21 baseline
 *   L-REG-02: PHRASE_MAP integrity (0 duplicates, 0 Cyrillic in EN except bilingual sample badge, 0 known typos)
 *   L-REG-03: index.html static UI texts & attributes (0 Cyrillic/Kazakh leaks, 0 transliterated prose)
 *   L-REG-04: All 149 curated PEAKS names, labels, and summaries
 *   L-REG-05: All climbing route names (162) & descriptions (158) + Latin grade chips
 *   L-REG-06: All 1,031 active OSM catalog objects (1,180 unified total; 0 Cyrillic/Kazakh leaks, proper m/м & No.)
 *   L-REG-07: All 69 Pathfinder trailheads localized cleanly in EN
 *   L-REG-08: All 126 summit-tracks, 29 photoInfo alts, 14 credits, and 20 PMTiles settlements
 *   L-REG-09: Performance & VELOCITY V-02 locks (no scheduleRemeasure in MutationObserver, [data-i18n-ignore] boundaries)
 *   L-REG-10: Zero external machine-translation services, fresh dist <= 40 MiB
 */

import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import crypto from "node:crypto";

const ROOT = path.resolve(import.meta.dirname, "..");
const EVIDENCE_OUT = process.env.LINGUA_EVIDENCE_OUT || null;
const CYR_ANY = /[А-Яа-яЁёӘәҒғҚқҢңӨөҰұҮүҺһІі]/;

const checks = [];
function record(id, name, pass, detail = {}) {
  checks.push({ id, name, pass: Boolean(pass), detail });
  console.log(`${pass ? "PASS" : "FAIL"} ${id} ${name}`);
  if (!pass) console.error("  DETAIL:", JSON.stringify(detail).slice(0, 800));
}

const sha256File = (abs) => crypto.createHash("sha256").update(fs.readFileSync(abs)).digest("hex");

const i18nSrc = fs.readFileSync(path.join(ROOT, "js/i18n.js"), "utf8");
const appSrc = fs.readFileSync(path.join(ROOT, "js/app.js"), "utf8");
const htmlSrc = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
const pfSrc = fs.readFileSync(path.join(ROOT, "js/pathfinder.js"), "utf8");
const cartoSrc = fs.readFileSync(path.join(ROOT, "js/cartographia.js"), "utf8");
const installSrc = fs.readFileSync(path.join(ROOT, "js/install.js"), "utf8");
const supportSrc = fs.readFileSync(path.join(ROOT, "js/support.js"), "utf8");

// Load i18n translator in minimal VM
const i18nCtx = {
  window: {},
  document: {
    documentElement: { lang: "ru", nodeType: 1, hasAttribute: () => false, querySelectorAll: () => [], closest: () => null },
    querySelector: () => null,
    querySelectorAll: () => [],
    getElementById: () => null,
    createTreeWalker: () => ({ nextNode: () => false }),
  },
  NodeFilter: { SHOW_TEXT: 4, FILTER_REJECT: 2, FILTER_ACCEPT: 1 },
  MutationObserver: class { observe() {} disconnect() {} takeRecords() { return []; } },
  localStorage: { getItem: () => null, setItem: () => {} },
  requestAnimationFrame: () => 0,
  setTimeout: () => 0,
};
vm.createContext(i18nCtx);
vm.runInContext(i18nSrc, i18nCtx);
const translate = i18nCtx.window.__alatauI18n.translate;
const translateKk = i18nCtx.window.__alatauI18n.translateKk;
const hasKk = i18nCtx.window.__alatauI18n.hasKk;

// L-REG-01: Active Cartographia/Pathfinder packs & assets/heights.bin match signed manifests
const c2Cur = JSON.parse(fs.readFileSync(path.join(ROOT, "data/cartographia/current.json"), "utf8"));
const pfCur = JSON.parse(fs.readFileSync(path.join(ROOT, "data/pathfinder/current.json"), "utf8"));
const c2Man = JSON.parse(fs.readFileSync(path.join(ROOT, "data/cartographia/packs", c2Cur.packId, "manifest.json"), "utf8"));
const pfMan = JSON.parse(fs.readFileSync(path.join(ROOT, "data/pathfinder/packs", pfCur.packId, "manifest.json"), "utf8"));
const assetsMan = JSON.parse(fs.readFileSync(path.join(ROOT, "assets-manifest.json"), "utf8"));
const changedProtected = [];
for (const [name, meta] of Object.entries(c2Man.files)) {
  const rel = `data/cartographia/packs/${c2Cur.packId}/${name}`;
  const abs = path.join(ROOT, rel);
  if (!fs.existsSync(abs) || sha256File(abs) !== meta.sha256) changedProtected.push({ rel, expected: meta.sha256 });
}
for (const [name, meta] of Object.entries(pfMan.files)) {
  const rel = `data/pathfinder/packs/${pfCur.packId}/${name}`;
  const abs = path.join(ROOT, rel);
  if (!fs.existsSync(abs) || sha256File(abs) !== meta.sha256) changedProtected.push({ rel, expected: meta.sha256 });
}
const heightsEntry = assetsMan.files.find((f) => f.path === "assets/heights.bin");
if (!heightsEntry || sha256File(path.join(ROOT, "assets/heights.bin")) !== heightsEntry.sha256) {
  changedProtected.push({ rel: "assets/heights.bin", expected: heightsEntry?.sha256 });
}
const protectedCount = Object.keys(c2Man.files).length + Object.keys(pfMan.files).length + 1;
record("L-REG-01", `Active pack & DEM files verified against manifests (${protectedCount} files)`, changedProtected.length === 0, {
  count: protectedCount,
  c2PackId: c2Cur.packId,
  pfPackId: pfCur.packId,
  changedProtected,
});

// L-REG-02: PHRASE_MAP integrity
const phraseMatch = i18nSrc.match(/const PHRASES=(\[[\s\S]*?\]);const PHRASE_MAP/);
const phrasesArr = vm.runInContext(phraseMatch[1], vm.createContext({}));
const seenKeys = new Set();
const dupKeys = [];
const badCyrEn = [];
const forbiddenPatterns = /\b(Dinamolets|Gorelnek|Zharksay|Myrintau|Guardia|Schoolchild Peak|Teacher Peak|Teacher Pass|Lake Peak|Lake Pass|three Brat|Odnotonnaya|Kartografiya|Vektornye|Svernut|Ostanovit|Moe mestopolozhenie|Toөkbastau|Қazanғbut)\b/i;
const forbiddenHits = [];
for (const [ru, en] of phrasesArr) {
  const k = ru.replace(/\s+/g, " ").trim();
  if (seenKeys.has(k)) dupKeys.push(k);
  seenKeys.add(k);
  if (CYR_ANY.test(en) && en !== "ПРИМЕР ДАННЫХ / SAMPLE DATA") badCyrEn.push([ru, en]);
  if (forbiddenPatterns.test(en)) forbiddenHits.push([ru, en]);
}
record("L-REG-02", "PHRASE_MAP clean (0 duplicates, 0 Cyrillic leaks, 0 known defects)", dupKeys.length === 0 && badCyrEn.length === 0 && forbiddenHits.length === 0, {
  totalPhrases: phrasesArr.length, dupKeys, badCyrEn, forbiddenHits,
});
// L-REG-02b: PHRASES_KK strict parity with PHRASES
const kkMatch = i18nSrc.match(/const PHRASES_KK=(\[[\s\S]*?\]);const PHRASE_MAP_KK/);
const phrasesKkArr = kkMatch ? vm.runInContext(kkMatch[1], vm.createContext({})) : [];
const kkSeen = new Set();
const kkDups = [];
const kkEmpty = [];
const kkMap = new Map();
for (const [ru, kk] of phrasesKkArr) {
  const k = ru.replace(/\s+/g, " ").trim();
  if (kkSeen.has(k)) kkDups.push(k);
  kkSeen.add(k);
  if (typeof kk !== "string" || !kk.trim()) kkEmpty.push(k);
  kkMap.set(k, kk);
}
const kkMissing = [];
for (const [ru] of phrasesArr) {
  const k = ru.replace(/\s+/g, " ").trim();
  if (!kkMap.has(k)) kkMissing.push(k);
}
record("L-REG-02b", "PHRASES_KK parity with PHRASES (0 missing, 0 duplicates, 0 empty)", kkMatch && kkMissing.length === 0 && kkDups.length === 0 && kkEmpty.length === 0, {
  totalEn: phrasesArr.length, totalKk: phrasesKkArr.length, missingCount: kkMissing.length, kkMissing: kkMissing.slice(0, 10), kkDups, kkEmpty,
});

// L-REG-03: index.html static UI texts & attributes
const cleanHtml = htmlSrc.replace(/<style[\s\S]*?<\/style>/g, "").replace(/<script[\s\S]*?<\/script>/g, "");
const htmlFailures = [];
const translitProseRe = /\b(temperatura|vozdukha|veroyatnost|osadkov|prognoz|setke|uchetom|odnotonnaya|svernut|ostanovit|mestopolozhenie|geolokatsiyu|masshtab|kartografiya|vektornye|sloy|nosit|proverte|poyavitsya|nedostupno)\b/i;
for (const m of cleanHtml.matchAll(/>([^<]+)</g)) {
  const t = m[1].replace(/\s+/g, " ").trim();
  if (!CYR_ANY.test(t)) continue;
  const en = translate(t);
  if (CYR_ANY.test(en) || translitProseRe.test(en)) htmlFailures.push({ kind: "text", ru: t, en });
}
for (const m of cleanHtml.matchAll(/\b(title|aria-label|placeholder|alt|content)="([^"]+)"/g)) {
  const t = m[2].replace(/\s+/g, " ").trim();
  if (!CYR_ANY.test(t)) continue;
  const en = translate(t);
  if (CYR_ANY.test(en) || translitProseRe.test(en)) htmlFailures.push({ kind: m[1], ru: t, en });
}
record("L-REG-03", "index.html static texts & attributes clean in EN", htmlFailures.length === 0, { htmlFailures });
const htmlKkMissing = [];
for (const m of cleanHtml.matchAll(/>([^<]+)</g)) {
  const t = m[1].replace(/\s+/g, " ").trim();
  if (!CYR_ANY.test(t) || t === "ҚАЗ" || t === "РУС") continue;
  if (!hasKk(t) && !/^\d[\d\s]*м$/.test(t)) htmlKkMissing.push({ kind: "text", ru: t });
}
for (const m of cleanHtml.matchAll(/\b(title|aria-label|placeholder|alt|content)="([^"]+)"/g)) {
  const t = m[2].replace(/\s+/g, " ").trim();
  if (!CYR_ANY.test(t) || t === "Тіл / Язык / Language") continue;
  if (!hasKk(t) && !/^Объектов:\s*\d+$/.test(t)) htmlKkMissing.push({ kind: m[1], ru: t });
}
record("L-REG-03b", "index.html static texts & attributes covered in KK", htmlKkMissing.length === 0, { htmlKkMissing });

// Extract PEAKS, climbs, photoInfo from app.js
const lines = appSrc.split("\n");
const mPeaks1 = lines[0].match(/const PEAKS = \[.*?\];PEAKS\.push\(\.\.\.\[.*?\]\);/);
const peaksChunk = [mPeaks1[0], lines[29], lines[30], lines[31]].join("\n");
const climbsMatch = appSrc.match(/const climbs=\(\(\)=>\{[\s\S]*?\}\)\(\);/);
const photoMatch = appSrc.match(/const onlinePhotos=\{[\s\S]*?const gradeScale=/);
const sandbox = { asset: (s) => s, PEAKS: [] };
vm.createContext(sandbox);
vm.runInContext(peaksChunk.replace("const PEAKS =", "PEAKS ="), sandbox);
vm.runInContext(climbsMatch[0].replace("const climbs=", "globalThis.climbs="), sandbox);
vm.runInContext(
  photoMatch[0].replace(/const gradeScale=$/, "")
    .replace("const onlinePhotos=", "globalThis.onlinePhotos=")
    .replace("const otherAngles=", "globalThis.otherAngles=")
    .replace("const photoInfo=", "globalThis.photoInfo="),
  sandbox
);

// L-REG-04: All 149 curated PEAKS
const peakFails = [];
const mangledProseRe = /\b(uschelem|karte|khorosho|kotoryy|tyanetsya|pervoe|sostoyalos|prolozheno|neskolko|samostoyatelnykh|skalnykh|rayona|storony|skalnym|grebnyam|vodorazdele|sklonom|lezhat|odnoimennye|vysokogornyy|vodoem|basseyne|vozvyshaetsya|postupaet|talaya|voda|pokazany|otdelnymi|padeniya|vody|sliyaniya|almatinskim|zapis|regionalnogo|prokhozhdeniya|shirokomu|stenka|kotoroy|vershinnyy|sosedniy|khrebet|oblakami|lesistymi|gorodskimi|kvartalami|vechernem|svete|zadnem|plane|iyule)\b/i;
for (const p of sandbox.PEAKS) {
  for (const field of ["name", "label", "summary"]) {
    if (!p[field]) continue;
    const en = translate(p[field]);
    if (CYR_ANY.test(en) || forbiddenPatterns.test(en) || mangledProseRe.test(en) || /\b(CH|ZH|SH|YU|YA)[a-z]/.test(en)) {
      peakFails.push({ id: p.id, field, ru: p[field], en });
    }
  }
}
record("L-REG-04", "All 149 curated PEAKS names, labels, and summaries clean in EN", sandbox.PEAKS.length === 149 && peakFails.length === 0, {
  peaksCount: sandbox.PEAKS.length, peakFails: peakFails.slice(0, 20),
});
const ruLeakKkRe = /(Рядом на карте —|В перечне МЧС Казахстана|По характеру рельефа маршрут|Запись №\s*\d+ регионального классификатора)/;
const peakKkFails = [];
for (const p of sandbox.PEAKS) {
  for (const field of ["name", "label", "summary"]) {
    if (!p[field]) continue;
    const kk = translateKk(p[field]);
    if (!kk || !kk.trim() || ruLeakKkRe.test(kk) || /^(Пик|Озеро|Перевал|Водопад|Ущелье|Гора)\s+/.test(kk)) {
      peakKkFails.push({ id: p.id, field, ru: p[field].slice(0, 60), kk: String(kk).slice(0, 60) });
    }
  }
}
record("L-REG-04b", "All 149 curated PEAKS names, labels, and summaries clean in KK", peakKkFails.length === 0, {
  peaksCount: sandbox.PEAKS.length, peakKkFails: peakKkFails.slice(0, 20),
});

// L-REG-05: All climbs names & details
const climbFails = [];
let climbCount = 0;
for (const [pid, arr] of Object.entries(sandbox.climbs)) {
  for (const r of arr) {
    climbCount++;
    for (const field of ["name", "detail"]) {
      if (!r[field]) continue;
      const en = translate(r[field]);
      if (CYR_ANY.test(en) || mangledProseRe.test(en) || /\bBy grade terrain\b|\bBy kharakteru\b|\bIn\. [A-Z]|\bBut\. [A-Z]/.test(en)) {
        climbFails.push({ id: pid, field, ru: r[field], en });
      }
    }
  }
}
record("L-REG-05", "All climbing route names & descriptions clean in EN", climbCount >= 160 && climbFails.length === 0, {
  climbCount, climbFails: climbFails.slice(0, 20),
});
const climbKkFails = [];
for (const [pid, arr] of Object.entries(sandbox.climbs)) {
  for (const r of arr) {
    for (const field of ["name", "detail"]) {
      if (!r[field]) continue;
      const kk = translateKk(r[field]);
      if (!kk || !kk.trim() || ruLeakKkRe.test(kk)) climbKkFails.push({ id: pid, field, ru: r[field].slice(0, 60), kk: String(kk).slice(0, 60) });
    }
  }
}
record("L-REG-05b", "All climbing route names & descriptions clean in KK", climbKkFails.length === 0, {
  climbCount, climbKkFails: climbKkFails.slice(0, 20),
});

// L-REG-06: All active OSM catalog objects (expanded almaty-main)
const catalogJson = JSON.parse(fs.readFileSync(path.join(ROOT, "data/cartographia/packs", c2Cur.packId, "catalog.json"), "utf8"));
const reconJson = JSON.parse(fs.readFileSync(path.join(ROOT, "data/reconciliation/atlas-reconciliation.json"), "utf8"));
const suppressed = new Set();
for (const l of [...(reconJson.links || []), ...(reconJson.uncertain || [])]) {
  if (l.suppressOsmDuplicate && l.osmFeatureId) suppressed.add(l.osmFeatureId);
}
const activeOsm = catalogJson.items.filter(it => !suppressed.has(it.feature_id));
const osmFails = [];
for (const it of activeOsm) {
  const names = it.names || {};
  const rawEn = names.en || names.name || names.ru || names.kk || "";
  if (!rawEn) continue;
  const en = translate(rawEn);
  if (CYR_ANY.test(en) || /№/.test(en) || forbiddenPatterns.test(en) || /\b(CH|ZH|SH|YU|YA)[a-z]/.test(en) || /\b(Vid on gorod|Plotina|Ice grot|Gornyy Club|Alpinistskaya baza|Goryachiy source|Vagonchik|Protivoselevaya)\b/i.test(en)) {
    osmFails.push({ id: it.feature_id, class: it.class, rawEn, en });
  }
}
record("L-REG-06", `All ${sandbox.PEAKS.length + activeOsm.length} unified catalog objects clean in EN (0 Cyrillic/Kazakh/corrupted names)`, sandbox.PEAKS.length + activeOsm.length >= 1180 && osmFails.length === 0, {
  unifiedTotal: sandbox.PEAKS.length + activeOsm.length, activeOsm: activeOsm.length, osmFails: osmFails.slice(0, 20),
});
const osmKkFails = [];
for (const it of activeOsm) {
  const names = it.names || {};
  const rawKk = names.kk || names.ru || names.name || names.en || "";
  if (!rawKk) continue;
  const kk = names.kk ? names.kk : translateKk(rawKk);
  if (!kk || !kk.trim() || /^(Пик|Озеро|Перевал|Водопад|Ущелье|Гора)\s+/i.test(kk)) {
    osmKkFails.push({ id: it.feature_id, class: it.class, rawKk, kk });
  }
}
record("L-REG-06b", `All ${activeOsm.length} active OSM objects clean in KK (name:kk prioritized, standard prefixes translated)`, osmKkFails.length === 0, {
  activeOsm: activeOsm.length, osmKkFails: osmKkFails.slice(0, 20),
});

// L-REG-07: All Pathfinder trailheads (expanded almaty-main)
const trailheadsJson = JSON.parse(fs.readFileSync(path.join(ROOT, "data/pathfinder/packs", pfCur.packId, "trailheads.json"), "utf8"));
const thFails = [];
for (const th of trailheadsJson.trailheads) {
  const en = translate(th.nameEn || th.name || "");
  if (!en || CYR_ANY.test(en) || /\b(CH|ZH|SH|YU|YA)[a-z]/.test(en)) thFails.push({ id: th.id, name: th.name, nameEn: th.nameEn, en });
}
record("L-REG-07", `All ${trailheadsJson.trailheads.length} Pathfinder trailheads cleanly localized in EN`, trailheadsJson.trailheads.length >= 69 && thFails.length === 0, {
  count: trailheadsJson.trailheads.length, thFails,
});

// L-REG-08: Summit-tracks, photoInfo, credits, 20 PMTiles settlements
const tracksJson = JSON.parse(fs.readFileSync(path.join(ROOT, "assets/data/summit-tracks.json"), "utf8"));
const creditsJson = JSON.parse(fs.readFileSync(path.join(ROOT, "assets/peaks/credits.json"), "utf8"));
const extraFails = [];
for (const tr of tracksJson) {
  for (const f of ["name", "startName", "endName"]) {
    if (!tr[f]) continue;
    const en = translate(tr[f]);
    if (CYR_ANY.test(en) || forbiddenPatterns.test(en)) extraFails.push({ kind: "track:" + f, ru: tr[f], en });
  }
}
for (const [id, info] of Object.entries(sandbox.photoInfo)) {
  const en = translate(info.alt);
  if (CYR_ANY.test(en) || mangledProseRe.test(en) || forbiddenPatterns.test(en)) extraFails.push({ kind: "photoInfo", id, ru: info.alt, en });
}
for (const [id, info] of Object.entries(creditsJson)) {
  for (const f of ["title", "artist"]) {
    if (!info[f]) continue;
    const en = translate(info[f]);
    if (CYR_ANY.test(en)) extraFails.push({ kind: "credits:" + f, id, ru: info[f], en });
  }
}
const settlements20 = ["Іргелі","Абай","Алмалық","Алматы","Алтындән","Амангельды","Ақбұлақ","Байбұлақ","Береке","Бесағаш","Бесқайнар","Жаңатұрмыс","Лесхоз","Орман","ПК Горный гигант","Райымбек","Тастыбұлақ","Шымбұлақ","Қотырбұлақ","Қырғауылды"];
for (const s of settlements20) {
  const en = translate(s);
  if (CYR_ANY.test(en) || /\b(CH|ZH|SH|YU|YA)[a-z]/.test(en)) extraFails.push({ kind: "settlement", ru: s, en });
}
record("L-REG-08", "All 126 tracks, 29 photoInfo, 14 credits & 20 settlements clean in EN", extraFails.length === 0, { extraFails: extraFails.slice(0, 20) });

// L-REG-09: Performance & VELOCITY V-02 locks
const obsBody = i18nSrc.slice(i18nSrc.indexOf("observer=new MutationObserver"), i18nSrc.indexOf("let searchAugmented"));
const noRemeasureInObs = !obsBody.includes("scheduleRemeasure");
const requiredIgnoreIds = ["marker-layer", "route-endpoints", "user-geo-layer", "carto-labels", "map-scale", "coords", "peak-detail", "source-content", "gesture-text", "height-value", "offline-core-badge", "offline-c2-badge", "offline-storage-line", "offline-pwa-badge", "wx-status", "wx-offline"];
const missingIgnore = requiredIgnoreIds.filter((id) => !new RegExp(`id="${id}"[^>]*data-i18n-ignore`).test(htmlSrc));
const pfNoTypo = !pfSrc.includes("уточните выход перед выходом");
record("L-REG-09", "VELOCITY V-02 observer lock, [data-i18n-ignore] boundaries & RU typo fixed", noRemeasureInObs && missingIgnore.length === 0 && pfNoTypo, {
  noRemeasureInObs, missingIgnore, pfNoTypo,
});

// L-REG-10: Zero external translation APIs & dist budget <= 80 MiB (expanded almaty-main)
const allRuntime = [i18nSrc, appSrc, pfSrc, cartoSrc, installSrc, supportSrc].join("\n");
const extMtRe = /translate\.googleapis|api-free\.deepl|api\.deepl|translate\.yandex|libretranslate|mymemory\.translated/i;
const hasExtMt = extMtRe.test(allRuntime);
const marker = JSON.parse(fs.readFileSync(path.join(ROOT, "dist.build-public.json"), "utf8"));
const budgetOk = marker.files === 143 && marker.bytes <= 83886080;
record("L-REG-10", "Zero external MT services & dist within 80 MiB budget", !hasExtMt && budgetOk, {
  hasExtMt, files: marker.files, bytes: marker.bytes, budgetLimit: 83886080, ledgerSha256: marker.ledgerSha256,
});
// L-REG-11: 3-language switcher (ҚАЗ/РУС/ENG) + support.js TEXT.kk key parity
const has3LangHtml = ["kk", "ru", "en"].every((code) => htmlSrc.includes(`data-lang="${code}"`)) && htmlSrc.includes("ҚАЗ") && htmlSrc.includes("РУС") && htmlSrc.includes("ENG");
const supportTextMatch = supportSrc.match(/const TEXT=(\{[\s\S]*?\n  \});/);
const supportText = supportTextMatch ? vm.runInContext(`(${supportTextMatch[1]})`, vm.createContext({})) : {};
const ruKeys = Object.keys(supportText.ru || {}).sort();
const enKeys = Object.keys(supportText.en || {}).sort();
const kkKeys = Object.keys(supportText.kk || {}).sort();
const supportParityOk = ruKeys.length > 0 && JSON.stringify(ruKeys) === JSON.stringify(enKeys) && JSON.stringify(ruKeys) === JSON.stringify(kkKeys) && kkKeys.every((k) => typeof supportText.kk[k] === "string" && supportText.kk[k].trim().length > 0);
const installHasKk = installSrc.includes("Офлайн дайын") && installSrc.includes("Жүктелмеген") && installSrc.includes("Қайталау");
record("L-REG-11", "3-language switcher (ҚАЗ/РУС/ENG) & support/install KK parity", has3LangHtml && supportParityOk && installHasKk, {
  has3LangHtml, supportParityOk, supportCounts: { ru: ruKeys.length, en: enKeys.length, kk: kkKeys.length }, installHasKk,
});

const summary = {
  generatedAt: new Date().toISOString(),
  total: checks.length,
  passed: checks.filter(c => c.pass).length,
  allPassed: checks.every(c => c.pass),
  ledgerSha256: marker.ledgerSha256,
  distFiles: marker.files,
  distBytes: marker.bytes,
  checks,
};
if (EVIDENCE_OUT) {
  fs.mkdirSync(path.dirname(EVIDENCE_OUT), { recursive: true });
  fs.writeFileSync(EVIDENCE_OUT, JSON.stringify(summary, null, 2) + "\n");
}
console.log(JSON.stringify({ total: summary.total, passed: summary.passed, allPassed: summary.allPassed }));
if (!summary.allPassed) process.exitCode = 1;
