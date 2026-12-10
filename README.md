# ResQ-Mini — AI Disaster Logistics & Live Routing (NER)

A streamlined, online-only college mini-project for AI-assisted disaster triage, scarcity-aware resource allocation, and hazard-aware road routing centered on **Assam / North-East India**.

## Features
- **Minimal 2-Role Switch**: `Commander` (Overview + GIS Map, AI Triage & Inventory) and `Field & Driver` (Incident Reporting, Turn-by-Turn Navigation, Roadblock Reporting, Delivery Confirmation).
- **Real ML Scoring (`ai_engine.py`)**: `scikit-learn` `RandomForestRegressor` predicting 0–100 severity scores with explainable feature importance bars.
- **Scarcity Allocation**: Priority-ranks active sectors and distributes limited ambulances, trucks, boats, JCBs, and supplies with automatic contingency notes.
- **Live Online Routing (`routing.py`)**: Queries the OSRM public routing API (`router.project-osrm.org`), detects active roadblocks along corridors, and recalculates safe detours.
- **SQLite Persistence (`database.py`)**: Stores incidents, hub inventory, roadblocks, dispatches, and operation logs in `disaster_mini.db`.

## How to Run
```powershell
cd D:\DisasterLogisticsMini
python -m uvicorn main:app --host 127.0.0.1 --port 8000
```
Then open **http://127.0.0.1:8000** in your browser (or double-click `run.bat`).
