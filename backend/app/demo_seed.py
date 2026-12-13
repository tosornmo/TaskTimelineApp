"""Deterministic demo data for local evaluation, demos, and capacity analysis."""

import json
import random
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal

from . import models
from .main import FINISHED_STATUSES, default_team_configuration
from .planning import rate_on
from .security import hash_password


DEMO_EMAIL_DOMAIN = "daymark.example"
DEMO_PASSWORD = "DemoPass123!"

# (display name, {workspace index: role}, workload weight, {workspace index: weekly hours})
DEMO_USERS = [
    ("Ava Lindqvist", {0: "Administrator", 1: "Administrator", 2: "Administrator"}, 0.4, {0: 8, 1: 8, 2: 8}),
    ("Noah Berg", {0: "Manager", 2: "Standard User"}, 0.9, {0: 30, 2: 10}),
    ("Maya Chen", {0: "Manager"}, 1.0, {0: 40}),
    ("Elias Johansen", {0: "Standard User"}, 2.2, {0: 40}),
    ("Ingrid Solberg", {0: "Standard User", 1: "Standard User"}, 1.2, {0: 20, 1: 20}),
    ("Omar Haddad", {0: "Standard User"}, 1.4, {0: 40}),
    ("Sara Nilsen", {0: "Standard User"}, 1.0, {0: 24}),
    ("Lucas Moreau", {0: "Reader", 1: "Reader"}, 0.0, {}),
    ("Priya Raman", {1: "Manager"}, 1.0, {1: 40}),
    ("Jonas Eriksen", {1: "Administrator"}, 0.6, {1: 32}),
    ("Hanna Virtanen", {1: "Standard User"}, 2.4, {1: 40}),
    ("Mateo Garcia", {1: "Standard User", 2: "Standard User"}, 1.3, {1: 24, 2: 16}),
    ("Aisha Bello", {1: "Standard User"}, 1.2, {1: 40}),
    ("Felix Wagner", {1: "Standard User"}, 0.9, {1: 32}),
    ("Emma Dahl", {2: "Manager"}, 1.0, {2: 40}),
    ("Kenji Sato", {2: "Manager"}, 0.8, {2: 36}),
    ("Laila Karimi", {2: "Standard User"}, 2.0, {2: 40}),
    ("Daniel Okafor", {2: "Standard User"}, 1.3, {2: 40}),
    ("Freya Holm", {2: "Standard User"}, 1.1, {2: 32}),
    ("Tobias Lund", {2: "Reader", 0: "Reader"}, 0.0, {}),
]

DEMO_WORKSPACES = [
    {
        "name": "Northwind Operations",
        "share": 0.38,
        "departments": ["Finance", "Facilities", "Customer Service"],
        "projects": [
            ("ERP Upgrade 2027", "Business Systems", "Finance", ("High", "Medium")),
            ("Office Relocation Oslo", "Workplace", "Facilities", ("Medium", "High")),
            ("Customer Portal Refresh", "Digital Service", "Customer Service", ("Medium", "Medium")),
            ("Year-End Close", "Finance Excellence", "Finance", ("High", "Low")),
        ],
        "categories": ["Finance", "Procurement", "Facilities", "Support", "Compliance", "Reporting"],
        "objects": [
            "vendor invoice workflow", "general ledger mapping", "purchase order approvals",
            "lease agreement", "meeting room booking", "support knowledge base",
            "customer complaint backlog", "monthly KPI pack", "VAT reconciliation",
            "supplier onboarding checklist", "badge access rollout", "service desk SLA dashboard",
            "budget forecast", "contract renewal register", "expense policy",
        ],
    },
    {
        "name": "Contoso Digital",
        "share": 0.33,
        "departments": ["Marketing", "Product", "Data & Analytics"],
        "projects": [
            ("Spring Campaign Launch", "Brand Growth", "Marketing", ("Medium", "High")),
            ("Mobile App v3", "Digital Products", "Product", ("High", "High")),
            ("Data Warehouse Migration", "Data Platform", "Data & Analytics", ("Critical", "Medium")),
            ("GDPR Readiness", "Compliance", "Product", ("High", "Low")),
        ],
        "categories": ["Marketing", "Design", "Development", "Analytics", "Content", "Legal"],
        "objects": [
            "landing page", "onboarding flow", "push notification service", "campaign brief",
            "customer segmentation model", "consent banner", "app store listing",
            "attribution report", "design system tokens", "newsletter template",
            "churn dashboard", "data retention policy", "checkout experiment",
            "social media calendar", "event tracking plan",
        ],
    },
    {
        "name": "Fabrikam Engineering",
        "share": 0.29,
        "departments": ["Platform", "Quality Assurance", "Infrastructure"],
        "projects": [
            ("Cloud Migration Wave 2", "Cloud Transformation", "Infrastructure", ("High", "Medium")),
            ("Release 5.0", "Product Delivery", "Platform", ("Medium", "Medium")),
            ("Security Hardening", "Cyber Resilience", "Infrastructure", ("Critical", "Medium")),
            ("Observability Rollout", "Platform Reliability", "Platform", ("Low", "Medium")),
        ],
        "categories": ["Backend", "Frontend", "Infrastructure", "Security", "Testing", "Documentation"],
        "objects": [
            "API gateway", "authentication service", "CI pipeline", "Kubernetes cluster",
            "database failover", "regression suite", "load test scenarios", "logging agent",
            "TLS certificate rotation", "release notes", "feature flag service",
            "message queue consumer", "backup job", "alerting rules", "dependency upgrades",
        ],
    },
]

VERBS = {
    "Task": ["Prepare", "Review", "Update", "Implement", "Document", "Validate", "Migrate", "Configure", "Analyse", "Clean up"],
    "Issue": ["Fix defect in", "Investigate failure in", "Resolve gap in", "Correct data in"],
    "Milestone": ["Sign-off:", "Go-live:", "Handover:", "Approval:"],
}
QUALIFIERS = ["", "", "", " for Q1", " for Q2", " for Q3", " for Q4", " (EMEA)", " (Nordics)", " phase 2", " – pilot"]
RISK_LEVELS = ["Low", "Medium", "High", "Critical"]
RISK_CATEGORIES = ["Schedule", "Resource", "Technical", "Financial", "Operational", "Dependency"]
MITIGATIONS = {
    "Schedule": "Re-plan the remaining scope, agree a fallback date with stakeholders, and track progress twice a week.",
    "Resource": "Secure backup capacity from the team pool and rebalance lower-priority work.",
    "Technical": "Run a spike to validate the approach early and keep a rollback plan ready.",
    "Financial": "Confirm budget headroom with finance and pre-approve change requests above threshold.",
    "Operational": "Agree a runbook with operations and schedule changes outside business hours.",
    "Dependency": "Escalate to the upstream owner, agree an interface date, and prepare a workaround.",
}
COMMENTS = [
    "Kick-off done, scope agreed with stakeholders.",
    "First draft shared for review.",
    "Waiting for input from the vendor before continuing.",
    "Found an edge case – adding it to the test plan.",
    "Updated the estimate after the review meeting.",
    "Blocked by access rights; ticket raised with IT.",
    "Access granted, resuming work.",
    "Demoed progress in the weekly sync – positive feedback.",
    "Need a decision on the budget before the next step.",
    "Review comments addressed, ready for another look.",
    "Moved the due date discussion to the steering group.",
    "All acceptance criteria verified.",
    "Pairing with a colleague to speed this up.",
    "Risk raised: dependency team is short on capacity.",
    "Documentation updated in the shared space.",
]
EFFORT_NOTES = ["Analysis", "Implementation", "Review", "Meetings", "Testing", "Documentation", "Rework", "Coordination"]
ACTIVE_STATUS_WEIGHTS = [
    ("Open", 13), ("Assigned", 15), ("In Progress", 36), ("Waiting", 9),
    ("Blocked", 8), ("On Hold", 5), ("Completed", 9), ("Draft", 5),
]
STATUS_PROGRESS = {
    "Draft": (0, 0), "Open": (0, 0), "Assigned": (0, 10), "In Progress": (15, 90),
    "Waiting": (20, 75), "Blocked": (10, 70), "On Hold": (0, 40),
    "Completed": (100, 100), "Closed": (100, 100), "Cancelled": (0, 50),
}


class DemoDataExists(RuntimeError):
    pass


def _risk_level(impact, probability):
    score = (RISK_LEVELS.index(impact) + 1) * (RISK_LEVELS.index(probability) + 1)
    if score >= 12:
        return "Critical"
    if score >= 6:
        return "High"
    if score >= 3:
        return "Medium"
    return "Low"


def _email(display_name):
    return "{}@{}".format(display_name.lower().replace(" ", "."), DEMO_EMAIL_DOMAIN)


def _spread(rng, start, end, count):
    """Return sorted, strictly increasing timestamps between start and end."""
    if count <= 0:
        return []
    span = max((end - start).total_seconds(), count * 60)
    points = sorted(rng.uniform(0.05, 0.95) for _ in range(count))
    result = []
    previous = start
    for point in points:
        moment = start + timedelta(seconds=span * point)
        if moment <= previous:
            moment = previous + timedelta(minutes=1)
        result.append(moment)
        previous = moment
    return result


def _work_time(rng, moment):
    """Nudge a timestamp into office hours on a weekday."""
    moment = moment.replace(hour=rng.randint(7, 16), minute=rng.randint(0, 59), second=0, microsecond=0)
    while moment.weekday() >= 5:
        moment -= timedelta(days=1)
    return moment


class _Seeder:
    def __init__(self, db, rng, now, task_count, member):
        self.db = db
        self.rng = rng
        self.now = now
        self.today = now.date()
        self.task_count = task_count
        self.member = member
        self.history = []
        self.audits = []
        self.notifications = []
        self.efforts = []
        self.task_workers = {}
        self.counts = {}

    def add_history(self, task, user_id, action, details, at):
        payload = json.dumps(details, sort_keys=True)
        self.history.append(
            {"task_id": task.id, "user_id": user_id, "action": action, "details": payload, "created_at": at}
        )
        self.audits.append(
            {
                "team_id": task.team_id, "actor_user_id": user_id, "event_type": action,
                "entity_type": "task", "entity_id": task.id, "details": payload,
                "remote_address": "127.0.0.1", "created_at": at,
            }
        )

    def notify(self, team_id, user_id, task_id, event, message, at, dedupe_key=None):
        read_at = None
        if (self.now - at).days >= 3 and self.rng.random() < 0.85:
            read_at = at + timedelta(hours=self.rng.randint(1, 48))
        self.notifications.append(
            {
                "user_id": user_id, "team_id": team_id, "task_id": task_id, "event": event,
                "message": message[:240], "dedupe_key": dedupe_key, "in_app_enabled": True,
                "read_at": min(read_at, self.now) if read_at else None, "created_at": at,
            }
        )

    # ----------------------------------------------------------- foundations
    def create_users(self):
        password_hash = hash_password(DEMO_PASSWORD)
        self.users = []
        for index, (name, _roles, _weight, _capacity) in enumerate(DEMO_USERS):
            user = models.User(
                email=_email(name), display_name=name, password_hash=password_hash,
                created_at=self.now - timedelta(days=300 - index),
            )
            self.db.add(user)
            self.users.append(user)
        self.db.flush()

    def create_workspaces(self):
        self.workspaces = []
        admin = self.users[0]
        for ws_index, spec in enumerate(DEMO_WORKSPACES):
            created_at = self.now - timedelta(days=290 - ws_index * 3)
            team = models.Team(name=spec["name"], created_by_id=admin.id, created_at=created_at)
            self.db.add(team)
            self.db.flush()
            configuration = default_team_configuration()
            configuration["lookups"] = dict(configuration["lookups"], categories=list(spec["categories"]))
            configuration["notifications"] = dict(configuration["notifications"], channels=["in_app"])
            self.db.add(models.TeamSettings(team_id=team.id, settings=json.dumps(configuration)))
            self._team_event(team, admin.id, "created", {"name": team.name}, created_at)
            self._team_event(team, admin.id, "configuration_updated", {"categories": spec["categories"]}, created_at + timedelta(hours=1))

            members = []
            for user_index, (_name, roles, weight, capacity) in enumerate(DEMO_USERS):
                if ws_index not in roles:
                    continue
                user = self.users[user_index]
                role = roles[ws_index]
                joined = created_at + timedelta(days=user_index % 7, hours=2)
                self.db.add(models.TeamMembership(team_id=team.id, user_id=user.id, role=role, created_at=joined))
                if user.id != admin.id:
                    self._team_event(team, admin.id, "member_added", {"user_id": user.id, "role": role}, joined)
                if ws_index in capacity:
                    self.db.add(
                        models.TeamMemberCapacity(
                            team_id=team.id, user_id=user.id,
                            weekly_capacity_hours=float(capacity[ws_index]), updated_at=joined,
                        )
                    )
                members.append({"user": user, "role": role, "weight": weight})
            if self.member is not None and self.member.id not in {m["user"].id for m in members}:
                self.db.add(models.TeamMembership(team_id=team.id, user_id=self.member.id, role="Administrator", created_at=created_at))
                self.db.add(models.TeamMemberCapacity(team_id=team.id, user_id=self.member.id, weekly_capacity_hours=13.0, updated_at=created_at))
                self._team_event(team, admin.id, "member_added", {"user_id": self.member.id, "role": "Administrator"}, created_at + timedelta(hours=3))
                members.append({"user": self.member, "role": "Administrator", "weight": 0.7})

            departments = {}
            for name in spec["departments"]:
                department = models.Department(team_id=team.id, name=name, created_at=created_at + timedelta(hours=4))
                self.db.add(department)
                departments[name] = department
            self.db.flush()

            managers = [m["user"] for m in members if m["role"] in ("Administrator", "Manager") and m["user"].id != admin.id] or [admin]
            projects = []
            for project_index, (name, program, department_name, (impact, probability)) in enumerate(spec["projects"]):
                level = _risk_level(impact, probability)
                category = RISK_CATEGORIES[project_index % len(RISK_CATEGORIES)]
                project = models.Project(
                    team_id=team.id, department_id=departments[department_name].id, name=name, program=program,
                    risk_level=level, risk_impact=impact, risk_probability=probability,
                    mitigation_plan="{} Reviewed in the monthly steering committee.".format(MITIGATIONS[category]),
                    risk_owner_id=managers[project_index % len(managers)].id, created_by_id=admin.id,
                    created_at=created_at + timedelta(days=project_index * 10),
                    updated_at=created_at + timedelta(days=project_index * 10),
                )
                self.db.add(project)
                projects.append(project)
            self.db.flush()
            self.workspaces.append(
                {"team": team, "spec": spec, "members": members, "managers": managers,
                 "departments": departments, "projects": projects, "tasks": []}
            )

    def _team_event(self, team, user_id, action, details, at):
        payload = json.dumps(details, sort_keys=True)
        self.db.add(models.TeamHistory(team_id=team.id, user_id=user_id, action=action, details=payload, created_at=at))
        self.audits.append(
            {"team_id": team.id, "actor_user_id": user_id, "event_type": "team_" + action, "entity_type": "team",
             "entity_id": team.id, "details": payload, "remote_address": "127.0.0.1", "created_at": at}
        )

    # ----------------------------------------------------------------- tasks
    def _pick_member(self, members, exclude=(), workers_only=True):
        pool = [
            m for m in members
            if m["user"].id not in exclude and (not workers_only or m["role"] != "Reader") and (m["weight"] > 0 or not workers_only)
        ]
        if not pool:
            return None
        weights = [max(m["weight"], 0.1) for m in pool]
        return self.rng.choices(pool, weights=weights, k=1)[0]["user"]

    def _plan_lifecycle(self):
        rng = self.rng
        roll = rng.random()
        task_type = rng.choices(["Task", "Issue", "Milestone"], weights=[80, 12, 8])[0]
        if task_type == "Milestone":
            estimate = rng.choice([2, 4, 6, 8])
        elif task_type == "Issue":
            estimate = rng.choice([2, 3, 4, 6, 8, 12, 16])
        else:
            estimate = round(min(80, max(2, rng.lognormvariate(2.6, 0.6))) * 2) / 2
        duration = max(1, int(estimate / rng.uniform(2.0, 5.0)) + rng.randint(1, 6))

        if roll < 0.52:
            created = self.now - timedelta(days=rng.uniform(25, 275))
            start = created.date() + timedelta(days=rng.randint(0, 6))
            due = start + timedelta(days=duration)
            delay = rng.randint(1, 18) if rng.random() < 0.32 else -rng.randint(0, max(0, duration // 3))
            completed = datetime.combine(due + timedelta(days=delay), datetime.min.time(), tzinfo=timezone.utc)
            completed = min(_work_time(rng, completed), self.now - timedelta(days=rng.uniform(1, 6)))
            completed = max(completed, created + timedelta(hours=6))
            status = "Closed" if rng.random() < 0.62 else "Completed"
            if status == "Completed" and (self.now - completed).days > 45 and rng.random() < 0.7:
                status = "Closed"
            return task_type, estimate, created, start, due, status, completed
        if roll < 0.56:
            created = self.now - timedelta(days=rng.uniform(5, 200))
            start = created.date() + timedelta(days=rng.randint(0, 5))
            return task_type, estimate, created, start, start + timedelta(days=duration), "Cancelled", None

        status = rng.choices([s for s, _ in ACTIVE_STATUS_WEIGHTS], weights=[w for _, w in ACTIVE_STATUS_WEIGHTS])[0]
        offset = int(rng.triangular(-30, 60, 8))
        if status in ("Blocked", "Waiting") and rng.random() < 0.4:
            offset = -rng.randint(1, 20)
        if status == "Draft":
            offset = rng.randint(5, 60)
        due = self.today + timedelta(days=offset)
        start = due - timedelta(days=duration)
        created = datetime.combine(start, datetime.min.time(), tzinfo=timezone.utc) - timedelta(days=rng.uniform(0, 12))
        created = max(created, self.now - timedelta(days=120))
        created = min(created, self.now - timedelta(hours=rng.uniform(2, 72)))
        if start < created.date():
            start = created.date()
            due = max(due, start)
        completed = None
        if status == "Completed":
            completed = self.now - timedelta(days=rng.uniform(0.2, 12))
            created = min(created, completed - timedelta(hours=4))
        return task_type, estimate, created, start, due, status, completed

    def _status_path(self, final):
        rng = self.rng
        if final == "Draft":
            return ["Draft"]
        path = ["Draft", "Open"] if rng.random() < 0.15 else ["Open"]
        if final == "Open":
            return path
        if final == "Cancelled":
            if rng.random() < 0.5:
                path.append("Assigned")
            if rng.random() < 0.3:
                path.append("On Hold")
            return path + ["Cancelled"]
        path.append("Assigned")
        if final == "Assigned":
            return path
        if final == "On Hold":
            if rng.random() < 0.5:
                path.append("In Progress")
            return path + ["On Hold"]
        path.append("In Progress")
        if final in ("Waiting", "Blocked"):
            if rng.random() < 0.25:
                path += ["Waiting" if final == "Blocked" else "Blocked", "In Progress"]
            return path + [final]
        if final == "In Progress":
            if rng.random() < 0.3:
                path += [rng.choice(["Waiting", "Blocked"]), "In Progress"]
            return path
        if rng.random() < 0.22:
            path += [rng.choice(["Waiting", "Blocked"]), "In Progress"]
        path.append("Completed")
        if rng.random() < 0.06:
            path += ["In Progress", "Completed"]  # reopened after review
        if final == "Closed":
            path.append("Closed")
        return path

    def create_tasks(self):
        rng = self.rng
        shares = [ws["spec"]["share"] for ws in self.workspaces]
        for index in range(self.task_count):
            ws = self.workspaces[rng.choices(range(len(self.workspaces)), weights=shares)[0]]
            self._create_task(ws, index)
        self.db.flush()

    def _create_task(self, ws, index):
        rng = self.rng
        spec = ws["spec"]
        task_type, estimate, created, start, due, status, completed = self._plan_lifecycle()
        owner = self._pick_member(ws["members"])
        responsible = (self._pick_member(ws["members"], exclude={owner.id}) if rng.random() < 0.8 else None) or owner
        assignments = [(owner, "Owner")]
        if responsible.id != owner.id:
            assignments.append((responsible, "Responsible"))
        taken = {owner.id, responsible.id}
        for _ in range(rng.choices([0, 1, 2], weights=[45, 40, 15])[0]):
            contributor = self._pick_member(ws["members"], exclude=taken)
            if contributor:
                assignments.append((contributor, "Contributor"))
                taken.add(contributor.id)
        if rng.random() < 0.35:
            reviewer = self._pick_member([m for m in ws["members"] if m["role"] in ("Manager", "Administrator")], exclude=taken)
            if reviewer:
                assignments.append((reviewer, "Reviewer"))
                taken.add(reviewer.id)
        readers = [m for m in ws["members"] if m["role"] == "Reader" and m["user"].id not in taken]
        if readers and rng.random() < 0.2:
            assignments.append((readers[0]["user"], "Observer"))

        project = rng.choice(ws["projects"]) if rng.random() < 0.85 else None
        department = (
            next(d for d in ws["departments"].values() if d.id == project.department_id)
            if project and rng.random() < 0.8 else rng.choice(list(ws["departments"].values()))
        )
        category = rng.choice(spec["categories"])
        title = "{} {}{}".format(rng.choice(VERBS[task_type]), rng.choice(spec["objects"]), rng.choice(QUALIFIERS))
        priority = rng.choices(["Low", "Medium", "High", "Critical"], weights=[22, 45, 25, 8])[0]

        is_overdue = status not in FINISHED_STATUSES | {"Cancelled"} and due < self.today
        impact = rng.choices(RISK_LEVELS, weights=[35, 38, 20, 7])[0]
        probability = rng.choices(RISK_LEVELS, weights=[35, 38, 20, 7])[0]
        if status == "Blocked" or is_overdue:
            probability = RISK_LEVELS[min(3, RISK_LEVELS.index(probability) + 1)]
        risk_category = (
            "Dependency" if status == "Blocked"
            else "Schedule" if is_overdue
            else rng.choice(RISK_CATEGORIES)
        )
        risk_level = _risk_level(impact, probability)
        risk_owner = owner if rng.random() < 0.6 else rng.choice(ws["managers"])

        low, high = STATUS_PROGRESS[status]
        progress = rng.randint(low, high)
        progress = progress - progress % 5 if 0 < progress < 100 else progress
        if status in FINISHED_STATUSES:
            actual = estimate * rng.uniform(0.7, 1.55)
            remaining = 0.0
        elif status in ("Draft", "Open"):
            actual = 0.0
            remaining = estimate
        else:
            actual = estimate * progress / 100 * rng.uniform(0.75, 1.35)
            remaining = 0.0 if status == "Cancelled" else max(0.5, estimate - actual) * rng.uniform(0.9, 1.3)

        path = self._status_path(status)
        end = completed or self.now - timedelta(minutes=rng.randint(5, 600))
        if status in FINISHED_STATUSES and len(path) > 1:
            times = _spread(rng, created, completed, len(path) - 1)
            if "Closed" in path:
                times[-1] = min(self.now - timedelta(minutes=5), completed + timedelta(days=rng.uniform(0.2, 4)))
                times[-2] = completed
            else:
                times[-1] = completed
        else:
            times = _spread(rng, created, end, len(path) - 1)
        last_change = max([created] + times)

        task = models.Task(
            user_id=owner.id, team_id=ws["team"].id, title=title[:140],
            description="{} for the {} team. Acceptance: deliverable reviewed and signed off by the task owner.".format(
                title, department.name),
            status=status, start_date=start, due_date=due, priority=priority,
            responsible_person=responsible.display_name, category=category,
            project=project.name if project else None, project_id=project.id if project else None,
            department_id=department.id, task_type=task_type,
            risk_level=risk_level, risk_category=risk_category, risk_impact=impact, risk_probability=probability,
            mitigation_plan=MITIGATIONS[risk_category], risk_owner_id=risk_owner.id,
            progress_percent=progress, estimated_effort_hours=float(estimate),
            remaining_effort_hours=round(remaining, 1), created_at=created, updated_at=last_change,
        )
        self.db.add(task)
        self.db.flush()
        ws["tasks"].append(task)

        assignment_payload = [{"user_id": user.id, "role": role} for user, role in assignments]
        self.task_workers[task.id] = [user.id for user, role in assignments if role != "Observer"]
        for user, role in assignments:
            self.db.add(models.TaskAssignment(task_id=task.id, user_id=user.id, role=role, assigned_by_id=owner.id, created_at=created))
            if user.id != owner.id and (self.now - created).days <= 30:
                self.notify(task.team_id, user.id, task.id, "task_assigned", "You were assigned to {} as {}.".format(task.title, role), created)
        self.add_history(task, owner.id, "created", {"title": task.title, "status": path[0], "team_id": task.team_id, "assignments": assignment_payload}, created)

        workers = [user for user, role in assignments if role in ("Owner", "Responsible", "Contributor")]
        managers = [m for m in ws["managers"] if m.id != owner.id] or ws["managers"]
        actor_for = lambda target: rng.choice(managers) if target in ("Closed", "Cancelled") else rng.choice(workers)
        steps = list(zip(path, path[1:], times))
        progress_now = 0
        started_at = None
        for before, after, at in steps:
            actor = actor_for(after)
            if after == "In Progress" and before in FINISHED_STATUSES:
                actor = rng.choice(managers)
            if after == "Closed":
                approval_at = at - timedelta(hours=rng.uniform(1, 20))
                approval_at = max(approval_at, completed + timedelta(minutes=5))
                at = max(at, approval_at + timedelta(minutes=5))
                actor = self._closure_approval(task, owner, actor, "Approved", approval_at, at)
            before_values = {"status": before}
            after_values = {"status": after}
            if after in FINISHED_STATUSES:
                target_progress = 100
            else:
                partial = int(progress * rng.uniform(0.3, 0.8)) // 5 * 5
                target_progress = min(progress, max(progress_now, partial))
            if target_progress != progress_now:
                before_values["progress_percent"] = progress_now
                after_values["progress_percent"] = target_progress
                progress_now = target_progress
            self.add_history(task, actor.id, "updated", {"before": before_values, "after": after_values}, at)
            if after == "In Progress" and started_at is None:
                started_at = at
            for watcher in {owner.id, responsible.id} - {actor.id}:
                if (self.now - at).days <= 21:
                    self.notify(task.team_id, watcher, task.id, "status_changed", "{} moved from {} to {}.".format(task.title, before, after), at)

        if progress_now != progress and status not in FINISHED_STATUSES:
            at = min(self.now - timedelta(minutes=2), last_change + timedelta(hours=rng.uniform(1, 30)))
            self.add_history(task, responsible.id, "updated", {"before": {"progress_percent": progress_now}, "after": {"progress_percent": progress}}, at)
            last_change = max(last_change, at)

        if status == "Completed":
            self._completed_awaiting_closure(task, owner, managers, completed)

        if started_at is None and status in ("On Hold", "Cancelled") and actual > 0:
            started_at = created + (last_change - created) / 2
        if actual > 0 and started_at is not None:
            self._log_effort(task, workers, actual, started_at, completed or self.now, status)

        self._comments(task, ws, workers + [m for m in managers], created, completed or self.now)
        if status not in FINISHED_STATUSES | {"Cancelled", "Draft"} and risk_level in ("High", "Critical") and rng.random() < 0.45:
            previous = RISK_LEVELS[RISK_LEVELS.index(risk_level) - 1]
            at = min(self.now - timedelta(minutes=1), created + (self.now - created) * rng.uniform(0.5, 0.95))
            self.add_history(task, risk_owner.id, "updated", {"before": {"risk_level": previous}, "after": {"risk_level": risk_level}}, at)
            for watcher in {owner.id, risk_owner.id, *[m.id for m in ws["managers"]]}:
                if (self.now - at).days <= 30:
                    self.notify(task.team_id, watcher, task.id, "risk_increased", "Risk on {} increased from {} to {}.".format(task.title, previous, risk_level), at)
        if rng.random() < 0.12 and len(ws["members"]) > 3 and status not in ("Draft",):
            self._reassignment(task, ws, assignments, created, last_change)
        if is_overdue:
            self._overdue_notifications(task, ws, assignments)
        elif status not in FINISHED_STATUSES | {"Cancelled", "Draft"} and 0 <= (due - self.today).days <= 7:
            for user, _role in assignments:
                self.notify(task.team_id, user.id, task.id, "task_due_soon", "{} is due in {} day(s).".format(task.title, (due - self.today).days),
                            self.now - timedelta(hours=rng.randint(1, 20)),
                            dedupe_key="due:{}:{}:{}".format(user.id, task.id, due.isoformat()))

    def _closure_approval(self, task, requester, decider, decision, requested_at, decided_at):
        if decider.id == requester.id:
            decider = next((u for u in self.users if u.id != requester.id), decider)
        approval = models.TaskClosureApproval(
            task_id=task.id, requested_by_id=requester.id, decided_by_id=decider.id if decision != "Pending" else None,
            status=decision, request_note="Deliverable complete – please approve closure.",
            decision_note={"Approved": "Verified, closing.", "Rejected": "Please attach the sign-off evidence first.", "Pending": ""}[decision],
            requested_at=requested_at, decided_at=decided_at if decision != "Pending" else None,
        )
        self.db.add(approval)
        self.db.flush()
        self.add_history(task, requester.id, "closure_approval_requested", {"approval_id": approval.id, "note": approval.request_note}, requested_at)
        # Approvals are recorded by the caller as the decider's "updated" transition to Closed.
        if decision == "Rejected":
            self.add_history(task, decider.id, "closure_approval_rejected", {"approval_id": approval.id, "note": approval.decision_note}, decided_at)
        return decider

    def _completed_awaiting_closure(self, task, owner, managers, completed):
        rng = self.rng
        roll = rng.random()
        if roll < 0.15:
            requested = completed + timedelta(hours=rng.uniform(1, 24))
            decided = requested + timedelta(hours=rng.uniform(2, 48))
            if decided < self.now:
                self._closure_approval(task, owner, rng.choice(managers), "Rejected", requested, decided)
                if (self.now - decided).days <= 21:
                    self.notify(task.team_id, owner.id, task.id, "approval_decided", "Closure of {} was rejected.".format(task.title), decided)
        elif roll < 0.7:
            requested = min(self.now - timedelta(minutes=10), completed + timedelta(hours=rng.uniform(1, 48)))
            self._closure_approval(task, owner, owner, "Pending", requested, None)
            for manager in managers:
                self.notify(task.team_id, manager.id, task.id, "approval_requested", "{} requested closure of {}.".format(owner.display_name, task.title), requested)

    def _log_effort(self, task, workers, actual, started_at, end, status):
        rng = self.rng
        remaining = round(actual * 2) / 2
        chunks = []
        while remaining > 0:
            chunk = min(remaining, rng.choice([0.5, 1, 1.5, 2, 2, 3, 3, 4, 6, 8]))
            chunks.append(chunk)
            remaining = round(remaining - chunk, 1)
        start = max(started_at, task.created_at)
        end = max(end, start + timedelta(hours=1))
        times = _spread(rng, start, end, len(chunks))
        # Active work keeps flowing into the current week so weekly capacity views are populated.
        if status in ("In Progress", "Waiting", "Blocked") and chunks:
            recent = self.now - timedelta(days=rng.uniform(0.2, 6.5))
            if recent > start:
                times[-1] = recent
        for hours, at in zip(chunks, times):
            at = _work_time(rng, at)
            at = min(max(at, start), self.now - timedelta(minutes=1))
            self.efforts.append(
                {"task_id": task.id, "user_id": rng.choice(workers).id, "hours": float(hours),
                 "note": rng.choice(EFFORT_NOTES), "created_at": at, "team_id": task.team_id}
            )

    def _comments(self, task, ws, authors, start, end):
        rng = self.rng
        count = rng.choices([0, 1, 2, 3, 4, 5], weights=[25, 28, 22, 13, 8, 4])[0]
        for at in _spread(rng, start, max(end, start + timedelta(hours=1)), count):
            at = min(at, self.now - timedelta(minutes=1))
            author = rng.choice(authors)
            comment = rng.choice(COMMENTS)
            self.add_history(task, author.id, "comment", {"comment": comment}, at)
            if (self.now - at).days <= 14:
                for assignment_user in {task.user_id} - {author.id}:
                    self.notify(task.team_id, assignment_user, task.id, "comment_added", "{} commented on {}.".format(author.display_name, task.title), at)

    def _reassignment(self, task, ws, assignments, start, end):
        """Record that an earlier Responsible person handed the task to the current one."""
        rng = self.rng
        current = [{"user_id": user.id, "role": role} for user, role in assignments]
        responsible = next((item for item in current if item["role"] == "Responsible"), None)
        taken = {item["user_id"] for item in current}
        candidates = [m["user"] for m in ws["members"] if m["role"] != "Reader" and m["user"].id not in taken]
        if not candidates or responsible is None:
            return
        prior = rng.choice(candidates)
        before = [dict(item, user_id=prior.id) if item is responsible else dict(item) for item in current]
        at = start + (end - start) * rng.uniform(0.1, 0.4)
        self.add_history(task, rng.choice(ws["managers"]).id, "assigned", {"before": before, "after": current}, at)
        if (self.now - at).days <= 30:
            self.notify(task.team_id, responsible["user_id"], task.id, "task_reassigned", "{} was reassigned to you as Responsible.".format(task.title), at)

    def _overdue_notifications(self, task, ws, assignments):
        days_overdue = (self.today - task.due_date).days
        recipients = {user.id for user, _ in assignments} | {m.id for m in ws["managers"]}
        for threshold in (3, 7):
            if days_overdue < threshold:
                continue
            at = datetime.combine(task.due_date + timedelta(days=threshold), datetime.min.time(), tzinfo=timezone.utc) + timedelta(hours=6)
            for user_id in recipients:
                self.notify(task.team_id, user_id, task.id, "task_overdue",
                            "{} has crossed the {}-day overdue escalation.".format(task.title, threshold),
                            min(at, self.now), dedupe_key="overdue:{}:{}:{}".format(user_id, task.id, threshold))

    # ---------------------------------------------------------- dependencies
    def create_dependencies(self):
        rng = self.rng
        for ws in self.workspaces:
            by_project = {}
            for task in ws["tasks"]:
                by_project.setdefault(task.project_id, []).append(task)
            existing = set()
            for task in ws["tasks"]:
                peers = [t for t in by_project.get(task.project_id, []) if t.id < task.id]
                if not peers:
                    continue
                wanted = 1 if task.status == "Blocked" else (1 if rng.random() < 0.18 else 0)
                for _ in range(wanted):
                    if task.status == "Blocked":
                        options = [t for t in peers if t.status not in FINISHED_STATUSES | {"Cancelled"}]
                        dependency_type = "Blocked By"
                    elif task.status in FINISHED_STATUSES:
                        options = [t for t in peers if t.status in FINISHED_STATUSES]
                        dependency_type = rng.choice(["Finish-to-Start", "Finish-to-Finish", "Start-to-Start", "Related To"])
                    else:
                        options = [t for t in peers if t.status != "Cancelled"]
                        dependency_type = rng.choices(["Finish-to-Start", "Start-to-Start", "Finish-to-Finish", "Related To"], weights=[50, 15, 15, 20])[0]
                    options = [t for t in options if (t.id, task.id) not in existing]
                    if not options:
                        continue
                    predecessor = rng.choice(options[-40:])
                    existing.add((predecessor.id, task.id))
                    at = max(task.created_at, predecessor.created_at) + timedelta(hours=rng.uniform(1, 48))
                    at = min(at, self.now - timedelta(minutes=1))
                    actor = task.user_id
                    self.db.add(models.TaskDependency(predecessor_id=predecessor.id, successor_id=task.id,
                                                      dependency_type=dependency_type, created_by_id=actor, created_at=at))
                    self.add_history(task, actor, "dependency_added",
                                     {"depends_on_task_id": predecessor.id, "depends_on_title": predecessor.title,
                                      "dependency_type": dependency_type}, at)
            self.counts.setdefault("dependencies", 0)
            self.counts["dependencies"] += len(existing)

    # ----------------------------------------------------------------- extras
    def create_saved_filters(self):
        today = self.today
        for ws in self.workspaces:
            for member in ws["members"]:
                user = member["user"]
                views = [("My open work", {"owner_id": str(user.id), "status": "In Progress"})]
                if member["role"] in ("Administrator", "Manager"):
                    views += [
                        ("Critical risks", {"risk_level": "Critical"}),
                        ("Blocked work", {"status": "Blocked"}),
                        ("Due next 14 days", {"due_from": today.isoformat(), "due_to": (today + timedelta(days=14)).isoformat()}),
                        ("{} – high priority".format(ws["projects"][0].name), {"project_id": str(ws["projects"][0].id), "priority": "High"}),
                    ]
                elif member["role"] == "Reader":
                    views = [("Completed this quarter", {"status": "Completed"})]
                for name, filters in views:
                    self.db.add(models.SavedTaskFilter(team_id=ws["team"].id, user_id=user.id, name=name,
                                                       filters=json.dumps(filters), created_at=self.now - timedelta(days=self.rng.randint(1, 60))))

    def create_login_audit(self):
        rng = self.rng
        primary_team = {}
        for ws in self.workspaces:
            for member in ws["members"]:
                primary_team.setdefault(member["user"].id, ws["team"].id)
        for user in self.users:
            day = self.now - timedelta(days=90)
            while day < self.now:
                day += timedelta(days=rng.choice([1, 1, 1, 2, 3, 5]))
                if day >= self.now or day.weekday() >= 5:
                    continue
                at = _work_time(rng, day)
                if at >= self.now:
                    continue
                failed = rng.random() < 0.03
                self.audits.append(
                    {"team_id": primary_team.get(user.id), "actor_user_id": user.id,
                     "event_type": "authentication_failed" if failed else "authentication_succeeded",
                     "entity_type": "authentication", "entity_id": None,
                     "details": json.dumps({"action": "login", "method": "local"}, sort_keys=True),
                     "remote_address": "10.0.{}.{}".format(rng.randint(0, 9), rng.randint(2, 250)), "created_at": at}
                )

    # ------------------------------------------------------------- capacity
    def calibrate_capacity(self):
        """Scale active work so each member's backlog lands near a weight-based share of capacity.

        Estimate, remaining effort, and logged hours are scaled together per task so that
        progress percentages remain consistent with the effort figures.
        """
        weights = {}
        for ws in self.workspaces:
            for member in ws["members"]:
                weights[(ws["team"].id, member["user"].id)] = member["weight"]
        capacities = {
            (item.team_id, item.user_id): item.weekly_capacity_hours
            for item in self.db.query(models.TeamMemberCapacity).all()
        }
        targets = {key: capacities[key] * (0.3 + 0.55 * weights.get(key, 1.0)) for key in capacities}
        active = [
            task for ws in self.workspaces for task in ws["tasks"]
            if task.status not in FINISHED_STATUSES | {"Cancelled"} and task.remaining_effort_hours
        ]
        original = {task.id: task.remaining_effort_hours for task in active}
        remaining = dict(original)
        for _ in range(25):
            planned = {}
            for task in active:
                workers = self.task_workers[task.id]
                for user_id in workers:
                    key = (task.team_id, user_id)
                    planned[key] = planned.get(key, 0) + remaining[task.id] / len(workers)
            for task in active:
                ratios = [
                    targets[(task.team_id, user_id)] / planned[(task.team_id, user_id)]
                    for user_id in self.task_workers[task.id]
                    if (task.team_id, user_id) in targets and planned.get((task.team_id, user_id))
                ]
                if ratios:
                    factor = 1.0
                    for ratio in ratios:
                        factor *= ratio
                    remaining[task.id] = max(0.5, remaining[task.id] * factor ** (1 / len(ratios)))
        factors = {}
        for task in active:
            factor = min(1.0, remaining[task.id] / original[task.id])
            factors[task.id] = factor
            task.remaining_effort_hours = round(max(0.5, original[task.id] * factor) * 2) / 2
            task.estimated_effort_hours = max(1.0, round(task.estimated_effort_hours * factor * 2) / 2)
            if task.status in ("Draft", "Open"):
                task.estimated_effort_hours = max(task.estimated_effort_hours, task.remaining_effort_hours)
        for entry in self.efforts:
            factor = factors.get(entry["task_id"])
            if factor is not None:
                entry["hours"] = max(0.25, round(entry["hours"] * factor * 4) / 4)
        self._cap_recent_effort(capacities, weights)

    def _cap_recent_effort(self, capacities, weights):
        """Keep last week's logged hours close to each member's weekly capacity."""
        task_created = {task.id: task.created_at for ws in self.workspaces for task in ws["tasks"]}
        week_start = self.now - timedelta(days=7)
        recent = {}
        for entry in self.efforts:
            if entry["created_at"] >= week_start:
                recent.setdefault((entry["team_id"], entry["user_id"]), []).append(entry)
        for key, entries in recent.items():
            capacity = capacities.get(key, 40.0)
            limit = capacity * min(1.15, 0.6 + 0.25 * weights.get(key, 1.0))
            total = sum(entry["hours"] for entry in entries)
            for _ in range(6):
                for entry in sorted(entries, key=lambda item: item["created_at"]):
                    if total <= limit:
                        break
                    if entry["created_at"] < week_start:
                        continue
                    earlier = entry["created_at"] - timedelta(days=7)
                    if earlier >= task_created[entry["task_id"]]:
                        entry["created_at"] = earlier
                        total -= entry["hours"]
                    else:
                        reduced = max(0.25, round(entry["hours"] / 2 * 4) / 4)
                        total -= entry["hours"] - reduced
                        entry["hours"] = reduced

    def create_planning_data(self):
        """Populate complete costs and contrasting project budget/allocation scenarios."""
        for index, entry in enumerate(self.efforts):
            entry["work_date"] = entry["created_at"].date()
            if index % 7 == 0:
                entry["created_at"] = min(entry["created_at"] + timedelta(days=2), self.now)

        quarter_start = date(self.today.year, (self.today.month - 1) // 3 * 3 + 1, 1)
        next_quarter = (quarter_start + timedelta(days=93)).replace(day=1)
        self.planning_scenarios = []
        rate_count = resource_count = 0
        for ws_index, ws in enumerate(self.workspaces):
            team = ws["team"]
            rates = []
            memberships = {
                item.user_id: item.id
                for item in self.db.query(models.TeamMembership).filter_by(team_id=team.id).all()
            }
            capacities = {
                item.user_id: item.weekly_capacity_hours
                for item in self.db.query(models.TeamMemberCapacity).filter_by(team_id=team.id).all()
            }
            workers = [member for member in ws["members"] if member["role"] != "Reader"]
            for index, member in enumerate(workers):
                employee = member["user"]
                current = Decimal(self.rng.randint(950, 1700))
                for effective, hourly_cost in (
                    (team.created_at.date() - timedelta(days=1), max(Decimal(950), (current * Decimal("0.96")).quantize(Decimal("0.01")))),
                    (quarter_start, current),
                    (next_quarter, min(Decimal(1700), (current * Decimal("1.04")).quantize(Decimal("0.01")))),
                ):
                    rate = models.EmployeeCostRate(
                        team_id=team.id, user_id=employee.id, effective_from=effective, hourly_cost=hourly_cost,
                    )
                    self.db.add(rate)
                    rates.append(rate)
                    self._planning_audit(ws, "employee_rate_saved", "team_member", employee.id,
                                         {"effective_from": str(effective), "before": None, "after": str(hourly_cost)})
                    rate_count += 1

                # Ava's administrative capacity is deliberately left unallocated.
                if employee.id == self.users[0].id:
                    continue
                ratio = 1.2 if member["weight"] >= 2 else 1.0 if member["weight"] >= 1.2 else 0.75
                total = capacities[employee.id] * ratio
                first_share = round(total * 0.6 * 4) / 4
                for project_index, hours in ((index % 4, first_share), ((index + 1) % 4, total - first_share)):
                    project = ws["projects"][project_index]
                    self.db.add(models.ProjectResource(
                        project_id=project.id, membership_id=memberships[employee.id], weekly_hours=round(hours, 2),
                    ))
                    self._planning_audit(ws, "project_resource_updated", "project", project.id,
                                         {"user_id": employee.id, "before": None, "weekly_hours": round(hours, 2)})
                    resource_count += 1

            for project_index, project in enumerate(ws["projects"]):
                tasks = [task for task in ws["tasks"] if task.project_id == project.id]
                task_ids = {task.id for task in tasks}
                actual = Decimal(0)
                for entry in self.efforts:
                    if entry["task_id"] not in task_ids:
                        continue
                    rate = rate_on(rates, entry["user_id"], entry["work_date"])
                    if rate is None:
                        raise ValueError("Demo time entry has no applicable employee cost rate.")
                    actual += Decimal(str(entry["hours"])) * rate
                remaining = Decimal(0)
                for task in tasks:
                    if task.status in FINISHED_STATUSES | {"Cancelled"}:
                        continue
                    assignees = self.task_workers[task.id]
                    task_rates = [rate_on(rates, employee, self.today) for employee in assignees]
                    if not task_rates or any(rate is None for rate in task_rates):
                        raise ValueError("Demo task has no costed assignees.")
                    remaining += Decimal(str(task.remaining_effort_hours)) * sum(task_rates, Decimal(0)) / len(task_rates)
                forecast = actual + remaining
                scenario, target = (
                    ("Healthy headroom", forecast * Decimal("1.25")),
                    ("Forecast over budget", (actual + forecast) / 2),
                    ("Already overspent", actual * Decimal("0.85")),
                    ("Near budget limit", forecast * Decimal("1.02")),
                )[project_index]
                amount = max(Decimal("1.00"), target.quantize(Decimal("0.01")))
                self.db.add(models.ProjectBudget(project_id=project.id, amount=amount))
                self._planning_audit(ws, "project_budget_saved", "project", project.id,
                                     {"before": None, "after": str(amount), "currency": "NOK"})
                self.planning_scenarios.append({
                    "workspace": team.name, "project": project.name, "scenario": scenario,
                    "budget": float(amount), "actual": float(round(actual, 2)), "forecast": float(round(forecast, 2)),
                })
        self.counts.update(cost_rates=rate_count, project_budgets=len(self.planning_scenarios), project_resources=resource_count)

    def _planning_audit(self, ws, event_type, entity_type, entity_id, details):
        self.audits.append({
            "team_id": ws["team"].id, "actor_user_id": self.users[0].id,
            "event_type": event_type, "entity_type": entity_type, "entity_id": entity_id,
            "details": json.dumps(details, sort_keys=True), "remote_address": "127.0.0.1",
            "created_at": self.now - timedelta(minutes=1),
        })

    def flush_bulk(self):
        effort_history = []
        task_by_id = {task.id: task for ws in self.workspaces for task in ws["tasks"]}
        for entry in self.efforts:
            task = task_by_id[entry["task_id"]]
            self.add_history(task, entry["user_id"], "effort_logged",
                             {"hours": entry["hours"], "note": entry["note"], "work_date": str(entry["work_date"])},
                             entry["created_at"])
            entry.pop("team_id")
            effort_history.append(entry)
        self.db.bulk_insert_mappings(models.TaskEffortEntry, effort_history)
        self.db.bulk_insert_mappings(models.TaskHistory, sorted(self.history, key=lambda item: item["created_at"]))
        self.db.bulk_insert_mappings(models.Notification, sorted(self.notifications, key=lambda item: item["created_at"]))
        self.db.bulk_insert_mappings(models.AuditEvent, sorted(self.audits, key=lambda item: item["created_at"]))
        self.counts.update(
            effort_entries=len(effort_history), history_events=len(self.history),
            notifications=len(self.notifications), audit_events=len(self.audits),
        )


def seed_demo_data(db, task_count=1000, seed=20261206, member_email=None, now=None):
    """Populate the database with demo workspaces, users, tasks, and activity.

    Raises DemoDataExists when the demo users are already present.
    """
    if db.query(models.User).filter(models.User.email.like("%@" + DEMO_EMAIL_DOMAIN)).first():
        raise DemoDataExists("Demo data is already present in this database.")
    member = None
    if member_email:
        member = db.query(models.User).filter(models.User.email == member_email.strip().lower()).first()
        if member is None:
            raise ValueError("No user with email {} exists. Register first or omit --member-email.".format(member_email))
    if now is None:
        now = datetime.now(timezone.utc).replace(microsecond=0)
    elif now.tzinfo is None:
        now = now.replace(tzinfo=timezone.utc)
    seeder = _Seeder(db, random.Random(seed), now, task_count, member)
    seeder.create_users()
    seeder.create_workspaces()
    seeder.create_tasks()
    seeder.create_dependencies()
    seeder.calibrate_capacity()
    seeder.create_planning_data()
    seeder.create_saved_filters()
    seeder.create_login_audit()
    seeder.flush_bulk()
    db.commit()
    tasks = [task for ws in seeder.workspaces for task in ws["tasks"]]
    status_counts = {}
    for task in tasks:
        status_counts[task.status] = status_counts.get(task.status, 0) + 1
    return dict(
        seeder.counts,
        users=len(seeder.users),
        workspaces=len(seeder.workspaces),
        tasks=len(tasks),
        overdue=sum(1 for t in tasks if t.status not in FINISHED_STATUSES | {"Cancelled"} and t.due_date < seeder.today),
        statuses=dict(sorted(status_counts.items())),
        planning_scenarios=seeder.planning_scenarios,
    )
