from pathlib import Path

from alembic import command
from alembic.config import Config

from .audit import install_audit_immutability


def upgrade_database(target_engine):
    config = Config(str(Path(__file__).resolve().parents[1] / "alembic.ini"))
    config.set_main_option("sqlalchemy.url", str(target_engine.url).replace("%", "%%"))
    with target_engine.begin() as connection:
        config.attributes["connection"] = connection
        command.upgrade(config, "head")
    install_audit_immutability(target_engine)
