# Data standard — Alatau Atlas build 14

Normative data contracts, frozen IDs, provenance and migration rules for `js/app.js` and `data/` / `assets/`. Historical Phoenix reports are not this contract.

## 1. Coordinate system & DEM

Data uses **EPSG:4326** (`lon`, `lat`); rendering uses a local metric projection. Bounds: **W 76.75, E 77.4, S 42.92, N 43.3**. DEM (`assets/heights.bin`): `1281 × 1025` grid (~41 m spacing), little-endian uint16 orthometric metres (EGM2008, no header, row-major top-to-bottom), range **702–4961 m**. Sources: `assets/dem-source.json`, `assets/satellite-source.json`.

## 2. Frozen identifiers

Place IDs (`talgar`, `kz-72`, `gn-12163987`, `bao`, `koktobe`, and all `PEAKS` IDs) are stable primary keys — never rename, remove or reuse without an explicit owner-approved migration. Anchored in 6 places plus `onlinePhotos`, `otherAngles`, route cards, filters, search and markers:

| Anchor | Location | Use |
| --- | --- | --- |
| Saved places | `localStorage["alatau-atlas.saved-places"]` | User favourites survive updates. |
| Route data | `assets/data/summit-tracks.json` (`peak`) | Joins routes to places. |
| Summit locations | `summitLocations` (`js/app.js`) | OSM node ID + coordinate override (keep `referenceLocation`). |
| Photos & credits | `photoInfo` (`js/app.js`), `assets/peaks/credits.json` | Photo, author, licence lookup. |
| Summit programme | `summitLevels` (`js/app.js`) | Bronze/Silver/Gold membership. |
| Route audit | `routeAudit` (`js/app.js`) | Source links & `reason` (`summit`, `unmapped`, `identity`). |

New IDs must be additive and unique; display names/aliases/translations may change; retired objects keep historical IDs or documented alias migrations.

## 3. Place schema (`PEAKS`)

Required fields: `id` (string), `name` (string), `label` (string), `lat` (number), `lon` (number), `alt` (`number | null`), `kind` (string: `Вершина`, `Озеро`, `Водопад`, `Визит-центр`, etc.), `summary` (string), `routes` (`string[]`). Optional: `aliases`, `level`, `referenceLocation`, `source`, `approxAlt`, `routes` metadata. `CITY` (`almaty`) is separate.

```js
// summitLevels
{
  "Бронза": ["kz-65", "big-almaty", "kz-54", "bou", "furmanov"],
  "Серебро": ["kz-50", "kz-163", "sov", "karn", "kz-78"],
  "Золото": ["nursultan", "kz-46", "khr", "kar", "kam", "kz-72", "talgar"]
}
```

## 4. Route schema (`assets/data/summit-tracks.json`)

JSON array: **126 tracks**, **90 distinct `peak` values**. Byte-exact copy of original inline literal (**1,993,524 B**, SHA-256 `15831018f90182bdaa61a05e325df3a8e9fbf86bfb564d18f226b1f3f9b496f1`) — do not reformat/reorder without a data task.
- **Required:** `peak` (non-empty frozen ID), `name` (string), `coords` (`[lon, lat][]`, ≥2 finite pairs).
- **Common optional:** `startName`, `startNode`, `endName`, `targetNode`, `fromCity`, `alignment`, `alpine`, `conditions`, `context`, `contextType`, `controlled`, `endOffset`, `moraineSurvey`, `originPoi`, `record`, `relationUrl`, `reserve`, `ridgeGap`, `roadMetres`, `scope`, `source`, `splitApproach`, `summitGrade`, `surveySource`, `ways`.
- **Validation (`validateTrackList` / `acceptSummitTracks`):** all-or-nothing array check; malformed payloads must not mutate `summitTracks` or `tracksByPeak`.

## 5. Avalanche schema (`data/avalanche-zones.geojson`)

GeoJSON `FeatureCollection` (EPSG:4326 `Polygon`/`MultiPolygon`, 11 basin `features`, `grid: {columns:11, rows:6, cells:66}`).
- **Top-level:** `schemaVersion` (`1`), `scale` (`EAWS-1-5`), `status` (`sample`), `confidence` (`illustrative`), `issuedAt` (`2026-02-02T06:00:00+05:00`), `validTo` (`2026-02-09T06:00:00+05:00`), `source`, `sourceUrl`, `license-note`, `coordinatesNote`, `partition` (`basin columns x horizontal bands`), `coverage` (`full-map`), `grid`, `method`, `dataSources`, `features`.
- **Feature properties:** `zoneId`, `name` (`{ru,en}`), `level` (1–5), `cellLevels` (6 values), `labelPoint`, `validFrom`, `validTo`, `description`, `evidence`, `source`, `sourceUrl`, `confidence`, `status`.
- **Rules:** never promote `sample`/`reference` to `actual` or present as official; keep `ПРИМЕР ДАННЫХ / SAMPLE DATA`, `Данные устарели`, `Нет актуальных данных`, `Не является официальным прогнозом`, `Низкая опасность — не значит безопасно` and offline caveat; sample is expired; demo assessments must be excluded from public UI or professionally validated before release (`P0`).

## 6. Asset manifest (`assets-manifest.json`) & photo credits (`assets/peaks/credits.json`)

- **Manifest:** `{ "build": "14", "generated": "...", "files": [{ "path": "assets/...", "bytes": N, "sha256": "64-hex", "mime": "..." }] }`. **78 files, 12,243,646 bytes**. `build` must match `BUILD`/`ASSET_BUILD`; relative paths only (no leading `/` or `..`); every `assets/` file listed once with matching `bytes`/`sha256`; `mime` is fallback when `Content-Type` is empty (`N4`); served `must-revalidate`.
- **Photo credits:** keyed by place ID (`artist`, `title`, `alt`, `date`, `source`, `canonicalSource`, `license`, `licenseUrl`, `processing`; licences `CC0`, `CC BY 2.0/3.0/4.0`, `CC BY-SA 4.0`), mirrored by `photoInfo`, plus `otherAngles` and external `onlinePhotos` (Morena.kz — not in offline pack). Keep all attribution, licences and source links.

## 7. Local storage

Keys written by the app: `alatau.lang` (`ru`/`en`), `alatau-atlas.saved-places` (frozen ID array), `alatau.atlas.weather.v1`, `alatau-atlas:avalanche-zones:v1`. SW never reads/writes `localStorage` or IndexedDB; unknown vendor keys are untouched; cache migrations keep saved places and language; view/filter/weather-hour UI settings are unpersisted (`M6` accepted risk).

## 8. Provenance, migration & verification

| Dataset | Source | Licence / attribution |
| --- | --- | --- |
| DEM | Copernicus DEM GLO-30 Public (AWS 2021) | © DLR e.V. 2010–2014 & Airbus DS 2014–2018, EU/ESA COPERNICUS (`assets/dem-source.json`). |
| Satellite | Copernicus Sentinel-2C L2A `S2C_43TFH_20250723_0_L2A` | "Contains modified Copernicus Sentinel data 2025" (`assets/satellite-source.json`). |
| Photos | Wikimedia Commons, Morena.kz | Per-photo in `assets/peaks/credits.json` and `onlinePhotos`. |
| Avalanche / Weather | Open publications / Open-Meteo | Demo no-warranty / UI attribution. |
| Routes | OSM, Wikiloc, DEM AL, Westra, Mountain.kz, etc. | Per-entry links in `routeAudit` and track fields; no blanket relicensing. |

Code licence is undecided (`G6`, no `LICENSE` file). **Migration rules:** freeze IDs; change data only in owner-approved data tasks; keep unrelated bytes identical; regenerate `assets-manifest.json`; bump `BUILD`/`ASSET_BUILD` and `?v=` URLs; run `static-harness.mjs`, `sw-node-harness.mjs`, `build-public.mjs --check`, `build-public.test.mjs`; keep `tests/results/` untouched; record in `docs/DECISIONS.md` and `docs/CHANGELOG.md`.
