@echo off
cd /d "%~dp0"
echo Checking Python dependencies...
python -c "import fastapi, uvicorn, pydantic, sklearn, numpy, requests" 2>nul
if errorlevel 1 (
    echo Installing required packages from requirements.txt...
    python -m pip install -r requirements.txt
)
echo Starting ResQ-Mini Disaster Logistics Server...
echo Local Website Link: http://127.0.0.1:8000
start "" http://127.0.0.1:8000
python -m uvicorn main:app --host 127.0.0.1 --port 8000 --reload
pause
