# Backlog — Alatau Atlas

This file holds **requirements, ideas, operations and long-term risks** with P0–P3 priorities.
It is deliberately separate from [`ROADMAP.md`](ROADMAP.md), which holds release horizons and
dates. New ideas are recorded here immediately; only the owner changes priorities.

Status legend: `OPEN`, `PENDING OWNER`, `DEFERRED`, `ACCEPTED RISK`, `DONE` (kept for history).

## P0 — publication blockers

| ID | Item | Status | Why it blocks publication | Owner / trigger |
| --- | --- | --- | --- | --- |
| P0-01 | N4: verify production `Content-Type` for every manifest file | OPEN | `verifiedBytes()` accepts an empty `Content-Type`; SHA-256/bytes/`basic` still apply. Production `_headers` must be checked. | G13; before publication |
| P0-02 | M4: production Cloudflare `_headers`, subpath, old+new worker overlap, cache eviction, stream abort, installed PWA | DEFERRED | These scenarios are not reproducible locally and are not reported as passed. | G14; before publication |
| P0-03 | Exclude demo avalanche assessments from the public interface, or validate them professionally in a separate task | OPEN | The bundled layer is `sample`, `illustrative` and expired. It must not be presented as an operational forecast. | Owner; before public release |
| P0-04 | F1: accept the Seaglass targeted recheck (36/36 PASS) and provide its text for the archive | PENDING OWNER | Manual acceptance has no archived basis until the report is in `docs/operations/PHOENIX/external/` or `TARGETED_FINAL_RECHECK.md`. | Owner |
| P0-05 | F2: manual acceptance of build 14 | PENDING OWNER | No commit until the owner accepts the build. | Owner |
| P0-06 | F3: authorize the local commit (branch, number of commits, messages) | PENDING OWNER | No commit without explicit authorization. | Owner |
| P0-07 | F4: decide where internal documents live and approve the public allowlist | PENDING OWNER | `dist` does not hide files in a public GitHub repository. | Owner |
| P0-08 | G6: choose a code licence and add `LICENSE` | PENDING OWNER | The repository currently has no code licence; do not claim open source. | Owner |
| P0-09 | Decide whether archived `.log` files must be tracked in Git | PENDING OWNER | `.gitignore` currently excludes `*.log`; archived logs exist on disk but are not tracked. | Owner |
| P0-10 | Approve the public allowlist in `docs/DEPLOYMENT.md` | PENDING OWNER | The owner must confirm what the world sees through GitHub Pages/Cloudflare. | Owner |

## P1 — release hardening

| ID | Item | Status | Notes |
| --- | --- | --- | --- |
| P1-01 | Production Cloudflare Pages verification | OPEN | `_headers`, cache policy, content types, subpath, rollback. |
| P1-02 | Real old-worker + new-worker overlap | OPEN | Seed a production `map-v13` profile and upgrade. |
| P1-03 | Cache eviction and aborted/truncated streams | OPEN | Browser/platform behaviour, not covered by the Node VM harness. |
| P1-04 | Installed PWA on iOS Safari and Android | OPEN | Local Chrome is not a substitute. |
| P1-05 | Firefox/WebKit/Safari matrix | OPEN | No cross-browser claim is made. |
| P1-06 | Pixel-level visual regression | OPEN | Screenshots exist; no diff is performed. |
| P1-07 | Controlled baseline vs v14 benchmark | DEFERRED | Identical hardware/profile/cache/throttling required. No improvement is claimed. |
| P1-08 | Accessibility audit | OPEN | Keyboard, screen reader, contrast, reduced motion. |
| P1-09 | Security review of external links and photo hosts | OPEN | `referrerpolicy`, `noopener`, CSP/headers are not audited. |

## P2 — data and product quality

| ID | Item | Status | Notes |
| --- | --- | --- | --- |
| P2-01 | Route audit coverage | OPEN | `routeAudit` has `summit` / `unmapped` / `identity` reasons; expand sources where missing. |
| P2-02 | Place coordinate validation | OPEN | `summitLocations` overrides and `referenceLocation` must stay consistent. |
| P2-03 | Photo credit completeness | OPEN | `credits.json`, `photoInfo`, `otherAngles`, `onlinePhotos` should agree. |
| P2-04 | Search and alias quality | OPEN | Russian/English aliases, transliteration, duplicate names. |
| P2-05 | Saved places UX | OPEN | Persistence exists; no sync or export. |
| P2-06 | Weather data actuality | OPEN | Cached/offline labels are preserved; no official forecast claim. |
| P2-07 | i18n completeness | OPEN | New strings must be added to both RU and EN. |
| P2-08 | Data licence inventory | OPEN | Keep per-source attribution and licence links current. |

## P3 — ideas and long-term work

| ID | Item | Status | Notes |
| --- | --- | --- | --- |
| P3-01 | Nexus parallel-work system | DEFERRED | Design separately; do not merge into Foundation. |
| P3-02 | Additional peaks/routes | IDEA | Requires data task, frozen IDs and source provenance. |
| P3-03 | Offline map tile packaging | IDEA | Would change the asset model and manifest. |
| P3-04 | User accounts / sync | IDEA | Not in scope; would change the static architecture. |
| P3-05 | Automated visual/performance CI | IDEA | Needs a stable runner and baseline. |

## Accepted risks (kept visible)

| ID | Risk | Why accepted |
| --- | --- | --- |
| L1 | Nested route object identity is not stable across reloads | Outer `summitTracks`/`tracksByPeak` identity is stable; geometry and order are stable; no runtime code depends on nested identity. |
| M6 | Custom view/label/contour/height-scale/weather-hour/filter settings are not persisted | The baseline did not persist them; adding persistence is a new feature, not a regression. |
| N4 | Empty `Content-Type` bypasses the MIME comparison | SHA-256, bytes and `response.type === "basic"` remain enforced; production check is P0-01/G13. |

## How to add an item

1. Add a row with a new ID (`P0-xx`, `P1-xx`, `P2-xx`, `P3-xx`).
2. State the requirement, the risk and the trigger.
3. Do not assign a priority above P2 without owner approval.
4. Link to a decision in [`DECISIONS.md`](DECISIONS.md) when the item needs an owner choice.
5. Do not move an item to `DONE` without evidence in `docs/STATUS.md` or `tests/results/`.
