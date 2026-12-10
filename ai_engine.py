"""
AI Severity Scoring (scikit-learn RandomForestRegressor) and
Priority-Aware Resource & Vehicle Allocation Optimizer.
"""

import math
from typing import Any, Dict, List
import numpy as np
from sklearn.ensemble import RandomForestRegressor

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


def _encode_features(incident: Dict[str, Any]) -> Dict[str, float]:
    people = float(incident.get("affected_people", 100))
    urgency = float(incident.get("medical_urgency", 5)) * 10.0
    pop_score = min(100.0, (math.log10(max(10.0, people)) / 3.2) * 100.0)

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


def _train_severity_model() -> RandomForestRegressor:
    """
    Trains a lightweight RandomForestRegressor on synthetic disaster triage ground-truth
    so severity scores and feature importances come from a genuine ML ensemble.
    """
    rng = np.random.default_rng(42)
    n_samples = 500
    urgency = rng.uniform(10, 100, n_samples)
    hazard = rng.uniform(40, 98, n_samples)
    population = rng.uniform(25, 100, n_samples)
    road = rng.uniform(15, 98, n_samples)

    X = np.column_stack([urgency, hazard, population, road])
    noise = rng.normal(0, 1.5, n_samples)
    y = np.clip(
        0.38 * urgency + 0.24 * hazard + 0.23 * population + 0.15 * road + noise,
        5.0,
        99.0,
    )

    model = RandomForestRegressor(n_estimators=60, max_depth=8, random_state=42)
    model.fit(X, y)
    return model


SEVERITY_MODEL = _train_severity_model()


def estimate_resource_needs(
    affected_people: int, medical_urgency: int, disaster_type: str = "Flood"
) -> Dict[str, int]:
    """
    Automatically calculates required emergency resources from ground observations
    (affected headcount, medical urgency 1-10, and disaster type) so field staff
    never have to guess supply quantities.
    """
    people = max(1, int(affected_people))
    urgency = max(1, min(10, int(medical_urgency)))

    # Emergency food: 1 ration pack per affected person; water: 3L per person/day
    req_food = max(25, people)
    req_water = max(100, people * 3)

    # Medical kits scale with both headcount and medical urgency
    med_ratio = 0.15 + (urgency * 0.05)  # 0.20 at urgency 1 -> 0.65 at urgency 10
    req_medicines = max(15, round(people * med_ratio))

    # Ambulances scale with critical medical urgency and casualty cluster size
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
            f"Random Forest score {score}/100 ({tier}). "
            f"Strongest model driver is {labels[top_idx]} alongside "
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

        # Allocate ambulances under scarcity
        alloc_amb = min(req_amb, pool_amb)
        pool_amb -= alloc_amb
        amb_deficit = req_amb - alloc_amb

        # Supplies
        alloc_food = min(req_food, pool_food)
        pool_food -= alloc_food
        alloc_meds = min(req_meds, pool_meds)
        pool_meds -= alloc_meds
        alloc_water = min(req_water, pool_water)
        pool_water -= alloc_water

        # Match specialized vehicles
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
