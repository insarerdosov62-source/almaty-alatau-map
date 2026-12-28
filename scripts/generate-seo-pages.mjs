#!/usr/bin/env node
/*
 * Deterministic static SEO page generator for Alatau Atlas.
 *
 * Generates:
 *   - places/index.html                     (catalog hub for all 5 regions & curated places)
 *   - places/region/<region-id>/index.html  (regional landing pages)
 *   - places/<slug>/index.html              (curated high-intent mountain/lake/pass pages)
 *   - sitemap.xml                           (root + /places/ + region + place URLs)
 *
 * Pure Node built-ins, zero external dependencies.
 */
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(SCRIPT_DIR, "..");
const PLACES_DIR = path.join(ROOT, "places");

function detectSiteOrigin() {
  const robotsPath = path.join(ROOT, "robots.txt");
  if (fs.existsSync(robotsPath)) {
    const txt = fs.readFileSync(robotsPath, "utf8");
    const m = txt.match(/Sitemap:\s*(https?:\/\/[^/\s]+)/i);
    if (m) return m[1];
  }
  const smPath = path.join(ROOT, "sitemap.xml");
  if (fs.existsSync(smPath)) {
    const txt = fs.readFileSync(smPath, "utf8");
    const m = txt.match(/<loc>(https?:\/\/[^/<]+)/i);
    if (m) return m[1];
  }
  throw new Error("Could not detect site origin from robots.txt or sitemap.xml");
}

function detectSitemapHeader() {
  const smPath = path.join(ROOT, "sitemap.xml");
  if (fs.existsSync(smPath)) {
    const txt = fs.readFileSync(smPath, "utf8");
    const m = txt.match(/<urlset\s+[^>]+>/i);
    if (m) return m[0];
  }
  return "<urlset>";
}

const SITE_URL = detectSiteOrigin();

// Curated slug & Russian search-alias overrides for high-intent Almaty queries
const ALMATY_OVERRIDES = {
  "big-almaty": {
    slug: "bap",
    aliases: ["БАП", "Большой Алматинский пик", "Пик Большой Алматинский"],
    titleExtra: "Большой Алматинский пик (БАП)",
  },
  bao: {
    slug: "bao",
    aliases: ["БАО", "Большое Алматинское озеро"],
    titleExtra: "Большое Алматинское озеро (БАО)",
  },
  talgar: { slug: "talgar", aliases: ["Пик Талгар", "Талгар 4979"] },
  nursultan: { slug: "nursultan", aliases: ["Пик Нурсултан", "Пик Комсомола"] },
  furmanov: { slug: "furmanov", aliases: ["Пик Фурманова", "Фурмановка"] },
  pioneer: { slug: "pioneer", aliases: ["Пик Пионер", "Пионер 4031"] },
  manshuk: { slug: "manshuk", aliases: ["Пик Маншук Маметовой", "Маншук Маметова"] },
  falls: { slug: "butakovka-waterfall", aliases: ["Бутаковский водопад", "Нижний Бутаковский водопад"] },
  ayusai: { slug: "ayusai", aliases: ["Визит-центр Аюсай", "Ущелье Аюсай"] },
  "kz-75": { slug: "uchitel", aliases: ["Пик Учитель", "Учитель 4045"] },
  "kz-78": { slug: "panfilovtsev", aliases: ["Пик Героев-панфиловцев", "Панфиловцев"] },
  "kz-45": { slug: "talgarsky-pass", aliases: ["Талгарский перевал", "Перевал Талгарский большой"] },
  "kz-46": { slug: "molodezhny", aliases: ["Пик Молодёжный", "Молодёжный 4147"] },
  "kz-54": { slug: "kumbel", aliases: ["Пик Кумбель", "Кумбель 3280"] },
  "kz-55": { slug: "tri-brata", aliases: ["Пик Три Брата", "Три Брата Алматы"] },
  "kz-65": { slug: "shymbulachka", aliases: ["Пик Шымбулачка", "Шымбулачка 3450"] },
  "kz-108": { slug: "lokomotiv", aliases: ["Пик Локомотив", "Локомотив 4182"] },
  "kz-166": { slug: "dzhusaly-kezen", aliases: ["Перевал Джусалы-Кезень", "Космостанция"] },
  koktobe: { slug: "kok-tobe", aliases: ["Гора Кок-Тобе", "Кок-Тобе Алматы"] },
  medeu: { slug: "medeu", aliases: ["Медеу", "Урочище Медеу"] },
  sov: { slug: "sovetov", aliases: ["Пик Советов", "Советов 4240"] },
  pogreb: { slug: "pogrebetsky", aliases: ["Пик Погребецкого", "Погребецкого 4231"] },
  titovlake: { slug: "titov-lake", aliases: ["Озеро Титова", "Озеро Титова Алматы"] },
  yunnat: { slug: "yunnatskoye-lake", aliases: ["Юннатское озеро"] },
  "gn-1517992": { slug: "tuyuksu-peak", aliases: ["Пик Туюксу", "Туюксу 4218"] },
  "gn-1526968": { slug: "abay-peak", aliases: ["Пик Абая", "Пик Абая Алматы"] },
  "gn-12163987": { slug: "molodaya-gvardiya", aliases: ["Пик Молодая гвардия", "Молодая гвардия 4394"] },
  "gn-13609144": { slug: "tuyuksu-pass", aliases: ["Перевал Туюксу", "Перевал Туюксу 4100"] },
  shkolnik: { slug: "shkolnik", aliases: ["Пик Школьник", "Школьник 3800"] },
};

// Iconic landmarks from the 4 additional regions (coordinates verified from regions/*/catalog.json)
const REGIONAL_LANDMARKS = [
  {
    slug: "kaindy",
    regionId: "kolsay-kaindy",
    featureId: "osm:way/60961015",
    name: "Озеро Каинды",
    titleExtra: "Озеро Каинды (Қайыңды)",
    aliases: ["Каинды", "Қайыңды", "Озеро Каинды", "Затопленный лес Каинды"],
    kind: "Озеро",
    alt: 1667,
    summary:
      "Высокогорное озеро в хребте Кунгей Алатау, образовавшееся после Кеминского землетрясения 1911 года. Известно затопленным хвойным лесом тянь-шаньских елей, стволы которых поднимаются прямо из бирюзовой воды.",
  },
  {
    slug: "kolsay-1",
    regionId: "kolsay-kaindy",
    featureId: "osm:way/117881869",
    name: "Озеро Кольсай №1",
    titleExtra: "Озеро Кольсай №1 (Нижний Кольсай)",
    aliases: ["Кольсай", "Кольсай 1", "Нижний Кольсай", "Көлсай"],
    kind: "Озеро",
    alt: 1818,
    summary:
      "Нижнее и самое доступное озеро каскада Кольсайских озёр в национальном парке Көлсай көлдері. От берега Нижнего Кольсая начинается популярная пешая тропа к Среднему (Кольсай №2) и Верхнему Кольсаю.",
  },
  {
    slug: "kolsay-2",
    regionId: "kolsay-kaindy",
    featureId: "osm:way/237179072",
    name: "Озеро Кольсай №2",
    titleExtra: "Озеро Кольсай №2 (Средний Кольсай)",
    aliases: ["Кольсай 2", "Средний Кольсай", "Көлсай 2"],
    kind: "Озеро",
    alt: 2252,
    summary:
      "Самое крупное из трёх Кольсайских озёр. Сюда ведёт живописная горная тропа длиной около 8 км от Нижнего Кольсая через хвойный лес и альпийские луга Кунгей Алатау.",
  },
  {
    slug: "kolsay-3",
    regionId: "kolsay-kaindy",
    featureId: "osm:way/391771355",
    name: "Верхний Кольсай",
    titleExtra: "Верхний Кольсай (Кольсай №3)",
    aliases: ["Кольсай 3", "Верхний Кольсай"],
    kind: "Озеро",
    alt: 2850,
    summary:
      "Самое высокое озеро Кольсайского каскада у границы с Кыргызстаном. Расположено в зоне альпийских лугов и скальных гребней Кунгей Алатау, выше границы леса.",
  },
  {
    slug: "khan-tengri",
    regionId: "khan-tengri",
    featureId: "osm:node/2117690354",
    name: "Пик Хан-Тенгри",
    titleExtra: "Пик Хан-Тенгри (7010 м)",
    aliases: ["Хан-Тенгри", "Хан Тәңірі", "Пик Хан-Тенгри"],
    kind: "Вершина",
    alt: 7010,
    summary:
      "Знаменитая мраморная пирамида Центрального Тянь-Шаня и высшая точка Казахстана. Поднимается между Северным и Южным ледниками Иныльчек на стыке границ Казахстана, Кыргызстана и Китая.",
  },
  {
    slug: "pobeda",
    regionId: "khan-tengri",
    featureId: "osm:node/274275911",
    name: "Пик Победы",
    titleExtra: "Пик Победы (Жеңіс, 7439 м)",
    aliases: ["Пик Победы", "Жеңіс шыңы", "Дженгиш Чокусу"],
    kind: "Вершина",
    alt: 7439,
    summary:
      "Высочайшая вершина Тянь-Шаня и самый северный семитысячник планеты. Массивный гребень Победы возвышается над ледником Южный Иныльчек напротив пика Хан-Тенгри.",
  },
  {
    slug: "besbakan",
    regionId: "jungar-main",
    featureId: "osm:node/2117714106",
    name: "Пик Бесбакан",
    titleExtra: "Пик Бесбакан (Семёнова-Тянь-Шанского, 4622 м)",
    aliases: ["Бесбакан", "Пик Семёнова-Тянь-Шанского", "Джунгарский Алатау"],
    kind: "Вершина",
    alt: 4622,
    summary:
      "Высшая точка Джунгарского Алатау (Жетісу Алатауы). Мощный оледенелый массив в верховьях ущелья Кора и ледников центрального хребта.",
  },
  {
    slug: "baskol",
    regionId: "jungar-main",
    featureId: "osm:way/1188909700",
    name: "Озеро Басколь",
    titleExtra: "Озеро Басколь (Джунгарский Алатау)",
    aliases: ["Басколь", "Озеро Басколь", "Джунгарский Алатау озёра"],
    kind: "Озеро",
    alt: null,
    summary:
      "Высокогорное моренное озеро в центральной части Джунгарского Алатау, окружённое ледниками и скальными гребнями.",
  },
  {
    slug: "zhasylkol-turgen",
    regionId: "almaty-east",
    featureId: "osm:way/314808878",
    name: "Озеро Жасылколь",
    titleExtra: "Озеро Жасылколь (Восточный Заилийский Алатау)",
    aliases: ["Жасылколь", "Восточный Заилийский Алатау", "Иссык Тургень"],
    kind: "Озеро",
    alt: null,
    summary:
      "Горное озеро в восточной части Заилийского Алатау в районе Иссыкского и Тургеньского ущелий.",
  },
  {
    slug: "semyonov-tyan-shanskiy",
    regionId: "ala-archa",
    featureId: "osm:node/3345999243",
    name: "Пик Семёнова-Тян-Шанского",
    titleExtra: "Пик Семёнова-Тян-Шанского (Ала-Арча, 4895 м)",
    aliases: ["Пик Семёнова-Тян-Шанского", "Ала-Арча", "Кыргызский хребет"],
    kind: "Вершина",
    alt: 4895,
    summary:
      "Высшая точка Кыргызского хребта и национального парка Ала-Арча рядом с Бишкеком. Возвышается над верховьями ледника Ак-Сай.",
  },
  {
    slug: "korona-peak",
    regionId: "ala-archa",
    featureId: "osm:node/3346060521",
    name: "Пик Корона",
    titleExtra: "Пик Корона (Ала-Арча, 4860 м)",
    aliases: ["Пик Корона", "Корона 4860", "Ала-Арча"],
    kind: "Вершина",
    alt: 4860,
    summary:
      "Знаменитый шестибашенный гранитный массив над ледником Ак-Сай в национальном парке Ала-Арча. Один из самых узнаваемых силуэтов Кыргызского хребта.",
  },
  {
    slug: "free-korea",
    regionId: "ala-archa",
    featureId: "osm:node/3346060493",
    name: "Пик Свободная Корея",
    titleExtra: "Пик Свободная Корея (Ала-Арча, 4777 м)",
    aliases: ["Пик Свободная Корея", "Свободная Корея", "Ала-Арча"],
    kind: "Вершина",
    alt: 4777,
    summary:
      "Легендарная альпинистская вершина ущелья Ак-Сай с отвесной северной стеной. Классика высотно-технического альпинизма в Кыргызском хребте.",
  },
  {
    slug: "ratsek-hut",
    regionId: "ala-archa",
    featureId: "osm:way/151374159",
    name: "Хижина Рацека",
    titleExtra: "Хижина Рацека (Ала-Арча, 3386 м)",
    aliases: ["Хижина Рацека", "Рацека", "Ала-Арча", "Ак-Сай"],
    kind: "Приют",
    alt: 3386,
    summary:
      "Базовый горный приют в ущелье Ак-Сай на пути к пикам Учитель, Корона, Свободная Корея и Семёнова-Тян-Шанского. Популярный однодневный трек из альплагеря Ала-Арча.",
  },
];

function escHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function safeJsonLd(obj) {
  return JSON.stringify(obj).replace(/</g, "\\u003c");
}

function buildSmartTitle(candidates, maxLen = 65) {
  for (const c of candidates) {
    if (c && c.length <= maxLen) return c;
  }
  const fallback = candidates[candidates.length - 1] || "";
  return fallback.length <= maxLen ? fallback : fallback.slice(0, maxLen - 1).replace(/\s+\S*$/, "") + "…";
}

function buildSmartMetaDesc(prefix, summary, tail, maxLen = 160) {
  const cleanSummary = String(summary || "").replace(/\s+/g, " ").trim();
  const sentences = cleanSummary.match(/[^.!?]+[.!?]+/g) || (cleanSummary ? [cleanSummary] : []);
  const firstSentence = (sentences[0] || "").trim();
  const full = [prefix, cleanSummary, tail].filter(Boolean).join(" ");
  if (full.length <= maxLen) return full;

  const withFirstAndTail = [prefix, firstSentence, tail].filter(Boolean).join(" ");
  if (firstSentence && withFirstAndTail.length <= maxLen) return withFirstAndTail;

  const withFirst = [prefix, firstSentence].filter(Boolean).join(" ");
  if (firstSentence && withFirst.length <= maxLen) return withFirst;

  const firstAndTail = [firstSentence, tail].filter(Boolean).join(" ");
  if (firstSentence && firstAndTail.length <= maxLen) return firstAndTail;

  if (firstSentence && firstSentence.length <= maxLen) return firstSentence;

  const base = [prefix, cleanSummary].filter(Boolean).join(" ");
  if (base.length <= maxLen) return base;
  return base.slice(0, maxLen - 1).replace(/\s+\S*$/, "").replace(/[,:;.\s-]+$/, "") + "…";
}

function schemaTypesForKind(kind) {
  const k = String(kind || "").toLowerCase();
  if (k.includes("вершин") || k.includes("гора") || k.includes("пик")) return ["TouristAttraction", "Mountain"];
  if (k.includes("озер")) return ["TouristAttraction", "BodyOfWater"];
  if (k.includes("водопад")) return ["TouristAttraction", "Waterfall"];
  return "TouristAttraction";
}

function haversineKm(lat1, lon1, lat2, lon2) {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function trackLengthKm(coords) {
  if (!Array.isArray(coords) || coords.length < 2) return null;
  let total = 0;
  for (let i = 1; i < coords.length; i++) {
    const [lon1, lat1] = coords[i - 1];
    const [lon2, lat2] = coords[i];
    if (Number.isFinite(lat1) && Number.isFinite(lon1) && Number.isFinite(lat2) && Number.isFinite(lon2)) {
      total += haversineKm(lat1, lon1, lat2, lon2);
    }
  }
  return total > 0 ? total : null;
}

function extractBracket(src, startIdx) {
  let d = 0;
  let inStr = false;
  let q = "";
  let esc = false;
  for (let j = startIdx; j < src.length; j++) {
    const ch = src[j];
    if (inStr) {
      if (esc) {
        esc = false;
        continue;
      }
      if (ch === "\\") {
        esc = true;
        continue;
      }
      if (ch === q) inStr = false;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") {
      inStr = true;
      q = ch;
      continue;
    }
    if (ch === "[") d++;
    else if (ch === "]") {
      d--;
      if (d === 0) return src.slice(startIdx, j + 1);
    }
  }
  return null;
}

function loadPeaksFromApp() {
  const appTxt = fs.readFileSync(path.join(ROOT, "js/app.js"), "utf8");
  const all = [];
  const initIdx = appTxt.indexOf("const PEAKS =");
  if (initIdx >= 0) {
    const arr = vm.runInNewContext(extractBracket(appTxt, appTxt.indexOf("[", initIdx)));
    all.push(...arr);
  }
  for (const m of appTxt.matchAll(/PEAKS\.push\(\.\.\.\[/g)) {
    const arr = vm.runInNewContext(extractBracket(appTxt, m.index + "PEAKS.push(...".length));
    all.push(...arr);
  }
  return all;
}

function loadRegionRegistry() {
  const code = fs.readFileSync(path.join(ROOT, "js/region-registry.js"), "utf8");
  const sandbox = { module: { exports: {} }, exports: {} };
  vm.runInNewContext(code, sandbox);
  return sandbox.module.exports;
}

function loadRegionCatalogIndex(regionId) {
  const curPath = path.join(ROOT, "regions", regionId, "data/cartographia/current.json");
  if (!fs.existsSync(curPath)) return new Map();
  const cur = JSON.parse(fs.readFileSync(curPath, "utf8"));
  const catPath = path.join(ROOT, "regions", regionId, "data/cartographia/packs", cur.packId, "catalog.json");
  if (!fs.existsSync(catPath)) return new Map();
  const cat = JSON.parse(fs.readFileSync(catPath, "utf8"));
  const map = new Map();
  for (const item of cat.items || []) {
    if (item && item.feature_id) map.set(item.feature_id, item);
  }
  return map;
}

function brandMarkSvg() {
  return `<svg width="26" height="22" viewBox="0 0 46 38" fill="none" aria-hidden="true"><path d="m2.3 30.5 14.8-24L23.3 17l3.3-5.4 13 21.2H4.6" stroke="#f28d57" stroke-width="3.2" stroke-linecap="square" stroke-linejoin="round"/><path d="m10.3 25.6 6.8-10.9 10.8 17.6m-7.4-12.2 2.8-3.1m4.6 15.3 4.1-6.6" stroke="#f28d57" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
}

function baseStyles() {
  return `
:root{
  --bg:#151c19;
  --surface:#1b241f;
  --surface-2:#232e28;
  --border:#344038;
  --border-strong:#526358;
  --ink:#f3f5ef;
  --muted:#a6b5a9;
  --accent:#f1925b;
  --accent-hover:#ffb282;
  --accent-ink:#1f1813;
  --accent-soft:rgba(241,146,91,.13);
  --accent-border:rgba(241,146,91,.42);
  --ready:#6fd89a;
}
*{box-sizing:border-box}
html,body{margin:0;padding:0;background-color:var(--bg);background-image:radial-gradient(ellipse at 50% 0%,#26322b 0%,#151c19 52%,#111714 100%);background-attachment:fixed;color:var(--ink);font-family:Inter,-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;line-height:1.55;-webkit-font-smoothing:antialiased;min-height:100%}
a{color:inherit}
.topbar{position:sticky;top:0;z-index:10;background:rgba(19,25,22,.88);-webkit-backdrop-filter:blur(14px);backdrop-filter:blur(14px);border-bottom:1px solid var(--border)}
.topbar-in{max-width:1040px;margin:0 auto;padding:11px 20px;display:flex;align-items:center;gap:14px;flex-wrap:wrap}
.brand{display:inline-flex;align-items:center;gap:8px;text-decoration:none;font-weight:680;letter-spacing:-.02em;font-size:15px;color:var(--ink);white-space:nowrap}
.brand span{color:var(--muted);font-weight:500}
.crumbs{font-size:13px;color:var(--muted);display:flex;flex-wrap:wrap;gap:6px;align-items:center;min-width:0}
.crumbs a{color:var(--muted);text-decoration:none}
.crumbs a:hover{color:var(--ink)}
.top-cta{margin-left:auto;display:inline-flex;align-items:center;gap:6px;min-height:34px;padding:0 13px;border-radius:999px;border:1px solid var(--border-strong);background:var(--surface-2);color:var(--ink);font-size:13px;font-weight:600;text-decoration:none;white-space:nowrap;transition:background .14s ease,border-color .14s ease}
.top-cta:hover{background:#2d3b34;border-color:var(--accent-border);color:#fff}
.wrap{max-width:1040px;margin:0 auto;padding:28px 20px 60px}
.pill{display:inline-flex;align-items:center;gap:6px;padding:4px 11px;border-radius:999px;font-size:12px;font-weight:620;letter-spacing:.03em;text-transform:uppercase;background:var(--accent-soft);color:#ffc59f;border:1px solid var(--accent-border);margin-bottom:12px}
.pill::before{content:"";width:6px;height:6px;border-radius:50%;background:var(--accent);flex:0 0 auto}
h1{margin:0 0 12px;font-size:clamp(28px,4.8vw,44px);line-height:1.1;letter-spacing:-.035em;font-weight:660}
.lead{font-size:16px;color:#d6e0d7;margin:0 0 22px;max-width:68ch;line-height:1.6}
.cta-row{display:flex;flex-wrap:wrap;gap:10px;margin:0 0 28px}
.btn-primary{display:inline-flex;align-items:center;justify-content:center;gap:8px;min-height:44px;padding:0 20px;border-radius:9px;background:var(--accent);color:var(--accent-ink);font-weight:660;font-size:14.5px;text-decoration:none;border:1px solid var(--accent);transition:background .14s ease,border-color .14s ease}
.btn-primary:hover{background:var(--accent-hover);border-color:var(--accent-hover)}
.btn-secondary{display:inline-flex;align-items:center;justify-content:center;gap:8px;min-height:44px;padding:0 18px;border-radius:9px;background:var(--surface);color:var(--ink);border:1px solid var(--border-strong);font-weight:600;font-size:14px;text-decoration:none;transition:background .14s ease,border-color .14s ease}
.btn-secondary:hover{background:var(--surface-2);border-color:#6d8073;color:#fff}
.hero{position:relative;border-radius:14px;overflow:hidden;border:1px solid var(--border);background:var(--surface);margin:0 0 24px;box-shadow:0 16px 40px rgba(0,0,0,.35)}
.hero img{width:100%;height:380px;object-fit:cover;display:block}
.hero-credit{position:absolute;right:10px;bottom:10px;background:rgba(15,21,18,.82);-webkit-backdrop-filter:blur(8px);backdrop-filter:blur(8px);border:1px solid rgba(255,255,255,.12);padding:4px 10px;border-radius:999px;font-size:11.5px;color:var(--muted)}
.hero-credit a{color:var(--ink);text-decoration:none}
.stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:10px;margin:0 0 30px}
.stat{background:var(--surface);border:1px solid var(--border);border-radius:12px;padding:14px 16px}
.stat-k{font-size:11.5px;text-transform:uppercase;letter-spacing:.06em;color:var(--muted);margin-bottom:4px}
.stat-v{font-size:17px;font-weight:660;letter-spacing:-.01em}
section{margin:0 0 34px}
h2{font-size:20px;margin:0 0 14px;letter-spacing:-.02em;font-weight:650;display:flex;align-items:baseline;flex-wrap:wrap;gap:8px}
.h2-sub{color:var(--muted);font-weight:460;font-size:14px}
.region-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(290px,1fr));gap:12px}
.reg-card{display:flex;flex-direction:column;gap:8px;padding:14px 16px;border-radius:12px;border:1px solid var(--border);background:var(--surface);transition:border-color .14s ease,background .14s ease}
.reg-card:hover{border-color:var(--border-strong);background:#202a24}
.reg-head{display:flex;align-items:flex-start;justify-content:space-between;gap:10px}
.reg-title{margin:0;font-size:16px;font-weight:650;line-height:1.25}
.reg-title a{text-decoration:none}
.reg-range{font-size:12.5px;color:var(--muted);margin-top:2px}
.reg-badge{display:inline-flex;align-items:center;gap:5px;padding:2px 8px;border-radius:999px;font-size:11.5px;font-weight:600;border:1px solid rgba(111,216,154,.38);background:rgba(111,216,154,.1);color:#9be8ba;white-space:nowrap}
.reg-badge::before{content:"";width:6px;height:6px;border-radius:50%;background:var(--ready)}
.reg-meta{display:flex;flex-wrap:wrap;gap:6px 12px;font-size:12.5px;color:#b8c6bb}
.reg-actions{display:flex;gap:8px;margin-top:4px}
.reg-btn{flex:1 1 auto;display:inline-flex;align-items:center;justify-content:center;min-height:34px;padding:0 11px;border-radius:8px;border:1px solid var(--border-strong);background:var(--surface-2);color:var(--ink);font-size:12.5px;font-weight:600;text-decoration:none}
.reg-btn:hover{background:#2d3a33;border-color:#6a7c70;color:#fff}
.reg-btn.is-3d{flex:0 0 auto;background:var(--accent-soft);border-color:var(--accent-border);color:#ffd2b3}
.reg-btn.is-3d:hover{background:var(--accent);border-color:var(--accent);color:var(--accent-ink)}
.card-list{display:grid;gap:10px}
.route-card{background:var(--surface);border:1px solid var(--border);border-radius:12px;padding:14px 16px;display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap}
.route-name{font-weight:620;font-size:15px}
.route-meta{font-size:13px;color:var(--muted)}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(225px,1fr));gap:12px}
.place-card{display:flex;flex-direction:column;background:var(--surface);border:1px solid var(--border);border-radius:12px;overflow:hidden;text-decoration:none;transition:border-color .14s ease,background .14s ease}
.place-card:hover{border-color:var(--accent-border);background:#202a24}
.place-card img{width:100%;height:136px;object-fit:cover;display:block;background:var(--surface-2)}
.place-card-ph{width:100%;height:88px;background:linear-gradient(145deg,#202c25,#161e1a);display:grid;place-items:center;border-bottom:1px solid var(--border)}
.place-card-body{padding:12px 14px;display:flex;flex-direction:column;gap:4px}
.place-card-title{font-weight:640;font-size:14.5px;line-height:1.3}
.place-card-meta{font-size:12.5px;color:var(--muted)}
.near-list{display:grid;grid-template-columns:repeat(auto-fill,minmax(210px,1fr));gap:10px}
.near-card{background:var(--surface);border:1px solid var(--border);border-radius:12px;padding:12px 14px;text-decoration:none;display:block;transition:border-color .14s ease,background .14s ease}
.near-card:hover{border-color:var(--accent-border);background:#202a24}
.near-title{font-weight:620;font-size:14px;margin-bottom:3px}
.near-meta{font-size:12px;color:var(--muted)}
footer{margin-top:46px;padding-top:18px;border-top:1px solid var(--border);font-size:13px;color:var(--muted);display:flex;justify-content:space-between;flex-wrap:wrap;gap:10px}
footer a{color:#c9d6cb;text-decoration:none}
footer a:hover{color:var(--ink)}
@media (max-width:640px){
  .topbar-in{padding:10px 14px;gap:8px}
  .top-cta{min-height:32px;padding:0 11px;font-size:12.5px}
  .wrap{padding:20px 14px 46px}
  .hero img{height:230px}
  .cta-row{flex-direction:column;align-items:stretch}
  .btn-primary,.btn-secondary{width:100%}
}
`.trim();
}

function renderPlacePage(place, nearby, regionsMap) {
  const region = regionsMap[place.regionId];
  const regionTitle = region?.meta?.ru?.title || "Горы Алматы";
  const regionRange = region?.meta?.ru?.range || "Заилийский Алатау";
  const url = `${SITE_URL}/places/${place.slug}/`;
  const heading = place.titleExtra || place.name;
  const altPart = place.alt && !heading.includes(`${place.alt} м`) ? `, ${place.alt} м` : "";
  const pageTitle = buildSmartTitle([
    `${heading}${altPart} — 3D-карта и маршруты | Alatau Atlas`,
    `${heading}${altPart} — 3D-карта | Alatau Atlas`,
    `${place.name}${altPart} — 3D-карта | Alatau Atlas`,
    `${place.name}${altPart} | Alatau Atlas`,
  ]);
  const descBase = place.summary || `${heading} на интерактивной 3D-карте Alatau Atlas.`;
  const metaDesc = buildSmartMetaDesc(
    `${heading}${altPart} (${regionRange}).`,
    descBase,
    "3D-карта, маршруты и координаты в Alatau Atlas."
  );
  const ogImage = place.photo ? `${SITE_URL}/assets/peaks/${place.photo}` : `${SITE_URL}/icon-512.png`;
  const keywords = [heading, ...(place.aliases || []), regionTitle, regionRange, "3D карта гор Алматы", "Alatau Atlas"].join(", ");

  const placeSchema = {
    "@type": schemaTypesForKind(place.kind),
    name: heading,
    ...(place.aliases && place.aliases.length ? { alternateName: place.aliases } : {}),
    description: descBase,
    url,
    ...(place.photo ? { image: ogImage } : {}),
    ...(Number.isFinite(place.lat) && Number.isFinite(place.lon)
      ? {
          geo: {
            "@type": "GeoCoordinates",
            latitude: Number(place.lat.toFixed(5)),
            longitude: Number(place.lon.toFixed(5)),
            ...(place.alt ? { elevation: `${place.alt} m` } : {}),
          },
        }
      : {}),
    containedInPlace: {
      "@type": "Place",
      name: `${regionTitle} (${regionRange})`,
      url: `${SITE_URL}/places/region/${place.regionId}/`,
    },
  };

  const breadcrumbSchema = {
    "@type": "BreadcrumbList",
    itemListElement: [
      { "@type": "ListItem", position: 1, name: "3D-карта", item: `${SITE_URL}/` },
      { "@type": "ListItem", position: 2, name: "Каталог мест", item: `${SITE_URL}/places/` },
      { "@type": "ListItem", position: 3, name: regionTitle, item: `${SITE_URL}/places/region/${place.regionId}/` },
      { "@type": "ListItem", position: 4, name: heading, item: url },
    ],
  };

  const jsonLd = safeJsonLd({ "@context": "https://schema.org", "@graph": [placeSchema, breadcrumbSchema] });

  const mapParams3d = new URLSearchParams();
  if (place.regionId !== "almaty-main") mapParams3d.set("region", place.regionId);
  if (place.appId) mapParams3d.set("place", place.appId);
  mapParams3d.set("view", "3d");
  const mapHref3d = `../../?${mapParams3d.toString()}`;
  const mapParams2d = new URLSearchParams();
  if (place.regionId !== "almaty-main") mapParams2d.set("region", place.regionId);
  if (place.appId) mapParams2d.set("place", place.appId);
  mapParams2d.set("view", "2d");
  const mapHref2d = `../../?${mapParams2d.toString()}`;

  const routesHtml =
    place.tracks.length > 0 || (place.routes && place.routes.length > 0)
      ? `<section>
      <h2>Маршруты и тропы</h2>
      <div class="card-list">
        ${place.tracks
          .map(
            (t) => `<div class="route-card">
          <div>
            <div class="route-name">${escHtml(t.name)}</div>
            <div class="route-meta">${t.startName ? `Старт: ${escHtml(t.startName)}` : "Горный маршрут"}</div>
          </div>
          ${t.km ? `<div class="route-meta"><strong>${t.km.toFixed(1)} км</strong></div>` : ""}
        </div>`
          )
          .join("\n        ")}
        ${(place.routes || [])
          .map(
            (r) => `<div class="route-card">
          <div class="route-name">${escHtml(r)}</div>
          <div class="route-meta">Альпинистский маршрут</div>
        </div>`
          )
          .join("\n        ")}
      </div>
    </section>`
      : "";

  const nearbyHtml =
    nearby.length > 0
      ? `<section>
      <h2>Рядом на карте</h2>
      <div class="near-list">
        ${nearby
          .map(
            (n) => `<a class="near-card" href="../${escHtml(n.slug)}/">
          <div class="near-title">${escHtml(n.name)}</div>
          <div class="near-meta">${escHtml(n.kind)}${n.alt ? ` · ${n.alt} м` : ""} · ${n.distKm.toFixed(1)} км</div>
        </a>`
          )
          .join("\n        ")}
      </div>
    </section>`
      : "";

  return `<!doctype html>
<html lang="ru">
<head>
  <meta charset="utf-8"/>
  <meta name="viewport" content="width=device-width,initial-scale=1"/>
  <title>${escHtml(pageTitle)}</title>
  <meta name="description" content="${escHtml(metaDesc)}"/>
  <meta name="keywords" content="${escHtml(keywords)}"/>
  <link rel="canonical" href="${escHtml(url)}"/>
  <link rel="icon" href="../../icon-192.png" type="image/png"/>
  <meta name="theme-color" content="#141918"/>
  <meta property="og:type" content="article"/>
  <meta property="og:site_name" content="Alatau Atlas"/>
  <meta property="og:title" content="${escHtml(pageTitle)}"/>
  <meta property="og:description" content="${escHtml(metaDesc)}"/>
  <meta property="og:url" content="${escHtml(url)}"/>
  <meta property="og:image" content="${escHtml(ogImage)}"/>
  <meta name="twitter:card" content="summary_large_image"/>
  <meta name="twitter:title" content="${escHtml(pageTitle)}"/>
  <meta name="twitter:description" content="${escHtml(metaDesc)}"/>
  <meta name="twitter:image" content="${escHtml(ogImage)}"/>
  <script type="application/ld+json">${jsonLd}</script>
  <style>${baseStyles()}</style>
</head>
<body>
  <header class="topbar">
    <div class="topbar-in">
      <a class="brand" href="../../?view=2d">${brandMarkSvg()}Alatau Atlas</a>
      <nav class="crumbs" aria-label="Навигация">
        <a href="../../?view=2d">Карта мира</a><span>/</span>
        <a href="../">Каталог</a><span>/</span>
        <a href="../region/${escHtml(place.regionId)}/">${escHtml(regionTitle)}</a>
      </nav>
      <a class="top-cta" href="../../?view=2d">Открыть карту мира</a>
    </div>
  </header>
  <div class="wrap">
    <main>
      <article>
        <span class="pill">${escHtml(place.kind)} · ${escHtml(regionRange)}</span>
        <h1>${escHtml(heading)}</h1>
        <p class="lead">${escHtml(descBase)}</p>

        <div class="cta-row">
          <a class="btn-primary" href="${escHtml(mapHref3d)}">Открыть в 3D →</a>
          <a class="btn-secondary" href="${escHtml(mapHref2d)}">На 2D-карте</a>
          <a class="btn-secondary" href="../region/${escHtml(place.regionId)}/">Все места региона</a>
        </div>

        ${
          place.photo
            ? `<figure class="hero">
          <img src="../../assets/peaks/${escHtml(place.photo)}" alt="${escHtml(heading)} — фото в Alatau Atlas" loading="eager"/>
          ${
            place.credit
              ? `<figcaption class="hero-credit">Фото: ${
                  place.credit.url
                    ? `<a href="${escHtml(place.credit.url)}" target="_blank" rel="noopener">${escHtml(place.credit.author || "Wikimedia")}</a>`
                    : escHtml(place.credit.author || "Wikimedia")
                }${place.credit.license ? ` (${escHtml(place.credit.license)})` : ""}</figcaption>`
              : ""
          }
        </figure>`
            : ""
        }

        <div class="stats">
          ${place.alt ? `<div class="stat"><div class="stat-k">Высота</div><div class="stat-v">${place.alt} м</div></div>` : ""}
          <div class="stat"><div class="stat-k">Регион</div><div class="stat-v">${escHtml(regionTitle)}</div></div>
          <div class="stat"><div class="stat-k">Тип объекта</div><div class="stat-v">${escHtml(place.kind)}</div></div>
          ${
            Number.isFinite(place.lat) && Number.isFinite(place.lon)
              ? `<div class="stat"><div class="stat-k">Координаты</div><div class="stat-v">${place.lat.toFixed(4)}° N, ${place.lon.toFixed(4)}° E</div></div>`
              : ""
          }
        </div>

        ${routesHtml}
        ${nearbyHtml}
      </article>
    </main>

    <footer>
      <span>Alatau Atlas — глобальная 2D-карта и офлайн 3D-картриджи гор</span>
      <span><a href="../../?view=2d">Карта мира</a> · <a href="../">Весь каталог</a></span>
    </footer>
  </div>
</body>
</html>
`;
}

function renderRegionPage(region, regionPlaces) {
  const title = region.meta.ru.title;
  const range = region.meta.ru.range;
  const desc = region.meta.ru.description;
  const url = `${SITE_URL}/places/region/${region.id}/`;
  const pageTitle = buildSmartTitle([
    `${title} (${range}) — 3D-карта | Alatau Atlas`,
    `${title} — 3D-карта и маршруты | Alatau Atlas`,
    `${title} | Alatau Atlas`,
  ]);
  const metaDesc = buildSmartMetaDesc(
    `${title} (${range}).`,
    desc,
    `Макс. высота ${region.maxElevation} м, офлайн 3D-карта в Alatau Atlas.`
  );
  const mapHref = region.id === "almaty-main" ? "../../../?view=3d" : `../../../?region=${encodeURIComponent(region.id)}&view=3d`;
  const mapHref2d = region.id === "almaty-main" ? "../../../?view=2d" : `../../../?region=${encodeURIComponent(region.id)}&view=2d`;
  const jsonLd = safeJsonLd({
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "CollectionPage",
        name: `${title} — ${range}`,
        description: metaDesc,
        url,
        mainEntity: {
          "@type": "ItemList",
          itemListElement: regionPlaces.map((p, idx) => ({
            "@type": "ListItem",
            position: idx + 1,
            name: p.titleExtra || p.name,
            url: `${SITE_URL}/places/${p.slug}/`,
          })),
        },
      },
      {
        "@type": "BreadcrumbList",
        itemListElement: [
          { "@type": "ListItem", position: 1, name: "3D-карта", item: `${SITE_URL}/` },
          { "@type": "ListItem", position: 2, name: "Каталог мест", item: `${SITE_URL}/places/` },
          { "@type": "ListItem", position: 3, name: title, item: url },
        ],
      },
    ],
  });

  return `<!doctype html>
<html lang="ru">
<head>
  <meta charset="utf-8"/>
  <meta name="viewport" content="width=device-width,initial-scale=1"/>
  <title>${escHtml(pageTitle)}</title>
  <meta name="description" content="${escHtml(metaDesc)}"/>
  <link rel="canonical" href="${escHtml(url)}"/>
  <link rel="icon" href="../../../icon-192.png" type="image/png"/>
  <meta name="theme-color" content="#141918"/>
  <meta property="og:type" content="website"/>
  <meta property="og:site_name" content="Alatau Atlas"/>
  <meta property="og:title" content="${escHtml(pageTitle)}"/>
  <meta property="og:description" content="${escHtml(metaDesc)}"/>
  <meta property="og:url" content="${escHtml(url)}"/>
  <meta property="og:image" content="${SITE_URL}/icon-512.png"/>
  <meta name="twitter:card" content="summary_large_image"/>
  <meta name="twitter:title" content="${escHtml(pageTitle)}"/>
  <meta name="twitter:description" content="${escHtml(metaDesc)}"/>
  <meta name="twitter:image" content="${SITE_URL}/icon-512.png"/>
  <script type="application/ld+json">${jsonLd}</script>
  <style>${baseStyles()}</style>
</head>
<body>
  <header class="topbar">
    <div class="topbar-in">
      <a class="brand" href="../../../?view=2d">${brandMarkSvg()}Alatau Atlas</a>
      <nav class="crumbs" aria-label="Навигация">
        <a href="../../../?view=2d">Карта мира</a><span>/</span>
        <a href="../../">Каталог</a><span>/</span>
        <span>${escHtml(title)}</span>
      </nav>
      <a class="top-cta" href="../../../?view=2d">Карта мира</a>
    </div>
  </header>
  <div class="wrap">
    <main>
      <span class="pill">${escHtml(range)}</span>
      <h1>${escHtml(title)}</h1>
      <p class="lead">${escHtml(desc)}</p>

      <div class="cta-row">
        <a class="btn-primary" href="${escHtml(mapHref)}">Открыть регион в 3D →</a>
        <a class="btn-secondary" href="${escHtml(mapHref2d)}">На 2D-карте</a>
        <a class="btn-secondary" href="../../">Все регионы</a>
      </div>

      <div class="stats">
        <div class="stat"><div class="stat-k">Макс. высота</div><div class="stat-v">${region.maxElevation} м</div></div>
        <div class="stat"><div class="stat-k">Площадь карты</div><div class="stat-v">${region.areaKm2} км²</div></div>
        <div class="stat"><div class="stat-k">Оффлайн-пакет</div><div class="stat-v">~${region.estimatedOfflineMb} МБ</div></div>
      </div>

      <section>
        <h2>Ключевые вершины, озёра и перевалы</h2>
        <div class="grid">
          ${regionPlaces
            .map(
              (p) => `<a class="place-card" href="../../${escHtml(p.slug)}/">${
                p.photo
                  ? `\n            <img src="../../../assets/peaks/${escHtml(p.photoThumb || p.photo)}" alt="${escHtml(p.name)}" loading="lazy"/>`
                  : `\n            <div class="place-card-ph">${brandMarkSvg()}</div>`
              }
            <div class="place-card-body">
              <div class="place-card-title">${escHtml(p.titleExtra || p.name)}</div>
              <div class="place-card-meta">${escHtml(p.kind)}${p.alt ? ` · ${p.alt} м` : ""}</div>
            </div>
          </a>`
            )
            .join("\n          ")}
        </div>
      </section>
    </main>

    <footer>
      <span>Alatau Atlas — глобальная 2D-карта и офлайн 3D-картриджи гор</span>
      <span><a href="../../../?view=2d">Карта мира</a> · <a href="../../">Весь каталог</a></span>
    </footer>
  </div>
</body>
</html>
`;
}

function renderCatalogIndex(regions, allPlaces) {
  const url = `${SITE_URL}/places/`;
  const pageTitle = "Каталог вершин, озёр и перевалов | Alatau Atlas";
  const desc =
    "Исследуйте вершины, озёра и перевалы на глобальной 2D-карте с тропами и в детальных 3D-картриджах регионов: высоты, координаты и маршруты.";
  const jsonLd = safeJsonLd({
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "CollectionPage",
        name: "Каталог вершин, озёр и перевалов — Alatau Atlas",
        description: desc,
        url,
        mainEntity: {
          "@type": "ItemList",
          itemListElement: regions.map((r, idx) => ({
            "@type": "ListItem",
            position: idx + 1,
            name: `${r.meta.ru.title} (${r.meta.ru.range})`,
            url: `${SITE_URL}/places/region/${r.id}/`,
          })),
        },
      },
      {
        "@type": "BreadcrumbList",
        itemListElement: [
          { "@type": "ListItem", position: 1, name: "Карта мира", item: `${SITE_URL}/` },
          { "@type": "ListItem", position: 2, name: "Каталог мест", item: url },
        ],
      },
    ],
  });

  const regionCards = regions
    .map((r) => {
      const count = allPlaces.filter((p) => p.regionId === r.id).length;
      const href3d = r.id === "almaty-main" ? "../?view=3d" : `../?region=${encodeURIComponent(r.id)}&view=3d`;
      return `<article class="reg-card">
        <div class="reg-head">
          <div>
            <h3 class="reg-title"><a href="./region/${escHtml(r.id)}/">${escHtml(r.meta.ru.title)}</a></h3>
            <div class="reg-range">${escHtml(r.meta.ru.range)}</div>
          </div>
          <span class="reg-badge">Готов</span>
        </div>
        <div class="reg-meta">
          <span>до ${r.maxElevation} м</span>
          <span>${r.areaKm2} км²</span>
          <span>~${r.estimatedOfflineMb} МБ</span>
          <span>${count} мест</span>
        </div>
        <div class="reg-actions">
          <a class="reg-btn" href="./region/${escHtml(r.id)}/">Страница региона</a>
          <a class="reg-btn is-3d" href="${escHtml(href3d)}">В 3D</a>
        </div>
      </article>`;
    })
    .join("\n      ");

  const sections = regions
    .map((region) => {
      const list = allPlaces.filter((p) => p.regionId === region.id);
      if (!list.length) return "";
      return `<section>
      <h2><a href="./region/${escHtml(region.id)}/" style="text-decoration:none">${escHtml(region.meta.ru.title)}</a> <span class="h2-sub">· ${escHtml(region.meta.ru.range)}</span></h2>
      <div class="grid">
        ${list
          .map(
            (p) => `<a class="place-card" href="./${escHtml(p.slug)}/">${
              p.photo
                ? `\n          <img src="../assets/peaks/${escHtml(p.photoThumb || p.photo)}" alt="${escHtml(p.name)}" loading="lazy"/>`
                : `\n          <div class="place-card-ph">${brandMarkSvg()}</div>`
            }
          <div class="place-card-body">
            <div class="place-card-title">${escHtml(p.titleExtra || p.name)}</div>
            <div class="place-card-meta">${escHtml(p.kind)}${p.alt ? ` · ${p.alt} м` : ""}</div>
          </div>
        </a>`
          )
          .join("\n        ")}
      </div>
    </section>`;
    })
    .join("\n");

  return `<!doctype html>
<html lang="ru">
<head>
  <meta charset="utf-8"/>
  <meta name="viewport" content="width=device-width,initial-scale=1"/>
  <title>${escHtml(pageTitle)}</title>
  <meta name="description" content="${escHtml(desc)}"/>
  <link rel="canonical" href="${escHtml(url)}"/>
  <link rel="icon" href="../icon-192.png" type="image/png"/>
  <meta name="theme-color" content="#151c19"/>
  <meta property="og:type" content="website"/>
  <meta property="og:site_name" content="Alatau Atlas"/>
  <meta property="og:title" content="${escHtml(pageTitle)}"/>
  <meta property="og:description" content="${escHtml(desc)}"/>
  <meta property="og:url" content="${escHtml(url)}"/>
  <meta property="og:image" content="${SITE_URL}/icon-512.png"/>
  <meta name="twitter:card" content="summary_large_image"/>
  <meta name="twitter:title" content="${escHtml(pageTitle)}"/>
  <meta name="twitter:description" content="${escHtml(desc)}"/>
  <meta name="twitter:image" content="${SITE_URL}/icon-512.png"/>
  <script type="application/ld+json">${jsonLd}</script>
  <style>${baseStyles()}</style>
</head>
<body>
  <header class="topbar">
    <div class="topbar-in">
      <a class="brand" href="../?view=2d">${brandMarkSvg()}Alatau Atlas</a>
      <nav class="crumbs" aria-label="Навигация">
        <a href="../?view=2d">Карта мира</a><span>/</span><span>Каталог</span>
      </nav>
      <a class="top-cta" href="../?view=2d">Открыть карту мира</a>
    </div>
  </header>
  <div class="wrap">
    <main>
      <span class="pill">${regions.length} регионов · ${allPlaces.length} объектов</span>
      <h1>Каталог вершин, озёр и перевалов</h1>
      <p class="lead">${escHtml(desc)}</p>
      <div class="cta-row">
        <a class="btn-primary" href="../?view=2d">Открыть карту мира →</a>
        <a class="btn-secondary" href="#regions">3D-регионы (${regions.length})</a>
      </div>
      <section id="regions">
        <h2>3D-регионы <span class="h2-sub">· ${regions.length} готовых картриджей</span></h2>
        <div class="region-grid">
          ${regionCards}
        </div>
      </section>
      ${sections}
    </main>

    <footer>
      <span>Alatau Atlas — глобальная 2D-карта и офлайн 3D-картриджи гор</span>
      <span><a href="../?view=2d">Карта мира</a></span>
    </footer>
  </div>
</body>
</html>
`;
}

function writeFile(targetPath, content) {
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  fs.writeFileSync(targetPath, content, "utf8");
}

function main() {
  const registry = loadRegionRegistry();
  const regions = registry.listRegionObjects().filter((r) => registry.isRegionReady(r));
  const regionsMap = Object.fromEntries(regions.map((r) => [r.id, r]));

  const peaks = loadPeaksFromApp();
  const peaksById = new Map(peaks.map((p) => [p.id, p]));
  const tracks = JSON.parse(fs.readFileSync(path.join(ROOT, "assets/data/summit-tracks.json"), "utf8"));
  const credits = JSON.parse(fs.readFileSync(path.join(ROOT, "assets/peaks/credits.json"), "utf8"));
  const photoFiles = new Set(fs.readdirSync(path.join(ROOT, "assets/peaks")));

  const tracksByPeak = new Map();
  for (const t of tracks) {
    if (!t || !t.peak) continue;
    if (!tracksByPeak.has(t.peak)) tracksByPeak.set(t.peak, []);
    tracksByPeak.get(t.peak).push({
      name: t.name || t.endName || "Горный маршрут",
      startName: t.startName || "",
      km: trackLengthKm(t.coords),
    });
  }

  const allPlaces = [];
  const usedSlugs = new Set();

  // 1. Curated photo-backed Almaty landmarks
  for (const [id, ov] of Object.entries(ALMATY_OVERRIDES)) {
    const p = peaksById.get(id);
    if (!p) continue;
    const slug = ov.slug;
    if (usedSlugs.has(slug)) continue;
    usedSlugs.add(slug);
    const photo = photoFiles.has(`${id}.webp`) ? `${id}.webp` : null;
    const photoThumb = photoFiles.has(`${id}-sm.webp`) ? `${id}-sm.webp` : photo;
    allPlaces.push({
      slug,
      regionId: "almaty-main",
      appId: id,
      name: p.name,
      titleExtra: ov.titleExtra || p.name,
      aliases: ov.aliases || [],
      kind: p.kind || "Вершина",
      alt: Number.isFinite(p.alt) ? Math.round(p.alt) : null,
      lat: p.lat,
      lon: p.lon,
      summary: p.summary || "",
      routes: Array.isArray(p.routes) ? p.routes : [],
      tracks: (tracksByPeak.get(id) || []).slice(0, 6),
      photo,
      photoThumb,
      credit: credits[id] || null,
    });
  }

  // 2. Iconic landmarks from the 4 additional regions
  const regionCatalogCache = new Map();
  for (const rl of REGIONAL_LANDMARKS) {
    if (usedSlugs.has(rl.slug)) continue;
    if (!regionCatalogCache.has(rl.regionId)) {
      regionCatalogCache.set(rl.regionId, loadRegionCatalogIndex(rl.regionId));
    }
    const item = regionCatalogCache.get(rl.regionId).get(rl.featureId);
    const lon = item?.anchor_e7 ? item.anchor_e7[0] / 1e7 : null;
    const lat = item?.anchor_e7 ? item.anchor_e7[1] / 1e7 : null;
    usedSlugs.add(rl.slug);
    allPlaces.push({
      slug: rl.slug,
      regionId: rl.regionId,
      appId: rl.featureId,
      name: rl.name,
      titleExtra: rl.titleExtra || rl.name,
      aliases: rl.aliases || [],
      kind: rl.kind,
      alt: rl.alt,
      lat,
      lon,
      summary: rl.summary,
      routes: [],
      tracks: [],
      photo: null,
      photoThumb: null,
      credit: null,
    });
  }

  // Clean and rebuild places/
  if (fs.existsSync(PLACES_DIR)) {
    fs.rmSync(PLACES_DIR, { recursive: true, force: true });
  }
  fs.mkdirSync(PLACES_DIR, { recursive: true });

  // Write catalog hub
  writeFile(path.join(PLACES_DIR, "index.html"), renderCatalogIndex(regions, allPlaces));

  // Write region pages
  for (const region of regions) {
    const rPlaces = allPlaces.filter((p) => p.regionId === region.id);
    writeFile(path.join(PLACES_DIR, "region", region.id, "index.html"), renderRegionPage(region, rPlaces));
  }

  // Write individual place pages
  for (const place of allPlaces) {
    const nearby = allPlaces
      .filter((other) => other.slug !== place.slug && Number.isFinite(place.lat) && Number.isFinite(other.lat))
      .map((other) => ({ ...other, distKm: haversineKm(place.lat, place.lon, other.lat, other.lon) }))
      .sort((a, b) => a.distKm - b.distKm)
      .slice(0, 6);
    writeFile(path.join(PLACES_DIR, place.slug, "index.html"), renderPlacePage(place, nearby, regionsMap));
  }

  // Regenerate sitemap.xml preserving its XML namespace
  const urlsetOpen = detectSitemapHeader();
  const today = new Date().toISOString().slice(0, 10);
  const urls = [
    { loc: `${SITE_URL}/`, priority: "1.0" },
    { loc: `${SITE_URL}/places/`, priority: "0.9" },
    ...regions.map((r) => ({ loc: `${SITE_URL}/places/region/${r.id}/`, priority: "0.8" })),
    ...allPlaces.map((p) => ({ loc: `${SITE_URL}/places/${p.slug}/`, priority: "0.7" })),
  ];
  const sitemap = `<?xml version="1.0" encoding="UTF-8"?>
${urlsetOpen}
${urls
  .map(
    (u) => `  <url>
    <loc>${u.loc}</loc>
    <lastmod>${today}</lastmod>
    <priority>${u.priority}</priority>
  </url>`
  )
  .join("\n")}
</urlset>
`;
  fs.writeFileSync(path.join(ROOT, "sitemap.xml"), sitemap, "utf8");

  console.log(
    `Generated SEO pages: 1 hub + ${regions.length} regions + ${allPlaces.length} places = ${1 + regions.length + allPlaces.length} HTML pages; sitemap.xml (${urls.length} URLs)`
  );
}

main();
