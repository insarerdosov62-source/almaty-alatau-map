# Deployment — Alatau Atlas

Public allowlist build, deployment targets, verification, preview and rollback. Does not alter hosting settings; Cloudflare production behaviour is unconfirmed until checked (`N4`/`M4`).

## 1. Principles & allowlist

- Static allowlist build using Node built-ins only (no prod dependencies). `dist` is **not** access control: internal files on public GitHub remain readable unless moved (`F4`). No commit, preview or publication without owner authorization.
- **Local allowlist (Build 23, publication not authorized, 141 files, `40,935,889 B` / `39.039 MiB`, ledger `f3a191c5…`; 87 manifest assets = `20,655,919 B`; largest single file `base.pmtiles` = `7,803,848 B` / `7.44 MiB < 25 MiB` Cloudflare Pages limit; Cartographia pack `mf-a5e15a505fc2` = `8,445,828 B`; Pathfinder pack `pf-672e2ecd59a7` = `10,637,814 B` incl. manifest/current):**
  `index.html`, `sw.js`, `manifest.json`, `assets-manifest.json`, `_headers`, `robots.txt`, `sitemap.xml`, `google70a669cc3868949c.html`, `icon-192.png`, `icon-512.png`, `css/**`, `js/**` (incl. 12 `js/renderer/*.js` ES modules), `assets/**` (incl. `assets/terraform/*` runtime assets), `data/reconciliation/**`, `data/cartographia/**`, `data/pathfinder/**` (`data/avalanche-zones.geojson`, `scripts/`, `docs/`, and raw Copernicus/Sentinel-2/WorldCover/RGI7 datasets explicitly excluded).
- **Excluded by construction:** `docs/`, `tests/`, `scripts/`, `.git/`, `.github/`, `node_modules/`, Markdown, logs, temp/backup files, source maps, symlinks (rejected), and unlisted `assets/` files.

## 2. Build tool (`scripts/build-public.mjs`)

```sh
node scripts/build-public.mjs            # build ./dist
node scripts/build-public.mjs --check    # build to temp dir, verify, remove
node scripts/build-public.mjs --self-test
node tests/build-public.test.mjs
```

Collects allowlist (rejects symlinks, forbidden paths, unlisted assets) → verifies `assets-manifest.json`, version contract (`BUILD`, `ASSET_BUILD`, manifest `build`, `?v=` URLs) and `sw.js` `APP_SHELL` → copies to sibling temp dir → recursively re-verifies output → swaps into place (refuses non-empty unmarked dir, repo root, `/`, `.git`) → writes sibling `<out>.build-public.json` marker (excluded from `dist`). Generated `/dist/`, `/dist.build-public.json`, `/dist.tmp-*/`, `/dist.old-*/` are in `.gitignore`.

## 3. Deployment paths & cache policy

- **Cloudflare Pages:** project `almaty-alatau-map`, branch `main`, build `node scripts/build-public.mjs`, output `dist`, URL <https://almaty-alatau-map.pages.dev/> (sitemap `/sitemap.xml`). Currently deploys from root; switching to `dist` is a hosting change requiring owner approval and preview.
- **GitHub Pages:** branch `main` / `/ (root)` → <https://insarerdosov62-source.github.io/almaty-alatau-map/>. Relative `./` paths work on subpaths; GitHub Pages ignores `_headers`.
- **`_headers` policy:** `/assets/*`, `/js/*`, `/css/*`, `/data/cartographia/packs/*`, `/data/pathfinder/packs/*` → `public, max-age=31536000, immutable` (must bump `?v=N` on change); `/index.html`, `/sw.js`, `/data/cartographia/current.json`, `/data/pathfinder/current.json`, `/data/*`, `/assets-manifest.json` → `public, max-age=0, must-revalidate`.

## 4. Pre-publication, preview, publication & rollback

- **Pre-publication checks (not covered locally):** `N4/G13` non-empty `Content-Type` on every manifest asset; `M4/G14` Cloudflare `_headers`, subpath, real `map-v13`→v14 worker overlap, eviction, stream abort, installed PWA; preview smoke (navigation, first frame, routes, offline pack, update, rollback, language); `P0-03` avalanche removal or validation; separate owner approvals.
- **Preview (stage 12):** separate target; record URL, commit/tree hash, build hash, browser, date and headers in `docs/STATUS.md` or evidence before marking `N4`/`M4` passed.
- **Publication (stage 13):** requires `F2` acceptance, `F3` commit, `F1` archived/waived, `N4`/`M4` closed/waived, `P0-03` resolved, `F4` approved, `G6` licence decided. Publish exact verified `dist`.
- **Rollback:** keep prior commit/SHA-256; roll back hosting target; never manually wipe user offline caches; for a faulty SW publish a fixed `sw.js` with bumped `BUILD`; log incident in `docs/CHANGELOG.md` and `docs/STATUS.md`.

## 5. Logs, `.gitignore` & restrictions

- `.gitignore` excludes `*.log`, `node_modules/`, `.DS_Store`, and `/dist*` build paths. Archived logs under `docs/operations/*/evidence/` are on disk only (not tracked in Git), so fresh-clone manifest checks fail without a narrow negation rule — pending owner decision `G15/P0-09` (do not drop global `*.log`).
- **Do not:** deploy repo root as public site; copy docs/tests/scripts/logs into `dist`; follow symlinks; change Cloudflare/GitHub settings without approval; claim unverified production/PWA/browser behaviour.
