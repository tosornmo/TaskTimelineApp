import json
import logging
import os
from collections import defaultdict, deque
from datetime import date, datetime, timedelta, timezone
from typing import List, Optional

from fastapi import Depends, FastAPI, HTTPException, Request, Response, status
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import case, func, or_, text
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, aliased, joinedload

from . import models, schemas
from .audit import install_audit_immutability, register_audit_triggers
from .database import SessionLocal, engine, get_db
from .migration_runner import upgrade_database
from .notification_delivery import notification_delivery_health
from .security import (
    TOKEN_LIFETIME_SECONDS,
    create_access_token,
    get_token_user_id,
    hash_password,
    verify_password,
)


logger = logging.getLogger(__name__)
register_audit_triggers(models.AuditEvent.__table__)
upgrade_database(engine)
install_audit_immutability(engine)


def backfill_task_teams():
    db = SessionLocal()
    try:
        for user in db.query(models.User).all():
            team = (
                db.query(models.Team)
                .filter(
                    models.Team.created_by_id == user.id,
                    models.Team.name == "My workspace",
                )
                .first()
            )
            has_unassigned_tasks = (
                db.query(models.Task)
                .filter(
                    models.Task.user_id == user.id,
                    models.Task.team_id.is_(None),
                )
                .first()
                is not None
            )
            has_memberships = (
                db.query(models.TeamMembership)
                .filter(models.TeamMembership.user_id == user.id)
                .first()
                is not None
            )
            if team is None and (has_unassigned_tasks or not has_memberships):
                team = models.Team(name="My workspace", created_by_id=user.id)
                db.add(team)
                db.flush()
            if team is not None:
                membership = (
                    db.query(models.TeamMembership)
                    .filter(
                        models.TeamMembership.team_id == team.id,
                        models.TeamMembership.user_id == user.id,
                    )
                    .first()
                )
                if membership is None:
                    db.add(
                        models.TeamMembership(
                            team_id=team.id,
                            user_id=user.id,
                            role="Administrator",
                        )
                    )
                (
                    db.query(models.Task)
                    .filter(models.Task.user_id == user.id, models.Task.team_id.is_(None))
                    .update({models.Task.team_id: team.id}, synchronize_session=False)
                )
        for task in db.query(models.Task).all():
            if not task.assignments:
                db.add(
                    models.TaskAssignment(
                        task_id=task.id,
                        user_id=task.user_id,
                        role="Owner",
                        assigned_by_id=task.user_id,
                    )
                )
            if task.project and task.project_id is None:
                project = (
                    db.query(models.Project)
                    .filter(
                        models.Project.team_id == task.team_id,
                        models.Project.name == task.project,
                    )
                    .first()
                )
                if project is None:
                    project = models.Project(
                        team_id=task.team_id,
                        name=task.project,
                        created_by_id=task.user_id,
                    )
                    db.add(project)
                    db.flush()
                task.project_id = project.id
        db.commit()
    finally:
        db.close()


backfill_task_teams()

app = FastAPI(title="Task Timeline API", version="0.1.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://127.0.0.1:5173", "http://localhost:5173"],
    allow_credentials=False,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE"],
    allow_headers=["Authorization", "Content-Type"],
    expose_headers=["X-Total-Count"],
)

API_DOCUMENTATION_PATHS = ("/docs", "/redoc")


@app.middleware("http")
async def add_security_headers(request: Request, call_next):
    response = await call_next(request)
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    # Swagger UI and ReDoc load their assets from a CDN; all other API responses are data only.
    if not request.url.path.startswith(API_DOCUMENTATION_PATHS):
        response.headers.setdefault("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'")
    return response

bearer_scheme = HTTPBearer(auto_error=False)

STATUS_TRANSITIONS = {
    "Draft": {"Open", "Cancelled"},
    "Open": {"Assigned", "In Progress", "Waiting", "On Hold", "Completed", "Cancelled"},
    "Assigned": {"In Progress", "Waiting", "On Hold", "Completed", "Cancelled"},
    "In Progress": {"Waiting", "Blocked", "On Hold", "Completed", "Cancelled"},
    "Waiting": {"In Progress", "Blocked", "On Hold", "Completed", "Cancelled"},
    "Blocked": {"In Progress", "Waiting", "On Hold", "Completed", "Cancelled"},
    "On Hold": {"Open", "Assigned", "In Progress", "Cancelled"},
    "Completed": {"Closed"},
    "Closed": set(),
    "Cancelled": set(),
}
STARTED_STATUSES = {"In Progress", "Completed", "Closed"}
FINISHED_STATUSES = {"Completed", "Closed"}
ORDERED_DEPENDENCY_TYPES = schemas.TASK_DEPENDENCY_TYPES - {"Related To"}
DEFAULT_LOOKUPS = {
    "statuses": [
        "Draft", "Open", "Assigned", "In Progress", "Waiting", "Blocked",
        "On Hold", "Completed", "Closed", "Cancelled",
    ],
    "priorities": ["Low", "Medium", "High", "Critical"],
    "risk_levels": ["Low", "Medium", "High", "Critical"],
    "risk_categories": [
        "Schedule", "Resource", "Technical", "Financial", "Operational", "Dependency",
    ],
    "categories": [],
    "task_types": ["Task", "Milestone", "Issue"],
}
DEFAULT_NOTIFICATION_SETTINGS = {
    "enabled_events": [
        "task_assigned",
        "task_reassigned",
        "status_changed",
        "comment_added",
        "risk_increased",
        "task_due_soon",
        "task_overdue",
        "approval_requested",
        "approval_decided",
    ],
    "reminder_intervals_days": [7, 1],
    "escalation_after_days": [3, 7],
    "channels": ["in_app"],
}


def default_team_configuration():
    return {
        "lookups": DEFAULT_LOOKUPS,
        "status_transitions": {
            status_name: sorted(targets)
            for status_name, targets in STATUS_TRANSITIONS.items()
        },
        "require_complete_progress": False,
        "require_closure_approval": True,
        "notifications": DEFAULT_NOTIFICATION_SETTINGS,
    }


def team_configuration(db, team_id):
    stored = (
        db.query(models.TeamSettings)
        .filter(models.TeamSettings.team_id == team_id)
        .first()
    )
    if stored is None:
        return default_team_configuration()
    return schemas.TeamConfiguration.parse_raw(stored.settings).dict()


def get_current_user(
    credentials: HTTPAuthorizationCredentials = Depends(bearer_scheme),
    db: Session = Depends(get_db),
):
    if credentials is None or credentials.scheme.lower() != "bearer":
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Please sign in to continue.",
            headers={"WWW-Authenticate": "Bearer"},
        )
    user_id = get_token_user_id(credentials.credentials)
    user = db.query(models.User).filter(models.User.id == user_id).first() if user_id else None
    if user is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Your session has expired. Please sign in again.",
            headers={"WWW-Authenticate": "Bearer"},
        )
    return user


def issue_session(user):
    token, _expires_at = create_access_token(user.id)
    return {
        "access_token": token,
        "token_type": "bearer",
        "expires_in": TOKEN_LIFETIME_SECONDS,
        "user": user,
    }


def validate_task_dates(start_date, due_date):
    if due_date < start_date:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Due date must be on or after the start date.",
        )


def escaped_like_pattern(value):
    escaped = (
        value.strip()
        .replace("\\", "\\\\")
        .replace("%", "\\%")
        .replace("_", "\\_")
    )
    return "%{}%".format(escaped)


def record_audit(
    db,
    event_type,
    entity_type,
    entity_id=None,
    team_id=None,
    actor_user_id=None,
    details=None,
    remote_address=None,
):
    db.add(
        models.AuditEvent(
            team_id=team_id,
            actor_user_id=actor_user_id,
            event_type=event_type,
            entity_type=entity_type,
            entity_id=entity_id,
            details=json.dumps(details or {}, sort_keys=True),
            remote_address=remote_address,
        )
    )


def record_history(db, task_id, user_id, action, details):
    task = db.query(models.Task).filter(models.Task.id == task_id).first()
    db.add(
        models.TaskHistory(
            task_id=task_id,
            user_id=user_id,
            action=action,
            details=json.dumps(details, sort_keys=True),
        )
    )
    record_audit(
        db,
        action,
        "task",
        entity_id=task_id,
        team_id=task.team_id if task else None,
        actor_user_id=user_id,
        details=details,
    )


def record_team_history(db, team_id, user_id, action, details):
    db.add(
        models.TeamHistory(
            team_id=team_id,
            user_id=user_id,
            action=action,
            details=json.dumps(details, sort_keys=True),
        )
    )
    record_audit(
        db,
        action,
        "workspace",
        entity_id=team_id,
        team_id=team_id,
        actor_user_id=user_id,
        details=details,
    )


def get_membership(db, team_id, user_id):
    return (
        db.query(models.TeamMembership)
        .filter(
            models.TeamMembership.team_id == team_id,
            models.TeamMembership.user_id == user_id,
        )
        .first()
    )


def require_team_membership(db, team_id, user_id):
    membership = get_membership(db, team_id, user_id)
    if membership is None:
        raise HTTPException(status_code=404, detail="Team not found.")
    return membership


def can_manage_team(role):
    return role in {"Administrator", "Manager"}


def allowed_statuses(current_status, role, configuration=None):
    transitions = (
        configuration["status_transitions"]
        if configuration
        else STATUS_TRANSITIONS
    )
    targets = set(transitions.get(current_status, []))
    if current_status in FINISHED_STATUSES | {"Cancelled"} and can_manage_team(role):
        targets.add("Open")
    return [current_status] + sorted(targets)


def require_task_access(db, task_id, user, require_edit=False):
    task = db.query(models.Task).filter(models.Task.id == task_id).first()
    if task is None:
        raise HTTPException(status_code=404, detail="Task not found.")
    membership = require_team_membership(db, task.team_id, user.id)
    if require_edit:
        if membership.role == "Reader":
            raise HTTPException(status_code=403, detail="Readers cannot edit tasks.")
        is_assigned = any(assignment.user_id == user.id for assignment in task.assignments)
        if not can_manage_team(membership.role) and task.user_id != user.id and not is_assigned:
            raise HTTPException(status_code=403, detail="You can only edit tasks you created or are assigned to.")
    return task, membership


def validate_task_lookups(db, team_id, values, configuration):
    lookups = configuration["lookups"]
    allowed_fields = {
        "status": lookups["statuses"],
        "priority": lookups["priorities"],
        "risk_level": lookups["risk_levels"],
        "risk_category": lookups["risk_categories"],
        "risk_impact": lookups["risk_levels"],
        "risk_probability": lookups["risk_levels"],
        "task_type": lookups["task_types"],
    }
    if lookups["categories"]:
        allowed_fields["category"] = lookups["categories"]
    for field, choices in allowed_fields.items():
        value = values.get(field)
        if value is not None and value not in choices:
            raise HTTPException(
                status_code=422,
                detail="Choose a configured {} value.".format(field.replace("_", " ")),
            )
    risk_owner_id = values.get("risk_owner_id")
    if risk_owner_id is not None and get_membership(db, team_id, risk_owner_id) is None:
        raise HTTPException(
            status_code=422,
            detail="Risk owner must be a member of this workspace.",
        )


def resolve_task_project(db, team_id, values):
    project_id = values.get("project_id")
    if "project" in values and project_id is None and values.get("project"):
        project = (
            db.query(models.Project)
            .filter(
                models.Project.team_id == team_id,
                models.Project.name == values["project"],
            )
            .first()
        )
        project_id = project.id if project is not None else None
        values["project_id"] = project_id
    if project_id is not None:
        project = (
            db.query(models.Project)
            .filter(
                models.Project.id == project_id,
                models.Project.team_id == team_id,
            )
            .first()
        )
        if project is None:
            raise HTTPException(status_code=422, detail="Choose a project in this workspace.")
        values["project"] = project.name
        if values.get("department_id") is None:
            values["department_id"] = project.department_id
    department_id = values.get("department_id")
    if department_id is not None:
        department = (
            db.query(models.Department)
            .filter(
                models.Department.id == department_id,
                models.Department.team_id == team_id,
            )
            .first()
        )
        if department is None:
            raise HTTPException(status_code=422, detail="Choose a department in this workspace.")


def create_notification(
    db, team_id, user_id, task_id, event, message, dedupe_key=None
):
    configuration = team_configuration(db, team_id)
    if event not in configuration["notifications"]["enabled_events"]:
        return None
    if dedupe_key and db.query(models.Notification.id).filter(
        models.Notification.dedupe_key == dedupe_key
    ).first():
        return None
    channels = configuration["notifications"].get("channels", ["in_app"])
    notification = models.Notification(
        user_id=user_id,
        team_id=team_id,
        task_id=task_id,
        event=event,
        message=message,
        dedupe_key=dedupe_key,
        in_app_enabled="in_app" in channels,
    )
    db.add(notification)
    db.flush()
    if "email" in channels:
        recipient = (
            db.query(models.User.email)
            .filter(models.User.id == user_id)
            .scalar()
        )
        if recipient:
            db.add(
                models.NotificationDelivery(
                    notification_id=notification.id,
                    channel="email",
                    recipient=recipient,
                    dedupe_key="email:{}".format(notification.id),
                )
            )
    if "teams" in channels:
        teams_dedupe_key = "teams:{}:{}:{}:{}".format(
            team_id,
            task_id or 0,
            event,
            int(datetime.now(timezone.utc).timestamp()) // 10,
        )
        if not db.query(models.NotificationDelivery.id).filter(
            models.NotificationDelivery.dedupe_key == teams_dedupe_key
        ).first():
            db.add(
                models.NotificationDelivery(
                    notification_id=notification.id,
                    channel="teams",
                    recipient="workspace",
                    dedupe_key=teams_dedupe_key,
                )
            )
    return notification


def notify_task_assignees(db, task, actor_id, event, message):
    recipient_ids = {
        assignment.user_id
        for assignment in task.assignments
        if assignment.user_id != actor_id
    }
    for recipient_id in recipient_ids:
        create_notification(
            db, task.team_id, recipient_id, task.id, event, message
        )


def task_response(task, team_role, configuration=None):
    return {
        "id": task.id,
        "team_id": task.team_id,
        "created_by": task.user_id,
        "title": task.title,
        "description": task.description,
        "status": task.status,
        "start_date": task.start_date,
        "due_date": task.due_date,
        "priority": task.priority,
        "responsible_person": task.responsible_person,
        "category": task.category,
        "project": task.project,
        "project_id": task.project_id,
        "project_program": task.project_record.program if task.project_record else None,
        "department_id": task.department_id,
        "department": task.department.name if task.department else None,
        "task_type": task.task_type,
        "risk_level": task.risk_level,
        "risk_category": task.risk_category,
        "risk_impact": task.risk_impact,
        "risk_probability": task.risk_probability,
        "mitigation_plan": task.mitigation_plan,
        "risk_owner_id": task.risk_owner_id,
        "risk_owner": task.risk_owner.display_name if task.risk_owner else None,
        "progress_percent": task.progress_percent,
        "estimated_effort_hours": task.estimated_effort_hours,
        "remaining_effort_hours": task.remaining_effort_hours,
        "actual_effort_hours": sum(entry.hours for entry in task.effort_entries),
        "closure_approval_status": (
            task.closure_approvals[-1].status if task.closure_approvals else None
        ),
        "allowed_statuses": allowed_statuses(task.status, team_role, configuration),
        "created_at": task.created_at,
        "updated_at": task.updated_at,
        "assignments": [
            {
                "user_id": assignment.user_id,
                "email": assignment.user.email,
                "display_name": assignment.user.display_name,
                "role": assignment.role,
            }
            for assignment in task.assignments
        ],
    }


def dependency_gate_reason(dependency, target_status):
    predecessor_status = dependency.predecessor.status
    if target_status in FINISHED_STATUSES:
        if dependency.dependency_type == "Start-to-Start":
            if predecessor_status not in STARTED_STATUSES:
                return "The prerequisite task must be started before this task can be completed."
        elif dependency.dependency_type in {"Finish-to-Start", "Finish-to-Finish", "Blocked By"}:
            if predecessor_status not in FINISHED_STATUSES:
                return "The prerequisite task must be completed before this task can be completed."
    elif target_status == "In Progress":
        if dependency.dependency_type in {"Finish-to-Start", "Blocked By"}:
            if predecessor_status not in FINISHED_STATUSES:
                return "The prerequisite task must be completed before this task can be started."
        elif dependency.dependency_type == "Start-to-Start":
            if predecessor_status not in STARTED_STATUSES:
                return "The prerequisite task must be started before this task can be started."
    return None


def dependency_schedule_conflict(dependency):
    predecessor = dependency.predecessor
    successor = dependency.successor
    if dependency.dependency_type in {"Finish-to-Start", "Blocked By"}:
        if successor.start_date <= predecessor.due_date:
            return "The dependent task starts before its prerequisite is scheduled to finish."
    elif dependency.dependency_type == "Start-to-Start":
        if successor.start_date < predecessor.start_date:
            return "The dependent task starts before its prerequisite."
    elif dependency.dependency_type == "Finish-to-Finish":
        if successor.due_date < predecessor.due_date:
            return "The dependent task is scheduled to finish before its prerequisite."
    return None


def dependency_response(dependency, task_id):
    related_task = (
        dependency.predecessor
        if dependency.successor_id == task_id
        else dependency.successor
    )
    direction = (
        "related"
        if dependency.dependency_type == "Related To"
        else "depends_on"
        if dependency.successor_id == task_id
        else "blocks"
    )
    status_conflict = dependency_gate_reason(dependency, dependency.successor.status)
    schedule_conflict = dependency_schedule_conflict(dependency)
    return {
        "id": dependency.id,
        "dependency_type": dependency.dependency_type,
        "direction": direction,
        "related_task": {
            "id": related_task.id,
            "title": related_task.title,
            "status": related_task.status,
            "due_date": related_task.due_date,
        },
        "conflict": bool(status_conflict or schedule_conflict),
        "conflict_reason": status_conflict or schedule_conflict,
    }


def has_dependency_path(db, start_task_id, end_task_id):
    queue = deque([start_task_id])
    visited = {start_task_id}
    dependencies = (
        db.query(models.TaskDependency)
        .filter(models.TaskDependency.dependency_type != "Related To")
        .all()
    )
    outgoing = {}
    for dependency in dependencies:
        outgoing.setdefault(dependency.predecessor_id, []).append(dependency.successor_id)
    while queue:
        task_id = queue.popleft()
        if task_id == end_task_id:
            return True
        for successor_id in outgoing.get(task_id, []):
            if successor_id not in visited:
                visited.add(successor_id)
                queue.append(successor_id)
    return False


def validate_dependency_statuses(db, task, target_status):
    dependencies = (
        db.query(models.TaskDependency)
        .filter(models.TaskDependency.successor_id == task.id)
        .all()
    )
    for dependency in dependencies:
        reason = dependency_gate_reason(dependency, target_status)
        if reason:
            raise HTTPException(status_code=409, detail=reason)


def replace_task_assignments(db, task, assignment_inputs, actor_id):
    assignments = [
        item.dict()
        if isinstance(item, schemas.TaskAssignmentInput)
        else schemas.TaskAssignmentInput(**item).dict()
        for item in assignment_inputs
    ]
    assigned_user_ids = [item["user_id"] for item in assignments]
    if len(assigned_user_ids) != len(set(assigned_user_ids)):
        raise HTTPException(status_code=422, detail="Each team member can have one task role.")
    if sum(item["role"] == "Owner" for item in assignments) != 1:
        raise HTTPException(status_code=422, detail="Each task must have exactly one Owner.")
    team_member_ids = {
        membership.user_id
        for membership in db.query(models.TeamMembership)
        .filter(models.TeamMembership.team_id == task.team_id)
        .all()
    }
    if not set(assigned_user_ids).issubset(team_member_ids):
        raise HTTPException(status_code=422, detail="Assignments must be team members.")
    previous = [
        {"user_id": assignment.user_id, "role": assignment.role}
        for assignment in task.assignments
    ]
    db.query(models.TaskAssignment).filter(
        models.TaskAssignment.task_id == task.id
    ).delete(synchronize_session=False)
    db.expire(task, ["assignments"])
    for assignment in assignments:
        db.add(
            models.TaskAssignment(
                task_id=task.id,
                user_id=assignment["user_id"],
                role=assignment["role"],
                assigned_by_id=actor_id,
            )
        )
    return previous, assignments


@app.get("/api/health")
def health_check(db: Session = Depends(get_db)):
    db.execute(text("SELECT 1"))
    return {
        "status": "ok",
        "database": engine.dialect.name,
        "notifications": notification_delivery_health(),
    }


@app.get(
    "/api/teams/{team_id}/audit",
    response_model=List[schemas.AuditEventResponse],
)
def list_team_audit_events(
    team_id: int,
    limit: int = 100,
    user=Depends(get_current_user),
    db: Session = Depends(get_db),
):
    membership = require_team_membership(db, team_id, user.id)
    if membership.role != "Administrator":
        raise HTTPException(status_code=403, detail="Only administrators can view audit events.")
    entries = (
        db.query(models.AuditEvent)
        .options(joinedload(models.AuditEvent.actor))
        .filter(models.AuditEvent.team_id == team_id)
        .order_by(models.AuditEvent.created_at.desc(), models.AuditEvent.id.desc())
        .limit(max(1, min(limit, 500)))
        .all()
    )
    return [
        {
            "id": entry.id,
            "team_id": entry.team_id,
            "actor_user_id": entry.actor_user_id,
            "actor": entry.actor.display_name if entry.actor else None,
            "event_type": entry.event_type,
            "entity_type": entry.entity_type,
            "entity_id": entry.entity_id,
            "details": json.loads(entry.details),
            "remote_address": entry.remote_address,
            "created_at": entry.created_at,
        }
        for entry in entries
    ]


@app.post("/api/auth/register", response_model=schemas.SessionResponse, status_code=201)
def register(
    payload: schemas.UserCreate,
    request: Request,
    db: Session = Depends(get_db),
):
    user = models.User(
        email=payload.email,
        display_name=payload.display_name,
        password_hash=hash_password(payload.password),
    )
    db.add(user)
    try:
        db.flush()
        team = models.Team(name="My workspace", created_by_id=user.id)
        db.add(team)
        db.flush()
        db.add(
            models.TeamMembership(
                team_id=team.id,
                user_id=user.id,
                role="Administrator",
            )
        )
        record_team_history(db, team.id, user.id, "created", {"name": team.name})
        record_audit(
            db,
            "authentication_succeeded",
            "authentication",
            team_id=team.id,
            actor_user_id=user.id,
            details={"method": "local", "action": "register"},
            remote_address=request.client.host if request.client else None,
        )
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(status_code=409, detail="An account with this email already exists.")
    db.refresh(user)
    return issue_session(user)


@app.post("/api/auth/login", response_model=schemas.SessionResponse)
def login(
    payload: schemas.LoginRequest,
    request: Request,
    db: Session = Depends(get_db),
):
    user = db.query(models.User).filter(models.User.email == payload.email).first()
    if user is None or not verify_password(payload.password, user.password_hash):
        primary_team = None
        if user is not None:
            primary_team = (
                db.query(models.TeamMembership.team_id)
                .filter(models.TeamMembership.user_id == user.id)
                .order_by(models.TeamMembership.team_id.asc())
                .first()
            )
        record_audit(
            db,
            "authentication_failed",
            "authentication",
            team_id=primary_team[0] if primary_team else None,
            actor_user_id=user.id if user else None,
            details={"method": "local", "email": payload.email},
            remote_address=request.client.host if request.client else None,
        )
        db.commit()
        raise HTTPException(status_code=401, detail="Email or password is incorrect.")
    primary_team = (
        db.query(models.TeamMembership.team_id)
        .filter(models.TeamMembership.user_id == user.id)
        .order_by(models.TeamMembership.team_id.asc())
        .first()
    )
    record_audit(
        db,
        "authentication_succeeded",
        "authentication",
        team_id=primary_team[0] if primary_team else None,
        actor_user_id=user.id,
        details={"method": "local", "action": "login"},
        remote_address=request.client.host if request.client else None,
    )
    db.commit()
    return issue_session(user)


@app.get("/api/auth/me", response_model=schemas.UserResponse)
def read_current_user(user=Depends(get_current_user)):
    return user


@app.get("/api/teams", response_model=List[schemas.TeamResponse])
def list_teams(user=Depends(get_current_user), db: Session = Depends(get_db)):
    memberships = (
        db.query(models.TeamMembership)
        .filter(models.TeamMembership.user_id == user.id)
        .order_by(models.TeamMembership.team_id.asc())
        .all()
    )
    return [
        {
            "id": membership.team.id,
            "name": membership.team.name,
            "role": membership.role,
            "member_count": len(membership.team.memberships),
        }
        for membership in memberships
    ]


@app.post("/api/teams", response_model=schemas.TeamResponse, status_code=201)
def create_team(
    payload: schemas.TeamCreate,
    user=Depends(get_current_user),
    db: Session = Depends(get_db),
):
    team = models.Team(name=payload.name, created_by_id=user.id)
    db.add(team)
    db.flush()
    db.add(
        models.TeamMembership(
            team_id=team.id,
            user_id=user.id,
            role="Administrator",
        )
    )
    record_team_history(db, team.id, user.id, "created", {"name": team.name})
    db.commit()
    db.refresh(team)
    return {
        "id": team.id,
        "name": team.name,
        "role": "Administrator",
        "member_count": 1,
    }


@app.get(
    "/api/teams/{team_id}/configuration",
    response_model=schemas.TeamConfiguration,
)
def get_team_configuration(
    team_id: int,
    user=Depends(get_current_user),
    db: Session = Depends(get_db),
):
    require_team_membership(db, team_id, user.id)
    return team_configuration(db, team_id)


@app.put(
    "/api/teams/{team_id}/configuration",
    response_model=schemas.TeamConfiguration,
)
def update_team_configuration(
    team_id: int,
    payload: schemas.TeamConfiguration,
    user=Depends(get_current_user),
    db: Session = Depends(get_db),
):
    membership = require_team_membership(db, team_id, user.id)
    if membership.role != "Administrator":
        raise HTTPException(
            status_code=403,
            detail="Only administrators can configure this workspace.",
        )
    previous_configuration = team_configuration(db, team_id)
    configured_lookups = payload.lookups.dict()
    existing_tasks = db.query(models.Task).filter(models.Task.team_id == team_id).all()
    for task in existing_tasks:
        for field, lookup in (
            ("status", "statuses"),
            ("priority", "priorities"),
            ("task_type", "task_types"),
        ):
            if getattr(task, field) not in configured_lookups[lookup]:
                raise HTTPException(
                    status_code=409,
                    detail="A lookup value in use by existing tasks cannot be removed.",
                )
        for field, lookup in (
            ("risk_level", "risk_levels"),
            ("risk_category", "risk_categories"),
            ("risk_impact", "risk_levels"),
            ("risk_probability", "risk_levels"),
        ):
            value = getattr(task, field)
            if value is not None and value not in configured_lookups[lookup]:
                raise HTTPException(
                    status_code=409,
                    detail="A lookup value in use by existing tasks cannot be removed.",
                )
        if (
            task.category
            and configured_lookups["categories"]
            and task.category not in configured_lookups["categories"]
        ):
            raise HTTPException(
                status_code=409,
                detail="A task category in use cannot be removed.",
            )
    existing = (
        db.query(models.TeamSettings)
        .filter(models.TeamSettings.team_id == team_id)
        .first()
    )
    serialized = json.dumps(payload.dict(), sort_keys=True)
    if existing is None:
        db.add(models.TeamSettings(team_id=team_id, settings=serialized))
    else:
        existing.settings = serialized
    record_team_history(
        db,
        team_id,
        user.id,
        "configuration_updated",
        {
            "before": previous_configuration,
            "after": payload.dict(),
        },
    )
    db.commit()
    return payload


def require_team_manager(db, team_id, user_id):
    membership = require_team_membership(db, team_id, user_id)
    if not can_manage_team(membership.role):
        raise HTTPException(status_code=403, detail="Only administrators and managers can manage this workspace data.")
    return membership


def project_response(project):
    return {
        "id": project.id,
        "team_id": project.team_id,
        "department_id": project.department_id,
        "department": project.department.name if project.department else None,
        "name": project.name,
        "program": project.program,
        "risk_level": project.risk_level,
        "risk_impact": project.risk_impact,
        "risk_probability": project.risk_probability,
        "mitigation_plan": project.mitigation_plan,
        "risk_owner_id": project.risk_owner_id,
        "risk_owner": project.risk_owner.display_name if project.risk_owner else None,
    }


def validate_project_payload(db, team_id, payload):
    configuration = team_configuration(db, team_id)
    if payload.department_id is not None:
        department = (
            db.query(models.Department)
            .filter(
                models.Department.id == payload.department_id,
                models.Department.team_id == team_id,
            )
            .first()
        )
        if department is None:
            raise HTTPException(status_code=422, detail="Choose a department in this workspace.")
    for field in ("risk_level", "risk_impact", "risk_probability"):
        value = getattr(payload, field)
        if value and value not in configuration["lookups"]["risk_levels"]:
            raise HTTPException(status_code=422, detail="Choose a configured risk level.")
    if payload.risk_owner_id is not None and get_membership(
        db, team_id, payload.risk_owner_id
    ) is None:
        raise HTTPException(status_code=422, detail="The project risk owner must be a workspace member.")


@app.get(
    "/api/teams/{team_id}/departments",
    response_model=List[schemas.DepartmentResponse],
)
def list_departments(
    team_id: int,
    user=Depends(get_current_user),
    db: Session = Depends(get_db),
):
    require_team_membership(db, team_id, user.id)
    return (
        db.query(models.Department)
        .filter(models.Department.team_id == team_id)
        .order_by(models.Department.name.asc())
        .all()
    )


@app.post(
    "/api/teams/{team_id}/departments",
    response_model=schemas.DepartmentResponse,
    status_code=201,
)
def create_department(
    team_id: int,
    payload: schemas.DepartmentCreate,
    user=Depends(get_current_user),
    db: Session = Depends(get_db),
):
    require_team_manager(db, team_id, user.id)
    department = models.Department(team_id=team_id, name=payload.name)
    db.add(department)
    try:
        db.flush()
    except IntegrityError:
        db.rollback()
        raise HTTPException(status_code=409, detail="That department already exists.")
    record_audit(
        db,
        "department_created",
        "department",
        entity_id=department.id,
        team_id=team_id,
        actor_user_id=user.id,
        details={"name": department.name},
    )
    db.commit()
    db.refresh(department)
    return {
        "id": department.id,
        "team_id": department.team_id,
        "name": department.name,
    }


@app.patch(
    "/api/departments/{department_id}",
    response_model=schemas.DepartmentResponse,
)
def rename_department(
    department_id: int,
    payload: schemas.DepartmentCreate,
    user=Depends(get_current_user),
    db: Session = Depends(get_db),
):
    department = (
        db.query(models.Department)
        .filter(models.Department.id == department_id)
        .first()
    )
    if department is None:
        raise HTTPException(status_code=404, detail="Department not found.")
    require_team_manager(db, department.team_id, user.id)
    previous_name = department.name
    department.name = payload.name
    record_audit(
        db,
        "department_renamed",
        "department",
        entity_id=department.id,
        team_id=department.team_id,
        actor_user_id=user.id,
        details={"before": {"name": previous_name}, "after": {"name": department.name}},
    )
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(status_code=409, detail="That department already exists.")
    return {
        "id": department.id,
        "team_id": department.team_id,
        "name": department.name,
    }


@app.delete("/api/departments/{department_id}", status_code=204)
def delete_department(
    department_id: int,
    user=Depends(get_current_user),
    db: Session = Depends(get_db),
):
    department = (
        db.query(models.Department)
        .filter(models.Department.id == department_id)
        .first()
    )
    if department is None:
        raise HTTPException(status_code=404, detail="Department not found.")
    require_team_manager(db, department.team_id, user.id)
    record_audit(
        db,
        "department_deleted",
        "department",
        entity_id=department.id,
        team_id=department.team_id,
        actor_user_id=user.id,
        details={"name": department.name},
    )
    db.query(models.Project).filter(
        models.Project.department_id == department.id
    ).update({models.Project.department_id: None}, synchronize_session=False)
    db.query(models.Task).filter(
        models.Task.department_id == department.id
    ).update({models.Task.department_id: None}, synchronize_session=False)
    db.delete(department)
    db.commit()


@app.get(
    "/api/teams/{team_id}/projects",
    response_model=List[schemas.ProjectResponse],
)
def list_projects(
    team_id: int,
    user=Depends(get_current_user),
    db: Session = Depends(get_db),
):
    require_team_membership(db, team_id, user.id)
    projects = (
        db.query(models.Project)
        .filter(models.Project.team_id == team_id)
        .order_by(models.Project.name.asc())
        .all()
    )
    return [project_response(project) for project in projects]


@app.post(
    "/api/teams/{team_id}/projects",
    response_model=schemas.ProjectResponse,
    status_code=201,
)
def create_project(
    team_id: int,
    payload: schemas.ProjectCreate,
    user=Depends(get_current_user),
    db: Session = Depends(get_db),
):
    require_team_manager(db, team_id, user.id)
    validate_project_payload(db, team_id, payload)
    project = models.Project(
        team_id=team_id,
        created_by_id=user.id,
        **payload.dict(),
    )
    db.add(project)
    try:
        db.flush()
    except IntegrityError:
        db.rollback()
        raise HTTPException(status_code=409, detail="That project already exists.")
    record_audit(
        db,
        "project_created",
        "project",
        entity_id=project.id,
        team_id=team_id,
        actor_user_id=user.id,
        details={"name": project.name, "program": project.program},
    )
    db.commit()
    db.refresh(project)
    return project_response(project)


@app.patch(
    "/api/projects/{project_id}",
    response_model=schemas.ProjectResponse,
)
def update_project(
    project_id: int,
    payload: schemas.ProjectCreate,
    user=Depends(get_current_user),
    db: Session = Depends(get_db),
):
    project = db.query(models.Project).filter(models.Project.id == project_id).first()
    if project is None:
        raise HTTPException(status_code=404, detail="Project not found.")
    require_team_manager(db, project.team_id, user.id)
    validate_project_payload(db, project.team_id, payload)
    before = {
        key: getattr(project, key)
        for key in payload.dict()
    }
    for key, value in payload.dict().items():
        setattr(project, key, value)
    if before["name"] != project.name:
        (
            db.query(models.Task)
            .filter(models.Task.project_id == project.id)
            .update({models.Task.project: project.name}, synchronize_session=False)
        )
    record_audit(
        db,
        "project_updated",
        "project",
        entity_id=project.id,
        team_id=project.team_id,
        actor_user_id=user.id,
        details={
            "before": before,
            "after": payload.dict(),
        },
    )
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(status_code=409, detail="That project already exists.")
    db.refresh(project)
    return project_response(project)


@app.delete("/api/projects/{project_id}", status_code=204)
def delete_project(
    project_id: int,
    user=Depends(get_current_user),
    db: Session = Depends(get_db),
):
    project = db.query(models.Project).filter(models.Project.id == project_id).first()
    if project is None:
        raise HTTPException(status_code=404, detail="Project not found.")
    require_team_manager(db, project.team_id, user.id)
    record_audit(
        db,
        "project_deleted",
        "project",
        entity_id=project.id,
        team_id=project.team_id,
        actor_user_id=user.id,
        details={"name": project.name},
    )
    db.delete(project)
    db.commit()


@app.get(
    "/api/teams/{team_id}/project-resources",
    response_model=List[schemas.ProjectResourceResponse],
)
def list_project_resources(
    team_id: int,
    user=Depends(get_current_user),
    db: Session = Depends(get_db),
):
    require_team_membership(db, team_id, user.id)
    rows = (
        db.query(models.ProjectResource, models.TeamMembership.user_id)
        .join(models.Project, models.Project.id == models.ProjectResource.project_id)
        .join(models.TeamMembership, models.TeamMembership.id == models.ProjectResource.membership_id)
        .filter(models.Project.team_id == team_id, models.TeamMembership.team_id == team_id)
        .all()
    )
    return [
        {"project_id": resource.project_id, "user_id": user_id, "weekly_hours": resource.weekly_hours}
        for resource, user_id in rows
    ]


@app.put(
    "/api/projects/{project_id}/resources/{member_user_id}",
    response_model=schemas.ProjectResourceResponse,
)
def update_project_resource(
    project_id: int,
    member_user_id: int,
    payload: schemas.ProjectResourceUpdate,
    user=Depends(get_current_user),
    db: Session = Depends(get_db),
):
    project = db.query(models.Project).filter(models.Project.id == project_id).first()
    if project is None:
        raise HTTPException(status_code=404, detail="Project not found.")
    require_team_manager(db, project.team_id, user.id)
    membership = get_membership(db, project.team_id, member_user_id)
    if membership is None:
        raise HTTPException(status_code=422, detail="Choose a member of this workspace.")
    resource = db.query(models.ProjectResource).filter(
        models.ProjectResource.project_id == project_id,
        models.ProjectResource.membership_id == membership.id,
    ).first()
    previous = resource.weekly_hours if resource else None
    if resource is None:
        resource = models.ProjectResource(project_id=project_id, membership_id=membership.id)
        db.add(resource)
    resource.weekly_hours = payload.weekly_hours
    record_audit(
        db, "project_resource_updated", "project", entity_id=project_id,
        team_id=project.team_id, actor_user_id=user.id,
        details={"user_id": member_user_id, "before": previous, "after": payload.weekly_hours},
    )
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(status_code=409, detail="The project resource was changed concurrently. Try again.")
    return {"project_id": project_id, "user_id": member_user_id, "weekly_hours": payload.weekly_hours}


@app.delete("/api/projects/{project_id}/resources/{member_user_id}", status_code=204)
def delete_project_resource(
    project_id: int,
    member_user_id: int,
    user=Depends(get_current_user),
    db: Session = Depends(get_db),
):
    project = db.query(models.Project).filter(models.Project.id == project_id).first()
    if project is None:
        raise HTTPException(status_code=404, detail="Project not found.")
    require_team_manager(db, project.team_id, user.id)
    resource = (
        db.query(models.ProjectResource)
        .join(models.TeamMembership, models.TeamMembership.id == models.ProjectResource.membership_id)
        .filter(
            models.ProjectResource.project_id == project_id,
            models.TeamMembership.team_id == project.team_id,
            models.TeamMembership.user_id == member_user_id,
        )
        .first()
    )
    if resource is None:
        raise HTTPException(status_code=404, detail="Project resource not found.")
    record_audit(
        db, "project_resource_removed", "project", entity_id=project_id,
        team_id=project.team_id, actor_user_id=user.id,
        details={"user_id": member_user_id, "weekly_hours": resource.weekly_hours},
    )
    db.delete(resource)
    db.commit()


@app.get("/api/teams/{team_id}/notification-health")
def get_notification_health(
    team_id: int,
    user=Depends(get_current_user),
    db: Session = Depends(get_db),
):
    membership = require_team_membership(db, team_id, user.id)
    if membership.role != "Administrator":
        raise HTTPException(status_code=403, detail="Only administrators can view delivery status.")
    delivery_settings = notification_delivery_health()
    return {
        **delivery_settings,
        "enabled_channels": team_configuration(db, team_id)["notifications"].get(
            "channels", ["in_app"]
        ),
        "pending_deliveries": db.query(models.NotificationDelivery)
        .join(models.Notification)
        .filter(
            models.Notification.team_id == team_id,
            models.NotificationDelivery.status == "Pending",
        )
        .count(),
        "failed_deliveries": db.query(models.NotificationDelivery)
        .join(models.Notification)
        .filter(
            models.Notification.team_id == team_id,
            models.NotificationDelivery.status == "Failed",
        )
        .count(),
    }


@app.get(
    "/api/teams/{team_id}/capacity",
    response_model=List[schemas.TeamMemberCapacityResponse],
)
def list_team_capacity(
    team_id: int,
    user=Depends(get_current_user),
    db: Session = Depends(get_db),
):
    require_team_membership(db, team_id, user.id)
    memberships = (
        db.query(models.TeamMembership, models.User)
        .join(models.User, models.User.id == models.TeamMembership.user_id)
        .filter(models.TeamMembership.team_id == team_id)
        .order_by(models.User.display_name.asc())
        .all()
    )
    capacities = {
        item.user_id: item.weekly_capacity_hours
        for item in db.query(models.TeamMemberCapacity)
        .filter(models.TeamMemberCapacity.team_id == team_id)
        .all()
    }
    active_tasks = (
        db.query(models.Task)
        .options(joinedload(models.Task.assignments))
        .filter(
            models.Task.team_id == team_id,
            models.Task.status.notin_(FINISHED_STATUSES | {"Cancelled"}),
        )
        .all()
    )
    planned_by_user = defaultdict(float)
    for task in active_tasks:
        assignee_ids = {
            assignment.user_id
            for assignment in task.assignments
            if assignment.role != "Observer"
        }
        if assignee_ids and task.remaining_effort_hours:
            share = task.remaining_effort_hours / len(assignee_ids)
            for assignee_id in assignee_ids:
                planned_by_user[assignee_id] += share
    week_start = date.today() - timedelta(days=6)
    actual_by_user = dict(
        db.query(
            models.TaskEffortEntry.user_id,
            func.sum(models.TaskEffortEntry.hours),
        )
        .join(models.Task, models.Task.id == models.TaskEffortEntry.task_id)
        .filter(
            models.Task.team_id == team_id,
            func.coalesce(models.TaskEffortEntry.work_date, func.date(models.TaskEffortEntry.created_at)) >= week_start,
        )
        .group_by(models.TaskEffortEntry.user_id)
        .all()
    )
    result = []
    for _membership, member in memberships:
        capacity = capacities.get(member.id, 40.0)
        planned = planned_by_user[member.id]
        actual = float(actual_by_user.get(member.id) or 0)
        utilization = planned * 100 / capacity
        result.append(
            {
                "user_id": member.id,
                "display_name": member.display_name,
                "weekly_capacity_hours": capacity,
                "remaining_effort_hours": round(planned, 1),
                "actual_effort_hours": round(actual, 1),
                "capacity_utilization_percent": round(utilization, 1),
            }
        )
    return result


@app.put(
    "/api/teams/{team_id}/members/{member_user_id}/capacity",
    response_model=schemas.TeamMemberCapacityResponse,
)
def update_team_member_capacity(
    team_id: int,
    member_user_id: int,
    payload: schemas.TeamMemberCapacityUpdate,
    user=Depends(get_current_user),
    db: Session = Depends(get_db),
):
    require_team_manager(db, team_id, user.id)
    membership = get_membership(db, team_id, member_user_id)
    if membership is None:
        raise HTTPException(status_code=404, detail="Workspace member not found.")
    capacity = (
        db.query(models.TeamMemberCapacity)
        .filter(
            models.TeamMemberCapacity.team_id == team_id,
            models.TeamMemberCapacity.user_id == member_user_id,
        )
        .first()
    )
    if capacity is None:
        capacity = models.TeamMemberCapacity(
            team_id=team_id,
            user_id=member_user_id,
            weekly_capacity_hours=payload.weekly_capacity_hours,
        )
        db.add(capacity)
    else:
        capacity.weekly_capacity_hours = payload.weekly_capacity_hours
    record_audit(
        db,
        "member_capacity_updated",
        "team_member",
        entity_id=member_user_id,
        team_id=team_id,
        actor_user_id=user.id,
        details={"weekly_capacity_hours": payload.weekly_capacity_hours},
    )
    db.commit()
    db.refresh(capacity)
    entries = list_team_capacity(team_id, user, db)
    return next(item for item in entries if item["user_id"] == member_user_id)


@app.get(
    "/api/teams/{team_id}/saved-filters",
    response_model=List[schemas.SavedTaskFilterResponse],
)
def list_saved_task_filters(
    team_id: int,
    user=Depends(get_current_user),
    db: Session = Depends(get_db),
):
    require_team_membership(db, team_id, user.id)
    saved_filters = (
        db.query(models.SavedTaskFilter)
        .filter(
            models.SavedTaskFilter.team_id == team_id,
            models.SavedTaskFilter.user_id == user.id,
        )
        .order_by(models.SavedTaskFilter.name.asc())
        .all()
    )
    return [
        {
            "id": saved_filter.id,
            "name": saved_filter.name,
            "filters": json.loads(saved_filter.filters),
            "created_at": saved_filter.created_at,
        }
        for saved_filter in saved_filters
    ]


@app.post(
    "/api/teams/{team_id}/saved-filters",
    response_model=schemas.SavedTaskFilterResponse,
    status_code=201,
)
def create_saved_task_filter(
    team_id: int,
    payload: schemas.SavedTaskFilterCreate,
    user=Depends(get_current_user),
    db: Session = Depends(get_db),
):
    require_team_membership(db, team_id, user.id)
    supported_filters = {
        "q",
        "status",
        "priority",
        "owner_id",
        "responsible_person",
        "category",
        "project",
        "project_id",
        "department_id",
        "risk_level",
        "task_type",
        "due_from",
        "due_to",
        "mine",
        "scope",
        "sort",
    }
    if not set(payload.filters).issubset(supported_filters):
        raise HTTPException(status_code=422, detail="Saved filter contains an unsupported field.")
    existing = (
        db.query(models.SavedTaskFilter)
        .filter(
            models.SavedTaskFilter.team_id == team_id,
            models.SavedTaskFilter.user_id == user.id,
            models.SavedTaskFilter.name == payload.name,
        )
        .first()
    )
    if existing:
        raise HTTPException(status_code=409, detail="A saved filter already uses that name.")
    saved_filter = models.SavedTaskFilter(
        team_id=team_id,
        user_id=user.id,
        name=payload.name,
        filters=json.dumps(payload.filters, sort_keys=True),
    )
    db.add(saved_filter)
    db.commit()
    db.refresh(saved_filter)
    return {
        "id": saved_filter.id,
        "name": saved_filter.name,
        "filters": json.loads(saved_filter.filters),
        "created_at": saved_filter.created_at,
    }


@app.delete(
    "/api/teams/{team_id}/saved-filters/{filter_id}",
    status_code=204,
)
def delete_saved_task_filter(
    team_id: int,
    filter_id: int,
    user=Depends(get_current_user),
    db: Session = Depends(get_db),
):
    require_team_membership(db, team_id, user.id)
    saved_filter = (
        db.query(models.SavedTaskFilter)
        .filter(
            models.SavedTaskFilter.id == filter_id,
            models.SavedTaskFilter.team_id == team_id,
            models.SavedTaskFilter.user_id == user.id,
        )
        .first()
    )
    if saved_filter is None:
        raise HTTPException(status_code=404, detail="Saved filter not found.")
    db.delete(saved_filter)
    db.commit()
    return Response(status_code=204)


@app.get(
    "/api/notifications",
    response_model=List[schemas.NotificationResponse],
)
def list_notifications(
    team_id: int,
    user=Depends(get_current_user),
    db: Session = Depends(get_db),
):
    require_team_membership(db, team_id, user.id)
    return (
        db.query(models.Notification)
        .filter(
            models.Notification.team_id == team_id,
            models.Notification.user_id == user.id,
            models.Notification.in_app_enabled.is_(True),
        )
        .order_by(
            models.Notification.read_at.is_(None).desc(),
            models.Notification.created_at.desc(),
            models.Notification.id.desc(),
        )
        .limit(100)
        .all()
    )


@app.patch("/api/notifications/{notification_id}/read", status_code=204)
def mark_notification_read(
    notification_id: int,
    user=Depends(get_current_user),
    db: Session = Depends(get_db),
):
    notification = (
        db.query(models.Notification)
        .filter(
            models.Notification.id == notification_id,
            models.Notification.user_id == user.id,
        )
        .first()
    )
    if notification is None:
        raise HTTPException(status_code=404, detail="Notification not found.")
    require_team_membership(db, notification.team_id, user.id)
    if notification.read_at is None:
        notification.read_at = datetime.now(timezone.utc)
        db.commit()
    return Response(status_code=204)


@app.patch("/api/notifications/read-all", status_code=204)
def mark_all_notifications_read(
    team_id: int,
    user=Depends(get_current_user),
    db: Session = Depends(get_db),
):
    require_team_membership(db, team_id, user.id)
    (
        db.query(models.Notification)
        .filter(
            models.Notification.team_id == team_id,
            models.Notification.user_id == user.id,
            models.Notification.in_app_enabled.is_(True),
            models.Notification.read_at.is_(None),
        )
        .update(
            {models.Notification.read_at: datetime.now(timezone.utc)},
            synchronize_session=False,
        )
    )
    db.commit()
    return Response(status_code=204)


@app.get(
    "/api/teams/{team_id}/members",
    response_model=List[schemas.TeamMemberResponse],
)
def list_team_members(
    team_id: int,
    user=Depends(get_current_user),
    db: Session = Depends(get_db),
):
    require_team_membership(db, team_id, user.id)
    memberships = (
        db.query(models.TeamMembership)
        .filter(models.TeamMembership.team_id == team_id)
        .join(models.TeamMembership.user)
        .order_by(models.User.display_name.asc())
        .all()
    )
    return [
        {
            "user_id": membership.user_id,
            "email": membership.user.email,
            "display_name": membership.user.display_name,
            "role": membership.role,
        }
        for membership in memberships
    ]


@app.get(
    "/api/teams/{team_id}/history",
    response_model=List[schemas.TeamHistoryResponse],
)
def list_team_history(
    team_id: int,
    user=Depends(get_current_user),
    db: Session = Depends(get_db),
):
    require_team_membership(db, team_id, user.id)
    entries = (
        db.query(models.TeamHistory)
        .filter(models.TeamHistory.team_id == team_id)
        .order_by(models.TeamHistory.created_at.desc(), models.TeamHistory.id.desc())
        .all()
    )
    return [
        {
            "id": entry.id,
            "action": entry.action,
            "details": json.loads(entry.details),
            "actor": entry.actor.display_name,
            "created_at": entry.created_at,
        }
        for entry in entries
    ]


@app.get(
    "/api/teams/{team_id}/activity",
    response_model=List[schemas.TeamActivityResponse],
)
def list_team_activity(
    team_id: int,
    limit: int = 20,
    user=Depends(get_current_user),
    db: Session = Depends(get_db),
):
    require_team_membership(db, team_id, user.id)
    limit = max(1, min(limit, 100))
    rows = (
        db.query(models.TaskHistory, models.Task.title)
        .join(models.Task, models.Task.id == models.TaskHistory.task_id)
        .options(joinedload(models.TaskHistory.actor))
        .filter(models.Task.team_id == team_id)
        .order_by(models.TaskHistory.created_at.desc(), models.TaskHistory.id.desc())
        .limit(limit)
        .all()
    )
    return [
        {
            "id": entry.id,
            "task_id": entry.task_id,
            "task_title": title,
            "action": entry.action,
            "details": json.loads(entry.details),
            "actor": entry.actor.display_name,
            "created_at": entry.created_at,
        }
        for entry, title in rows
    ]


@app.post(
    "/api/teams/{team_id}/members",
    response_model=schemas.TeamMemberResponse,
    status_code=201,
)
def add_team_member(
    team_id: int,
    payload: schemas.TeamMemberCreate,
    user=Depends(get_current_user),
    db: Session = Depends(get_db),
):
    membership = require_team_membership(db, team_id, user.id)
    if membership.role != "Administrator":
        raise HTTPException(status_code=403, detail="Only administrators can manage team members.")
    member = db.query(models.User).filter(models.User.email == payload.email).first()
    if member is None:
        raise HTTPException(
            status_code=404,
            detail="No account uses that email. Ask them to register, then add them to the team.",
        )
    if get_membership(db, team_id, member.id):
        raise HTTPException(status_code=409, detail="That user is already a team member.")
    db.add(
        models.TeamMembership(
            team_id=team_id,
            user_id=member.id,
            role=payload.role,
        )
    )
    record_team_history(
        db,
        team_id,
        user.id,
        "member_added",
        {"user_id": member.id, "email": member.email, "role": payload.role},
    )
    db.commit()
    return {
        "user_id": member.id,
        "email": member.email,
        "display_name": member.display_name,
        "role": payload.role,
    }


@app.patch(
    "/api/teams/{team_id}/members/{member_user_id}",
    response_model=schemas.TeamMemberResponse,
)
def update_team_member_role(
    team_id: int,
    member_user_id: int,
    payload: schemas.TeamMemberRoleUpdate,
    user=Depends(get_current_user),
    db: Session = Depends(get_db),
):
    membership = require_team_membership(db, team_id, user.id)
    if membership.role != "Administrator":
        raise HTTPException(status_code=403, detail="Only administrators can manage team members.")
    target = get_membership(db, team_id, member_user_id)
    if target is None:
        raise HTTPException(status_code=404, detail="Team member not found.")
    if target.role == "Administrator" and payload.role != "Administrator":
        admin_count = (
            db.query(models.TeamMembership)
            .filter(
                models.TeamMembership.team_id == team_id,
                models.TeamMembership.role == "Administrator",
            )
            .count()
        )
        if admin_count == 1:
            raise HTTPException(
                status_code=409,
                detail="A team must retain at least one administrator.",
            )
    previous_role = target.role
    if previous_role != payload.role:
        target.role = payload.role
        record_team_history(
            db,
            team_id,
            user.id,
            "member_role_changed",
            {
                "user_id": target.user_id,
                "email": target.user.email,
                "before": previous_role,
                "after": payload.role,
            },
        )
        db.commit()
    return {
        "user_id": target.user_id,
        "email": target.user.email,
        "display_name": target.user.display_name,
        "role": target.role,
    }


@app.delete("/api/teams/{team_id}/members/{member_user_id}", status_code=204)
def remove_team_member(
    team_id: int,
    member_user_id: int,
    user=Depends(get_current_user),
    db: Session = Depends(get_db),
):
    membership = require_team_membership(db, team_id, user.id)
    if membership.role != "Administrator":
        raise HTTPException(status_code=403, detail="Only administrators can manage team members.")
    target = get_membership(db, team_id, member_user_id)
    if target is None:
        raise HTTPException(status_code=404, detail="Team member not found.")
    if target.role == "Administrator":
        admin_count = (
            db.query(models.TeamMembership)
            .filter(
                models.TeamMembership.team_id == team_id,
                models.TeamMembership.role == "Administrator",
            )
            .count()
        )
        if admin_count == 1:
            raise HTTPException(
                status_code=409,
                detail="A team must retain at least one administrator.",
            )
    record_team_history(
        db,
        team_id,
        user.id,
        "member_removed",
        {"user_id": target.user_id, "email": target.user.email, "role": target.role},
    )
    tasks = db.query(models.Task).filter(models.Task.team_id == team_id).all()
    for task in tasks:
        if task.risk_owner_id == member_user_id:
            task.risk_owner_id = None
            record_history(
                db,
                task.id,
                user.id,
                "updated",
                {
                    "before": {"risk_owner_id": member_user_id},
                    "after": {"risk_owner_id": None},
                },
            )
        assignments = [
            item for item in task.assignments if item.user_id == member_user_id
        ]
        if assignments:
            previous = [
                {"user_id": item.user_id, "role": item.role}
                for item in task.assignments
            ]
            removed_owner = any(item.role == "Owner" for item in assignments)
            for assignment in assignments:
                db.delete(assignment)
            next_assignments = [item for item in previous if item["user_id"] != member_user_id]
            if removed_owner:
                replacement = (
                    db.query(models.TeamMembership)
                    .filter(
                        models.TeamMembership.team_id == team_id,
                        models.TeamMembership.role == "Administrator",
                        models.TeamMembership.user_id != member_user_id,
                    )
                    .order_by(models.TeamMembership.user_id.asc())
                    .first()
                )
                if replacement is None:
                    raise HTTPException(
                        status_code=409,
                        detail="Assign a new task Owner before removing this member.",
                    )
                existing_assignment = (
                    db.query(models.TaskAssignment)
                    .filter(
                        models.TaskAssignment.task_id == task.id,
                        models.TaskAssignment.user_id == replacement.user_id,
                    )
                    .first()
                )
                if existing_assignment:
                    existing_assignment.role = "Owner"
                    existing_assignment.assigned_by_id = user.id
                else:
                    db.add(
                        models.TaskAssignment(
                            task_id=task.id,
                            user_id=replacement.user_id,
                            role="Owner",
                            assigned_by_id=user.id,
                        )
                    )
                next_assignments.append(
                    {"user_id": replacement.user_id, "role": "Owner"}
                )
            record_history(
                db,
                task.id,
                user.id,
                "assigned" if removed_owner else "unassigned",
                {"before": previous, "after": next_assignments},
            )
    db.delete(target)
    db.commit()
    return Response(status_code=204)


TASK_SCOPES = {"open", "overdue", "blocked", "done", "all"}
TASK_SORTS = {"due", "-due", "start", "priority", "-priority", "updated", "title"}
MAX_TASK_PAGE_SIZE = 500


def task_week_boundaries(today=None):
    today = today or date.today()
    week_end = today + timedelta(days=6 - today.weekday())
    return today, week_end, week_end + timedelta(days=7)


def task_scope_condition(scope, today=None):
    today = today or date.today()
    closed = FINISHED_STATUSES | {"Cancelled"}
    if scope == "open":
        return models.Task.status.notin_(closed)
    if scope == "overdue":
        return (models.Task.status.notin_(closed)) & (models.Task.due_date < today)
    if scope == "blocked":
        return models.Task.status == "Blocked"
    if scope == "done":
        return models.Task.status.in_(closed)
    return None


def build_task_query(
    db,
    user,
    team_id=None,
    q=None,
    status=None,
    exact_status=False,
    priority=None,
    owner_id=None,
    responsible_person=None,
    category=None,
    project=None,
    project_id=None,
    without_project=False,
    department_id=None,
    risk_level=None,
    task_type=None,
    due_from=None,
    due_to=None,
    mine=False,
    active_from=None,
    active_to=None,
):
    if q and len(q) > 120:
        raise HTTPException(status_code=422, detail="Search text cannot exceed 120 characters.")
    if due_from and due_to and due_from > due_to:
        raise HTTPException(
            status_code=422,
            detail="The due-date start must be on or before the end date.",
        )
    if active_from and active_to and active_from > active_to:
        raise HTTPException(
            status_code=422,
            detail="The timeline start must be on or before the end date.",
        )
    memberships = (
        db.query(models.TeamMembership)
        .filter(models.TeamMembership.user_id == user.id)
        .all()
    )
    allowed_team_ids = {membership.team_id for membership in memberships}
    if team_id is not None:
        require_team_membership(db, team_id, user.id)
        allowed_team_ids = {team_id}
    query = db.query(models.Task).filter(models.Task.team_id.in_(allowed_team_ids))
    if status == "Overdue" and not exact_status:
        query = query.filter(task_scope_condition("overdue"))
    elif status:
        query = query.filter(models.Task.status == status)
    if priority:
        query = query.filter(models.Task.priority == priority)
    if owner_id is not None:
        owner_match = (
            db.query(models.TaskAssignment.id)
            .filter(
                models.TaskAssignment.task_id == models.Task.id,
                models.TaskAssignment.user_id == owner_id,
                models.TaskAssignment.role == "Owner",
            )
            .exists()
        )
        query = query.filter(owner_match)
    if mine:
        mine_match = (
            db.query(models.TaskAssignment.id)
            .filter(
                models.TaskAssignment.task_id == models.Task.id,
                models.TaskAssignment.user_id == user.id,
                models.TaskAssignment.role != "Observer",
            )
            .exists()
        )
        query = query.filter(mine_match)
    if responsible_person and responsible_person.strip():
        query = query.filter(
            models.Task.responsible_person.ilike(
                escaped_like_pattern(responsible_person), escape="\\"
            )
        )
    for field, value in (
        ("category", category),
        ("project", project),
        ("risk_level", risk_level),
        ("task_type", task_type),
    ):
        if value:
            query = query.filter(getattr(models.Task, field) == value)
    if project_id is not None:
        query = query.filter(models.Task.project_id == project_id)
    if without_project:
        if project_id is not None:
            raise HTTPException(status_code=422, detail="Choose a project or tasks without a project, not both.")
        query = query.filter(models.Task.project_id.is_(None))
    if department_id is not None:
        query = query.filter(models.Task.department_id == department_id)
    if due_from:
        query = query.filter(models.Task.due_date >= due_from)
    if due_to:
        query = query.filter(models.Task.due_date <= due_to)
    if active_from:
        query = query.filter(models.Task.due_date >= active_from)
    if active_to:
        query = query.filter(models.Task.start_date <= active_to)
    if q and q.strip():
        search_pattern = escaped_like_pattern(q)
        assignment_match = (
            db.query(models.TaskAssignment.id)
            .join(models.User, models.User.id == models.TaskAssignment.user_id)
            .filter(
                models.TaskAssignment.task_id == models.Task.id,
                or_(
                    models.User.display_name.ilike(search_pattern, escape="\\"),
                    models.User.email.ilike(search_pattern, escape="\\"),
                ),
            )
            .exists()
        )
        query = query.filter(
            or_(
                models.Task.title.ilike(search_pattern, escape="\\"),
                models.Task.description.ilike(search_pattern, escape="\\"),
                models.Task.responsible_person.ilike(search_pattern, escape="\\"),
                models.Task.category.ilike(search_pattern, escape="\\"),
                models.Task.project.ilike(search_pattern, escape="\\"),
                models.Task.project_record.has(
                    models.Project.program.ilike(search_pattern, escape="\\")
                ),
                models.Task.department.has(
                    models.Department.name.ilike(search_pattern, escape="\\")
                ),
                models.Task.task_type.ilike(search_pattern, escape="\\"),
                models.Task.risk_category.ilike(search_pattern, escape="\\"),
                models.Task.risk_level.ilike(search_pattern, escape="\\"),
                models.Task.mitigation_plan.ilike(search_pattern, escape="\\"),
                assignment_match,
            )
        )
    return query, memberships


def task_sort_columns(sort, priorities):
    if sort == "priority" or sort == "-priority":
        rank = case(
            {value: index for index, value in enumerate(priorities)},
            value=models.Task.priority,
            else_=-1,
        )
        primary = rank.desc() if sort == "priority" else rank.asc()
        return [primary, models.Task.due_date.asc(), models.Task.id.asc()]
    if sort == "-due":
        return [models.Task.due_date.desc(), models.Task.id.desc()]
    if sort == "start":
        return [models.Task.start_date.asc(), models.Task.due_date.asc(), models.Task.id.asc()]
    if sort == "updated":
        return [models.Task.updated_at.desc(), models.Task.id.desc()]
    if sort == "title":
        return [func.lower(models.Task.title).asc(), models.Task.id.asc()]
    return [models.Task.due_date.asc(), models.Task.id.asc()]


def task_filter_params(
    team_id: Optional[int] = None,
    q: Optional[str] = None,
    status: Optional[str] = None,
    exact_status: bool = False,
    priority: Optional[str] = None,
    owner_id: Optional[int] = None,
    responsible_person: Optional[str] = None,
    category: Optional[str] = None,
    project: Optional[str] = None,
    project_id: Optional[int] = None,
    without_project: bool = False,
    department_id: Optional[int] = None,
    risk_level: Optional[str] = None,
    task_type: Optional[str] = None,
    due_from: Optional[date] = None,
    due_to: Optional[date] = None,
    mine: bool = False,
    active_from: Optional[date] = None,
    active_to: Optional[date] = None,
):
    return {
        "team_id": team_id,
        "q": q,
        "status": status,
        "exact_status": exact_status,
        "priority": priority,
        "owner_id": owner_id,
        "responsible_person": responsible_person,
        "category": category,
        "project": project,
        "project_id": project_id,
        "without_project": without_project,
        "department_id": department_id,
        "risk_level": risk_level,
        "task_type": task_type,
        "due_from": due_from,
        "due_to": due_to,
        "mine": mine,
        "active_from": active_from,
        "active_to": active_to,
    }


def validate_task_scope(scope):
    if scope is not None and scope not in TASK_SCOPES:
        raise HTTPException(status_code=422, detail="Unsupported task scope.")


@app.get("/api/tasks", response_model=List[schemas.TaskResponse])
def list_tasks(
    response: Response,
    filters: dict = Depends(task_filter_params),
    scope: Optional[str] = None,
    sort: str = "due",
    limit: Optional[int] = None,
    offset: int = 0,
    user=Depends(get_current_user),
    db: Session = Depends(get_db),
):
    validate_task_scope(scope)
    if sort not in TASK_SORTS:
        raise HTTPException(status_code=422, detail="Unsupported task sort.")
    if limit is not None and not 1 <= limit <= MAX_TASK_PAGE_SIZE:
        raise HTTPException(
            status_code=422,
            detail="Page size must be between 1 and {}.".format(MAX_TASK_PAGE_SIZE),
        )
    if offset < 0:
        raise HTTPException(status_code=422, detail="Offset cannot be negative.")
    query, memberships = build_task_query(db, user, **filters)
    scope_condition = task_scope_condition(scope)
    if scope_condition is not None:
        query = query.filter(scope_condition)
    total = query.order_by(None).count()
    response.headers["X-Total-Count"] = str(total)
    team_id = filters["team_id"]
    priorities = (
        team_configuration(db, team_id)["lookups"]["priorities"]
        if team_id is not None
        else DEFAULT_LOOKUPS["priorities"]
    )
    query = query.options(
        joinedload(models.Task.assignments).joinedload(models.TaskAssignment.user),
        joinedload(models.Task.risk_owner),
        joinedload(models.Task.department),
        joinedload(models.Task.project_record),
        joinedload(models.Task.effort_entries),
        joinedload(models.Task.closure_approvals),
    ).order_by(*task_sort_columns(sort, priorities))
    if offset:
        query = query.offset(offset)
    if limit is not None:
        query = query.limit(limit)
    tasks = query.all()
    role_by_team = {membership.team_id: membership.role for membership in memberships}
    if team_id is not None:
        role_by_team[team_id] = get_membership(db, team_id, user.id).role
    configurations = {
        task_team_id: team_configuration(db, task_team_id)
        for task_team_id in {task.team_id for task in tasks}
    }
    return [
        task_response(
            task,
            role_by_team[task.team_id],
            configurations[task.team_id],
        )
        for task in tasks
    ]


@app.get("/api/tasks/summary", response_model=schemas.TaskSummaryResponse)
def summarize_tasks(
    filters: dict = Depends(task_filter_params),
    scope: str = "open",
    user=Depends(get_current_user),
    db: Session = Depends(get_db),
):
    validate_task_scope(scope)
    query, _memberships = build_task_query(db, user, **filters)
    today, week_end, next_week_end = task_week_boundaries()
    closed = FINISHED_STATUSES | {"Cancelled"}
    is_open = models.Task.status.notin_(closed)

    def count_when(condition):
        return func.coalesce(func.sum(case((condition, 1), else_=0)), 0)

    scoped = task_scope_condition(scope, today)
    in_scope = scoped if scoped is not None else text("1=1")
    row = query.with_entities(
        count_when(is_open),
        count_when(task_scope_condition("overdue", today)),
        count_when(models.Task.status == "Blocked"),
        count_when(models.Task.status.in_(closed)),
        func.count(models.Task.id),
        count_when(in_scope & (models.Task.due_date < today)),
        count_when(in_scope & (models.Task.due_date >= today) & (models.Task.due_date <= week_end)),
        count_when(in_scope & (models.Task.due_date > week_end) & (models.Task.due_date <= next_week_end)),
        count_when(in_scope & (models.Task.due_date > next_week_end)),
    ).order_by(None).one()
    values = [int(value or 0) for value in row]
    scopes = dict(zip(["open", "overdue", "blocked", "done", "all"], values[:5]))
    return {
        "scope": scope,
        "total": scopes[scope],
        "scopes": scopes,
        "buckets": dict(zip(["overdue", "this_week", "next_week", "later"], values[5:])),
        "today": today,
        "week_end": week_end,
        "next_week_end": next_week_end,
    }


@app.get("/api/tasks/{task_id}", response_model=schemas.TaskResponse)
def get_task(
    task_id: int,
    user=Depends(get_current_user),
    db: Session = Depends(get_db),
):
    task, membership = require_task_access(db, task_id, user)
    return task_response(task, membership.role, team_configuration(db, task.team_id))


@app.get("/api/reports", response_model=schemas.TaskManagementReport)
def get_task_management_report(
    team_id: int,
    user=Depends(get_current_user),
    db: Session = Depends(get_db),
):
    require_team_membership(db, team_id, user.id)
    team = db.query(models.Team).filter(models.Team.id == team_id).first()
    configuration = team_configuration(db, team_id)
    tasks = (
        db.query(models.Task)
        .options(
            joinedload(models.Task.risk_owner),
            joinedload(models.Task.department),
            joinedload(models.Task.project_record),
            joinedload(models.Task.effort_entries),
        )
        .filter(models.Task.team_id == team_id)
        .order_by(models.Task.due_date.asc(), models.Task.id.asc())
        .all()
    )
    task_ids = [task.id for task in tasks]
    assignments_by_task = defaultdict(list)
    assignments = (
        db.query(models.TaskAssignment, models.User)
        .join(models.User, models.User.id == models.TaskAssignment.user_id)
        .filter(models.TaskAssignment.task_id.in_(task_ids))
        .all()
    )
    for assignment, assigned_user in assignments:
        assignments_by_task[assignment.task_id].append(
            {
                "user_id": assigned_user.id,
                "display_name": assigned_user.display_name,
                "role": assignment.role,
            }
        )
    actual_effort_by_task = defaultdict(float)
    if task_ids:
        for task_id, hours in (
            db.query(
                models.TaskEffortEntry.task_id,
                func.sum(models.TaskEffortEntry.hours),
            )
            .filter(models.TaskEffortEntry.task_id.in_(task_ids))
            .group_by(models.TaskEffortEntry.task_id)
            .all()
        ):
            actual_effort_by_task[task_id] = float(hours or 0)

    events_by_task = defaultdict(list)
    if task_ids:
        history = (
            db.query(models.TaskHistory)
            .filter(models.TaskHistory.task_id.in_(task_ids))
            .order_by(
                models.TaskHistory.created_at.asc(),
                models.TaskHistory.id.asc(),
            )
            .all()
        )
        for entry in history:
            events_by_task[entry.task_id].append(
                (entry.action, json.loads(entry.details), entry.created_at)
            )

    completion_times = {}
    started_times = {}
    reopened_task_ids = set()
    for task in tasks:
        for action, details, happened_at in events_by_task[task.id]:
            before = details.get("before")
            after = details.get("after")
            # Assignment history stores lists of assignments rather than field snapshots.
            before_status = before.get("status") if isinstance(before, dict) else None
            after_status = after.get("status") if isinstance(after, dict) else None
            if action == "created":
                created_status = details.get("status")
                if created_status in FINISHED_STATUSES:
                    completion_times[task.id] = happened_at
                if created_status == "In Progress":
                    started_times.setdefault(task.id, happened_at)
            if action != "updated" or after_status is None:
                continue
            if after_status in FINISHED_STATUSES and before_status not in FINISHED_STATUSES:
                completion_times[task.id] = happened_at
            if after_status == "In Progress":
                started_times.setdefault(task.id, happened_at)
            if before_status in FINISHED_STATUSES and after_status not in FINISHED_STATUSES:
                reopened_task_ids.add(task.id)
        if task.status in FINISHED_STATUSES and task.id not in completion_times:
            completion_times[task.id] = task.updated_at or task.created_at

    today = date.today()
    due_soon_limit = today + timedelta(days=7)
    open_statuses = set(configuration["lookups"]["statuses"]) - FINISHED_STATUSES - {"Cancelled"}
    report_tasks = []
    completed_records = []
    for task in tasks:
        completion_at = completion_times.get(task.id)
        completion_days = (
            max(0, (completion_at.date() - task.start_date).days)
            if completion_at
            else None
        )
        lead_time_days = (
            max(0, (completion_at.date() - task.created_at.date()).days)
            if completion_at
            else None
        )
        delay_days = (
            max(0, (completion_at.date() - task.due_date).days)
            if completion_at
            else None
        )
        completed_on_time = (
            completion_at.date() <= task.due_date if completion_at else None
        )
        is_overdue = task.status in open_statuses and task.due_date < today
        task_assignments = assignments_by_task[task.id]
        owner = next(
            (
                assignment["display_name"]
                for assignment in task_assignments
                if assignment["role"] == "Owner"
            ),
            None,
        )
        report_tasks.append(
            {
                "id": task.id,
                "title": task.title,
                "status": task.status,
                "priority": task.priority,
                "owner": owner,
                "assigned_to": sorted(
                    {assignment["display_name"] for assignment in task_assignments}
                ),
                "responsible_person": task.responsible_person,
                "category": task.category,
                "project": task.project,
                "department": task.department.name if task.department else None,
                "program": task.project_record.program if task.project_record else None,
                "estimated_effort_hours": task.estimated_effort_hours,
                "remaining_effort_hours": task.remaining_effort_hours,
                "actual_effort_hours": round(actual_effort_by_task[task.id], 1),
                "risk_level": task.risk_level,
                "risk_category": task.risk_category,
                "risk_impact": task.risk_impact,
                "risk_probability": task.risk_probability,
                "mitigation_plan": task.mitigation_plan,
                "risk_owner": (
                    task.risk_owner.display_name if task.risk_owner else None
                ),
                "start_date": task.start_date,
                "due_date": task.due_date,
                "created_at": task.created_at,
                "completed_at": completion_at,
                "completion_days": completion_days,
                "delay_days": delay_days,
                "completed_on_time": completed_on_time,
                "overdue": is_overdue,
            }
        )
        if completion_at:
            completed_records.append(
                {
                    "task": task,
                    "completed_at": completion_at,
                    "completion_days": completion_days,
                    "lead_time_days": lead_time_days,
                    "delay_days": delay_days,
                    "completed_on_time": completed_on_time,
                }
            )

    def counts_for(values, labels):
        counts = defaultdict(int)
        for value in values:
            counts[value] += 1
        return [{"label": label, "count": counts[label]} for label in labels]

    finished_current = [task for task in tasks if task.status in FINISHED_STATUSES]
    late_records = [item for item in completed_records if not item["completed_on_time"]]
    on_time_records = [item for item in completed_records if item["completed_on_time"]]
    delay_values = [item["delay_days"] for item in late_records]
    cycle_values = []
    for item in completed_records:
        started_at = started_times.get(item["task"].id)
        if started_at:
            cycle_values.append(
                max(
                    0,
                    (item["completed_at"] - started_at).total_seconds() / 86400,
                )
            )

    def average(values):
        return round(sum(values) / len(values), 1) if values else None

    summary = {
        "total_tasks": len(tasks),
        "open_tasks": sum(task.status in open_statuses for task in tasks),
        "completed_tasks": len(finished_current),
        "overdue_tasks": sum(item["overdue"] for item in report_tasks),
        "blocked_tasks": sum(task.status == "Blocked" for task in tasks),
        "reopened_tasks": len(reopened_task_ids),
        "due_soon_tasks": sum(
            task.status in open_statuses and today <= task.due_date <= due_soon_limit
            for task in tasks
        ),
        "completed_on_time": len(on_time_records),
        "completed_late": len(late_records),
        "on_time_completion_rate": (
            round(len(on_time_records) * 100 / len(completed_records), 1)
            if completed_records
            else None
        ),
        "average_completion_days": average(
            [item["completion_days"] for item in completed_records]
        ),
        "average_delay_days": average(delay_values),
        "average_lead_time_days": average(
            [item["lead_time_days"] for item in completed_records]
        ),
        "average_cycle_time_days": average(cycle_values),
    }

    month_starts = []
    month_cursor = today.replace(day=1)
    for _ in range(6):
        month_starts.append(month_cursor)
        month_cursor = (month_cursor - timedelta(days=1)).replace(day=1)
    month_starts.reverse()
    trend_counts = {
        month.strftime("%Y-%m"): {"created": 0, "completed": 0}
        for month in month_starts
    }
    for task in tasks:
        created_month = task.created_at.strftime("%Y-%m")
        if created_month in trend_counts:
            trend_counts[created_month]["created"] += 1
    for item in completed_records:
        completed_month = item["completed_at"].strftime("%Y-%m")
        if completed_month in trend_counts:
            trend_counts[completed_month]["completed"] += 1

    memberships = (
        db.query(models.TeamMembership, models.User)
        .join(models.User, models.User.id == models.TeamMembership.user_id)
        .filter(models.TeamMembership.team_id == team_id)
        .order_by(models.User.display_name.asc())
        .all()
    )
    assigned_task_ids_by_user = defaultdict(set)
    for task_id, assigned_user_id in (
        db.query(models.TaskAssignment.task_id, models.TaskAssignment.user_id)
        .join(models.Task, models.Task.id == models.TaskAssignment.task_id)
        .filter(models.Task.team_id == team_id)
        .all()
    ):
        assigned_task_ids_by_user[assigned_user_id].add(task_id)
    total_active_assignments = sum(
        task.status in open_statuses
        for task in tasks
        for assignment in assignments_by_task[task.id]
    )
    task_by_id = {task.id: task for task in tasks}
    planned_effort_by_user = defaultdict(float)
    active_assignment_roles = {"Owner", "Responsible", "Contributor", "Reviewer"}
    for task in tasks:
        if task.status not in open_statuses or not task.remaining_effort_hours:
            continue
        assignee_ids = {
            assignment["user_id"]
            for assignment in assignments_by_task[task.id]
            if assignment["role"] in active_assignment_roles
        }
        if assignee_ids:
            allocation = task.remaining_effort_hours / len(assignee_ids)
            for assignee_id in assignee_ids:
                planned_effort_by_user[assignee_id] += allocation
    week_start = date.today() - timedelta(days=6)
    actual_effort_by_user = dict(
        db.query(
            models.TaskEffortEntry.user_id,
            func.sum(models.TaskEffortEntry.hours),
        )
        .join(models.Task, models.Task.id == models.TaskEffortEntry.task_id)
        .filter(
            models.Task.team_id == team_id,
            func.coalesce(models.TaskEffortEntry.work_date, func.date(models.TaskEffortEntry.created_at)) >= week_start,
        )
        .group_by(models.TaskEffortEntry.user_id)
        .all()
    )
    capacities_by_user = {
        capacity.user_id: capacity.weekly_capacity_hours
        for capacity in db.query(models.TeamMemberCapacity)
        .filter(models.TeamMemberCapacity.team_id == team_id)
        .all()
    }
    workload = []
    for team_membership, member in memberships:
        assigned_ids = assigned_task_ids_by_user[member.id]
        active_count = sum(
            task_by_id[assigned_id].status in open_statuses for assigned_id in assigned_ids
        )
        completed_count = sum(
            task_by_id[assigned_id].status in FINISHED_STATUSES
            for assigned_id in assigned_ids
        )
        weekly_capacity = capacities_by_user.get(member.id, 40.0)
        planned_effort = round(planned_effort_by_user[member.id], 1)
        actual_effort = round(float(actual_effort_by_user.get(member.id) or 0), 1)
        capacity_utilization = round(
            planned_effort * 100 / weekly_capacity, 1
        )
        workload.append(
            {
                "user_id": member.id,
                "display_name": member.display_name,
                "email": member.email,
                "role": team_membership.role,
                "assigned_tasks": len(assigned_ids),
                "active_tasks": active_count,
                "completed_tasks": completed_count,
                "completion_rate": (
                    round(completed_count * 100 / len(assigned_ids), 1)
                    if assigned_ids
                    else 0.0
                ),
                "workload_share": (
                    round(active_count * 100 / total_active_assignments, 1)
                    if total_active_assignments
                    else 0.0
                ),
                "weekly_capacity_hours": weekly_capacity,
                "planned_effort_hours": planned_effort,
                "actual_effort_hours": actual_effort,
                "capacity_utilization_percent": capacity_utilization,
                "overloaded": capacity_utilization > 100,
            }
        )

    accessible_team_ids = [
        row[0]
        for row in db.query(models.TeamMembership.team_id)
        .filter(models.TeamMembership.user_id == user.id)
        .all()
    ]
    task_counts_by_team = dict(
        db.query(models.Task.team_id, func.count(models.Task.id))
        .filter(models.Task.team_id.in_(accessible_team_ids))
        .group_by(models.Task.team_id)
        .all()
    )
    accessible_teams = (
        db.query(models.Team)
        .filter(models.Team.id.in_(accessible_team_ids))
        .order_by(models.Team.name.asc())
        .all()
    )
    project_risks = (
        db.query(models.Project)
        .options(
            joinedload(models.Project.department),
            joinedload(models.Project.risk_owner),
        )
        .filter(models.Project.team_id == team_id)
        .order_by(models.Project.name.asc())
        .all()
    )

    return {
        "team_id": team.id,
        "team_name": team.name,
        "generated_at": datetime.now(timezone.utc),
        "summary": summary,
        "by_status": counts_for(
            [task.status for task in tasks], configuration["lookups"]["statuses"]
        ),
        "by_priority": counts_for(
            [task.priority for task in tasks],
            list(reversed(configuration["lookups"]["priorities"])),
        ),
        "by_risk": counts_for(
            [task.risk_level or "Not assessed" for task in tasks],
            list(reversed(configuration["lookups"]["risk_levels"])) + ["Not assessed"],
        ),
        "workload": workload,
        "trend": [
            {"month": month, **trend_counts[month]}
            for month in trend_counts
        ],
        "teams_by_task_count": [
            {
                "team_id": accessible_team.id,
                "team_name": accessible_team.name,
                "task_count": task_counts_by_team.get(accessible_team.id, 0),
            }
            for accessible_team in accessible_teams
        ],
        "project_risks": [
            {
                "project_id": project.id,
                "project": project.name,
                "program": project.program,
                "department": (
                    project.department.name if project.department else None
                ),
                "risk_level": project.risk_level,
                "risk_impact": project.risk_impact,
                "risk_probability": project.risk_probability,
                "risk_owner": (
                    project.risk_owner.display_name if project.risk_owner else None
                ),
                "mitigation_plan": project.mitigation_plan,
            }
            for project in project_risks
        ],
        "tasks": report_tasks,
    }


@app.post("/api/tasks", response_model=schemas.TaskResponse, status_code=201)
def create_task(
    payload: schemas.TaskCreate,
    team_id: Optional[int] = None,
    user=Depends(get_current_user),
    db: Session = Depends(get_db),
):
    if team_id is None:
        membership = (
            db.query(models.TeamMembership)
            .filter(models.TeamMembership.user_id == user.id)
            .order_by(models.TeamMembership.team_id.asc())
            .first()
        )
        if membership is None:
            raise HTTPException(status_code=404, detail="No team workspace is available.")
    else:
        membership = require_team_membership(db, team_id, user.id)
    if membership.role == "Reader":
        raise HTTPException(status_code=403, detail="Readers cannot create tasks.")
    configuration = team_configuration(db, membership.team_id)
    task_values = payload.dict(exclude={"assignments"})
    validate_task_lookups(db, membership.team_id, task_values, configuration)
    resolve_task_project(db, membership.team_id, task_values)
    if (
        task_values["status"] == "Closed"
        and configuration.get("require_closure_approval", True)
    ):
        raise HTTPException(
            status_code=409,
            detail="Create the task as Completed, then request closure approval.",
        )
    assignment_inputs = payload.assignments
    if assignment_inputs is not None and not can_manage_team(membership.role):
        raise HTTPException(status_code=403, detail="Only administrators and managers can assign team members.")
    if assignment_inputs is None:
        assignment_inputs = [
            schemas.TaskAssignmentInput(user_id=user.id, role="Owner")
        ]
    task = models.Task(
        user_id=user.id,
        team_id=membership.team_id,
        **task_values,
    )
    db.add(task)
    db.flush()
    _previous_assignments, new_assignments = replace_task_assignments(
        db, task, assignment_inputs, user.id
    )
    for assignment in new_assignments:
        if assignment["user_id"] != user.id:
            create_notification(
                db,
                task.team_id,
                assignment["user_id"],
                task.id,
                "task_assigned",
                "You were assigned to {} as {}.".format(
                    task.title, assignment["role"]
                ),
            )
    record_history(
        db,
        task.id,
        user.id,
        "created",
        {
            "title": task.title,
            "status": task.status,
            "team_id": task.team_id,
            "assignments": new_assignments,
        },
    )
    db.commit()
    db.refresh(task)
    return task_response(task, membership.role, configuration)


@app.patch("/api/tasks/{task_id}", response_model=schemas.TaskResponse)
def update_task(
    task_id: int,
    payload: schemas.TaskUpdate,
    user=Depends(get_current_user),
    db: Session = Depends(get_db),
):
    task, membership = require_task_access(db, task_id, user, require_edit=True)
    changes = payload.dict(exclude_unset=True)
    assignment_inputs = changes.pop("assignments", None)
    configuration = team_configuration(db, task.team_id)
    validate_task_lookups(db, task.team_id, changes, configuration)
    resolve_task_project(db, task.team_id, changes)
    if assignment_inputs is not None and not can_manage_team(membership.role):
        raise HTTPException(status_code=403, detail="Only administrators and managers can reassign tasks.")
    target_status = changes.get("status", task.status)
    if target_status != task.status:
        if target_status not in allowed_statuses(
            task.status, membership.role, configuration
        ):
            raise HTTPException(
                status_code=409,
                detail="That status transition is not allowed. Ask a team manager to reopen a completed, closed, or cancelled task.",
            )
        validate_dependency_statuses(db, task, target_status)
        if (
            target_status == "Closed"
            and configuration.get("require_closure_approval", True)
        ):
            raise HTTPException(
                status_code=409,
                detail="Request closure approval before closing this task.",
            )
        if (
            target_status in FINISHED_STATUSES
            and configuration["require_complete_progress"]
            and changes.get("progress_percent", task.progress_percent) < 100
        ):
            raise HTTPException(
                status_code=409,
                detail="Set task progress to 100% before completing it.",
            )
    start_date = changes.get("start_date", task.start_date)
    due_date = changes.get("due_date", task.due_date)
    validate_task_dates(start_date, due_date)
    old_status = task.status
    old_risk_level = task.risk_level
    old_risk_owner_id = task.risk_owner_id
    old_values = {}
    for field, value in changes.items():
        old_value = getattr(task, field)
        if old_value != value:
            old_values[field] = (
                old_value.isoformat() if hasattr(old_value, "isoformat") else old_value
            )
        setattr(task, field, value)
    changed_values = {
        field: value.isoformat() if hasattr(value, "isoformat") else value
        for field, value in changes.items()
        if field in old_values
    }
    if old_values:
        record_history(
            db,
            task.id,
            user.id,
            "updated",
            {"before": old_values, "after": changed_values},
        )
    if assignment_inputs is not None:
        previous_assignments, new_assignments = replace_task_assignments(
            db, task, assignment_inputs, user.id
        )
        if previous_assignments != new_assignments:
            record_history(
                db,
                task.id,
                user.id,
                "assigned",
                {"before": previous_assignments, "after": new_assignments},
            )
            previous_by_user = {
                item["user_id"]: item["role"] for item in previous_assignments
            }
            next_by_user = {
                item["user_id"]: item["role"] for item in new_assignments
            }
            for assignment in new_assignments:
                if (
                    assignment["user_id"] != user.id
                    and previous_by_user.get(assignment["user_id"])
                    != assignment["role"]
                ):
                    create_notification(
                        db,
                        task.team_id,
                        assignment["user_id"],
                        task.id,
                        "task_reassigned",
                        "Your assignment on {} is now {}.".format(
                            task.title, assignment["role"]
                        ),
                    )
            for assignment in previous_assignments:
                if (
                    assignment["user_id"] != user.id
                    and assignment["user_id"] not in next_by_user
                ):
                    create_notification(
                        db,
                        task.team_id,
                        assignment["user_id"],
                        task.id,
                        "task_reassigned",
                        "You are no longer assigned to {}.".format(task.title),
                    )
    if task.status != old_status:
        notify_task_assignees(
            db,
            task,
            user.id,
            "status_changed",
            "{} changed to {}.".format(task.title, task.status),
        )
    risk_levels = configuration["lookups"]["risk_levels"]
    previous_risk_rank = (
        risk_levels.index(old_risk_level) if old_risk_level in risk_levels else -1
    )
    next_risk_rank = (
        risk_levels.index(task.risk_level)
        if task.risk_level in risk_levels
        else -1
    )
    if task.risk_level and next_risk_rank > previous_risk_rank:
        recipients = {
            assignment.user_id
            for assignment in task.assignments
            if assignment.user_id != user.id
        }
        if task.risk_owner_id and task.risk_owner_id != user.id:
            recipients.add(task.risk_owner_id)
        for recipient_id in recipients:
            create_notification(
                db,
                task.team_id,
                recipient_id,
                task.id,
                "risk_increased",
                "Risk on {} increased to {}.".format(
                    task.title, task.risk_level
                ),
            )
    if old_risk_owner_id != task.risk_owner_id and task.risk_owner_id != user.id:
        if task.risk_owner_id is not None:
            create_notification(
                db,
                task.team_id,
                task.risk_owner_id,
                task.id,
                "task_reassigned",
                "You are now the risk owner for {}.".format(task.title),
            )
    db.commit()
    db.refresh(task)
    return task_response(task, membership.role, configuration)


def closure_approval_response(approval):
    return {
        "id": approval.id,
        "task_id": approval.task_id,
        "status": approval.status,
        "requested_by": approval.requested_by.display_name,
        "decided_by": approval.decided_by.display_name if approval.decided_by else None,
        "request_note": approval.request_note,
        "decision_note": approval.decision_note,
        "requested_at": approval.requested_at,
        "decided_at": approval.decided_at,
    }


@app.get(
    "/api/tasks/{task_id}/closure-approvals",
    response_model=List[schemas.TaskClosureApprovalResponse],
)
def list_closure_approvals(
    task_id: int,
    user=Depends(get_current_user),
    db: Session = Depends(get_db),
):
    task, _membership = require_task_access(db, task_id, user)
    approvals = (
        db.query(models.TaskClosureApproval)
        .options(
            joinedload(models.TaskClosureApproval.requested_by),
            joinedload(models.TaskClosureApproval.decided_by),
        )
        .filter(models.TaskClosureApproval.task_id == task.id)
        .order_by(models.TaskClosureApproval.id.desc())
        .all()
    )
    return [closure_approval_response(item) for item in approvals]


@app.post(
    "/api/tasks/{task_id}/closure-approvals",
    response_model=schemas.TaskClosureApprovalResponse,
    status_code=201,
)
def request_closure_approval(
    task_id: int,
    payload: schemas.TaskClosureApprovalCreate,
    user=Depends(get_current_user),
    db: Session = Depends(get_db),
):
    task, membership = require_task_access(db, task_id, user, require_edit=True)
    if task.status != "Completed":
        raise HTTPException(
            status_code=409,
            detail="Complete the task before requesting closure approval.",
        )
    pending = (
        db.query(models.TaskClosureApproval)
        .filter(
            models.TaskClosureApproval.task_id == task.id,
            models.TaskClosureApproval.status == "Pending",
        )
        .first()
    )
    if pending is not None:
        raise HTTPException(status_code=409, detail="A closure approval is already pending.")
    approval = models.TaskClosureApproval(
        task_id=task.id,
        requested_by_id=user.id,
        request_note=payload.request_note,
    )
    db.add(approval)
    db.flush()
    record_history(
        db,
        task.id,
        user.id,
        "closure_approval_requested",
        {"approval_id": approval.id, "note": payload.request_note},
    )
    manager_ids = {
        item.user_id
        for item in db.query(models.TeamMembership)
        .filter(
            models.TeamMembership.team_id == task.team_id,
            models.TeamMembership.role.in_(["Administrator", "Manager"]),
        )
        .all()
        if item.user_id != user.id
    }
    for manager_id in manager_ids:
        create_notification(
            db,
            task.team_id,
            manager_id,
            task.id,
            "approval_requested",
            "Closure approval requested for {}.".format(task.title),
            dedupe_key="approval-request:{}:{}".format(approval.id, manager_id),
        )
    db.commit()
    db.refresh(approval)
    return closure_approval_response(approval)


@app.post(
    "/api/tasks/{task_id}/closure-approvals/{approval_id}",
    response_model=schemas.TaskClosureApprovalResponse,
)
def decide_closure_approval(
    task_id: int,
    approval_id: int,
    payload: schemas.TaskClosureApprovalDecision,
    user=Depends(get_current_user),
    db: Session = Depends(get_db),
):
    task, membership = require_task_access(db, task_id, user)
    if not can_manage_team(membership.role):
        raise HTTPException(status_code=403, detail="Only managers and administrators can approve closure.")
    approval = (
        db.query(models.TaskClosureApproval)
        .options(
            joinedload(models.TaskClosureApproval.requested_by),
            joinedload(models.TaskClosureApproval.decided_by),
        )
        .filter(
            models.TaskClosureApproval.id == approval_id,
            models.TaskClosureApproval.task_id == task.id,
        )
        .first()
    )
    if approval is None:
        raise HTTPException(status_code=404, detail="Closure approval not found.")
    if approval.status != "Pending":
        raise HTTPException(status_code=409, detail="This closure request has already been decided.")
    if approval.requested_by_id == user.id:
        raise HTTPException(status_code=409, detail="A requester cannot approve their own closure request.")
    approval.status = "Approved" if payload.approved else "Rejected"
    approval.decided_by_id = user.id
    approval.decision_note = payload.decision_note
    approval.decided_at = datetime.now(timezone.utc)
    if payload.approved:
        configuration = team_configuration(db, task.team_id)
        if "Closed" not in allowed_statuses(
            task.status, membership.role, configuration
        ):
            raise HTTPException(
                status_code=409,
                detail="The workspace workflow does not allow closing this task.",
            )
        validate_dependency_statuses(db, task, "Closed")
        previous_status = task.status
        task.status = "Closed"
        record_history(
            db,
            task.id,
            user.id,
            "updated",
            {"before": {"status": previous_status}, "after": {"status": "Closed"}},
        )
    else:
        record_history(
            db,
            task.id,
            user.id,
            "closure_approval_rejected",
            {"approval_id": approval.id, "note": payload.decision_note},
        )
    recipients = {
        assignment.user_id
        for assignment in task.assignments
        if assignment.user_id != user.id
    }
    recipients.add(approval.requested_by_id)
    for recipient_id in recipients:
        create_notification(
            db,
            task.team_id,
            recipient_id,
            task.id,
            "approval_decided",
            "Closure approval for {} was {}.".format(
                task.title, approval.status.lower()
            ),
            dedupe_key="approval-decision:{}:{}".format(approval.id, recipient_id),
        )
    db.commit()
    db.refresh(approval)
    return closure_approval_response(approval)


@app.get(
    "/api/tasks/{task_id}/effort",
    response_model=List[schemas.TaskEffortResponse],
)
def list_task_effort(
    task_id: int,
    user=Depends(get_current_user),
    db: Session = Depends(get_db),
):
    task, _membership = require_task_access(db, task_id, user)
    entries = (
        db.query(models.TaskEffortEntry)
        .options(joinedload(models.TaskEffortEntry.user))
        .filter(models.TaskEffortEntry.task_id == task.id)
        .order_by(models.TaskEffortEntry.created_at.desc(), models.TaskEffortEntry.id.desc())
        .all()
    )
    return [
        {
            "id": entry.id,
            "task_id": entry.task_id,
            "user_id": entry.user_id,
            "user_name": entry.user.display_name,
            "hours": entry.hours,
            "note": entry.note,
            "created_at": entry.created_at,
            "work_date": entry.work_date or entry.created_at.date(),
        }
        for entry in entries
    ]


@app.post(
    "/api/tasks/{task_id}/effort",
    response_model=schemas.TaskEffortResponse,
    status_code=201,
)
def add_task_effort(
    task_id: int,
    payload: schemas.TaskEffortCreate,
    user=Depends(get_current_user),
    db: Session = Depends(get_db),
):
    task, _membership = require_task_access(db, task_id, user, require_edit=True)
    entry = models.TaskEffortEntry(
        task_id=task.id,
        user_id=user.id,
        hours=payload.hours,
        note=payload.note,
        work_date=payload.work_date or date.today(),
    )
    db.add(entry)
    if task.remaining_effort_hours is not None:
        task.remaining_effort_hours = max(
            0, task.remaining_effort_hours - payload.hours
        )
    db.flush()
    record_history(
        db,
        task.id,
        user.id,
        "effort_logged",
        {"hours": payload.hours, "note": payload.note},
    )
    db.commit()
    db.refresh(entry)
    return {
        "id": entry.id,
        "task_id": entry.task_id,
        "user_id": entry.user_id,
        "user_name": user.display_name,
        "hours": entry.hours,
        "note": entry.note,
        "created_at": entry.created_at,
        "work_date": entry.work_date or entry.created_at.date(),
    }


@app.get(
    "/api/tasks/{task_id}/dependencies",
    response_model=List[schemas.TaskDependencyResponse],
)
def list_task_dependencies(
    task_id: int,
    user=Depends(get_current_user),
    db: Session = Depends(get_db),
):
    task, _membership = require_task_access(db, task_id, user)
    dependencies = (
        db.query(models.TaskDependency)
        .filter(
            (models.TaskDependency.predecessor_id == task.id)
            | (models.TaskDependency.successor_id == task.id)
        )
        .order_by(models.TaskDependency.id.asc())
        .all()
    )
    return [dependency_response(item, task.id) for item in dependencies]


@app.get(
    "/api/tasks/{task_id}/dependency-chain",
    response_model=schemas.TaskDependencyChainResponse,
)
def get_task_dependency_chain(
    task_id: int,
    user=Depends(get_current_user),
    db: Session = Depends(get_db),
):
    task, _membership = require_task_access(db, task_id, user)
    predecessor_task = aliased(models.Task)
    successor_task = aliased(models.Task)
    dependencies = (
        db.query(models.TaskDependency)
        .join(
            predecessor_task,
            predecessor_task.id == models.TaskDependency.predecessor_id,
        )
        .join(
            successor_task,
            successor_task.id == models.TaskDependency.successor_id,
        )
        .filter(
            predecessor_task.team_id == task.team_id,
            successor_task.team_id == task.team_id,
            models.TaskDependency.dependency_type != "Related To",
        )
        .order_by(models.TaskDependency.id.asc())
        .all()
    )
    prerequisites_by_successor = {}
    downstream_by_predecessor = {}
    related_ids = set()
    for dependency in dependencies:
        prerequisites_by_successor.setdefault(dependency.successor_id, []).append(
            (dependency.predecessor_id, dependency.dependency_type)
        )
        downstream_by_predecessor.setdefault(dependency.predecessor_id, []).append(
            (dependency.successor_id, dependency.dependency_type)
        )

    def collect_chain(graph):
        queue = deque([(task.id, 0)])
        visited = {task.id}
        chain = []
        while queue:
            current_id, distance = queue.popleft()
            for related_id, dependency_type in graph.get(current_id, []):
                if related_id in visited:
                    continue
                visited.add(related_id)
                related_ids.add(related_id)
                chain.append(
                    {
                        "id": related_id,
                        "dependency_type": dependency_type,
                        "distance": distance + 1,
                    }
                )
                queue.append((related_id, distance + 1))
        return chain

    prerequisites = collect_chain(prerequisites_by_successor)
    downstream = collect_chain(downstream_by_predecessor)
    related_tasks = {
        related_task.id: related_task
        for related_task in db.query(models.Task)
        .filter(models.Task.id.in_(related_ids))
        .all()
    }

    def serialize_chain(chain):
        return [
            {
                **item,
                "title": related_tasks[item["id"]].title,
                "status": related_tasks[item["id"]].status,
                "due_date": related_tasks[item["id"]].due_date,
            }
            for item in chain
            if item["id"] in related_tasks
        ]

    return {
        "prerequisites": serialize_chain(prerequisites),
        "downstream": serialize_chain(downstream),
    }


@app.post(
    "/api/tasks/{task_id}/dependencies",
    response_model=schemas.TaskDependencyResponse,
    status_code=201,
)
def add_task_dependency(
    task_id: int,
    payload: schemas.TaskDependencyCreate,
    user=Depends(get_current_user),
    db: Session = Depends(get_db),
):
    task, membership = require_task_access(db, task_id, user, require_edit=True)
    predecessor = (
        db.query(models.Task)
        .filter(
            models.Task.id == payload.depends_on_task_id,
            models.Task.team_id == task.team_id,
        )
        .first()
    )
    if predecessor is None:
        raise HTTPException(status_code=404, detail="Dependency task not found in this workspace.")
    if predecessor.id == task.id:
        raise HTTPException(status_code=422, detail="A task cannot depend on itself.")
    pair = (
        db.query(models.TaskDependency)
        .filter(
            (
                (models.TaskDependency.predecessor_id == predecessor.id)
                & (models.TaskDependency.successor_id == task.id)
            )
            | (
                (models.TaskDependency.predecessor_id == task.id)
                & (models.TaskDependency.successor_id == predecessor.id)
            )
        )
        .first()
    )
    if pair is not None:
        raise HTTPException(status_code=409, detail="These tasks already have a dependency.")
    if payload.dependency_type in ORDERED_DEPENDENCY_TYPES and has_dependency_path(
        db, task.id, predecessor.id
    ):
        raise HTTPException(status_code=409, detail="This dependency would create a cycle.")

    dependency = models.TaskDependency(
        predecessor_id=predecessor.id,
        successor_id=task.id,
        dependency_type=payload.dependency_type,
        created_by_id=user.id,
    )
    db.add(dependency)
    db.flush()
    if task.status in FINISHED_STATUSES:
        reason = dependency_gate_reason(dependency, task.status)
        if reason:
            raise HTTPException(status_code=409, detail=reason)
    record_history(
        db,
        task.id,
        user.id,
        "dependency_added",
        {
            "depends_on_task_id": predecessor.id,
            "depends_on_title": predecessor.title,
            "dependency_type": dependency.dependency_type,
        },
    )
    db.commit()
    db.refresh(dependency)
    return dependency_response(dependency, task.id)


@app.delete(
    "/api/tasks/{task_id}/dependencies/{dependency_id}",
    status_code=204,
)
def remove_task_dependency(
    task_id: int,
    dependency_id: int,
    user=Depends(get_current_user),
    db: Session = Depends(get_db),
):
    task, _membership = require_task_access(db, task_id, user, require_edit=True)
    dependency = (
        db.query(models.TaskDependency)
        .filter(
            models.TaskDependency.id == dependency_id,
            (
                (models.TaskDependency.predecessor_id == task.id)
                | (models.TaskDependency.successor_id == task.id)
            ),
        )
        .first()
    )
    if dependency is None:
        raise HTTPException(status_code=404, detail="Task dependency not found.")
    other_task = (
        dependency.predecessor
        if dependency.successor_id == task.id
        else dependency.successor
    )
    record_history(
        db,
        task.id,
        user.id,
        "dependency_removed",
        {
            "related_task_id": other_task.id,
            "related_task_title": other_task.title,
            "dependency_type": dependency.dependency_type,
        },
    )
    db.delete(dependency)
    db.commit()
    return Response(status_code=204)


@app.get(
    "/api/tasks/{task_id}/history",
    response_model=List[schemas.TaskHistoryResponse],
)
def list_task_history(
    task_id: int,
    user=Depends(get_current_user),
    db: Session = Depends(get_db),
):
    task, _membership = require_task_access(db, task_id, user)
    entries = (
        db.query(models.TaskHistory)
        .filter(models.TaskHistory.task_id == task_id)
        .order_by(models.TaskHistory.created_at.desc(), models.TaskHistory.id.desc())
        .all()
    )
    return [
        {
            "id": entry.id,
            "action": entry.action,
            "details": json.loads(entry.details),
            "actor": entry.actor.display_name,
            "created_at": entry.created_at,
        }
        for entry in entries
    ]


@app.post(
    "/api/tasks/{task_id}/comments",
    response_model=schemas.TaskHistoryResponse,
    status_code=201,
)
def add_task_comment(
    task_id: int,
    payload: schemas.TaskComment,
    user=Depends(get_current_user),
    db: Session = Depends(get_db),
):
    task, _membership = require_task_access(db, task_id, user, require_edit=True)
    entry = models.TaskHistory(
        task_id=task.id,
        user_id=user.id,
        action="comment",
        details=json.dumps({"comment": payload.comment}),
    )
    db.add(entry)
    record_audit(
        db,
        "comment",
        "task",
        entity_id=task.id,
        team_id=task.team_id,
        actor_user_id=user.id,
        details={"comment": payload.comment},
    )
    notify_task_assignees(
        db,
        task,
        user.id,
        "comment_added",
        "New comment on {}.".format(task.title),
    )
    db.commit()
    db.refresh(entry)
    return {
        "id": entry.id,
        "action": entry.action,
        "details": {"comment": payload.comment},
        "actor": user.display_name,
        "created_at": entry.created_at,
    }


@app.delete("/api/tasks/{task_id}", status_code=204)
def delete_task(
    task_id: int,
    user=Depends(get_current_user),
    db: Session = Depends(get_db),
):
    task, _membership = require_task_access(db, task_id, user, require_edit=True)
    if (
        _membership.role not in {"Administrator", "Manager"}
        and task.user_id != user.id
    ):
        raise HTTPException(status_code=403, detail="Only the task creator or a team manager can delete it.")
    record_history(db, task.id, user.id, "deleted", {"title": task.title})
    db.delete(task)
    db.commit()
    return Response(status_code=204)


from .planning import register_routes

register_routes(app)
