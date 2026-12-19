# Alatau Atlas — agent entry point

Short entry point for invariants, source of truth, lifecycle and commands. Details live in `docs/`.

## 1. Current state

- **Build 23 · 2026-12-18 · OPERATION LAUNCH — PHASE I (Release Candidate Integration) — READY FOR INDEPENDENT RELEASE READINESS REVIEW.** Integrates approved Mobile Experience, Design Correction (`dae4f152…`), and LINGUA (`eca2d3d2…`) onto accepted Build 22 TERRAFORM (`d5faa56a…`) under FEATURE FREEZE with coherent Build 23 version contract (`141` files / `40,934,161 B` / SHA-256 ledger `dda76181d6d6e83b8435cc051b6d39c233ecb86e22512635d5bc15d1e84b80c5`, `25/25` protected files OK, original `TEST LOCK R3` `96/96` untouched, `CR-R3-B23-01` proposed without threshold weakening, zero automatic waiver carryover from Build 22). **Public Security Gate remains OPEN.** Commit, push, preview, and publication are **NOT authorized**. See [`docs/operations/LAUNCH/RELEASE_CANDIDATE.md`](docs/operations/LAUNCH/RELEASE_CANDIDATE.md), [`PUBLIC_GATE_CHECKLIST.md`](docs/operations/LAUNCH/PUBLIC_GATE_CHECKLIST.md), and [`RELEASE_BLOCKERS.md`](docs/operations/LAUNCH/RELEASE_BLOCKERS.md).
- **Build 22 V.3E Hotfix · 2026-12-18 · TERRAFORM — COMPLETED WITH OWNER-ACCEPTED RESIDUALS.** Local acceptance and one local commit authorized on Build 21 `2e8eea77`. Dist 141 files / 40,805,990 B / SHA-256 ledger `be9e3aee21e44ef77b26c84484e8eb9cd95ad59e1a7f6d1c74a830515a013a1b`. Public Security Gate remains **OPEN**. Push, preview and publication are not authorized.
- **TEST LOCK R3 — 30/32 PASS, 2 FAIL.** Preserve B-performance FAIL (eight B22 deviations for this ledger only and 18 historical detached trees on B21) and G-archive FAIL (12 historical mismatches and separate PATHFINDER discrepancy). Never re-sign or overwrite the original evidence. No automatic waiver for future builds. Verify against the complete local archive. See [finalization](docs/operations/TERRAFORM/FINALIZATION.md), [decisions](docs/DECISIONS.md), [onboarding](docs/ONBOARDING/START_HERE.md) and [status](docs/STATUS.md).
- Operation PATHFINDER & VELOCITY Final Audit Remediation (Build 21): **OWNER-ACCEPTED and COMMITTED LOCALLY** (2026-12-07; `docs/operations/PATHFINDER/COMMIT_FILELIST.txt`; unpushed). Supports canonical `assets/heights.bin`, `pf-672e2ecd59a7`, `mf-a5e15a505fc2`, and `1,180` unified / `1,023` browse objects preserved untouched in Build 22. See [`docs/operations/PATHFINDER/FINALIZATION.md`](docs/operations/PATHFINDER/FINALIZATION.md) and [`docs/operations/VELOCITY/FINALIZATION.md`](docs/operations/VELOCITY/FINALIZATION.md).
- Operation PATHFINDER 2.0 Phase IV — Route Accuracy & Trail Network Restoration (Build 19; owner functionally accepted, preserved verbatim in Build 20; independent audit & Git finalization separate): fixed `PF-BUG-01`/`PF-BUG-02` (`PF3G` `pf-672e2ecd59a7`), `PF-BUG-03`, and `PF-NET-01..04` (`mf-a5e15a505fc2`: `15,189` `mountain_paths` + `9,634` `roads`). See [`docs/operations/PATHFINDER/CORRECTIONS_VERIFICATION.md`](docs/operations/PATHFINDER/CORRECTIONS_VERIFICATION.md).
- Operation UNIFICATION: **finalized** (2026-12-04) — independent audit closure `READY FOR FINALIZATION` (`F-01`–`F-03` CLOSED; original auditor verdict preserved unedited in `docs/operations/UNIFICATION/AUDIT.md`), owner acceptance **9/9 PASS**, `34/34` automated tests; **stage 11 committed locally** (`fd3d663`, `OD-UNI-15` completed; file list `docs/operations/UNIFICATION/FINALIZATION.md` §4); not pushed.
- Operation AEGIS Phase IV: **READY FOR FINAL SECURITY CLOSURE REVIEW** (2026-12-05) — Build 16, `N-01` release identity fixed and verified (`dist` fresh, ledger `4c2c06ff…`), `N-02` test-evidence overwrite fixed, `AEG-11` now carries enforceable `nosniff`/`X-Frame-Options` (enforced CSP still awaits preview), `AEG-15` isolation/provenance policy documented, `AEG-12`/`AEG-13` owner options documented. Security Gate is **not** declared passed: preview/production headers, Safari/mobile, Playwright offline `5/5`, Git archive decision and provenance acceptance remain open. See [`docs/operations/AEGIS/FINAL_CORRECTIONS.md`](docs/operations/AEGIS/FINAL_CORRECTIONS.md).
- Operation AEGIS Phase V (independent closure review): **READY FOR OWNER SECURITY ACCEPTANCE** (2026-12-05); public Security Gate remains **OPEN**. See [`docs/operations/AEGIS/SECURITY_CLOSURE.md`](docs/operations/AEGIS/SECURITY_CLOSURE.md).
- Operation AEGIS local finalization (2026-12-05): technical part complete, **0 blockers to further local development**; Build 16 **COMMITTED LOCALLY** (owner-authorized; `feat(atlas): Build 16 AEGIS security corrections (Phase II + IV + V closure)`; `docs/operations/AEGIS/COMMIT_FILELIST.txt`; **not pushed**, no preview/publication; public Security Gate OPEN). `SECURITY LOCK` stays **PROPOSED**; `DEV_ENVIRONMENT_POLICY.md` stays **PROPOSED**. See [`docs/operations/AEGIS/FINALIZATION.md`](docs/operations/AEGIS/FINALIZATION.md).
- Phoenix: targeted recheck reported **36/36 PASS / READY FOR OWNER ACCEPTANCE** (full text unarchived, F1); `docs/operations/PHOENIX/FINAL_RECHECK.md` is the earlier round.
- Foundation Phase II: implemented, review fixes applied, awaits stage-9 targeted recheck.
- Preview and publication are **not granted**. Snapshot: [`docs/STATUS.md`](docs/STATUS.md).

## 2. Source of truth

| Subject | Source | Notes |
| --- | --- | --- |
| Build number | `sw.js`, `js/app.js`, `assets-manifest.json`, `?v=` URLs | `STATUS.md` records verified value only |
| Runtime & contracts | [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) | Authoritative; do not duplicate |
| Data schemas, IDs, provenance | [`docs/DATA_STANDARD.md`](docs/DATA_STANDARD.md) | IDs frozen (§3.2) |
| State, verification, blockers | [`docs/STATUS.md`](docs/STATUS.md) | Records verified vs unverified |
| Requirements & priorities | [`docs/BACKLOG.md`](docs/BACKLOG.md) | P0–P3; owner changes priorities |
| Release horizons & dates | [`docs/ROADMAP.md`](docs/ROADMAP.md) | Separate from `BACKLOG.md` |
| Decisions & pending choices | [`docs/DECISIONS.md`](docs/DECISIONS.md) | Append-only (`D-xx`) |
| Build, deploy, rollback | [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md) | Cloudflare production unconfirmed |
| Release history | [`docs/CHANGELOG.md`](docs/CHANGELOG.md) | Facts only |
| Test procedure | [`tests/README.md`](tests/README.md) | Do not overwrite `tests/results/` |
| Operational archives | `docs/operations/{PHOENIX,FOUNDATION,CARTOGRAPHIA,BUILD_15,MOUNTAIN_FIRST,UNIFICATION,AEGIS,PATHFINDER,VELOCITY,TERRAFORM,LINGUA,LAUNCH}/` | Verbatim originals, provenance, SHA-256 |

Root `ARCHITECTURE.md`, `PROGRESS.md`, `PERFORMANCE_REPORT.md`, `VERIFICATION_REPORT.md`, `FINAL_HOTFIX_REPORT.md` are historical Phoenix reports (copied into `docs/operations/PHOENIX/`), not the current contract.

## 3. Non-negotiable invariants

1. **No app/design/geodata/resource-byte changes** without a separate owner-approved task.
2. **Frozen geo-object IDs** (`kz-72`, `gn-12163987`, `talgar`, all place IDs) are stable primary keys anchored in 6 places: `localStorage`, `assets/data/summit-tracks.json` (`peak`), `summitLocations`, `photoInfo`/`assets/peaks/credits.json`, `summitLevels`, `routeAudit`. Renaming/removing is a migration.
3. **Version contract:** `BUILD`, `ASSET_BUILD`, `assets-manifest.json.build` and all local `?v=` URLs must match; `_headers` marks `/assets/*`, `/js/*`, `/css/*` immutable.
4. **No commit, push or publication** without explicit owner authorization (stages 11, 13); preview needs stage 12.
5. **Avalanche data is sample/illustrative** (`validTo=2026-02-09T06:00:00+05:00`), never `actual`/official; demo assessments must be removed from public UI or professionally validated before release (P0).
6. **Preserve warnings and attribution** (sample/expired/no-data/offline markers, weather attribution, photo/data licences).
7. **SW never touches `localStorage` or IndexedDB**; unknown vendor keys stay untouched.
8. **`dist` is not access control** on public GitHub; internal-doc location is F4.
9. **Never delete/overwrite `tests/results/`**; run new tests in an isolated copy or new path.

## 4. Engineering lifecycle & parallel work

13 mandatory stages: (1) Task statement → (2) Research → (3) Design → (4) Approval → (5) Implementation → (6) Testing → (7) Independent review → (8) Fixes → (9) **Repeated independent review** after review-driven fixes → (10) Owner manual acceptance → (11) Local commit auth → (12) Preview check → (13) Publication auth. Active workflow (since 2026-12-02): **Planner → Executor → Auditor**; Nexus is read-only/optional.

Parallel work unit = **dependent file set**: announce file set + task ID before writing; one writer per set (first wins); explicit written transfer; read-only always allowed; keep separate from Nexus.

## 5. Documentation rules & Definition of Done

- **11 main docs:** `AGENTS.md`, `README.md`, `docs/STATUS.md`, `docs/ARCHITECTURE.md`, `docs/DATA_STANDARD.md`, `docs/BACKLOG.md`, `docs/ROADMAP.md`, `docs/DECISIONS.md`, `docs/DEPLOYMENT.md`, `docs/CHANGELOG.md`, `tests/README.md`. Keep `BACKLOG.md` and `ROADMAP.md` separate; link to source of truth; mark unverified claims `NOT VERIFIED`/`DEFERRED`/`PENDING`.
- Signed `FOUNDATION_IMPLEMENTATION_REPORT.md` is unedited (see `docs/operations/FOUNDATION/CLARIFICATIONS.md`). Because `*.log` is ignored, clone-only reproducibility of archived logs is `NOT VERIFIED` while G15 is pending.
- **Done when:** docs and source tree match; version contract coherent; `build-public.mjs --check` and `build-public.test.mjs` pass; harnesses pass in isolated copy (or gap noted); `dist` has no docs/tests/logs/scripts/symlinks; historical reports/`tests/results/` untouched; `STATUS.md` updated; pending decisions stay `pending`; no unauthorized commit/push/publish.

## 6. Commands

```sh
node scripts/build-public.mjs            # build ./dist
node scripts/build-public.mjs --check    # temp build + verify + cleanup
node scripts/build-public.mjs --self-test
node tests/build-public.test.mjs
node tests/static-harness.mjs
node tests/sw-node-harness.mjs
node tests/browser-harness.mjs           # installed Chrome + external Playwright
node tests/offline-commands-browser.mjs
```

## 7. Pending owner decisions (`docs/DECISIONS.md`)

`F1`–`F4`, `G6`, `G13`–`G15` remain `pending`/`deferred`: **F1** accept & archive Seaglass 36/36 targeted report; **F2** manual acceptance of build 14; **F3** local commit auth; **F4** internal-doc location & allowlist approval; **G6** code licence; **G13/G14** production N4/M4 checks; **G15** Git tracking of archived `.log` files despite `*.log`.

**Since 2026-12-04 (Operation UNIFICATION):** `OD-UNI-13` (stage-10 acceptance, 9/9 PASS) and `OD-UNI-14` (residual Safari lag accepted as non-blocking; closes `O-7`) are **ACCEPTED**; `OD-UNI-15` — authorize the final local commit of Build 15 + UNIFICATION (324 files, `docs/operations/UNIFICATION/COMMIT_FILELIST.txt`) — is **COMPLETED**: realized as commit `fd3d663` ("feat(atlas): complete UNIFICATION and independent audit closure", 2026-12-04, `sqwuak1`); its 324 committed paths match `COMMIT_FILELIST.txt` exactly; Owner authorized completion 2026-12-05; local-only, unpushed. Build 16 (Phase II + AEGIS Phase IV + Phase V + docs) is committed **separately** (Build 16 — AEGIS; `docs/operations/AEGIS/COMMIT_FILELIST.txt`). Stages 12–13 remain separate.

**Since 2026-12-07 (Build 21 finalization):** `OD-PF-16` / `OD-VEL-05` (Stage 10 Owner manual acceptance) and `OD-PF-17` (residual limits `AC-05`/`AC-14`/`AC-15` `PARTIAL`, `PF-AUD-03`/`04` `ACCEPTABLE RESIDUAL`, labels unchanged) are **ACCEPTED**; `OD-FIN-01` (Stage 11 local commit, `feat(atlas): finalize Build 21 PATHFINDER and VELOCITY`, `docs/operations/PATHFINDER/COMMIT_FILELIST.txt`) is **COMPLETED**, local-only and unpushed. Stages 12–13 remain separate and are **not** granted.
