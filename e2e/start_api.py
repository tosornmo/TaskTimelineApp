"""Start an isolated Daymark API for end-to-end tests.

Creates a fresh SQLite database, loads the standard demo data (the same data as
``backend/scripts/seed_demo_data.py``) and serves the API. The developer database
is never touched.

Usage (from the repository root, with the virtual environment active):
    python e2e/start_api.py [--port 8100]
"""

import argparse
import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DATA_DIR = ROOT / "e2e" / ".data"
DATABASE_PATH = DATA_DIR / "daymark-e2e.db"


def reset_database():
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    for path in DATA_DIR.glob("daymark-e2e.db*"):
        path.unlink()


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8100)
    args = parser.parse_args()

    reset_database()
    # Must be set before the app modules are imported: they read it at import time.
    os.environ["DATABASE_URL"] = "sqlite:///{}".format(DATABASE_PATH.as_posix())
    os.environ.setdefault("APP_SECRET_KEY", "e2e-only-secret-key-not-for-production")
    os.chdir(ROOT)
    sys.path.insert(0, str(ROOT / "backend"))

    import uvicorn
    from app.database import SessionLocal
    from app.demo_seed import seed_demo_data
    from app.main import app  # importing runs the database migrations

    db = SessionLocal()
    try:
        summary = seed_demo_data(db)
    finally:
        db.close()
    print("E2E demo data loaded: {}".format(summary), flush=True)

    uvicorn.run(app, host=args.host, port=args.port, log_level="warning")


if __name__ == "__main__":
    main()
