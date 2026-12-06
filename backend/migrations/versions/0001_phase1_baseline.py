"""Baseline schema for the Phase 1 application.

Revision ID: 0001_phase1
Revises:
Create Date: 2026-12-06
"""

from alembic import op
from sqlalchemy import (
    Boolean,
    Column,
    Float,
    ForeignKey,
    Integer,
    String,
    Text,
    inspect,
    text,
)

from app import models
from app.audit import register_audit_triggers
from app.database import Base


revision = "0001_phase1"
down_revision = None
branch_labels = None
depends_on = None


LEGACY_TASK_COLUMNS = (
    Column("priority", String(16), nullable=False, server_default="Medium"),
    Column("responsible_person", String(100)),
    Column("category", String(80)),
    Column("project", String(120)),
    Column(
        "project_id",
        Integer,
        ForeignKey("projects.id", ondelete="SET NULL", name="fk_tasks_project_id_projects"),
    ),
    Column(
        "department_id",
        Integer,
        ForeignKey("departments.id", ondelete="SET NULL", name="fk_tasks_department_id_departments"),
    ),
    Column("risk_level", String(16)),
    Column("task_type", String(40), nullable=False, server_default="Task"),
    Column("risk_category", String(32)),
    Column("risk_impact", String(16)),
    Column("risk_probability", String(16)),
    Column("mitigation_plan", Text, nullable=False, server_default=""),
    Column(
        "risk_owner_id",
        Integer,
        ForeignKey("users.id", ondelete="SET NULL", name="fk_tasks_risk_owner_id_users"),
    ),
    Column("progress_percent", Integer, nullable=False, server_default="0"),
    Column("estimated_effort_hours", Float),
    Column("remaining_effort_hours", Float),
    Column(
        "team_id",
        Integer,
        ForeignKey("teams.id", ondelete="CASCADE", name="fk_tasks_team_id_teams"),
    ),
)
LEGACY_NOTIFICATION_COLUMNS = (
    Column("dedupe_key", String(180)),
    Column("in_app_enabled", Boolean, nullable=False, server_default="1"),
)


def upgrade():
    bind = op.get_bind()
    register_audit_triggers(models.AuditEvent.__table__)
    Base.metadata.create_all(bind=bind)
    if "tasks" in inspect(bind).get_table_names():
        existing = {
            column["name"] for column in inspect(bind).get_columns("tasks")
        }
        missing_columns = [
            column for column in LEGACY_TASK_COLUMNS if column.name not in existing
        ]
        if bind.dialect.name == "sqlite" and missing_columns:
            with op.batch_alter_table("tasks", recreate="always") as batch:
                for column in missing_columns:
                    batch.add_column(column)
        else:
            for column in missing_columns:
                op.add_column("tasks", column)
        existing_indexes = {
            index["name"] for index in inspect(bind).get_indexes("tasks")
        }
        for index_name, fields in (
            ("ix_tasks_team_status_due", ["team_id", "status", "due_date"]),
            ("ix_tasks_team_project", ["team_id", "project_id"]),
            ("ix_tasks_team_department", ["team_id", "department_id"]),
            ("ix_tasks_team_priority", ["team_id", "priority"]),
        ):
            if index_name not in existing_indexes:
                op.create_index(index_name, "tasks", fields)
    if "notifications" in inspect(bind).get_table_names():
        existing = {
            column["name"] for column in inspect(bind).get_columns("notifications")
        }
        missing_columns = [
            column
            for column in LEGACY_NOTIFICATION_COLUMNS
            if column.name not in existing
        ]
        if bind.dialect.name == "sqlite" and missing_columns:
            with op.batch_alter_table("notifications", recreate="always") as batch:
                for column in missing_columns:
                    batch.add_column(column)
        else:
            for column in missing_columns:
                op.add_column("notifications", column)
        existing_indexes = {
            index["name"] for index in inspect(bind).get_indexes("notifications")
        }
        existing_indexes.update(
            constraint["name"]
            for constraint in inspect(bind).get_unique_constraints("notifications")
            if constraint["name"]
        )
        if "uq_notification_dedupe_key" not in existing_indexes:
            op.create_index(
                "uq_notification_dedupe_key",
                "notifications",
                ["dedupe_key"],
                unique=True,
            )
    if "tasks" in inspect(bind).get_table_names():
        bind.execute(text("UPDATE tasks SET status = 'Open' WHERE status = 'Planned'"))
        bind.execute(
            text("UPDATE tasks SET status = 'In Progress' WHERE status = 'In progress'")
        )
def downgrade():
    raise RuntimeError(
        "The baseline migration is intentionally irreversible; restore a database backup instead."
    )
