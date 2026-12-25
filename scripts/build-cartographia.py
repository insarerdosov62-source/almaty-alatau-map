#!/usr/bin/env python3
"""
Operation PATHFINDER 2.0 Phase IV — Deterministic Cartographia Pack Builder (`data/cartographia/`).

Preserves all non-road/non-path Mountain First layers (`water_area`, `water_line`, `ice`,
`landcover`, `cliffs_ridges`, `protected`, `aerialway`, `dam`, `settlements`), all terrain/biomes,
and all 1,168 OSM catalog items identically from G3 canonical data, while restoring:
  - `mountain_paths`: all routable `highway=path` at all elevations + `footway`, `steps`,
    `pedestrian`, `bridleway`, and pedestrian-allowed `cycleway` with line `maxEle >= 800 m`
    from G2-B PBF (zero breaks across the 800 m contour);
  - `roads`: arterial & foothill approach classes (`motorway*`, `primary*`, `secondary*`,
    `tertiary*` everywhere; `unclassified`, `track`, `living_street` with `maxEle >= 800 m`;
    `service`, `residential` with `maxEle >= 1200 m`).

Zero synthetic geometries, zero forbidden OSM navigation/contact tags (`FORBIDDEN_EXACT`),
full G2-B + G3 SHA-256 provenance (`AEG-13`), and compressed/raw MVT tile caps checked per tile.
"""

from __future__ import annotations

import argparse
import gzip
import hashlib
import importlib.util
import json
import math
import os
import re
import resource
import shutil
import struct
import subprocess
import sys
import tempfile
import time
import zlib
from collections import Counter
from pathlib import Path
from typing import Any

AOI_WEST = 76.50
AOI_EAST = 77.60
AOI_SOUTH = 42.75
AOI_NORTH = 43.35

ESC_RE = re.compile(r"%([0-9a-fA-F]{1,6})%")
WAY_NODES_RE = re.compile(r"n(\d+)")

FORBIDDEN_EXACT = frozenset({
    "sac_scale", "trail_visibility", "mtb:scale", "via_ferrata_scale",
    "access", "oneway", "opening_hours", "fee", "capacity", "reservation",
    "phone", "email", "description", "note", "fixme", "drinking_water",
})
FORBIDDEN_PREFIXES = ("turn:", "contact:")

ALWAYS_ROAD_SUBCLASSES = frozenset({
    "motorway", "motorway_link",
    "primary", "primary_link",
    "secondary", "secondary_link",
    "tertiary", "tertiary_link",
})
FOOTHILL_800M_ROAD_SUBCLASSES = frozenset({"unclassified", "track", "living_street"})
MOUNTAIN_1200M_ROAD_SUBCLASSES = frozenset({"service", "residential"})
PED_800M_PATH_SUBCLASSES = frozenset({"footway", "steps", "pedestrian", "bridleway", "cycleway"})


def load_g4_module(project_root: Path):
    mod_path = project_root / "experiments/cartographia/g4/tools/build_pack.py"
    spec = importlib.util.spec_from_file_location("g4_build_pack", str(mod_path))
    if spec is None or spec.loader is None:
        raise RuntimeError(f"Unable to load {mod_path}")
    mod = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = mod
    spec.loader.exec_module(mod)
    return mod


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        while chunk := f.read(1024 * 1024):
            h.update(chunk)
    return h.hexdigest()


def opl_decode(v: str) -> str:
    return ESC_RE.sub(lambda m: chr(int(m.group(1), 16)), v) if "%" in v else v


def parse_tags(raw: str) -> dict[str, str]:
    if not raw:
        return {}
    out: dict[str, str] = {}
    for pair in raw.split(","):
        if not pair:
            continue
        k, sep, v = pair.partition("=")
        out[opl_decode(k)] = opl_decode(v) if sep else ""
    return out


def parse_opl_fields(line: str) -> dict[str, str]:
    out: dict[str, str] = {}
    parts = line.rstrip("\n").split(" ")
    out["type_id"] = parts[0]
    for tok in parts[1:]:
        if tok:
            out[tok[0]] = tok[1:]
    return out


def haversine_m(lon1: float, lat1: float, lon2: float, lat2: float) -> float:
    r = 6371000.0
    p1 = math.radians(lat1)
    p2 = math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lon2 - lon1)
    a = math.sin(dp / 2.0) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2.0) ** 2
    return 2.0 * r * math.atan2(math.sqrt(a), math.sqrt(1.0 - a))


def polyline_len_km(coords: list[list[float]]) -> float:
    total = 0.0
    for i in range(len(coords) - 1):
        total += haversine_m(coords[i][0], coords[i][1], coords[i + 1][0], coords[i + 1][1])
    return total / 1000.0


def is_lifecycle_excluded(tags: dict[str, str]) -> bool:
    prefixes = ("disused:", "abandoned:", "proposed:", "construction:", "razed:", "demolished:", "removed:", "was:")
    values = {"disused", "abandoned", "proposed", "construction", "razed", "demolished", "removed"}
    for k, v in tags.items():
        if k.startswith(prefixes):
            return True
        if k == "highway" and v in values:
            return True
    return False


def classify_visual_way(tags: dict[str, str]) -> tuple[str, str, int, int, float | None] | None:
    """Return (layer, hw, minzoom, maxzoom, min_max_ele_m_or_None) or None."""
    hw = tags.get("highway")
    if not hw or is_lifecycle_excluded(tags):
        return None
    if tags.get("area") == "yes":
        return None

    foot = tags.get("foot", "")
    acc = tags.get("access", "")
    foot_ok = foot in ("yes", "designated", "permissive")

    if hw == "path" or hw in PED_800M_PATH_SUBCLASSES:
        if foot in ("no", "private", "use_sidepath"):
            return None
        if hw == "cycleway" and not foot_ok:
            return None
        if acc in ("no", "private", "military", "forestry", "customers") and not foot_ok:
            return None
        if hw == "path":
            return ("mountain_paths", hw, 11, 15, None)
        return ("mountain_paths", hw, 13, 15, 800.0)

    if hw in ALWAYS_ROAD_SUBCLASSES or hw in FOOTHILL_800M_ROAD_SUBCLASSES or hw in MOUNTAIN_1200M_ROAD_SUBCLASSES:
        if acc in ("no", "private", "military", "forestry", "customers") and not foot_ok:
            return None
        if hw == "service" and acc in ("agricultural", "restricted") and not foot_ok:
            return None
        if hw in ALWAYS_ROAD_SUBCLASSES:
            mz = 12 if hw.endswith("_link") else 10
            return ("roads", hw, mz, 15, None)
        if hw in FOOTHILL_800M_ROAD_SUBCLASSES:
            if hw == "track":
                return ("roads", hw, 11, 15, 800.0)
            return ("roads", hw, 12, 14, 800.0)
        return ("roads", hw, 13, 14, 1200.0)

    return None


def parse_ele_m(tags: dict[str, str]) -> float | None:
    raw = tags.get("ele")
    if not raw:
        return None
    m = re.match(r"^\s*(-?\d+(?:[.,]\d+)?)", raw)
    if not m:
        return None
    try:
        val = float(m.group(1).replace(",", "."))
        if -500.0 <= val <= 9000.0:
            return val
    except ValueError:
        pass
    return None


def check_pmtiles_tile_bounds(
    pmtiles_path: Path, max_comp_bytes: int, max_raw_bytes: int
) -> dict[str, Any]:
    with pmtiles_path.open("rb") as f:
        hdr = f.read(127)
        root_off, root_len, _mo, _ml, leaf_off, leaf_len, data_off, _dl, n_addr, n_ent, n_cont = struct.unpack_from(
            "<QQQQQQQQQQQ", hdr, 8
        )
        f.seek(root_off)
        root_raw = gzip.decompress(f.read(root_len))

    def read_varint(buf: bytes, pos: int) -> tuple[int, int]:
        val = 0
        shift = 0
        while True:
            b = buf[pos]
            pos += 1
            val |= (b & 0x7F) << shift
            if not (b & 0x80):
                return val, pos
            shift += 7

    pos = 0
    count, pos = read_varint(root_raw, pos)
    for _ in range(count):
        _, pos = read_varint(root_raw, pos)
    for _ in range(count):
        _, pos = read_varint(root_raw, pos)
    lens = []
    for _ in range(count):
        ln, pos = read_varint(root_raw, pos)
        lens.append(ln)
    offs = []
    last_o = 0
    for i in range(count):
        o, pos = read_varint(root_raw, pos)
        if o == 0 and i > 0:
            last_o += lens[i - 1]
        else:
            last_o = o - 1
        offs.append(last_o)

    max_comp = 0
    max_raw = 0
    over_comp = 0
    over_raw = 0
    tile_comp_mode = hdr[98]
    with pmtiles_path.open("rb") as f:
        for ln, off in zip(lens, offs):
            if ln > max_comp:
                max_comp = ln
            if ln > max_comp_bytes:
                over_comp += 1
            f.seek(data_off + off)
            payload = f.read(ln)
            if tile_comp_mode == 2:
                raw_len = len(gzip.decompress(payload))
            elif tile_comp_mode == 3:
                raw_len = len(zlib.decompress(payload))
            else:
                raw_len = len(payload)
            if raw_len > max_raw:
                max_raw = raw_len
            if raw_len > max_raw_bytes:
                over_raw += 1

    if over_comp or over_raw:
        raise RuntimeError(
            f"PMTiles tile cap exceeded: maxComp={max_comp} (over={over_comp}), maxRaw={max_raw} (over={over_raw})"
        )
    return {
        "tileCount": count,
        "maxTileCompressedBytes": max_comp,
        "maxTileRawBytes": max_raw,
    }


def extract_restored_ways(g2b_pbf: Path, dem: Any) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    osmium_bin = shutil.which("osmium") or "/opt/homebrew/bin/osmium"
    if not Path(osmium_bin).exists():
        raise RuntimeError("osmium binary not found")

    node_coords: dict[int, tuple[float, float]] = {}
    node_proc = subprocess.Popen(
        [osmium_bin, "cat", "-t", "node", "-f", "opl", str(g2b_pbf)],
        stdout=subprocess.PIPE,
        text=True,
        bufsize=1024 * 1024,
    )
    assert node_proc.stdout is not None
    for line in node_proc.stdout:
        if " x" not in line or " y" not in line:
            continue
        fields = parse_opl_fields(line)
        nid = int(fields["type_id"][1:])
        xs = fields.get("x")
        ys = fields.get("y")
        if xs and ys:
            node_coords[nid] = (float(xs), float(ys))
    node_rc = node_proc.wait()
    if node_rc != 0:
        raise RuntimeError(f"osmium cat node failed with {node_rc}")

    restored_feats: list[dict[str, Any]] = []
    counts_by_layer_sub: dict[str, Counter[str]] = {"roads": Counter(), "mountain_paths": Counter()}
    km_by_layer_sub: dict[str, Counter[str]] = {"roads": Counter(), "mountain_paths": Counter()}
    vertices_by_layer: Counter[str] = Counter()
    dropped_ele = Counter()

    way_proc = subprocess.Popen(
        [osmium_bin, "cat", "-t", "way", "-f", "opl", str(g2b_pbf)],
        stdout=subprocess.PIPE,
        text=True,
        bufsize=1024 * 1024,
    )
    assert way_proc.stdout is not None
    for line in way_proc.stdout:
        fields = parse_opl_fields(line)
        tags = parse_tags(fields.get("T", ""))
        spec = classify_visual_way(tags)
        if spec is None:
            continue
        layer, hw, minzoom, maxzoom, min_max_ele = spec
        nds_raw = fields.get("N", "")
        if not nds_raw:
            continue
        coords: list[list[float]] = []
        max_ele = -1e9
        for m in WAY_NODES_RE.finditer(nds_raw):
            pt = node_coords.get(int(m.group(1)))
            if pt is None:
                continue
            coords.append([round(pt[0], 7), round(pt[1], 7)])
            ele = dem.sample_e7(int(round(pt[0] * 1e7)), int(round(pt[1] * 1e7)))
            if ele > max_ele:
                max_ele = ele

        if len(coords) < 2:
            continue
        if min_max_ele is not None and max_ele < min_max_ele:
            dropped_ele[f"{layer}:highway={hw}"] += 1
            continue

        wid = int(fields["type_id"][1:])
        ver = int(fields.get("v", "1"))
        subclass = f"highway={hw}"
        props: dict[str, Any] = {
            "feature_id": f"osm:way/{wid}",
            "osm_version": ver,
            "coord_origin": "g2b-pbf",
            "subclass": subclass,
        }
        name = tags.get("name") or tags.get("name:ru") or tags.get("name:en")
        if name:
            props["name"] = name
        ele_val = parse_ele_m(tags)
        if ele_val is not None:
            props["ele_m"] = ele_val
        if layer == "mountain_paths":
            props["cartographic_only"] = True

        for k in props:
            if k in FORBIDDEN_EXACT or k.startswith(FORBIDDEN_PREFIXES):
                raise AssertionError(f"Forbidden key leaked into feature properties: {k}")

        restored_feats.append({
            "type": "Feature",
            "tippecanoe": {
                "layer": layer,
                "minzoom": minzoom,
                "maxzoom": maxzoom,
            },
            "properties": props,
            "geometry": {
                "type": "LineString",
                "coordinates": coords,
            },
        })
        counts_by_layer_sub[layer][subclass] += 1
        km_by_layer_sub[layer][subclass] += polyline_len_km(coords)
        vertices_by_layer[layer] += len(coords)

    way_rc = way_proc.wait()
    if way_rc != 0:
        raise RuntimeError(f"osmium cat way failed with {way_rc}")

    restored_feats.sort(key=lambda f: f["properties"]["feature_id"])
    stats = {
        "layers": {
            lyr: {
                "features": sum(counts_by_layer_sub[lyr].values()),
                "vertices": vertices_by_layer[lyr],
                "lengthKm": round(sum(km_by_layer_sub[lyr].values()), 2),
                "bySubclass": {
                    sc: {
                        "features": counts_by_layer_sub[lyr][sc],
                        "lengthKm": round(km_by_layer_sub[lyr][sc], 2),
                    }
                    for sc in sorted(counts_by_layer_sub[lyr].keys())
                },
            }
            for lyr in ("roads", "mountain_paths")
        },
        "filteredOutBelowThreshold": dict(sorted(dropped_ele.items())),
    }
    return restored_feats, stats


def load_region_config(project_root: Path, region_id: str) -> dict[str, Any]:
    helper = project_root / "scripts/lib/region-config.mjs"
    proc = subprocess.run(
        ["node", str(helper), "--region", region_id],
        capture_output=True,
        text=True,
        check=True,
    )
    return json.loads(proc.stdout)


def build_pack(args: argparse.Namespace) -> dict[str, Any]:
    t0 = time.monotonic()
    project_root = Path(args.project_root).resolve()
    region_id = args.region or os.environ.get("REGION_ID") or "almaty-main"
    rcfg = load_region_config(project_root, region_id)
    is_default = bool(rcfg["isDefault"])

    g2b_pbf = Path(args.g2b_pbf).expanduser().resolve() if args.g2b_pbf else (
        Path(rcfg["workDirs"]["g2bDir"]) / "02-aoi/aoi-smart-all-relations.osm.pbf"
    )
    g3_root = Path(args.g3_root).expanduser().resolve() if args.g3_root else Path(rcfg["workDirs"]["g3Dir"])
    heights_path = Path(rcfg["outputs"]["heightsBin"])
    carto_out_dir = Path(rcfg["outputs"]["cartoDir"])
    recon_out_path = Path(rcfg["outputs"]["reconciliationJson"])

    if not g2b_pbf.exists():
        raise FileNotFoundError(f"Missing G2-B PBF: {g2b_pbf}")
    if not g3_root.exists():
        raise FileNotFoundError(f"Missing G3 root: {g3_root}")
    if not heights_path.exists():
        raise FileNotFoundError(f"Missing heights.bin: {heights_path}")

    g4 = load_g4_module(project_root)

    profile_path = project_root / "experiments/cartographia/g4/config/pack-profile-mountain-first.json"
    profile = json.loads(profile_path.read_text(encoding="utf-8"))
    active_profile = "mountain-first-restored-v2"
    layer_cfg = profile["profiles"]["mountain-first-v1"]["layers"]
    tiles_cfg = profile["tiles"]
    caps = dict(profile["caps"])
    caps["totalPackMaxBytes"] = 41943040  # 40 MiB headroom for expanded regions
    caps["basePmtilesMaxBytes"] = 33554432  # 32 MiB

    bounds_e7 = dict(rcfg["boundsE7"]) if not is_default else profile["territory"]["boundsE7"]
    territory_id = profile["territory"]["id"] if is_default else f"alatau-region-{region_id}/1"
    grid_cols = profile["catalog"]["gridCols"]
    grid_rows = profile["catalog"]["gridRows"]
    ele_thresh = float(profile["profiles"]["mountain-first-v1"].get("elevationThresholdM", 1400))
    urban_park_min_ha = float(profile["profiles"]["mountain-first-v1"].get("urbanParkMinAreaHa", 1.0))
    low_zoom_lc_ha = float(profile["profiles"]["mountain-first-v1"].get("lowZoomLandcoverMinAreaHa", 5.0))
    low_zoom_mtn_lc_ha = float(profile["profiles"]["mountain-first-v1"].get("lowZoomMountainLandcoverMinAreaHa", 2.0))

    attr_path = project_root / "experiments/cartographia/g4/config/ATTRIBUTION.txt"
    odbl_path = project_root / "experiments/cartographia/g4/config/LICENSE-ODbL-1.0.txt"
    base_style_path = project_root / "experiments/cartographia/g4/config/style-mountain-first.json"
    contract_path = Path(rcfg["contractPath"])
    if contract_path.exists():
        contract = json.loads(contract_path.read_text(encoding="utf-8"))
    else:
        contract = {"id": territory_id, "crs": "EPSG:4326", "dem": {"expectedSha256": sha256_file(heights_path)}}

    # Update style JSON for restored mountain_paths visibility (default visible >= z11/z13 LOD)
    style_obj = json.loads(base_style_path.read_text(encoding="utf-8"))
    style_obj["name"] = "Alatau Cartographia Mountain First (Restored Trail Network)"
    for slyr in style_obj.get("layers", []):
        if slyr.get("id") == "mountain-paths-stroke":
            slyr["minzoom"] = 11
            layout = dict(slyr.get("layout") or {})
            layout["visibility"] = "visible"
            slyr["layout"] = layout
            paint = dict(slyr.get("paint") or {})
            paint["line-opacity"] = 0.72
            slyr["paint"] = paint

    dem = g4.DemSampler(heights_path, bounds_e7=bounds_e7)
    canonical_ndjson = g3_root / "01-canonical/canonical-features.ndjson"
    canonical_sha = (g3_root / "01-canonical/canonical-features.sha256").read_text(encoding="utf-8").strip().split()[0]
    quarantine_path = g3_root / "01-canonical/quarantine/invalid-geometry.ndjson"
    recon = json.loads((g3_root / "02-reconciliation/reconciliation.json").read_text(encoding="utf-8"))
    g3_budget = json.loads((g3_root / "02-reconciliation/g4-budget-audit.json").read_text(encoding="utf-8"))
    links_path = g3_root / "03-sca/atlas-links.json"

    g2b_sha = sha256_file(g2b_pbf)

    quarantine_reasons: Counter[str] = Counter()
    with quarantine_path.open("r", encoding="utf-8") as qf:
        for line in qf:
            if line.strip():
                quarantine_reasons[json.loads(line)["reason"]] += 1

    base_layer_counts: Counter[str] = Counter()
    base_layer_vertices: Counter[str] = Counter()
    catalog_class_counts: Counter[str] = Counter()
    catalog_items: list[dict[str, Any]] = []
    p0_total = 0
    base_total = 0

    with tempfile.TemporaryDirectory(prefix="cartographia-restored-") as tmpdir_str:
        tmpdir = Path(tmpdir_str)
        geojsonseq_path = tmpdir / "restored-base.geojsonseq"
        pmtiles_raw = tmpdir / "base-raw.pmtiles"
        pmtiles_tmp = tmpdir / "base.pmtiles"

        with canonical_ndjson.open("r", encoding="utf-8") as fin, \
             geojsonseq_path.open("w", encoding="utf-8") as fseq:
            for line in fin:
                if not line.strip():
                    continue
                rec = json.loads(line)
                cls = rec["classification"]
                rp = cls["renderPriority"]
                roles = cls["roles"]
                bl = cls.get("baseLayer")
                cc = cls.get("catalogClass")
                sub = cls.get("subclass")
                props_in = rec.get("properties") or {}
                names_in = rec.get("names") or {}

                if rp == "p0":
                    p0_total += 1

                ele_dem: float | None = None
                if (
                    (rp == "p0" and bl in ("landcover", "water_area"))
                    or (rp == "p1" and cc == "shelter")
                    or (rp == "retained" and props_in.get("natural") == "valley")
                ):
                    _, anchor_e7 = g4.compute_bbox_and_anchor_e7(rec["geometryType"], rec["geometry"])
                    ele_dem = dem.sample_e7(anchor_e7[0], anchor_e7[1])

                # Preserve all non-road / non-path base layers identically
                if rp == "p0" and "base" in roles and bl != "roads":
                    if bl == "landcover":
                        area_ha = g4.compute_area_ha(rec["geometryType"], rec["geometry"])
                        is_mtn = ele_dem >= ele_thresh
                        if is_mtn or area_ha >= urban_park_min_ha:
                            mz_over = 10 if ((is_mtn and area_ha >= low_zoom_mtn_lc_ha) or area_ha >= low_zoom_lc_ha) else 12
                            feat = g4.build_base_feature(rec, layer_cfg, minzoom_override=mz_over)
                            fseq.write("\x1e")
                            fseq.write(json.dumps(feat, ensure_ascii=False, separators=(",", ":")))
                            fseq.write("\n")
                            base_total += 1
                            base_layer_counts[bl] += 1
                            base_layer_vertices[bl] += g4.count_vertices(rec["geometryType"], rec["geometry"])
                    else:
                        if bl not in layer_cfg:
                            raise ValueError(f"Unexpected P0 baseLayer: {bl}")
                        feat = g4.build_base_feature(rec, layer_cfg)
                        fseq.write("\x1e")
                        fseq.write(json.dumps(feat, ensure_ascii=False, separators=(",", ":")))
                        fseq.write("\n")
                        base_total += 1
                        base_layer_counts[bl] += 1
                        base_layer_vertices[bl] += g4.count_vertices(rec["geometryType"], rec["geometry"])
                elif rp == "p1" and bl == "cliffs_ridges":
                    feat = g4.build_base_feature(rec, layer_cfg, layer_override="cliffs_ridges")
                    fseq.write("\x1e")
                    fseq.write(json.dumps(feat, ensure_ascii=False, separators=(",", ":")))
                    fseq.write("\n")
                    base_total += 1
                    base_layer_counts["cliffs_ridges"] += 1
                    base_layer_vertices["cliffs_ridges"] += g4.count_vertices(rec["geometryType"], rec["geometry"])

                # Identical 1,168-item Mountain First catalog
                if rp == "p0" and "catalog" in roles:
                    item = g4.build_catalog_item(rec)
                    catalog_items.append(item)
                    catalog_class_counts[item["class"]] += 1
                elif rp == "p0" and bl == "water_area" and "catalog" not in roles and names_in.get("name") is not None:
                    if ele_dem >= ele_thresh:
                        item = g4.build_catalog_item(
                            rec,
                            class_override="lake",
                            extra_fields={"promoted_from": "p0_water_area", "dem_ele_m": round(ele_dem, 1)},
                        )
                        catalog_items.append(item)
                        catalog_class_counts[item["class"]] += 1
                elif rp == "p0" and bl == "ice" and "catalog" not in roles and names_in.get("name") is not None:
                    item = g4.build_catalog_item(
                        rec,
                        class_override="glacier",
                        extra_fields={"promoted_from": "p0_ice"},
                    )
                    catalog_items.append(item)
                    catalog_class_counts[item["class"]] += 1
                elif rp == "retained" and props_in.get("natural") == "valley" and names_in.get("name") is not None:
                    if ele_dem >= ele_thresh:
                        item = g4.build_catalog_item(
                            rec,
                            class_override="valley",
                            extra_fields={"promoted_from": "retained_other_tagged", "dem_ele_m": round(ele_dem, 1)},
                            has_base_geom=False,
                        )
                        catalog_items.append(item)
                        catalog_class_counts[item["class"]] += 1
                elif rp == "retained" and props_in.get("natural") == "hot_spring" and names_in.get("name") is not None:
                    item = g4.build_catalog_item(
                        rec,
                        class_override="hot_spring",
                        extra_fields={"promoted_from": "retained"},
                        has_base_geom=False,
                    )
                    catalog_items.append(item)
                    catalog_class_counts[item["class"]] += 1
                elif rp == "retained" and props_in.get("natural") == "mountain_range" and names_in.get("name") is not None:
                    item = g4.build_catalog_item(
                        rec,
                        class_override="mountain_range",
                        extra_fields={"promoted_from": "retained_other_tagged"},
                        has_base_geom=False,
                    )
                    catalog_items.append(item)
                    catalog_class_counts[item["class"]] += 1
                elif rp == "retained" and props_in.get("natural") in ("peak", "saddle") and names_in.get("name") is None:
                    ele_obj = props_in.get("ele")
                    if isinstance(ele_obj, dict) and isinstance(ele_obj.get("ele_m"), (int, float)):
                        ele_val = float(ele_obj["ele_m"])
                        ele_src = str(ele_obj.get("ele_source", "osm"))
                        c_name = "unnamed_peak" if props_in["natural"] == "peak" else "unnamed_saddle"
                        item = g4.build_catalog_item(
                            rec,
                            class_override=c_name,
                            names_override={"name": f"{int(round(ele_val))} m", "alt": ele_val},
                            extra_fields={
                                "min_zoom": 13,
                                "ele_m": ele_val,
                                "ele_source": ele_src,
                                "ele_uncertainty": "unverified_osm_ele",
                                "unnamed": True,
                                "promoted_from": "retained_other_tagged",
                            },
                            has_base_geom=False,
                        )
                        catalog_items.append(item)
                        catalog_class_counts[item["class"]] += 1
                elif rp == "p1" and cc == "shelter" and ele_dem >= ele_thresh:
                    item = g4.build_catalog_item(
                        rec,
                        class_override="shelter",
                        extra_fields={
                            "min_zoom": 13,
                            "safety_claim": False,
                            "availability_claim": False,
                            "disclosure": "Unverified OSM geographic reference only; no shelter availability or safety implied",
                            "dem_ele_m": round(ele_dem, 1),
                            "promoted_from": "p1_shelter",
                        },
                        has_base_geom=False,
                    )
                    catalog_items.append(item)
                    catalog_class_counts[item["class"]] += 1
                elif rp == "p1" and cc == "ruins":
                    item = g4.build_catalog_item(
                        rec,
                        class_override="ruins",
                        extra_fields={
                            "min_zoom": 13,
                            "safety_claim": False,
                            "availability_claim": False,
                            "disclosure": "Unverified OSM geographic reference only",
                            "promoted_from": "p1_ruins",
                        },
                        has_base_geom=False,
                    )
                    catalog_items.append(item)
                    catalog_class_counts[item["class"]] += 1

            # Append restored PBF roads & mountain_paths deterministically
            restored_feats, net_stats = extract_restored_ways(g2b_pbf, dem)
            for feat in restored_feats:
                lyr = feat["tippecanoe"]["layer"]
                fseq.write("\x1e")
                fseq.write(json.dumps(feat, ensure_ascii=False, separators=(",", ":")))
                fseq.write("\n")
                base_total += 1
                base_layer_counts[lyr] += 1
                base_layer_vertices[lyr] += len(feat["geometry"]["coordinates"])

        catalog_items.sort(key=lambda x: (x["class"], x["feature_id"]))
        if is_default and len(catalog_items) < 1000:
            raise AssertionError(f"Expected >= 1000 catalog items for almaty-main, got {len(catalog_items)}")
        if len(catalog_items) == 0:
            raise AssertionError(f"Expected >= 1 catalog item for {region_id}, got 0")
        if not is_default and len(catalog_items) < 50:
            print(f"WARNING [{region_id}]: compact catalog has only {len(catalog_items)} items", file=sys.stderr)

        grid_cells: dict[str, list[int]] = {}
        for idx, item in enumerate(catalog_items):
            for cid in g4.cell_indices_for_bbox(item["bbox_e7"], bounds_e7, grid_cols, grid_rows):
                grid_cells.setdefault(cid, []).append(idx)

        catalog_obj = {
            "schema": "alatau.cartographia.g4-catalog/1",
            "territory": territory_id,
            "experimental": True,
            "navigationGuidance": False,
            "hazardGuidance": False,
            "attribution": "© OpenStreetMap contributors (ODbL 1.0)",
            "count": len(catalog_items),
            "grid": {
                "cols": grid_cols,
                "rows": grid_rows,
                "boundsE7": bounds_e7,
                "cells": dict(sorted(grid_cells.items())),
            },
            "items": catalog_items,
        }
        catalog_bytes = (json.dumps(catalog_obj, ensure_ascii=False, separators=(",", ":")) + "\n").encode("utf-8")
        catalog_sha = hashlib.sha256(catalog_bytes).hexdigest()

        tippecanoe_resolved = shutil.which(args.tippecanoe) or args.tippecanoe
        tippecanoe_info = g4.get_tippecanoe_info(tippecanoe_resolved)
        tippecanoe_cmd = [
            tippecanoe_resolved,
            "-o", str(pmtiles_raw),
            "--force",
            f"--minimum-zoom={tiles_cfg['minZoom']}",
            f"--maximum-zoom={tiles_cfg['maxZoom']}",
            "--full-detail=12",
            "--low-detail=10",
            f"--buffer={tiles_cfg['buffer']}",
            "--no-feature-limit",
            "--no-tile-size-limit",
            "--no-tiny-polygon-reduction-at-maximum-zoom",
            "--simplification=10",
            "--simplification-at-maximum-zoom=2",
            "--preserve-input-order",
            "--name=alatau-cartographia-p0",
            "--attribution=© OpenStreetMap contributors",
            str(geojsonseq_path),
        ]
        proc = subprocess.run(tippecanoe_cmd, capture_output=True, text=True)
        if proc.returncode != 0:
            raise RuntimeError(f"tippecanoe failed ({proc.returncode}): {proc.stderr}")
        g4.canonicalize_pmtiles(pmtiles_raw, pmtiles_tmp)
        tile_stats = check_pmtiles_tile_bounds(
            pmtiles_tmp, caps["maxTileCompressedBytes"], caps["maxTileRawBytes"]
        )

        pmtiles_sha = sha256_file(pmtiles_tmp)
        pack_hash = hashlib.sha256(f"{pmtiles_sha}:{catalog_sha}".encode("utf-8")).hexdigest()
        pack_id = f"mf-{pack_hash[:12]}"

        disclaimers = {
            "experimental": True,
            "navigationGuidance": False,
            "hazardGuidance": False,
            "geodeticTruth": False,
            "completeness": "NOT VERIFIED",
            "normativeConformance": "NOT VERIFIED (C2-A, R1-R6 missing)",
        }

        inventory_obj = {
            "schema": "alatau.cartographia.g4-inventory/1",
            "packId": pack_id,
            "profile": active_profile,
            "disclaimers": disclaimers,
            "p0Summary": {
                "totalP0Features": p0_total,
                "baseFeatures": base_total,
                "catalogFeatures": len(catalog_items),
                "baseVertices": sum(base_layer_vertices.values()),
            },
            "baseLayers": {
                k: {
                    "features": base_layer_counts[k],
                    "canonicalVertices": base_layer_vertices[k],
                    "minZoom": 11 if k == "mountain_paths" else layer_cfg[k]["minZoom"],
                    "maxZoom": layer_cfg[k]["maxZoom"],
                }
                for k in sorted(layer_cfg.keys())
            },
            "catalogClasses": dict(sorted(catalog_class_counts.items())),
            "quarantine": {
                "totalQuarantined": sum(quarantine_reasons.values()),
                "reasons": dict(sorted(quarantine_reasons.items())),
                "holeCrossesAoiBoundaryDisclosures": {
                    "count": quarantine_reasons.get("hole_crosses_aoi_boundary", 0),
                    "affectedIceGlaciers": 3 if is_default else 0,
                    "affectedIcePct": round(3 / (base_layer_counts["ice"] + 3) * 100, 3) if is_default else 0.0,
                    "affectedCatalogGlacierPct": round(3 / (catalog_class_counts["glacier"] + 3) * 100, 3) if is_default else 0.0,
                    "affectedLandcover": 9 if is_default else 0,
                    "affectedLandcoverPct": round(9 / (base_layer_counts["landcover"] + 9) * 100, 4) if is_default else 0.0,
                    "policy": "OD-G4-02: strict quarantine retained; no silent repair.",
                },
            },
            "deferredAndRetained": {
                "p1Vertices": g3_budget["verticesByPriority"]["p1"],
                "retainedVertices": g3_budget["verticesByPriority"]["retained"],
                "note": "Preserved externally in G3 canonical-features.ndjson (OD-G4-04).",
            },
            "networkRestoration": net_stats,
        }

        provenance_obj = {
            "schema": "alatau.cartographia.g4-provenance/1",
            "packId": pack_id,
            "g2bExtractSha256": g2b_sha,
            "odbl": {
                "license": "ODbL-1.0",
                "licenseFile": "LICENSE-ODbL-1.0.txt",
                "licenseSha256": sha256_file(odbl_path),
                "attribution": "© OpenStreetMap contributors",
                "attributionUrl": "https://www.openstreetmap.org/copyright",
                "producedWorkPolicy": "OD-G4-05: permanent visible OSM attribution required in C3+; do not assume Produced Work-only exemption.",
            },
            "chain": {
                "g2bExtractSha256": g2b_sha,
                "g3CanonicalSha256": canonical_sha,
                "g3CanonicalBytes": g3_budget["canonicalNdjsonBytes"],
                "g3ReconciliationResidualDelta": recon["residualDelta"],
                "g4BasePmtilesSha256": pmtiles_sha,
                "g4CatalogSha256": catalog_sha,
            },
            "terrainContract": {
                "id": contract["id"],
                "crs": contract["crs"],
                "boundsE7": bounds_e7,
                "demSha256": contract.get("dem", {}).get("expectedSha256") or sha256_file(heights_path),
            },
            "tooling": {
                "python": sys.version.split()[0],
                "tippecanoe": tippecanoe_info,
                "tippecanoeArgs": tippecanoe_cmd[3:-1],
            },
            "reproducibility": "FULL",
        }

        if args.check:
            cur_ptr_path = carto_out_dir / "current.json"
            cur_ptr = json.loads(cur_ptr_path.read_text(encoding="utf-8"))
            if cur_ptr["packId"] != pack_id:
                raise SystemExit(
                    f"FAIL --check: current packId {cur_ptr['packId']} != rebuilt {pack_id}"
                )
            active_pack_dir = carto_out_dir / "packs" / pack_id
            if sha256_file(active_pack_dir / "base.pmtiles") != pmtiles_sha:
                raise SystemExit("FAIL --check: base.pmtiles SHA mismatch")
            if sha256_file(active_pack_dir / "catalog.json") != catalog_sha:
                raise SystemExit("FAIL --check: catalog.json SHA mismatch")
            return {
                "check": "PASS",
                "regionId": region_id,
                "packId": pack_id,
                "basePmtilesBytes": pmtiles_tmp.stat().st_size,
                "basePmtilesSha256": pmtiles_sha,
                "catalogSha256": catalog_sha,
                "tileStats": tile_stats,
                "networkRestoration": net_stats,
            }

        pack_dir = carto_out_dir / "packs" / pack_id
        if pack_dir.exists():
            shutil.rmtree(pack_dir)
        pack_dir.mkdir(parents=True, exist_ok=True)

        shutil.copyfile(pmtiles_tmp, pack_dir / "base.pmtiles")
        (pack_dir / "catalog.json").write_bytes(catalog_bytes)
        (pack_dir / "style.json").write_text(
            json.dumps(style_obj, indent=2, sort_keys=True, ensure_ascii=False) + "\n",
            encoding="utf-8",
        )
        if links_path.exists():
            shutil.copyfile(links_path, pack_dir / "atlas-links.json")
        else:
            (pack_dir / "atlas-links.json").write_text(
                json.dumps({"summitLocations": [], "unlinkedCandidates": []}, indent=2, ensure_ascii=False) + "\n",
                encoding="utf-8",
            )
        shutil.copyfile(attr_path, pack_dir / "ATTRIBUTION.txt")
        shutil.copyfile(odbl_path, pack_dir / "LICENSE-ODbL-1.0.txt")
        (pack_dir / "inventory.json").write_text(
            json.dumps(inventory_obj, indent=2, sort_keys=True, ensure_ascii=False) + "\n",
            encoding="utf-8",
        )
        (pack_dir / "provenance.json").write_text(
            json.dumps(provenance_obj, indent=2, sort_keys=True, ensure_ascii=False) + "\n",
            encoding="utf-8",
        )

        manifest_files: dict[str, dict[str, Any]] = {}
        for fname in (
            "base.pmtiles",
            "catalog.json",
            "style.json",
            "inventory.json",
            "provenance.json",
            "atlas-links.json",
            "ATTRIBUTION.txt",
            "LICENSE-ODbL-1.0.txt",
        ):
            fpath = pack_dir / fname
            manifest_files[fname] = {
                "bytes": fpath.stat().st_size,
                "sha256": sha256_file(fpath),
            }

        manifest_obj = {
            "schema": "alatau.cartographia.g4-manifest/1",
            "packId": pack_id,
            "profile": active_profile,
            "geometryRole": "derived-render",
            "sourceCanonicalSha256": canonical_sha,
            "territory": territory_id,
            "aoiE7": bounds_e7,
            "tiles": tiles_cfg,
            "caps": caps,
            "disclaimers": disclaimers,
            "files": manifest_files,
        }
        manifest_path = pack_dir / "manifest.json"
        manifest_path.write_text(
            json.dumps(manifest_obj, indent=2, sort_keys=True, ensure_ascii=False) + "\n",
            encoding="utf-8",
        )
        manifest_sha = sha256_file(manifest_path)

        current_obj = {
            "schema": "alatau.cartographia.g4-current/1",
            "packId": pack_id,
            "regionId": region_id,
            "manifestFile": "manifest.json",
            "manifestSha256": manifest_sha,
            "manifestBytes": manifest_path.stat().st_size,
        }
        current_txt = json.dumps(current_obj, indent=2, sort_keys=True, ensure_ascii=False) + "\n"
        (pack_dir / "current.json").write_text(current_txt, encoding="utf-8")
        carto_out_dir.mkdir(parents=True, exist_ok=True)
        (carto_out_dir / "current.json").write_text(current_txt, encoding="utf-8")

        if not is_default:
            recon_out_path.parent.mkdir(parents=True, exist_ok=True)
            empty_recon = {
                "schema": "alatau-reconciliation/2",
                "regionId": region_id,
                "packId": pack_id,
                "generatedFrom": {"packManifestSha256": manifest_sha},
                "links": [],
                "uncertain": [],
                "atlasOnly": [],
                "osmDemElevations": {},
            }
            recon_out_path.write_text(
                json.dumps(empty_recon, indent=2, sort_keys=True, ensure_ascii=False) + "\n",
                encoding="utf-8",
            )

        if args.prune_old_packs:
            packs_root = carto_out_dir / "packs"
            for child in packs_root.iterdir():
                if child.is_dir() and child.name != pack_id:
                    shutil.rmtree(child)

        total_bytes = sum(p.stat().st_size for p in pack_dir.iterdir() if p.is_file())
        if total_bytes > caps["totalPackMaxBytes"]:
            raise RuntimeError(f"totalBytes {total_bytes} > cap {caps['totalPackMaxBytes']}")
        pmtiles_bytes = (pack_dir / "base.pmtiles").stat().st_size
        if pmtiles_bytes > caps["basePmtilesMaxBytes"]:
            raise RuntimeError(f"base.pmtiles {pmtiles_bytes} > cap {caps['basePmtilesMaxBytes']}")

        summary = {
            "packId": pack_id,
            "packDir": str(pack_dir),
            "fileCount": sum(1 for p in pack_dir.iterdir() if p.is_file()),
            "totalBytes": total_bytes,
            "basePmtilesBytes": pmtiles_bytes,
            "basePmtilesSha256": pmtiles_sha,
            "catalogBytes": (pack_dir / "catalog.json").stat().st_size,
            "catalogSha256": catalog_sha,
            "manifestSha256": manifest_sha,
            "g2bExtractSha256": g2b_sha,
            "tileStats": tile_stats,
            "networkRestoration": net_stats,
            "baseLayers": inventory_obj["baseLayers"],
            "elapsedSeconds": round(time.monotonic() - t0, 3),
            "peakRssMiB": round(resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / (1024 * 1024), 2),
        }
        if args.stats_out:
            outp = Path(args.stats_out)
            outp.parent.mkdir(parents=True, exist_ok=True)
            outp.write_text(json.dumps(summary, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
        return summary


def main() -> int:
    parser = argparse.ArgumentParser(description="Build Restored Mountain First Cartographia Pack")
    parser.add_argument("--project-root", default=str(Path(__file__).resolve().parents[1]))
    parser.add_argument("--region", default=None, help="Region ID from js/region-registry.js (default: almaty-main)")
    parser.add_argument("--g2b-pbf", default=None)
    parser.add_argument("--g3-root", default=None)
    parser.add_argument("--tippecanoe", default="tippecanoe")
    parser.add_argument("--prune-old-packs", action="store_true")
    parser.add_argument("--check", action="store_true")
    parser.add_argument("--stats-out", default=None)
    args = parser.parse_args()
    summary = build_pack(args)
    print(json.dumps(summary, indent=2, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
