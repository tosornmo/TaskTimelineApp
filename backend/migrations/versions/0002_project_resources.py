"""Add weekly project resource allocations.

Revision ID: 0002_project_resources
Revises: 0001_phase1
"""

from alembic import op
from sqlalchemy import Column, Float, ForeignKey, Index, Integer, MetaData, Table, UniqueConstraint


revision = "0002_project_resources"
down_revision = "0001_phase1"
branch_labels = None
depends_on = None


def upgrade():
    # The baseline creates current metadata for a fresh database.
    metadata = MetaData()
    table = Table(
        "project_resources",
        metadata,
        Column("id", Integer, primary_key=True),
        Column("project_id", Integer, ForeignKey("projects.id", ondelete="CASCADE"), nullable=False),
        Column("membership_id", Integer, ForeignKey("team_memberships.id", ondelete="CASCADE"), nullable=False),
        Column("weekly_hours", Float, nullable=False),
        UniqueConstraint("project_id", "membership_id", name="uq_project_resource_member"),
    )
    Index("ix_project_resources_membership", table.c.membership_id)
    # Resolve referenced tables for metadata.create_all on existing installations.
    metadata.reflect(bind=op.get_bind(), only=["projects", "team_memberships"])
    table.create(bind=op.get_bind(), checkfirst=True)


def downgrade():
    op.drop_table("project_resources")
