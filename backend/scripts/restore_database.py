import argparse
import os
import sqlite3
import subprocess
from pathlib import Path

from sqlalchemy.engine import make_url


def restore_sqlite(url, backup_path):
    target_path = Path(url.database).resolve()
    target_path.parent.mkdir(parents=True, exist_ok=True)
    with sqlite3.connect(str(backup_path)) as source, sqlite3.connect(
        str(target_path)
    ) as target:
        source.backup(target)


def restore_postgresql(url, backup_path):
    environment = os.environ.copy()
    if url.password:
        environment["PGPASSWORD"] = url.password
    connection_url = url.set(drivername="postgresql").render_as_string(
        hide_password=True
    )
    subprocess.run(
        [
            "pg_restore",
            "--clean",
            "--if-exists",
            "--no-owner",
            "--single-transaction",
            "--dbname",
            connection_url,
            str(backup_path),
        ],
        check=True,
        env=environment,
    )


def main():
    parser = argparse.ArgumentParser(
        description="Replace the configured database with a selected backup."
    )
    parser.add_argument("--backup", required=True, type=Path)
    parser.add_argument(
        "--confirm-overwrite",
        action="store_true",
        help="Required because restoring overwrites current database contents.",
    )
    args = parser.parse_args()
    if not args.confirm_overwrite:
        parser.error("Pass --confirm-overwrite after verifying the backup and target.")
    backup_path = args.backup.resolve()
    if not backup_path.is_file():
        parser.error("Backup file does not exist.")
    url = make_url(os.getenv("DATABASE_URL", "sqlite:///./backend/tasks.db"))
    if url.get_backend_name() == "sqlite":
        restore_sqlite(url, backup_path)
    elif url.get_backend_name() == "postgresql":
        restore_postgresql(url, backup_path)
    else:
        raise RuntimeError(
            "Restore is not implemented for database dialect '{}'.".format(
                url.get_backend_name()
            )
        )
    print("Database restored from: {}".format(backup_path))


if __name__ == "__main__":
    main()
