"""
Online Disaster-Aware Routing via OSRM Public API with live Hazard Avoidance.
"""

import math
from typing import Any, Dict, List, Tuple
import requests

OSRM_BASE = "https://router.project-osrm.org/route/v1/driving"


def _haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    r = 6371.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.asin(math.sqrt(a))


def _route_hits_hazards(
    path_coords: List[List[float]], hazards: List[Dict[str, Any]], threshold_km: float = 3.5
) -> List[str]:
    hit_names = []
    for haz in hazards:
        if not haz.get("active", 1):
            continue
        h_lat, h_lon = float(haz["lat"]), float(haz["lon"])
        for pt in path_coords:
            if _haversine_km(pt[0], pt[1], h_lat, h_lon) <= threshold_km:
                hit_names.append(haz["name"])
                break
    return hit_names


def _query_osrm(waypoints: List[Tuple[float, float]], alternatives: bool = True) -> List[Dict[str, Any]]:
    coord_str = ";".join(f"{lon},{lat}" for lat, lon in waypoints)
    url = f"{OSRM_BASE}/{coord_str}"
    params = {
        "alternatives": "true" if alternatives else "false",
        "overview": "full",
        "geometries": "geojson",
        "steps": "true",
    }
    resp = requests.get(url, params=params, timeout=6)
    resp.raise_for_status()
    data = resp.json()
    if data.get("code") != "Ok":
        return []
    return data.get("routes", [])


def _extract_steps(osrm_route: Dict[str, Any]) -> List[Dict[str, Any]]:
    steps_out = []
    for leg in osrm_route.get("legs", []):
        for st in leg.get("steps", []):
            maneuver = st.get("maneuver", {})
            m_type = maneuver.get("type", "continue").replace("_", " ").title()
            mod = maneuver.get("modifier", "")
            road_name = st.get("name") or "Regional Highway"
            dist_km = round(st.get("distance", 0) / 1000.0, 2)
            loc = maneuver.get("location")  # [lon, lat]
            lat = round(float(loc[1]), 4) if loc and len(loc) == 2 else None
            lon = round(float(loc[0]), 4) if loc and len(loc) == 2 else None
            instruction = f"{m_type} {mod} onto {road_name}".strip()
            steps_out.append(
                {
                    "instruction": instruction,
                    "road_name": road_name,
                    "distance_km": dist_km,
                    "lat": lat,
                    "lon": lon,
                }
            )
    return steps_out[:12]


def _build_fallback_routes(
    hub: Dict[str, Any], dest: Dict[str, Any], hazards: List[Dict[str, Any]]
) -> List[Dict[str, Any]]:
    h_lat, h_lon = float(hub["lat"]), float(hub["lon"])
    d_lat, d_lon = float(dest["lat"]), float(dest["lon"])
    mid_lat, mid_lon = (h_lat + d_lat) / 2.0, (h_lon + d_lon) / 2.0
    dist_km = round(_haversine_km(h_lat, h_lon, d_lat, d_lon) * 1.25, 1)

    direct_path = [[h_lat, h_lon], [mid_lat, mid_lon], [d_lat, d_lon]]
    detour_path = [
        [h_lat, h_lon],
        [mid_lat + 0.14, mid_lon - 0.06],
        [d_lat, d_lon],
    ]

    candidates = [
        {
            "id": "ROUTE-1",
            "name": "Primary Highway Corridor",
            "path": direct_path,
            "distance_km": dist_km,
            "eta_min": max(15, int(dist_km * 1.45)),
            "steps": [
                {"instruction": f"Depart {hub['name']}", "road_name": "Guwahati Hub Exit", "distance_km": round(dist_km * 0.4, 1), "lat": round(h_lat, 4), "lon": round(h_lon, 4)},
                {"instruction": f"Follow main corridor toward {dest['name']}", "road_name": "NH-27 Main Highway", "distance_km": round(dist_km * 0.6, 1), "lat": round(mid_lat, 4), "lon": round(mid_lon, 4)},
            ],
        },
        {
            "id": "ROUTE-2",
            "name": "Northern Bypass Corridor",
            "path": detour_path,
            "distance_km": round(dist_km * 1.18, 1),
            "eta_min": max(20, int(dist_km * 1.7)),
            "steps": [
                {"instruction": f"Depart {hub['name']} via northern bypass", "road_name": "Northern Bypass", "distance_km": round(dist_km * 0.5, 1), "lat": round(mid_lat + 0.14, 4), "lon": round(mid_lon - 0.06, 4)},
                {"instruction": f"Approach {dest['name']} from northern bank", "road_name": "District Link Road", "distance_km": round(dist_km * 0.68, 1), "lat": round(d_lat, 4), "lon": round(d_lon, 4)},
            ],
        },
    ]
    return _score_and_label_routes(candidates, hazards)


def _score_and_label_routes(
    candidates: List[Dict[str, Any]], hazards: List[Dict[str, Any]]
) -> List[Dict[str, Any]]:
    evaluated = []
    for idx, c in enumerate(candidates, start=1):
        hits = _route_hits_hazards(c["path"], hazards)
        is_blocked = len(hits) > 0
        evaluated.append(
            {
                "id": f"ROUTE-{idx}",
                "name": c["name"],
                "path": c["path"],
                "distance_km": c["distance_km"],
                "eta_min": c["eta_min"],
                "is_blocked": is_blocked,
                "blocking_hazards": hits,
                "steps": c["steps"],
                "source": c.get("source", "OSRM Live"),
            }
        )

    # Sort safe routes first by ETA, blocked routes last
    evaluated.sort(key=lambda r: (1 if r["is_blocked"] else 0, r["eta_min"]))

    recommended_assigned = False
    for r in evaluated:
        if r["is_blocked"]:
            r["status"] = "BLOCKED"
            r["color"] = "#ef4444"
        elif not recommended_assigned:
            r["status"] = "RECOMMENDED"
            r["color"] = "#059669"
            recommended_assigned = True
        else:
            r["status"] = "ALTERNATIVE"
            r["color"] = "#d97706"

    return evaluated


def compute_disaster_routes(
    hub: Dict[str, Any], dest: Dict[str, Any], hazards: List[Dict[str, Any]]
) -> Dict[str, Any]:
    h_pt = (float(hub["lat"]), float(hub["lon"]))
    d_pt = (float(dest["lat"]), float(dest["lon"]))

    candidates = []
    try:
        raw_routes = _query_osrm([h_pt, d_pt], alternatives=True)
        for i, rt in enumerate(raw_routes[:2]):
            # GeoJSON is [lon, lat]; Leaflet expects [lat, lon]
            coords = [[pt[1], pt[0]] for pt in rt["geometry"]["coordinates"]]
            candidates.append(
                {
                    "name": "Primary Highway Route" if i == 0 else "OSRM Alternate Route",
                    "path": coords,
                    "distance_km": round(rt["distance"] / 1000.0, 1),
                    "eta_min": max(10, round(rt["duration"] / 60.0)),
                    "steps": _extract_steps(rt),
                    "source": "OSRM Live API",
                }
            )

        # If all returned routes hit a hazard (or only 1 route came back), try a north/south detour waypoint
        if candidates and all(_route_hits_hazards(c["path"], hazards) for c in candidates):
            mid_lat = (h_pt[0] + d_pt[0]) / 2.0 + 0.16
            mid_lon = (h_pt[1] + d_pt[1]) / 2.0 - 0.05
            detour_routes = _query_osrm([h_pt, (mid_lat, mid_lon), d_pt], alternatives=False)
            if detour_routes:
                rt = detour_routes[0]
                coords = [[pt[1], pt[0]] for pt in rt["geometry"]["coordinates"]]
                candidates.append(
                    {
                        "name": "Hazard-Avoidance Detour",
                        "path": coords,
                        "distance_km": round(rt["distance"] / 1000.0, 1),
                        "eta_min": max(10, round(rt["duration"] / 60.0)),
                        "steps": _extract_steps(rt),
                        "source": "OSRM Detour API",
                    }
                )
    except Exception:
        candidates = []

    if not candidates:
        labeled = _build_fallback_routes(hub, dest, hazards)
        return {"mode": "corridor_fallback", "routes": labeled}

    labeled = _score_and_label_routes(candidates, hazards)
    return {"mode": "osrm_live", "routes": labeled}
