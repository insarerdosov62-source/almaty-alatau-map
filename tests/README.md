# Tests — Alatau Atlas

These harnesses are local/test-only tools. They are not production dependencies and are not
part of the deployed public allowlist.

## 1. Rules

- **Do not overwrite historical results.** `tests/results/` is evidence from previous runs.
  Run the harnesses in an isolated copy when you must not change it.
- Do not modify application code to make a test pass. Fix the code or record the failure.
- Do not claim a production, cross-browser or PWA result from a local harness.
- Test-only Playwright is loaded from outside the repository. It is not a production
  dependency.
- The service-worker harness uses the real `sw.js` in a Node VM with in-memory caches. It is
  not a substitute for real browser CacheStorage or worker termination.

## 2. Harnesses

| Harness | What it proves | Expected |
| --- | --- | --- |
| `tests/static-harness.mjs` | Syntax, `git diff --check`, manifest SHA-256/bytes/file set, original HTML IDs, script order, no production dependency, warning markers, expired avalanche sample (reads dynamic `BUILD` from `sw.js`; outputs to `STATIC_RESULTS_DIR` env var or `tests/results/`) | 18/18 PASS |
| `tests/sw-node-harness.mjs` | Real `sw.js` in a Node VM (dynamic `BUILD`): staged shell install, interrupted pack preserves old generation, retry verifies all files and removes old generations, failed rebuild preserves `ready=true`, corrupt HTTP 200 rejected, hung manifest bounded by timeout (`SW_NODE_RESULTS_DIR`) | 6/6 PASS |
| `tests/browser-harness.mjs` | Legacy Build 14 installed-Chrome/Playwright harness (`NOT VERIFIED` when external Playwright absent) | 11/11 (historical) |
| `tests/offline-commands-browser.mjs` | Installed-Chrome/Playwright RPC check (`NOT VERIFIED` when external Playwright absent) | 5/5 (historical) |
| `tests/build-public.test.mjs` | Public build: allowlist copy, stale removal, symlink rejection, forbidden markdown/log rejection, unlisted asset rejection, docs exclusion, unsafe output refusal, forbidden output detection | 9/9 PASS |
| `tests/aegis-regression.mjs` | AEGIS `AEG-01`–`AEG-16` code paths + architectural invariants; writes one JSON to `AEGIS_EVIDENCE_DIR` or a new run directory | 75/75 PASS |
| `tests/build15-cartographia.mjs` | Current-build contract, manifest, pack integrity, real `sw.js` install/206/tamper/eviction/delete; evidence to `BUILD15_EVIDENCE_DIR` or a temp dir (never the BUILD_15 archive) | 12/12 PASS |
| `tests/build-upgrade-regression.mjs` | Build 19/20 → current-build SW upgrade: old state not current, old shell/core caches pruned after verification, C2/PF preserved, failed rebuild keeps old caches | 12/12 PASS |
| `tests/build-consistency-regression.mjs` | Build & cache consistency (`BC-01..BC-07`): stale-HTML rejection, network-first shell guard, live vs stale C2 pointer, interrupted-update fallback, `atlas:sw-activated` notice, bounded 1-shot mismatch recovery & no infinite loop | 7/7 PASS |
| `tests/unification-regression.mjs` | Reconciliation, SW upgrade `15→N`, `1,180` unified load, card transparency, 6-group layers (w/ conditional `Ice`/`Landcover`), offline round-trip, mobile layout, atomic failure recovery | 13/13 PASS |
| `tests/pathfinder-regression.mjs` | Tier 1 Varint/SHA-256/206 Range/privacy/Tier 2 lazy load (`PF_EVIDENCE_DIR`) | 12/12 PASS |
| `tests/pathfinder-2.0-regression.mjs` | Geolocation privacy, Smart GPS routing, unfolding geometry, `MAX_TARGET_SNAP_M = 50` boundary (`49.9/50.0` vs `50.1/60.0 m`), RU/EN `reserve`/`controlled` warnings (`PF2_EVIDENCE_DIR`) | 16/16 PASS |
| `tests/velocity-regression.mjs` | Static idle (`V-01`), i18n boundaries (`V-02`), RU↔EN parity (`V-03`), zero `innerHTML`/reflow (`V-04`), Canvas2D leaders (`V-05`), `OD-VEL-02` tiering (`V-06`), 20-pose spatial recall (`V-07`), `1,180` tap (`V-08`), churn (`V-09`), strict 60 Hz FPS gate (`V-10`), `24/24` protected data (`V-11`) | 11/11 PASS |
| `experiments/pathfinder/tests/test_pack.py` | Standalone offline validator for `data/pathfinder/packs/pf-672e2ecd59a7` (`1,180` objects, `461` routed / `719` unrouted, `1,317` variants, `minLen>=200`, `maxGap<=50`, `syntheticEdgesCount=0`, `126` tracks) | PASS (exit 0) |
| `docs/operations/TERRAFORM/PHASE_IV_CORRECTIONS/evidence/run_terraform_gates.mjs` | TERRAFORM Build 22 gates `TF-01..TF-19`: 1" DEM/skirt, depth-7 geomorphing & 2:1 balance, 360° Tabletop rotation washout, Level 1 Base Shading, `1.0×` orthogonal state, BVH zoom-to-cursor, clearance, GPU routes/Cartographia/settlements, `AdaptiveQualityManager`, disposal/loss/`CanvasTerrain` fallback, ASan/UBSan C tools, deterministic asset rerun | 14/14 PASS |
| `docs/operations/TERRAFORM/PHASE_IV_CORRECTIONS/evidence/run_phase4_1_gates.mjs` | Phase IV.1 targeted Owner correction gates (`TF-OWNER-07..12`, `CanvasTerrain` NW 45° fallback, Build 21 platform comparison screenshot): DEM-draped vectors + `#gps` route sync, restored diorama strata walls + SVG grid, East Skirt `skyBlend` gating, 80-pose ground collision sweep, NW 45° default/reset framing, close-up Talgar shadow floor | 9/9 PASS |

| `docs/operations/TERRAFORM/PHASE_IV_2/evidence/run_phase4_2_gates.mjs` | Phase IV.2 targeted camera/atmosphere correction gates (`TF-OWNER-13..15`): Lighting-independent platform walls/ground SVG (`5` 3D poses), close-range 3D pan/orbit frame telemetry (`39`/`62` frames, `yFlips: 0`), East Skirt horizon gating (`ovEast = 0, fgEast = 0, bgEast = 1`) | 3/3 PASS |

All 11 Node/Chrome suites above represent **191 unique named regression checks** (all executed suites `PASS` post-final-edit on Build 22 Phase IV.2 alongside `--self-test` `9/9`, `run_terraform_gates.mjs` `14/14 PASS`, `run_phase4_1_gates.mjs` `9/9 PASS`, `run_phase4_2_gates.mjs` `3/3 PASS`; external Playwright harnesses remain `NOT VERIFIED`). Note: historical `tests/results/` files remain untouched.

## 3. Commands

```sh
# Isolated copy (recommended when preserving tests/results/)
TMP=$(mktemp -d)
rsync -a --exclude dist ./ "$TMP/repo/"
cd "$TMP/repo"

node tests/static-harness.mjs
node tests/sw-node-harness.mjs
node tests/build-public.test.mjs
```

Browser harnesses need an HTTP server and the installed Chrome:

```sh
python3 -m http.server 4199 --bind 127.0.0.1 --directory .
CHROME_PATH="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" \
ATLAS_ORIGIN=http://127.0.0.1:4199 \
PLAYWRIGHT_PATH="/path/to/playwright/index.mjs" \
node tests/browser-harness.mjs
```

```sh
CHROME_PATH="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" \
ATLAS_ORIGIN=http://127.0.0.1:4199 \
PLAYWRIGHT_PATH="/path/to/playwright/index.mjs" \
node tests/offline-commands-browser.mjs
```

Environment variables:

| Variable | Default | Purpose |
| --- | --- | --- |
| `ATLAS_ORIGIN` | `http://127.0.0.1:4173` | Local server origin. |
| `CHROME_PATH` | macOS installed Chrome | Browser executable. |
| `PLAYWRIGHT_PATH` | test-only module path | Playwright entry point. |
| `AEGIS_EVIDENCE_DIR` | new `docs/operations/AEGIS/evidence/runs/<timestamp>/` | AEGIS regression output directory. |
| `BUILD15_EVIDENCE_DIR` | fresh temp directory | Build 15/16 integration evidence; set explicitly to archive it, never to the historical BUILD_15 evidence. |

The browser harnesses use the installed Chrome by default; Chromium is not downloaded.

## 4. Build verification

```sh
node scripts/build-public.mjs --check
node scripts/build-public.mjs --self-test
node tests/build-public.test.mjs
```

`--check` builds into a temporary directory, verifies it and removes it. The real build
(`node scripts/build-public.mjs`) writes `dist` and a sibling marker; it refuses to replace a
non-empty directory without that marker.

## 5. Results and evidence

Historical results are in `tests/results/`:

- `static-raw.json`, `sw-node-raw.json`, `browser-raw.json`, `offline-commands-raw.json`;
- `final-hotfix-*.log`;
- `welcome.png`, `map.png`, `offline-map.png`.

The Foundation archive copies the available evidence into
`docs/operations/PHOENIX/evidence/2026-11-29/`. New Foundation runs are recorded in
`docs/operations/FOUNDATION/evidence/` or in the implementation report; they do not overwrite
the historical files.

## 6. Limitations

- The static harness needs a Git checkout (`git show HEAD:index.html`, `git diff --check`).
  A copy without `.git` will fail; copy the repository including `.git`, or run in place.
- The service-worker harness is an in-memory simulation, not real Chromium CacheStorage.
- The browser harness verifies DOM/state, not pixel-level visual regression.
- Weather and online photos are external; the harness does not prove their real availability.
- Production Cloudflare headers, subpath, old/new worker overlap, cache eviction, stream abort,
  installed PWA and non-Chrome browsers are **not** covered. They remain M4/G14.
- N4 (empty `Content-Type`) is a residual risk; production headers must be checked (G13).
- The controlled baseline performance benchmark is deferred.
