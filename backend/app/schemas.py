from datetime import date, datetime
from typing import Dict, List, Optional

from pydantic import BaseModel, Field, constr, root_validator, validator


TASK_STATUSES = {
    "Draft",
    "Open",
    "Assigned",
    "In Progress",
    "Waiting",
    "Blocked",
    "On Hold",
    "Completed",
    "Closed",
    "Cancelled",
}
TASK_PRIORITIES = {"Low", "Medium", "High", "Critical"}
RISK_LEVELS = {"Low", "Medium", "High", "Critical"}
TEAM_ROLES = {"Administrator", "Manager", "Standard User", "Reader"}
TASK_ASSIGNMENT_ROLES = {"Owner", "Responsible", "Contributor", "Reviewer", "Observer"}
TASK_DEPENDENCY_TYPES = {
    "Finish-to-Start",
    "Start-to-Start",
    "Finish-to-Finish",
    "Blocked By",
    "Related To",
}
NOTIFICATION_EVENTS = {
    "task_assigned",
    "task_reassigned",
    "status_changed",
    "comment_added",
    "risk_increased",
    "task_due_soon",
    "task_overdue",
    "approval_requested",
    "approval_decided",
}
NOTIFICATION_CHANNELS = {"in_app", "email", "teams"}


class UserCreate(BaseModel):
    email: str
    password: constr(min_length=8, max_length=128)
    display_name: constr(min_length=1, max_length=100)

    @validator("email")
    def normalize_email(cls, value):
        normalized = value.strip().lower()
        if len(normalized) > 254 or normalized.count("@") != 1:
            raise ValueError("Enter a valid email address.")
        local_part, domain = normalized.split("@")
        if not local_part or "." not in domain or domain.startswith(".") or domain.endswith("."):
            raise ValueError("Enter a valid email address.")
        return normalized

    @validator("display_name")
    def trim_display_name(cls, value):
        value = value.strip()
        if not value:
            raise ValueError("Name cannot be blank.")
        return value


class LoginRequest(BaseModel):
    email: str
    password: str

    @validator("email")
    def normalize_email(cls, value):
        return value.strip().lower()


class UserResponse(BaseModel):
    id: int
    email: str
    display_name: str

    class Config:
        orm_mode = True


class SessionResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    expires_in: int
    user: UserResponse


class TeamCreate(BaseModel):
    name: constr(min_length=1, max_length=100)

    @validator("name")
    def trim_team_name(cls, value):
        value = value.strip()
        if not value:
            raise ValueError("Team name cannot be blank.")
        return value


class TeamMemberCreate(BaseModel):
    email: str
    role: str = "Standard User"

    @validator("email")
    def normalize_member_email(cls, value):
        return value.strip().lower()

    @validator("role")
    def validate_team_role(cls, value):
        if value not in TEAM_ROLES:
            raise ValueError("Choose Administrator, Manager, Standard User, or Reader.")
        return value


class TeamMemberRoleUpdate(BaseModel):
    role: str

    @validator("role")
    def validate_team_role(cls, value):
        if value not in TEAM_ROLES:
            raise ValueError("Choose Administrator, Manager, Standard User, or Reader.")
        return value


class TeamResponse(BaseModel):
    id: int
    name: str
    role: str
    member_count: int


class TeamMemberResponse(BaseModel):
    user_id: int
    email: str
    display_name: str
    role: str


class TeamHistoryResponse(BaseModel):
    id: int
    action: str
    details: Dict[str, object]
    actor: str
    created_at: datetime


class TaskLookups(BaseModel):
    statuses: List[constr(min_length=1, max_length=32)]
    priorities: List[constr(min_length=1, max_length=16)]
    risk_levels: List[constr(min_length=1, max_length=16)]
    risk_categories: List[constr(min_length=1, max_length=32)]
    categories: List[constr(min_length=1, max_length=80)] = Field(default_factory=list)
    task_types: List[constr(min_length=1, max_length=40)]

    @validator(
        "statuses",
        "priorities",
        "risk_levels",
        "risk_categories",
        "categories",
        "task_types",
    )
    def validate_unique_lookup_values(cls, values):
        normalized = [value.strip() for value in values]
        if any(not value for value in normalized):
            raise ValueError("Lookup values cannot be blank.")
        if len(normalized) != len(set(normalized)):
            raise ValueError("Lookup values must be unique.")
        return normalized


class NotificationSettings(BaseModel):
    enabled_events: List[str] = Field(default_factory=list)
    reminder_intervals_days: List[int] = Field(default_factory=list)
    escalation_after_days: List[int] = Field(default_factory=list)
    channels: List[str] = Field(default_factory=lambda: ["in_app"])

    @validator("enabled_events")
    def validate_notification_events(cls, values):
        if len(values) != len(set(values)) or not set(values).issubset(NOTIFICATION_EVENTS):
            raise ValueError("Choose supported, unique notification events.")
        return values

    @validator("reminder_intervals_days")
    def validate_reminder_intervals(cls, values):
        if len(values) != len(set(values)) or any(not 1 <= value <= 30 for value in values):
            raise ValueError("Reminder intervals must be unique values from 1 to 30 days.")
        return sorted(values, reverse=True)

    @validator("escalation_after_days")
    def validate_escalation_intervals(cls, values):
        if len(values) != len(set(values)) or any(not 1 <= value <= 90 for value in values):
            raise ValueError("Escalation intervals must be unique values from 1 to 90 days.")
        return sorted(values)

    @validator("channels")
    def validate_notification_channels(cls, values):
        if len(values) != len(set(values)) or not set(values).issubset(NOTIFICATION_CHANNELS):
            raise ValueError("Choose supported, unique notification channels.")
        return values


class TeamConfiguration(BaseModel):
    lookups: TaskLookups
    status_transitions: Dict[str, List[str]]
    require_complete_progress: bool = False
    require_closure_approval: bool = True
    notifications: NotificationSettings

    @root_validator
    def validate_workflow_configuration(cls, values):
        lookups = values.get("lookups")
        transitions = values.get("status_transitions") or {}
        if lookups is None:
            return values
        statuses = set(lookups.statuses)
        if not lookups.statuses or not lookups.priorities or not lookups.risk_levels or not lookups.task_types:
            raise ValueError("Statuses, priorities, risk levels, and task types cannot be empty.")
        if set(transitions) != statuses:
            raise ValueError("Workflow rules must define every configured status.")
        for current_status, next_statuses in transitions.items():
            if len(next_statuses) != len(set(next_statuses)):
                raise ValueError("Workflow transition targets must be unique.")
            if current_status in next_statuses or not set(next_statuses).issubset(statuses):
                raise ValueError("Workflow transitions must target other configured statuses.")
        if not TASK_STATUSES.issubset(statuses):
            raise ValueError("Keep the built-in task statuses available.")
        if "Medium" not in lookups.priorities or "Task" not in lookups.task_types:
            raise ValueError("Keep Medium priority and Task type available as defaults.")
        return values


class TaskAssignmentInput(BaseModel):
    user_id: int
    role: str

    @validator("role")
    def validate_assignment_role(cls, value):
        if value not in TASK_ASSIGNMENT_ROLES:
            raise ValueError("Choose a supported task assignment role.")
        return value


class TaskAssignmentResponse(BaseModel):
    user_id: int
    email: str
    display_name: str
    role: str


class TaskFields(BaseModel):
    title: Optional[constr(min_length=1, max_length=140)] = None
    description: Optional[constr(max_length=1200)] = None
    status: Optional[constr(min_length=1, max_length=32)] = None
    start_date: Optional[date] = None
    due_date: Optional[date] = None
    priority: Optional[constr(min_length=1, max_length=16)] = None
    responsible_person: Optional[constr(max_length=100)] = None
    category: Optional[constr(max_length=80)] = None
    project: Optional[constr(max_length=120)] = None
    project_id: Optional[int] = None
    department_id: Optional[int] = None
    task_type: constr(min_length=1, max_length=40) = "Task"
    risk_level: Optional[constr(min_length=1, max_length=16)] = None
    risk_category: Optional[constr(max_length=32)] = None
    risk_impact: Optional[constr(min_length=1, max_length=16)] = None
    risk_probability: Optional[constr(min_length=1, max_length=16)] = None
    mitigation_plan: constr(max_length=1200) = ""
    risk_owner_id: Optional[int] = None
    progress_percent: Optional[int] = None
    estimated_effort_hours: Optional[float] = None
    remaining_effort_hours: Optional[float] = None
    assignments: Optional[List[TaskAssignmentInput]] = None

    @validator("title")
    def trim_title(cls, value):
        if value is not None:
            value = value.strip()
            if not value:
                raise ValueError("Task title cannot be blank.")
        return value

    @validator("progress_percent")
    def validate_progress(cls, value):
        if value is not None and not 0 <= value <= 100:
            raise ValueError("Progress must be between 0 and 100.")
        return value

    @validator("estimated_effort_hours", "remaining_effort_hours")
    def validate_effort_hours(cls, value):
        if value is not None and (not 0 <= value <= 100000):
            raise ValueError("Effort must be between 0 and 100000 hours.")
        return value

    @validator("task_type")
    def trim_task_type(cls, value):
        value = value.strip()
        if not value:
            raise ValueError("Task type cannot be blank.")
        return value

    @validator("mitigation_plan")
    def normalize_mitigation_plan(cls, value):
        return value.strip()

    @validator(
        "responsible_person",
        "category",
        "project",
        "risk_level",
        "risk_category",
        "risk_impact",
        "risk_probability",
    )
    def trim_optional_text(cls, value):
        if value is not None:
            value = value.strip()
            return value or None
        return value

    @validator("description")
    def normalize_description(cls, value):
        return value.strip() if value is not None else value


class TaskCreate(TaskFields):
    title: constr(min_length=1, max_length=140)
    start_date: date
    due_date: date
    status: str = "Open"
    priority: str = "Medium"
    task_type: str = "Task"
    progress_percent: int = 0

    @root_validator
    def validate_date_range(cls, values):
        start_date = values.get("start_date")
        due_date = values.get("due_date")
        if start_date and due_date and due_date < start_date:
            raise ValueError("Due date must be on or after the start date.")
        return values


class TaskUpdate(TaskFields):
    @root_validator
    def validate_date_range(cls, values):
        start_date = values.get("start_date")
        due_date = values.get("due_date")
        if start_date and due_date and due_date < start_date:
            raise ValueError("Due date must be on or after the start date.")
        return values


class TaskResponse(BaseModel):
    id: int
    team_id: int
    created_by: int
    title: str
    description: str
    status: str
    start_date: date
    due_date: date
    priority: str
    responsible_person: Optional[str] = None
    category: Optional[str] = None
    project: Optional[str] = None
    project_id: Optional[int] = None
    project_program: Optional[str] = None
    department_id: Optional[int] = None
    department: Optional[str] = None
    task_type: str = "Task"
    risk_level: Optional[str] = None
    risk_category: Optional[str] = None
    risk_impact: Optional[str] = None
    risk_probability: Optional[str] = None
    mitigation_plan: str = ""
    risk_owner_id: Optional[int] = None
    risk_owner: Optional[str] = None
    progress_percent: int
    estimated_effort_hours: Optional[float] = None
    remaining_effort_hours: Optional[float] = None
    actual_effort_hours: float = 0
    closure_approval_status: Optional[str] = None
    assignments: List[TaskAssignmentResponse] = Field(default_factory=list)
    allowed_statuses: List[str] = Field(default_factory=list)
    created_at: datetime
    updated_at: datetime

    class Config:
        orm_mode = True


class TaskSummaryResponse(BaseModel):
    scope: str
    total: int
    scopes: Dict[str, int]
    buckets: Dict[str, int]
    today: date
    week_end: date
    next_week_end: date


class TeamActivityResponse(BaseModel):
    id: int
    task_id: int
    task_title: str
    action: str
    details: Dict[str, object]
    actor: str
    created_at: datetime


class SavedTaskFilterCreate(BaseModel):
    name: constr(min_length=1, max_length=80)
    filters: Dict[str, str]

    @validator("name")
    def trim_saved_filter_name(cls, value):
        value = value.strip()
        if not value:
            raise ValueError("Saved filter name cannot be blank.")
        return value


class SavedTaskFilterResponse(BaseModel):
    id: int
    name: str
    filters: Dict[str, str]
    created_at: datetime


class NotificationResponse(BaseModel):
    id: int
    team_id: int
    task_id: Optional[int] = None
    event: str
    message: str
    read_at: Optional[datetime] = None
    created_at: datetime

    class Config:
        orm_mode = True


class DepartmentCreate(BaseModel):
    name: constr(min_length=1, max_length=100)

    @validator("name")
    def trim_department_name(cls, value):
        value = value.strip()
        if not value:
            raise ValueError("Department name cannot be blank.")
        return value


class DepartmentResponse(BaseModel):
    id: int
    team_id: int
    name: str

    class Config:
        orm_mode = True


class ProjectCreate(BaseModel):
    name: constr(min_length=1, max_length=120)
    department_id: Optional[int] = None
    program: Optional[constr(max_length=120)] = None
    risk_level: Optional[constr(max_length=16)] = None
    risk_impact: Optional[constr(max_length=16)] = None
    risk_probability: Optional[constr(max_length=16)] = None
    mitigation_plan: constr(max_length=1200) = ""
    risk_owner_id: Optional[int] = None

    @validator("name")
    def trim_project_name(cls, value):
        value = value.strip()
        if not value:
            raise ValueError("Project name cannot be blank.")
        return value

    @validator("program", "risk_level", "risk_impact", "risk_probability")
    def trim_project_optional_text(cls, value):
        if value is not None:
            value = value.strip()
            return value or None
        return value

    @validator("mitigation_plan")
    def trim_project_mitigation(cls, value):
        return value.strip()


class ProjectResponse(BaseModel):
    id: int
    team_id: int
    department_id: Optional[int] = None
    department: Optional[str] = None
    name: str
    program: Optional[str] = None
    risk_level: Optional[str] = None
    risk_impact: Optional[str] = None
    risk_probability: Optional[str] = None
    mitigation_plan: str
    risk_owner_id: Optional[int] = None
    risk_owner: Optional[str] = None


class ProjectResourceUpdate(BaseModel):
    weekly_hours: float

    @validator("weekly_hours")
    def validate_weekly_hours(cls, value):
        if not 0 <= value <= 168:
            raise ValueError("Project allocation must be between 0 and 168 hours per week.")
        return value


class ProjectResourceResponse(BaseModel):
    project_id: int
    user_id: int
    weekly_hours: float


class TaskEffortCreate(BaseModel):
    hours: float
    note: constr(max_length=500) = ""
    work_date: Optional[date] = None

    @validator("work_date")
    def validate_work_date(cls, value):
        if value is not None and value > date.today():
            raise ValueError("Work date cannot be in the future.")
        return value

    @validator("hours")
    def validate_logged_hours(cls, value):
        if not 0 < value <= 24:
            raise ValueError("A work entry must be more than 0 and no more than 24 hours.")
        return value

    @validator("note")
    def trim_effort_note(cls, value):
        return value.strip()


class TaskEffortResponse(BaseModel):
    id: int
    task_id: int
    user_id: int
    user_name: str
    hours: float
    note: str
    created_at: datetime
    work_date: date


class TeamMemberCapacityUpdate(BaseModel):
    weekly_capacity_hours: float

    @validator("weekly_capacity_hours")
    def validate_weekly_capacity(cls, value):
        if not 0 < value <= 168:
            raise ValueError("Weekly capacity must be greater than 0 and no more than 168 hours.")
        return value


class TeamMemberCapacityResponse(BaseModel):
    user_id: int
    display_name: str
    weekly_capacity_hours: float
    remaining_effort_hours: float
    actual_effort_hours: float
    capacity_utilization_percent: float


class TaskClosureApprovalCreate(BaseModel):
    request_note: constr(max_length=500) = ""

    @validator("request_note")
    def trim_approval_request_note(cls, value):
        return value.strip()


class TaskClosureApprovalDecision(BaseModel):
    approved: bool
    decision_note: constr(max_length=500) = ""

    @validator("decision_note")
    def trim_approval_decision_note(cls, value):
        return value.strip()


class TaskClosureApprovalResponse(BaseModel):
    id: int
    task_id: int
    status: str
    requested_by: str
    decided_by: Optional[str] = None
    request_note: str
    decision_note: str
    requested_at: datetime
    decided_at: Optional[datetime] = None


class AuditEventResponse(BaseModel):
    id: int
    team_id: Optional[int] = None
    actor_user_id: Optional[int] = None
    actor: Optional[str] = None
    event_type: str
    entity_type: str
    entity_id: Optional[int] = None
    details: Dict[str, object]
    remote_address: Optional[str] = None
    created_at: datetime


class TaskDependencyCreate(BaseModel):
    depends_on_task_id: int
    dependency_type: str

    @validator("dependency_type")
    def validate_dependency_type(cls, value):
        if value not in TASK_DEPENDENCY_TYPES:
            raise ValueError("Choose a supported dependency type.")
        return value


class TaskDependencyResponse(BaseModel):
    id: int
    dependency_type: str
    direction: str
    related_task: Dict[str, object]
    conflict: bool
    conflict_reason: Optional[str] = None


class TaskDependencyChainItem(BaseModel):
    id: int
    title: str
    status: str
    due_date: date
    dependency_type: str
    distance: int


class TaskDependencyChainResponse(BaseModel):
    prerequisites: List[TaskDependencyChainItem]
    downstream: List[TaskDependencyChainItem]


class ReportCount(BaseModel):
    label: str
    count: int


class ReportSummary(BaseModel):
    total_tasks: int
    open_tasks: int
    completed_tasks: int
    overdue_tasks: int
    blocked_tasks: int
    reopened_tasks: int
    due_soon_tasks: int
    completed_on_time: int
    completed_late: int
    on_time_completion_rate: Optional[float] = None
    average_completion_days: Optional[float] = None
    average_delay_days: Optional[float] = None
    average_lead_time_days: Optional[float] = None
    average_cycle_time_days: Optional[float] = None


class ReportTask(BaseModel):
    id: int
    title: str
    status: str
    priority: str
    owner: Optional[str] = None
    assigned_to: List[str]
    responsible_person: Optional[str] = None
    category: Optional[str] = None
    project: Optional[str] = None
    department: Optional[str] = None
    program: Optional[str] = None
    estimated_effort_hours: Optional[float] = None
    remaining_effort_hours: Optional[float] = None
    actual_effort_hours: float = 0
    risk_level: Optional[str] = None
    risk_category: Optional[str] = None
    risk_impact: Optional[str] = None
    risk_probability: Optional[str] = None
    mitigation_plan: str = ""
    risk_owner: Optional[str] = None
    start_date: date
    due_date: date
    created_at: datetime
    completed_at: Optional[datetime] = None
    completion_days: Optional[float] = None
    delay_days: Optional[int] = None
    completed_on_time: Optional[bool] = None
    overdue: bool


class ReportWorkload(BaseModel):
    user_id: int
    display_name: str
    email: str
    role: str
    assigned_tasks: int
    active_tasks: int
    completed_tasks: int
    completion_rate: float
    workload_share: float
    weekly_capacity_hours: float = 40
    planned_effort_hours: float = 0
    actual_effort_hours: float = 0
    capacity_utilization_percent: float = 0
    overloaded: bool = False


class ReportProjectRisk(BaseModel):
    project_id: int
    project: str
    program: Optional[str] = None
    department: Optional[str] = None
    risk_level: Optional[str] = None
    risk_impact: Optional[str] = None
    risk_probability: Optional[str] = None
    risk_owner: Optional[str] = None
    mitigation_plan: str


class ReportTrend(BaseModel):
    month: str
    created: int
    completed: int


class ReportTeamCount(BaseModel):
    team_id: int
    team_name: str
    task_count: int


class TaskManagementReport(BaseModel):
    team_id: int
    team_name: str
    generated_at: datetime
    summary: ReportSummary
    by_status: List[ReportCount]
    by_priority: List[ReportCount]
    by_risk: List[ReportCount]
    workload: List[ReportWorkload]
    trend: List[ReportTrend]
    teams_by_task_count: List[ReportTeamCount]
    project_risks: List[ReportProjectRisk] = Field(default_factory=list)
    tasks: List[ReportTask]


class TaskComment(BaseModel):
    comment: constr(min_length=1, max_length=1200)

    @validator("comment")
    def trim_comment(cls, value):
        value = value.strip()
        if not value:
            raise ValueError("Comment cannot be blank.")
        return value


class TaskHistoryResponse(BaseModel):
    id: int
    action: str
    details: Dict[str, object]
    actor: str
    created_at: datetime
