# Changelog — Alatau Atlas

All dates are local project dates. This file records facts, not performance claims or
unverified production results.

## 2026-12-18 · Build 22 V.3E Hotfix · local acceptance

- **TERRAFORM — COMPLETED WITH OWNER-ACCEPTED RESIDUALS.** [Local finalization](operations/TERRAFORM/FINALIZATION.md) over Build 21 `2e8eea77`. Dist 141 files, 40,805,990 B, ledger `be9e3aee21e44ef77b26c84484e8eb9cd95ad59e1a7f6d1c74a830515a013a1b`.
- V.3E reduced language-switch work and adjusted terrain, vector and label rendering. The hotfix restored placeWeather(usedOff) when labels are disabled. The last hardware run recovered HIGH in 42/42 active windows with no recorded page exceptions.
- TEST LOCK R3 — 30/32 PASS, 2 FAIL. Owner accepted eight timing deviations only for this ledger, the historical B21 comparator limitation and the existing archive limitations. Both failures remain recorded. The original Git PF report was preserved separately.
- Local only. Public Security Gate OPEN. The following entries record earlier checkpoints.

## [Unreleased] — build 22 / Operation TERRAFORM Phase V.3D (Final Targeted Remediation — Ready for Hardware Acceptance)

### Fixed & Changed

- `js/renderer/terrain-core.js`, `js/renderer/terrain-materials.js`, `js/renderer/carto-gpu.js` (`R1`): enabled `gl.LINEAR_MIPMAP_NEAREST` mipmaps on `biomeTex`/`masksTex` (`162.61 → 170.75 MiB <= 180 MiB` VRAM), clamped motion `aniso = 1` on `detailArrTex`, narrowed quadtree morph (`[1.0, 1.50]`), skipped skirt/full-res `sampleHeightKm` `texelFetch`es in `TERRAIN_COMMON_VS`, guarded biome albedo & deferred `viewDir`/`mie` in `TERRAIN_PBR_FS`, added `wallFaces` frustum culling, and tightened `VEC_LINE_VS` (`1.03` clip / `+0.45*dpr` / `0.95*dpr`) without altering `HIGH` (`1.35/1.50/1.50`, detail `1`/`2`, `ssePx 1.50`) or `gpu.py` precision.
- `js/cartographia.js`, `js/app.js` (`R2`): removed eager module-top `overlayCanvas = document.createElement("canvas")` in favor of lazy `ensureOverlayCanvas()` and switched `overlayCanvas`, `measureCanvas`, and `trailBitmap` to `OffscreenCanvas`-first allocation (`0` detached `HTMLCanvasElement` created in WebGL2).
- `index.html`, `js/app.js`, `sw.js` (`R3`): fixed `getOnlinePhotoObs()` root from `#peak-list` to `#side-scroll` and gated `.online-thumb` observation behind `catalogThumbsHydrated`; gated `hydrateCatalogThumbs()` inside `atlasEnter()` behind `window.__atlasFirstOverlayDispatched`; converted 4 `#layers` images to `data-layer-src`; and added SHA-256/byte/MIME reuse from `CACHE_SHELL`/`activeCacheName` in `sw.js` `buildOfflinePack(false)` while keeping `force=true` network tamper verification strict (`+2,941 B` code delta vs V.3C `b22`, `-706,208`/`-527,482`/`-331,253` wire B eliminated pre-overlay across `cold1..3`, worst `cold2` projected `9,814,014` tx / `9,843,654` ext-attr `<= 9,961,472 B`).
- `./dist` rebuilt & verified (`141` files, `40,797,897 B` / `38.908 MiB`, ledger `c41158b147502910775ddb0d9cf48965c72c549f151edce515a28f2313c504cf`, `--verify-dist fresh: true`).

### Added & Verified

- `docs/operations/TERRAFORM/PHASE_V_3D_REMEDIATION/` (`EXECUTIVE_SUMMARY.md`, `PERFORMANCE_VERIFICATION.md`, `DOM_LIFECYCLE_VERIFICATION.md`, `NETWORK_TRANSFER_VERIFICATION.md`, `FINDINGS_CLOSURE_MATRIX.md`, `REGRESSION_VERIFICATION.md`, `PRESERVATION_VERIFICATION.md`, `SHA256SUMS.txt`, targeted scripts & R2 non-browser evidence); verified `25/25 protectedData`, `20` frozen files identical to V.3C, all pure-Node/Python regression suites & R2 non-browser gates (live Chrome `B-performance`, `F-cold`, `A-live`, `E-GPU`, `F-upgrade`, `G-browser-interrupt` **`NOT VERIFIED`** in sandbox).

## [Unreleased] — build 22 / Operation TERRAFORM Phase V.1 (Audit Remediation — Ready for Independent Recheck)

### Fixed & Changed

- `js/renderer/elevation-service.js`, `js/renderer/terrain-core.js`, `js/renderer/gl2-renderer.js` (`TF-AUD-01`): fixed IEEE-754 `float32ToFloat16()` rounding carry propagation (`689 → 0` bugs over `3,204,829` DEM nodes), promoted primary height upload to `gl.R32F` (gated by `OES_texture_float_linear`) with `gl.RG8` fallback & aligned shader/bilinear edge UV sampling (`540/540` live `gl.readPixels`: `R32F maxErr = 0.05688 m`, `RG8 maxErr = 0.04956 m`, parity `0.06274 m`, `glErr = 0`).
- `js/renderer/*.js` (all 9 relative-importing modules), `js/app.js`, `scripts/build-public.mjs` (`TF-AUD-02`): appended `?v=22` to all `19` static ESM imports so WebGL2 boots offline cleanly (`0` Canvas fallback), enforced transitive ESM `?v=<BUILD>` + `APP_SHELL` validation in `build-public.mjs`, and recorded `window.__atlasGl2FallbackReason` + lazy `useCanvasFallback()` elevation build.
- `js/renderer/camera-controller.js`, `js/app.js` (`TF-AUD-03`, `TF-AUD-04`): added `invalidateZoomAnchor()` and pose-signature verification (`24.391 px → 0.00596 px` max drift), plus damped camera-space Newton + clearance-preserving binary fallback (`137/137` grid hits, `5/5` controls `<= 0.00574 px`, `480`-step `minClr = 42.0 m >= 35 m`).
- `js/renderer/carto-gpu.js`, `js/cartographia-worker.js` (`TF-AUD-05`, `TF-AUD-06`, `TF-AUD-07`): unified fallback/minorOnly tile merging with Liang-Barsky segment clipping (`53 → 0` minor duplicates), enforced strict `<= 28` combined tile cap (`20–24` tiles across `7` poses & `549` sweep steps), aligned `demStepKm`, tightened quad apron (`0.55 * dpr`), removed `discard` for Early-Z, added distant minor/stream horizon cull, and fixed `_disposed` cleanup.
- `js/renderer/{gl2-renderer,route-gpu,terrain-materials,terrain-core,quality-manager,renderer-interface,asset-loader}.js`, `js/cartographia.js`, `js/pathfinder.js`, `js/app.js`, `css/main.css` (`TF-AUD-07`, `TF-AUD-08`): fixed GPU timer query deduplication, replaced per-frame `gl.bufferData` stalls with `bufferSubData`, gated motion-only `effDetailTier` & `QUALITY_PROFILES.high` (`motionDpr: 0.88`, `ssePx: 1.75`, settled `settleDpr: 1.50` unchanged), and deferred non-critical startup fetches (`heights.bin` on WebGL2, `summit-tracks.json`, `stage-backdrop.png`, `detail-*.webp`, `-sm.webp` thumbnails, and `pathfinder.js` `init()`) past `atlas:carto-ready` (`13.783 MiB → 8.759–8.760 MiB` transfer / `9.370–9.371 MiB` encoded raw; `8.037 MiB` / `8.649 MiB` gzip).
- `./dist` rebuilt & verified (`141` files, `41,243,114 B` / `39.333 MiB <= 40 MiB`, ledger `992266c3...`, `--verify-dist fresh: true`).

### Added & Re-Verified

- `docs/operations/TERRAFORM/PHASE_V_REMEDIATION/` (all 16 deliverables incl. `FINDINGS_CLOSURE_MATRIX.md`, `EXECUTIVE_SUMMARY.md`, `SHA256SUMS.txt`, reproducible R0–R6 scripts + `serve_port_4178.mjs`, `evidence/r0_red_v3..r6/`); verified `25/25 protectedData`, `142/191` pure-Node historical checks PASS (`49/191` external Chrome `NOT VERIFIED` in sandbox Crashpad `SIGTRAP`), `test_pack.py`, `build-reconciliation.mjs --check`, `3/3` B22 & `3/3` B21 `perf-pair` (`maxP50 5.592–5.746 <= 6.5 ms`, `0` LT), `endurance nodeDelta = 0`, and stopped-server offline WebGL2 root launch (`#terrain-gl` visible, route & elevation profile SVG decoded).

## [Unreleased] — build 22 / Operation TERRAFORM Phase IV.2 (Camera Stability & Atmosphere Corrections — Ready for Owner Re-Test & Independent Audit)

### Fixed & Changed

- `js/renderer/sky-atmosphere.js` & `js/renderer/terrain-materials.js` (`TF-OWNER-13`, `TF-OWNER-15`): decoupled `hazeStrength` (Lighting ON/OFF) from geometric `skyBlend` and `platformAlpha`/`groundAlpha` so platform walls and ground SVG stay 100% opaque across NW 45° Realistic & Tabletop overviews regardless of Lighting state; restrained overview blue fog in `TERRAIN_PBR_FS`; gated `+15 km` East Skirt strictly by geometric low-angle panorama + East-facing view (`behindEastEdge * lookEast * skyBlend`), bound biome/shadow textures to `skirtProg`, and smoothed border fade (`smoothstep(0.0, 0.14, vUV.x)`).
- `js/renderer/camera-controller.js` & `js/app.js` (`TF-OWNER-14`): added `_pivotLocked`/`_isPanning`/`_inZoomSolve` tracking so `refresh()` holds `orbitState.targetElevM` constant across close-range panning and cursor-zoom solves (`0` slope-feedback jitter), added clean single post-pan `_reanchorPivotAlongRay()` on orbit entry, added screen-plane panning fallback on steep uphill/grazing rays, kept smooth terrain clearance without zoom pumping (`0.0149 px` zoom-to-cursor error), coalesced high-rate `pointermove`/`wheel` bursts per rAF frame (`pendingCamInput`), and guarded `.ground-plane` opacity DOM writes (`lastGroundOpStr`).
- `./dist` rebuilt & verified (`141` files, `41,184,627 B` / `39.277 MiB`, ledger `1176b8d4...`, `--verify-dist fresh: true`).

### Added & Re-Verified

- `docs/operations/TERRAFORM/PHASE_IV_2/` (`ROOT_CAUSE_ANALYSIS.md`, `CORRECTIONS.md`, `VERIFICATION.md`, `PERFORMANCE_DELTA.md`, `OWNER_MANUAL_CHECKLIST.md`, `EXECUTIVE_SUMMARY.md`, `SHA256SUMS.txt` `93/93 OK`, `evidence/` `3/3` Phase IV.2 gates + `jitter_telemetry.json` + `14/14` `TF-01..TF-19` + `9/9` Phase IV.1 + `3× 60 Hz` perf + PWA audit); all historical regression suites PASS (`191` coverage + `9/9` `--self-test`, `velocity` `11/11` w/ churn improved to `0.90/f`), `test_pack.py`, `build-reconciliation.mjs --check`, `25/25` baseline hashes, Phase I–III seals (`22+68+23`) intact (Phase IV `74/75` & Phase IV.1 `68/79` seal notes disclosed in `PHASE_IV_2/VERIFICATION.md`); `11_cpu_4x` (`[47.4, 32.2, 49.3] FPS`, Run 2 `10_lang_switch` `1` LT), `AUTO→HIGH` GPU timers, and raw localhost transfer flagged `REVIEW`; Safari/iOS `TF-20`/`G-TF-14/15` & external Playwright remain `NOT VERIFIED`.

## [Unreleased] — build 22 / Operation TERRAFORM Phase IV.1 (Targeted Owner Corrections — Ready for Owner Re-Test & Independent Audit)

### Fixed & Changed

- `js/renderer/carto-gpu.js` & `js/cartographia-worker.js` (`TF-OWNER-07`): fixed `elevationService.dem` worker DEM handoff, added strict `[0, 1]` UV clamping + perimeter early-exit + zoom-scaled `ice`/`landcover`/`water_area` `pushSubdivTri` subdivision + z11 overview pre-warm; `js/pathfinder.js` & `js/renderer/route-gpu.js`: synced `#gps` active route cards to `route-gpu.js` with strict terrain bounds clamping.
- `js/renderer/renderer-interface.js`, `js/renderer/gl2-renderer.js`, `js/renderer/terrain-core.js`, `js/renderer/terrain-materials.js`, `js/app.js` (`TF-OWNER-08`): unlocked transparent WebGL2 canvas composition (`{ alpha: true, premultipliedAlpha: true }` in `detectGraphicsCapabilities`), generated N/E/S/W sandstone diorama strata walls down to `FLOOR = -1.05` (`12,492` indices), and restored visible `.ground-plane` SVG contour backdrop, drop shadow, and `5` coordinate ticks matching Build 21.
- `js/renderer/terrain-core.js`, `js/renderer/terrain-materials.js`, `js/renderer/sky-atmosphere.js` (`TF-OWNER-09`): gated `+15 km` East Horizon Skirt & sky dome via `skyBlend` (`0` in Tabletop/2D/NW 45° overview) and upgraded `_buildEastSkirt` to `step = 2` (`151,848` indices) with smooth normals, `i = 0` perimeter weld, and perimeter sky feathering; added `gl.POLYGON_OFFSET_FILL`, `shadowFill` valley lift, and `HI_FREQ = 52.0` rock strata micro-detail (`TF-OWNER-12`).
- `js/renderer/camera-controller.js` & `js/app.js` (`TF-OWNER-10`, `TF-OWNER-11`): enforced non-negative pitch limits (`0.06` Realistic / `0.18` Tabletop), perimeter `_groundYKm` & unconditional clearance (`>= 52.5 m` across `80` poses), set NW 45° default/reset framing (`yaw = 3π/4, pitch = π/4, distanceKm = 107.0, vFovDeg = 36.0, 1.0×` scale) across Realistic & Tabletop, aligned `orthoSpread = 0.92` (`2D`) + compass needle rotation + `frameTrack` vectors, and expanded sparse overview grid (`10×6`).
- `scripts/terraform/build-assets.mjs` & `scripts/build-public.mjs`: stabilized deterministic asset rebuild (`Page.navigate`) and updated `./dist` (`141` files, `41,173,965 B` / `39.267 MiB`, ledger `8de8fe4b...`, `--verify-dist fresh: true`).

### Added & Re-Verified

- `docs/operations/TERRAFORM/PHASE_IV_CORRECTIONS/` (`7` deliverables + `evidence/` `9/9` Phase IV.1 gates, `14/14` `TF-01..TF-19`, `3× 60 Hz` perf + PWA audit + `SHA256SUMS.txt` `79/79` OK), leaving sealed `PHASE_IV/` and `tests/results/` untouched; full **`191/191`** regression suite, `test_pack.py`, `build-reconciliation.mjs --check`, `25/25` baseline hashes, and Phase I–III seals pass post-final-edit (`11_cpu_4x`, `AUTO→HIGH` GPU timers, and raw uncached localhost HTTP transfer flagged `REVIEW`; Safari/iOS `TF-20`/`G-TF-14/15` remain `NOT VERIFIED`).

## [Unreleased] — build 22 / Operation TERRAFORM Phase IV (Production Implementation — Ready for Independent Audit & Owner Review)

### Added

- `scripts/terraform/{geotiff_tool.c,build_stage_b_maps.c,build-assets.mjs}` — hardened (`-Wall -Wextra -Werror`, ASan/UBSan verified) deterministic pipeline generating `assets/terraform/*` (`heights-1arcsec.bin.gz` 2341×1369 1" Visual DEM, `horizon-east-15km.bin.gz` +15 km skirt, lossless `ao-shadow.png` with exact boot normal reconstruction, `biome-atlas.webp`, `surface-masks.png`, `detail-{rock,scree,snow,forest}.webp`, lazy `satellite-4k.webp`, `ATTRIBUTION.txt`, `provenance.json`). Canonical `assets/heights.bin` remains byte-identical.
- `js/renderer/{renderer-interface,gpu-resources,elevation-service,asset-loader,terrain-core,sky-atmosphere,terrain-materials,route-gpu,carto-gpu,camera-controller,quality-manager,gl2-renderer}.js` — Strategy C modular custom WebGL2 engine implementing depth-7 parent-ratio geomorphing + 2:1 balance, true optical distance linear-HDR scattering + ACES (`maxWash <= 1.08%`), Mandatory Level 1 Base Shading, orthogonal `cameraProjection`/`verticalScale` (`1.0×` universal default)/`surfaceMode`, CPU BVH cursor zoom (`<= 0.026 px` drift, `>= 52.5 m` valley clearance), `2D` `orthoSpread = 1.72`, `RGBA32F` GPU active route, worker polygon triangulation & standing lake clamping, bidirectional `60–144 Hz` `AdaptiveQualityManager` (`AUTO→HIGH`), and `0`-leak `GpuResourceTracker`.
- Procedural `CanvasTerrain` Strategy B hillshade (`buildProceduralLayerImage` in `js/app.js`) across all 4 surfaces (`OD-TF-P3-05`), `3.14 s` unrestored context-loss fallback, `assets/ui/layer-altitude.webp` swatch, and Group 6 Graphics UI controls (`#quality-mode`, `#lighting-enhanced`).
- Phase IV documentation & evidence under `docs/operations/TERRAFORM/PHASE_IV/` (`17` deliverables, `BUILD21_BASELINE_SNAPSHOT.json`, `evidence_phase4/` `14/14` `TF-01..TF-19` gates, `3× 60 Hz` runs, PWA/Cloudflare audit, `SHA256SUMS.txt`).

### Changed

- Build identity `21` → `22` across `index.html`, `sw.js` (`atlas-shell-v22`, `.gz` support, 12 `js/renderer/*.js` in `APP_SHELL`), `js/app.js`, `js/cartographia.js`, `js/pathfinder.js`, `js/renderer/renderer-interface.js`, `assets-manifest.json` (`87` files, `20,880,549 B`), and `scripts/build-public.mjs` (`141` files, `41,154,388 B` / `39.248 MiB`, ledger `65774367...`).
- Removed legacy WebGL1 `GLTerrain` & superseded 4 old `.webp` textures per `OD-TF-P3-03`/`05`; defaulted `Realistic` perspective startup + LMB Pan / RMB+Modifiers Orbit (`OD-TF-P3-01/02`) and conditional `Ice`/`Landcover` OFF in Relief PBR (`OD-TF-P4-ICE-LC`).
- Re-verified `191/191` existing regression checks (including clean Build 22 allowlist/group/ICE-LC/high-density-pose alignment without assertion relaxation), `14/14` `TF-01..TF-19` gates, `test_pack.py`, `build-reconciliation --check`, `25/25` baseline hashes, and Phase I–III seals; `AUTO→HIGH` GPU timer p50/p95 and raw localhost HTTP cold transfer flagged `REVIEW`; Safari/iOS `TF-20` & physical mobile PWA remain `NOT VERIFIED`.

## [Local Checkpoint] — build 21 / Operation PATHFINDER & VELOCITY Final Independent Audit Remediation

### Added

- `experiments/pathfinder/tests/test_pack.py` (`exit 0`, `pass: true`) — standalone read-only validator verifying all `1,180` catalog objects, `461` routed / `719` unrouted counts, `1,317` Tier 1 route variants, `minRouteLenM >= 200`, `maxEndGapM <= 50.0`, `syntheticEdgesCount === 0`, `PF3G` graph structure, and `126` legacy tracks (`PF-AUD-07`).
- `tests/build-consistency-regression.mjs` (`7/7 PASS`, `BC-01..BC-07`) — tests `sw.js` stale-HTML rejection, network-first navigation shell protection, live vs stale `C2_CURRENT_URL`, interrupted-update prior asset fallback, `atlas:sw-activated` broadcast, bounded 1-shot mismatch auto-reload with loop prevention and manual `#atlas-build-mismatch-banner`, and normal `1,180`-object + `mf-a5e15a505fc2` boot (`VELOCITY F-02`).
- Checks 15 & 16 in `tests/pathfinder-2.0-regression.mjs` (`16/16 PASS`) — boundary tests at `49.9 / 50.0` (pass) vs `50.1 / 60.0 m` (`no_target_snap`) against real `js/pathfinder-worker.js` `solveDijkstra`, plus RU/EN `reserve` (`flags & 128`) & `controlled` `.pf-warning-box` checks (`PF-AUD-01`, `PF-AUD-05b`).
- `docs/operations/PATHFINDER/FINAL_AUDIT_CORRECTIONS.md`, `docs/operations/VELOCITY/FINAL_AUDIT_CORRECTIONS.md`, `docs/operations/VELOCITY/FINAL_VERIFICATION.md`, `docs/operations/VELOCITY/BUILD20_BASELINE_SNAPSHOT.json`, and SHA-256-sealed evidence under `docs/operations/PATHFINDER/evidence_b21/` and `docs/operations/VELOCITY/evidence_b21/` (incl. `pf-aud-03-04-analysis.json` & 3 repeated 60 Hz benchmark full runs `b21-full-run3/4/5.json`).

### Changed

- Build identity `20` → `21` across `index.html` (added `<meta name="atlas-build" content="21" />`), `sw.js`, `js/app.js`, `js/cartographia.js`, `js/pathfinder.js`, `assets-manifest.json`, `css/main.css`, and all suites (`dist` `120` files, `32,310,490 B`, ledger `beaa1fa6...`, `--verify-dist` `fresh: true`); `24/24` protected Build 19 data files remain byte-identical.
- `js/pathfinder-worker.js` & `js/pathfinder.js` — unified Tier 2 target-snap ceiling `MAX_TARGET_SNAP_M = 50` (with `1e-9` float64 ULP tolerance), preserved lake shore (`water_or_shore_offset`) & `unresolved_coordinates` exclusions in `solveFromGps()`, added RU/EN `no_target_snap` notices and `reserve`/`controlled` warning lines (`PF-AUD-01`, `PF-AUD-05b`).
- `js/cartographia.js` & `js/app.js` (`VELOCITY F-01`, `F-02`, `F-05`) — pre-rendered offscreen settlement pill sprites (`buildSettlementSprite`) + dirty-rect `#carto-labels` clears (eliminating 60 Hz full-canvas clears/tessellation), added `usedBoxObjPool`/`placedEntryPool`/`placedSummaryObjPool` zero-allocation pools in `placeLabels()`, added box-margin & anchor hysteresis, and implemented `verifyRuntimeBuildConsistency()` + bounded 1-shot `handleBuildMismatch()` recovery (`sessionStorage["alatau.build-recovery"]`).
- `sw.js` & `scripts/build-public.mjs` (`F-02`) — network-first `C2_CURRENT_URL` / `PF_CURRENT_URL` online (with offline fallback), `isHtmlBuildCompatible()` check in `installShell()` & `navigate`, `matchPriorVerifiedAsset()` interrupted-update offline fallback, `activate` `atlas:sw-activated` message, and expanded `assertVersionContract` + `makeFixture()`.
- `tests/static-harness.mjs`, `tests/sw-node-harness.mjs`, `tests/pathfinder-regression.mjs`, `tests/pathfinder-2.0-regression.mjs`, `tests/build15-cartographia.mjs`, `tests/build-upgrade-regression.mjs`, `tests/velocity-regression.mjs`, and `docs/operations/VELOCITY/tools/benchmark-velocity-phase2.mjs` (`PF-AUD-05a`, `VELOCITY F-04`, `F-06`, `F-10`) — unpinned dynamic `BUILD`, fixed exits & non-`.git` handling, enforced strict 60 Hz `V-10`, added CDP/scenario/total timeouts, partial save & `runStatus`, and preserved `tests/results/` untouched.
- `docs/operations/PATHFINDER/ACCEPTANCE_CRITERIA.md` & `ARCHITECTURE.md` (`PF-AUD-02`, `PF-AUD-07`) — reconciled `PF-12` to Owner-authorized default-on `mountain_paths` (`OD-PF-14` superseding `OD-MF-02` off-default) and aligned field names (`acc`, `conf`, `gapM`, `stats.syntheticEdgesCount`).

### Finalized (2026-12-07)

- **Owner manual acceptance (Stage 10):** Chrome excellent; macOS Safari smooth with accepted minor micro-stutters; routes and elevation profiles correct; geolocation works (`OD-PF-16`, `OD-VEL-05`). iOS WebKit on Build 21 was not separately reported and remains `NOT VERIFIED`.
- **Residual limits accepted** with original labels preserved: `AC-05`/`AC-14`/`AC-15` remain `PARTIAL`; `PF-AUD-03`/`PF-AUD-04` remain `ACCEPTABLE RESIDUAL` (`OD-PF-17`). No pack regeneration, synthetic geometry, threshold change or test weakening.
- **Catalog count reconciled — no data loss:** `1,180` unified objects − `157` `elevation_point` (`126` `unnamed_peak` + `31` `unnamed_saddle`) = `1,023` default browse count (`OD-UNI-03 Option A`); runtime `getUnifiedCount()=1180`, `#catalog .count`=`1 023`. Sealed evidence: `docs/operations/PATHFINDER/finalization_evidence/catalog-count-reconciliation.json`.
- **Finalization reports:** `docs/operations/PATHFINDER/FINALIZATION.md`, `docs/operations/VELOCITY/FINALIZATION.md`, and `docs/operations/VELOCITY/finalization_evidence/finalization-verification.json` confirm closure verdict `READY FOR OWNER LOCAL FINALIZATION`, `191/191` unique checks, `24/24` protected files, fresh `dist` (`120` files, `32,310,490 B`, ledger `beaa1fa6…`), and all prior evidence seals intact.
- **Local commit (Stage 11):** `feat(atlas): finalize Build 21 PATHFINDER and VELOCITY`, exact paths in `docs/operations/PATHFINDER/COMMIT_FILELIST.txt`; `dist/`, `*.log`, `.DS_Store`, `__pycache__/` and `*.pyc` excluded (**local only; not pushed**; no preview, deployment or publication; Public Security Gate remains **OPEN**).
- `experiments/pathfinder/output/atlas_snapshot.json` was refreshed so its recorded `app.js` input hash matches the final Build 21 source (`inputs.appJsSha256` only; counts identical) and its local `SHA256SUMS.txt` updated. No sealed evidence or `tests/results/` file was touched.

## [Unreleased] — build 20 / Operation VELOCITY Phase II (Marker Engine Optimization)

### Added

- `tests/velocity-regression.mjs` (`11/11 PASS`) — dedicated VELOCITY regression suite verifying static-idle zero work (`V-01`), `[data-i18n-ignore]` observer boundaries (`V-02`), RU↔EN marker/scale localization parity (`V-03`), zero `innerHTML`/`offsetWidth`/`childList` mutations during orbit (`V-04`), Canvas2D leader lines (`V-05`), `OD-VEL-02` filter-safe tiering (`V-06`), AC-18 spatial-index `100%` frustum recall across 20 2D/3D poses (`V-07`), `1,180` unified objects & tap selection (`V-08`), AC-20 anti-flicker churn (`V-09`), high-density FPS gate (`V-10`), and `24/24` Build 19 protected data SHA-256 parity (`V-11`).
- `docs/operations/VELOCITY/tools/benchmark-velocity-phase2.mjs`, `docs/operations/VELOCITY/BUILD19_BASELINE_SNAPSHOT.json`, and deliverables [`IMPLEMENTATION.md`](operations/VELOCITY/IMPLEMENTATION.md), [`PERFORMANCE_COMPARISON.md`](operations/VELOCITY/PERFORMANCE_COMPARISON.md), [`VERIFICATION.md`](operations/VELOCITY/VERIFICATION.md), and [`OWNER_MANUAL_CHECKLIST.md`](operations/VELOCITY/OWNER_MANUAL_CHECKLIST.md) with raw Build 19 / V1 / V2 / V3 / Build 20 profiles and comparison screenshots.

### Changed

- Build identity `19` → `20` across `sw.js`, `js/app.js`, `js/cartographia.js` (version constant only), `js/pathfinder.js` (version constant only), `assets-manifest.json`, `index.html`, `css/main.css`, and regression suites; fresh local `dist` built (`120` files, `32,293,856 B`, ledger `b570cf0f...`). All `24/24` Build 19 PATHFINDER/Mountain First/track/reconciliation data files remain byte-identical.
- `js/i18n.js` & `index.html` (Stage V1 / P0-A) — added `[data-i18n-ignore]` overlay boundaries (`#marker-layer`, `#route-endpoints`, `#user-geo-layer`, `#carto-labels`, `#map-scale`, `#coords`, `.ground-plane`), removed recursive `scheduleRemeasure()` from `MutationObserver`, and replaced unbounded `trackedTexts[]`/`trackedAttrs[]` arrays with `Set` + automatic disconnected-node pruning (`0` detached nodes over 30 s).
- `js/app.js` & `css/main.css` (Stage V2 / P0-B + Stage V3 Architecture) — upgraded pooled marker slots to persistent zero-`innerHTML` child nodes (`textNode`/`waterTextNode`, `0` `childList` mutations), added offscreen Canvas2D `LabelMetrics` (calibrated once outside `draw()`, zero `offsetWidth` in `placeLabels()`), moved DOM slot binding strictly post-collision (`0` rejected writes), added `contain: layout style` on `.map-label`, moved 243 SVG leader primitives to DPR-scaled Canvas2D `#leader-lines-canvas` (`OD-VEL-01`), added filter-safe Tier-1 promotion (`OD-VEL-02`), `24×20` world-space `MarkerSpatialIndex` + conservative analytical frustum culling (`20/20` poses, `100%` recall), `48 px` generation-stamped `ScreenCollisionGrid`, variant stickiness & anchor hysteresis (`-53%` to `-71%` churn), `drawGround()` dirty-check, and `OD-VEL-03` idle dirty-skip + 60 Hz/20 Hz decoupled motion cadence with guaranteed settle pass.
- `tests/aegis-regression.mjs` — updated `AEG-01` `writeSlotContent` VM unit harness to match Build 20's zero-`innerHTML` persistent `textNode` slot signature (asserting `0` `innerHTML` assignments and exact text-node containment; `75/75 PASS`).

## [Unreleased] — build 19 / Operation PATHFINDER 2.0 Phase IV (Route Accuracy & Trail Network Restoration)

### Added

- `scripts/build-cartographia.py` — reproducible Mountain First pack builder deriving restored visual road/trail layers (`roads`, `mountain_paths`) directly from G2-B `aoi-smart-all-relations.osm.pbf` with full-line vertex `maxEle` preservation, G3 non-road/path layers verbatim, byte-identical `1,168`-item `catalog.json` (`e4d415db...`), and full `AEG-13` `g2bExtractSha256` provenance (`0bb33139...`). Generated versioned pack **`mf-a5e15a505fc2`** (`10` files, `8,445,828 B`; `mountain_paths`: `15,189` features / `1,934.75 km`; `roads`: `9,634` features / `4,351.01 km`).
- [`docs/operations/PATHFINDER/ROUTE_ACCURACY_REPORT.md`](operations/PATHFINDER/ROUTE_ACCURACY_REPORT.md), [`TRAIL_NETWORK_RESTORATION.md`](operations/PATHFINDER/TRAIL_NETWORK_RESTORATION.md), [`CORRECTIONS_VERIFICATION.md`](operations/PATHFINDER/CORRECTIONS_VERIFICATION.md), and [`BUILD18_BASELINE_SNAPSHOT.json`](operations/PATHFINDER/BUILD18_BASELINE_SNAPSHOT.json).
- Added Phase IV Chrome WebGL assertions (`13`–`14`) in [`tests/pathfinder-2.0-regression.mjs`](../tests/pathfinder-2.0-regression.mjs) (`14/14 PASS`) verifying БайкТау (`480` pts, `maxSegM = 260.3 m`) & Ак Орда (`452` pts, `maxSegM = 279.4 m`) Tier 2 geometry unfolding, `50 m` DEM elevation profiles, zero empty `.detail-provenance`, and restored `mountain_paths` layer active.

### Changed

- Build identity `18` → `19` across `sw.js` (`DEFAULT_C2_TOTAL_BYTES = 24 MiB`), `js/app.js`, `js/pathfinder.js`, `js/cartographia.js`, `assets-manifest.json`, `index.html` (`#carto-paths` `checked`), `css/main.css`, and regression suites; `dist` rebuilt cleanly (`120` files, `32,264,240 B`, ledger `37b7ec68...`).
- `scripts/build-pathfinder.py` & `js/pathfinder-worker.js` — upgraded `graph.pf1` from `PF2G` to **`PF3G`** preserving all `Varint-ZigZag` DP-`1.5 m` intermediate edge shape vertices (`7,718,884 B`), resolved Cartographia pack dynamically (`mf-a5e15a505fc2`), and added lazy same-origin Copernicus `assets/heights.bin` bilinear DEM sampling every `<= 35 m` with `50 m` horizontal profile output (`profileStepM = 50`), generating **`pf-672e2ecd59a7`** (`0` synthetic edges, `1,317` Tier 1 variants preserved).
- `js/pathfinder.js` — `buildElevationSvg()` maps every elevation sample by cumulative horizontal distance instead of array index (`PF-BUG-02`).
- `js/app.js` & `css/main.css` — `buildProvenanceBlock()` returns `null` when empty and `.detail-provenance:empty` hides empty boxes (`PF-BUG-03`); updated `#source-content` pack link to `mf-a5e15a505fc2`.
- `js/cartographia.js` — enabled `mountain_paths: true` default, added zoom LOD gating (`highway=path` & `track` `z >= 11`; `footway`/`steps`/`pedestrian`/`cycleway`/`service` `z >= 13`) and single-pass batched Canvas2D stroke drawing via `appendAtOffset()`.
- `scripts/build-reconciliation.mjs` & `data/reconciliation/atlas-reconciliation.json` — dynamically resolves active Cartographia pack and re-bound to `mf-a5e15a505fc2` (`1,180` objects preserved).

## [Unreleased] — build 18 / Operation PATHFINDER 2.0 (Smart Routing)

### Added

- Geolocation UI & isolated overlay ([`index.html`](../index.html), [`css/main.css`](../css/main.css), [`js/app.js`](../js/app.js), [`js/pathfinder.js`](../js/pathfinder.js)): `#locate-me` / `#geo-stop` controls in `.map-tools` and dedicated `#user-geo-layer` blue dot + accuracy circle projecting cleanly in both 2D and 3D (strictly hidden outside AOI, purely in-memory, zero persistence/transmission).
- [`tests/pathfinder-2.0-regression.mjs`](../tests/pathfinder-2.0-regression.mjs) (`12/12 PASS`): automated Chrome/network/storage checks covering inside-AOI 2D/3D geolocation, outside-AOI hide, denial/loss/stop, `> 150 m` accuracy fallback, unconnected graph fallback (`0` synthetic edges), `6 m` jitter filter, rapid switching race guard, privacy audit, and mobile `390x844` layout.
- [`docs/operations/PATHFINDER/SMART_ROUTING_IMPLEMENTATION.md`](operations/PATHFINDER/SMART_ROUTING_IMPLEMENTATION.md), [`SMART_ROUTING_VERIFICATION.md`](operations/PATHFINDER/SMART_ROUTING_VERIFICATION.md), and [`BUILD17_BASELINE_SNAPSHOT.json`](operations/PATHFINDER/BUILD17_BASELINE_SNAPSHOT.json).

### Changed

- Build identity `17` → `18` across `sw.js`, `js/app.js`, `js/pathfinder.js`, `assets-manifest.json`, `index.html`, `css/main.css`, and regression suites; `dist` rebuilt cleanly (`120` files, `27,396,612 B`, ledger `28eb9b72...`).
- [`js/pathfinder.js`](../js/pathfinder.js) — replaced multi-route dropdown & manual Tier 2 picker with Smart Single-Route selection (GPS route via lazy Tier 2 Worker Dijkstra when active/accurate/connected, otherwise `selectBestTier1Route` without loading `graph.pf1`), fixed `.route-stop` vertical wrapping, consolidated metadata into `.pf-info-disclosure`, and kept unhidden `.pf-warning-box` for essential warnings.
- [`js/pathfinder-worker.js`](../js/pathfinder-worker.js) — tightened GPS `maxStartSnapM = 150` (`<= 200 m`) with zero synthetic connector segments.

## [Unreleased] — build 17 / Operation PATHFINDER Phase III (Stage C)

### Added

- `scripts/build-pathfinder.py` — deterministic Pathfinder production pack builder generating `data/pathfinder/current.json` and content-addressed `pf-e7fe3e5ba22c` (`101,453` contracted nodes, `247,772` directed edges, `0` synthetic edges; `461` routed / `719` unrouted objects across `1,180` catalog objects; `1,317` Tier 1 variants; `169` confirmed/OSM-mapped bus options preserved; Tier 1 `2,917,200 B` raw / `680,867 B` gz, initial load `~52 KiB` gz; lazy Tier 2 `graph.pf1` `5,793,602 B` raw / `2,472,955 B` gz; `AEG-12`/`AEG-13` checked).
- `js/pathfinder-worker.js` — isolated Web Worker with same-origin HTTP `206` Range validation, `Varint-ZigZag` decoder (`<= 16,384` vertices), `<= 64`-route LRU cache, and lazy `PF2G` Tier 2 Dijkstra solver.
- `js/pathfinder.js` — lazy-loaded runtime controller (`atlas:map-ready`), `renderSeq` race guard, DOM-only route card UI for all `1,180` Atlas & OSM objects, RU/EN localization, `candidate_unverified` & `ext` (`>= 20 km`) disclosures, honest `719` unrouted states, dynamic Tier 2 trailhead picker, and collapsible `.pf-legacy-details` archive for legacy tracks.
- `tests/pathfinder-regression.mjs` — 12-check automated suite covering pack SHA-256, full Tier 1 `Varint` decode/continuity, SW VM caching/Range/tampering, and headless Google Chrome Tier 1/Tier 2 UI & timing metrics (`docs/operations/PATHFINDER/evidence/`).
- `docs/operations/PATHFINDER/{IMPLEMENTATION.md,VERIFICATION.md,OWNER_MANUAL_CHECKLIST.md}`.

### Changed

- Build identity `16` → `17` across `sw.js`, `js/app.js`, `assets-manifest.json`, `index.html`, `css/main.css`, `_headers`, `scripts/build-public.mjs`, and Build 17 verification suites.
- `js/app.js` — pooled reusable `trailBitmap` canvas in `trackTexture()`, unified `mountRouteSection()` helper for Atlas & OSM objects, preserved `climbs` (`70`/`165`), `summitLevels`, and `126` legacy `summit-tracks.json` byte-identically.
- `sw.js` — added `js/pathfinder.js` & `js/pathfinder-worker.js` to `APP_SHELL`, isolated `atlas-pf-v1-<packId>` cache preserved alongside `atlas-c2-v1-*` across upgrades, and extracted shared `serveRangeFromCached()` Blob Range handler.
- `scripts/build-public.mjs` — explicit allowlist updated to include Pathfinder runtime + `assertPathfinderPack()` (`120` files, `27,380,908 B`, fresh ledger `7fe5ee19...`). Mountain First (`mf-523e6ca056dd` `10/10`) unchanged.

## [Unreleased] — build 16 / AEGIS Phase IV

### Changed

- Build identity `15` → `16` across `sw.js`, `js/app.js`, `assets-manifest.json`, `index.html` and `css/main.css`; fixes changed bytes behind `immutable` `?v=` URLs, so a new build number is required for cache identity (AEGIS `N-01`). Mountain First package bytes are unchanged.
- `sw.js` — after a verified core-pack build, removes all older `atlas-shell-v*` / `atlas-assets-v*` generations (not only v14); C2 packs and unknown vendor keys are preserved.
- `_headers` — added `X-Content-Type-Options: nosniff` and `X-Frame-Options: DENY`. CSP remains `Content-Security-Policy-Report-Only` until a permitted preview verifies enforcement; HSTS is withheld until HTTPS configuration is confirmed.
- `tests/build15-cartographia.mjs` — evidence now goes to `BUILD15_EVIDENCE_DIR` or a fresh temp directory; the historical `docs/operations/BUILD_15/evidence/` archive is never overwritten (AEGIS `N-02`).

### Added

- `tests/build-upgrade-regression.mjs` — Node VM regression for Build 15 → 16: old state is not current, verified upgrade prunes v15 shell/core-pack caches, the optional C2 pack survives, and a failed rebuild keeps the old caches.
- `docs/operations/AEGIS/FINAL_CORRECTIONS.md` — Phase IV matrix, evidence, and remaining Owner actions.
- `docs/operations/AEGIS/INDEPENDENT_REVIEW.md` — independent Phase III review (unedited).

## [Unreleased] — build 15 / Cartographia Integration

### Added

- `data/cartographia/` — staged Mountain First geographic package `mf-523e6ca056dd` (10 files, `5,511,635 B`) and `current.json` pointer.
- `js/cartographia-worker.js` — zero-dependency Web Worker for PMTiles v3 Range reads, bounded gzip (`1 MiB`), MVT ring expansion, and `<= 10 MiB` LRU cache.
- `js/cartographia.js` — lazy-initialized Cartographia controller (vector overlay rasterizer, `atlas-links.json` reconciliation, Tier-2 secondary labels, optional OSM search, optional offline pack UI).

### Changed

- `js/app.js`, `index.html`, `css/main.css`, `js/i18n.js` — Build 15 version contract, `GLTerrain`/`CanvasTerrain` overlay draping, `.map-canvas[hidden]` fix, permanent `© OpenStreetMap (ODbL)` attribution, and removal of expired demonstration avalanche layer (`P0-03`/`G17`).
- `sw.js` — `BUILD = "15"`, isolated optional `atlas-c2-v1-<packId>` Cache API pack with atomic staging/verification and HTTP `206 Partial Content` Range synthesis.
- `scripts/build-public.mjs`, `_headers`, `assets-manifest.json` — Build 15 allowlist validation, `data/avalanche-zones.geojson` exclusion from `dist`, and immutable/must-revalidate Cartographia headers.

### Operation UNIFICATION (2026-12-03 → 2026-12-04, owner decisions `OD-UNI-01`–`OD-UNI-14`)

#### Added

- `data/reconciliation/atlas-reconciliation.json` — separate reconciled application dataset
  (`alatau-reconciliation/2`, `84,848 B`): `149/149` Atlas objects accounted for
  (`135` links + `4` uncertain + `10` atlas-only), `137` suppressed OSM duplicates, `79` adopted
  OSM coordinates, `7` unresolved discrepancies, strict 1:1 bijection.
- `scripts/build-reconciliation.mjs` — deterministic, auditable reconciliation builder
  (`--check` verifies all invariants; leaves the Mountain First pack and tracks untouched).
- `tests/unification-regression.mjs` — 13-check browser regression suite (writes evidence only
  to `docs/operations/UNIFICATION/evidence/`).
- `#offline-dialog` unified Offline Manager (core pack status, optional geography pack
  download/delete, storage estimate, PWA install steps).

#### Changed

- Unified catalog: single `1,180`-object catalog (`149` Atlas + `1,031` OSM), one search engine,
  windowed list rendering, normalized singular types, Copernicus DEM height fill
  (`274` source / `906` estimated / `0` missing), 80-slot unified marker pool with P0–P4
  adaptive visibility, source-transparent cards with uncertainty/shelter disclosures.
- `js/cartographia.js` — suppresses all `137` confirmed OSM duplicates; loads the reconciliation
  dataset; degraded mode (`149` base objects + retry) on reconciliation failure with independent
  vector tiles.
- `js/app.js` — explicit `enbek` track-end warning (`~610 m` gap to the adopted summit
  coordinate); unified object card; unified pointer tap handling.
- `sw.js` — `activate` no longer stalls `20 s`; stale shell-key pruning on upgrade.
- `js/cartographia-worker.js` — bounded HTTP `200 OK` fallback for non-Range servers.
- `scripts/build-public.mjs` — allowlists `data/reconciliation/atlas-reconciliation.json`
  (`107` files, `18,573,524 B`, `build "15"`).

#### Fixed (independent audit findings, `docs/operations/UNIFICATION/AUDIT.md`)

- `F-01` reconciliation fetch failure silently disabled duplicate suppression → validation,
  Cache Storage fallback, degraded state, atomic recovery, regression Check 12.
- `F-02` `enbek` track ended `~606 m` from the adopted marker without a warning → explicit gap
  note; false `9 m` caption removed; `PLAN.md` provenance corrected. Track geometries untouched.
- `F-03` regression teardown race (`ENOTEMPTY` false FAIL) → process-aware, retry-bounded
  teardown; suite reports the true functional result.

#### Verified (2026-12-04)

- `34/34` automated tests (`9` build-public + `12` build15-cartographia + `13` unification-regression);
  four archived `13/13` regression runs (executor ×2, independent audit ×2).
- Mountain First `mf-523e6ca056dd` 10/10 files byte-identical; `assets/data/summit-tracks.json`
  `126` tracks unchanged; version contract `15` coherent; `git diff --check` PASS.
- Independent audit closure: **READY FOR FINALIZATION** (`AUDIT_CLOSURE.md`); owner acceptance
  **9/9 PASS**. `F-04`/`F-07` flagged for pre-release checks; `F-05`/`F-06` deferred;
  residual Safari lag owner-accepted as non-blocking. See
  `docs/operations/UNIFICATION/FINALIZATION.md`.

#### Not changed

- `data/cartographia/packs/mf-523e6ca056dd/*` bytes; `assets/data/summit-tracks.json`;
  all `149` frozen Atlas IDs and 6 primary-key anchors; `tests/results/`.
- No commit, push, preview or publication performed.

## [Unreleased] — build 14 / Foundation Phase II

### Added

- Engineering foundation: `AGENTS.md`, `docs/STATUS.md`, `docs/ARCHITECTURE.md`,
  `docs/DATA_STANDARD.md`, `docs/BACKLOG.md`, `docs/ROADMAP.md`, `docs/DECISIONS.md`,
  `docs/DEPLOYMENT.md`, `docs/CHANGELOG.md`, `tests/README.md`.
- `scripts/build-public.mjs` — allowlist public build with recursive verification, symlink
  rejection, manifest/version checks and safe output replacement.
- `tests/build-public.test.mjs` — positive and negative build tests (9 checks).
- `docs/operations/PHOENIX/` — verbatim copies of the available Phoenix reports, raw evidence,
  logs and screenshots, with provenance and SHA-256.
- `docs/operations/FOUNDATION/` — provenance index and fresh verification evidence. The
  Foundation specification, the Nemotron review, the initial architecture report and
  ARCHITECTURE REFINEMENT were not available as verbatim files; they are marked
  **NOT AVAILABLE**, not reconstructed. SHA-256 is recorded in `MANIFEST.sha256`.
- `FOUNDATION_IMPLEMENTATION_REPORT.md` — implementation report and residual risks.
- `docs/operations/FOUNDATION/CLARIFICATIONS.md` — separate D-1–D-5 supplement; the signed
  implementation report was not rewritten.
- `docs/operations/FOUNDATION/SEAGLASS_FINAL_INDEPENDENT_RECHECK.original.txt` — received
  Seaglass original, archived verbatim with provenance (earlier CONDITIONAL PASS round; not the
  36/36 targeted report).
- `FOUNDATION_FINAL_REFINEMENT_REPORT.md` — signed stage-8 refinement report.

### Changed

- `README.md` is now the public entry point; the historical Phoenix README snapshot is archived.
- Documentation distinguishes the current contract (`docs/ARCHITECTURE.md`) from historical
  Phoenix reports at the repository root.
- The lifecycle now has 13 stages, including repeated independent review, manual acceptance,
  commit authorization, preview and separate publication authorization.
- BACKLOG and ROADMAP are separate files.
- The build surface explicitly includes `js/support.js`, `js/install.js` and `js/i18n.js`.
- Documentation records that uncommitted build-14 application changes came from Phoenix, not
  Foundation; archive manifests are local byte checks, and G15 remains pending.
- `.gitignore` coverage for generated `dist` output is documented as `/dist/`,
  `/dist.build-public.json`, `/dist.tmp-*/` and `/dist.old-*/`.

### Verified locally

- Static harness: 14/14 PASS.
- Service-worker Node harness: 6/6 PASS.
- Installed-Chrome browser harness: 11/11 PASS.
- Installed-Chrome offline-command regressions: 5/5 PASS.
- Public-build self-test: 9/9 PASS.
- `node scripts/build-public.mjs --check`: 94 files, 12,902,563 bytes, build 14.

These are fresh runs in an isolated copy, not the historical `tests/results/` files. See
`docs/STATUS.md` for the exact scope and limitations.

Final documentation-only refinement (isolated copy; no browser audit repeated): 94 application
files re-hashed identical, `--check` PASS (94 files / 12,902,563 bytes / build 14),
`tests/build-public.test.mjs` 9/9 PASS, build self-test 9/9 PASS, both archive manifests PASS,
27 relative documentation links PASS. See `FOUNDATION_FINAL_REFINEMENT_REPORT.md` §4.

Archive correction: the correct Foundation independent review is archived verbatim in
`docs/operations/FOUNDATION/`; the earlier Seaglass file is explicitly attributed to Phoenix
and kept. `docs/DEPLOYMENT.md` §10 now lists all generated `dist` paths and the clone caveat.
D-016–D-021 are executor engineering decisions, not owner approvals. See
`FOUNDATION_ARCHIVE_CORRECTION_REPORT.md`.

### Not changed

- Application functionality, design, geodata, resource bytes, service-worker behaviour and
  user-facing warnings.
- `tests/results/` historical evidence.
- No production dependency added.
- No commit, push, preview or publication performed.

### Known blockers

- N4: production `Content-Type` check (G13).
- M4: production Cloudflare/subpath/old+new worker/eviction/abort/PWA checks (G14).
- Demo avalanche assessments must be removed from the public UI or professionally validated
  (P0-03).
- F1–F4 owner decisions; G6 licence; G15 log tracking.

## [Build 14] — Operation Phoenix Phase II (working tree)

### Added

- Shell extraction: `index.html` is a small shell; CSS, JS, DEM, imagery, fonts, photos and
  route JSON are separate versioned resources.
- `assets-manifest.json` with 78 SHA-256/bytes/MIME entries (12,243,646 bytes).
- `sw.js` generation-based offline pack with staged verification, state + generation markers,
  bounded retries and old-generation cleanup after publication.
- Readiness states: `ui`, `tracks`, `weather`, `avalanche`, `sources`, `offline`.
- Offline command contract: `__alatauOffline.status()/retry()/verify()` with `requestId`,
  bounded settlement and cleanup.
- Harnesses: static, service-worker Node VM, installed Chrome, offline commands.
- Reports: `ARCHITECTURE.md`, `PROGRESS.md`, `PERFORMANCE_REPORT.md`,
  `VERIFICATION_REPORT.md`, `FINAL_HOTFIX_REPORT.md`.

### Fixed (per the Phoenix reports)

- H1 route readiness race; H2 silent/partial route failure; M1 migration integrity/stale ready;
  M2 unawaited cache writes; M3 missing timeouts/retry; M5 missing evidence; L2 staging
  accuracy; L3 migration/release documentation.
- N1 source timeout; N2 offline state mirroring; N3 real harness error buckets; N5 dead
  constant; N6 cache-write wording; N7 non-settling offline promises; N8 readiness wording.

### Accepted / deferred

- M6 custom settings persistence: accepted risk (not in baseline).
- L1 nested route identity: accepted risk.
- N4 empty `Content-Type`: residual risk pending production headers.
- M4 production/platform scenarios: deferred.
- Controlled baseline benchmark and pixel-level visual regression: not verified.

## [2026-11-28] — baseline `3055c6f`

- Polish mobile UX and load online photos when connected.
- Ship stable release with mapped routes and responsive fixes.
- Service worker `map-v13`; inline `index.html` payload.

## [2026-11-24]

- Add `lastmod` to sitemap.
- Document live Cloudflare URL for discovery.
- Add `robots.txt` with sitemap reference.
- Add `sitemap.xml`.

## [2026-11-23]

- Fix entrance animation snap by pre-positioning UI.
- Animate welcome ↔ atlas transitions.
- Hide place markers while the avalanche grid is shown.
- Mark avalanche layer beta and translate dynamically added UI.

## [Earlier]

See `git log` for the complete history. This changelog starts with the current release cycle
and does not attempt to rewrite older commit messages.
