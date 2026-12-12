"""Start an isolated Daymark API for end-to-end tests.

Creates a fresh SQLite database, loads the standard demo data (the same data as
``backend/scripts/seed_demo_data.py``) and serves the API. The developer database
is never touched.

Usage (from the repository root, with the virtual environment active):
    python e2e/start_api.py [--port 8100]
"""

import argparse
import os
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DATA_DIR = ROOT / "e2e" / ".data"
DATABASE_PATH = DATA_DIR / "daymark-e2e.db"


def database_name(value):
    if not re.fullmatch(r"daymark-(?:e2e|(?:zap|perf)-[0-9a-f]{32})\.db", value):
        raise argparse.ArgumentTypeError("Database name must be daymark-e2e.db or daymark-<zap|perf>-<32 hex digits>.db")
    return value


def reset_database(path):
    path.parent.mkdir(parents=True, exist_ok=True)
    for suffix in ("", "-journal", "-wal", "-shm"):
        path.with_name(path.name + suffix).unlink(missing_ok=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8100)
    parser.add_argument("--database-name", type=database_name, default=DATABASE_PATH.name)
    args = parser.parse_args()

    database_path = DATA_DIR / args.database_name
    reset_database(database_path)
    # Must be set before the app modules are imported: they read it at import time.
    os.environ["DATABASE_URL"] = "sqlite:///{}".format(database_path.as_posix())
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
