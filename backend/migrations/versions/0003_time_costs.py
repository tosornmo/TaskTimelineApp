"""Dated time entries, employee cost rates and project budgets."""

from alembic import op
import sqlalchemy as sa
from app import models

revision = "0003_time_costs"
down_revision = "0002_project_resources"
branch_labels = None
depends_on = None


def upgrade():
    bind = op.get_bind()
    if "work_date" not in {column["name"] for column in sa.inspect(bind).get_columns("task_effort_entries")}:
        op.add_column("task_effort_entries", sa.Column("work_date", sa.Date(), nullable=True))
    models.EmployeeCostRate.__table__.create(bind, checkfirst=True)
    models.ProjectBudget.__table__.create(bind, checkfirst=True)


def downgrade():
    op.drop_table("project_budgets")
    op.drop_table("employee_cost_rates")
    op.drop_column("task_effort_entries", "work_date")
