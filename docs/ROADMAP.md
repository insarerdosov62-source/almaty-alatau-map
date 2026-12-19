# Roadmap — Alatau Atlas

This file holds **release horizons, dates and dependencies**. Requirements and priorities live
in [`BACKLOG.md`](BACKLOG.md). The two files are intentionally separate.

The nearest checkpoint is **19 December 2026**. It is a control point, not the end of the
project. Dates after that are deliberately `TBD` until the owner sets them.

## Timeline

| Horizon | Date | Goal | Dependencies / exit condition |
| --- | --- | --- | --- |
| Foundation Phase II | 2026-11-29 | Documentation, Phoenix archive, public-build tool and status snapshot | Independent review (lifecycle stage 7); no commit/publish. |
| Independent review of Foundation | TBD | Verify docs/code consistency, archive provenance and `dist` contents | Review report; fixes; repeated review (stage 9). |
| Phoenix owner acceptance | TBD | Accept build 14 against the Seaglass targeted recheck (36/36 PASS) | F1 report text archived; F2 decision. |
| Local commit | TBD | Commit application and documentation as authorized | F3 authorization; clean `git status` review; no push. |
| Preview check | TBD | Deploy a preview and verify headers, subpath, worker upgrade and PWA | Stage 12 authorization; G13/G14 checks may run here. |
| Production publication | TBD | Publish only after preview and separate authorization | Stage 13 authorization; N4/M4 closed or explicitly accepted by owner. |
| Avalanche validation or removal | TBD | Remove demo assessments from the public UI or validate them professionally | P0-03; separate task; no self-certification. |
| Release checkpoint | 2026-12-19 | Review release readiness; decide the next horizon | All P0 items resolved or explicitly waived by the owner. |
| Nexus design | TBD | Separate parallel-work system | Must not be merged into Foundation. |

## Release gates

A release is not ready until:

1. The owner has accepted the build (F2) and authorized the commit (F3).
2. The targeted Seaglass report is archived or its absence is explicitly accepted (F1).
3. N4 production `Content-Type` is checked (G13).
4. M4 production/platform scenarios are checked or explicitly accepted (G14).
5. Demo avalanche assessments are removed from the public interface or professionally
   validated (P0-03).
6. The public allowlist and internal-document location are approved (F4).
7. The code licence is decided (G6).
8. Preview has been checked (stage 12) and publication separately authorized (stage 13).

## Dependencies

- **Foundation → review → fixes → repeated review** must finish before owner acceptance of the
  documentation package.
- **Phoenix acceptance → commit → preview → publication** is a strict chain. No step implies
  the next.
- **N4/M4 → production publication** is a hard dependency unless the owner explicitly accepts
  the residual risk in writing.
- **Avalanche validation/removal → public release** is a hard dependency for the avalanche
  layer. The rest of the map can ship without that layer if the owner chooses.
- **Nexus** is independent and must not block Foundation.

## What is not on the roadmap

- A claim of improved performance versus the baseline. The controlled benchmark is deferred.
- Cross-browser or installed-PWA support claims. These are not verified.
- An official avalanche forecast. The bundled data is sample/illustrative.
- A code licence. G6 is pending.
