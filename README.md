# Alatau Atlas

Offline-capable 3D map of the Almaty mountains with RU/EN switching, place catalog, mapped routes, Open-Meteo weather grid and a sample avalanche overlay.

- Live: <https://almaty-alatau-map.pages.dev/> (sitemap: <https://almaty-alatau-map.pages.dev/sitemap.xml>)
- GitHub Pages: <https://insarerdosov62-source.github.io/almaty-alatau-map/>

## Overview & quick start

Static, installable web map using Copernicus DEM relief (`1,281 × 1,025`, 702–4,961 m), Copernicus Sentinel-2 imagery, relative `./` paths (works at domain root or subpath) and a SHA-256/bytes/MIME-verified offline pack.

```sh
python3 -m http.server 4173 --bind 127.0.0.1 --directory .  # http://127.0.0.1:4173/
node scripts/build-public.mjs                                # build ./dist
node scripts/build-public.mjs --check                        # temp build, verify, remove
```

`scripts/build-public.mjs` (Node built-ins only) publishes an explicit allowlist (`index.html`, `sw.js`, `manifest.json`, `assets-manifest.json`, `_headers`, `robots.txt`, `sitemap.xml`, `google70a669cc3868949c.html`, `icon-*.png`, `css/**`, `js/**`, `assets/**`, `data/**`) and rejects docs, tests, logs, scripts, symlinks and unlisted assets. `dist` is **not** an access-control boundary on public GitHub.

## Structure

- **Runtime:** `index.html` (shell + `__alatauOffline`), `css/main.css` (`?v=14`), `js/app.js` (map/catalog/routes/weather/avalanche), `js/support.js`, `js/install.js`, `js/i18n.js`, `assets/` (78 extracted files), `assets-manifest.json`, `sw.js`, `_headers` (Cloudflare cache policy), `data/avalanche-zones.geojson` (sample layer).
- **Docs:** start at [`AGENTS.md`](AGENTS.md) and [`docs/STATUS.md`](docs/STATUS.md); canonical runtime contract is [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md); schemas & IDs in [`docs/DATA_STANDARD.md`](docs/DATA_STANDARD.md); build/deploy in [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md); archives in `docs/operations/`. Root `ARCHITECTURE.md`, `PROGRESS.md`, `PERFORMANCE_REPORT.md`, `VERIFICATION_REPORT.md` and `FINAL_HOTFIX_REPORT.md` are historical Phoenix reports, not the current contract.

## Offline / PWA

`sw.js` caches a small shell on `install` and builds a versioned generation pack after `atlas:map-ready` (or a 20 s fallback). Every file is verified by HTTP status, response type, byte count, MIME and SHA-256 before publication; previous verified generations and `map-v13` remain until the new generation is ready, and failed rebuilds keep an already verified cache ready.

```js
await window.__alatauOffline.status();  // { requestId, status, ready, build, files, activeCache, ... }
await window.__alatauOffline.retry();   // forced rebuild; same status contract
await window.__alatauOffline.verify();  // forced re-verification; same contract
```

Commands correlate by `requestId` (including `status:"error"`), time out after 120 s (`{ status:"timeout", requestId, error:"offline command timed out" }`), return `null` when no active worker exists, and always clean up pending timers. `sw.js` never touches `localStorage` or IndexedDB; `alatau-atlas.saved-places`, `alatau.lang`, weather/avalanche caches and unknown vendor keys survive updates. Custom view/filter/weather-hour settings are not persisted (accepted risk M6, `docs/BACKLOG.md`).

## Data, attribution & avalanche warning

- **DEM:** Copernicus DEM GLO-30 Public (`assets/dem-source.json`). **Satellite:** Copernicus Sentinel-2C `S2C_43TFH_20250723_0_L2A` (`assets/satellite-source.json`).
- **Photos:** Wikimedia Commons & Morena.kz (`assets/peaks/credits.json` + UI). **Weather:** Open-Meteo (UI attribution). **Routes:** OSM, Wikiloc, DEM AL, Westra, Mountain.kz, etc. (`routeAudit`). Keep all attribution.
- **Avalanche warning:** `data/avalanche-zones.geojson` is **sample/illustrative**, expired (`validTo=2026-02-09T06:00:00+05:00`), and must never be promoted to `actual` or presented as an official forecast. Keep `ПРИМЕР ДАННЫХ / SAMPLE DATA`, `Данные устарели`, `Нет актуальных данных`, `Не является официальным прогнозом`, `Низкая опасность — не значит безопасно` and the offline caveat. Demo assessments must be removed from public UI or professionally validated before public release (P0).

## Release checklist (build N)

1. Sync `BUILD` (`sw.js`), `ASSET_BUILD` (`js/app.js`), `assets-manifest.json.build`, and all `?v=N` URLs in `index.html`, `css/main.css`, `js/*.js` (`_headers` marks `/assets/*`, `/js/*`, `/css/*` immutable).
2. Regenerate `assets-manifest.json` (SHA-256/bytes) only for intentional asset changes; keep `_headers` `must-revalidate` on `/index.html`, `/sw.js`, `/data/*`, `/assets-manifest.json`.
3. Run `node scripts/build-public.mjs --check`, all harnesses in `tests/README.md`, and verify migration from `map-v13`.
4. Before production: verify Cloudflare `_headers`, repository subpath, real old/new worker overlap and installed PWA (`N4`/`M4`).

## Tests, limitations & licence

```sh
node tests/static-harness.mjs      # 14/14
node tests/sw-node-harness.mjs     # 6/6
node tests/build-public.test.mjs   # 9/9
# Browser harnesses (11/11 browser, 5/5 offline-commands) use installed Chrome + external Playwright; see tests/README.md
```

Historical `tests/results/` must not be overwritten. **Limitations:** baseline performance benchmark and pixel visual regression not verified; Cloudflare headers, subpath, old/new worker overlap, eviction, stream abort, installed PWA and non-Chrome browsers not verified (`M4`); empty `Content-Type` accepted (`N4`/`G13`); avalanche layer not official. **Licence:** code licence undecided (owner decision `G6`, no `LICENSE` file; do not call repo open source); data/photo licences live in `assets/*.json` and `assets/peaks/credits.json`.
