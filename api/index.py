import os
import sys

# Ensure project root is on sys.path so main.py imports cleanly inside Vercel /api/index.py
ROOT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if ROOT_DIR not in sys.path:
    sys.path.insert(0, ROOT_DIR)

from main import app  # noqa: E402,F401
