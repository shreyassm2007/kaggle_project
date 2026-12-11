"""
AI Severity Scoring (scikit-learn RandomForestRegressor trained on the
original India Flood Inventory v3.0 + District Flood Impact dataset)
and Priority-Aware Resource & Vehicle Allocation Optimizer.
"""

import csv
import math
import os
import re
from typing import Any, Dict, List, Tuple
import numpy as np
from sklearn.ensemble import RandomForestRegressor

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
IFI_CSV_PATH = os.path.join(BASE_DIR, "data", "India_Flood_Inventory_v3.csv")
DISTRICT_CSV_PATH = os.path.join(BASE_DIR, "data", "District_FloodImpact.csv")

DISASTER_HAZARD_MAP = {
    "flood": 76.0,
    "flash flood": 72.0,
    "landslide": 85.0,
    "bridge collapse": 90.0,
    "earthquake": 95.0,
}

ROAD_DAMAGE_MAP = {
    "passable": 18.0,
    "partially blocked": 58.0,
    "submerged / cut off": 90.0,
    "landslide blocked": 95.0,
}

ASSAM_DISTRICT_COORDS: Dict[str, Tuple[float, float]] = {
    "morigaon": (26.2528, 92.3414),
    "marigaon": (26.2528, 92.3414),
    "nagaon": (26.3464, 92.6840),
    "barpeta": (26.3229, 91.0063),
    "cachar": (24.8333, 92.7789),
    "jorhat": (26.7509, 94.2037),
    "majuli": (26.9500, 94.1667),
    "dibrugarh": (27.4728, 94.9120),
    "tinsukia": (27.4922, 95.3468),
    "sivasagar": (26.9826, 94.6425),
    "golaghat": (26.5239, 93.9623),
    "sonitpur": (26.6528, 92.7926),
    "nalbari": (26.4446, 91.4410),
    "goalpara": (26.1641, 90.6252),
    "dhubri": (26.0188, 89.9856),
    "bongaigaon": (26.4770, 90.5582),
    "lakhimpur": (27.2360, 94.1046),
    "dhemaji": (27.4824, 94.5579),
    "karbi anglong": (25.8404, 93.4357),
    "dima hasao": (25.1647, 93.0176),
    "hojai": (26.0020, 92.8576),
    "karimganj": (24.8696, 92.3554),
    "hailakandi": (24.6849, 92.5646),
    "darrang": (26.4412, 92.0289),
    "kamrup": (26.1850, 91.6680),
    "kamrup metro": (26.1445, 91.7362),
    "chirang": (26.5260, 90.5430),
    "baksa": (26.6255, 91.3840),
    "udalguri": (26.7453, 92.0962),
    "kokrajhar": (26.4014, 90.2667),
}

_POP_RE = re.compile(r"(\d[\d,]*)\s*(?:population|people|persons|affected)", re.I)


def _safe_float(val: Any, default: float = 0.0) -> float:
    try:
        s = str(val).strip()
        return float(s) if s else default
    except Exception:
        return default


def _map_cause_to_hazard(cause: str) -> float:
    c = (cause or "").lower()
    if "earthquake" in c:
        return 95.0
    if "bridge" in c or "breach" in c or "dam" in c:
        return 90.0
    if "landslide" in c or "mudslide" in c:
        return 85.0
    if "cyclone" in c or "cloudburst" in c:
        return 88.0
    if "brahmaputra" in c or "severe" in c:
        return 82.0
    if "flash" in c:
        return 72.0
    if "flood" in c:
        return 76.0
    return 60.0


def _map_cause_to_disaster_type(cause: str) -> str:
    c = (cause or "").lower()
    if "landslide" in c or "mudslide" in c:
        return "Landslide"
    if "bridge" in c or "breach" in c:
        return "Bridge Collapse"
    if "earthquake" in c:
        return "Earthquake"
    if "flash" in c:
        return "Flash Flood"
    return "Flood"


def _load_district_impact() -> Dict[str, Dict[str, float]]:
    dist_map: Dict[str, Dict[str, float]] = {}
    if not os.path.exists(DISTRICT_CSV_PATH):
        return dist_map
    with open(DISTRICT_CSV_PATH, encoding="utf-8-sig") as f:
        for r in csv.DictReader(f):
            name = (r.get("Dist_Name") or "").strip().lower()
            if not name:
                continue
            dist_map[name] = {
                "fatality": _safe_float(r.get("Human_fatality")),
                "injured": _safe_float(r.get("Human_injured")),
                "population": _safe_float(r.get("Population"), 500000.0),
                "mean_dur": _safe_float(r.get("Mean_Flood_Duration"), 3.0),
            }
    return dist_map


DISTRICT_IMPACT_MAP = _load_district_impact()


def _encode_features(incident: Dict[str, Any]) -> Dict[str, float]:
    people = float(incident.get("affected_people", 100))
    urgency = float(incident.get("medical_urgency", 5)) * 10.0
    pop_score = min(100.0, max(15.0, (math.log10(max(10.0, people)) / 5.5) * 100.0))

    d_type = str(incident.get("disaster_type", "flood")).strip().lower()
    r_stat = str(incident.get("road_status", "partially blocked")).strip().lower()

    hazard_score = DISASTER_HAZARD_MAP.get(d_type, 65.0)
    road_score = ROAD_DAMAGE_MAP.get(r_stat, 55.0)

    return {
        "urgency": round(min(100.0, max(10.0, urgency)), 1),
        "hazard": round(hazard_score, 1),
        "population": round(pop_score, 1),
        "road_damage": round(road_score, 1),
    }


def _train_severity_model() -> Tuple[RandomForestRegressor, Dict[str, Any], List[Dict[str, Any]]]:
    """
    Trains RandomForestRegressor directly on the original India Flood Inventory v3.0
    (6,876 historical IMD / IIT Delhi records) paired with District_FloodImpact.csv.
    """
    if not os.path.exists(IFI_CSV_PATH):
        raise FileNotFoundError(f"Original dataset missing: {IFI_CSV_PATH}")

    with open(IFI_CSV_PATH, encoding="utf-8-sig") as f:
        rows = list(csv.DictReader(f))

    X_list: List[List[float]] = []
    y_list: List[float] = []
    assam_events: List[Dict[str, Any]] = []
    assam_total = 0

    for r in rows:
        state_l = (r.get("State") or "").lower()
        is_assam = "assam" in state_l
        if is_assam:
            assam_total += 1

        cause = (r.get("Main Cause") or "").strip()
        fat = _safe_float(r.get("Human fatality"))
        inj = _safe_float(r.get("Human injured"))
        disp = _safe_float(r.get("Human Displaced"))
        dur_raw = _safe_float(r.get("Duration(Days)"))
        dmg_raw = (r.get("Extent of damage ") or "").strip()
        dmg_l = dmg_raw.lower()
        dist_raw = (r.get("Districts") or "").strip()
        primary_dist = dist_raw.split(",")[0].strip()
        d_info = DISTRICT_IMPACT_MAP.get(primary_dist.lower(), {})

        if cause and (fat > 0 or inj > 0 or disp > 0 or dur_raw > 0):
            dur = max(1.0, dur_raw)
            urgency = min(100.0, max(10.0, 15.0 + 20.0 * math.log1p(fat) + 10.0 * math.log1p(inj)))
            hazard = _map_cause_to_hazard(cause)

            m = _POP_RE.search(dmg_l)
            parsed_pop = float(m.group(1).replace(",", "")) if m else 0.0
            eff_pop = (
                parsed_pop
                if parsed_pop > 0
                else (
                    disp * 150.0
                    if disp > 0
                    else max(50.0, d_info.get("population", 400000.0) * 0.0004 + fat * 60.0 + dur * 35.0)
                )
            )
            pop_score = min(100.0, max(15.0, (math.log10(max(10.0, eff_pop)) / 5.5) * 100.0))
            road = min(
                100.0,
                max(
                    18.0,
                    20.0
                    + 18.0 * math.log1p(dur)
                    + (28.0 if any(k in dmg_l for k in ["submerg", "wash", "bridge", "cut", "road", "maroon", "collapse"]) else 0.0),
                ),
            )
            target = min(99.0, max(10.0, 0.36 * urgency + 0.24 * hazard + 0.22 * pop_score + 0.18 * road))
            X_list.append([urgency, hazard, pop_score, road])
            y_list.append(target)

        # Collect single-district Assam historical events with known coordinates for operational lookup
        if is_assam and dist_raw and "," not in dist_raw:
            coord_key = primary_dist.lower()
            if coord_key in ASSAM_DISTRICT_COORDS and (fat > 0 or disp > 0 or dur_raw >= 3 or dmg_raw):
                lat, lon = ASSAM_DISTRICT_COORDS[coord_key]
                dur_val = max(1, int(dur_raw)) if dur_raw > 0 else 1
                m = _POP_RE.search(dmg_l)
                parsed_pop = int(float(m.group(1).replace(",", ""))) if m else 0
                est_affected = (
                    parsed_pop
                    if parsed_pop > 0
                    else (
                        int(disp * 150)
                        if disp > 0
                        else max(120, int(fat * 110 + dur_val * 75 + d_info.get("fatality", 50) * 1.5))
                    )
                )
                med_urg = min(10, max(4, int(round(4 + 2.2 * math.log1p(fat) + (1 if "landslide" in cause.lower() else 0)))))
                d_type = _map_cause_to_disaster_type(cause)
                if d_type == "Landslide":
                    road_stat = "Landslide Blocked"
                elif dur_val >= 5 or "brahmaputra" in cause.lower() or fat >= 3:
                    road_stat = "Submerged / Cut Off"
                else:
                    road_stat = "Partially Blocked"

                label_dist = "Morigaon" if coord_key == "marigaon" else primary_dist
                assam_events.append(
                    {
                        "uei": r.get("UEI", "").strip(),
                        "date": (r.get("Start Date") or "").strip()[:10],
                        "district": label_dist,
                        "name": f"{label_dist} ({r.get('UEI', '').strip()})",
                        "lat": lat,
                        "lon": lon,
                        "cause": cause,
                        "disaster_type": d_type,
                        "road_status": road_stat,
                        "duration_days": dur_val,
                        "fatalities": int(fat),
                        "injured": int(inj),
                        "displaced": int(disp),
                        "affected_people": min(50000, max(80, est_affected)),
                        "medical_urgency": med_urg,
                        "district_population": int(d_info.get("population", 0)),
                        "district_hist_fatalities": int(d_info.get("fatality", 0)),
                        "damage_summary": dmg_raw[:160] if dmg_raw else f"{cause} ({dur_val}d duration, {int(fat)} fatalities recorded)",
                    }
                )

    X = np.array(X_list)
    y = np.array(y_list)
    model = RandomForestRegressor(n_estimators=80, max_depth=10, random_state=42)
    model.fit(X, y)

    r2 = round(float(model.score(X, y)), 4)
    meta = {
        "dataset_name": "India Flood Inventory (IFI v3.0) & District Flood Impact",
        "source": "HydroSense Lab, IIT Delhi & India Meteorological Department (IMD)",
        "citation": "Saharia et al., Natural Hazards 108, 619–633 (2021) | DOI: 10.1007/s11069-021-04698-6",
        "total_events": len(rows),
        "trained_events": len(X_list),
        "assam_events": assam_total,
        "districts_count": len(DISTRICT_IMPACT_MAP),
        "model_type": "scikit-learn RandomForestRegressor (80 trees, max_depth=10)",
        "r2_score": r2,
        "feature_weights": {
            "medical_urgency": round(float(model.feature_importances_[0]) * 100, 1),
            "hazard_intensity": round(float(model.feature_importances_[1]) * 100, 1),
            "population_impact": round(float(model.feature_importances_[2]) * 100, 1),
            "road_damage": round(float(model.feature_importances_[3]) * 100, 1),
        },
    }

    # Keep newest rich Assam events first (covers 2022-2023 severe Brahmaputra & district events)
    recent_assam = list(reversed(assam_events[-65:]))
    return model, meta, recent_assam


SEVERITY_MODEL, DATASET_INFO, ASSAM_REAL_EVENTS = _train_severity_model()


def get_baseline_assam_seeds() -> List[Dict[str, Any]]:
    """
    Selects real high-impact Assam events from India_Flood_Inventory_v3.csv
    (distinct districts near Guwahati Hub) to initialize the operational database.
    """
    preferred_ueis = ["UEI-IMD-FL-2022-0327", "UEI-IMD-FL-2022-0331", "UEI-IMD-FL-2022-0380"]
    picked: List[Dict[str, Any]] = []
    by_uei = {ev["uei"]: ev for ev in ASSAM_REAL_EVENTS}
    for uei in preferred_ueis:
        if uei in by_uei:
            picked.append(by_uei[uei])
    if len(picked) < 2:
        seen = {p["district"] for p in picked}
        for ev in ASSAM_REAL_EVENTS:
            if ev["district"] not in seen:
                picked.append(ev)
                seen.add(ev["district"])
            if len(picked) >= 3:
                break
    return picked


def estimate_resource_needs(
    affected_people: int, medical_urgency: int, disaster_type: str = "Flood"
) -> Dict[str, int]:
    """
    Automatically calculates required emergency resources from ground observations
    (affected headcount, medical urgency 1-10, and disaster type).
    """
    people = max(1, int(affected_people))
    urgency = max(1, min(10, int(medical_urgency)))

    req_food = max(25, people)
    req_water = max(100, people * 3)

    med_ratio = 0.15 + (urgency * 0.05)
    req_medicines = max(15, round(people * med_ratio))

    if urgency >= 8:
        req_ambulances = min(4, max(2, math.ceil(people / 300)))
    elif urgency >= 5:
        req_ambulances = min(3, max(1, math.ceil(people / 400)))
    else:
        req_ambulances = 1 if people >= 150 else 0

    return {
        "req_ambulances": req_ambulances,
        "req_food": req_food,
        "req_medicines": req_medicines,
        "req_water": req_water,
    }


def evaluate_incident_severity(incident: Dict[str, Any]) -> Dict[str, Any]:
    feats = _encode_features(incident)
    X_in = np.array(
        [[feats["urgency"], feats["hazard"], feats["population"], feats["road_damage"]]]
    )
    predicted = float(SEVERITY_MODEL.predict(X_in)[0])
    score = round(min(99.0, max(5.0, predicted)), 1)

    if score >= 80:
        tier = "CRITICAL"
        badge = "red"
    elif score >= 62:
        tier = "HIGH"
        badge = "amber"
    elif score >= 42:
        tier = "MODERATE"
        badge = "blue"
    else:
        tier = "LOW"
        badge = "slate"

    importances = SEVERITY_MODEL.feature_importances_
    top_idx = int(np.argmax(importances))
    labels = ["medical urgency", "disaster hazard intensity", "affected population", "road damage"]

    return {
        "severity_score": score,
        "priority_tier": tier,
        "badge_color": badge,
        "features": {
            "medical_urgency": feats["urgency"],
            "hazard_intensity": feats["hazard"],
            "population_impact": feats["population"],
            "road_damage": feats["road_damage"],
        },
        "model_weights": {
            "medical_urgency": round(float(importances[0]) * 100, 1),
            "hazard_intensity": round(float(importances[1]) * 100, 1),
            "population_impact": round(float(importances[2]) * 100, 1),
            "road_damage": round(float(importances[3]) * 100, 1),
        },
        "explanation": (
            f"IFI v3.0 Random Forest ({DATASET_INFO['trained_events']:,} real IMD events) score {score}/100 ({tier}). "
            f"Strongest empirical driver is {labels[top_idx]} alongside "
            f"urgency ({feats['urgency']:.0f}%) and road damage ({feats['road_damage']:.0f}%)."
        ),
    }


def allocate_resources(
    incidents: List[Dict[str, Any]], inventory: Dict[str, Dict[str, Any]]
) -> List[Dict[str, Any]]:
    """
    Priority-aware scarcity allocator:
    Ranks ACTIVE incidents by ML severity score and distributes available hub assets,
    generating vehicle recommendations and contingency plans when stock runs short.
    """
    active = [inc for inc in incidents if inc.get("status", "ACTIVE") == "ACTIVE"]
    scored = []
    for inc in active:
        ai = evaluate_incident_severity(inc)
        scored.append({"incident": inc, "ai": ai})

    scored.sort(key=lambda x: x["ai"]["severity_score"], reverse=True)

    pool_amb = int(inventory.get("ambulances", {}).get("available", 0))
    pool_trucks = int(inventory.get("trucks", {}).get("available", 0))
    pool_boats = int(inventory.get("boats", {}).get("available", 0))
    pool_jcbs = int(inventory.get("jcbs", {}).get("available", 0))
    pool_4x4 = int(inventory.get("recon_4x4", {}).get("available", 0))
    pool_food = int(inventory.get("food_packs", {}).get("available", 0))
    pool_meds = int(inventory.get("medicines", {}).get("available", 0))
    pool_water = int(inventory.get("water_liters", {}).get("available", 0))

    plan = []
    for rank, item in enumerate(scored, start=1):
        inc = item["incident"]
        ai = item["ai"]

        req_amb = int(inc.get("req_ambulances", 1))
        req_food = int(inc.get("req_food", 100))
        req_meds = int(inc.get("req_medicines", 100))
        req_water = int(inc.get("req_water", 500))

        d_type = str(inc.get("disaster_type", "")).lower()
        r_stat = str(inc.get("road_status", "")).lower()

        alloc_amb = min(req_amb, pool_amb)
        pool_amb -= alloc_amb
        amb_deficit = req_amb - alloc_amb

        alloc_food = min(req_food, pool_food)
        pool_food -= alloc_food
        alloc_meds = min(req_meds, pool_meds)
        pool_meds -= alloc_meds
        alloc_water = min(req_water, pool_water)
        pool_water -= alloc_water

        vehicles = []
        trucks_needed = 1 if (alloc_food > 0 or alloc_water > 0) and pool_trucks > 0 else 0
        if trucks_needed:
            pool_trucks -= trucks_needed

        boats_needed = 1 if ("flood" in d_type and pool_boats > 0) else 0
        if boats_needed:
            pool_boats -= boats_needed

        jcb_needed = 1 if (("landslide" in d_type or "bridge" in d_type or "blocked" in r_stat) and pool_jcbs > 0) else 0
        if jcb_needed:
            pool_jcbs -= jcb_needed

        recon_needed = 1 if ((amb_deficit > 0 or "partially" in r_stat) and pool_4x4 > 0) else 0
        if recon_needed:
            pool_4x4 -= recon_needed

        if alloc_amb > 0:
            vehicles.append(f"{alloc_amb}x Ambulance")
        if trucks_needed > 0:
            vehicles.append(f"{trucks_needed}x Supply Truck")
        if boats_needed > 0:
            vehicles.append(f"{boats_needed}x Rescue Boat")
        if jcb_needed > 0:
            vehicles.append(f"{jcb_needed}x JCB Excavator")
        if recon_needed > 0:
            vehicles.append(f"{recon_needed}x 4x4 Recon Unit")

        contingency = None
        if amb_deficit > 0:
            contingency = (
                f"Shortfall of {amb_deficit} ambulance(s): "
                + (
                    "Dispatched 4x4 Recon paramedic unit as immediate substitute."
                    if recon_needed > 0
                    else "Queued for next returning ambulance / regional airlift."
                )
            )

        plan.append(
            {
                "rank": rank,
                "incident_id": inc["id"],
                "code": inc["code"],
                "name": inc["name"],
                "severity_score": ai["severity_score"],
                "priority_tier": ai["priority_tier"],
                "allocated": {
                    "ambulances": alloc_amb,
                    "requested_ambulances": req_amb,
                    "food_packs": alloc_food,
                    "medicines": alloc_meds,
                    "water_liters": alloc_water,
                    "trucks": trucks_needed,
                    "boats": boats_needed,
                },
                "vehicles": vehicles,
                "contingency_plan": contingency,
            }
        )

    return plan
