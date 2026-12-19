#!/usr/bin/env node
/* Targeted hotfix regression check for V.3E Labels OFF + Weather + HIGH recovery.
 * Does not touch TEST LOCK R3 or any protected data files.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { AdaptiveQualityManager, QUALITY_PROFILES } from "../js/renderer/quality-manager.js";

const ROOT = path.resolve(import.meta.dirname, "..");
const appSrc = fs.readFileSync(path.join(ROOT, "js/app.js"), "utf8");

// 1. Static regression check: wxPinLayer must not exist; !labels must call placeWeather(usedOff)
assert.equal(/\bwxPinLayer\b/.test(appSrc), false, "wxPinLayer must not appear in js/app.js");
const placeLabelsStart = appSrc.indexOf("let labelsClearedState=false;");
const placeLabelsBodyEnd = appSrc.indexOf("prepareOcclusionFrame(moving);", placeLabelsStart);
assert.ok(placeLabelsStart > 0 && placeLabelsBodyEnd > placeLabelsStart, "placeLabels slice found");
const labelsOffBranch = appSrc.slice(placeLabelsStart, placeLabelsBodyEnd);
assert.ok(labelsOffBranch.includes("if(!labels){"), "if(!labels) branch must exist in js/app.js");
assert.ok(labelsOffBranch.includes("placeWeather(usedOff);"), "!labels branch must invoke placeWeather(usedOff)");

// 2. Extract and run real !labels + placeWeather logic across all 4 (labels x wxOn) states
const placeWeatherStart = appSrc.indexOf("function placeWeather(used){");
const placeWeatherEnd = appSrc.indexOf("let wxData=null", placeWeatherStart);
assert.ok(placeWeatherStart > 0 && placeWeatherEnd > placeWeatherStart, "placeWeather function slice found");
const placeWeatherFnSrc = appSrc.slice(placeWeatherStart, placeWeatherEnd);

const placeLabelsOffHeader = labelsOffBranch + "\nreturn true;\n}";

let hideSlotCalls = 0;
let leaderClears = 0;
let chromeBoxCalls = 0;
let cartoSecondaryCalls = [];
let rafCallbacks = [];

const makeEl = (hidden = false) => ({
  hidden,
  style: { transform: "" },
});

const sandbox = {
  document: { documentElement: { lang: "ru" } },
  performance: { now: () => 1000 },
  camera: {
    state: { x: 0, y: 0, z: 0, zoom: 1.5, yaw: 2.356, pitch: 0.785 },
    exag: 1.45,
    perspective: true,
    cameraProjection: "realistic",
    w: 1280,
    h: 800,
    _ctrl: { earthCurvature: false, eyePos: [0, 10, 10] },
    surfaceY: (m) => m * 0.001,
    project: (x, y, z) => ({ x: 400 + x, y: 300 + z }),
  },
  wxToggle: { checked: false },
  weatherLayer: makeEl(true),
  markerLayer: makeEl(false),
  routePinLayer: makeEl(true),
  weatherSites: [
    { lat: 43.1, lon: 77.0, x: 10, z: 20, metres: 2500, available: true, w: 42, h: 20, node: makeEl(true) },
  ],
  selected: null,
  visibleTrack: null,
  small: { matches: false },
  labels: false,
  markerDirtyVersion: 1,
  allCatalogObjects: [{}],
  lastFullSolveWasMoving: false,
  lastFullSolveStateKey: "",
  lastFullSolveDynKey: "",
  occStats: { totalIdleSkips: 0, lastOccMs: 0, lastDistCulled: 0, lastOccTested: 0, lastOccCacheHits: 0, lastOccRayCasts: 0, lastOccHidden: 0, lastVisibleCount: 0, lastSolveMs: 0 },
  markerPool: [0, 1, 2],
  citySlot: { visible: false },
  activeSlots: new Set(),
  prevVisibleIds: new Set(),
  prevVariantIdx: new Map(),
  prevVisibleList: [],
  visGen: 0,
  activePlacedEntries: [],
  visibleMarkerSummary: [],
  getChromeUsedBoxes: () => { chromeBoxCalls++; return [{ x: 0, y: 0, w: 50, h: 20 }]; },
  positionRoutePins: () => {},
  hideSlot: () => { hideSlotCalls++; },
  drawLeaderLines: (list, count) => { if (list === null && count === 0) leaderClears++; },
  overlaps: () => false,
  isWorldPointOccluded: () => false,
  window: {
    __alatauCarto: {
      placeSecondaryLabels: (used, show) => { cartoSecondaryCalls.push({ usedLen: used.length, show }); },
    },
  },
  requestAnimationFrame: (fn) => { rafCallbacks.push(fn); return rafCallbacks.length; },
  Set,
  Map,
  Math,
  Boolean,
  Number,
};

vm.runInNewContext(placeWeatherFnSrc + "\n" + placeLabelsOffHeader, sandbox);

// Combo 1: labels=false, wxOn=false (first pass clears once; second pass skips repeat clear)
sandbox.labels = false;
sandbox.wxToggle.checked = false;
sandbox.weatherLayer.hidden = false; // simulate previously visible
sandbox.placeLabels(false, 100);
assert.equal(sandbox.markerLayer.hidden, true, "Combo 1: markerLayer hidden");
assert.equal(sandbox.weatherLayer.hidden, true, "Combo 1: weatherLayer hidden");
assert.equal(hideSlotCalls, 4, "Combo 1: hides 3 pool slots + 1 citySlot once");
assert.equal(leaderClears, 1, "Combo 1: clears leader canvas once");
assert.equal(chromeBoxCalls, 0, "Combo 1: skips getChromeUsedBoxes when !visibleTrack && !wxOn");

sandbox.placeLabels(true, 116); // moving frame while labels OFF
assert.equal(hideSlotCalls, 4, "Combo 1 repeat: zero extra hideSlot calls");
assert.equal(leaderClears, 1, "Combo 1 repeat: zero extra leaderCanvas clear");

// Combo 2: labels=false, wxOn=true (must position weather without ReferenceError)
sandbox.wxToggle.checked = true;
sandbox.placeLabels(true, 132);
assert.equal(sandbox.markerLayer.hidden, true, "Combo 2: markerLayer stays hidden");
assert.equal(sandbox.weatherLayer.hidden, false, "Combo 2: weatherLayer becomes visible");
assert.equal(sandbox.weatherSites[0].node.hidden, false, "Combo 2: weather pin positioned");
assert.ok(sandbox.weatherSites[0].node.style.transform.startsWith("translate("), "Combo 2: pin transform updated");
assert.equal(chromeBoxCalls, 1, "Combo 2: getChromeUsedBoxes called when wxOn");

// Combo 3 & 4: labels=true with wxOn=false and wxOn=true via placeWeather
sandbox.labels = true;
sandbox.wxToggle.checked = false;
sandbox.placeWeather([]);
assert.equal(sandbox.weatherLayer.hidden, true, "Combo 3: labels=true, wxOn=false hides weatherLayer");

sandbox.wxToggle.checked = true;
const used = [];
sandbox.placeWeather(used);
assert.equal(sandbox.weatherLayer.hidden, false, "Combo 4: labels=true, wxOn=true shows weatherLayer");
assert.equal(used.length, 1, "Combo 4: weather pin pushes occlusion box into used");

// 3. Verify frame scheduling + HIGH DPR recovery after motion stops
assert.ok(appSrc.includes("const waitSettleDpr=Boolean(renderer.isWebGL2?.()&&qualityManager?.inMotionDpr);"), "waitSettleDpr tracked in draw()");
assert.ok(appSrc.includes("if(animation||moving||waitSettleDpr)requestDraw();"), "requestDraw keeps RAF alive until settle DPR");

const qm = new AdaptiveQualityManager({ maxTextureSize: 8192, cores: 8, coarsePointer: false, softwareRenderer: false }, "auto");
assert.equal(qm.getActiveTier(), "high", "Initial tier is HIGH");
assert.equal(qm.getTargetDprCap(true, 1000), QUALITY_PROFILES.high.motionDpr, "During motion uses motionDpr (1.35)");
assert.equal(qm.inMotionDpr, true, "inMotionDpr is true during motion");
assert.equal(qm.getTargetDprCap(false, 1200), QUALITY_PROFILES.high.motionDpr, "Before 380ms debounce stays at motionDpr");
assert.equal(qm.getTargetDprCap(false, 1400), QUALITY_PROFILES.high.settleDpr, "After 380ms debounce recovers HIGH settleDpr (1.50)");
assert.equal(qm.inMotionDpr, false, "inMotionDpr resets to false after settle");

console.log(JSON.stringify({
  hotfixRegression: "PASS",
  combosChecked: 4,
  hideSlotCalls,
  leaderClears,
  chromeBoxCalls,
  highMotionDpr: QUALITY_PROFILES.high.motionDpr,
  highSettleDpr: QUALITY_PROFILES.high.settleDpr,
}));
