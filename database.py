"""
SQLite persistence layer for ResQ-Mini, seeded from real Assam records in the
India Flood Inventory (IFI v3.0) + District Flood Impact dataset.
"""

import os
import sqlite3
from datetime import datetime
from typing import Any, Dict, List

from ai_engine import estimate_resource_needs, get_baseline_assam_seeds

DB_PATH = (
    "/tmp/disaster_mini.db"
    if os.environ.get("VERCEL")
    else os.path.join(os.path.dirname(os.path.abspath(__file__)), "disaster_mini.db")
)

HUB_INFO = {
    "id": "HUB-NER-01",
    "name": "Guwahati Central Relief Hub (Assam, NER)",
    "lat": 26.1445,
    "lon": 91.7362,
    "region": "North-East India (Assam)",
}

SEED_INVENTORY = [
    ("ambulances", "Emergency Ambulances", "units", 3, 2),
    ("trucks", "Heavy Supply Trucks", "trucks", 5, 4),
    ("boats", "Inflatable Rescue Boats", "boats", 3, 3),
    ("jcbs", "JCBs / Excavators", "units", 2, 2),
    ("recon_4x4", "4x4 Recon Vehicles", "units", 4, 4),
    ("food_packs", "Food Ration Packs", "packs", 1200, 1200),
    ("medicines", "Medical Trauma Kits", "kits", 800, 800),
    ("water_liters", "Clean Drinking Water", "liters", 5000, 5000),
]


def _build_real_seed_incidents() -> List[Dict[str, Any]]:
    real_events = get_baseline_assam_seeds()
    seeds: List[Dict[str, Any]] = []
    for idx, ev in enumerate(real_events, start=1):
        est = estimate_resource_needs(
            ev["affected_people"], ev["medical_urgency"], ev["disaster_type"]
        )
        seeds.append(
            {
                "code": f"IFI-{idx:02d}",
                "name": f"{ev['district']} Flood Sector ({ev['uei']})",
                "lat": ev["lat"],
                "lon": ev["lon"],
                "disaster_type": ev["disaster_type"],
                "road_status": ev["road_status"],
                "affected_people": ev["affected_people"],
                "medical_urgency": ev["medical_urgency"],
                "req_ambulances": est["req_ambulances"],
                "req_food": est["req_food"],
                "req_medicines": est["req_medicines"],
                "req_water": est["req_water"],
                "status": "ACTIVE",
            }
        )
    return seeds


SEED_HAZARDS = [
    {
        "name": "NH-27 Jagiroad–Nagaon Corridor (UEI-IMD-FL-2022-0084)",
        "lat": 26.1205,
        "lon": 92.1920,
        "hazard_type": "Heavy Rains, Floods & Landslide (IFI v3.0)",
        "active": 1,
    }
]


def get_connection() -> sqlite3.Connection:
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    return conn


def _now_str() -> str:
    return datetime.now().strftime("%H:%M:%S")


def init_db(force_reset: bool = False) -> None:
    conn = get_connection()
    cur = conn.cursor()

    if force_reset:
        cur.executescript(
            """
            DROP TABLE IF EXISTS inventory;
            DROP TABLE IF EXISTS incidents;
            DROP TABLE IF EXISTS hazards;
            DROP TABLE IF EXISTS dispatches;
            DROP TABLE IF EXISTS activity_logs;
            """
        )

    cur.executescript(
        """
        CREATE TABLE IF NOT EXISTS inventory (
            item_key TEXT PRIMARY KEY,
            label TEXT NOT NULL,
            unit TEXT NOT NULL,
            total INTEGER NOT NULL,
            available INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS incidents (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            code TEXT NOT NULL,
            name TEXT NOT NULL,
            lat REAL NOT NULL,
            lon REAL NOT NULL,
            disaster_type TEXT NOT NULL,
            road_status TEXT NOT NULL,
            affected_people INTEGER NOT NULL,
            medical_urgency INTEGER NOT NULL,
            req_ambulances INTEGER NOT NULL,
            req_food INTEGER NOT NULL,
            req_medicines INTEGER NOT NULL,
            req_water INTEGER NOT NULL,
            status TEXT NOT NULL DEFAULT 'ACTIVE',
            created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS hazards (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL,
            lat REAL NOT NULL,
            lon REAL NOT NULL,
            hazard_type TEXT NOT NULL,
            active INTEGER NOT NULL DEFAULT 1,
            created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS dispatches (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            incident_id INTEGER NOT NULL,
            incident_name TEXT NOT NULL,
            vehicle_summary TEXT NOT NULL,
            ambulances_used INTEGER NOT NULL DEFAULT 0,
            trucks_used INTEGER NOT NULL DEFAULT 0,
            boats_used INTEGER NOT NULL DEFAULT 0,
            route_name TEXT NOT NULL,
            distance_km REAL NOT NULL,
            eta_min INTEGER NOT NULL,
            status TEXT NOT NULL DEFAULT 'EN_ROUTE',
            created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS activity_logs (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            timestamp TEXT NOT NULL,
            message TEXT NOT NULL
        );
        """
    )

    count = cur.execute("SELECT COUNT(*) FROM inventory").fetchone()[0]
    if count == 0:
        cur.executemany(
            "INSERT INTO inventory (item_key, label, unit, total, available) VALUES (?, ?, ?, ?, ?)",
            SEED_INVENTORY,
        )

        now = _now_str()
        seed_incidents = _build_real_seed_incidents()
        for inc in seed_incidents:
            cur.execute(
                """
                INSERT INTO incidents (
                    code, name, lat, lon, disaster_type, road_status,
                    affected_people, medical_urgency, req_ambulances,
                    req_food, req_medicines, req_water, status, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    inc["code"],
                    inc["name"],
                    inc["lat"],
                    inc["lon"],
                    inc["disaster_type"],
                    inc["road_status"],
                    inc["affected_people"],
                    inc["medical_urgency"],
                    inc["req_ambulances"],
                    inc["req_food"],
                    inc["req_medicines"],
                    inc["req_water"],
                    inc["status"],
                    now,
                ),
            )

        for haz in SEED_HAZARDS:
            cur.execute(
                "INSERT INTO hazards (name, lat, lon, hazard_type, active, created_at) VALUES (?, ?, ?, ?, ?, ?)",
                (haz["name"], haz["lat"], haz["lon"], haz["hazard_type"], haz["active"], now),
            )

        first_name = seed_incidents[0]["name"] if seed_incidents else "Assam Flood Sector"
        cur.execute(
            """
            INSERT INTO dispatches (
                incident_id, incident_name, vehicle_summary,
                ambulances_used, trucks_used, boats_used,
                route_name, distance_km, eta_min, status, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                1,
                first_name,
                "1x Ambulance, 1x Heavy Supply Truck",
                1,
                1,
                0,
                "Primary Highway Corridor",
                124.0,
                165,
                "EN_ROUTE",
                now,
            ),
        )

        cur.execute(
            "INSERT INTO activity_logs (timestamp, message) VALUES (?, ?)",
            (now, "Initialized Guwahati Central Hub with India Flood Inventory v3.0 (IMD / IIT Delhi) Assam records."),
        )
        cur.execute(
            "INSERT INTO activity_logs (timestamp, message) VALUES (?, ?)",
            (now, f"Active dispatch EN_ROUTE to {first_name} (1x Ambulance, 1x Truck)."),
        )

    conn.commit()
    conn.close()


def add_log(conn: sqlite3.Connection, message: str) -> None:
    conn.execute(
        "INSERT INTO activity_logs (timestamp, message) VALUES (?, ?)",
        (_now_str(), message),
    )


def fetch_inventory_dict(conn: sqlite3.Connection) -> Dict[str, Dict[str, Any]]:
    rows = conn.execute("SELECT * FROM inventory").fetchall()
    return {row["item_key"]: dict(row) for row in rows}


def fetch_all_incidents(conn: sqlite3.Connection) -> List[Dict[str, Any]]:
    rows = conn.execute("SELECT * FROM incidents ORDER BY id DESC").fetchall()
    return [dict(r) for r in rows]


def fetch_hazards(conn: sqlite3.Connection) -> List[Dict[str, Any]]:
    rows = conn.execute("SELECT * FROM hazards ORDER BY id DESC").fetchall()
    return [dict(r) for r in rows]


def fetch_dispatches(conn: sqlite3.Connection) -> List[Dict[str, Any]]:
    rows = conn.execute("SELECT * FROM dispatches ORDER BY id DESC").fetchall()
    return [dict(r) for r in rows]


def fetch_logs(conn: sqlite3.Connection, limit: int = 25) -> List[Dict[str, Any]]:
    rows = conn.execute(
        "SELECT * FROM activity_logs ORDER BY id DESC LIMIT ?", (limit,)
    ).fetchall()
    return [dict(r) for r in rows]
