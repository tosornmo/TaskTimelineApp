import argparse

import pytest

from e2e.start_api import database_name, reset_database


def test_security_database_name_cannot_target_other_files():
    assert database_name("daymark-zap-" + "a" * 32 + ".db").endswith(".db")
    assert database_name("daymark-perf-" + "b" * 32 + ".db").endswith(".db")
    for value in ("../daymark-e2e.db", "daymark-zap-other.db", "tasks.db"):
        with pytest.raises(argparse.ArgumentTypeError):
            database_name(value)


def test_reset_only_removes_the_selected_database_and_sqlite_sidecars(tmp_path):
    database = tmp_path / ("daymark-zap-" + "a" * 32 + ".db")
    untouched = tmp_path / "daymark-e2e.db"
    similarly_named = tmp_path / (database.name + ".backup")
    for path in (database, database.with_name(database.name + "-wal"), untouched, similarly_named):
        path.write_text("test")

    reset_database(database)

    assert not database.exists()
    assert not database.with_name(database.name + "-wal").exists()
    assert untouched.read_text() == "test"
    assert similarly_named.read_text() == "test"
