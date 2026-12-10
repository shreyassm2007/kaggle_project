"""
SQLite persistence layer for ResQ-Mini (Disaster Logistics & Transportation Mini Project).
"""

import os
import sqlite3
from datetime import datetime
from typing import Any, Dict, List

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

SEED_INCIDENTS = [
    {
        "code": "INC-01",
        "name": "Morigaon Flood Sector",
        "lat": 26.2528,
        "lon": 92.3414,
        "disaster_type": "Flood",
        "road_status": "Submerged / Cut Off",
        "affected_people": 620,
        "medical_urgency": 9,
        "req_ambulances": 2,
        "req_food": 350,
        "req_medicines": 250,
        "req_water": 1800,
        "status": "ACTIVE",
    },
    {
        "code": "INC-02",
        "name": "Nagaon Lowland Ward",
        "lat": 26.3464,
        "lon": 92.6840,
        "disaster_type": "Flash Flood",
        "road_status": "Partially Blocked",
        "affected_people": 310,
        "medical_urgency": 6,
        "req_ambulances": 2,
        "req_food": 200,
        "req_medicines": 150,
        "req_water": 1200,
        "status": "ACTIVE",
    },
]

SEED_HAZARDS = [
    {
        "name": "NH-27 Jagiroad Waterlogging & Debris",
        "lat": 26.1205,
        "lon": 92.1920,
        "hazard_type": "Landslide / Flood Cut",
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
        for inc in SEED_INCIDENTS:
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
                "Morigaon Flood Sector",
                "1x Ambulance, 1x Heavy Supply Truck",
                1,
                1,
                0,
                "Primary Highway Corridor",
                68.4,
                95,
                "EN_ROUTE",
                now,
            ),
        )

        cur.execute(
            "INSERT INTO activity_logs (timestamp, message) VALUES (?, ?)",
            (now, "Guwahati Central Relief Hub initialized with live Assam sector telemetry."),
        )
        cur.execute(
            "INSERT INTO activity_logs (timestamp, message) VALUES (?, ?)",
            (now, "Active dispatch EN_ROUTE to Morigaon Flood Sector (1x Ambulance, 1x Truck)."),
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
