from sqlalchemy import (
    Boolean,
    Column,
    Date,
    DateTime,
    Float,
    ForeignKey,
    Index,
    Integer,
    Numeric,
    String,
    Text,
    UniqueConstraint,
    func,
)
from sqlalchemy.orm import relationship

from .database import Base


class User(Base):
    __tablename__ = "users"

    id = Column(Integer, primary_key=True)
    email = Column(String(254), unique=True, nullable=False)
    display_name = Column(String(100), nullable=False)
    password_hash = Column(String(255), nullable=False)
    created_at = Column(DateTime(timezone=True), nullable=False, server_default=func.now())

    tasks = relationship(
        "Task",
        back_populates="owner",
        cascade="all, delete-orphan",
        foreign_keys="Task.user_id",
    )
    memberships = relationship("TeamMembership", back_populates="user", cascade="all, delete-orphan")


class Team(Base):
    __tablename__ = "teams"

    id = Column(Integer, primary_key=True)
    name = Column(String(100), nullable=False)
    created_by_id = Column(Integer, ForeignKey("users.id", ondelete="RESTRICT"), nullable=False)
    created_at = Column(DateTime(timezone=True), nullable=False, server_default=func.now())

    creator = relationship("User")
    memberships = relationship("TeamMembership", back_populates="team", cascade="all, delete-orphan")
    tasks = relationship("Task", back_populates="team", cascade="all, delete-orphan")
    departments = relationship("Department", back_populates="team", cascade="all, delete-orphan")
    projects = relationship("Project", back_populates="team", cascade="all, delete-orphan")


class Department(Base):
    __tablename__ = "departments"
    __table_args__ = (
        UniqueConstraint("team_id", "name", name="uq_department_team_name"),
        Index("ix_departments_team_name", "team_id", "name"),
    )

    id = Column(Integer, primary_key=True)
    team_id = Column(Integer, ForeignKey("teams.id", ondelete="CASCADE"), nullable=False)
    name = Column(String(100), nullable=False)
    created_at = Column(DateTime(timezone=True), nullable=False, server_default=func.now())

    team = relationship("Team", back_populates="departments")
    projects = relationship("Project", back_populates="department")


class Project(Base):
    __tablename__ = "projects"
    __table_args__ = (
        UniqueConstraint("team_id", "name", name="uq_project_team_name"),
        Index("ix_projects_team_department", "team_id", "department_id"),
    )

    id = Column(Integer, primary_key=True)
    team_id = Column(Integer, ForeignKey("teams.id", ondelete="CASCADE"), nullable=False)
    department_id = Column(Integer, ForeignKey("departments.id", ondelete="SET NULL"), nullable=True)
    name = Column(String(120), nullable=False)
    program = Column(String(120), nullable=True)
    risk_level = Column(String(16), nullable=True)
    risk_impact = Column(String(16), nullable=True)
    risk_probability = Column(String(16), nullable=True)
    mitigation_plan = Column(Text, nullable=False, default="")
    risk_owner_id = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    created_by_id = Column(Integer, ForeignKey("users.id", ondelete="RESTRICT"), nullable=False)
    created_at = Column(DateTime(timezone=True), nullable=False, server_default=func.now())
    updated_at = Column(DateTime(timezone=True), nullable=False, server_default=func.now(), onupdate=func.now())

    team = relationship("Team", back_populates="projects")
    department = relationship("Department", back_populates="projects")
    risk_owner = relationship("User", foreign_keys=[risk_owner_id])
    tasks = relationship("Task", back_populates="project_record")


class TeamMembership(Base):
    __tablename__ = "team_memberships"
    __table_args__ = (UniqueConstraint("team_id", "user_id", name="uq_team_membership_user"),)

    id = Column(Integer, primary_key=True)
    team_id = Column(Integer, ForeignKey("teams.id", ondelete="CASCADE"), nullable=False)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    role = Column(String(24), nullable=False)
    created_at = Column(DateTime(timezone=True), nullable=False, server_default=func.now())

    team = relationship("Team", back_populates="memberships")
    user = relationship("User", back_populates="memberships")


class TeamHistory(Base):
    __tablename__ = "team_history"
    __table_args__ = (Index("ix_team_history_team_created", "team_id", "created_at"),)

    id = Column(Integer, primary_key=True)
    team_id = Column(Integer, ForeignKey("teams.id", ondelete="RESTRICT"), nullable=False)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="RESTRICT"), nullable=False)
    action = Column(String(24), nullable=False)
    details = Column(Text, nullable=False, default="{}")
    created_at = Column(DateTime(timezone=True), nullable=False, server_default=func.now())

    actor = relationship("User")


class TeamSettings(Base):
    __tablename__ = "team_settings"

    team_id = Column(Integer, ForeignKey("teams.id", ondelete="CASCADE"), primary_key=True)
    settings = Column(Text, nullable=False)


class Task(Base):
    __tablename__ = "tasks"
    __table_args__ = (
        Index("ix_tasks_owner_due_date", "user_id", "due_date", "id"),
        Index("ix_tasks_team_status_due", "team_id", "status", "due_date"),
        Index("ix_tasks_team_project", "team_id", "project_id"),
        Index("ix_tasks_team_department", "team_id", "department_id"),
        Index("ix_tasks_team_priority", "team_id", "priority"),
    )

    id = Column(Integer, primary_key=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    team_id = Column(Integer, ForeignKey("teams.id", ondelete="CASCADE"), nullable=False)
    title = Column(String(140), nullable=False)
    description = Column(Text, nullable=False, default="")
    status = Column(String(20), nullable=False, default="Open")
    start_date = Column(Date, nullable=False)
    due_date = Column(Date, nullable=False)
    priority = Column(String(16), nullable=False, default="Medium")
    responsible_person = Column(String(100), nullable=True)
    category = Column(String(80), nullable=True)
    project = Column(String(120), nullable=True)
    project_id = Column(Integer, ForeignKey("projects.id", ondelete="SET NULL"), nullable=True)
    department_id = Column(Integer, ForeignKey("departments.id", ondelete="SET NULL"), nullable=True)
    task_type = Column(String(40), nullable=False, default="Task")
    risk_level = Column(String(16), nullable=True)
    risk_category = Column(String(32), nullable=True)
    risk_impact = Column(String(16), nullable=True)
    risk_probability = Column(String(16), nullable=True)
    mitigation_plan = Column(Text, nullable=False, default="")
    risk_owner_id = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    progress_percent = Column(Integer, nullable=False, default=0)
    estimated_effort_hours = Column(Float, nullable=True)
    remaining_effort_hours = Column(Float, nullable=True)
    created_at = Column(DateTime(timezone=True), nullable=False, server_default=func.now())
    updated_at = Column(DateTime(timezone=True), nullable=False, server_default=func.now(), onupdate=func.now())

    owner = relationship("User", back_populates="tasks", foreign_keys=[user_id])
    risk_owner = relationship("User", foreign_keys=[risk_owner_id])
    team = relationship("Team", back_populates="tasks")
    project_record = relationship("Project", back_populates="tasks")
    department = relationship("Department")
    assignments = relationship("TaskAssignment", back_populates="task", cascade="all, delete-orphan")
    effort_entries = relationship("TaskEffortEntry", back_populates="task", cascade="all, delete-orphan")
    closure_approvals = relationship(
        "TaskClosureApproval",
        back_populates="task",
        cascade="all, delete-orphan",
        order_by="TaskClosureApproval.id",
    )


class TaskEffortEntry(Base):
    __tablename__ = "task_effort_entries"
    __table_args__ = (Index("ix_task_effort_entries_task_created", "task_id", "created_at"),)

    id = Column(Integer, primary_key=True)
    task_id = Column(Integer, ForeignKey("tasks.id", ondelete="CASCADE"), nullable=False)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="RESTRICT"), nullable=False)
    hours = Column(Float, nullable=False)
    note = Column(String(500), nullable=False, default="")
    work_date = Column(Date, nullable=True)
    created_at = Column(DateTime(timezone=True), nullable=False, server_default=func.now())

    task = relationship("Task", back_populates="effort_entries")
    user = relationship("User")


class TeamMemberCapacity(Base):
    __tablename__ = "team_member_capacities"
    __table_args__ = (UniqueConstraint("team_id", "user_id", name="uq_capacity_team_user"),)

    id = Column(Integer, primary_key=True)
    team_id = Column(Integer, ForeignKey("teams.id", ondelete="CASCADE"), nullable=False)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    weekly_capacity_hours = Column(Float, nullable=False, default=40)
    updated_at = Column(DateTime(timezone=True), nullable=False, server_default=func.now(), onupdate=func.now())

    team = relationship("Team")
    user = relationship("User")


class ProjectResource(Base):
    __tablename__ = "project_resources"
    __table_args__ = (
        UniqueConstraint("project_id", "membership_id", name="uq_project_resource_member"),
        Index("ix_project_resources_membership", "membership_id"),
    )

    id = Column(Integer, primary_key=True)
    project_id = Column(Integer, ForeignKey("projects.id", ondelete="CASCADE"), nullable=False)
    membership_id = Column(Integer, ForeignKey("team_memberships.id", ondelete="CASCADE"), nullable=False)
    weekly_hours = Column(Float, nullable=False)


class EmployeeCostRate(Base):
    __tablename__ = "employee_cost_rates"
    __table_args__ = (UniqueConstraint("team_id", "user_id", "effective_from", name="uq_employee_rate_date"),)

    id = Column(Integer, primary_key=True)
    team_id = Column(Integer, ForeignKey("teams.id", ondelete="CASCADE"), nullable=False)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="RESTRICT"), nullable=False)
    effective_from = Column(Date, nullable=False)
    hourly_cost = Column(Numeric(14, 2), nullable=False)


class ProjectBudget(Base):
    __tablename__ = "project_budgets"

    project_id = Column(Integer, ForeignKey("projects.id", ondelete="CASCADE"), primary_key=True)
    amount = Column(Numeric(16, 2), nullable=False)


class TaskClosureApproval(Base):
    __tablename__ = "task_closure_approvals"
    __table_args__ = (Index("ix_task_closure_approvals_task_status", "task_id", "status"),)

    id = Column(Integer, primary_key=True)
    task_id = Column(Integer, ForeignKey("tasks.id", ondelete="CASCADE"), nullable=False)
    requested_by_id = Column(Integer, ForeignKey("users.id", ondelete="RESTRICT"), nullable=False)
    decided_by_id = Column(Integer, ForeignKey("users.id", ondelete="RESTRICT"), nullable=True)
    status = Column(String(16), nullable=False, default="Pending")
    request_note = Column(String(500), nullable=False, default="")
    decision_note = Column(String(500), nullable=False, default="")
    requested_at = Column(DateTime(timezone=True), nullable=False, server_default=func.now())
    decided_at = Column(DateTime(timezone=True), nullable=True)

    task = relationship("Task", back_populates="closure_approvals")
    requested_by = relationship("User", foreign_keys=[requested_by_id])
    decided_by = relationship("User", foreign_keys=[decided_by_id])


class TaskDependency(Base):
    __tablename__ = "task_dependencies"
    __table_args__ = (
        UniqueConstraint("predecessor_id", "successor_id", name="uq_task_dependency_pair"),
        Index("ix_task_dependencies_successor", "successor_id"),
    )

    id = Column(Integer, primary_key=True)
    predecessor_id = Column(Integer, ForeignKey("tasks.id", ondelete="CASCADE"), nullable=False)
    successor_id = Column(Integer, ForeignKey("tasks.id", ondelete="CASCADE"), nullable=False)
    dependency_type = Column(String(24), nullable=False)
    created_by_id = Column(Integer, ForeignKey("users.id", ondelete="RESTRICT"), nullable=False)
    created_at = Column(DateTime(timezone=True), nullable=False, server_default=func.now())

    predecessor = relationship("Task", foreign_keys=[predecessor_id])
    successor = relationship("Task", foreign_keys=[successor_id])
    created_by = relationship("User")


class TaskAssignment(Base):
    __tablename__ = "task_assignments"
    __table_args__ = (
        UniqueConstraint("task_id", "user_id", name="uq_task_assignment_user"),
        Index("ix_task_assignments_user", "user_id", "task_id"),
    )

    id = Column(Integer, primary_key=True)
    task_id = Column(Integer, ForeignKey("tasks.id", ondelete="CASCADE"), nullable=False)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="RESTRICT"), nullable=False)
    role = Column(String(20), nullable=False)
    assigned_by_id = Column(Integer, ForeignKey("users.id", ondelete="RESTRICT"), nullable=False)
    created_at = Column(DateTime(timezone=True), nullable=False, server_default=func.now())

    task = relationship("Task", back_populates="assignments")
    user = relationship("User", foreign_keys=[user_id])
    assigned_by = relationship("User", foreign_keys=[assigned_by_id])


class TaskHistory(Base):
    __tablename__ = "task_history"
    __table_args__ = (Index("ix_task_history_task_created", "task_id", "created_at"),)

    id = Column(Integer, primary_key=True)
    task_id = Column(Integer, nullable=False)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="RESTRICT"), nullable=False)
    action = Column(String(20), nullable=False)
    details = Column(Text, nullable=False, default="{}")
    created_at = Column(DateTime(timezone=True), nullable=False, server_default=func.now())

    actor = relationship("User")


class Notification(Base):
    __tablename__ = "notifications"
    __table_args__ = (
        Index("ix_notifications_user_team_created", "user_id", "team_id", "created_at"),
        UniqueConstraint("dedupe_key", name="uq_notification_dedupe_key"),
    )

    id = Column(Integer, primary_key=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    team_id = Column(Integer, ForeignKey("teams.id", ondelete="CASCADE"), nullable=False)
    task_id = Column(Integer, ForeignKey("tasks.id", ondelete="SET NULL"), nullable=True)
    event = Column(String(32), nullable=False)
    message = Column(String(240), nullable=False)
    dedupe_key = Column(String(180), nullable=True)
    in_app_enabled = Column(Boolean, nullable=False, default=True, server_default="1")
    read_at = Column(DateTime(timezone=True), nullable=True)
    created_at = Column(DateTime(timezone=True), nullable=False, server_default=func.now())

    user = relationship("User")
    team = relationship("Team")
    task = relationship("Task")


class NotificationDelivery(Base):
    __tablename__ = "notification_deliveries"
    __table_args__ = (
        UniqueConstraint("notification_id", "channel", "recipient", name="uq_delivery_target"),
        UniqueConstraint("dedupe_key", name="uq_delivery_dedupe_key"),
        Index("ix_notification_deliveries_status_next", "status", "next_attempt_at"),
    )

    id = Column(Integer, primary_key=True)
    notification_id = Column(Integer, ForeignKey("notifications.id", ondelete="CASCADE"), nullable=False)
    channel = Column(String(16), nullable=False)
    recipient = Column(String(320), nullable=False)
    dedupe_key = Column(String(180), nullable=True)
    status = Column(String(16), nullable=False, default="Pending")
    attempts = Column(Integer, nullable=False, default=0)
    next_attempt_at = Column(DateTime(timezone=True), nullable=False, server_default=func.now())
    last_error = Column(String(500), nullable=True)
    created_at = Column(DateTime(timezone=True), nullable=False, server_default=func.now())
    sent_at = Column(DateTime(timezone=True), nullable=True)

    notification = relationship("Notification")


class SavedTaskFilter(Base):
    __tablename__ = "saved_task_filters"
    __table_args__ = (
        UniqueConstraint("team_id", "user_id", "name", name="uq_saved_filter_user_name"),
        Index("ix_saved_task_filters_team_user", "team_id", "user_id"),
    )

    id = Column(Integer, primary_key=True)
    team_id = Column(Integer, ForeignKey("teams.id", ondelete="CASCADE"), nullable=False)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    name = Column(String(80), nullable=False)
    filters = Column(Text, nullable=False)
    created_at = Column(DateTime(timezone=True), nullable=False, server_default=func.now())


class AuditEvent(Base):
    __tablename__ = "audit_events"
    __table_args__ = (
        Index("ix_audit_events_team_created", "team_id", "created_at"),
        Index("ix_audit_events_actor_created", "actor_user_id", "created_at"),
    )

    id = Column(Integer, primary_key=True)
    team_id = Column(Integer, ForeignKey("teams.id", ondelete="SET NULL"), nullable=True)
    actor_user_id = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    event_type = Column(String(32), nullable=False)
    entity_type = Column(String(32), nullable=False)
    entity_id = Column(Integer, nullable=True)
    details = Column(Text, nullable=False, default="{}")
    remote_address = Column(String(64), nullable=True)
    created_at = Column(DateTime(timezone=True), nullable=False, server_default=func.now())

    actor = relationship("User")
