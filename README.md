# ResQ-Mini — AI Disaster Logistics & Live Routing (NER)

A streamlined, online-only college mini-project for AI-assisted disaster triage, scarcity-aware resource allocation, and hazard-aware road routing centered on **Assam / North-East India**.

## Website Links
- **Live GitHub Pages Site**: https://shreyassm2007.github.io/kaggle_project/
- **Local Website Link**: http://127.0.0.1:8000

## Features
- **Minimal 2-Role Switch**: `Commander` (Overview + GIS Map, AI Triage & Inventory; demo login `commander` / `123`) and `Field & Driver` (Incident Reporting, Turn-by-Turn Navigation, Roadblock Reporting, Delivery Confirmation).
- **Real ML Scoring (`ai_engine.py`)**: `scikit-learn` `RandomForestRegressor` trained directly on **6,827 historical records** from the **India Flood Inventory (IFI v3.0)** and **District Flood Impact** datasets (`data/India_Flood_Inventory_v3.csv`, `data/District_FloodImpact.csv`) compiled by HydroSense Lab (IIT Delhi) & India Meteorological Department (IMD), 1967–2023.
- **Real Assam Baseline (`database.py`)**: Seeds active sectors, roadblock hazards, and an interactive real-event loader directly from authentic Assam IMD/IFI records (`UEI-IMD-FL-*`).
- **Scarcity Allocation**: Priority-ranks active sectors and distributes limited ambulances, trucks, boats, JCBs, and supplies with automatic contingency notes.
- **Live Online Routing (`routing.py`)**: Queries the OSRM public routing API (`router.project-osrm.org`), detects active roadblocks along corridors, and recalculates safe detours.
- **SQLite Persistence (`database.py`)**: Stores incidents, hub inventory, roadblocks, dispatches, and operation logs in `disaster_mini.db` (with a browser `localStorage` fallback in `static/static-backend.js` when hosted statically on GitHub Pages).

## Online Resources Used
- **OSRM Public Routing API** (`router.project-osrm.org`) — live driving routes, ETAs, and turn-by-turn steps
- **OpenStreetMap & Nominatim** (`tile.openstreetmap.org`, `nominatim.openstreetmap.org`) — map tiles and place geocoding
- **Frontend CDNs**: Tailwind CSS, Leaflet.js, Font Awesome, and Google Fonts (`Plus Jakarta Sans`, `JetBrains Mono`)

## How to Run Locally
```powershell
python -m pip install -r requirements.txt
python -m uvicorn main:app --host 127.0.0.1 --port 8000
```
Then open **http://127.0.0.1:8000** in your browser (or double-click `run.bat`).
