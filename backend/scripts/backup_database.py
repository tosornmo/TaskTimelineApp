import os
import sqlite3
import subprocess
from datetime import datetime, timedelta, timezone
from pathlib import Path

from sqlalchemy.engine import make_url


DATABASE_URL = os.getenv("DATABASE_URL", "sqlite:///./backend/tasks.db")
BACKUP_DIRECTORY = Path(os.getenv("BACKUP_DIRECTORY", "./backups")).resolve()
RETENTION_DAYS = int(os.getenv("BACKUP_RETENTION_DAYS", "30"))


def backup_sqlite(url, backup_path):
    source_path = Path(url.database).resolve()
    if not source_path.is_file():
        raise FileNotFoundError("SQLite database does not exist: {}".format(source_path))
    with sqlite3.connect(str(source_path)) as source, sqlite3.connect(
        str(backup_path)
    ) as target:
        source.backup(target)


def backup_postgresql(url, backup_path):
    environment = os.environ.copy()
    if url.password:
        environment["PGPASSWORD"] = url.password
    connection_url = url.set(drivername="postgresql").render_as_string(
        hide_password=True
    )
    subprocess.run(
        [
            "pg_dump",
            "--format=custom",
            "--no-owner",
            "--file",
            str(backup_path),
            "--dbname",
            connection_url,
        ],
        check=True,
        env=environment,
    )


def prune_backups(now):
    expiry = now - timedelta(days=RETENTION_DAYS)
    for candidate in BACKUP_DIRECTORY.glob("tasktimeline-*"):
        if candidate.is_file() and datetime.fromtimestamp(
            candidate.stat().st_mtime, timezone.utc
        ) < expiry:
            candidate.unlink()


def main():
    if RETENTION_DAYS < 1:
        raise ValueError("BACKUP_RETENTION_DAYS must be at least one.")
    BACKUP_DIRECTORY.mkdir(parents=True, exist_ok=True)
    now = datetime.now(timezone.utc)
    suffix = now.strftime("%Y%m%dT%H%M%SZ")
    url = make_url(DATABASE_URL)
    extension = "sqlite3" if url.get_backend_name() == "sqlite" else "dump"
    backup_path = BACKUP_DIRECTORY / "tasktimeline-{}.{}".format(suffix, extension)
    if url.get_backend_name() == "sqlite":
        backup_sqlite(url, backup_path)
    elif url.get_backend_name() == "postgresql":
        backup_postgresql(url, backup_path)
    else:
        raise RuntimeError(
            "Backups are not implemented for database dialect '{}'.".format(
                url.get_backend_name()
            )
        )
    prune_backups(now)
    print("Database backup created: {}".format(backup_path))


if __name__ == "__main__":
    main()
