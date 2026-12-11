"""
ResQ-Mini: Online AI Disaster Logistics & Transportation Server (FastAPI + SQLite + scikit-learn + OSRM).
"""

import os
from typing import Dict, Optional
import requests
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from database import (
    HUB_INFO,
    add_log,
    fetch_all_incidents,
    fetch_dispatches,
    fetch_hazards,
    fetch_inventory_dict,
    fetch_logs,
    get_connection,
    init_db,
)
from ai_engine import (
    ASSAM_REAL_EVENTS,
    DATASET_INFO,
    allocate_resources,
    estimate_resource_needs,
    evaluate_incident_severity,
)
from routing import compute_disaster_routes

init_db()

app = FastAPI(
    title="ResQ-Mini Disaster Logistics API",
    description="Online AI Triage, Resource Allocation, and OSRM Hazard-Aware Routing",
    version="1.0.0",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.middleware("http")
async def disable_static_cache(request, call_next):
    response = await call_next(request)
    response.headers["Cache-Control"] = "no-store, no-cache, must-revalidate"
    return response


NER_PLACES = [
    {"display_name": "Guwahati, Kamrup Metro, Assam", "lat": 26.1445, "lon": 91.7362},
    {"display_name": "Dispur, Guwahati, Assam", "lat": 26.1433, "lon": 91.7898},
    {"display_name": "Barpeta, Assam", "lat": 26.3229, "lon": 91.0063},
    {"display_name": "Morigaon, Assam", "lat": 26.2528, "lon": 92.3414},
    {"display_name": "Nagaon, Assam", "lat": 26.3464, "lon": 92.6840},
    {"display_name": "Jorhat, Assam", "lat": 26.7509, "lon": 94.2037},
    {"display_name": "Majuli, Assam", "lat": 26.9500, "lon": 94.1667},
    {"display_name": "Tezpur, Sonitpur, Assam", "lat": 26.6528, "lon": 92.7926},
    {"display_name": "Silchar, Cachar, Assam", "lat": 24.8333, "lon": 92.7789},
    {"display_name": "Dibrugarh, Assam", "lat": 27.4728, "lon": 94.9120},
    {"display_name": "Tinsukia, Assam", "lat": 27.4922, "lon": 95.3468},
    {"display_name": "Sivasagar, Assam", "lat": 26.9826, "lon": 94.6425},
    {"display_name": "Golaghat, Assam", "lat": 26.5239, "lon": 93.9623},
    {"display_name": "Kaziranga, Golaghat, Assam", "lat": 26.5775, "lon": 93.1711},
    {"display_name": "Nalbari, Assam", "lat": 26.4446, "lon": 91.4410},
    {"display_name": "Goalpara, Assam", "lat": 26.1641, "lon": 90.6252},
    {"display_name": "Dhubri, Assam", "lat": 26.0188, "lon": 89.9856},
    {"display_name": "Bongaigaon, Assam", "lat": 26.4770, "lon": 90.5582},
    {"display_name": "North Lakhimpur, Assam", "lat": 27.2360, "lon": 94.1046},
    {"display_name": "Dhemaji, Assam", "lat": 27.4824, "lon": 94.5579},
    {"display_name": "Diphu, Karbi Anglong, Assam", "lat": 25.8404, "lon": 93.4357},
    {"display_name": "Haflong, Dima Hasao, Assam", "lat": 25.1647, "lon": 93.0176},
    {"display_name": "Jagiroad, Morigaon, Assam", "lat": 26.1205, "lon": 92.1920},
    {"display_name": "Hojai, Assam", "lat": 26.0020, "lon": 92.8576},
    {"display_name": "Karimganj, Assam", "lat": 24.8696, "lon": 92.3554},
    {"display_name": "Shillong, Meghalaya", "lat": 25.5788, "lon": 91.8933},
    {"display_name": "Itanagar, Arunachal Pradesh", "lat": 27.0844, "lon": 93.6053},
    {"display_name": "Kohima, Nagaland", "lat": 25.6751, "lon": 94.1086},
    {"display_name": "Imphal, Manipur", "lat": 24.8170, "lon": 93.9368},
]


class IncidentCreate(BaseModel):
    name: str = Field(..., min_length=2)
    lat: float
    lon: float
    disaster_type: str = "Flood"
    road_status: str = "Partially Blocked"
    affected_people: int = Field(..., ge=1)
    medical_urgency: int = Field(..., ge=1, le=10)
    req_ambulances: Optional[int] = Field(default=None, ge=0)
    req_food: Optional[int] = Field(default=None, ge=0)
    req_medicines: Optional[int] = Field(default=None, ge=0)
    req_water: Optional[int] = Field(default=None, ge=0)


class HazardCreate(BaseModel):
    name: str = Field(..., min_length=2)
    lat: float
    lon: float
    hazard_type: str = "Landslide / Roadblock"


class DispatchCreate(BaseModel):
    incident_id: int
    route_name: str = "Recommended Corridor"
    distance_km: float = 40.0
    eta_min: int = 55


class CommanderLogin(BaseModel):
    username: str
    password: str


@app.post("/api/commander/login")
def commander_login(payload: CommanderLogin):
    if payload.username.strip().lower() == "commander" and payload.password == "123":
        return {"status": "OK", "username": "commander"}
    raise HTTPException(status_code=401, detail="Invalid commander username or password")


@app.get("/api/state")
def get_state():
    conn = get_connection()
    try:
        inventory = fetch_inventory_dict(conn)
        incidents = fetch_all_incidents(conn)
        hazards = fetch_hazards(conn)
        dispatches = fetch_dispatches(conn)
        logs = fetch_logs(conn)

        enriched_incidents = []
        for inc in incidents:
            item = dict(inc)
            item["ai"] = evaluate_incident_severity(inc)
            enriched_incidents.append(item)

        enriched_incidents.sort(
            key=lambda x: (0 if x["status"] == "ACTIVE" else 1, -x["ai"]["severity_score"])
        )

        allocations = allocate_resources(incidents, inventory)

        # Compute live routes to the top active incident (if any)
        active_top = next((i for i in enriched_incidents if i["status"] == "ACTIVE"), None)
        route_bundle = (
            compute_disaster_routes(HUB_INFO, active_top, hazards)
            if active_top
            else {"mode": "none", "routes": []}
        )

        return {
            "hub": HUB_INFO,
            "inventory": inventory,
            "incidents": enriched_incidents,
            "allocations": allocations,
            "hazards": hazards,
            "dispatches": dispatches,
            "logs": logs,
            "active_routes": route_bundle,
            "dataset_info": DATASET_INFO,
            "assam_events": ASSAM_REAL_EVENTS,
        }
    finally:
        conn.close()


@app.get("/api/geocode")
def geocode_place(q: str):
    """Instant built-in NER places + live OpenStreetMap Nominatim lookup."""
    query = q.strip().lower()
    if len(query) < 2:
        return {"results": []}

    matches = [p for p in NER_PLACES if query in p["display_name"].lower()]
    if matches:
        return {"results": matches[:6]}

    try:
        resp = requests.get(
            "https://nominatim.openstreetmap.org/search",
            params={"q": f"{q.strip()}, India", "format": "json", "limit": 5},
            headers={"User-Agent": "ResQ-Mini-Disaster-App/1.0"},
            timeout=5,
        )
        resp.raise_for_status()
        items = resp.json()
        return {
            "results": [
                {
                    "display_name": it.get("display_name", q.strip()),
                    "lat": round(float(it["lat"]), 4),
                    "lon": round(float(it["lon"]), 4),
                }
                for it in items
            ]
        }
    except Exception:
        return {"results": []}


@app.get("/api/reverse-geocode")
def reverse_geocode(lat: float, lon: float):
    """Finds nearest place/road name from live GPS coordinates for passing-by reporters."""
    try:
        resp = requests.get(
            "https://nominatim.openstreetmap.org/reverse",
            params={"lat": lat, "lon": lon, "format": "json"},
            headers={"User-Agent": "ResQ-Mini-Disaster-App/1.0"},
            timeout=5,
        )
        resp.raise_for_status()
        data = resp.json()
        addr = data.get("address", {})
        short = (
            addr.get("road")
            or addr.get("village")
            or addr.get("town")
            or addr.get("city")
            or addr.get("county")
            or data.get("display_name", "").split(",")[0]
            or f"Spot ({lat:.4f}, {lon:.4f})"
        )
        return {"name": short, "display_name": data.get("display_name", short)}
    except Exception:
        # Fallback to nearest built-in NER place if offline/rate-limited
        best = min(
            NER_PLACES,
            key=lambda p: (p["lat"] - lat) ** 2 + (p["lon"] - lon) ** 2,
        )
        return {"name": best["display_name"].split(",")[0], "display_name": best["display_name"]}


@app.post("/api/incidents")
def create_incident(payload: IncidentCreate):
    conn = get_connection()
    try:
        count = conn.execute("SELECT COUNT(*) FROM incidents").fetchone()[0]
        code = f"INC-{count + 1:02d}"
        from database import _now_str

        est = estimate_resource_needs(
            payload.affected_people, payload.medical_urgency, payload.disaster_type
        )
        req_amb = payload.req_ambulances if payload.req_ambulances is not None else est["req_ambulances"]
        req_food = payload.req_food if payload.req_food is not None else est["req_food"]
        req_meds = payload.req_medicines if payload.req_medicines is not None else est["req_medicines"]
        req_water = payload.req_water if payload.req_water is not None else est["req_water"]

        cur = conn.cursor()
        cur.execute(
            """
            INSERT INTO incidents (
                code, name, lat, lon, disaster_type, road_status,
                affected_people, medical_urgency, req_ambulances,
                req_food, req_medicines, req_water, status, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', ?)
            """,
            (
                code,
                payload.name,
                payload.lat,
                payload.lon,
                payload.disaster_type,
                payload.road_status,
                payload.affected_people,
                payload.medical_urgency,
                req_amb,
                req_food,
                req_meds,
                req_water,
                _now_str(),
            ),
        )
        new_id = cur.lastrowid
        ai = evaluate_incident_severity(payload.model_dump())
        add_log(
            conn,
            f"Field Report {code} ({payload.name}) ingested — AI Severity: {ai['severity_score']}/100 ({ai['priority_tier']}). Auto-estimated need: {req_amb} amb, {req_food} food.",
        )
        conn.commit()
        return {
            "status": "SUCCESS",
            "id": new_id,
            "code": code,
            "ai": ai,
            "estimated_needs": {
                "ambulances": req_amb,
                "food_packs": req_food,
                "medicines": req_meds,
                "water_liters": req_water,
            },
        }
    finally:
        conn.close()


@app.post("/api/incidents/{incident_id}/resolve")
def resolve_incident(incident_id: int):
    conn = get_connection()
    try:
        row = conn.execute("SELECT * FROM incidents WHERE id = ?", (incident_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Incident not found")
        conn.execute("UPDATE incidents SET status = 'RESOLVED' WHERE id = ?", (incident_id,))
        add_log(conn, f"Incident {row['code']} ({row['name']}) marked RESOLVED.")
        conn.commit()
        return {"status": "SUCCESS"}
    finally:
        conn.close()


@app.post("/api/inventory")
def update_inventory(updates: Dict[str, int]):
    conn = get_connection()
    try:
        for key, new_total in updates.items():
            val = max(0, int(new_total))
            conn.execute(
                "UPDATE inventory SET total = ?, available = ? WHERE item_key = ?",
                (val, val, key),
            )
        add_log(conn, "Hub inventory stock levels updated; AI allocation recalculated.")
        conn.commit()
        return {"status": "SUCCESS"}
    finally:
        conn.close()


@app.post("/api/hazards")
def report_hazard(payload: HazardCreate):
    conn = get_connection()
    try:
        from database import _now_str

        cur = conn.cursor()
        cur.execute(
            "INSERT INTO hazards (name, lat, lon, hazard_type, active, created_at) VALUES (?, ?, ?, ?, 1, ?)",
            (payload.name, payload.lat, payload.lon, payload.hazard_type, _now_str()),
        )
        add_log(conn, f"HAZARD ALERT: {payload.hazard_type} reported at {payload.name}. Routes recalculated.")
        conn.commit()
        return {"status": "SUCCESS", "id": cur.lastrowid}
    finally:
        conn.close()


@app.post("/api/hazards/{hazard_id}/clear")
def clear_hazard(hazard_id: int):
    conn = get_connection()
    try:
        row = conn.execute("SELECT * FROM hazards WHERE id = ?", (hazard_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Hazard not found")
        conn.execute("UPDATE hazards SET active = 0 WHERE id = ?", (hazard_id,))
        add_log(conn, f"Roadblock cleared: {row['name']}. Corridor reopened.")
        conn.commit()
        return {"status": "SUCCESS"}
    finally:
        conn.close()


@app.get("/api/route/{incident_id}")
def get_route_for_incident(incident_id: int):
    conn = get_connection()
    try:
        inc = conn.execute("SELECT * FROM incidents WHERE id = ?", (incident_id,)).fetchone()
        if not inc:
            raise HTTPException(status_code=404, detail="Incident not found")
        hazards = fetch_hazards(conn)
        return compute_disaster_routes(HUB_INFO, dict(inc), hazards)
    finally:
        conn.close()


@app.post("/api/dispatches")
def dispatch_fleet(payload: DispatchCreate):
    conn = get_connection()
    try:
        from database import _now_str

        inventory = fetch_inventory_dict(conn)
        incidents = fetch_all_incidents(conn)
        plan = allocate_resources(incidents, inventory)
        match = next((p for p in plan if p["incident_id"] == payload.incident_id), None)
        if not match:
            raise HTTPException(status_code=404, detail="Active incident not found in allocation plan")

        alloc = match["allocated"]
        amb_used = alloc["ambulances"]
        trucks_used = alloc["trucks"]
        boats_used = alloc["boats"]

        # Deduct allocated items from available inventory
        deductions = {
            "ambulances": amb_used,
            "trucks": trucks_used,
            "boats": boats_used,
            "food_packs": alloc["food_packs"],
            "medicines": alloc["medicines"],
            "water_liters": alloc["water_liters"],
        }
        for key, qty in deductions.items():
            if qty > 0:
                conn.execute(
                    "UPDATE inventory SET available = MAX(0, available - ?) WHERE item_key = ?",
                    (qty, key),
                )

        summary = ", ".join(match["vehicles"]) if match["vehicles"] else "Support Standby"
        cur = conn.cursor()
        cur.execute(
            """
            INSERT INTO dispatches (
                incident_id, incident_name, vehicle_summary,
                ambulances_used, trucks_used, boats_used,
                route_name, distance_km, eta_min, status, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'EN_ROUTE', ?)
            """,
            (
                payload.incident_id,
                match["name"],
                summary,
                amb_used,
                trucks_used,
                boats_used,
                payload.route_name,
                payload.distance_km,
                payload.eta_min,
                _now_str(),
            ),
        )
        add_log(conn, f"Dispatched [{summary}] to {match['name']} via {payload.route_name}.")
        conn.commit()
        return {"status": "SUCCESS", "dispatch_id": cur.lastrowid}
    finally:
        conn.close()


@app.post("/api/dispatches/{dispatch_id}/complete")
def complete_dispatch(dispatch_id: int):
    conn = get_connection()
    try:
        row = conn.execute("SELECT * FROM dispatches WHERE id = ?", (dispatch_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Dispatch not found")
        if row["status"] == "DELIVERED":
            return {"status": "ALREADY_DELIVERED"}

        conn.execute("UPDATE dispatches SET status = 'DELIVERED' WHERE id = ?", (dispatch_id,))

        # Return reusable vehicles to hub pool
        for key, col in [
            ("ambulances", "ambulances_used"),
            ("trucks", "trucks_used"),
            ("boats", "boats_used"),
        ]:
            returned = int(row[col])
            if returned > 0:
                conn.execute(
                    "UPDATE inventory SET available = MIN(total, available + ?) WHERE item_key = ?",
                    (returned, key),
                )

        add_log(conn, f"Delivery confirmed at {row['incident_name']}. Vehicles returning to Hub.")
        conn.commit()
        return {"status": "SUCCESS"}
    finally:
        conn.close()


@app.post("/api/reset")
def reset_all():
    init_db(force_reset=True)
    return {"status": "RESET_SUCCESS"}


STATIC_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "static")
app.mount("/", StaticFiles(directory=STATIC_DIR, html=True), name="static")

if __name__ == "__main__":
    import uvicorn

    uvicorn.run("main:app", host="127.0.0.1", port=8000, reload=True)
