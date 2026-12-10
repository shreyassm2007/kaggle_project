@echo off
cd /d "%~dp0"
echo Starting ResQ-Mini Disaster Logistics Server...
echo Open http://127.0.0.1:8000 in your browser.
python -m uvicorn main:app --host 127.0.0.1 --port 8000 --reload
pause
