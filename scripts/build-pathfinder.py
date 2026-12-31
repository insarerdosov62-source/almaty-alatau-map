#!/usr/bin/env python3
"""
Operation PATHFINDER — Phase III Production Pack Builder (`data/pathfinder/`).

Generates a deterministic, SHA-256-verified Tier 1 + Tier 2 routing pack from:
  - ~/Desktop/alatau-cartographia-data/g2-b/02-aoi/aoi-smart-all-relations.osm.pbf
  - ~/Desktop/alatau-cartographia-data/g3/01-canonical/canonical-features.ndjson
  - assets/heights.bin
  - data/reconciliation/atlas-reconciliation.json
  - data/cartographia/packs/mf-523e6ca056dd/catalog.json
  - assets/data/summit-tracks.json (read-only invariant reference)
  - js/app.js (read-only PEAKS / climbs / summitLocations extracted via guarded Node helper)

Zero synthetic edges, zero automatic climbing grades, zero Mountain First or legacy track edits,
zero local paths or contact strings in published pack files (AEG-12 / AEG-13).
"""

from __future__ import annotations

import argparse
import hashlib
import heapq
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
from collections import Counter, defaultdict
from pathlib import Path
from typing import Any, Dict, List, Optional, Set, Tuple

ESC_RE = re.compile(r"%([0-9a-fA-F]{1,6})%")
WAY_NODES_RE = re.compile(r"n(\d+)")
MEMBER_RE = re.compile(r"([nwr])(\d+)@(.*)\Z")

AOI_WEST = 76.50
AOI_EAST = 77.60
AOI_SOUTH = 42.75
AOI_NORTH = 43.35
GRID_COLS = 54
GRID_ROWS = 38


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        while chunk := f.read(1024 * 1024):
            h.update(chunk)
    return h.hexdigest()


def opl_decode(v: str) -> str:
    return ESC_RE.sub(lambda m: chr(int(m.group(1), 16)), v) if "%" in v else v


def parse_tags(raw: str) -> Dict[str, str]:
    if not raw:
        return {}
    out: Dict[str, str] = {}
    for pair in raw.split(","):
        if not pair:
            continue
        k, sep, v = pair.partition("=")
        out[opl_decode(k)] = opl_decode(v) if sep else ""
    return out


def parse_opl_fields(line: str) -> Dict[str, str]:
    out: Dict[str, str] = {}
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


def in_aoi(lon: float, lat: float) -> bool:
    return AOI_WEST <= lon <= AOI_EAST and AOI_SOUTH <= lat <= AOI_NORTH


def point_to_segment_proj(
    px: float, py: float, ax: float, ay: float, bx: float, by: float
) -> Tuple[float, float, float, float]:
    m_lon = 111320.0 * math.cos(math.radians(py))
    m_lat = 111195.0
    dx = (bx - ax) * m_lon
    dy = (by - ay) * m_lat
    wx = (px - ax) * m_lon
    wy = (py - ay) * m_lat
    l2 = dx * dx + dy * dy
    t = 0.0 if l2 <= 0.0 else max(0.0, min(1.0, (wx * dx + wy * dy) / l2))
    qx = ax + t * (bx - ax)
    qy = ay + t * (by - ay)
    return haversine_m(px, py, qx, qy), qx, qy, t


def douglas_peucker_m(coords: List[Tuple[float, float]], eps_m: float) -> List[Tuple[float, float]]:
    if len(coords) <= 2 or eps_m <= 0.0:
        return coords
    keep = [False] * len(coords)
    keep[0] = True
    keep[-1] = True
    stack = [(0, len(coords) - 1)]
    while stack:
        i0, i1 = stack.pop()
        if i1 <= i0 + 1:
            continue
        ax, ay = coords[i0]
        bx, by = coords[i1]
        best_idx = -1
        best_d = -1.0
        for k in range(i0 + 1, i1):
            d, _, _, _ = point_to_segment_proj(coords[k][0], coords[k][1], ax, ay, bx, by)
            if d > best_d:
                best_d = d
                best_idx = k
        if best_d > eps_m and best_idx >= 0:
            keep[best_idx] = True
            stack.append((i0, best_idx))
            stack.append((best_idx, i1))
    return [pt for pt, k in zip(coords, keep) if k]


def encode_varint_u(n: int, out: bytearray) -> None:
    while n >= 0x80:
        out.append((n & 0x7F) | 0x80)
        n >>= 7
    out.append(n)


def encode_zigzag(n: int, out: bytearray) -> None:
    encode_varint_u((n << 1) ^ (n >> 63), out)


def pack_route_varint(pts: List[Tuple[float, float]], prof: List[int]) -> bytes:
    buf = bytearray()
    encode_varint_u(len(pts), buf)
    encode_varint_u(len(prof), buf)
    prev_x = 0
    prev_y = 0
    for lon, lat in pts:
        x = int(round(lon * 1e6))
        y = int(round(lat * 1e6))
        encode_zigzag(x - prev_x, buf)
        encode_zigzag(y - prev_y, buf)
        prev_x, prev_y = x, y
    prev_h = 0
    for h in prof:
        hv = max(0, min(65535, h))
        encode_zigzag(hv - prev_h, buf)
        prev_h = hv
    return bytes(buf)


class DemSampler:
    NX = 1281
    NY = 1025

    def __init__(self, path: Path) -> None:
        raw = path.read_bytes()
        expected = self.NX * self.NY * 2
        if len(raw) != expected:
            raise ValueError(f"Invalid heights.bin size {len(raw)} != {expected}")
        self.vals = struct.unpack(f"<{self.NX * self.NY}H", raw)

    def sample(self, lon: float, lat: float) -> float:
        u = max(0.0, min(1.0, (lon - AOI_WEST) / (AOI_EAST - AOI_WEST)))
        v = max(0.0, min(1.0, (AOI_NORTH - lat) / (AOI_NORTH - AOI_SOUTH)))
        gx = u * (self.NX - 1)
        gz = v * (self.NY - 1)
        i = min(self.NX - 2, int(gx))
        j = min(self.NY - 2, int(gz))
        fx = gx - i
        fz = gz - j
        k = j * self.NX + i
        a = self.vals[k] * (1.0 - fx) + self.vals[k + 1] * fx
        b = self.vals[k + self.NX] * (1.0 - fx) + self.vals[k + self.NX + 1] * fx
        return a * (1.0 - fz) + b * fz


def compute_dem_gain_loss_profile(
    coords: List[Tuple[float, float]], dem: DemSampler
) -> Tuple[float, float, float, List[int]]:
    if len(coords) < 2:
        return 0.0, 0.0, 0.0, []
    total_len = 0.0
    samples: List[float] = []
    profile_50m: List[int] = [int(round(dem.sample(coords[0][0], coords[0][1])))]
    next_prof_dist = 50.0
    cum = 0.0
    for i in range(len(coords) - 1):
        lon1, lat1 = coords[i]
        lon2, lat2 = coords[i + 1]
        d = haversine_m(lon1, lat1, lon2, lat2)
        total_len += d
        steps = max(1, int(math.ceil(d / 35.0)))
        for s in range(steps):
            t = s / steps
            samples.append(dem.sample(lon1 + t * (lon2 - lon1), lat1 + t * (lat2 - lat1)))
        while cum + d >= next_prof_dist:
            frac = (next_prof_dist - cum) / d if d > 0 else 0.0
            ele = dem.sample(lon1 + frac * (lon2 - lon1), lat1 + frac * (lat2 - lat1))
            profile_50m.append(int(round(ele)))
            next_prof_dist += 50.0
        cum += d
    end_ele = dem.sample(coords[-1][0], coords[-1][1])
    samples.append(end_ele)
    if total_len > 0 and (len(profile_50m) == 1 or (total_len - (len(profile_50m) - 1) * 50.0) > 10.0):
        profile_50m.append(int(round(end_ele)))

    gain = 0.0
    loss = 0.0
    ref = samples[0]
    for v in samples[1:]:
        diff = v - ref
        if diff >= 5.0:
            gain += diff
            ref = v
        elif diff <= -5.0:
            loss += -diff
            ref = v
    return total_len, gain, loss, profile_50m


def is_lifecycle_excluded(tags: Dict[str, str]) -> bool:
    prefixes = ("disused:", "abandoned:", "proposed:", "construction:", "razed:", "demolished:", "removed:", "was:")
    values = {"disused", "abandoned", "proposed", "construction", "razed", "demolished", "removed"}
    for k, v in tags.items():
        if k.startswith(prefixes):
            return True
        if k == "highway" and v in values:
            return True
    return False


def is_way_routable(tags: Dict[str, str]) -> bool:
    hw = tags.get("highway")
    if not hw or is_lifecycle_excluded(tags):
        return False
    if tags.get("area") == "yes" and hw != "pedestrian":
        return False
    if hw not in (
        "path", "footway", "steps", "bridleway", "pedestrian", "cycleway",
        "track", "unclassified", "residential", "living_street", "service",
        "tertiary", "tertiary_link", "secondary", "secondary_link", "primary", "primary_link",
    ):
        return False
    foot = tags.get("foot", "")
    acc = tags.get("access", "")
    if foot in ("no", "private", "use_sidepath"):
        return False
    if hw == "cycleway" and foot not in ("yes", "designated", "permissive"):
        return False
    if acc in ("no", "private", "military", "forestry", "customers") and foot not in ("yes", "designated", "permissive"):
        return False
    if hw == "service" and acc in ("agricultural", "restricted") and foot not in ("yes", "designated", "permissive"):
        return False
    return True


def is_barrier_blocked(tags: Dict[str, str]) -> bool:
    b = tags.get("barrier", "")
    if not b:
        return False
    foot = tags.get("foot", "")
    acc = tags.get("access", "")
    if foot in ("no", "private"):
        return True
    if tags.get("locked") == "yes" and foot not in ("yes", "designated", "permissive"):
        return True
    if b in ("wall", "fence", "gate", "lift_gate", "swing_gate") and acc in ("no", "private", "military") and foot not in ("yes", "designated", "permissive"):
        return True
    return False


def way_weight_and_flags(tags: Dict[str, str], is_hiking_rel: bool) -> Tuple[float, int, bool]:
    hw = tags.get("highway", "")
    sac = tags.get("sac_scale", "")
    vis = tags.get("trail_visibility", "")
    is_road = hw in ("tertiary", "tertiary_link", "secondary", "secondary_link", "primary", "primary_link")

    w = 1.0
    if hw in ("path", "footway", "steps", "pedestrian"):
        w = 0.92 if is_hiking_rel else 1.00
    elif hw in ("track", "bridleway"):
        w = 1.08
    elif hw in ("unclassified", "residential", "living_street", "service"):
        w = 1.25
    elif is_road:
        w = 1.65
    elif hw == "cycleway":
        w = 1.15

    flags = 0
    if sac in ("alpine_hiking", "demanding_alpine_hiking", "difficult_alpine_hiking"):
        flags |= 1
        w = max(w, 1.50)
    elif sac == "demanding_mountain_hiking":
        flags |= 2
        w = max(w, 1.18)
    if vis in ("bad", "horrible", "no") or tags.get("informal") == "yes":
        flags |= 4
        w = max(w, 1.35)
    if tags.get("ford") == "yes":
        flags |= 8
    if is_road:
        flags |= 16
    if is_hiking_rel:
        flags |= 32
    return w, flags, is_road


def grid_cell(lon: float, lat: float) -> Tuple[int, int]:
    c = max(0, min(GRID_COLS - 1, int((lon - AOI_WEST) / (AOI_EAST - AOI_WEST) * GRID_COLS)))
    r = max(0, min(GRID_ROWS - 1, int((lat - AOI_SOUTH) / (AOI_NORTH - AOI_SOUTH) * GRID_ROWS)))
    return c, r


def point_in_bbox(lon: float, lat: float, bbox: Tuple[float, float, float, float]) -> bool:
    return bbox[0] <= lon <= bbox[2] and bbox[1] <= lat <= bbox[3]


def point_in_ring(lon: float, lat: float, ring: List[Tuple[float, float]]) -> bool:
    inside = False
    n = len(ring)
    j = n - 1
    for i in range(n):
        xi, yi = ring[i]
        xj, yj = ring[j]
        if ((yi > lat) != (yj > lat)) and (lon < (xj - xi) * (lat - yi) / (yj - yi + 1e-18) + xi):
            inside = not inside
        j = i
    return inside


class SpatialPolygons:
    def __init__(self, g3_ndjson: Path) -> None:
        self.ice_polys: List[Tuple[Tuple[float, float, float, float], List[List[Tuple[float, float]]]]] = []
        self.reserve_polys: List[Tuple[Tuple[float, float, float, float], List[List[Tuple[float, float]]]]] = []
        with g3_ndjson.open("r", encoding="utf-8") as f:
            for line in f:
                if not line.strip():
                    continue
                rec = json.loads(line)
                bl = rec["classification"].get("baseLayer")
                if bl not in ("ice", "protected"):
                    continue
                if bl == "protected":
                    name = ((rec.get("names") or {}).get("name") or "").lower()
                    if "заповед" not in name and "reserve" not in name and "қорығ" not in name and "қорық" not in name:
                        continue
                gtype = rec["geometryType"]
                geom = rec["geometry"]
                polys_raw = geom["polygons"] if gtype == "MultiPolygon" else [{"rings": geom["rings"]}]
                for poly in polys_raw:
                    rings = [[(pt[0] * 1e-7, pt[1] * 1e-7) for pt in r["vertices"]] for r in poly["rings"]]
                    if not rings or len(rings[0]) < 3:
                        continue
                    xs = [p[0] for p in rings[0]]
                    ys = [p[1] for p in rings[0]]
                    bbox = (min(xs), min(ys), max(xs), max(ys))
                    if bl == "ice":
                        self.ice_polys.append((bbox, rings))
                    else:
                        self.reserve_polys.append((bbox, rings))

    def contains(self, lon: float, lat: float, polys: List[Tuple[Tuple[float, float, float, float], List[List[Tuple[float, float]]]]]) -> bool:
        for bbox, rings in polys:
            if not point_in_bbox(lon, lat, bbox):
                continue
            if point_in_ring(lon, lat, rings[0]):
                if any(point_in_ring(lon, lat, hole) for hole in rings[1:]):
                    continue
                return True
        return False


def load_region_config(root: Path, region_id: str) -> Dict[str, Any]:
    helper = root / "scripts/lib/region-config.mjs"
    proc = subprocess.run(
        ["node", str(helper), "--region", region_id],
        capture_output=True,
        text=True,
        check=True,
    )
    return json.loads(proc.stdout)


OSM_CATEGORY_BY_CLASS = {
    "summit": "summit",
    "unnamed_peak": "summit",
    "mountain_range": "summit",
    "lake": "lake",
    "waterfall": "waterfall",
    "glacier": "glacier",
    "pass": "pass",
    "unnamed_saddle": "pass",
    "valley": "valley",
    "hut": "camp",
    "shelter": "camp",
    "camp": "camp",
    "visitor_centre": "camp",
    "viewpoint": "viewpoint",
    "hot_spring": "spring",
    "spring": "spring",
    "cave": "cave",
    "dam": "dam",
    "ruins": "ruins",
    "protected_area": "protected_area",
}


def build_pack(
    root: Path,
    rcfg: Dict[str, Any],
    check_only: bool = False,
) -> Dict[str, Any]:
    global AOI_WEST, AOI_EAST, AOI_SOUTH, AOI_NORTH, GRID_COLS, GRID_ROWS
    t0 = time.monotonic()
    region_id = str(rcfg["id"])
    is_default = bool(rcfg["isDefault"])
    AOI_WEST = float(rcfg["bounds"]["west"])
    AOI_EAST = float(rcfg["bounds"]["east"])
    AOI_SOUTH = float(rcfg["bounds"]["south"])
    AOI_NORTH = float(rcfg["bounds"]["north"])
    GRID_COLS = int(rcfg["pfGrid"]["cols"])
    GRID_ROWS = int(rcfg["pfGrid"]["rows"])

    g2b_dir = Path(rcfg["workDirs"]["g2bDir"])
    g3_dir = Path(rcfg["workDirs"]["g3Dir"])
    pbf_path = g2b_dir / "02-aoi/aoi-smart-all-relations.osm.pbf"
    g3_path = g3_dir / "01-canonical/canonical-features.ndjson"
    heights_path = Path(rcfg["outputs"]["heightsBin"])
    recon_path = Path(rcfg["outputs"]["reconciliationJson"])
    carto_dir = Path(rcfg["outputs"]["cartoDir"])
    carto_cur_ptr = json.loads((carto_dir / "current.json").read_text(encoding="utf-8"))
    carto_pack_dir = carto_dir / "packs" / carto_cur_ptr["packId"]
    catalog_path = carto_pack_dir / "catalog.json"
    tracks_path = Path(rcfg["outputs"]["summitTracksJson"])
    odbl_path = carto_pack_dir / "LICENSE-ODbL-1.0.txt"
    out_base = Path(rcfg["outputs"]["pfDir"])

    required = [pbf_path, g3_path, heights_path, catalog_path, odbl_path]
    if is_default:
        required.extend([recon_path, tracks_path])
    for p in required:
        if not p.is_file():
            raise SystemExit(f"Missing required input file: {p}")

    if is_default:
        # Extract exact Build 16/17 unified snapshot using existing guarded extractor
        subprocess.run(
            ["node", str(root / "experiments/pathfinder/tools/extract_atlas_data.mjs")],
            cwd=str(root),
            capture_output=True,
            text=True,
            check=True,
        )
        snapshot_path = root / "experiments/pathfinder/output/atlas_snapshot.json"
        snapshot = json.loads(snapshot_path.read_text(encoding="utf-8"))
        unified_objects: List[Dict[str, Any]] = snapshot["unifiedObjects"]
        if len(unified_objects) < 1000:
            raise ValueError(f"Expected >= 1000 unified objects for almaty-main, got {len(unified_objects)}")
    else:
        # Pure OSM catalog for non-default regions (no curated 149-peak Almaty list)
        catalog_doc = json.loads(catalog_path.read_text(encoding="utf-8"))
        unified_objects = []
        for it in catalog_doc.get("items", []):
            names = it.get("names") or {}
            name = names.get("ru") or names.get("name") or names.get("en") or names.get("kk") or it.get("class") or "object"
            cls_name = it.get("class")
            unified_objects.append({
                "id": it["feature_id"],
                "name": name,
                "sourceType": "osm",
                "osmClass": cls_name,
                "unifiedCategory": OSM_CATEGORY_BY_CLASS.get(cls_name, "valley"),
                "lon": float(it["anchor_e7"][0]) * 1e-7,
                "lat": float(it["anchor_e7"][1]) * 1e-7,
                "alt": it.get("ele_m"),
                "hasClimbs": False,
                "reconciliationStatus": None,
            })
        if not unified_objects:
            raise ValueError(f"Expected >= 1 OSM catalog object for region {region_id}, got 0")

    pbf_sha = sha256_file(pbf_path)
    g3_sha = sha256_file(g3_path)
    heights_sha = sha256_file(heights_path)
    recon_sha = sha256_file(recon_path) if recon_path.is_file() else None
    catalog_sha = sha256_file(catalog_path)
    tracks_sha = sha256_file(tracks_path) if tracks_path.is_file() else None

    dem = DemSampler(heights_path)
    polygons = SpatialPolygons(g3_path)

    # --- Step 1: Stream PBF via osmium ---
    osm_nodes: Dict[int, Tuple[float, float]] = {}
    blocked_barriers: Set[int] = set()
    passable_barriers: Set[int] = set()
    ford_nodes: Set[int] = set()
    bus_stop_nodes: List[Dict[str, Any]] = []
    parking_nodes: List[Dict[str, Any]] = []
    hiking_rel_ways: Set[int] = set()
    hiking_rel_by_way: Dict[int, List[int]] = defaultdict(list)
    raw_ways: List[Tuple[int, Dict[str, str], List[int]]] = []

    osmium_ver = subprocess.run(["osmium", "--version"], capture_output=True, text=True, check=True).stdout.splitlines()[0].strip()

    proc = subprocess.Popen(
        ["osmium", "cat", "-f", "opl", str(pbf_path)],
        stdout=subprocess.PIPE,
        text=True,
        bufsize=1024 * 1024,
    )
    assert proc.stdout is not None
    for line in proc.stdout:
        t = line[0]
        if t == "n":
            f = parse_opl_fields(line)
            if "x" not in f or "y" not in f:
                continue
            lon, lat = float(f["x"]), float(f["y"])
            if not in_aoi(lon, lat):
                continue
            nid = int(f["type_id"][1:])
            osm_nodes[nid] = (lon, lat)
            raw_t = f.get("T", "")
            if raw_t:
                tags = parse_tags(raw_t)
                if "barrier" in tags:
                    if is_barrier_blocked(tags):
                        blocked_barriers.add(nid)
                    else:
                        passable_barriers.add(nid)
                if tags.get("ford") == "yes":
                    ford_nodes.add(nid)
                if (tags.get("highway") == "bus_stop" or tags.get("public_transport") in ("platform", "stop_position")) and tags.get("bus") != "no":
                    bus_stop_nodes.append({
                        "nid": nid, "lon": lon, "lat": lat,
                        "name": tags.get("name") or tags.get("name:ru") or "",
                        "nameEn": tags.get("name:en") or "",
                    })
                if tags.get("amenity") == "parking" and tags.get("access") not in ("private", "no", "customers"):
                    parking_nodes.append({
                        "nid": nid, "lon": lon, "lat": lat,
                        "name": tags.get("name") or "",
                        "nameEn": tags.get("name:en") or "",
                    })
        elif t == "w":
            f = parse_opl_fields(line)
            raw_t = f.get("T", "")
            if not raw_t:
                continue
            tags = parse_tags(raw_t)
            if not is_way_routable(tags):
                continue
            wid = int(f["type_id"][1:])
            nids = [int(m) for m in WAY_NODES_RE.findall(f.get("N", ""))]
            if sum(1 for n in nids if n in osm_nodes) >= 2:
                raw_ways.append((wid, tags, nids))
        elif t == "r":
            f = parse_opl_fields(line)
            raw_t = f.get("T", "")
            if not raw_t:
                continue
            tags = parse_tags(raw_t)
            if tags.get("type") == "route" and tags.get("route") in ("hiking", "foot", "walking", "mountaineering"):
                rid = int(f["type_id"][1:])
                for item in f.get("M", "").split(","):
                    if not item:
                        continue
                    m = MEMBER_RE.match(item)
                    if m and m.group(1) == "w":
                        wid = int(m.group(2))
                        hiking_rel_ways.add(wid)
                        hiking_rel_by_way[wid].append(rid)
    proc.wait()
    if proc.returncode != 0:
        raise RuntimeError(f"osmium failed with code {proc.returncode}")

    # --- Step 2: Build Raw Graph ---
    node_lon: List[float] = []
    node_lat: List[float] = []
    node_osm_id: List[int] = []
    osm_to_gid: Dict[int, int] = {}

    def get_gid(nid: int) -> int:
        gid = osm_to_gid.get(nid)
        if gid is None:
            lon, lat = osm_nodes[nid]
            gid = len(node_lon)
            node_lon.append(lon)
            node_lat.append(lat)
            node_osm_id.append(nid)
            osm_to_gid[nid] = gid
        return gid

    def make_deadend_gid(nid: int) -> int:
        lon, lat = osm_nodes[nid]
        gid = len(node_lon)
        node_lon.append(lon)
        node_lat.append(lat)
        node_osm_id.append(nid)
        return gid

    raw_edges: List[Dict[str, Any]] = []
    for wid, tags, nids in raw_ways:
        runs: List[List[int]] = []
        cur: List[int] = []
        for nid in nids:
            if nid not in osm_nodes:
                if len(cur) >= 2:
                    runs.append(cur)
                cur = []
                continue
            cur.append(nid)
            if nid in blocked_barriers:
                if len(cur) >= 2:
                    runs.append(cur)
                cur = [nid]
        if len(cur) >= 2:
            runs.append(cur)

        is_h_rel = wid in hiking_rel_ways
        w_cls, flags, is_road = way_weight_and_flags(tags, is_h_rel)
        hw = tags.get("highway", "")
        surf = tags.get("surface", "")
        is_paved_open = (
            hw in ("primary", "primary_link", "secondary", "secondary_link", "tertiary", "tertiary_link", "unclassified", "residential")
            and surf in ("asphalt", "paved", "concrete")
            and tags.get("access", "") not in ("private", "no", "military", "forestry", "customers")
        )
        for run in runs:
            mid_nid = run[len(run) // 2]
            mlon, mlat = osm_nodes[mid_nid]
            eflags = flags
            if polygons.contains(mlon, mlat, polygons.ice_polys):
                eflags |= 64
            if polygons.contains(mlon, mlat, polygons.reserve_polys):
                eflags |= 128
            if any(n in ford_nodes for n in run):
                eflags |= 8
            gids = []
            for idx_n, nid in enumerate(run):
                if nid in blocked_barriers and (idx_n == 0 or idx_n == len(run) - 1):
                    gids.append(make_deadend_gid(nid))
                else:
                    gids.append(get_gid(nid))
            raw_edges.append({
                "wid": wid, "hw": hw, "isRoad": is_road, "isPavedOpen": is_paved_open,
                "wCls": w_cls, "flags": eflags, "gids": gids, "rels": hiking_rel_by_way.get(wid, []),
            })

    gid_degree_runs = Counter()
    for e in raw_edges:
        for i, g in enumerate(e["gids"]):
            gid_degree_runs[g] += (1 if (i == 0 or i == len(e["gids"]) - 1) else 2)

    seg_grid: Dict[Tuple[int, int], List[Tuple[int, int]]] = defaultdict(list)
    for e_idx, e in enumerate(raw_edges):
        gids = e["gids"]
        for s_idx in range(len(gids) - 1):
            g1, g2 = gids[s_idx], gids[s_idx + 1]
            c1 = grid_cell(node_lon[g1], node_lat[g1])
            c2 = grid_cell(node_lon[g2], node_lat[g2])
            for cc in range(min(c1[0], c2[0]), max(c1[0], c2[0]) + 1):
                for cr in range(min(c1[1], c2[1]), max(c1[1], c2[1]) + 1):
                    seg_grid[(cc, cr)].append((e_idx, s_idx))

    def find_nearest_segment(lon: float, lat: float, max_search_m: float = 5000.0) -> Tuple[float, Optional[int], Optional[int], float, float, float]:
        c0, r0 = grid_cell(lon, lat)
        best = (1e12, None, None, lon, lat, 0.0)
        max_ring = max(1, int(math.ceil(max_search_m / 1500.0)))
        for ring in range(0, max_ring + 1):
            for cc in range(max(0, c0 - ring), min(GRID_COLS - 1, c0 + ring) + 1):
                for cr in range(max(0, r0 - ring), min(GRID_ROWS - 1, r0 + ring) + 1):
                    if ring > 0 and abs(cc - c0) < ring and abs(cr - r0) < ring:
                        continue
                    for e_idx, s_idx in seg_grid.get((cc, cr), ()):
                        g1 = raw_edges[e_idx]["gids"][s_idx]
                        g2 = raw_edges[e_idx]["gids"][s_idx + 1]
                        d, qx, qy, t = point_to_segment_proj(lon, lat, node_lon[g1], node_lat[g1], node_lon[g2], node_lat[g2])
                        if d < best[0]:
                            best = (d, e_idx, s_idx, qx, qy, t)
            if best[0] <= (ring + 0.5) * 1400.0 and ring >= 1:
                break
        return best

    # --- Step 3: Snap 1,180 objects <= 50m ---
    splits_by_seg: Dict[Tuple[int, int], List[Tuple[float, int]]] = defaultdict(list)
    object_snap_info: Dict[str, Dict[str, Any]] = {}
    target_gids: Dict[str, int] = {}

    for obj in unified_objects:
        oid = obj["id"]
        d, e_idx, s_idx, qx, qy, t = find_nearest_segment(obj["lon"], obj["lat"], 5000.0)
        hw_near = raw_edges[e_idx]["hw"] if e_idx is not None else None
        is_road_near = raw_edges[e_idx]["isRoad"] if e_idx is not None else False
        info = {
            "id": oid,
            "name": obj["name"],
            "sourceType": obj["sourceType"],
            "osmClass": obj.get("osmClass"),
            "unifiedCategory": obj.get("unifiedCategory"),
            "alt": obj.get("alt"),
            "nearestDistM": round(d, 2),
            "nearestHighway": hw_near,
            "nearestIsRoad": is_road_near,
            "reconciliationStatus": obj.get("reconciliationStatus"),
            "snapGid": None,
        }
        if d <= 50.0 and e_idx is not None and s_idx is not None:
            g1 = raw_edges[e_idx]["gids"][s_idx]
            g2 = raw_edges[e_idx]["gids"][s_idx + 1]
            if t <= 0.001 or haversine_m(qx, qy, node_lon[g1], node_lat[g1]) < 0.5:
                sgid = g1
            elif t >= 0.999 or haversine_m(qx, qy, node_lon[g2], node_lat[g2]) < 0.5:
                sgid = g2
            else:
                sgid = len(node_lon)
                node_lon.append(qx)
                node_lat.append(qy)
                node_osm_id.append(0)
                splits_by_seg[(e_idx, s_idx)].append((t, sgid))
            info["snapGid"] = sgid
            target_gids[oid] = sgid
        object_snap_info[oid] = info

    # --- Step 4: Trailhead Registry (verified vs osm_mapped_stop vs candidate_unverified) ---
    if is_default:
        PRIMARY_TRAILHEADS = [
            {"id": "th-west-ges2", "name": "ГЭС-2 (автобус № 28)", "nameEn": "GES-2 (Bus #28)", "sector": "west", "tier": "primary", "accessType": "bus", "status": "confirmed", "lon": 76.9133654, "lat": 43.1136323, "osmNodeId": 1843665044},
            {"id": "th-west-edelweiss", "name": "Эдельвейс — шлагбаум", "nameEn": "Edelweiss gate", "sector": "west", "tier": "primary", "accessType": "gate", "status": "candidate_unverified", "lon": 76.9720391, "lat": 43.0846117, "osmNodeId": 12813842993},
            {"id": "th-west-almarasan", "name": "Алмарасан (автобус № 211)", "nameEn": "Alma-Arasan (Bus #211)", "sector": "west", "tier": "primary", "accessType": "bus", "status": "confirmed", "lon": 76.9064582, "lat": 43.0878857, "osmNodeId": 6749186308},
            {"id": "th-west-dulati-ecopost", "name": "Экопост на ул. Дулати", "nameEn": "Dulati Ecopost", "sector": "west", "tier": "primary", "accessType": "bus", "status": "confirmed", "lon": 76.9062529, "lat": 43.1288888, "osmNodeId": 11208573042},
            {"id": "th-east-medeu", "name": "Медеу (автобус № 12)", "nameEn": "Medeu (Bus #12)", "sector": "east", "tier": "primary", "accessType": "bus", "status": "confirmed", "lon": 77.0589289, "lat": 43.1593706, "osmNodeId": 10180680817},
            {"id": "th-east-shymbulak", "name": "Шымбулак", "nameEn": "Shymbulak", "sector": "east", "tier": "primary", "accessType": "bus", "status": "candidate_unverified", "lon": 77.0804953, "lat": 43.1284842, "osmNodeId": 12231215801},
            {"id": "th-east-kerey-memorial", "name": "Ул. Керей-Жанибек хандар у мемориала", "nameEn": "Kerey-Zhanibek St. Memorial", "sector": "east", "tier": "primary", "accessType": "gate", "status": "candidate_unverified", "lon": 77.0756783, "lat": 43.1074367, "osmNodeId": 1012904496},
            {"id": "th-east-akbulak", "name": "Акбулак (ниже Медеу)", "nameEn": "Akbulak (below Medeu)", "sector": "east", "tier": "primary", "accessType": "bus", "status": "confirmed", "lon": 77.0408230, "lat": 43.1620397, "osmNodeId": 1843592885},
        ]
        SECONDARY_TRAILHEADS = [
            {"id": "th-sec-ayusai", "name": "Ущелье Аюсай (визит-центр)", "nameEn": "Ayusai Gorge (Visitor centre)", "sector": "west", "tier": "secondary", "accessType": "parking", "status": "confirmed", "lon": 76.944165, "lat": 43.101959, "osmNodeId": 10697961891},
            {"id": "th-sec-butakovka", "name": "Экопост в Бутаковке", "nameEn": "Butakovka Ecopost", "sector": "east", "tier": "secondary", "accessType": "bus", "status": "confirmed", "lon": 77.045259, "lat": 43.179305, "osmNodeId": 6641104993},
            {"id": "th-sec-nurlytau", "name": "Микрорайон Нурлытау", "nameEn": "Nurlytau", "sector": "west", "tier": "secondary", "accessType": "bus", "status": "confirmed", "lon": 76.902806, "lat": 43.145766, "osmNodeId": 2594648821},
            {"id": "th-sec-koktobe", "name": "Коктобе", "nameEn": "Koktobe", "sector": "central", "tier": "secondary", "accessType": "bus", "status": "confirmed", "lon": 76.973828, "lat": 43.223693, "osmNodeId": 12180593062},
            {"id": "th-sec-kolsai", "name": "Микрорайон Кольсай", "nameEn": "Kolsai", "sector": "east", "tier": "secondary", "accessType": "bus", "status": "confirmed", "lon": 77.000740, "lat": 43.215702, "osmNodeId": 12202001527},
            {"id": "th-sec-berezovaya", "name": "Берёзовая роща (верхняя)", "nameEn": "Birch Grove (upper)", "sector": "central", "tier": "secondary", "accessType": "bus", "status": "confirmed", "lon": 76.983561, "lat": 43.169537, "osmNodeId": 13793842872},
            {"id": "th-sec-almalykskaya", "name": "Алмалыкская улица", "nameEn": "Almalykskaya St.", "sector": "central", "tier": "secondary", "accessType": "bus", "status": "confirmed", "lon": 76.966501, "lat": 43.168421, "osmNodeId": 8805594817},
        ]
    else:
        PRIMARY_TRAILHEADS = []
        SECONDARY_TRAILHEADS = []

    lon_span = AOI_EAST - AOI_WEST
    sec_w = AOI_WEST + lon_span * 0.35
    sec_e = AOI_WEST + lon_span * 0.65

    def infer_sector(lon: float) -> str:
        if is_default:
            return "west" if lon < 76.96 else ("east" if lon > 77.02 else "central")
        return "west" if lon < sec_w else ("east" if lon > sec_e else "central")

    all_trailheads: List[Dict[str, Any]] = list(PRIMARY_TRAILHEADS) + list(SECONDARY_TRAILHEADS)
    known_th_osm_ids = {t["osmNodeId"] for t in all_trailheads}

    pbf_extra_candidates: List[Dict[str, Any]] = []
    for bs in bus_stop_nodes:
        if bs["nid"] in known_th_osm_ids:
            continue
        ele = dem.sample(bs["lon"], bs["lat"])
        if (not is_default) or bs["lat"] < 43.185 or ele >= 1150.0:
            has_name = bool(bs["name"])
            pbf_extra_candidates.append({
                "id": f"th-pbf-bus-{bs['nid']}",
                "name": bs["name"] if has_name else f"Остановка ({bs['lat']:.4f}°, {bs['lon']:.4f}°)",
                "nameEn": (bs["nameEn"] or bs["name"]) if has_name else f"Bus stop ({bs['lat']:.4f}°, {bs['lon']:.4f}°)",
                "sector": infer_sector(bs["lon"]),
                "tier": "pbf_bus_stop",
                "accessType": "bus",
                "status": "osm_mapped_stop" if has_name else "candidate_unverified",
                "lon": bs["lon"],
                "lat": bs["lat"],
                "osmNodeId": bs["nid"],
            })
    for pk in parking_nodes:
        if pk["nid"] in known_th_osm_ids:
            continue
        ele = dem.sample(pk["lon"], pk["lat"])
        if (not is_default) or pk["lat"] < 43.185 or ele >= 1150.0:
            has_name = bool(pk["name"])
            pbf_extra_candidates.append({
                "id": f"th-pbf-park-{pk['nid']}",
                "name": pk["name"] if has_name else f"Парковка у входа в ущелье ({pk['lat']:.4f}°, {pk['lon']:.4f}°)",
                "nameEn": (pk["nameEn"] or pk["name"]) if has_name else f"Trailhead parking ({pk['lat']:.4f}°, {pk['lon']:.4f}°)",
                "sector": infer_sector(pk["lon"]),
                "tier": "pbf_parking",
                "accessType": "parking",
                "status": "candidate_unverified",
                "lon": pk["lon"],
                "lat": pk["lat"],
                "osmNodeId": pk["nid"],
            })

    pbf_extra_candidates.sort(key=lambda x: (0 if x["tier"] == "pbf_bus_stop" else 1, 0 if x["status"] == "osm_mapped_stop" else 1, x["osmNodeId"]))
    print(f"[pf] step4 trailheads={len(pbf_extra_candidates)} bus={len(bus_stop_nodes)} park={len(parking_nodes)} objects={len(unified_objects)} raw_edges={len(raw_edges)}", flush=True)
    accepted_extra: List[Dict[str, Any]] = []
    accepted_grid: Dict[Tuple[int, int], List[Tuple[float, float]]] = defaultdict(list)
    for cand in pbf_extra_candidates:
        cx, cy = int(cand["lon"] / 0.004), int(cand["lat"] / 0.003)
        near = False
        for dx in (-1, 0, 1):
            for dy in (-1, 0, 1):
                for ex_lon, ex_lat in accepted_grid.get((cx + dx, cy + dy), ()):
                    if haversine_m(cand["lon"], cand["lat"], ex_lon, ex_lat) < 300.0:
                        near = True
                        break
                if near:
                    break
            if near:
                break
        if near:
            continue
        accepted_extra.append(cand)
        accepted_grid[(cx, cy)].append((cand["lon"], cand["lat"]))
    all_trailheads.extend(accepted_extra)
    print(f"[pf] step4 accepted_extra={len(accepted_extra)}", flush=True)

    anchored_trailheads: List[Dict[str, Any]] = []
    for th in all_trailheads:
        gid = osm_to_gid.get(th["osmNodeId"])
        if gid is not None and gid_degree_runs[gid] > 0:
            th["snapGid"] = gid
            th["snapDistM"] = 0.0
            anchored_trailheads.append(th)
        else:
            d, e_idx, s_idx, qx, qy, t = find_nearest_segment(th["lon"], th["lat"], 100.0)
            if d <= 50.0 and e_idx is not None and s_idx is not None:
                g1 = raw_edges[e_idx]["gids"][s_idx]
                g2 = raw_edges[e_idx]["gids"][s_idx + 1]
                if t <= 0.001 or haversine_m(qx, qy, node_lon[g1], node_lat[g1]) < 0.5:
                    sgid = g1
                elif t >= 0.999 or haversine_m(qx, qy, node_lon[g2], node_lat[g2]) < 0.5:
                    sgid = g2
                else:
                    sgid = len(node_lon)
                    node_lon.append(qx)
                    node_lat.append(qy)
                    node_osm_id.append(0)
                    splits_by_seg[(e_idx, s_idx)].append((t, sgid))
                th["snapGid"] = sgid
                th["snapDistM"] = round(d, 2)
                anchored_trailheads.append(th)

    # --- Step 5: Materialize Split Edges & Contract Degree-2 Vertices ---
    preserved_nodes: Set[int] = set(target_gids.values())
    for th in anchored_trailheads:
        preserved_nodes.add(th["snapGid"])

    gid_touches_paved: Set[int] = set()
    gid_touches_trail: Set[int] = set()
    for e in raw_edges:
        for g in e["gids"]:
            if e["isPavedOpen"]:
                gid_touches_paved.add(g)
            if not e["isRoad"] and e["hw"] in ("path", "track", "footway", "steps", "bridleway", "unclassified"):
                gid_touches_trail.add(g)
    paved_trail_junctions = gid_touches_paved & gid_touches_trail

    split_runs: List[Dict[str, Any]] = []
    for e_idx, e in enumerate(raw_edges):
        new_gids = [e["gids"][0]]
        for s_idx in range(len(e["gids"]) - 1):
            sp = splits_by_seg.get((e_idx, s_idx))
            if sp:
                for _, sgid in sorted(sp, key=lambda x: x[0]):
                    if sgid != new_gids[-1]:
                        new_gids.append(sgid)
            nxt = e["gids"][s_idx + 1]
            if nxt != new_gids[-1]:
                new_gids.append(nxt)
        if len(new_gids) >= 2:
            ne = dict(e)
            ne["gids"] = new_gids
            split_runs.append(ne)

    topo_deg = Counter()
    for e in split_runs:
        gs = e["gids"]
        for i, g in enumerate(gs):
            topo_deg[g] += (1 if (i == 0 or i == len(gs) - 1) else 2)

    contracted_edges: List[Dict[str, Any]] = []
    adj: Dict[int, List[int]] = defaultdict(list)
    for e in split_runs:
        gs = e["gids"]
        start_i = 0
        for i in range(1, len(gs)):
            g = gs[i]
            if (i == len(gs) - 1) or (topo_deg[g] != 2) or (g in preserved_nodes):
                sub_gids = gs[start_i : i + 1]
                coords = [(node_lon[x], node_lat[x]) for x in sub_gids]
                elen, gain, loss, _ = compute_dem_gain_loss_profile(coords, dem)
                cost = elen * e["wCls"] + 6.0 * gain + 1.5 * loss
                ce_idx = len(contracted_edges)
                u_g, v_g = sub_gids[0], sub_gids[-1]
                contracted_edges.append({
                    "u": u_g, "v": v_g, "wid": e["wid"], "hw": e["hw"],
                    "isRoad": e["isRoad"], "isPavedOpen": e["isPavedOpen"],
                    "flags": e["flags"], "rels": e["rels"], "coords": coords,
                    "lenM": elen, "gainM": gain, "lossM": loss, "cost": cost,
                })
                adj[u_g].append(ce_idx)
                adj[v_g].append(ce_idx)
                start_i = i

    # --- Step 6: Connected Components & Paved City Auto Component ---
    comp_id_of: Dict[int, int] = {}
    comp_sizes: List[int] = []
    for g in adj:
        if g in comp_id_of:
            continue
        cid = len(comp_sizes)
        q = [g]
        comp_id_of[g] = cid
        cnt = 0
        while q:
            u = q.pop()
            cnt += 1
            for ce_idx in adj[u]:
                ce = contracted_edges[ce_idx]
                w = ce["v"] if ce["u"] == u else ce["u"]
                if w not in comp_id_of:
                    comp_id_of[w] = cid
                    q.append(w)
        comp_sizes.append(cnt)

    if is_default:
        city_anchors = [g for g in gid_touches_paved if node_lat[g] >= 43.20 and 76.85 <= node_lon[g] <= 77.05]
    else:
        city_anchors = list(paved_trail_junctions)
    paved_city_nodes: Set[int] = set(city_anchors)
    pq = list(city_anchors)
    while pq:
        u = pq.pop()
        for ce_idx in adj[u]:
            ce = contracted_edges[ce_idx]
            if not ce["isPavedOpen"]:
                continue
            w = ce["v"] if ce["u"] == u else ce["u"]
            if w not in paved_city_nodes:
                paved_city_nodes.add(w)
                pq.append(w)

    exception_candidates_raw = []
    for g in sorted(paved_trail_junctions):
        if g not in paved_city_nodes:
            continue
        lon, lat = node_lon[g], node_lat[g]
        ele = dem.sample(lon, lat)
        if is_default and lat >= 43.19 and ele < 1050.0:
            continue
        if any(haversine_m(lon, lat, th["lon"], th["lat"]) < 350.0 for th in anchored_trailheads):
            continue
        exception_candidates_raw.append((ele, g, lon, lat))

    exception_candidates_raw.sort(key=lambda x: (-x[0], x[1]))
    accepted_exceptions: List[Dict[str, Any]] = []
    for ele, g, lon, lat in exception_candidates_raw:
        if any(haversine_m(lon, lat, ex["lon"], ex["lat"]) < 500.0 for ex in accepted_exceptions):
            continue
        accepted_exceptions.append({
            "id": f"th-exc-{node_osm_id[g] or g}",
            "name": f"Примыкание к асфальту ({lat:.4f}°, {lon:.4f}°)",
            "nameEn": f"Paved road junction ({lat:.4f}°, {lon:.4f}°)",
            "sector": infer_sector(lon),
            "tier": "paved_road_exception",
            "accessType": "road_junction",
            "status": "candidate_unverified",
            "lon": lon,
            "lat": lat,
            "osmNodeId": node_osm_id[g],
            "snapGid": g,
            "snapDistM": 0.0,
        })
        if not is_default and len(accepted_exceptions) >= 80:
            break

    # --- Step 7: Multi-Source Dijkstra & Comparable-Category Route Optimization ---
    def run_single_source_dijkstra(
        start_gid: int, penalty_edges: Optional[Dict[int, float]] = None, max_cost: float = 160000.0
    ) -> Tuple[Dict[int, float], Dict[int, Tuple[int, int]]]:
        dist: Dict[int, float] = {start_gid: 0.0}
        prev: Dict[int, Tuple[int, int]] = {}
        heap: List[Tuple[float, int]] = [(0.0, start_gid)]
        while heap:
            d, u = heapq.heappop(heap)
            if d > dist[u] or d > max_cost:
                continue
            for ce_idx in adj[u]:
                ce = contracted_edges[ce_idx]
                w = ce["v"] if ce["u"] == u else ce["u"]
                g_up, g_dn = (ce["gainM"], ce["lossM"]) if ce["u"] == u else (ce["lossM"], ce["gainM"])
                w_cls = ce["cost"] - (6.0 * ce["gainM"] + 1.5 * ce["lossM"])
                c = w_cls + 6.0 * g_up + 1.5 * g_dn
                if penalty_edges and ce_idx in penalty_edges:
                    c *= penalty_edges[ce_idx]
                nd = d + c
                if nd < dist.get(w, 1e18):
                    dist[w] = nd
                    prev[w] = (u, ce_idx)
                    heapq.heappush(heap, (nd, w))
        return dist, prev

    target_comps = {comp_id_of[sg] for sg in target_gids.values() if sg in comp_id_of}
    active_named_ths = [th for th in anchored_trailheads if th["componentId"] in target_comps] if False else [
        th for th in anchored_trailheads if comp_id_of.get(th["snapGid"]) in target_comps
    ]

    th_trees: Dict[str, Tuple[Dict[int, float], Dict[int, Tuple[int, int]]]] = {}
    pf_max_th = int(os.environ.get("PF_MAX_TRAILHEADS", "0") or "0")
    if pf_max_th > 0 and len(active_named_ths) > pf_max_th:
        active_named_ths = active_named_ths[:pf_max_th]
    print(f"[pf] nodes={len(adj)} edges={len(contracted_edges)} objects={len(unified_objects)} active_ths={len(active_named_ths)} exc={len(accepted_exceptions)}", flush=True)
    for ti, th in enumerate(active_named_ths):
        th_trees[th["id"]] = run_single_source_dijkstra(th["snapGid"])
        if (ti + 1) % 25 == 0 or (ti + 1) == len(active_named_ths):
            print(f"[pf] th_trees {ti + 1}/{len(active_named_ths)}", flush=True)

    exc_dist: Dict[int, float] = {}
    exc_prev: Dict[int, Tuple[int, int]] = {}
    exc_root: Dict[int, str] = {}
    exc_heap: List[Tuple[float, int, str]] = []
    exc_by_id = {ex["id"]: ex for ex in accepted_exceptions}
    for ex in accepted_exceptions:
        sg = ex["snapGid"]
        exc_dist[sg] = 0.0
        exc_root[sg] = ex["id"]
        heapq.heappush(exc_heap, (0.0, sg, ex["id"]))
    while exc_heap:
        d, u, rid = heapq.heappop(exc_heap)
        if d > exc_dist[u] or d > 160000.0:
            continue
        for ce_idx in adj[u]:
            ce = contracted_edges[ce_idx]
            w = ce["v"] if ce["u"] == u else ce["u"]
            g_up, g_dn = (ce["gainM"], ce["lossM"]) if ce["u"] == u else (ce["lossM"], ce["gainM"])
            w_cls = ce["cost"] - (6.0 * ce["gainM"] + 1.5 * ce["lossM"])
            nd = d + w_cls + 6.0 * g_up + 1.5 * g_dn
            if nd < exc_dist.get(w, 1e18):
                exc_dist[w] = nd
                exc_prev[w] = (u, ce_idx)
                exc_root[w] = rid
                heapq.heappush(exc_heap, (nd, w, rid))

    def reconstruct_path(target_gid: int, start_gid: int, prev: Dict[int, Tuple[int, int]]) -> Optional[Dict[str, Any]]:
        if target_gid == start_gid or target_gid not in prev:
            return None
        edge_seq: List[Tuple[int, bool]] = []
        cur = target_gid
        seen = {cur}
        while cur != start_gid:
            if cur not in prev:
                return None
            p_gid, ce_idx = prev[cur]
            if p_gid in seen:
                return None
            seen.add(p_gid)
            ce = contracted_edges[ce_idx]
            edge_seq.append((ce_idx, ce["u"] == p_gid))
            cur = p_gid
        edge_seq.reverse()

        coords: List[Tuple[float, float]] = []
        total_len = 0.0
        road_m = 0.0
        gain_m = 0.0
        loss_m = 0.0
        total_cost = 0.0
        flags_or = 0
        ways_ordered: List[int] = []
        rels_set: Set[int] = set()
        edge_len_map: Dict[int, float] = {}
        for ce_idx, fwd in edge_seq:
            ce = contracted_edges[ce_idx]
            pts = ce["coords"] if fwd else list(reversed(ce["coords"]))
            if not coords:
                coords.extend(pts)
            else:
                coords.extend(pts[1:])
            total_len += ce["lenM"]
            edge_len_map[ce_idx] = ce["lenM"]
            if ce["isRoad"]:
                road_m += ce["lenM"]
            if fwd:
                gain_m += ce["gainM"]
                loss_m += ce["lossM"]
            else:
                gain_m += ce["lossM"]
                loss_m += ce["gainM"]
            w_cls = ce["cost"] - (6.0 * ce["gainM"] + 1.5 * ce["lossM"])
            total_cost += w_cls + 6.0 * (ce["gainM"] if fwd else ce["lossM"]) + 1.5 * (ce["lossM"] if fwd else ce["gainM"])
            flags_or |= ce["flags"]
            if not ways_ordered or ways_ordered[-1] != ce["wid"]:
                ways_ordered.append(ce["wid"])
            rels_set.update(ce["rels"])

        return {
            "edgeIds": [x[0] for x in edge_seq],
            "edgeLenMap": edge_len_map,
            "coords": coords,
            "lengthM": total_len,
            "roadM": road_m,
            "gainM": gain_m,
            "lossM": loss_m,
            "cost": total_cost,
            "flags": flags_or,
            "ways": ways_ordered,
            "rels": sorted(rels_set),
        }

    def overlap_ratio(p1: Dict[str, Any], p2: Dict[str, Any]) -> Tuple[float, float]:
        s1 = set(p1["edgeIds"])
        shared = sum(p2["edgeLenMap"][eid] for eid in p2["edgeIds"] if eid in s1)
        denom = min(p1["lengthM"], p2["lengthM"])
        ov = shared / denom if denom > 0 else 1.0
        uniq_start = 0.0
        for eid in p2["edgeIds"]:
            if eid in s1:
                break
            uniq_start += p2["edgeLenMap"][eid]
        return ov, uniq_start

    def classify_accessibility(obj: Dict[str, Any], snap: Dict[str, Any]) -> str:
        if obj.get("reconciliationStatus") == "uncertain":
            return "unresolved_coordinates"
        uc = obj.get("unifiedCategory")
        oc = obj.get("osmClass")
        if oc == "glacier" or uc == "glacier" or polygons.contains(obj["lon"], obj["lat"], polygons.ice_polys):
            return "glacier_terrain"
        if snap["nearestDistM"] <= 50.0:
            return "road_accessible" if snap["nearestIsRoad"] else "trail_accessible"
        if uc == "lake" or oc == "lake":
            return "water_or_shore_offset" if snap["nearestDistM"] <= 200.0 else "no_mapped_trail"
        if obj.get("hasClimbs") or ((obj.get("alt") or 0) > 3500 and uc in ("summit", "pass")):
            return "alpine_or_technical"
        return "no_mapped_trail"

    routes_index_objects: Dict[str, Any] = {}
    routes_ways_map: Dict[str, List[int]] = {}
    geom_chunks: List[bytes] = []
    geom_offset = 0
    used_trailheads: Dict[str, Dict[str, Any]] = {}

    unrouted_breakdown = Counter()
    routed_breakdown = Counter()
    bus_preserved_count = 0

    for obj in unified_objects:
        oid = obj["id"]
        snap = object_snap_info[oid]
        sgid = snap["snapGid"]
        is_uncertain = obj.get("reconciliationStatus") == "uncertain"

        candidates: List[Dict[str, Any]] = []
        if sgid is not None and not is_uncertain:
            for th in active_named_ths:
                dist_map, prev_map = th_trees[th["id"]]
                if sgid not in dist_map:
                    continue
                p = reconstruct_path(sgid, th["snapGid"], prev_map)
                if not p or p["lengthM"] < 200.0:
                    continue
                candidates.append({
                    "trailheadId": th["id"],
                    "trailheadName": th["name"],
                    "trailheadNameEn": th["nameEn"],
                    "trailheadTier": th["tier"],
                    "accessType": th["accessType"],
                    "trailheadStatus": th["status"],
                    "trailheadGid": th["snapGid"],
                    "thMeta": th,
                    **p,
                })

            if sgid in exc_dist:
                rid = exc_root[sgid]
                ex = exc_by_id[rid]
                p = reconstruct_path(sgid, ex["snapGid"], exc_prev)
                if p and p["lengthM"] >= 200.0:
                    best_named_len = min((c["lengthM"] for c in candidates), default=1e18)
                    if not candidates or p["lengthM"] < 0.60 * best_named_len:
                        candidates.append({
                            "trailheadId": ex["id"],
                            "trailheadName": ex["name"],
                            "trailheadNameEn": ex["nameEn"],
                            "trailheadTier": ex["tier"],
                            "accessType": ex["accessType"],
                            "trailheadStatus": ex["status"],
                            "trailheadGid": ex["snapGid"],
                            "thMeta": ex,
                            **p,
                        })

        candidates.sort(key=lambda c: c["cost"])

        # Comparable-category detour policy (Phase III §1):
        # 1) Compare detour <= 1.60x within the same trailhead and within comparable accessType
        #    (bus vs bus, non-bus vs global best).
        # 2) Preserve useful confirmed bus options (within 1.60x of best bus option & <= 28 km) even if
        #    a closer car/gate/road-junction start exists!
        selected_routes: List[Dict[str, Any]] = []
        if candidates:
            p1 = candidates[0]
            selected_routes.append(p1)

            # Edge-penalty corridor alternative from p1's trailhead
            if p1["trailheadTier"] != "paved_road_exception" and os.environ.get("PF_SKIP_ALT") != "1":
                pen: Dict[int, float] = {}
                acc_tail = 0.0
                for eid in reversed(p1["edgeIds"]):
                    if acc_tail < 300.0:
                        acc_tail += p1["edgeLenMap"][eid]
                    else:
                        pen[eid] = 2.0
                if pen:
                    d_alt, prev_alt = run_single_source_dijkstra(p1["trailheadGid"], penalty_edges=pen, max_cost=p1["cost"] * 1.65)
                    if sgid in d_alt:
                        p_alt = reconstruct_path(sgid, p1["trailheadGid"], prev_alt)
                        if p_alt and p_alt["lengthM"] >= 200.0:
                            candidates.append({
                                "trailheadId": p1["trailheadId"],
                                "trailheadName": p1["trailheadName"],
                                "trailheadNameEn": p1["trailheadNameEn"],
                                "trailheadTier": p1["trailheadTier"],
                                "accessType": p1["accessType"],
                                "trailheadStatus": p1["trailheadStatus"],
                                "trailheadGid": p1["trailheadGid"],
                                "thMeta": p1["thMeta"],
                                **p_alt,
                            })

            bus_cands = [c for c in candidates if c["accessType"] == "bus"]
            best_bus = bus_cands[0] if bus_cands else None

            def is_diverse(cand: Dict[str, Any]) -> bool:
                for ex_r in selected_routes:
                    ov, uniq_start = overlap_ratio(ex_r, cand)
                    if cand["trailheadId"] == ex_r["trailheadId"]:
                        if ov >= 0.70:
                            return False
                    else:
                        if ov >= 0.70 and uniq_start < 500.0:
                            return False
                return True

            # First ensure at least one confirmed/osm_mapped bus option is considered if p1 was non-bus
            if p1["accessType"] != "bus" and best_bus is not None:
                confirmed_buses = [c for c in bus_cands if c["trailheadStatus"] in ("confirmed", "osm_mapped_stop")]
                pref_bus = confirmed_buses[0] if confirmed_buses else best_bus
                # Allow bus option if within 1.60x of best_bus (always true for best_bus) and reasonable length <= 25 km
                # or within 3.6x of p1 when p1 is a close < 3.5 km car/junction start
                if (
                    pref_bus["lengthM"] <= 25000.0
                    and (pref_bus["cost"] <= 1.60 * best_bus["cost"] or pref_bus["cost"] <= 3.60 * p1["cost"])
                    and is_diverse(pref_bus)
                ):
                    selected_routes.append(pref_bus)
                    bus_preserved_count += 1

            for cand in sorted(candidates[1:], key=lambda c: c["cost"]):
                if len(selected_routes) >= 3:
                    break
                if any(cand is sr for sr in selected_routes):
                    continue
                # Comparable-category detour check
                if cand["accessType"] == "bus" and best_bus is not None:
                    ref_cost = best_bus["cost"]
                    ref_len = best_bus["lengthM"]
                    # If p1 itself was non-bus, also prevent absurd cross-sector > 3.6x bus detours
                    if p1["accessType"] != "bus" and cand["cost"] > 3.60 * p1["cost"] and cand["lengthM"] > 12000.0:
                        continue
                else:
                    ref_cost = p1["cost"]
                    ref_len = p1["lengthM"]
                if cand["cost"] > 1.60 * ref_cost or cand["lengthM"] > 1.80 * ref_len:
                    continue
                if is_diverse(cand):
                    selected_routes.append(cand)

        acc_class = classify_accessibility(obj, snap)
        if selected_routes:
            routed_breakdown[acc_class] += 1
        else:
            unrouted_breakdown[acc_class] += 1

        idx_routes = []
        for r_i, sr in enumerate(selected_routes):
            th_meta = sr["thMeta"]
            used_trailheads[th_meta["id"]] = {
                "id": th_meta["id"],
                "name": th_meta["name"],
                "nameEn": th_meta["nameEn"],
                "sector": th_meta["sector"],
                "tier": th_meta["tier"],
                "accessType": th_meta["accessType"],
                "status": th_meta["status"],
                "lon": round(th_meta["lon"], 7),
                "lat": round(th_meta["lat"], 7),
                "osmNodeId": th_meta["osmNodeId"],
            }

            _, _, _, prof50 = compute_dem_gain_loss_profile(sr["coords"], dem)
            dp_coords = douglas_peucker_m(sr["coords"], 1.5)
            v_bytes = pack_route_varint(dp_coords, prof50)
            route_id = f"{oid}#r{r_i}"
            routes_ways_map[route_id] = sr["ways"]

            has_caveats = bool(sr["flags"] & (1 | 2 | 4 | 8 | 64 | 128)) or sr["trailheadStatus"] == "candidate_unverified"
            # Unverified trailhead candidates can NEVER receive verified_cross_checked!
            if sr["trailheadStatus"] == "candidate_unverified":
                conf = "candidate_trailhead_osm"
            elif sr["rels"] and not has_caveats:
                conf = "verified_cross_checked"
            elif has_caveats:
                conf = "confirmed_osm_with_caveats"
            else:
                conf = "confirmed_osm_network"

            idx_routes.append({
                "id": route_id,
                "th": sr["trailheadId"],
                "lenM": round(sr["lengthM"], 1),
                "gainM": round(sr["gainM"]),
                "lossM": round(sr["lossM"]),
                "roadM": round(sr["roadM"]),
                "gapM": snap["nearestDistM"],
                "conf": conf,
                "ext": sr["lengthM"] >= 20000.0,
                "flags": sr["flags"],
                "rels": sr["rels"],
                "off": geom_offset,
                "bytes": len(v_bytes),
            })
            geom_chunks.append(v_bytes)
            geom_offset += len(v_bytes)

        routes_index_objects[oid] = {
            "acc": acc_class,
            "nearM": snap["nearestDistM"],
            "routes": idx_routes,
        }

    # Include all 15 primary+secondary trailheads in trailheads.json even if not chosen as top-3
    for th in PRIMARY_TRAILHEADS + SECONDARY_TRAILHEADS:
        if th["id"] not in used_trailheads:
            used_trailheads[th["id"]] = {
                "id": th["id"], "name": th["name"], "nameEn": th["nameEn"],
                "sector": th["sector"], "tier": th["tier"], "accessType": th["accessType"],
                "status": th["status"], "lon": round(th["lon"], 7), "lat": round(th["lat"], 7),
                "osmNodeId": th["osmNodeId"],
            }

    # --- Step 8: Build Tier 2 CSR Graph Binary (graph.pf1, PF3G with full DP-1.5m geometry) ---
    active_gids = sorted(adj.keys())
    gid_to_csr = {g: idx for idx, g in enumerate(active_gids)}
    n_csr = len(active_gids)

    # Remap contracted edges to compact 0..n_undir-1 order referenced by active CSR nodes
    used_ce_indices: List[int] = sorted({ce_idx for g in active_gids for ce_idx in adj[g]})
    ce_to_undir = {ce_idx: u_idx for u_idx, ce_idx in enumerate(used_ce_indices)}
    n_undir_edges = len(used_ce_indices)

    def encode_mid_coords(coords_list: List[Tuple[float, float]]) -> bytes:
        dp = douglas_peucker_m(coords_list, 1.5)
        if len(dp) <= 2:
            return b""
        buf = bytearray()
        mid = dp[1:-1]
        encode_varint_u(len(mid), buf)
        prev_x = int(round(dp[0][0] * 1e6))
        prev_y = int(round(dp[0][1] * 1e6))
        for lon, lat in mid:
            x = int(round(lon * 1e6))
            y = int(round(lat * 1e6))
            encode_zigzag(x - prev_x, buf)
            encode_zigzag(y - prev_y, buf)
            prev_x, prev_y = x, y
        return bytes(buf)

    edge_geom_offsets = [0] * (n_undir_edges + 1)
    edge_geom_chunks: List[bytes] = []
    geom_cursor = 0
    for u_idx, ce_idx in enumerate(used_ce_indices):
        chunk = encode_mid_coords(contracted_edges[ce_idx]["coords"])
        edge_geom_chunks.append(chunk)
        geom_cursor += len(chunk)
        edge_geom_offsets[u_idx + 1] = geom_cursor
    edge_geom_blob = b"".join(edge_geom_chunks)

    csr_offsets = [0] * (n_csr + 1)
    csr_targets: List[int] = []
    csr_len_m: List[int] = []
    csr_cost_u32: List[int] = []
    csr_flags: List[int] = []
    csr_way_id: List[int] = []
    csr_undir_dir: List[int] = []
    cell_nodes: Dict[int, List[int]] = defaultdict(list)

    for csr_u, g in enumerate(active_gids):
        c, r = grid_cell(node_lon[g], node_lat[g])
        cell_nodes[r * GRID_COLS + c].append(csr_u)
        for ce_idx in adj[g]:
            ce = contracted_edges[ce_idx]
            fwd = ce["u"] == g
            w_g = ce["v"] if fwd else ce["u"]
            u_idx = ce_to_undir[ce_idx]
            csr_targets.append(gid_to_csr[w_g])
            csr_len_m.append(min(65535, int(round(ce["lenM"]))))
            w_cls = ce["cost"] - (6.0 * ce["gainM"] + 1.5 * ce["lossM"])
            dcost = w_cls + 6.0 * (ce["gainM"] if fwd else ce["lossM"]) + 1.5 * (ce["lossM"] if fwd else ce["gainM"])
            csr_cost_u32.append(int(round(dcost)))
            csr_flags.append(ce["flags"])
            csr_way_id.append(ce["wid"])
            csr_undir_dir.append((u_idx << 1) | (0 if fwd else 1))
        csr_offsets[csr_u + 1] = len(csr_targets)

    n_dir_edges = len(csr_targets)
    n_cells = GRID_COLS * GRID_ROWS
    cell_offsets = [0] * (n_cells + 1)
    cell_node_flat: List[int] = []
    for cid in range(n_cells):
        cell_node_flat.extend(cell_nodes.get(cid, ()))
        cell_offsets[cid + 1] = len(cell_node_flat)

    # PF3G: preserves all DP-1.5m intermediate edge vertices in edge_geom_blob + csrUndirDir
    gbuf = bytearray()
    gbuf.extend(struct.pack("<4sIIIHH", b"PF3G", n_csr, n_dir_edges, n_undir_edges, GRID_COLS, GRID_ROWS))
    for g in active_gids:
        gbuf.extend(struct.pack("<iiH", int(round(node_lon[g] * 1e6)), int(round(node_lat[g] * 1e6)), int(round(dem.sample(node_lon[g], node_lat[g])))))
    gbuf.extend(struct.pack(f"<{len(csr_offsets)}I", *csr_offsets))
    gbuf.extend(struct.pack(f"<{n_dir_edges}I", *csr_targets))
    gbuf.extend(struct.pack(f"<{n_dir_edges}H", *csr_len_m))
    gbuf.extend(struct.pack(f"<{n_dir_edges}I", *csr_cost_u32))
    gbuf.extend(struct.pack(f"<{n_dir_edges}H", *csr_flags))
    gbuf.extend(struct.pack(f"<{n_dir_edges}I", *csr_way_id))
    gbuf.extend(struct.pack(f"<{n_dir_edges}I", *csr_undir_dir))
    gbuf.extend(struct.pack(f"<{len(cell_offsets)}I", *cell_offsets))
    gbuf.extend(struct.pack(f"<{len(cell_node_flat)}I", *cell_node_flat))
    gbuf.extend(struct.pack(f"<{len(edge_geom_offsets)}I", *edge_geom_offsets))
    gbuf.extend(edge_geom_blob)

    # --- Step 9: Assemble Deterministic Pack & Compute Content-Addressed pfPackId ---
    def json_bytes(obj: Any) -> bytes:
        return json.dumps(obj, ensure_ascii=False, separators=(",", ":"), sort_keys=True).encode("utf-8")

    trailheads_list = sorted(used_trailheads.values(), key=lambda x: x["id"])
    files_data: Dict[str, bytes] = {
        "trailheads.json": json_bytes({"schema": "alatau.pathfinder.trailheads/1", "trailheads": trailheads_list}),
        "routes-index.json": json_bytes({"schema": "alatau.pathfinder.routes-index/1", "objects": routes_index_objects}),
        "routes-ways.json": json_bytes({"schema": "alatau.pathfinder.routes-ways/1", "waysByRoute": routes_ways_map}),
        "routes-geom.pf1": b"".join(geom_chunks),
        "graph.pf1": bytes(gbuf),
        "ATTRIBUTION.txt": (
            "Alatau Atlas Pathfinder Pack\n"
            "Routing graph & trail network derived from OpenStreetMap (© OpenStreetMap contributors, ODbL 1.0).\n"
            "Elevation profiles computed from Copernicus DEM GLO-30 (© DLR e.V. & Airbus DS, EU/ESA COPERNICUS).\n"
            "Geometric connectivity does not guarantee physical passability or safety.\n"
        ).encode("utf-8"),
        "LICENSE-ODbL-1.0.txt": odbl_path.read_bytes(),
    }

    provenance_obj = {
        "schema": "alatau.pathfinder.provenance/1",
        "source": "OpenStreetMap (Geofabrik Kazakhstan snapshot 2026-11-30)",
        "license": "ODbL-1.0",
        "attribution": "© OpenStreetMap contributors (ODbL 1.0)",
        "demSource": "Copernicus DEM GLO-30 (~41m grid, 5m hysteresis)",
        "inputs": {
            "g2bPbfSha256": pbf_sha,
            "g3CanonicalSha256": g3_sha,
            "heightsBinSha256": heights_sha,
            "reconciliationSha256": recon_sha,
            "mfCatalogSha256": catalog_sha,
            "legacyTracksSha256": tracks_sha,
        },
        "toolchain": {
            "python": sys.version.split()[0],
            "osmium": osmium_ver,
        },
        "stats": {
            "contractedNodes": n_csr,
            "contractedDirectedEdges": n_dir_edges,
            "syntheticEdgesCount": 0,
            "totalObjects": len(unified_objects),
            "routedObjects": sum(1 for v in routes_index_objects.values() if v["routes"]),
            "unroutedObjects": sum(1 for v in routes_index_objects.values() if not v["routes"]),
            "routeVariants": sum(len(v["routes"]) for v in routes_index_objects.values()),
            "busOptionsPreserved": bus_preserved_count,
            "routedBreakdown": dict(routed_breakdown),
            "unroutedBreakdown": dict(unrouted_breakdown),
        },
    }
    files_data["provenance.json"] = json.dumps(provenance_obj, ensure_ascii=False, indent=2, sort_keys=True).encode("utf-8")

    # Deterministic packId from content hashes
    digest_basis = "\n".join(f"{k}:{sha256_bytes(files_data[k])}" for k in sorted(files_data))
    pf_pack_id = "pf-" + sha256_bytes(digest_basis.encode("utf-8"))[:12]

    tier1_files = {"trailheads.json", "routes-index.json", "routes-ways.json", "routes-geom.pf1", "provenance.json", "ATTRIBUTION.txt", "LICENSE-ODbL-1.0.txt"}
    manifest_files = {
        name: {
            "bytes": len(content),
            "sha256": sha256_bytes(content),
            "tier": 2 if name == "graph.pf1" else 1,
        }
        for name, content in sorted(files_data.items())
    }
    tier1_bytes = sum(len(files_data[n]) for n in tier1_files)
    total_bytes = sum(len(b) for b in files_data.values())
    manifest_obj = {
        "schema": "alatau.pathfinder.pack/1",
        "packId": pf_pack_id,
        "tier1Bytes": tier1_bytes,
        "totalBytes": total_bytes,
        "caps": {
            "totalPackMaxBytes": 41943040,
            "maxRouteVertices": 32768,
            "maxRangeBytes": 2 * 1024 * 1024,
        },
        "files": manifest_files,
    }
    manifest_bytes = json.dumps(manifest_obj, ensure_ascii=False, indent=2, sort_keys=True).encode("utf-8")
    manifest_sha = sha256_bytes(manifest_bytes)

    current_obj = {
        "schema": "alatau.pathfinder.current/1",
        "packId": pf_pack_id,
        "regionId": region_id,
        "manifestSha256": manifest_sha,
        "manifestBytes": len(manifest_bytes),
        "tier1Bytes": tier1_bytes,
        "totalBytes": total_bytes,
    }
    current_bytes = json.dumps(current_obj, ensure_ascii=False, indent=2, sort_keys=True).encode("utf-8")

    # Safety check AEG-12: verify zero local paths or emails in text pack files
    email_re = re.compile(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+\.[A-Za-z0-9.-]+")
    local_path_re = re.compile(r"/Users/[A-Za-z0-9._-]+/")
    for name, data in list(files_data.items()) + [("manifest.json", manifest_bytes), ("current.json", current_bytes)]:
        if name.endswith((".pf1",)):
            continue
        txt = data.decode("utf-8")
        if email_re.search(txt):
            raise RuntimeError(f"AEG-12 violation: email-like token in {name}")
        if local_path_re.search(txt):
            raise RuntimeError(f"AEG-12 violation: local path in {name}")

    if not check_only:
        out_base.parent.mkdir(parents=True, exist_ok=True)
        with tempfile.TemporaryDirectory(prefix="pf-pack-", dir=str(out_base.parent)) as tmp_str:
            tmp = Path(tmp_str)
            pack_tmp = tmp / "packs" / pf_pack_id
            pack_tmp.mkdir(parents=True, exist_ok=True)
            for name, data in files_data.items():
                (pack_tmp / name).write_bytes(data)
            (pack_tmp / "manifest.json").write_bytes(manifest_bytes)
            (pack_tmp / "current.json").write_bytes(current_bytes)
            (tmp / "current.json").write_bytes(current_bytes)

            if out_base.exists():
                shutil.rmtree(out_base)
            shutil.move(str(tmp), str(out_base))

    return {
        "packId": pf_pack_id,
        "manifestSha256": manifest_sha,
        "tier1Bytes": tier1_bytes,
        "totalBytes": total_bytes,
        "elapsedSec": round(time.monotonic() - t0, 2),
        "stats": provenance_obj["stats"],
        "trailheadsCount": len(trailheads_list),
        "tier1Breakdown": {
            "routesIndexBytes": len(files_data["routes-index.json"]),
            "routesWaysBytes": len(files_data["routes-ways.json"]),
            "routesGeomBytes": len(files_data["routes-geom.pf1"]),
            "trailheadsBytes": len(files_data["trailheads.json"]),
            "graphPf1Bytes": len(files_data["graph.pf1"]),
        },
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="Build deterministic Pathfinder Tier 1 + Tier 2 pack.")
    parser.add_argument("--region", default=None, help="Region ID from js/region-registry.js (default: almaty-main)")
    parser.add_argument("--check", action="store_true", help="Build in memory/verify AEG-12 without writing output pack")
    args = parser.parse_args()

    root = Path(__file__).resolve().parents[1]
    region_id = args.region or os.environ.get("REGION_ID") or "almaty-main"
    rcfg = load_region_config(root, region_id)
    res = build_pack(root, rcfg, check_only=args.check)
    print(json.dumps(res, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
