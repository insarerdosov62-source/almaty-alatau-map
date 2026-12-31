/*
 * Alatau Atlas — Global 2D Vector Map (MapLibre GL JS CSP + PMTiles).
 * Default global 2D world map engine for Alatau Atlas.
 */
(() => {
  "use strict";

  const BUILD = "104";
  const WORKER_URL = "./js/vendor/maplibre-gl-csp-worker.js?v=" + BUILD;
  const STYLE_URL = "./data/world/style.json?v=" + BUILD;
  const MAX_LAT = 85.05112878;
  const MIN_ZOOM = 1.0;
  const MAX_ZOOM = 14.0;
  const EXT_MIN_ZOOM = MIN_ZOOM + 1.0;
  const EXT_MAX_ZOOM = MAX_ZOOM + 1.0;
  const TILE_SIZE = 512;

  const ZONE_FILL_ID = "world-region-zones-fill";
  const ZONE_LINE_ID = "world-region-zones-line";
  const REGION_DOT_ID = "world-regions-dot";
  const REGION_LABEL_ID = "world-regions-label";
  const CITY_LABEL_ID = "world-cities-label";
  const RANGE_LABEL_ID = "world-ranges-label";
  const CATALOG_SOURCE_ID = "world-catalog-places";
  const CATALOG_CLUSTER_ID = "world-catalog-cluster";
  const CATALOG_CLUSTER_COUNT_ID = "world-catalog-cluster-count";
  const CATALOG_DOT_ID = "world-catalog-dot";
  const CATALOG_LABEL_ID = "world-catalog-label";
  const INTERACTIVE_LAYERS = [
    CATALOG_DOT_ID,
    CATALOG_LABEL_ID,
    CATALOG_CLUSTER_ID,
    ZONE_FILL_ID,
    REGION_DOT_ID,
    REGION_LABEL_ID
  ];
  const OFM_SOURCE_ID = "openfreemap-planet";
  const OFM_TILEJSON_URL = "https://tiles.openfreemap.org/planet";
  const HILLSHADE_SOURCE_ID = "world-hillshade";
  const HILLSHADE_LAYER_ID = "world-hillshade-layer";
  const HILLSHADE_TILES_URL = "https://server.arcgisonline.com/ArcGIS/rest/services/Elevation/World_Hillshade/MapServer/tile/{z}/{y}/{x}";
  const WMT_SOURCE_ID = "waymarked-hiking";
  const WMT_LAYER_ID = "waymarked-hiking-layer";
  const WMT_TILES_URL = "https://tile.waymarkedtrails.org/hiking/{z}/{x}/{y}.png";
  const OFM_LAYER_IDS = [
    HILLSHADE_LAYER_ID,
    "ofm-landcover-wood",
    "ofm-landcover-ice",
    "ofm-park",
    "ofm-water",
    "ofm-waterway",
    "ofm-roads-major",
    "ofm-roads-minor",
    "ofm-trails-casing",
    "ofm-trails",
    WMT_LAYER_ID,
    "ofm-place-city",
    "ofm-place-town",
    "ofm-peak-label"
  ];

  let protocolRegistered = false;
  let protocolInstance = null;
  let worldBaseRetried = false;
  let ofmAttached = false;
  let ofmErrorLogged = false;
  let wmtErrorLogged = false;
  let trailsVisible = true;
  const TILE_RETRY_DELAYS_MS = [1200, 3000, 6500];
  const tileRetryState = new Map();
  let map = null;
  let mapReady = false;
  let containerEl = null;
  let callbacks = {};
  let currentLang = "ru";
  let lastView = { lon: 77.05, lat: 43.05, zoom: 5.5 };
  let mountSeq = 0;
  let cachedStylePromise = null;
  let hoveredRegionId = null;
  let pendingRegions = null;
  let pendingGpx = null;
  let pendingSelectedPlace = null;
  let pendingCatalogPlaces = null;
  const REGION_DETAIL_ATTACH_Z = 9.0;
  const REGION_DETAIL_DETACH_Z = 8.4;
  const attachedRegionPacks = new Map();
  const regionPackUrlCache = new Map();
  let regionOverlaySyncSeq = 0;

  function hasLibs() {
    return (
      typeof window !== "undefined" &&
      Boolean(window.maplibregl) &&
      typeof window.maplibregl.Map === "function" &&
      Boolean(window.pmtiles) &&
      typeof window.pmtiles.Protocol === "function"
    );
  }

  function isVectorMode() {
    return hasLibs();
  }

  function absUrl(rel) {
    return new URL(rel, window.location.href).href;
  }

  function wrapLon(lon) {
    return ((((lon + 180) % 360) + 360) % 360) - 180;
  }

  function clamp(v, lo, hi) {
    return Math.min(hi, Math.max(lo, v));
  }

  function resetPmtilesCache(urlFilter = null) {
    if (!protocolInstance || !protocolInstance.tiles) return;
    if (!urlFilter) {
      protocolInstance.tiles.clear();
      return;
    }
    protocolInstance.tiles.delete(urlFilter);
  }

  function makeResilientPmtilesSource(url) {
    let fullBufPromise = null;
    let fullEtag;
    const cleanEtag = (resp) => {
      const e = resp && resp.headers ? resp.headers.get("Etag") : null;
      return e && !e.startsWith("W/") ? e : undefined;
    };
    return {
      getKey() { return url; },
      async getBytes(offset, length, signal, etag) {
        if (fullBufPromise) {
          const buf = await fullBufPromise;
          return { data: buf.slice(offset, offset + length), etag: fullEtag };
        }
        const headers = { range: "bytes=" + offset + "-" + (offset + length - 1) };
        let resp = await fetch(url, { signal, headers });
        if (offset === 0 && resp.status === 416) {
          const cr = resp.headers.get("Content-Range") || "";
          if (!cr.startsWith("bytes */")) throw new Error("Missing content-length on 416 response");
          const actualLen = Number(cr.slice(8));
          resp = await fetch(url, { signal, cache: "reload", headers: { range: "bytes=0-" + (actualLen - 1) } });
        }
        const newEtag = cleanEtag(resp);
        if (resp.status === 416 || (etag && newEtag && newEtag !== etag)) {
          throw new Error("ETag mismatch for " + url);
        }
        if (resp.status >= 300) throw new Error("Bad response code: " + resp.status);
        const cl = resp.headers.get("Content-Length");
        if (resp.status === 200 && (!cl || Number(cl) > length)) {
          fullEtag = newEtag;
          const p = resp.arrayBuffer().catch((err) => {
            if (fullBufPromise === p) fullBufPromise = null;
            throw err;
          });
          fullBufPromise = p;
          const buf = await p;
          return { data: buf.slice(offset, offset + length), etag: fullEtag };
        }
        const data = await resp.arrayBuffer();
        return {
          data,
          etag: newEtag,
          cacheControl: resp.headers.get("Cache-Control") || undefined,
          expires: resp.headers.get("Expires") || undefined
        };
      }
    };
  }

  function registerResilientSource(url) {
    if (!url || !protocolInstance || !window.pmtiles || typeof window.pmtiles.PMTiles !== "function") return;
    if (protocolInstance.tiles && protocolInstance.tiles.has(url)) return;
    try {
      protocolInstance.add(new window.pmtiles.PMTiles(makeResilientPmtilesSource(url)));
    } catch {}
  }

  function ensureProtocol() {
    if (protocolRegistered || !hasLibs()) return;
    if (typeof window.maplibregl.setWorkerUrl === "function") {
      window.maplibregl.setWorkerUrl(absUrl(WORKER_URL));
    }
    protocolInstance = new window.pmtiles.Protocol();
    const rawTile = protocolInstance.tile;
    const extractKey = (url) => {
      if (typeof url !== "string" || !url.startsWith("pmtiles://")) return null;
      const m = /^pmtiles:\/\/(.+)\/\d+\/\d+\/\d+$/.exec(url);
      return m ? m[1] : url.slice("pmtiles://".length);
    };
    const evictOnErr = (url) => {
      const k = extractKey(url);
      if (k) resetPmtilesCache(k);
    };
    window.maplibregl.addProtocol("pmtiles", (params, arg2) => {
      if (typeof arg2 === "function") {
        return rawTile(params, (err, data, cacheControl, expires) => {
          if (err) evictOnErr(params && params.url);
          arg2(err, data, cacheControl, expires);
        });
      }
      const res = rawTile(params, arg2);
      if (res && typeof res.catch === "function") {
        return res.catch((err) => {
          evictOnErr(params && params.url);
          throw err;
        });
      }
      return res;
    });
    const LOCAL_GLYPH_RANGES = new Set(["0-255", "256-511", "1024-1279", "1280-1535", "8192-8447"]);
    const loadGlyphPbf = async (url, signal) => {
      const localUrl = typeof url === "string" && url.startsWith("atlasglyph://") ? url.slice("atlasglyph://".length) : url;
      const m = /\/(\d+-\d+)\.pbf(?:[?#].*)?$/.exec(localUrl || "");
      const range = m ? m[1] : null;
      if (range && LOCAL_GLYPH_RANGES.has(range)) {
        try {
          const resp = await fetch(localUrl, signal ? { signal } : undefined);
          if (resp && resp.ok) return { data: await resp.arrayBuffer() };
        } catch (err) {
          if (signal && signal.aborted) throw err;
        }
      }
      if (range && (typeof navigator === "undefined" || navigator.onLine !== false)) {
        try {
          const remoteUrl = "https://tiles.openfreemap.org/fonts/Noto%20Sans%20Regular/" + range + ".pbf";
          const resp = await fetch(remoteUrl, signal ? { signal } : undefined);
          if (resp && resp.ok) return { data: await resp.arrayBuffer() };
        } catch (err) {
          if (signal && signal.aborted) throw err;
        }
      }
      return { data: new ArrayBuffer(0) };
    };
    window.maplibregl.addProtocol("atlasglyph", (params, arg2) => {
      const url = params && params.url;
      if (typeof arg2 === "function") {
        const ac = typeof AbortController === "function" ? new AbortController() : null;
        loadGlyphPbf(url, ac ? ac.signal : undefined).then(
          (res) => arg2(null, res.data),
          (err) => arg2(err)
        );
        return { cancel: () => { if (ac) ac.abort(); } };
      }
      return loadGlyphPbf(url, arg2 && arg2.signal ? arg2.signal : undefined);
    });
    protocolRegistered = true;
  }

  function langField(lang) {
    if (lang === "en") return ["coalesce", ["get", "name_en"], ["get", "name_ru"], ["get", "name_kk"]];
    if (lang === "kk") return ["coalesce", ["get", "name_kk"], ["get", "name_ru"], ["get", "name_en"]];
    return ["coalesce", ["get", "name_ru"], ["get", "name_en"], ["get", "name_kk"]];
  }

  function ofmLangField(lang) {
    if (lang === "en") return ["coalesce", ["get", "name:en"], ["get", "name:latin"], ["get", "name:ru"], ["get", "name:kk"], ["get", "name"]];
    if (lang === "kk") return ["coalesce", ["get", "name:kk"], ["get", "name:ru"], ["get", "name:en"], ["get", "name:latin"], ["get", "name"]];
    return ["coalesce", ["get", "name:ru"], ["get", "name:en"], ["get", "name:latin"], ["get", "name:kk"], ["get", "name"]];
  }

  function ofmPeakField(lang) {
    const unit = lang === "en" ? " m" : " м";
    return [
      "case",
      ["all", ["has", "ele"], [">", ["to-number", ["get", "ele"], 0], 0]],
      ["concat", ofmLangField(lang), "\n", ["to-string", ["round", ["to-number", ["get", "ele"], 0]]], unit],
      ofmLangField(lang)
    ];
  }

  function attachOpenFreeMap(m) {
    if (!m || map !== m) return;
    if (typeof navigator !== "undefined" && navigator.onLine === false) return;
    if (ofmAttached || m.getSource(OFM_SOURCE_ID)) return;
    try {
      m.addSource(OFM_SOURCE_ID, {
        type: "vector",
        url: OFM_TILEJSON_URL,
        attribution: "OpenFreeMap · OpenMapTiles · © OpenStreetMap contributors"
      });
      const beforeId = m.getLayer(RANGE_LABEL_ID)
        ? RANGE_LABEL_ID
        : m.getLayer(ZONE_FILL_ID)
          ? ZONE_FILL_ID
          : undefined;
      if (!m.getSource(HILLSHADE_SOURCE_ID)) {
        m.addSource(HILLSHADE_SOURCE_ID, {
          type: "raster",
          tiles: [HILLSHADE_TILES_URL],
          tileSize: 256,
          minzoom: 3,
          maxzoom: 13,
          attribution: "Esri World Hillshade"
        });
      }
      if (!m.getLayer(HILLSHADE_LAYER_ID)) {
        m.addLayer({
          id: HILLSHADE_LAYER_ID,
          type: "raster",
          source: HILLSHADE_SOURCE_ID,
          minzoom: 3,
          paint: {
            "raster-opacity": ["interpolate", ["linear"], ["zoom"], 3, 0.10, 6, 0.22, 10, 0.28, 13, 0.24],
            "raster-contrast": 0.35,
            "raster-saturation": -1,
            "raster-brightness-min": 0.0,
            "raster-brightness-max": 0.58
          }
        }, beforeId);
      }
      const layers = [
        {
          id: "ofm-landcover-wood",
          type: "fill",
          source: OFM_SOURCE_ID,
          "source-layer": "landcover",
          minzoom: 5,
          filter: ["in", ["get", "class"], ["literal", ["wood", "forest"]]],
          paint: {
            "fill-color": "#1a2820",
            "fill-opacity": ["interpolate", ["linear"], ["zoom"], 5, 0.16, 9, 0.32, 13, 0.40]
          }
        },
        {
          id: "ofm-landcover-ice",
          type: "fill",
          source: OFM_SOURCE_ID,
          "source-layer": "landcover",
          minzoom: 6,
          filter: ["in", ["get", "class"], ["literal", ["ice", "glacier"]]],
          paint: {
            "fill-color": "#8ba8b5",
            "fill-opacity": ["interpolate", ["linear"], ["zoom"], 6, 0.14, 10, 0.24, 13, 0.30]
          }
        },
        {
          id: "ofm-park",
          type: "fill",
          source: OFM_SOURCE_ID,
          "source-layer": "park",
          minzoom: 6,
          paint: {
            "fill-color": "#1e3026",
            "fill-opacity": ["interpolate", ["linear"], ["zoom"], 6, 0.14, 11, 0.24]
          }
        },
        {
          id: "ofm-water",
          type: "fill",
          source: OFM_SOURCE_ID,
          "source-layer": "water",
          minzoom: 5,
          paint: {
            "fill-color": "#10212b",
            "fill-opacity": ["interpolate", ["linear"], ["zoom"], 5, 0.72, 8, 0.92]
          }
        },
        {
          id: "ofm-waterway",
          type: "line",
          source: OFM_SOURCE_ID,
          "source-layer": "waterway",
          minzoom: 6,
          filter: ["in", ["get", "class"], ["literal", ["river", "canal", "stream"]]],
          paint: {
            "line-color": "#224a5e",
            "line-width": ["interpolate", ["linear"], ["zoom"], 6, 0.5, 10, 1.3, 14, 2.2],
            "line-opacity": ["interpolate", ["linear"], ["zoom"], 6, 0.45, 10, 0.78]
          }
        },
        {
          id: "ofm-roads-major",
          type: "line",
          source: OFM_SOURCE_ID,
          "source-layer": "transportation",
          minzoom: 6,
          filter: ["in", ["get", "class"], ["literal", ["motorway", "trunk", "primary"]]],
          paint: {
            "line-color": "#52635a",
            "line-width": ["interpolate", ["linear"], ["zoom"], 6, 0.55, 10, 1.4, 14, 2.6],
            "line-opacity": ["interpolate", ["linear"], ["zoom"], 6, 0.38, 10, 0.72]
          }
        },
        {
          id: "ofm-roads-minor",
          type: "line",
          source: OFM_SOURCE_ID,
          "source-layer": "transportation",
          minzoom: 10,
          filter: ["in", ["get", "class"], ["literal", ["secondary", "tertiary", "minor"]]],
          paint: {
            "line-color": "#3f4e46",
            "line-width": ["interpolate", ["linear"], ["zoom"], 10, 0.5, 14, 1.4],
            "line-opacity": ["interpolate", ["linear"], ["zoom"], 10, 0.40, 13, 0.65]
          }
        },
        {
          id: "ofm-trails-casing",
          type: "line",
          source: OFM_SOURCE_ID,
          "source-layer": "transportation",
          minzoom: 9,
          filter: ["in", ["get", "class"], ["literal", ["track", "path", "footway", "bridleway", "steps"]]],
          layout: {
            visibility: trailsVisible ? "visible" : "none",
            "line-cap": "round",
            "line-join": "round"
          },
          paint: {
            "line-color": "rgba(12, 16, 14, 0.72)",
            "line-width": ["interpolate", ["linear"], ["zoom"], 9, 1.9, 12, 2.9, 14, 3.8],
            "line-opacity": ["interpolate", ["linear"], ["zoom"], 9, 0.45, 12, 0.78]
          }
        },
        {
          id: "ofm-trails",
          type: "line",
          source: OFM_SOURCE_ID,
          "source-layer": "transportation",
          minzoom: 9,
          filter: ["in", ["get", "class"], ["literal", ["track", "path", "footway", "bridleway", "steps"]]],
          layout: {
            visibility: trailsVisible ? "visible" : "none",
            "line-cap": "round",
            "line-join": "round"
          },
          paint: {
            "line-color": "#e0a86d",
            "line-dasharray": [2.2, 1.8],
            "line-width": ["interpolate", ["linear"], ["zoom"], 9, 1.0, 12, 1.65, 14, 2.3],
            "line-opacity": ["interpolate", ["linear"], ["zoom"], 9, 0.62, 12, 0.90, 14, 0.96]
          }
        },
        {
          id: "ofm-place-city",
          type: "symbol",
          source: OFM_SOURCE_ID,
          "source-layer": "place",
          minzoom: 5,
          filter: ["==", ["get", "class"], "city"],
          layout: {
            "text-field": ofmLangField(currentLang),
            "text-font": ["Atlas Sans Regular"],
            "text-size": ["interpolate", ["linear"], ["zoom"], 5, 10, 10, 13],
            "text-optional": true,
            "text-allow-overlap": false,
            "text-padding": 6
          },
          paint: {
            "text-color": "#b7c9be",
            "text-halo-color": "rgba(12, 18, 16, 0.88)",
            "text-halo-width": 1.2
          }
        },
        {
          id: "ofm-place-town",
          type: "symbol",
          source: OFM_SOURCE_ID,
          "source-layer": "place",
          minzoom: 8,
          filter: ["in", ["get", "class"], ["literal", ["town", "village"]]],
          layout: {
            "text-field": ofmLangField(currentLang),
            "text-font": ["Atlas Sans Regular"],
            "text-size": ["interpolate", ["linear"], ["zoom"], 8, 9.5, 13, 12],
            "text-optional": true,
            "text-allow-overlap": false,
            "text-padding": 5
          },
          paint: {
            "text-color": "#98ada0",
            "text-halo-color": "rgba(12, 18, 16, 0.85)",
            "text-halo-width": 1.1
          }
        },
        {
          id: "ofm-peak-label",
          type: "symbol",
          source: OFM_SOURCE_ID,
          "source-layer": "mountain_peak",
          minzoom: 9,
          layout: {
            "text-field": ofmPeakField(currentLang),
            "text-font": ["Atlas Sans Medium"],
            "text-size": ["interpolate", ["linear"], ["zoom"], 9, 9.5, 13, 11.5],
            "text-optional": true,
            "text-allow-overlap": false,
            "text-padding": 5
          },
          paint: {
            "text-color": "#d9c2ae",
            "text-halo-color": "rgba(12, 18, 16, 0.90)",
            "text-halo-width": 1.2
          }
        }
      ];
      for (const def of layers) {
        if (!m.getLayer(def.id)) m.addLayer(def, beforeId);
      }
      if (!m.getSource(WMT_SOURCE_ID)) {
        m.addSource(WMT_SOURCE_ID, {
          type: "raster",
          tiles: [WMT_TILES_URL],
          tileSize: 256,
          minzoom: 8,
          maxzoom: 17,
          attribution: "Waymarked Trails · © OpenStreetMap contributors"
        });
      }
      if (!m.getLayer(WMT_LAYER_ID)) {
        m.addLayer({
          id: WMT_LAYER_ID,
          type: "raster",
          source: WMT_SOURCE_ID,
          minzoom: 8,
          layout: {
            visibility: trailsVisible ? "visible" : "none"
          },
          paint: {
            "raster-opacity": ["interpolate", ["linear"], ["zoom"], 8, 0.35, 10, 0.72, 13, 0.90]
          }
        }, beforeId);
      }
      ofmAttached = true;
    } catch (err) {
      if (!ofmErrorLogged && typeof console !== "undefined") {
        ofmErrorLogged = true;
        console.info("[world-2d] OpenFreeMap unavailable, staying on offline base:", err && err.message ? err.message : err);
      }
      detachOpenFreeMap(m);
    }
  }

  function clearTileRetries(srcId = null) {
    if (srcId) {
      const st = tileRetryState.get(srcId);
      if (st && st.timer) clearTimeout(st.timer);
      tileRetryState.delete(srcId);
      return;
    }
    for (const st of tileRetryState.values()) {
      if (st && st.timer) clearTimeout(st.timer);
    }
    tileRetryState.clear();
  }

  function retryErroredTiles(m, srcId) {
    if (!m || map !== m || !srcId) return false;
    try {
      const sc = m.style && m.style.sourceCaches && m.style.sourceCaches[srcId];
      if (sc && sc._tiles && typeof sc._tiles === "object") {
        let removed = 0;
        for (const key of Object.keys(sc._tiles)) {
          const t = sc._tiles[key];
          if (t && (t.state === "errored" || t.state === "expired")) {
            if (typeof sc._removeTile === "function") sc._removeTile(key);
            else delete sc._tiles[key];
            removed++;
          }
        }
        if (removed > 0) {
          if (typeof sc.update === "function" && m.transform) sc.update(m.transform);
          if (typeof m.triggerRepaint === "function") m.triggerRepaint();
          return true;
        }
        return false;
      }
      const src = m.getSource && m.getSource(srcId);
      if (src && typeof src.reload === "function") {
        src.reload();
        return true;
      }
    } catch {}
    return false;
  }

  function scheduleTileSourceRetry(m, srcId) {
    if (!m || map !== m || !srcId) return;
    if (typeof navigator !== "undefined" && navigator.onLine === false) return;
    let st = tileRetryState.get(srcId);
    if (!st) {
      st = { attempts: 0, timer: 0 };
      tileRetryState.set(srcId, st);
    }
    if (st.timer || st.attempts >= TILE_RETRY_DELAYS_MS.length) return;
    const delay = TILE_RETRY_DELAYS_MS[st.attempts++];
    st.timer = setTimeout(() => {
      st.timer = 0;
      if (map !== m || !m.getSource || !m.getSource(srcId)) return;
      if (typeof navigator !== "undefined" && navigator.onLine === false) return;
      retryErroredTiles(m, srcId);
    }, delay);
  }

  function detachOpenFreeMap(m) {
    ofmAttached = false;
    clearTileRetries(OFM_SOURCE_ID);
    clearTileRetries(WMT_SOURCE_ID);
    clearTileRetries(HILLSHADE_SOURCE_ID);
    if (!m) return;
    for (let i = OFM_LAYER_IDS.length - 1; i >= 0; i--) {
      try { if (m.getLayer(OFM_LAYER_IDS[i])) m.removeLayer(OFM_LAYER_IDS[i]); } catch {}
    }
    try { if (m.getSource(WMT_SOURCE_ID)) m.removeSource(WMT_SOURCE_ID); } catch {}
    try { if (m.getSource(HILLSHADE_SOURCE_ID)) m.removeSource(HILLSHADE_SOURCE_ID); } catch {}
    try { if (m.getSource(OFM_SOURCE_ID)) m.removeSource(OFM_SOURCE_ID); } catch {}
  }

  function normalizeStyle(raw) {
    const style = JSON.parse(JSON.stringify(raw));
    if (typeof style.glyphs === "string" && style.glyphs.startsWith("./")) {
      style.glyphs = "atlasglyph://" + absUrl(style.glyphs).replace(/%7B/gi, "{").replace(/%7D/gi, "}");
    }
    if (style.sources && typeof style.sources === "object") {
      for (const src of Object.values(style.sources)) {
        if (!src || typeof src !== "object") continue;
        if (typeof src.url === "string" && src.url.startsWith("pmtiles://./")) {
          const resolved = absUrl(src.url.slice("pmtiles://".length));
          const busted = resolved.includes("?") ? resolved : resolved + "?v=" + encodeURIComponent(BUILD);
          src.url = "pmtiles://" + busted;
        } else if (typeof src.url === "string" && src.url.startsWith("./")) {
          src.url = absUrl(src.url);
        }
        if (typeof src.data === "string" && src.data.startsWith("./")) {
          src.data = absUrl(src.data);
        }
      }
    }
    return style;
  }

  function buildRegionZonesGeojson(regions, activeRegionId, statusFn, lang) {
    const regApi = window.__alatauRegionRegistry;
    const features = [];
    for (const r of regions || []) {
      if (!r || !r.bounds) continue;
      const b = r.bounds;
      const meta = regApi && typeof regApi.getRegionMeta === "function" ? regApi.getRegionMeta(r, lang) : { title: r.id };
      const isActive = r.id === activeRegionId;
      const isReady = r.status === "ready";
      const isOffline = typeof statusFn === "function" ? Boolean(statusFn(r)) : false;
      const state = !isReady ? "soon" : isActive ? "active" : isOffline ? "offline" : "ready";
      features.push({
        type: "Feature",
        id: r.id,
        properties: {
          id: "zone:" + r.id,
          regionId: r.id,
          title: meta.title || r.id,
          state,
          isActive,
          isReady,
          isOffline,
          hover: r.id === hoveredRegionId
        },
        geometry: {
          type: "Polygon",
          coordinates: [[
            [b.west, b.south],
            [b.east, b.south],
            [b.east, b.north],
            [b.west, b.north],
            [b.west, b.south]
          ]]
        }
      });
    }
    return { type: "FeatureCollection", features };
  }

  function buildGpxGeojson(track) {
    if (!track || !Array.isArray(track.coords) || track.coords.length < 2) {
      return {
        line: { type: "FeatureCollection", features: [] },
        points: { type: "FeatureCollection", features: [] }
      };
    }
    const cleanCoords = [];
    for (const pt of track.coords) {
      if (Array.isArray(pt) && pt.length >= 2) {
        const lon = Number(pt[0]);
        const lat = Number(pt[1]);
        if (Number.isFinite(lon) && Number.isFinite(lat)) cleanCoords.push([lon, lat]);
      }
    }
    if (cleanCoords.length < 2) {
      return {
        line: { type: "FeatureCollection", features: [] },
        points: { type: "FeatureCollection", features: [] }
      };
    }
    let color;
    if (Array.isArray(track.coreColor) && track.coreColor.length >= 3) {
      const rgb = track.coreColor.slice(0, 3).map((v) => Math.round(clamp(v, 0, 1) * 255));
      color = `rgb(${rgb[0]}, ${rgb[1]}, ${rgb[2]})`;
    } else if (track.isCustomGpx) {
      color = "#c855ff";
    } else if (track.schematic) {
      color = "#ffb347";
    } else {
      color = "#f1925b";
    }
    const first = cleanCoords[0];
    const last = cleanCoords[cleanCoords.length - 1];
    return {
      line: {
        type: "FeatureCollection",
        features: [{
          type: "Feature",
          properties: { color },
          geometry: { type: "LineString", coordinates: cleanCoords }
        }]
      },
      points: {
        type: "FeatureCollection",
        features: [
          { type: "Feature", properties: { role: "start", color: "#6fd89a" }, geometry: { type: "Point", coordinates: first } },
          { type: "Feature", properties: { role: "end", color }, geometry: { type: "Point", coordinates: last } }
        ]
      }
    };
  }

  function addDynamicLayers(m) {
    if (!m.getSource("world-region-zones")) {
      m.addSource("world-region-zones", {
        type: "geojson",
        data: { type: "FeatureCollection", features: [] }
      });
    }
    if (!m.getLayer(ZONE_FILL_ID)) {
      m.addLayer({
        id: ZONE_FILL_ID,
        type: "fill",
        source: "world-region-zones",
        paint: {
          "fill-color": [
            "match", ["get", "state"],
            "active", "#f1925b",
            "offline", "#6fd89a",
            "ready", "#8fb89f",
            "#7a8880"
          ],
          "fill-opacity": [
            "interpolate", ["linear"], ["zoom"],
            5, [
              "case",
              ["boolean", ["get", "hover"], false], 0.30,
              ["==", ["get", "state"], "active"], 0.22,
              ["==", ["get", "state"], "offline"], 0.16,
              0.10
            ],
            7, [
              "case",
              ["boolean", ["get", "hover"], false], 0.18,
              ["==", ["get", "state"], "active"], 0.10,
              ["==", ["get", "state"], "offline"], 0.08,
              0.05
            ],
            9, [
              "case",
              ["boolean", ["get", "hover"], false], 0.06,
              ["==", ["get", "state"], "active"], 0.025,
              ["==", ["get", "state"], "offline"], 0.02,
              0.015
            ]
          ]
        }
      }, "world-regions-dot");
    }
    const beforeDot = m.getLayer(REGION_DOT_ID) ? REGION_DOT_ID : undefined;
    if (!m.getLayer(ZONE_LINE_ID)) {
      m.addLayer({
        id: ZONE_LINE_ID,
        type: "line",
        source: "world-region-zones",
        filter: ["!=", ["get", "state"], "soon"],
        paint: {
          "line-color": [
            "match", ["get", "state"],
            "active", "#f1925b",
            "offline", "#6fd89a",
            "ready", "#b6d0bf",
            "#7a8880"
          ],
          "line-width": [
            "case",
            ["boolean", ["get", "hover"], false], 2.6,
            ["==", ["get", "state"], "active"], 2.2,
            1.4
          ]
        }
      }, beforeDot);
    }
    if (!m.getLayer(ZONE_LINE_ID + "-soon")) {
      m.addLayer({
        id: ZONE_LINE_ID + "-soon",
        type: "line",
        source: "world-region-zones",
        filter: ["==", ["get", "state"], "soon"],
        paint: {
          "line-color": "#7a8880",
          "line-width": 1.3,
          "line-dasharray": [3, 2]
        }
      }, beforeDot);
    }

    if (!m.getSource(CATALOG_SOURCE_ID)) {
      m.addSource(CATALOG_SOURCE_ID, {
        type: "geojson",
        data: { type: "FeatureCollection", features: [] },
        cluster: true,
        clusterRadius: 36,
        clusterMaxZoom: 12
      });
    }
    if (!m.getLayer(CATALOG_CLUSTER_ID)) {
      m.addLayer({
        id: CATALOG_CLUSTER_ID,
        type: "circle",
        source: CATALOG_SOURCE_ID,
        filter: ["has", "point_count"],
        minzoom: 8,
        paint: {
          "circle-color": "#2a3830",
          "circle-stroke-color": "#f1925b",
          "circle-stroke-width": 1.6,
          "circle-radius": ["step", ["get", "point_count"], 12, 10, 15, 40, 18]
        }
      });
    }
    if (!m.getLayer(CATALOG_CLUSTER_COUNT_ID)) {
      m.addLayer({
        id: CATALOG_CLUSTER_COUNT_ID,
        type: "symbol",
        source: CATALOG_SOURCE_ID,
        filter: ["has", "point_count"],
        minzoom: 8,
        layout: {
          "text-field": ["get", "point_count_abbreviated"],
          "text-font": ["Atlas Sans Medium"],
          "text-size": 10.5
        },
        paint: { "text-color": "#f6ede6" }
      });
    }
    if (!m.getLayer(CATALOG_DOT_ID)) {
      m.addLayer({
        id: CATALOG_DOT_ID,
        type: "circle",
        source: CATALOG_SOURCE_ID,
        filter: ["!", ["has", "point_count"]],
        minzoom: 8,
        paint: {
          "circle-radius": ["interpolate", ["linear"], ["zoom"], 8, 3.6, 12, 5.2],
          "circle-color": [
            "match", ["get", "cat"],
            "summit", "#f1925b",
            "lake", "#4ea8de",
            "pass", "#f2c14e",
            "waterfall", "#39c5bb",
            "hut", "#6fd89a",
            "camp", "#6fd89a",
            "glacier", "#9ed2e6",
            "#c8d6cd"
          ],
          "circle-stroke-color": "#0e1412",
          "circle-stroke-width": 1.4
        }
      });
    }
    if (!m.getLayer(CATALOG_LABEL_ID)) {
      m.addLayer({
        id: CATALOG_LABEL_ID,
        type: "symbol",
        source: CATALOG_SOURCE_ID,
        filter: ["!", ["has", "point_count"]],
        minzoom: 10.5,
        layout: {
          "text-field": ["get", "label"],
          "text-font": ["Atlas Sans Regular"],
          "text-size": ["interpolate", ["linear"], ["zoom"], 10.5, 10, 13, 11.5],
          "text-offset": [0, 0.8],
          "text-anchor": "top",
          "text-optional": true,
          "text-allow-overlap": false
        },
        paint: {
          "text-color": "#e5eee8",
          "text-halo-color": "rgba(10, 15, 13, 0.90)",
          "text-halo-width": 1.2
        }
      });
    }

    if (!m.getSource("world-gpx-line")) {
      m.addSource("world-gpx-line", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
    }
    if (!m.getSource("world-gpx-points")) {
      m.addSource("world-gpx-points", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
    }
    if (!m.getLayer("world-gpx-casing")) {
      m.addLayer({
        id: "world-gpx-casing",
        type: "line",
        source: "world-gpx-line",
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": "rgba(9, 14, 12, 0.85)", "line-width": 6.4 }
      });
    }
    if (!m.getLayer("world-gpx-core")) {
      m.addLayer({
        id: "world-gpx-core",
        type: "line",
        source: "world-gpx-line",
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": ["coalesce", ["get", "color"], "#c855ff"], "line-width": 3.2 }
      });
    }
    if (!m.getLayer("world-gpx-endpoints")) {
      m.addLayer({
        id: "world-gpx-endpoints",
        type: "circle",
        source: "world-gpx-points",
        paint: {
          "circle-radius": 5.2,
          "circle-color": ["coalesce", ["get", "color"], "#6fd89a"],
          "circle-stroke-color": "#f2f5f1",
          "circle-stroke-width": 2
        }
      });
    }

    if (!m.getSource("world-selected-place")) {
      m.addSource("world-selected-place", {
        type: "geojson",
        data: { type: "FeatureCollection", features: [] }
      });
    }
    if (!m.getLayer("world-selected-place-halo")) {
      m.addLayer({
        id: "world-selected-place-halo",
        type: "circle",
        source: "world-selected-place",
        paint: {
          "circle-radius": 13,
          "circle-color": "#f1925b",
          "circle-opacity": 0.28
        }
      });
    }
    if (!m.getLayer("world-selected-place-dot")) {
      m.addLayer({
        id: "world-selected-place-dot",
        type: "circle",
        source: "world-selected-place",
        paint: {
          "circle-radius": 6,
          "circle-color": "#f1925b",
          "circle-stroke-color": "#ffffff",
          "circle-stroke-width": 2.2
        }
      });
    }
    if (!m.getLayer("world-selected-place-label")) {
      m.addLayer({
        id: "world-selected-place-label",
        type: "symbol",
        source: "world-selected-place",
        layout: {
          "text-field": ["get", "label"],
          "text-font": ["Atlas Sans Medium"],
          "text-size": 12.5,
          "text-offset": [0, 1.05],
          "text-anchor": "top",
          "text-optional": false
        },
        paint: {
          "text-color": "#fff5ed",
          "text-halo-color": "rgba(10, 15, 13, 0.94)",
          "text-halo-width": 1.8
        }
      });
    }

    // Attach online OpenFreeMap vector detail below our overlays & markers
    attachOpenFreeMap(m);

    // Apply current language & pending state
    applyLanguageToMap(m, currentLang);
    if (pendingRegions) {
      applyRegionsToMap(m, pendingRegions.regions, pendingRegions.activeRegionId, pendingRegions.statusFn);
    }
    if (pendingGpx !== null) {
      applyGpxToMap(m, pendingGpx);
    }
    if (pendingCatalogPlaces !== null) {
      applyCatalogPlacesToMap(m, pendingCatalogPlaces);
    }
    if (pendingSelectedPlace !== null) {
      applySelectedPlaceToMap(m, pendingSelectedPlace);
    }
  }

  function buildCatalogPlacesGeojson(items) {
    if (!Array.isArray(items) || !items.length) {
      return { type: "FeatureCollection", features: [] };
    }
    const features = [];
    for (const it of items) {
      if (!it || !Number.isFinite(it.lon) || !Number.isFinite(it.lat)) continue;
      features.push({
        type: "Feature",
        properties: {
          placeId: String(it.id || ""),
          cat: String(it.cat || "summit"),
          label: String(it.label || "")
        },
        geometry: {
          type: "Point",
          coordinates: [wrapLon(it.lon), clamp(it.lat, -MAX_LAT, MAX_LAT)]
        }
      });
    }
    return { type: "FeatureCollection", features };
  }

  function applyCatalogPlacesToMap(m, items) {
    const src = m.getSource(CATALOG_SOURCE_ID);
    if (!src) return;
    src.setData(buildCatalogPlacesGeojson(items));
  }

  function applySelectedPlaceToMap(m, place) {
    const src = m.getSource("world-selected-place");
    if (!src) return;
    if (!place || !Number.isFinite(place.lon) || !Number.isFinite(place.lat)) {
      src.setData({ type: "FeatureCollection", features: [] });
      return;
    }
    const label = place.eleText ? `${place.title || ""} · ${place.eleText}`.trim() : String(place.title || "");
    src.setData({
      type: "FeatureCollection",
      features: [{
        type: "Feature",
        properties: { label },
        geometry: { type: "Point", coordinates: [wrapLon(place.lon), clamp(place.lat, -MAX_LAT, MAX_LAT)] }
      }]
    });
  }

  function applyLanguageToMap(m, lang) {
    const expr = langField(lang);
    for (const id of [RANGE_LABEL_ID, CITY_LABEL_ID, REGION_LABEL_ID]) {
      if (m.getLayer(id)) m.setLayoutProperty(id, "text-field", expr);
    }
    const ofmExpr = ofmLangField(lang);
    for (const id of ["ofm-place-city", "ofm-place-town"]) {
      if (m.getLayer(id)) m.setLayoutProperty(id, "text-field", ofmExpr);
    }
    if (m.getLayer("ofm-peak-label")) m.setLayoutProperty("ofm-peak-label", "text-field", ofmPeakField(lang));
  }

  function updateRegionZonesData(m, regions, activeRegionId, statusFn) {
    const src = m.getSource("world-region-zones");
    if (src) src.setData(buildRegionZonesGeojson(regions, activeRegionId, statusFn, currentLang));
    if (m.getLayer(REGION_DOT_ID)) {
      const expr = ["match", ["get", "regionId"]];
      let hasAny = false;
      for (const r of regions || []) {
        if (!r || !r.id) continue;
        const isReady = r.status === "ready";
        const isActive = r.id === activeRegionId;
        const isOffline = typeof statusFn === "function" ? Boolean(statusFn(r)) : false;
        const col = !isReady ? "#7a8880" : isActive ? "#f1925b" : isOffline ? "#6fd89a" : "#8fb89f";
        expr.push(r.id, col);
        hasAny = true;
      }
      if (hasAny) {
        expr.push("#8fb89f");
        m.setPaintProperty(REGION_DOT_ID, "circle-color", expr);
      }
    }
  }

  function applyRegionsToMap(m, regions, activeRegionId, statusFn) {
    updateRegionZonesData(m, regions, activeRegionId, statusFn);
    syncRegionalDetailOverlays(m);
  }

  function boundsIntersectViewport(m, b) {
    if (!m || !b) return false;
    const mb = m.getBounds();
    if (!mb) return false;
    const w = b.west ?? b.minLon;
    const s = b.south ?? b.minLat;
    const e = b.east ?? b.maxLon;
    const n = b.north ?? b.maxLat;
    if (![w, s, e, n].every(Number.isFinite)) return false;
    return !(e < mb.getWest() || w > mb.getEast() || n < mb.getSouth() || s > mb.getNorth());
  }

  function resolveRegionPmtilesUrl(region) {
    if (!region || !region.id || !region.paths || !region.paths.cartographiaCurrent) return Promise.resolve(null);
    if (regionPackUrlCache.has(region.id)) return regionPackUrlCache.get(region.id);
    const curUrl = absUrl(region.paths.cartographiaCurrent);
    const p = fetch(curUrl)
      .then((res) => (res.ok ? res.json() : null))
      .then((json) => {
        const packId = json && (json.packId || json.activePack);
        if (!packId) {
          regionPackUrlCache.delete(region.id);
          return null;
        }
        const baseDir = curUrl.slice(0, curUrl.lastIndexOf("/") + 1);
        return new URL("packs/" + encodeURIComponent(packId) + "/base.pmtiles", baseDir).href;
      })
      .catch(() => {
        regionPackUrlCache.delete(region.id);
        return null;
      });
    regionPackUrlCache.set(region.id, p);
    return p;
  }

  function detachRegionDetail(m, regionId) {
    const entry = attachedRegionPacks.get(regionId);
    if (!entry) return;
    attachedRegionPacks.delete(regionId);
    if (!m) return;
    for (const layerId of entry.layerIds) {
      try { if (m.getLayer(layerId)) m.removeLayer(layerId); } catch {}
    }
    try { if (m.getSource(entry.sourceId)) m.removeSource(entry.sourceId); } catch {}
  }

  function attachRegionDetail(m, region, pmtilesUrl) {
    if (!m || !mapReady || map !== m || !pmtilesUrl) return;
    if (attachedRegionPacks.has(region.id)) return;
    const sourceId = "region-detail-" + region.id;
    const beforeId = m.getLayer(ZONE_LINE_ID)
      ? ZONE_LINE_ID
      : m.getLayer(REGION_DOT_ID)
        ? REGION_DOT_ID
        : undefined;
    const layerDefs = [
      {
        id: sourceId + "-ice",
        type: "fill",
        source: sourceId,
        "source-layer": "ice",
        minzoom: 8,
        paint: { "fill-color": "#bfd5e0", "fill-opacity": 0.36 }
      },
      {
        id: sourceId + "-water-area",
        type: "fill",
        source: sourceId,
        "source-layer": "water_area",
        minzoom: 8,
        paint: { "fill-color": "#1c3d4d", "fill-opacity": 0.85 }
      },
      {
        id: sourceId + "-water-line",
        type: "line",
        source: sourceId,
        "source-layer": "water_line",
        minzoom: 8,
        paint: {
          "line-color": "#3b82a0",
          "line-width": ["interpolate", ["linear"], ["zoom"], 8, 0.9, 13, 2.2],
          "line-opacity": 0.85
        }
      },
      {
        id: sourceId + "-roads",
        type: "line",
        source: sourceId,
        "source-layer": "roads",
        minzoom: 8,
        paint: {
          "line-color": "#7b8e84",
          "line-width": ["interpolate", ["linear"], ["zoom"], 8, 0.7, 13, 2.1],
          "line-opacity": 0.72
        }
      },
      {
        id: sourceId + "-paths-casing",
        type: "line",
        source: sourceId,
        "source-layer": "mountain_paths",
        minzoom: 9,
        layout: {
          visibility: trailsVisible ? "visible" : "none",
          "line-cap": "round",
          "line-join": "round"
        },
        paint: {
          "line-color": "rgba(12, 16, 14, 0.76)",
          "line-width": ["interpolate", ["linear"], ["zoom"], 9, 2.0, 12, 3.0, 14, 4.0],
          "line-opacity": 0.78
        }
      },
      {
        id: sourceId + "-paths",
        type: "line",
        source: sourceId,
        "source-layer": "mountain_paths",
        minzoom: 9,
        layout: {
          visibility: trailsVisible ? "visible" : "none",
          "line-cap": "round",
          "line-join": "round"
        },
        paint: {
          "line-color": "#e8b377",
          "line-dasharray": [2.4, 1.7],
          "line-width": ["interpolate", ["linear"], ["zoom"], 9, 1.1, 12, 1.7, 14, 2.3],
          "line-opacity": 0.95
        }
      }
    ];
    try {
      registerResilientSource(pmtilesUrl);
      if (!m.getSource(sourceId)) {
        m.addSource(sourceId, {
          type: "vector",
          url: "pmtiles://" + pmtilesUrl,
          bounds: [region.bounds.west, region.bounds.south, region.bounds.east, region.bounds.north]
        });
      }
      const addedLayers = [];
      for (const def of layerDefs) {
        if (!m.getLayer(def.id)) {
          m.addLayer(def, beforeId);
          addedLayers.push(def.id);
        }
      }
      attachedRegionPacks.set(region.id, { sourceId, layerIds: addedLayers });
    } catch (err) {
      if (typeof console !== "undefined") console.warn("[world-2d] region detail error:", err);
    }
  }

  function syncRegionalDetailOverlays(m) {
    if (!m || !mapReady || map !== m || !pendingRegions) return;
    const worldZoom = m.getZoom() + 1;
    const { regions, activeRegionId, statusFn } = pendingRegions;
    if (worldZoom < REGION_DETAIL_DETACH_Z) {
      for (const id of Array.from(attachedRegionPacks.keys())) detachRegionDetail(m, id);
      return;
    }
    const keepIds = new Set();
    const toAttach = [];
    const isOnline = typeof navigator === "undefined" || navigator.onLine !== false;
    for (const r of regions || []) {
      if (!r || r.status !== "ready" || !r.bounds) continue;
      const isOffline = typeof statusFn === "function" ? Boolean(statusFn(r)) : false;
      const eligible = isOffline || r.id === activeRegionId || isOnline;
      if (!eligible) continue;
      if (!boundsIntersectViewport(m, r.bounds)) continue;
      if (attachedRegionPacks.has(r.id)) {
        keepIds.add(r.id);
      } else if (worldZoom >= REGION_DETAIL_ATTACH_Z) {
        keepIds.add(r.id);
        toAttach.push(r);
      }
    }
    for (const id of Array.from(attachedRegionPacks.keys())) {
      if (!keepIds.has(id)) detachRegionDetail(m, id);
    }
    if (!toAttach.length) return;
    const seq = regionOverlaySyncSeq;
    for (const r of toAttach) {
      resolveRegionPmtilesUrl(r).then((url) => {
        if (!url || map !== m || !mapReady || seq !== regionOverlaySyncSeq) return;
        if (m.getZoom() + 1 < REGION_DETAIL_DETACH_Z) return;
        if (!boundsIntersectViewport(m, r.bounds)) return;
        attachRegionDetail(m, r, url);
      });
    }
  }

  function applyGpxToMap(m, track) {
    const data = buildGpxGeojson(track);
    const lSrc = m.getSource("world-gpx-line");
    const pSrc = m.getSource("world-gpx-points");
    if (lSrc) lSrc.setData(data.line);
    if (pSrc) pSrc.setData(data.points);
  }

  function findRegionFeatureAt(m, point) {
    const layers = INTERACTIVE_LAYERS.filter((id) => m.getLayer(id));
    if (!layers.length) return null;
    const bbox = [
      [point.x - 10, point.y - 10],
      [point.x + 10, point.y + 10]
    ];
    const feats = m.queryRenderedFeatures(bbox, { layers });
    if (!feats || !feats.length) return null;
    const placeHit = feats.find(
      (f) => f.layer && (f.layer.id === CATALOG_DOT_ID || f.layer.id === CATALOG_LABEL_ID) && f.properties && f.properties.placeId
    );
    if (placeHit) return { type: "place", placeId: String(placeHit.properties.placeId), feature: placeHit };
    const catCluster = feats.find((f) => f.layer && f.layer.id === CATALOG_CLUSTER_ID);
    if (catCluster) return { type: "catalog-cluster", feature: catCluster };
    const dotOrLabel = feats.find(
      (f) => f.layer && (f.layer.id === REGION_DOT_ID || f.layer.id === REGION_LABEL_ID) && f.properties && f.properties.regionId
    );
    if (dotOrLabel) return { type: "region", regionId: String(dotOrLabel.properties.regionId), feature: dotOrLabel };
    const zone = feats.find((f) => f.properties && f.properties.regionId);
    if (zone) return { type: "region", regionId: String(zone.properties.regionId), feature: zone };
    return null;
  }

  function loadStyleAndMarkers() {
    if (!cachedStylePromise) {
      cachedStylePromise = (async () => {
        const styleRes = await fetch(absUrl(STYLE_URL));
        if (!styleRes.ok) throw new Error("Failed to load world style.json: HTTP " + styleRes.status);
        const rawStyle = await styleRes.json();
        return normalizeStyle(rawStyle);
      })().catch((err) => {
        cachedStylePromise = null;
        throw err;
      });
    }
    return cachedStylePromise.then((s) => JSON.parse(JSON.stringify(s)));
  }

  function mount(el, opts = {}) {
    if (!isVectorMode() || !el) return false;
    containerEl = el;
    callbacks = opts || {};
    if (opts.lang) currentLang = opts.lang;
    if (opts.view) {
      lastView = {
        lon: Number.isFinite(opts.view.lon) ? wrapLon(opts.view.lon) : lastView.lon,
        lat: Number.isFinite(opts.view.lat) ? clamp(opts.view.lat, -MAX_LAT, MAX_LAT) : lastView.lat,
        zoom: Number.isFinite(opts.view.zoom) ? clamp(opts.view.zoom, EXT_MIN_ZOOM, EXT_MAX_ZOOM) : lastView.zoom
      };
    }
    containerEl.hidden = false;
    if (map) {
      if (opts.view) {
        map.jumpTo({
          center: [lastView.lon, lastView.lat],
          zoom: clamp(lastView.zoom - 1, MIN_ZOOM, MAX_ZOOM)
        });
      }
      map.resize();
      return true;
    }

    ensureProtocol();
    resetPmtilesCache();
    worldBaseRetried = false;
    const seq = ++mountSeq;
    mapReady = false;

    loadStyleAndMarkers().then((style) => {
      if (seq !== mountSeq || map || !containerEl || containerEl.hidden) return;
      if (style && style.sources && typeof style.sources === "object") {
        for (const src of Object.values(style.sources)) {
          if (src && typeof src.url === "string" && src.url.startsWith("pmtiles://")) {
            registerResilientSource(src.url.slice("pmtiles://".length));
          }
        }
      }
      const expr = langField(currentLang);
      for (const layer of (style && Array.isArray(style.layers) ? style.layers : [])) {
        if (layer && layer.type === "symbol" && (layer.id === RANGE_LABEL_ID || layer.id === CITY_LABEL_ID || layer.id === REGION_LABEL_ID)) {
          layer.layout = Object.assign({}, layer.layout, { "text-field": expr });
        }
      }
      const initialView = { ...lastView };
      const m = new window.maplibregl.Map({
        container: containerEl,
        style,
        center: [initialView.lon, initialView.lat],
        zoom: clamp(initialView.zoom - 1, MIN_ZOOM, MAX_ZOOM),
        minZoom: MIN_ZOOM,
        maxZoom: MAX_ZOOM,
        pitchWithRotate: false,
        dragRotate: false,
        touchPitch: false,
        attributionControl: false
      });
      map = m;

      m.on("error", (e) => {
        if (map !== m) return;
        const srcId = e && e.sourceId;
        const msg = String((e && e.error && e.error.message) || (e && e.message) || "");
        if (srcId === WMT_SOURCE_ID || msg.includes("waymarkedtrails.org")) {
          if (!wmtErrorLogged && typeof console !== "undefined") {
            wmtErrorLogged = true;
            console.info("[world-2d] Waymarked Trails unavailable, using OpenFreeMap trails:", (e && e.error) || e);
          }
          scheduleTileSourceRetry(m, WMT_SOURCE_ID);
          return;
        }
        if (srcId === OFM_SOURCE_ID || msg.includes("tiles.openfreemap.org")) {
          if (typeof navigator !== "undefined" && navigator.onLine === false) {
            detachOpenFreeMap(m);
            return;
          }
          if (!ofmErrorLogged && typeof console !== "undefined") {
            ofmErrorLogged = true;
            console.info("[world-2d] OpenFreeMap error (retrying failed tiles):", (e && e.error) || e);
          }
          scheduleTileSourceRetry(m, OFM_SOURCE_ID);
          return;
        }
        if (msg.includes("data/world/glyphs/")) return;
        if (typeof console !== "undefined") console.warn("[world-2d] maplibre error:", e && e.error ? e.error : e);
        if (srcId && srcId.startsWith("region-detail-")) {
          scheduleTileSourceRetry(m, srcId);
          return;
        }
        if (srcId === "world-base" && !worldBaseRetried) {
          worldBaseRetried = true;
          resetPmtilesCache();
          try {
            const srcObj = m.getSource && m.getSource("world-base");
            const srcUrl = srcObj && typeof srcObj.url === "string" && srcObj.url.startsWith("pmtiles://") ? srcObj.url.slice("pmtiles://".length) : null;
            if (srcUrl) registerResilientSource(srcUrl);
          } catch {}
          setTimeout(() => {
            if (map !== m) return;
            try {
              const src = m.getSource && m.getSource("world-base");
              if (src && typeof src.reload === "function") src.reload();
              else if (m.style && typeof m.style.sourceCaches === "object") {
                const sc = m.style.sourceCaches["world-base"];
                if (sc && typeof sc.reload === "function") sc.reload();
              }
            } catch {}
          }, 250);
        }
      });

      m.on("sourcedata", (e) => {
        if (map !== m || !e || !e.sourceId) return;
        if (e.isSourceLoaded && tileRetryState.has(e.sourceId)) {
          const st = tileRetryState.get(e.sourceId);
          if (st && !st.timer) st.attempts = 0;
        }
      });

      const recoverStaleTiles = () => {
        for (const [srcId, st] of tileRetryState.entries()) {
          if (st && !st.timer) {
            st.attempts = 0;
            retryErroredTiles(m, srcId);
          }
        }
      };

      m.on("move", () => {
        const c = m.getCenter();
        lastView = { lon: wrapLon(c.lng), lat: clamp(c.lat, -MAX_LAT, MAX_LAT), zoom: m.getZoom() + 1 };
        if (typeof callbacks.onMove === "function") callbacks.onMove(lastView);
      });
      m.on("moveend", () => {
        if (!mapReady) return;
        syncRegionalDetailOverlays(m);
        recoverStaleTiles();
        if (typeof callbacks.onMoveEnd === "function") callbacks.onMoveEnd(getBounds());
      });
      m.on("zoomend", () => {
        if (!mapReady) return;
        syncRegionalDetailOverlays(m);
        recoverStaleTiles();
        if (typeof callbacks.onMoveEnd === "function") callbacks.onMoveEnd(getBounds());
      });

      m.on("mousemove", (e) => {
        if (!mapReady) return;
        const hit = findRegionFeatureAt(m, e.point);
        const isInteractive = Boolean(hit);
        m.getCanvas().style.cursor = isInteractive ? "pointer" : "grab";
        const regId = hit && hit.type === "region" ? hit.regionId : null;
        if (regId !== hoveredRegionId) {
          hoveredRegionId = regId;
          if (pendingRegions) {
            updateRegionZonesData(m, pendingRegions.regions, pendingRegions.activeRegionId, pendingRegions.statusFn);
          }
          if (typeof callbacks.onRegionHover === "function") callbacks.onRegionHover(regId);
        }
      });

      const handleMouseLeave = () => {
        if (map !== m) return;
        m.getCanvas().style.cursor = "grab";
        if (hoveredRegionId !== null) {
          hoveredRegionId = null;
          if (mapReady && pendingRegions) {
            updateRegionZonesData(m, pendingRegions.regions, pendingRegions.activeRegionId, pendingRegions.statusFn);
          }
          if (typeof callbacks.onRegionHover === "function") callbacks.onRegionHover(null);
        }
      };
      m.getCanvas().addEventListener("mouseleave", handleMouseLeave);

      m.on("click", (e) => {
        if (!mapReady) return;
        const hit = findRegionFeatureAt(m, e.point);
        if (hit && hit.type === "place") {
          if (typeof callbacks.onPlaceTap === "function") callbacks.onPlaceTap(hit.placeId);
          return;
        }
        if (hit && hit.type === "catalog-cluster") {
          const src = m.getSource(CATALOG_SOURCE_ID);
          const clusterId = hit.feature.properties.cluster_id;
          if (src && typeof src.getClusterExpansionZoom === "function") {
            src.getClusterExpansionZoom(clusterId).then((z) => {
              m.easeTo({ center: hit.feature.geometry.coordinates, zoom: z, duration: 320 });
            }).catch(() => {});
          }
          return;
        }
        if (hit && hit.type === "region") {
          if (typeof callbacks.onRegionTap === "function") {
            callbacks.onRegionTap(hit.regionId, { lon: e.lngLat.lng, lat: e.lngLat.lat });
          }
          return;
        }
        if (typeof callbacks.onEmptyTap === "function") callbacks.onEmptyTap();
      });

      m.once("load", () => {
        if (map !== m) return;
        addDynamicLayers(m);
        mapReady = true;
        syncRegionalDetailOverlays(m);
        if (typeof callbacks.onReady === "function") callbacks.onReady();
      });
    }).catch((err) => {
      if (typeof console !== "undefined") console.error("[world-2d] failed to load style:", err);
    });

    return true;
  }

  function unmount() {
    mountSeq++;
    if (map) {
      const c = map.getCenter();
      lastView = { lon: wrapLon(c.lng), lat: clamp(c.lat, -MAX_LAT, MAX_LAT), zoom: map.getZoom() + 1 };
      map.remove();
      map = null;
      mapReady = false;
    }
    attachedRegionPacks.clear();
    regionOverlaySyncSeq++;
    hoveredRegionId = null;
    ofmAttached = false;
    ofmErrorLogged = false;
    wmtErrorLogged = false;
    clearTileRetries();
    resetPmtilesCache();
    if (containerEl) containerEl.hidden = true;
  }

  function flyToBounds(bounds, opts = {}) {
    if (!bounds) return false;
    const sw = [bounds.west ?? bounds.minLon, bounds.south ?? bounds.minLat];
    const ne = [bounds.east ?? bounds.maxLon, bounds.north ?? bounds.maxLat];
    if (![sw[0], sw[1], ne[0], ne[1]].every(Number.isFinite)) return false;
    if (!map) return false;
    const isSmall = window.matchMedia && window.matchMedia("(max-width: 699.98px)").matches;
    const padding = opts.padding || (isSmall ? { top: 78, bottom: 96, left: 28, right: 28 } : { top: 88, bottom: 74, left: 56, right: 84 });
    map.fitBounds([sw, ne], {
      padding,
      duration: opts.animate === false ? 0 : (opts.duration ?? 500),
      maxZoom: MAX_ZOOM - 0.5
    });
    return true;
  }

  function flyToRegionThen(bounds, opts = {}) {
    if (!map || !bounds) return Promise.resolve(false);
    const reduced = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const duration = (opts.animate === false || reduced) ? 0 : (opts.duration ?? 320);
    if (duration <= 0) {
      flyToBounds(bounds, { ...opts, animate: false });
      return Promise.resolve(true);
    }
    return new Promise((resolve) => {
      const m = map;
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        try { m.off("moveend", finish); } catch {}
        resolve(true);
      };
      const timer = setTimeout(finish, duration + 140);
      m.once("moveend", finish);
      const ok = flyToBounds(bounds, { ...opts, duration, animate: true });
      if (!ok) finish();
    });
  }

  function setLanguage(lang) {
    currentLang = lang === "en" || lang === "kk" ? lang : "ru";
    if (map && mapReady) {
      applyLanguageToMap(map, currentLang);
      if (pendingRegions) {
        applyRegionsToMap(map, pendingRegions.regions, pendingRegions.activeRegionId, pendingRegions.statusFn);
      }
    }
  }

  function syncRegions(regions, activeRegionId, statusFn) {
    pendingRegions = { regions, activeRegionId, statusFn };
    if (map && mapReady) {
      applyRegionsToMap(map, regions, activeRegionId, statusFn);
    }
  }

  function syncGpxTrack(track) {
    pendingGpx = track || null;
    if (map && mapReady) {
      applyGpxToMap(map, pendingGpx);
    }
  }

  function syncSelectedPlace(place) {
    pendingSelectedPlace = place || null;
    if (map && mapReady) {
      applySelectedPlaceToMap(map, pendingSelectedPlace);
    }
  }

  function syncCatalogPlaces(items) {
    pendingCatalogPlaces = Array.isArray(items) ? items : [];
    if (map && mapReady) {
      applyCatalogPlacesToMap(map, pendingCatalogPlaces);
    }
  }

  function getBounds() {
    if (!map || typeof map.getBounds !== "function") return null;
    const b = map.getBounds();
    if (!b) return null;
    return {
      west: b.getWest(),
      south: b.getSouth(),
      east: b.getEast(),
      north: b.getNorth()
    };
  }

  function project(lon, lat) {
    if (!map) return null;
    const p = map.project([wrapLon(lon), clamp(lat, -MAX_LAT, MAX_LAT)]);
    return { x: p.x, y: p.y };
  }

  function getPxPerKm() {
    const view = getView();
    const cosLat = Math.max(0.12, Math.cos((clamp(view.lat, -MAX_LAT, MAX_LAT) * Math.PI) / 180));
    const worldPx = TILE_SIZE * Math.pow(2, view.zoom - 1);
    return (worldPx / 360) / (111.32 * cosLat);
  }

  function getView() {
    if (map) {
      const c = map.getCenter();
      return { lon: wrapLon(c.lng), lat: clamp(c.lat, -MAX_LAT, MAX_LAT), zoom: map.getZoom() + 1 };
    }
    return { ...lastView };
  }

  function setView(view, animate = false) {
    if (!view) return;
    lastView = {
      lon: Number.isFinite(view.lon) ? wrapLon(view.lon) : lastView.lon,
      lat: Number.isFinite(view.lat) ? clamp(view.lat, -MAX_LAT, MAX_LAT) : lastView.lat,
      zoom: Number.isFinite(view.zoom) ? clamp(view.zoom, EXT_MIN_ZOOM, EXT_MAX_ZOOM) : lastView.zoom
    };
    if (!map) return;
    const opts = { center: [lastView.lon, lastView.lat], zoom: clamp(lastView.zoom - 1, MIN_ZOOM, MAX_ZOOM) };
    if (animate) map.easeTo({ ...opts, duration: 360 });
    else map.jumpTo(opts);
  }

  function zoomStep(dz) {
    if (!map) return;
    map.easeTo({ zoom: clamp(map.getZoom() + dz, MIN_ZOOM, MAX_ZOOM), duration: 210 });
  }

  function zoomBy(factor) {
    if (!map || !Number.isFinite(factor) || factor <= 0) return;
    map.easeTo({ zoom: clamp(map.getZoom() + Math.log2(factor), MIN_ZOOM, MAX_ZOOM), duration: 160 });
  }

  function panByPx(dx, dy) {
    if (!map) return;
    map.panBy([-dx, -dy], { duration: 0 });
  }

  function getBearing() {
    return map && typeof map.getBearing === "function" ? map.getBearing() || 0 : 0;
  }

  function resetNorth() {
    if (!map) return;
    const reduced = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (typeof map.resetNorth === "function") {
      map.resetNorth({ duration: reduced ? 0 : 320 });
    } else {
      map.easeTo({ bearing: 0, pitch: 0, duration: reduced ? 0 : 320 });
    }
  }

  function setTrailsVisible(on) {
    trailsVisible = Boolean(on);
    if (!map || !mapReady) return;
    const vis = trailsVisible ? "visible" : "none";
    for (const id of ["ofm-trails-casing", "ofm-trails", WMT_LAYER_ID]) {
      if (map.getLayer(id)) map.setLayoutProperty(id, "visibility", vis);
    }
    for (const entry of attachedRegionPacks.values()) {
      for (const id of entry.layerIds) {
        if (id.endsWith("-paths") || id.endsWith("-paths-casing")) {
          if (map.getLayer(id)) map.setLayoutProperty(id, "visibility", vis);
        }
      }
    }
  }

  function setOnline(online) {
    if (online) {
      ofmErrorLogged = false;
      wmtErrorLogged = false;
      clearTileRetries();
      if (map && mapReady) {
        attachOpenFreeMap(map);
        retryErroredTiles(map, OFM_SOURCE_ID);
        retryErroredTiles(map, WMT_SOURCE_ID);
      }
    } else if (map && mapReady) {
      detachOpenFreeMap(map);
    }
  }

  function resize() {
    if (map) map.resize();
  }

  window.__alatauWorld2d = {
    BUILD,
    MIN_ZOOM: EXT_MIN_ZOOM,
    MAX_ZOOM: EXT_MAX_ZOOM,
    isVectorMode,
    isMounted: () => Boolean(map),
    isReady: () => Boolean(map && mapReady),
    getAttachedRegions: () => Array.from(attachedRegionPacks.keys()),
    mount,
    unmount,
    flyToBounds,
    flyToRegionThen,
    setLanguage,
    setOnline,
    setTrailsVisible,
    syncRegions,
    syncGpxTrack,
    syncSelectedPlace,
    syncCatalogPlaces,
    getBounds,
    project,
    getPxPerKm,
    getView,
    setView,
    getBearing,
    resetNorth,
    zoomStep,
    zoomBy,
    panByPx,
    resize
  };
})();
