# Decision log — Alatau Atlas

This log is append-only. Each decision gets a stable ID. Do not rewrite history; add a new
entry that supersedes an old one. `pending` and `deferred` are not approvals.

## Engineering decisions

| ID | Date | Status | Decision | Rationale / scope |
| --- | --- | --- | --- | --- |
| D-001 | 2026-11-29 | IMPLEMENTED | Foundation Phase II covers documentation, the Phoenix/Foundation archive and the public-build tool. It does not change application functionality, design, geodata or resource bytes. | Keeps the engineering foundation separate from product changes. |
| D-002 | 2026-11-29 | IMPLEMENTED | `docs/BACKLOG.md` and `docs/ROADMAP.md` are separate files. | BACKLOG holds requirements/ideas/P0–P3; ROADMAP holds horizons/dates. |
| D-003 | 2026-11-29 | IMPLEMENTED | The engineering lifecycle has 13 stages, including repeated independent review after fixes, manual acceptance, commit authorization, preview and separate publication authorization. | Prevents review fixes from bypassing review and keeps commit/publication separate. |
| D-004 | 2026-11-29 | IMPLEMENTED | The 11 main documents are the ones listed in `AGENTS.md` §6. Archive/provenance files under `docs/operations/` are additional. | One unambiguous document count. |
| D-005 | 2026-11-29 | IMPLEMENTED | Historical Phoenix reports are **copied**, not moved, into `docs/operations/PHOENIX/`. Originals stay in place. | Preserves historical evidence and existing links. |
| D-006 | 2026-11-29 | IMPLEMENTED | Geo-object IDs are frozen primary keys across the six anchors in `docs/DATA_STANDARD.md`. | Prevents breaking saved places, routes, photos, levels and audit links. |
| D-007 | 2026-11-29 | IMPLEMENTED | The decision register is named `docs/DECISIONS.md` everywhere. | One name for one document. |
| D-008 | 2026-11-29 | IMPLEMENTED | The public build is an allowlist (`scripts/build-public.mjs`), assembled in a temporary directory, verified recursively and swapped into place. | No denylist can accidentally publish docs, tests, logs or internal files. |
| D-009 | 2026-11-29 | IMPLEMENTED | Document length limits are recommendations, not hard limits. | Complete, verifiable content takes priority over an arbitrary line count. |
| D-010 | 2026-11-29 | IMPLEMENTED | N4 and M4 are tracked as P0 publication risks in `docs/STATUS.md` and `docs/BACKLOG.md`. | They were open Phoenix risks that must not disappear. |
| D-011 | 2026-11-29 | IMPLEMENTED | `js/support.js`, `js/install.js` and `js/i18n.js` are part of the versioned build surface, together with `js/app.js`, `css/main.css`, `index.html`, `sw.js` and `assets-manifest.json`. | They carry `?v=14` and must change together on a release. |
| D-012 | 2026-11-29 | IMPLEMENTED | `dist` is an allowlist output, not an access-control boundary. Internal documents in a public GitHub repository remain public unless their location is changed. | Prevents a false sense of secrecy. |
| D-013 | 2026-11-29 | IMPLEMENTED | The build tool refuses symlinks, forbidden directories/extensions, unlisted assets and unsafe output paths; it refuses to replace a non-empty directory without its own marker. | Safe, repeatable output replacement. |
| D-014 | 2026-11-29 | IMPLEMENTED | Parallel work uses a lightweight “one dependent file set — one writer” protocol, with explicit transfer and a waiting queue. It is not Nexus. | Allows independent work without pretending to have a full scheduler. |
| D-015 | 2026-11-29 | IMPLEMENTED | Archived evidence records author, date, environment, source path and SHA-256. Missing originals are marked unavailable and are not reconstructed. | Honest provenance. |
| D-016 | 2026-11-29 | IMPLEMENTED | Archive SHA-256 manifests verify local bytes only; clone-only reproducibility is NOT VERIFIED while `*.log` files are ignored by Git. G15 remains pending the owner's decision; no ignore exception or forced add was made. | Prevents a local checksum check from being presented as proof of Git tracking. |
| D-017 | 2026-11-29 | IMPLEMENTED | The canonical 11 main documents are listed in `AGENTS.md` §6: ten created documentation files plus the modified `README.md`. The signed implementation report is not rewritten; `docs/operations/FOUNDATION/CLARIFICATIONS.md` is the separate supplement. | Clarifies wording without editing a signed historical report. |
| D-018 | 2026-11-29 | IMPLEMENTED | Foundation did not modify application files. The uncommitted build-14 changes already present in the working tree belong to Operation Phoenix, not Foundation; 94 allowlisted files were re-hashed before and after the refinement and are identical. | Correct attribution of working-tree changes. |
| D-019 | 2026-11-29 | IMPLEMENTED | The generated `dist` exceptions in `.gitignore` are `/dist/`, `/dist.build-public.json`, `/dist.tmp-*/` and `/dist.old-*/`; their documentation was completed. The `*.log` rule was not relaxed. | Accurate build-hygiene description; D-016/G15 preserved. |
| D-020 | 2026-11-29 | IMPLEMENTED | Missing originals stay **NOT AVAILABLE** and are not reconstructed. The received Seaglass `FINAL INDEPENDENT RECHECK` text is archived verbatim in `docs/operations/FOUNDATION/`; it is the earlier Phoenix CONDITIONAL PASS round and does not close F1. | Honest provenance; distinct review rounds are not merged. |
| D-021 | 2026-11-29 | IMPLEMENTED | Archive-correction: the earlier Seaglass file is explicitly attributed to Operation Phoenix and kept; the correct Foundation `INDEPENDENT IMPLEMENTATION REVIEW` text is archived verbatim with provenance and SHA-256. `docs/DEPLOYMENT.md` §10 now lists all four generated `dist` paths and the clone caveat. | Correct identification without destroying an original; D-4/D-5 of the independent review addressed. |

**Scope note (D-016–D-021):** these rows record executor engineering clarifications and
documentation fixes with status IMPLEMENTED. They are **not owner approvals** and do not close
F1–F4, G6, G15 or any publication blocker. Pending/deferred owner decisions remain pending.

## Owner decisions (pending)

| ID | Status | Decision | Why it is needed | Trigger |
| --- | --- | --- | --- | --- |
| F1 | PENDING | Accept the Seaglass targeted recheck (36/36 PASS) as closure of Phoenix review, and provide its full text for `docs/operations/PHOENIX/external/` (or `TARGETED_FINAL_RECHECK.md`) with SHA-256, date and author. | Manual acceptance needs an archived basis. | Before stage 10. |
| F2 | PENDING | Manually accept build 14: accept / accept with conditions / reject. | No commit without acceptance. | Stage 10. |
| F3 | PENDING | Authorize the local commit: branch, number of commits, messages. The proposed split is (a) application, (b) documentation + build tool. | Commit is a separate owner decision. | Stage 11. |
| F4 | PENDING | Decide where internal documents live (repository / outside / private repository) and approve the public allowlist in `docs/DEPLOYMENT.md`. | Determines what the world sees through GitHub and the deployed site. | Before preview/publication. |

## Deferred decisions

| ID | Status | Decision | Trigger |
| --- | --- | --- | --- |
| G1–G12 | DEFERRED / DETAILS UNAVAILABLE | The Foundation plan refers to G1–G12 but the detailed list was not present in the available source material. The IDs are reserved; they are **not reconstructed** here. The owner/architect must supply the list before they can be actioned. | When the detailed list is provided. |
| G13 | DEFERRED | Verify N4: production `Content-Type` for every manifest file. | Before publication. |
| G14 | DEFERRED | Verify M4: production Cloudflare `_headers`, subpath, real old+new workers, cache eviction, stream abort, installed PWA. | Before publication. |
| G15 | DEFERRED | Decide whether archived `.log` files should be tracked in Git despite `*.log` in `.gitignore`. | Before committing the archive. |
| G16 | DEFERRED | Choose a code licence and add `LICENSE` (same as F4/G6 in older numbering). | Before describing the project as open source. |
| G17 | DEFERRED | Remove demo avalanche assessments from the public UI or commission professional validation. | Before public release. |
| G18 | DEFERRED | Decide whether to add persistence for custom view/label/contour/height-scale/weather-hour/filter settings (accepted risk M6). | Only as a new feature task. |

**G15 clarification (D-016, 2026-11-29):** G15 is still **PENDING** the owner's decision. The
archive SHA-256 manifests were not treated as proof that `*.log` files are tracked; no
`.gitignore` exception was added and no log was force-added. This note does not change the
original G15 row and does not approve anything.

## Build 15 / Cartographia owner decisions (2026-12-03)

| ID | Date | Status | Decision | Trigger / scope |
| --- | --- | --- | --- | --- |
| OD-G67-01 | 2026-12-03 | ACCEPTED | Accept `mf-523e6ca056dd` (`mountain-first-v1`, with `c4-38e7bd229621` preserved) and disclosed limitations as Build 15 baseline. | Stage 5 baseline (`BUILD_14_CHECKPOINT.md` §2). |
| OD-G67-02 | 2026-12-03 | ACCEPTED FOR PLANNING | Confirm ODbL 1.0 obligations (permanent UI attribution, `LICENSE-ODbL-1.0.txt`, derivative-database availability notice/hosting plan); formal legal review required before Stage 13. | Enforce before Stage 13 publication. |
| OD-G67-03 | 2026-12-03 | ACCEPTED | Minimal Stage 12 device/browser matrix: 1 physical iOS Safari, 1 physical Android Chrome, macOS Safari/Firefox/Chrome, installed PWA. | Before Stage 12 sign-off. |
| OD-G67-04 | 2026-12-03 | ACCEPTED / COMPLETED | Option A: commit Build 14 checkpoint (`d66a4ee`) cleanly before Build 15 edits. | Completed at `d66a4ee` (`F1`/`F2` formal Build 14 closure still pending). |
| OD-G67-05 | 2026-12-03 | ACCEPTED | Same-origin `dist/data/cartographia/packs/mf-523e6ca056dd/` with Cloudflare `_headers` immutable + Range support. | Build 15 allowlist & `_headers`. |
| OD-G67-06 | 2026-12-03 | SATISFIED | Authorize Build 15 Integration Plan (`docs/operations/BUILD_15/PLAN.md`). | Completed. |
| OD-B15-01 | 2026-12-03 | ACCEPTED | Retain Build 14 safe-area, mobile ergonomics, and glassy-control polish (+155 lines in `css/main.css`) on top of Nov 28 reference. | Build 15 integration. |
| OD-B15-02 | 2026-12-03 | ACCEPTED | Default curated 149-object list unchanged; opt-in *"Объекты карты (OSM)"* toggle + separate search subsection below curated matches. | Build 15 integration. |
| OD-B15-03 | 2026-12-03 | ACCEPTED | Approve `docs/operations/BUILD_15/PLAN.md` for Executor Stage 5 implementation, including removal of expired demonstration avalanche layer (`P0-03`/`G17`) from public UI, SW, and `dist`. | Stage 5 Build 15 implementation. |

## Operation UNIFICATION owner decisions (2026-12-04)

| ID | Date | Status | Decision | Trigger / scope |
| --- | --- | --- | --- | --- |
| OD-UNI-13 | 2026-12-04 | ACCEPTED | Owner manual acceptance of Build 15 Operation UNIFICATION: **9/9 PASS** (stage 10). Independent audit closure (`docs/operations/UNIFICATION/AUDIT_CLOSURE.md`): **READY FOR FINALIZATION**; `F-01`/`F-02`/`F-03` **CLOSED**; automated tests **34/34** (`9+12+13`); Mountain First `10/10` unchanged; invariants `1,180/137/274/906/79/7/0`. Recorded in `docs/operations/UNIFICATION/FINALIZATION.md`. | Stage 10 complete. Stage 11 (commit) is a separate decision (`OD-UNI-15`). |
| OD-UNI-14 | 2026-12-04 | ACCEPTED | Residual Safari 26.2 lag on Apple Silicon at certain zoom levels is accepted as a **non-blocking known limitation** of Build 15 (documented in `AUDIT.md` §7 and `AUDIT_CLOSURE.md` §10; software-rendered numbers are not a product FPS claim). No global optimization is performed under UNIFICATION scope. **Closes observation `O-7`** (Safari acceptance is now formally recorded). A separate performance task may address it later. | Recorded limitation; not a UNIFICATION release blocker. |
| OD-UNI-15 | 2026-12-04 | COMPLETED | Authorize the local final commit of Build 15 + Operation UNIFICATION: 324 files (exact list `docs/operations/UNIFICATION/COMMIT_FILELIST.txt`), proposed message `feat(atlas): complete UNIFICATION and independent audit closure`. **Completed 2026-12-05:** Owner authorized fixing completion on the basis of commit `fd3d6636d36ac447ec6f1a7bde7272c5a8755100` ("feat(atlas): complete UNIFICATION and independent audit closure", 2026-12-04, `sqwuak1`); its 324 committed paths match `docs/operations/UNIFICATION/COMMIT_FILELIST.txt` exactly (`diff` empty). Commit is local-only (not pushed). The Build 16 working tree (Phase II + AEGIS Phase IV + Phase V + docs) is committed **separately** as Build 16 — AEGIS (`feat(atlas): Build 16 AEGIS security corrections (Phase II + IV + V closure)`; `docs/operations/AEGIS/COMMIT_FILELIST.txt`); see `docs/operations/AEGIS/FINALIZATION.md`. | Stage 11 (UNIFICATION) complete; Build 16 stage-11 commit authorized & created locally; stages 12–13 remain separate. Not a public Security Gate pass. |
| OD-PF-01..OD-PF-12 | 2026-12-05 | IMPLEMENTED (Stage C; physical/Safari/commit gates open) | Owner authorized Operation PATHFINDER Phase III Stage C local integration (`Build 16 -> Build 17`): hybrid Tier 1 (`Varint-ZigZag`) + lazy Tier 2 Worker graph (`graph.pf1`), strict `<= 50 m` lake policy (no artificial water-center connectors), `candidate_unverified` labeling for unconfirmed trailheads/stops/junctions, comparable-category `detour <= 1.60x` preserving bus options, DEM 5 m hysteresis, immutable 126 tracks & `climbs` (70/165), untouched Mountain First `mf-523e6ca056dd`. Unresolved: ground check of `th-west-edelweiss` / `th-east-shymbulak` / `th-east-kerey-memorial` (`OD-PF-02`), physical route passability/safety, visual restoration into Mountain First (`OD-PF-10`), Safari/iOS WebKit verification, Stage 10–13 Owner approvals, and Public Security Gate (`AEGIS`). | Recorded in `docs/operations/PATHFINDER/IMPLEMENTATION.md`, `VERIFICATION.md`, and `OWNER_MANUAL_CHECKLIST.md`. |
| OD-PF-13 (PATHFINDER 2.0) | 2026-12-05 | IMPLEMENTED (Build 18; superseded locally in working tree by Build 19) | Owner redirected UX to Smart Routing + Geolocation while keeping the Phase III engine (`pf-e7fe3e5ba22c`, `1,317` Tier 1 variants, lazy Tier 2 `graph.pf1`), `126` tracks, `climbs` (`70/165`), `1,180` objects, and Mountain First untouched: added local-only `#locate-me`/`#geo-stop`/`#user-geo-layer`, single-route automatic selection, `150 m` accuracy / `25 m` / `5 s` hysteresis thresholds, and simplified card UI without vertical word wrapping. Safari/iOS WebKit verification and Stage 10–13 / AEGIS gates remain open. | Recorded in `docs/operations/PATHFINDER/SMART_ROUTING_IMPLEMENTATION.md` and `SMART_ROUTING_VERIFICATION.md`. |
| OD-PF-14 (PATHFINDER 2.0 Phase IV) | 2026-12-05 | IMPLEMENTED (Build 19; owner functionally accepted, preserved verbatim in Build 20) | Owner authorized lifting Mountain First road/trail visual exclusion **strictly** for visual road and pedestrian trail restoration plus fixing route geometry accuracy (`PF-BUG-01`), elevation profile scaling (`PF-BUG-02`), and empty provenance box (`PF-BUG-03`): upgraded `graph.pf1` to `PF3G` (`pf-672e2ecd59a7`, full `Varint-ZigZag` DP-`1.5 m` intermediate vertices + lazy Copernicus DEM `50 m` sampling), built reproducible versioned pack `mf-a5e15a505fc2` (`15,189` `mountain_paths` / `1,934.75 km` + `9,634` `roads` / `4,351.01 km`, full-line `>= 800 m` crossing preservation, `AEG-13` `g2bExtractSha256` recorded), batched Canvas2D strokes with `z11`/`z13+` LODs and default-on `#carto-paths`. Preserves `1,168` catalog byte-identically, `1,180` objects, `126` tracks, and `climbs` (`70/165`). Independent audit, Safari/WebKit, ground checks (`OD-PF-02`), Stage 11–13, and AEGIS gate remain open. | Recorded in `docs/operations/PATHFINDER/ROUTE_ACCURACY_REPORT.md`, `TRAIL_NETWORK_RESTORATION.md`, and `CORRECTIONS_VERIFICATION.md`. |
| OD-VEL-01..OD-VEL-04 (Operation VELOCITY Phase II) | 2026-12-05 | IMPLEMENTED (Build 20; ready for Owner Safari verification & independent audit) | Owner authorized Marker Engine Optimization (`Build 19 → Build 20`) adopting Neon High's architecture: `OD-VEL-01` Option A (DPR-scaled Canvas2D `#leader-lines-canvas` replacing 243 SVG primitives with pixel-identical strokes/halos/dots), `OD-VEL-02` Option A (promote filtered objects to Tier 1 only on text search / photo / saved filter OR `activeFilterCount <= 120`), `OD-VEL-03` Option A (dirty-flag idle skip + 60 Hz fast re-project / 20 Hz full solve + immediate settle), and `OD-VEL-04` (real Safari macOS / iOS WebKit verified manually by Owner; never substituted with Chrome metrics). Eliminated `P0-A` infinite `i18n.js` observer loop & detached-node leak (`350,387 → 0`), `P0-B` pre-collision DOM mutations & forced layouts (`0` `childList` mutations, Canvas2D `LabelMetrics`), added `24×20` world-space spatial index (`20/20` poses, `100%` recall) and `48 px` $O(1)$ collision grid + variant/anchor hysteresis (`-53%` to `-71%` churn). Preserves all `1,180` objects, visual lock, and `24/24` Build 19 protected data files byte-identically. Safari manual acceptance, independent audit, Stage 11–13, and AEGIS gate remain open. | Recorded in `docs/operations/VELOCITY/IMPLEMENTATION.md`, `PERFORMANCE_COMPARISON.md`, `VERIFICATION.md`, and `OWNER_MANUAL_CHECKLIST.md`. |
| D-022 / OD-PF-15 (Build 21 Audit Remediation) | 2026-12-06 | IMPLEMENTED (Build 21; awaiting independent closure review & Owner Stage 10–11) | Remediated `PF-AUD-01..10` and VELOCITY `F-01..12` under Owner-authorized audit remediation: (1) unified Tier 1 & Tier 2 target-snap cap `MAX_TARGET_SNAP_M = 50` in `js/pathfinder-worker.js` while preserving lake shore exclusion (`OD-PF-04`); (2) reconciled `PF-12` (`docs/operations/PATHFINDER/ACCEPTANCE_CRITERIA.md`) with Owner-authorized Build 19 trail restoration (`OD-PF-14`: `mountain_paths` remains a separate default-on `cartographic_only` layer, superseding `OD-MF-02` temporary off-default); (3) documented `PF-AUD-03`/`04` MVT `3` service-loop drop & quantization as `ACCEPTABLE RESIDUAL` without artificial geometry; (4) added `reserve`/`controlled` RU/EN warnings (`PF-10`), `test_pack.py`, pre-rendered Canvas2D settlement sprites + dirty-rect clear (`js/cartographia.js`) & pooled marker structs (`js/app.js`), cross-version build-consistency guard (`sw.js`, `index.html`, `js/app.js`, `tests/build-consistency-regression.mjs`), strict 60 Hz `V-10`, benchmark timeouts & partial save, and unpinned `static-harness.mjs`/`sw-node-harness.mjs`. Residual `Orbit+Zoom` cold-frame outliers (`N=2500`/`5000`), unverified external Playwright, and Build 21 real-Safari `OD-VEL-04` remain open. | `docs/operations/PATHFINDER/FINAL_AUDIT_CORRECTIONS.md`, `docs/operations/VELOCITY/FINAL_AUDIT_CORRECTIONS.md`, `docs/operations/VELOCITY/FINAL_VERIFICATION.md`. |

## Build 21 finalization owner decisions (2026-12-07)

| ID | Date | Status | Decision | Trigger / scope |
| --- | --- | --- | --- | --- |
| OD-PF-16 | 2026-12-07 | ACCEPTED | Owner manual acceptance of Build 21 (Stage 10) as the PATHFINDER delivery: Chrome works excellently; Safari works smoothly with minor micro-stutters acceptable; routes and elevation profiles display correctly; geolocation works. Recorded in `docs/operations/PATHFINDER/FINALIZATION.md` §1–§2. | Stage 10 complete. Stage 11 is `OD-FIN-01`. |
| OD-VEL-05 | 2026-12-07 | ACCEPTED | Owner manual acceptance of Build 21 (Stage 10) as the VELOCITY delivery: Chrome excellent; macOS Safari smooth with minor micro-stutters accepted; performance and visual delivery accepted. Closes the Owner-side macOS Safari part of `OD-VEL-04`; **iOS WebKit remains NOT VERIFIED** because it was not separately reported. Recorded in `docs/operations/VELOCITY/FINALIZATION.md` §2. | Stage 10 complete. Not an iOS or public-release verification. |
| OD-PF-17 | 2026-12-07 | ACCEPTED | Owner explicitly accepts the disclosed residual limits as permanent/non-blocking, with originals labels **unchanged**: `AC-05` `PARTIAL` (`run5` PASS A `57.7 FPS`, `0` LT); `AC-14` `PARTIAL` (`N=2500` Orbit+Zoom cold-frame `4.1`/`4.5 ms`, `p99 ≤ 2.2 ms`); `AC-15` `PARTIAL` (`N=5000` one `8.3 ms` cold frame, `p99 ≤ 2.9 ms`); `PF-AUD-03` `ACCEPTABLE RESIDUAL` (`3` tiny closed `highway=service` loops, `0.0024%` of road length); `PF-AUD-04` `ACCEPTABLE RESIDUAL` (MVT quantization inflates tile-measured lengths `~12–13%`, routing/DEM unaffected). No pack change, synthetic geometry, threshold change or test weakening. | Finalization acceptance; no public-release effect. |
| OD-FIN-01 | 2026-12-07 | COMPLETED | Authorize the local Build 21 commit: message `feat(atlas): finalize Build 21 PATHFINDER and VELOCITY`; exact path list `docs/operations/PATHFINDER/COMMIT_FILELIST.txt`. **Local only; no push, no preview, no deployment, no publication.** `dist` remains generated/uncommitted. Public Security Gate remains **OPEN**. | Stage 11 complete. Stages 12–13 remain separate and not granted. |

**Build 21 count reconciliation (`OD-PF-16`/`OD-VEL-05` scope):** the audit's `1,180` unified objects and the UI's default `1,023` are both correct. `157` OSM objects of class `unnamed_peak`/`unnamed_saddle` (category `elevation_point`) are omitted from the default unfiltered catalog browse by the already-approved `OD-UNI-03 Option A`; they remain in the unified catalog, on the map, in the spatial index and searchable. Reproducible evidence: `docs/operations/PATHFINDER/finalization_evidence/catalog-count-reconciliation.json`. **No data loss.**

## Technical debt register — Operation UNIFICATION (2026-12-04)

Non-blocking items carried from the independent audit (`AUDIT.md` §10, `AUDIT_CLOSURE.md` §9–10).
`RESOLVED`/`CLOSED` rows are historical records; `OPEN`/`DEFERRED` items remain pending owner
scheduling.

| ID | Severity | Status | Item | Disposition |
| --- | --- | --- | --- | --- |
| F-04 | P3 | OPEN | Worker `206` path does not validate `Content-Range` (`js/cartographia-worker.js`) | Additional check before public release (`STATUS.md` §4) |
| F-05 | P3 | DEFERRED | C2 `Range` reads materialize the full cached archive per tile (`sw.js`) | Future optimization operation |
| F-06 | P3 | DEFERRED | Dead `hitTestLabel` / `lastPlacedCartoBoxes` path (`js/cartographia.js`); related `O-5` | Planned code cleanup |
| F-07 | P3 | OPEN | Unescaped `innerHTML` for catalog names (`js/app.js`) | Additional check before public release (`STATUS.md` §4) |
| F-08 | P3 | RESOLVED | Stale figures / test-title drift in `STATUS.md` / `IMPLEMENTATION.md` | Resolved by corrections + finalization documentation (2026-12-04) |
| O-1 | observation | DEFERRED | Test process can outlive the result (CI stall risk) | Future test-infra task (`process.exit` / harden `CdpClient.close`) |
| O-2 | observation | DEFERRED | Auto-retry re-entry in `refreshOfflineStatus()` (theoretical, not observed) | Future cartographia/SW task |
| O-3 | observation | DEFERRED | Reconciliation data is in the SW shell; a transient first-visit failure defers core shell install | Future SW task (most worth scheduling) |
| O-4 | observation | DEFERRED | Degraded-notice discoverability (layers panel, not global) | UX task |
| O-5 | observation | DEFERRED | Dead code `queryVisibleCatalogItems()` | Part of the F-06 cleanup |
| O-6 | observation | NOTE (documented) | Gap note rounds to 10 m (`606.4 m` → `610 м`) | Accepted card convention; no action |
| O-7 | observation | **CLOSED** (2026-12-04) | Owner's Safari acceptance was not recorded in `DECISIONS.md` | Closed by `OD-UNI-14` |

## Operation TERRAFORM owner decisions (2026-12-09)

| ID | Date | Status | Decision | Trigger / scope |
| --- | --- | --- | --- | --- |
| `OD-TF-P3-01` | 2026-12-09 | ACCEPTED | Boot into **Option A: `Realistic` (pinhole perspective, universal `1.0×` scale, natural lighting & atmosphere)** framing the range interactively without a long mandatory intro animation, keeping `Tabletop (1.0×)` and `2D` one click away and preserving explicit user perspective selection. | Stage P2 initial view & `#lens-choice` default. |
| `OD-TF-P3-02` | 2026-12-09 | ACCEPTED | Adopt **Option A (Modern Map / Google Earth Gesture Standard)**: Left-drag = Grab-to-Pan on terrain; Right-drag / Middle-drag / `Shift`/`Ctrl`/`Alt` + Left-drag = Target-Orbit; Wheel = Zoom-to-cursor (`<= 2 px`); trackpad & mobile gestures per `CAMERA_INTERACTION_CONTRACT.md`; update RU/EN hints; prevent browser gesture conflicts and accidental clicks during drag. | Stage P2 `CameraController` & RU/EN guide hints. |
| `OD-TF-P3-03` | 2026-12-09 | ACCEPTED WITH CONDITIONS | **Option A (Lean Asset Architecture)**: keep `assets/heights.bin` (`2.50 MiB`) byte-identical for Pathfinder Tier 2 & reconciliation; use independent Visual `1"` CopDEM (`heights-1arcsec.bin.gz`); delete the 4 legacy base textures (`relief`, `satellite`, `plain`, `altitude.webp`) ONLY after verifying consumers & procedural `CanvasTerrain` hillshade fallback; keep lazy `satellite-4k.webp` at full 4K (no downscaling just to hit `36 MiB`); `37.92 MiB` remains a projection until Build 22 `./dist` is measured (`<= 36 MiB` Target, `<= 40 MiB` Acceptable; cold transfer `<= 9.0/9.5 MiB`). | Stage P0/P6 `assets-manifest.json` & `dist` budget. |
| `OD-TF-P3-04` | 2026-12-09 | ACCEPTED | **Option A (Dynamic Motion/Settle DPR)**: `HIGH` (`1.35` motion / `1.50` settle), `BALANCED` (`1.20` motion / `1.35` settle), `ECO` (`1.00` / `1.00`), subject to zero visible flicker/thrashing/resize micro-freezes, Vector Quality Lock (crisp route & vectors regardless of internal DPR), real device DPR accounting, full settle sharpness restoration, and actual GPU `p50/p95` measurements (pixel count reduction alone is not proof). | Stage P5 `quality-manager.js`. |
| `OD-TF-P3-05` | 2026-12-09 | ACCEPTED WITH CONDITIONS | **Option A (Lean Strategy B Fallback)**: WebGL2 Strategy C primary (`R16F` → `RG8` fallback; GPU vectors → Canvas2D Cartographia fallback) + procedural `CanvasTerrain` software fallback when WebGL2 is unavailable/unrestorable. Legacy WebGL1 `GLTerrain` may be removed from public `dist` in Stage P6 ONLY after all fallback acceptance checks pass (no blank screen, catalog/search/picking/geodata/routes/profiles/geolocation/offline/context-loss/surface modes). | Stage P6 cleanup & `scripts/build-public.mjs`. |
| `OD-TF-P3-06` | 2026-12-09 | ACCEPTED | Authorize **Operation TERRAFORM Phase IV (Build 22 Local Implementation, Stages P0 → P7)** strictly locally: preserve `1.0×` universal vertical scale, Level 1 Mandatory Base Shading, VELOCITY, PATHFINDER, AEGIS, all `191` existing checks + `TF-01..20`, and `G-TF-01..15`. **No commit, push, preview, deployment, or Public Security Gate closure.** | Phase IV execution gate. |
| `OD-TF-P4-ICE-LC` | 2026-12-09 | ACCEPTED WITH CONDITIONS | **Conditional OFF by default** for `ice` and `landcover` MVT vector overlays in `Relief PBR` (WorldCover 2021 + RGI 7.0 10 m already render glaciers/cover in PBR). Both toggles (`#carto-ice`, `#carto-landcover`) remain 100% functional, source data preserved, user choices persisted, non-Relief/2D/fallback modes keep data visible if not shown alternatively, never used to game Performance Lock, and comparative Build 21/22 benchmarks also test identical layer sets. | Stage P4/P6/P7 Cartographia defaults & benchmarks. |
| `OD-TF-P4-PWA` | 2026-12-09 | ACCEPTED | Additional P6/P7 verification scope: verify PWA & Cloudflare Pages readiness (actual `dist`, largest single file vs Cloudflare Pages `25 MiB` limit, cold network transfer, Cache Storage usage, full offline pack size, cold offline launch, offline terrain/catalog/routing, lazy satellite caching, favorites preservation across `21 → 22` upgrade, manifest/standalone, HTTP Range/PMTiles, HTTPS/SW readiness) keeping build size, network, storage, JS heap, RAM, and est. VRAM strictly separated (`NOT VERIFIED` if physical Android/iOS absent). | Stage P6/P7 verification. |

## How to record a decision

1. Add a new `D-xx` row; never rewrite an old one.
2. Use `PENDING`, `DEFERRED`, `ACCEPTED`, `REJECTED`, `IMPLEMENTED` or `SUPERSEDED`.
3. State the decision, the reason and the trigger.
4. Link evidence from `docs/STATUS.md`, `tests/results/` or the archive.
5. An owner decision is not approved until the owner says so in writing.

## Operation TERRAFORM · written Owner decisions · 2026-12-18

Scope limited to Build 22 V.3E Hotfix, ledger `be9e3aee21e44ef77b26c84484e8eb9cd95ad59e1a7f6d1c74a830515a013a1b`. These decisions supersede earlier requests for approval in the archived [closure review](operations/TERRAFORM/PHASE_V_FINAL_CLOSURE_REVIEW/OWNER_DECISIONS_REQUIRED.md). Historical test results retain their original values.

| ID | Date | Status | Decision and scope |
|---|---|---|---|
| OD-TF-FIN-01 | 2026-12-18 | ACCEPTED | Accept the local candidate with exactly the [eight measured deviations](operations/TERRAFORM/PHASE_V_FINAL_CLOSURE_REVIEW/PERFORMANCE_LOCK.md) under TF-AUD-07. Three CPU 4× GPU p50/p95 pairs, one orbit/zoom GPU p95 and one language RAF p99. Keep Performance Lock FAIL and R3 thresholds unchanged. |
| OD-TF-FIN-02 | 2026-12-18 | ACCEPTED | Accept the historical B21 comparator limitation of 18 detached trees before and after GC. Keep B21 untouched and the B22 zero-detached requirement. |
| OD-TF-FIN-03 | 2026-12-18 | ACCEPTED | Accept the [12 historical evidence mismatches](operations/TERRAFORM/FINALIZATION_RECORD/ARCHIVE_CHECK.json) as a limitation of TF-AUD-10. Preserve G-archive FAIL, hashes and originals. Missing evidence remains unavailable. |
| OD-TF-FIN-04 | 2026-12-18 | ACCEPTED | Record the separate PATHFINDER mismatch. Preserve the [verified Git original](operations/TERRAFORM/FINALIZATION_RECORD/PATHFINDER_PROVENANCE.md) separately. No replacement of the existing report. |
| OD-TF-FIN-05 | 2026-12-18 | ACCEPTED | TERRAFORM — COMPLETED WITH OWNER-ACCEPTED RESIDUALS. Authorize the checked [local commit scope](operations/TERRAFORM/COMMIT_FILELIST.txt) only. Public Security Gate OPEN. No push, preview, deployment or publication. |
