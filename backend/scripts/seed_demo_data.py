"""Load demo data (3 workspaces, 20 users, ~1000 tasks) into DATABASE_URL.

Usage (from the repository root):
    python backend/scripts/seed_demo_data.py [--member-email you@example.com]
"""

import argparse
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.database import SessionLocal  # noqa: E402
from app.demo_seed import DEMO_PASSWORD, DemoDataExists, seed_demo_data  # noqa: E402


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--tasks", type=int, default=1000, help="Number of tasks to generate (default 1000).")
    parser.add_argument("--seed", type=int, default=20261206, help="Random seed for reproducible data.")
    parser.add_argument(
        "--member-email",
        help="Existing account to add as Administrator to every demo workspace.",
    )
    args = parser.parse_args()

    db = SessionLocal()
    try:
        summary = seed_demo_data(db, task_count=args.tasks, seed=args.seed, member_email=args.member_email)
    except DemoDataExists as error:
        print("{} Use a fresh DATABASE_URL to seed again.".format(error), file=sys.stderr)
        return 1
    except ValueError as error:
        print(error, file=sys.stderr)
        return 1
    finally:
        db.close()
    print(json.dumps(summary, indent=2))
    print("Demo users sign in with <first.last>@daymark.example / {}".format(DEMO_PASSWORD))
    return 0


if __name__ == "__main__":
    sys.exit(main())
