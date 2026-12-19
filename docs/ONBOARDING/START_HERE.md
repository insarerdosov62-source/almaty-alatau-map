# START HERE — Alatau Atlas onboarding

Orientation for new agents, updated 2026-12-18. Follow the linked source documents.

**Build 22 V.3E Hotfix · TERRAFORM — COMPLETED WITH OWNER-ACCEPTED RESIDUALS.** See [finalization](../operations/TERRAFORM/FINALIZATION.md), [status](../STATUS.md) and [OD-TF-FIN-01…05](../DECISIONS.md). The Owner accepted the local candidate on 2026-12-18. Public Security Gate **OPEN**. No remote action is authorized.

TEST LOCK R3 — 30/32 PASS, 2 FAIL. Keep the eight timing deviations, B21 detached trees and G-archive visible. Check the ledger with `node scripts/build-public.mjs --verify-dist`. A Git checkout alone omits private local records and ignored logs. Use the [local inventory](../operations/TERRAFORM/FINALIZATION_RECORD/ARCHIVE_INVENTORY.tsv) before relying on archived seals. Never replace, regenerate or re-sign missing records.

## 1. Where to read first

| Topic | Authoritative source |
| --- | --- |
| Invariants, lifecycle, commands, parallel protocol | [`AGENTS.md`](../../AGENTS.md) |
| Verified state, test runs, blockers, evidence paths | [`docs/STATUS.md`](../STATUS.md) |
| Runtime, events, helpers, SW, fetch, versioning | [`docs/ARCHITECTURE.md`](../ARCHITECTURE.md) |
| Schemas, frozen IDs, licences, `localStorage` | [`docs/DATA_STANDARD.md`](../DATA_STANDARD.md) |
| Allowlist build, deploy, preview, rollback | [`docs/DEPLOYMENT.md`](../DEPLOYMENT.md) |
| Requirements (`P0`–`P3`), horizons, decisions | [`docs/BACKLOG.md`](../BACKLOG.md), [`docs/ROADMAP.md`](../ROADMAP.md), [`docs/DECISIONS.md`](../DECISIONS.md) |
| Build 15 / Operation UNIFICATION (plan → implementation → audit → closure → finalization) | [`docs/operations/UNIFICATION/`](../operations/UNIFICATION/), [`docs/operations/BUILD_15/`](../operations/BUILD_15/), [`docs/operations/MOUNTAIN_FIRST/`](../operations/MOUNTAIN_FIRST/) |
| Cartographia archive, G2-B & G3 | [`docs/operations/CARTOGRAPHIA/README.md`](../operations/CARTOGRAPHIA/README.md), [`G2B_FINALIZATION_REPORT.md`](../operations/CARTOGRAPHIA/G2-B/G2B_FINALIZATION_REPORT.md), [`G3/AUDIT.md`](../operations/CARTOGRAPHIA/G3/AUDIT.md) |

## 2. Active workflow & Nexus status (2026-12-02)

- **Active workflow (owner decision, 2026-12-02):** **Planner → Executor → Auditor**.
  - **Planner:** frames task, scope, risks, acceptance criteria; never self-approves or implements.
  - **Executor:** implements within assigned file set; reports verified changes; never expands scope or self-accepts.
  - **Auditor:** independent of Planner/Executor/fix author; checks claims against primary evidence; findings return to Executor (stage 8→9 repeat recheck still mandatory).
  - **Owner:** holds all authority (approval, acceptance, commit/push/preview/publication, G4 start, policy).
- **Nexus Level 1 is frozen (`NXD-012`) and no longer mandatory for active development.** Keep `~/Desktop/alatau-nexus` read-only (`node tools/nexus.mjs status|integrity`); do not modify Nexus or fabricate records; formal `T-004` Nexus closure was cancelled on 2026-12-02 and is not an active blocker.
- **Confirmed historical Nexus/owner records:** `NXD-001` (Level 1 spec), `NXD-007`/`NXD-008` (`T-003` G1 accepted as experiment), `NXD-012` (Level 1 freeze), `NXD-013` (G2-B acquisition auth), `NXD-014` (G2 finalization + G2-B dataset owner-accepted `OAC-3a376ba6…`; historical `T-004` remains at stage 6, preserved unchanged). `T-001` stage 9, `T-002` stage 5 (frozen).

## 3. Cartographia program snapshot (2026-12-04)

Experimental OSM data pipeline; integrated into the app since **Build 15** (owner-accepted).

- **Gates:** **G1** (`.cart1` contract harness) owner-accepted as experiment only; **G2-B** dataset owner-accepted 2026-12-01 (historical Nexus `T-004` preserved; formal closure cancelled); **G3** (canonicalization/clipping/E7/dedupe + 7-dimension SCA) implemented, independently audited (11/11 PASS) and accepted for experimental development (2026-12-02); **G4** (pack builder + `p0-runtime` pack) implemented, audited (0 blocking) and accepted for experimental development (2026-12-02); **G5** (offline/integrity/decode harnesses) implemented and verified; **C3** isolated visual prototype verified (2026-12-02); **C4** = accepted Mountain First pack `mf-523e6ca056dd` (10 files, `5,511,635 B`), Build 15 baseline (`OD-G67-01`).
- **In-app state:** Build 15 + Operation UNIFICATION — unified `1,180`-object catalog (`149` Atlas + `1,031` OSM; `137` duplicates suppressed), `127` adopted OSM coordinates, `7` unresolved discrepancies with explicit warnings, `126` tracks byte-identical. Audit closed (**READY FOR FINALIZATION**, `F-01`–`F-03` CLOSED, `34/34`); owner acceptance `9/9` PASS; subsequently committed locally as `fd3d663`.
- **G2-B dataset:** Geofabrik `kazakhstan-261130.osm.pbf` (ODbL 1.0, © OpenStreetMap contributors); AOI `alatau-territory/1` (2,232.05 km²); primary extract `15,933,377 B`, **2,037,506 in-AOI elements**.
- **G3 outputs (`~/Desktop/alatau-cartographia-data/g3/`):** `325,651` canonical features, `residualDelta=0`, `41` quarantined, byte-identical rerun.
- **Missing originals:** `C2-A`, `R1`–`R6` missing → full normative conformance **NOT VERIFIED** (no reconstruction). Raw-PBF personal-data & ODbL classification review pending.

## 4. Do not

Do not modify app code, geodata or the Build 22 version contract (including `?v=22`) without authorization, modify/extend Nexus, download resources, invent missing evidence/decisions, present avalanche data as current/official, or commit/push/preview/publish without explicit owner authorization.
