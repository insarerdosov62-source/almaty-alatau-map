# Architecture — Alatau Atlas build 22

Canonical runtime description of the Owner-accepted [Build 22 V.3E Hotfix](operations/TERRAFORM/FINALIZATION.md) over Build 21 `2e8eea77`. The root ARCHITECTURE.md is historical. Tests and operational evidence stay outside the deployed tree.

## 1. Components

| Component | Responsibility |
| --- | --- |
| `index.html` | App shell: `<meta name="atlas-build" content="22" />`, markup, critical CSS (incl. `.map-canvas[hidden]`), welcome dialog, `#locate-me` / `#geo-stop`, `#user-geo-layer`, `#leader-lines-canvas` (Canvas2D leader lines), `#quality-mode`, `#lighting-enhanced`, `#lens-choice` (defaults to `Realistic` perspective + `1×` vertical scale), `#carto-paths` (default ON), `#carto-ice` / `#carto-landcover` (conditional `OD-TF-P4-ICE-LC`), `#carto-labels`, `#osm-attrib` (`CC BY 4.0` WorldCover/RGI7 attribution in Sources/Help). Deferred `<script>` order + ES module boot (`?v=22`). |
| `css/main.css` | Extracted stylesheet (`?v=22`) + `.map-label { contain: layout style }`, Graphics layer group styling, `.leader-lines-canvas`, geolocation overlay styles, `.pf-warning-box`, `.pf-info-disclosure`, and `.route-stop` layout rules. |
| `js/renderer/*` (12 ES modules) | **Operation TERRAFORM Strategy C WebGL2 Engine (`RENDERER_BUILD = "22"`):** `renderer-interface.js` (`QUALITY_PROFILES`, capability probing w/ `{ alpha: true }` stage preservation), `gpu-resources.js` (`GpuResourceTracker`), `elevation-service.js` (`CanonicalElevationService` `heights.bin` vs `VisualElevationService` 1" DEM + `TerrainBVH` raycaster), `asset-loader.js` (progressive delta+byteplane gzip decode + lazy 4K sat), `terrain-core.js` (`PATCH_N=16`, depth-7 parent-ratio geomorphing, bottom-up 2:1 balance, edge stitching, N/E/S/W sandstone diorama strata walls down to `FLOOR = -1.05`, Route Corridor boost, `step = 2` `+15 km` East Skirt welded to main perimeter), `sky-atmosphere.js` (independent `hazeStrength` Lighting toggle vs geometric `skyBlend`/`platformAlpha`/`groundAlpha` and East-facing `skirtFade`), `terrain-materials.js` (Mandatory Level 1 Base Shading + optional Level 2 HDR/ACES/sRGB PBR w/ `shadowFill`, restrained overview fog, `HI_FREQ = 52.0` + `platformAlpha`-gated diorama `WALL_VS/FS` + biome-textured `EAST_SKIRT` + Plain/Alt/Sat), `route-gpu.js` (`RGBA32F` crisp active route), `carto-gpu.js` (worker DEM handoff + tile VBO cache + settlements + conditional toggles), `camera-controller.js` (orthogonal projection/scale/surface, NW 45° default framing `yaw = 3π/4, pitch = π/4, dist = 107 km, vFov = 36°`, cursor zoom, grab-pan w/ steep uphill screen-plane fallback & pivot lock, orbit w/ post-pan pivot re-anchor, `>= 42 m` valley clearance & non-negative pitch limits, `2D orthoSpread = 0.92`), `quality-manager.js` (bidirectional `60–144 Hz` hysteresis + debounced Dynamic Motion/Settle DPR), `gl2-renderer.js`. |
| `js/app.js` | Map orchestrator (`Gl2Renderer` primary + procedural Strategy B `CanvasTerrain` fallback on `?renderer=canvas` / 2D / unrestored `webglcontextlost`; legacy WebGL1 `GLTerrain` removed), `Camera` compatibility adapter w/ `requestAnimationFrame` `pointermove`/`wheel` input coalescing & guarded `.ground-plane` opacity writes, VELOCITY Build 21/22 marker engine (`MarkerSpatialIndex`, `80+1` persistent DOM slots, `LabelMetrics`, Canvas2D `drawLeaderLines`, dirty-flag idle skip + 60 Hz/20 Hz cadence), runtime cross-version consistency guard, 149 curated `PEAKS`, 126 reference tracks, `climbs` encyclopedia, `window.__alatauAtlasBridge`. |
| `js/cartographia.js` | Lazy-loaded Cartographia controller (`BUILD = "22"`): pack discovery, single-worker PMTiles RPC (`CartoGPURenderer` in WebGL2 mode, batched Canvas2D in 2D/fallback), conditional `Ice`/`Landcover` defaults (`OD-TF-P4-ICE-LC`), pre-rendered settlement pill sprites + dirty-rect `#carto-labels`, `atlas-links.json` reconciliation, optional OSM search & offline pack UI. |
| `js/cartographia-worker.js` | Dedicated Web Worker: PMTiles v3 Range reader (`AEG-04/05/14` HTTP 206 guard verbatim), bounded gzip, `initDem` + `tileGpu` worker triangulation (reflex-safe Eberly hole bridging, standing-lake 15th-pct clamping, settlement extraction), `10 MiB` LRU cache, Transferable handoff. |
| `js/pathfinder.js` | Lazy-loaded PATHFINDER 2.0 Smart Routing (`PF_BUILD = "22"`, reads exclusively Canonical `assets/heights.bin`, `MAX_TARGET_SNAP_M = 50`, `reserve`/`controlled` RU/EN warnings, privacy-first in-memory geolocation, SVG distance elevation chart). |
| `js/pathfinder-worker.js` | Dedicated Web Worker: same-origin HTTP `206` Range decoder, lazy `PF3G` Tier 2 Dijkstra solver with edge unfolding & Canonical Copernicus `assets/heights.bin` `50 m` profile sampling. |
| `js/support.js`, `js/install.js`, `js/i18n.js` | Deferred helpers + RU/EN UI & Help guide localization (with `[data-i18n-ignore]` overlay boundaries). |
| `assets/` & `assets/terraform/` | `assets/heights.bin` (`2,626,050 B`) & canonical data untouched; 4 old terrain `.webp` removed; `assets/terraform/` holds deterministic 1" Visual DEM, East Horizon Skirt, lossless `ao-shadow.png`, WorldCover/S2 biome/micro-detail maps, lazy `satellite-4k.webp`, `ATTRIBUTION.txt`, `provenance.json`. |
| `assets-manifest.json` | 87 entries (`sha256`, `bytes`, `mime`); `build = "22"`; **20,655,919 bytes**. |
| `data/cartographia/` & `data/pathfinder/` | Preserved `mf-a5e15a505fc2` (`8,445,828 B`) and `pf-672e2ecd59a7` (`10,637,814 B`) byte-identical. |
| `sw.js` | `BUILD = "22"`, `atlas-shell-v22`, 12 `js/renderer/*.js` in `APP_SHELL`, `.gz` runtime caching & MIME check, atomic 87-file core pack, isolated optional `atlas-c2-v1-<packId>` & `atlas-pf-v1-<packId>` caches, HTTP `206` Range synthesis, failed-upgrade recovery preserving prior caches. |
| `_headers`, `scripts/build-public.mjs`, `scripts/terraform/` | Cloudflare policy, allowlist public bundler (`141` files / `40,805,990 B` / `38.916 MiB`), and deterministic C/Node terrain pipeline. |

### Final rendering and quality contract

The visual DEM samples R32F with RG8 fallback. Canonical route elevations still use assets/heights.bin. HIGH targets DPR 1.35/detail 1 during motion and 1.50/detail 2 after settling on capable displays. The quality manager retains motion DPR for 380 ms after the last moving frame. With labels off, placeLabels calls placeWeather(usedOff) to hide or position the weather layer, then allows the next frame to be scheduled. Active queries, preparation and the settling tail remain separate in R3.

The [measured timing exceptions](operations/TERRAFORM/PHASE_V_FINAL_CLOSURE_REVIEW/PERFORMANCE_LOCK.md) are limited to the accepted ledger. They do not change the runtime policy or the test budget.

## 2. Boot and readiness

Early inline bootstrap handles language selection and a pending Enter click before deferred scripts run (`app → support → install → i18n`). `js/app.js` runs progressive WebGL2 startup so deferred route/detail assets do not inflate first-overlay transfer (`<= 9.5 MiB` budget):

1. **Map core (`start()`)** — WebGL2 path fetches 1" Visual DEM (`heights-1arcsec.bin.gz`) + `ao-shadow.png` + `biome-atlas.webp` + `surface-masks.png`, reconstructs elevation synchronously (`buildElevationFromVisualDem`), hides `#map-loading`, publishes UI readiness, and triggers first `draw()` + `atlas:map-ready` (Canvas fallback fetches `assets/heights.bin` lazily in `useCanvasFallback()`).
2. **Post-overlay hydration (`atlas:carto-ready`)** — `Cartographia` dispatches `atlas:carto-ready` upon first vector overlay, triggering lazy fetch of `detail-*.webp` procedural material array, catalog `-sm.webp` thumbnails, and `pathfinder.js` `init()` (or eagerly on user peak/route click), while `summit-tracks.json` loads on demand.

## 3. Published state, events & helpers

`window.__atlasDataState` and event `atlas:data-state` track six domains: `ui` (`shellReadyAt`, `firstFrameAt`), `tracks` (`loading`/`ready`/`error`, `count`, `attempts`, `error`), `weather` (`idle`/`loading`/`ready`/`partial`/`error`, `fromCache`), `avalanche` (`loading`/`ready`/`error`, `mode`, validity), `sources`, and `offline` (mirrored from `atlas:offline-status`; worker copy is `window.__atlasOfflineStatus`). Harnesses rely on three events: `atlas:map-ready`, `atlas:data-state`, `atlas:offline-status`.

Public helpers:
- `window.__alatauTracksReady` — returns in-flight promise (rejects on error) or resolves with current `summitTracks` (`[]` on failure; inspect failure via `atlas:data-state` or `__alatauTracks.state`).
- `window.__alatauTracks.reload()`, `__alatauWeather.reload()`, `__alatauAvalanche.reload()` — explicit retries.
- `window.__alatauOffline.status()`, `.retry()`, `.verify()` — post command with unique `requestId`, resolve with matching `requestId` (`status:"error"` on failure; `{ status:"timeout", requestId }` after 120 s; `null` if no active worker), cleaning up timers on every settle path including concurrent calls.

## 4. Route data invariants

`acceptSummitTracks(list)` validates the entire array (array type, object items, non-empty string `peak`, `coords` with ≥2 finite `[lon, lat]` pairs) before mutating state; invalid input leaves previous routes intact. `summitTracks.length = 0` + `push` and `tracksByPeak.clear()` + `set` preserve outer collection identities, then `refreshRouteCard()` and `requestDraw()` run. Nested per-peak arrays/track objects are rebuilt from parsed JSON (accepted risk `L1`). Dataset: **126 tracks** across **90 peaks** (see `docs/DATA_STANDARD.md`).

## 5. Service worker lifecycle

| Cache | Purpose |
| --- | --- |
| `atlas-shell-v22` / `atlas-shell-stage-v22` | Navigation shell, versioned JS/CSS, icons (staged atomic install + `isHtmlBuildCompatible()` check). |
| `atlas-assets-v22-gN` / `atlas-assets-v22-stage` | Published 87-file generation pack / staging area (`matchPriorVerifiedAsset()` fallback if interrupted). |
| `atlas-c2-v1-<packId>` / `atlas-c2-v1-stage` | Isolated optional Cartographia pack cache + HTTP 206 Range responder (`current.json` network-first online). |
| `atlas-pf-v1-<packId>` / `atlas-pf-v1-stage` | Isolated optional Pathfinder pack cache + HTTP 206 Range responder (`current.json` network-first online). |
| `offline-state?v=22` | State marker stored inside the shell cache. |

- **Install / Activate:** `install` fetches shell with `cache: "reload"` into staging, verifies `isHtmlBuildCompatible()`, promotes atomically, deletes staging. `activate` claims clients, restores active generation from state marker, broadcasts `{ type: "atlas:sw-activated", build: BUILD }`, and arms a 20 s fallback to start the pack if no page reports ready.
- **Offline pack:** validates `assets-manifest.json`, revalidates or fetches each file (`NETWORK_TIMEOUT_MS = 15000`, checks HTTP status, response type, bytes, MIME, SHA-256), promotes to `atlas-assets-v22-gN`, writes `offline-ready?v=22`, publishes `ready: true`, and only then deletes all older `atlas-shell-v*` / `atlas-assets-v*` generations, staging, and legacy `map-v13`/`avalanche-v1` (C2/PF packs and unknown vendor keys are preserved). Failed rebuilds keep `ready: true` and the prior verified generation; auto-retries cap at `MAX_RETRIES = 3`; `atlas:retry-offline`/`atlas:verify-offline` force rebuild; `offlineStatus()` requires both state and generation markers. Integrity hashes run only during pack build/verify, not ordinary launches.

## 6. Fetch handling & timeouts

| Request | Timeout | Fallback |
| --- | --- | --- |
| Map core (`heights.bin`, textures) | `CORE_TIMEOUT_MS = 20000` | Core error state; shell stays up. |
| Route JSON / Source metadata | `REQUEST_TIMEOUT_MS = 15000` | `tracks`/`sources` error; prior routes kept. |
| Weather (Open-Meteo) | `REQUEST_TIMEOUT_MS = 15000` | `partial`/`error`; cached data labelled `offline • time`. |
| Avalanche JSON | `REQUEST_TIMEOUT_MS = 15000` | Network-first → `avalanche-v1` → explicit `no-data` doc; sample/expired labels. |
| SW asset fetches / Page command | `NETWORK_TIMEOUT_MS = 15000` / 120 s | Prior generation kept / `{ status:"timeout", requestId }`. |

Navigation is network-first then shell cache (`fresh` write awaited inside `waitUntil` + `respondWith`). Other same-origin GETs are cache-first (shell, then active generation) with timed network fallback, awaited `cache.put`, and `Response.error()` on failure (never rejected `respondWith`). Cross-origin requests pass through untouched. `sw.js` never reads/writes `localStorage` or IndexedDB; existing keys (`alatau.lang`, `alatau-atlas.saved-places`, weather/avalanche caches, unknown vendor keys) stay untouched.

## 7. Versioning, security & known limitations

- **Version contract:** `BUILD = "22"` (`sw.js`, `js/cartographia.js`), `PF_BUILD = "22"` (`js/pathfinder.js`), `ASSET_BUILD = "22"` (`js/app.js`), `RENDERER_BUILD = "22"` (`js/renderer/renderer-interface.js`), `<meta name="atlas-build" content="22" />` (`index.html`), `assets-manifest.json.build = "22"`, and all local `?v=22` URLs (`index.html`, `css/main.css`, `js/*.js`) must match and are enforced by `scripts/build-public.mjs`. `_headers` sets `/assets/*`, `/js/*`, `/css/*`, `/data/cartographia/packs/*`, `/data/pathfinder/packs/*` `immutable` and `index.html`, `sw.js`, `assets-manifest.json`, `/data/cartographia/current.json`, `/data/pathfinder/current.json`, `/data/*` `must-revalidate`.
- **Boundaries:** static site (no backend/auth/secrets); `dist` is an allowlist (refuses symlinks, docs/tests/logs, unlisted assets, and excludes `data/avalanche-zones.geojson`), **not** access control on public GitHub (`F4`).
- **Known gaps:** `N4` (empty `Content-Type` accepted; check production headers before release); `M4` (Cloudflare `_headers`, HTTP 206 Range, subpath, real worker overlap, eviction, abort, installed PWA, Firefox/WebKit/iOS Safari unverified); `M6` (UI view/filter settings unpersisted); `L1` (nested track object identity); real-device mobile FPS (`F9`) unverified; `C2-A`/`R1–R6` missing; ODbL 1.0 legal classification (`OD-G67-02`) pending Stage 13.

See [`STATUS.md`](STATUS.md), [`DATA_STANDARD.md`](DATA_STANDARD.md), [`DEPLOYMENT.md`](DEPLOYMENT.md), [`DECISIONS.md`](DECISIONS.md), [`tests/README.md`](../tests/README.md), and `docs/operations/PHOENIX/`.
