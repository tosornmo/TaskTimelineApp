import base64
import os
import smtplib
import tempfile
import unittest
import urllib.error
from datetime import date, datetime, timedelta, timezone
from unittest.mock import MagicMock, patch

from sqlalchemy import DateTime, bindparam, create_engine, inspect, text
from sqlalchemy.exc import IntegrityError


_database_file = tempfile.NamedTemporaryFile(suffix=".db", delete=False)
_database_file.close()
os.environ["DATABASE_URL"] = "sqlite:///{}".format(_database_file.name)
os.environ["APP_SECRET_KEY"] = "test-key-not-for-production"

from fastapi.testclient import TestClient

from app import models
from app.database import Base, SessionLocal, engine
from app.main import app
from app.migration_runner import upgrade_database


class TaskApiTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.client = TestClient(app)

    def test_api_responses_send_security_headers_but_docs_can_load_their_assets(self):
        for response in (self.client.get("/api/health"), self.client.get("/api/tasks")):
            self.assertEqual(response.headers["X-Content-Type-Options"], "nosniff")
            self.assertEqual(response.headers["Content-Security-Policy"], "default-src 'none'; frame-ancestors 'none'")
        docs = self.client.get("/docs")
        self.assertEqual(docs.status_code, 200)
        self.assertEqual(docs.headers["X-Content-Type-Options"], "nosniff")
        self.assertNotIn("Content-Security-Policy", docs.headers)

    def setUp(self):
        Base.metadata.drop_all(bind=engine)
        Base.metadata.create_all(bind=engine)

    @classmethod
    def tearDownClass(cls):
        engine.dispose()
        os.unlink(_database_file.name)

    def register(self, email):
        response = self.client.post(
            "/api/auth/register",
            json={
                "email": email,
                "password": "a-strong-password",
                "display_name": "Test User",
            },
        )
        self.assertEqual(response.status_code, 201, response.text)
        return response.json()["access_token"]

    def planning_fixture(self):
        admin = {"Authorization": "Bearer " + self.register("planning-admin@example.com")}
        worker = {"Authorization": "Bearer " + self.register("planning-worker@example.com")}
        reader = {"Authorization": "Bearer " + self.register("planning-reader@example.com")}
        outsider = {"Authorization": "Bearer " + self.register("planning-outsider@example.com")}
        team = self.client.get("/api/teams", headers=admin).json()[0]["id"]
        employee = self.client.get("/api/auth/me", headers=worker).json()["id"]
        for email, role in (("planning-worker@example.com", "Standard User"), ("planning-reader@example.com", "Reader")):
            response = self.client.post(f"/api/teams/{team}/members", headers=admin, json={"email": email, "role": role})
            self.assertEqual(response.status_code, 201, response.text)
        project = self.client.post(f"/api/teams/{team}/projects", headers=admin, json={"name": "Costed project"}).json()["id"]
        response = self.client.post(f"/api/tasks?team_id={team}", headers=admin, json={
            "title": "Costed work", "project_id": project, "start_date": str(date.today()),
            "due_date": str(date.today()), "remaining_effort_hours": 10,
            "assignments": [{"user_id": employee, "role": "Owner"}],
        })
        self.assertEqual(response.status_code, 201, response.text)
        return admin, worker, reader, outsider, team, employee, project, response.json()["id"]

    def test_dated_costs_budgets_forecast_and_time_corrections(self):
        admin, worker, _, _, team, employee, project, task = self.planning_fixture()
        yesterday = date.today() - timedelta(days=1)
        for effective, cost in ((yesterday, "100.00"), (date.today(), "200.00"),
                                (date.today() + timedelta(days=30), "2000.00")):
            saved = self.client.put(f"/api/teams/{team}/cost-rates/{employee}", headers=admin,
                                    json={"effective_from": str(effective), "hourly_cost": cost})
            self.assertEqual(saved.status_code, 200, saved.text)
        self.assertEqual(self.client.put(f"/api/projects/{project}/budget", headers=admin, json={"amount": "5000"}).status_code, 200)
        entries = []
        for worked, hours in ((yesterday, 2), (date.today(), 1)):
            response = self.client.post(f"/api/tasks/{task}/effort", headers=worker,
                                        json={"hours": hours, "note": "Delivery", "work_date": str(worked)})
            self.assertEqual(response.status_code, 201, response.text)
            entries.append(response.json())
        url = f"/api/teams/{team}/spending?anchor={date.today()}&period=month&project_id={project}"
        report = self.client.get(url, headers=admin)
        self.assertEqual(report.status_code, 200, report.text)
        report = report.json()
        self.assertEqual(report["actual_to_date"], 400)
        self.assertEqual(report["forecast"], 1800)
        self.assertEqual(report["series"][-1]["remaining_budget"], 4600)
        self.assertEqual(report["period_spend"], 400 if yesterday.month == date.today().month else 200)
        corrected = self.client.patch(f"/api/time-entries/{entries[0]['id']}", headers=worker,
                                      json={"hours": 3, "note": "Corrected delivery", "work_date": str(yesterday)})
        self.assertEqual(corrected.status_code, 200, corrected.text)
        report = self.client.get(url, headers=admin).json()
        self.assertEqual(report["actual_to_date"], 500)
        self.assertEqual(report["forecast"], 1900)
        self.assertEqual(self.client.get(f"/api/tasks/{task}", headers=worker).json()["remaining_effort_hours"], 7)
        time_url = f"/api/teams/{team}/time-entries?from_date={yesterday}&to_date={date.today()}"
        listed = self.client.get(time_url, headers=worker).json()
        self.assertEqual(listed["total"], 2)
        self.assertTrue(any(item["note"] == "Corrected delivery" for item in listed["items"]))
        self.assertEqual(self.client.get(time_url + "&offset=100", headers=worker).json()["items"], [])
        capacity = self.client.get(f"/api/teams/{team}/capacity", headers=admin).json()
        self.assertEqual(next(row for row in capacity if row["user_id"] == employee)["actual_effort_hours"], 4)
        audit = self.client.get(f"/api/teams/{team}/audit", headers=admin).json()
        self.assertTrue(any(item["event_type"] == "effort_corrected" for item in audit))
        # Changing a dated rate intentionally reprices earlier work.
        self.client.put(f"/api/teams/{team}/cost-rates/{employee}", headers=admin,
                        json={"effective_from": str(yesterday), "hourly_cost": "50"})
        self.assertEqual(self.client.get(url, headers=admin).json()["actual_to_date"], 350)
        self.client.patch(f"/api/time-entries/{entries[0]['id']}", headers=worker,
                          json={"hours": 3, "work_date": str(date.today() - timedelta(days=10))})
        capacity = self.client.get(f"/api/teams/{team}/capacity", headers=admin).json()
        self.assertEqual(next(row for row in capacity if row["user_id"] == employee)["actual_effort_hours"], 1)

    def test_planning_permissions_validation_and_missing_data(self):
        admin, worker, reader, outsider, team, employee, project, task = self.planning_fixture()
        url = f"/api/teams/{team}/spending?anchor={date.today()}&project_id={project}"
        report = self.client.get(url, headers=admin).json()
        self.assertIsNone(report["budget"])
        self.assertIsNone(report["forecast"])
        self.assertEqual(report["unestimated_tasks"], 1)
        entry = self.client.post(f"/api/tasks/{task}/effort", headers=admin, json={"hours": 1}).json()
        report = self.client.get(url, headers=admin).json()
        self.assertEqual(report["missing_rate_entries"], 1)
        self.assertIsNone(report["actual_to_date"])
        self.assertIsNone(report["period_spend"])
        self.assertTrue(all(point["spend"] is None and point["remaining_budget"] is None for point in report["series"]))
        for headers, status in ((worker, 403), (reader, 403), (outsider, 404)):
            self.assertEqual(self.client.get(url, headers=headers).status_code, status)
            self.assertEqual(self.client.put(f"/api/teams/{team}/cost-rates/{employee}", headers=headers,
                                           json={"effective_from": str(date.today()), "hourly_cost": "100"}).status_code, status)
            self.assertEqual(self.client.put(f"/api/projects/{project}/budget", headers=headers, json={"amount": "1000"}).status_code, status)
            self.assertEqual(self.client.patch(f"/api/time-entries/{entry['id']}", headers=headers, json={"hours": 2}).status_code, status)
        self.assertEqual(self.client.patch(f"/api/time-entries/{entry['id']}", headers=admin, json={"hours": 2}).status_code, 200)
        time_url = f"/api/teams/{team}/time-entries?from_date={date.today()}&to_date={date.today()}"
        self.assertEqual(self.client.get(time_url, headers=worker).json()["items"], [])
        admin_id = self.client.get("/api/auth/me", headers=admin).json()["id"]
        self.assertEqual(self.client.get(time_url + f"&employee_id={admin_id}", headers=worker).status_code, 403)
        self.assertEqual(self.client.get(time_url + "&offset=-1", headers=admin).status_code, 422)
        self.assertEqual(self.client.get(f"/api/teams/{team}/time-entries?from_date=2026-02-02&to_date=2026-02-01", headers=admin).status_code, 422)
        for payload in ({"hours": 0}, {"hours": -1}, {"hours": 25}, {"hours": 1, "work_date": str(date.today() + timedelta(days=1))}):
            self.assertEqual(self.client.patch(f"/api/time-entries/{entry['id']}", headers=worker, json=payload).status_code, 422)
        for cost in ("-1", "1.001", "NaN", "Infinity"):
            self.assertEqual(self.client.put(f"/api/teams/{team}/cost-rates/{employee}", headers=admin,
                                            json={"effective_from": str(date.today()), "hourly_cost": cost}).status_code, 422)
        self.assertEqual(self.client.put(f"/api/projects/{project}/budget", headers=admin, json={"amount": -1}).status_code, 422)
        self.assertEqual(self.client.get(url + "&period=year", headers=admin).status_code, 422)
        self.assertEqual(self.client.get(f"/api/teams/{team}/spending?anchor={date.today()}&project_id=999999", headers=admin).status_code, 404)
        self.assertNotIn("hourly_cost", str(self.client.get(f"/api/teams/{team}/projects", headers=worker).json()))
        historical = self.client.get(url.replace(str(date.today()), "2020-01-15"), headers=admin).json()
        self.assertIsNone(historical["forecast"])

    def test_spending_period_boundaries(self):
        from app.planning import period_bounds
        self.assertEqual(period_bounds(date(2024, 2, 20), "month"), (date(2024, 2, 1), date(2024, 2, 29)))
        self.assertEqual(period_bounds(date(2026, 12, 31), "week"), (date(2026, 12, 28), date(2027, 1, 3)))
        self.assertEqual(period_bounds(date(2026, 12, 31), "quarter"), (date(2026, 10, 1), date(2026, 12, 31)))
        self.assertEqual(period_bounds(date(2026, 4, 1), "quarter"), (date(2026, 4, 1), date(2026, 6, 30)))

    def test_time_cost_migration_upgrades_existing_database(self):
        database_file = tempfile.NamedTemporaryFile(suffix=".db", delete=False)
        database_file.close()
        existing_engine = create_engine("sqlite:///{}".format(database_file.name))
        try:
            upgrade_database(existing_engine)
            with existing_engine.begin() as connection:
                connection.execute(text("DROP TABLE project_budgets"))
                connection.execute(text("DROP TABLE employee_cost_rates"))
                connection.execute(text("ALTER TABLE task_effort_entries DROP COLUMN work_date"))
                connection.execute(text("UPDATE alembic_version SET version_num = '0002_project_resources'"))
                connection.execute(text("CREATE TABLE migration_marker (value INTEGER NOT NULL)"))
                connection.execute(text("INSERT INTO migration_marker (value) VALUES (42)"))
            upgrade_database(existing_engine)
            self.assertIn("employee_cost_rates", inspect(existing_engine).get_table_names())
            self.assertIn("project_budgets", inspect(existing_engine).get_table_names())
            self.assertIn("work_date", {column["name"] for column in inspect(existing_engine).get_columns("task_effort_entries")})
            with existing_engine.connect() as connection:
                self.assertEqual(connection.execute(text("SELECT value FROM migration_marker")).scalar(), 42)
        finally:
            existing_engine.dispose()
            os.unlink(database_file.name)

    def test_board_project_filters_keep_unlinked_tasks_separate(self):
        admin, _, _, outsider, team, _, project, linked = self.planning_fixture()
        unlinked = self.client.post(f"/api/tasks?team_id={team}", headers=admin, json={
            "title": "No project", "start_date": str(date.today()), "due_date": str(date.today()),
        }).json()["id"]
        base = f"/api/tasks?team_id={team}"
        self.assertEqual([task["id"] for task in self.client.get(base + "&without_project=true", headers=admin).json()], [unlinked])
        self.assertEqual([task["id"] for task in self.client.get(base + f"&project_id={project}", headers=admin).json()], [linked])
        self.assertEqual(self.client.get(base + f"&project_id={project}&without_project=true", headers=admin).status_code, 422)
        self.assertEqual(self.client.get(base + "&without_project=true", headers=outsider).status_code, 404)

    def test_registration_login_and_private_tasks(self):
        """Register and sign in; keep each user's tasks private.

        Create and list a task, reject an invalid date and another user's update,
        and accept a case-insensitive email at login.
        """
        token = self.register("first@example.com")
        headers = {"Authorization": "Bearer {}".format(token)}
        task_response = self.client.post(
            "/api/tasks",
            headers=headers,
            json={
                "title": "Plan a launch",
                "description": "First draft",
                "start_date": "2026-01-01",
                "due_date": "2026-01-10",
            },
        )
        self.assertEqual(task_response.status_code, 201, task_response.text)
        task_id = task_response.json()["id"]
        self.assertEqual(
            self.client.get("/api/tasks", headers=headers).json()[0]["title"],
            "Plan a launch",
        )
        invalid_update = self.client.patch(
            "/api/tasks/{}".format(task_id),
            headers=headers,
            json={"start_date": "2026-01-11"},
        )
        self.assertEqual(invalid_update.status_code, 422)

        other_token = self.register("second@example.com")
        other_headers = {"Authorization": "Bearer {}".format(other_token)}
        self.assertEqual(self.client.get("/api/tasks", headers=other_headers).json(), [])
        self.assertEqual(
            self.client.patch(
                "/api/tasks/{}".format(task_id),
                headers=other_headers,
                json={"status": "Completed"},
            ).status_code,
            404,
        )
        self.assertEqual(
            self.client.post(
                "/api/auth/login",
                json={"email": "FIRST@example.com", "password": "a-strong-password"},
            ).status_code,
            200,
        )

    def test_rejects_bad_dates_and_duplicate_email(self):
        """Reject a due date before the start date and a duplicate email.

        Invalid dates return HTTP 422; a case-insensitive duplicate returns 409.
        """
        token = self.register("first@example.com")
        headers = {"Authorization": "Bearer {}".format(token)}
        invalid_task = self.client.post(
            "/api/tasks",
            headers=headers,
            json={
                "title": "Bad timeline",
                "start_date": "2026-02-10",
                "due_date": "2026-02-09",
            },
        )
        self.assertEqual(
            invalid_task.status_code, 422,
            "Expected HTTP 422 for a due date before the start date; received HTTP {}".format(invalid_task.status_code),
        )

        duplicate = self.client.post(
            "/api/auth/register",
            json={
                "email": "FIRST@example.com",
                "password": "a-strong-password",
                "display_name": "Second account",
            },
        )
        self.assertEqual(
            duplicate.status_code, 409,
            "Expected HTTP 409 for a duplicate email; received HTTP {}".format(duplicate.status_code),
        )

    def test_requires_authentication_for_task_data(self):
        """Reject unauthenticated access to the task list with HTTP 401."""
        response = self.client.get("/api/tasks")
        self.assertEqual(
            response.status_code, 401,
            "Expected HTTP 401 for an unauthenticated task list; received HTTP {}".format(response.status_code),
        )

    def test_exact_status_filter_distinguishes_custom_overdue_status(self):
        """Distinguish overdue tasks from a custom status named Overdue.

        The normal overdue filter selects past-due tasks; exact status selects
        tasks with the configured Overdue status.
        """
        headers = {"Authorization": "Bearer {}".format(self.register("board@example.com"))}
        team_id = self.client.get("/api/teams", headers=headers).json()[0]["id"]
        url = "/api/teams/{}/configuration".format(team_id)
        settings = self.client.get(url, headers=headers).json()
        settings["lookups"]["statuses"].append("Overdue")
        settings["status_transitions"]["Overdue"] = []
        response = self.client.put(url, headers=headers, json=settings)
        self.assertEqual(response.status_code, 200, response.text)

        for title, status, due_date in (
            ("Actual overdue status", "Overdue", "2099-01-01"),
            ("Past due open task", "Open", "2000-01-02"),
        ):
            response = self.client.post(
                "/api/tasks?team_id={}".format(team_id),
                headers=headers,
                json={"title": title, "status": status, "start_date": "2000-01-01", "due_date": due_date},
            )
            self.assertEqual(response.status_code, 201, response.text)

        base = "/api/tasks?team_id={}&status=Overdue".format(team_id)
        self.assertEqual(
            [task["title"] for task in self.client.get(base, headers=headers).json()],
            ["Past due open task"],
        )
        self.assertEqual(
            [task["title"] for task in self.client.get(base + "&exact_status=true", headers=headers).json()],
            ["Actual overdue status"],
        )

    def test_legacy_task_database_migrates_risk_fields(self):
        """Migrate legacy task data and add risk and audit fields.

        Check the new schema, audit and department tables, and migrated defaults.
        """
        legacy_file = tempfile.NamedTemporaryFile(suffix=".db", delete=False)
        legacy_file.close()
        legacy_engine = create_engine("sqlite:///{}".format(legacy_file.name))
        try:
            with legacy_engine.begin() as connection:
                connection.execute(text("CREATE TABLE users (id INTEGER PRIMARY KEY)"))
                connection.execute(text("CREATE TABLE teams (id INTEGER PRIMARY KEY)"))
                connection.execute(
                    text(
                        "CREATE TABLE tasks ("
                        "id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL, "
                        "title VARCHAR(140) NOT NULL, description TEXT NOT NULL, "
                        "status VARCHAR(20) NOT NULL, start_date DATE NOT NULL, "
                        "due_date DATE NOT NULL, created_at DATETIME NOT NULL, "
                        "updated_at DATETIME NOT NULL)"
                    )
                )
                connection.execute(
                    text(
                        "INSERT INTO tasks "
                        "(id, user_id, title, description, status, start_date, due_date, created_at, updated_at) "
                        "VALUES (1, 1, 'Legacy', '', 'Planned', '2026-01-01', "
                        "'2026-01-02', '2026-01-01', '2026-01-01')"
                    )
                )
            upgrade_database(legacy_engine)
            columns = {
                column["name"]
                for column in inspect(legacy_engine).get_columns("tasks")
            }
            self.assertTrue(
                {
                    "task_type",
                    "risk_category",
                    "risk_impact",
                    "risk_probability",
                    "mitigation_plan",
                    "risk_owner_id",
                }.issubset(columns)
            )
            self.assertIn("audit_events", inspect(legacy_engine).get_table_names())
            self.assertIn("departments", inspect(legacy_engine).get_table_names())
            with legacy_engine.connect() as connection:
                row = connection.execute(
                    text("SELECT status, task_type, mitigation_plan FROM tasks WHERE id = 1")
                ).one()
            self.assertEqual(tuple(row), ("Open", "Task", ""))
        finally:
            legacy_engine.dispose()
            os.unlink(legacy_file.name)

    def test_dependency_rules_cycles_and_status_transitions(self):
        """Enforce dependency gates, workflow transitions and cycle prevention.

        Exercise all five dependency types, chains, removal, reopening and
        rejection of a cross-workspace link.
        """
        headers = {
            "Authorization": "Bearer {}".format(self.register("workflow@example.com"))
        }

        def create_task(title, status="Open", start_date="2026-05-01", due_date="2026-05-10"):
            response = self.client.post(
                "/api/tasks",
                headers=headers,
                json={
                    "title": title,
                    "start_date": start_date,
                    "due_date": due_date,
                    "status": status,
                },
            )
            self.assertEqual(response.status_code, 201, response.text)
            return response.json()

        prerequisite = create_task("Prerequisite")
        dependent = create_task("Dependent")
        relation = self.client.post(
            "/api/tasks/{}/dependencies".format(dependent["id"]),
            headers=headers,
            json={
                "depends_on_task_id": prerequisite["id"],
                "dependency_type": "Finish-to-Start",
            },
        )
        self.assertEqual(relation.status_code, 201, relation.text)
        self.assertTrue(relation.json()["conflict"])
        chain = self.client.get(
            "/api/tasks/{}/dependency-chain".format(dependent["id"]),
            headers=headers,
        )
        self.assertEqual(chain.status_code, 200, chain.text)
        self.assertEqual(
            [item["title"] for item in chain.json()["prerequisites"]],
            ["Prerequisite"],
        )
        self.assertEqual(
            self.client.patch(
                "/api/tasks/{}".format(dependent["id"]),
                headers=headers,
                json={"status": "In Progress"},
            ).status_code,
            409,
        )
        cycle_middle = create_task("Cycle middle")
        self.assertEqual(
            self.client.post(
                "/api/tasks/{}/dependencies".format(cycle_middle["id"]),
                headers=headers,
                json={
                    "depends_on_task_id": dependent["id"],
                    "dependency_type": "Finish-to-Start",
                },
            ).status_code,
            201,
        )
        chain = self.client.get(
            "/api/tasks/{}/dependency-chain".format(prerequisite["id"]),
            headers=headers,
        )
        self.assertEqual(
            [item["title"] for item in chain.json()["downstream"]],
            ["Dependent", "Cycle middle"],
        )
        self.assertEqual(
            self.client.post(
                "/api/tasks/{}/dependencies".format(prerequisite["id"]),
                headers=headers,
                json={
                    "depends_on_task_id": cycle_middle["id"],
                    "dependency_type": "Finish-to-Start",
                },
            ).status_code,
            409,
        )
        self.assertEqual(
            self.client.patch(
                "/api/tasks/{}".format(prerequisite["id"]),
                headers=headers,
                json={"status": "Completed"},
            ).status_code,
            200,
        )
        self.assertEqual(
            self.client.patch(
                "/api/tasks/{}".format(dependent["id"]),
                headers=headers,
                json={"status": "Completed"},
            ).status_code,
            200,
        )
        self.assertEqual(
            self.client.patch(
                "/api/tasks/{}".format(dependent["id"]),
                headers=headers,
                json={"status": "Closed"},
            ).status_code,
            409,
        )
        self.assertEqual(
            self.client.patch(
                "/api/tasks/{}".format(dependent["id"]),
                headers=headers,
                json={"status": "Open"},
            ).status_code,
            200,
        )
        self.assertEqual(
            self.client.delete(
                "/api/tasks/{}/dependencies/{}".format(dependent["id"], relation.json()["id"]),
                headers=headers,
            ).status_code,
            204,
        )
        self.assertNotIn(
            relation.json()["id"],
            [
                item["id"]
                for item in self.client.get(
                    "/api/tasks/{}/dependencies".format(dependent["id"]),
                    headers=headers,
                ).json()
            ],
        )

        start_task = create_task("Start prerequisite")
        start_dependent = create_task("Start dependent")
        start_link = self.client.post(
            "/api/tasks/{}/dependencies".format(start_dependent["id"]),
            headers=headers,
            json={
                "depends_on_task_id": start_task["id"],
                "dependency_type": "Start-to-Start",
            },
        )
        self.assertEqual(start_link.status_code, 201, start_link.text)
        self.assertEqual(
            self.client.patch(
                "/api/tasks/{}".format(start_dependent["id"]),
                headers=headers,
                json={"status": "In Progress"},
            ).status_code,
            409,
        )
        self.assertEqual(
            self.client.patch(
                "/api/tasks/{}".format(start_task["id"]),
                headers=headers,
                json={"status": "In Progress"},
            ).status_code,
            200,
        )
        self.assertEqual(
            self.client.patch(
                "/api/tasks/{}".format(start_dependent["id"]),
                headers=headers,
                json={"status": "In Progress"},
            ).status_code,
            200,
        )

        finish_task = create_task("Finish prerequisite")
        finish_dependent = create_task("Finish dependent")
        finish_link = self.client.post(
            "/api/tasks/{}/dependencies".format(finish_dependent["id"]),
            headers=headers,
            json={
                "depends_on_task_id": finish_task["id"],
                "dependency_type": "Finish-to-Finish",
            },
        )
        self.assertEqual(finish_link.status_code, 201, finish_link.text)
        self.assertEqual(
            self.client.patch(
                "/api/tasks/{}".format(finish_dependent["id"]),
                headers=headers,
                json={"status": "Completed"},
            ).status_code,
            409,
        )
        self.assertEqual(
            self.client.patch(
                "/api/tasks/{}".format(finish_task["id"]),
                headers=headers,
                json={"status": "Completed"},
            ).status_code,
            200,
        )
        self.assertEqual(
            self.client.patch(
                "/api/tasks/{}".format(finish_dependent["id"]),
                headers=headers,
                json={"status": "Completed"},
            ).status_code,
            200,
        )

        blocked_prerequisite = create_task("Blocked prerequisite")
        blocked_task = create_task("Blocked task")
        blocked_link = self.client.post(
            "/api/tasks/{}/dependencies".format(blocked_task["id"]),
            headers=headers,
            json={
                "depends_on_task_id": blocked_prerequisite["id"],
                "dependency_type": "Blocked By",
            },
        )
        self.assertEqual(blocked_link.status_code, 201, blocked_link.text)
        self.assertEqual(
            self.client.patch(
                "/api/tasks/{}".format(blocked_task["id"]),
                headers=headers,
                json={"status": "In Progress"},
            ).status_code,
            409,
        )
        self.assertEqual(
            self.client.patch(
                "/api/tasks/{}".format(blocked_prerequisite["id"]),
                headers=headers,
                json={"status": "Completed"},
            ).status_code,
            200,
        )
        self.assertEqual(
            self.client.patch(
                "/api/tasks/{}".format(blocked_task["id"]),
                headers=headers,
                json={"status": "In Progress"},
            ).status_code,
            200,
        )

        related_prerequisite = create_task("Unrelated prerequisite")
        related_task = create_task("Related task")
        related_link = self.client.post(
            "/api/tasks/{}/dependencies".format(related_task["id"]),
            headers=headers,
            json={
                "depends_on_task_id": related_prerequisite["id"],
                "dependency_type": "Related To",
            },
        )
        self.assertEqual(related_link.status_code, 201, related_link.text)
        self.assertEqual(
            self.client.patch(
                "/api/tasks/{}".format(related_task["id"]),
                headers=headers,
                json={"status": "In Progress"},
            ).status_code,
            200,
        )

        draft = create_task("Draft task", status="Draft")
        self.assertEqual(
            self.client.patch(
                "/api/tasks/{}".format(draft["id"]),
                headers=headers,
                json={"status": "Closed"},
            ).status_code,
            409,
        )
        self.assertEqual(
            self.client.patch(
                "/api/tasks/{}".format(draft["id"]),
                headers=headers,
                json={"status": "Open"},
            ).status_code,
            200,
        )

        other_headers = {
            "Authorization": "Bearer {}".format(self.register("workflow-other@example.com"))
        }
        foreign = self.client.post(
            "/api/tasks",
            headers=other_headers,
            json={
                "title": "Foreign task",
                "start_date": "2026-05-01",
                "due_date": "2026-05-10",
            },
        ).json()
        self.assertEqual(
            self.client.post(
                "/api/tasks/{}/dependencies".format(draft["id"]),
                headers=headers,
                json={
                    "depends_on_task_id": foreign["id"],
                    "dependency_type": "Related To",
                },
            ).status_code,
            404,
        )

    def test_task_metadata_comments_and_history_are_private(self):
        """Store task metadata, comments and history without exposing them to outsiders."""
        token = self.register("history@example.com")
        headers = {"Authorization": "Bearer {}".format(token)}
        response = self.client.post(
            "/api/tasks",
            headers=headers,
            json={
                "title": "Prepare quarterly review",
                "start_date": "2026-03-01",
                "due_date": "2026-03-10",
                "status": "Blocked",
                "priority": "High",
                "responsible_person": "Alex Morgan",
                "category": "Operations",
                "project": "Quarterly review",
                "risk_level": "Medium",
                "progress_percent": 35,
            },
        )
        self.assertEqual(response.status_code, 201, response.text)
        task = response.json()
        self.assertEqual(task["status"], "Blocked")
        self.assertEqual(task["responsible_person"], "Alex Morgan")
        self.assertEqual(task["progress_percent"], 35)

        updated = self.client.patch(
            "/api/tasks/{}".format(task["id"]),
            headers=headers,
            json={"progress_percent": 50},
        )
        self.assertEqual(updated.status_code, 200, updated.text)
        self.assertEqual(updated.json()["progress_percent"], 50)

        comment = self.client.post(
            "/api/tasks/{}/comments".format(task["id"]),
            headers=headers,
            json={"comment": "Waiting for a dependency."},
        )
        self.assertEqual(comment.status_code, 201, comment.text)
        self.assertEqual(comment.json()["details"]["comment"], "Waiting for a dependency.")

        history = self.client.get(
            "/api/tasks/{}/history".format(task["id"]), headers=headers
        )
        self.assertEqual(history.status_code, 200, history.text)
        self.assertEqual(
            [entry["action"] for entry in history.json()],
            ["comment", "updated", "created"],
        )
        self.assertEqual(history.json()[1]["details"]["after"]["progress_percent"], 50)

        other_headers = {
            "Authorization": "Bearer {}".format(self.register("other-history@example.com"))
        }
        self.assertEqual(
            self.client.get(
                "/api/tasks/{}/history".format(task["id"]), headers=other_headers
            ).status_code,
            404,
        )
        self.assertEqual(
            self.client.patch(
                "/api/tasks/{}".format(task["id"]),
                headers=headers,
                json={"progress_percent": 101},
            ).status_code,
            422,
        )
        self.assertEqual(
            self.client.post(
                "/api/tasks",
                headers=headers,
                json={
                    "title": "Invalid priority",
                    "start_date": "2026-03-01",
                    "due_date": "2026-03-02",
                    "priority": "Urgent",
                },
            ).status_code,
            422,
        )

    def test_team_reports_include_metrics_workload_and_team_scoped_tasks(self):
        """Calculate task metrics and workload using only the selected workspace.

        Check empty reports, overdue and blocked tasks, reopening and team counts.
        """
        admin_headers = {
            "Authorization": "Bearer {}".format(self.register("report-admin@example.com"))
        }
        worker_headers = {
            "Authorization": "Bearer {}".format(self.register("report-worker@example.com"))
        }
        outsider_headers = {
            "Authorization": "Bearer {}".format(self.register("report-outsider@example.com"))
        }
        team = self.client.get("/api/teams", headers=admin_headers).json()[0]
        admin_id = self.client.get("/api/auth/me", headers=admin_headers).json()["id"]
        worker_id = self.client.get("/api/auth/me", headers=worker_headers).json()["id"]
        member = self.client.post(
            "/api/teams/{}/members".format(team["id"]),
            headers=admin_headers,
            json={"email": "report-worker@example.com", "role": "Standard User"},
        )
        self.assertEqual(member.status_code, 201, member.text)
        empty_report = self.client.get(
            "/api/reports?team_id={}".format(team["id"]),
            headers=admin_headers,
        )
        self.assertEqual(empty_report.status_code, 200, empty_report.text)
        self.assertEqual(empty_report.json()["summary"]["total_tasks"], 0)
        self.assertIsNone(empty_report.json()["summary"]["on_time_completion_rate"])

        yesterday = date.today() - timedelta(days=1)
        last_week = date.today() - timedelta(days=7)

        def create_task(title, due_date, risk_level=None, assignments=None):
            payload = {
                "title": title,
                "start_date": last_week.isoformat(),
                "due_date": due_date.isoformat(),
            }
            if risk_level:
                payload["risk_level"] = risk_level
            if assignments is not None:
                payload["assignments"] = assignments
            response = self.client.post(
                "/api/tasks?team_id={}".format(team["id"]),
                headers=admin_headers,
                json=payload,
            )
            self.assertEqual(response.status_code, 201, response.text)
            return response.json()

        overdue = create_task("Overdue task", yesterday, "High")
        late_completion = create_task("Late completion", yesterday)
        risk_task = create_task(
            "Blocked high-risk task",
            date.today() + timedelta(days=5),
            "Critical",
            [
                {"user_id": admin_id, "role": "Owner"},
                {"user_id": worker_id, "role": "Responsible"},
            ],
        )
        completed = self.client.patch(
            "/api/tasks/{}".format(late_completion["id"]),
            headers=admin_headers,
            json={"status": "Completed"},
        )
        self.assertEqual(completed.status_code, 200, completed.text)
        reopened = self.client.patch(
            "/api/tasks/{}".format(late_completion["id"]),
            headers=admin_headers,
            json={"status": "Open"},
        )
        self.assertEqual(reopened.status_code, 200, reopened.text)
        started = self.client.patch(
            "/api/tasks/{}".format(risk_task["id"]),
            headers=admin_headers,
            json={"status": "In Progress"},
        )
        self.assertEqual(started.status_code, 200, started.text)
        blocked = self.client.patch(
            "/api/tasks/{}".format(risk_task["id"]),
            headers=admin_headers,
            json={"status": "Blocked"},
        )
        self.assertEqual(blocked.status_code, 200, blocked.text)
        reassigned = self.client.patch(
            "/api/tasks/{}".format(risk_task["id"]),
            headers=admin_headers,
            json={
                "assignments": [
                    {"user_id": worker_id, "role": "Owner"},
                    {"user_id": admin_id, "role": "Responsible"},
                ]
            },
        )
        self.assertEqual(reassigned.status_code, 200, reassigned.text)

        response = self.client.get(
            "/api/reports?team_id={}".format(team["id"]),
            headers=admin_headers,
        )
        self.assertEqual(response.status_code, 200, response.text)
        report = response.json()
        self.assertEqual(report["summary"]["total_tasks"], 3)
        self.assertEqual(report["summary"]["open_tasks"], 3)
        self.assertEqual(report["summary"]["overdue_tasks"], 2)
        self.assertEqual(report["summary"]["blocked_tasks"], 1)
        self.assertEqual(report["summary"]["reopened_tasks"], 1)
        self.assertEqual(report["summary"]["completed_tasks"], 0)
        self.assertEqual(report["summary"]["completed_late"], 1)
        self.assertEqual(report["summary"]["on_time_completion_rate"], 0.0)
        self.assertEqual(
            {item["user_id"]: item["assigned_tasks"] for item in report["workload"]},
            {admin_id: 3, worker_id: 1},
        )
        self.assertEqual(report["teams_by_task_count"][0]["task_count"], 3)
        self.assertEqual(
            self.client.get(
                "/api/reports?team_id={}".format(team["id"]),
                headers=outsider_headers,
            ).status_code,
            404,
        )

    def test_demo_seed_produces_consistent_workspaces_and_capacity(self):
        """Seed demo users, workspaces, task risks and capacity consistently.

        Reject duplicate seeding and verify demo login and workspace data.
        """
        from app.database import SessionLocal
        from app.demo_seed import DemoDataExists, seed_demo_data

        db = SessionLocal()
        try:
            summary = seed_demo_data(db, task_count=150, seed=7)
            self.assertEqual(summary["users"], 20)
            self.assertEqual(summary["workspaces"], 3)
            self.assertEqual(summary["tasks"], 150)
            self.assertEqual(summary["project_budgets"], 12)
            self.assertGreater(summary["project_resources"], 0)
            self.assertGreater(summary["cost_rates"], 40)
            self.assertEqual(db.execute(text("SELECT COUNT(*) FROM employee_cost_rates WHERE hourly_cost < 950 OR hourly_cost > 1700")).scalar(), 0)
            self.assertGreater(db.execute(text("SELECT COUNT(DISTINCT hourly_cost) FROM employee_cost_rates")).scalar(), 10)
            self.assertEqual(db.execute(text("SELECT COUNT(*) FROM task_effort_entries WHERE work_date IS NULL")).scalar(), 0)
            self.assertGreater(db.execute(text("SELECT COUNT(*) FROM task_effort_entries WHERE date(created_at) > work_date")).scalar(), 0)
            self.assertEqual(db.execute(text(
                "SELECT COUNT(*) FROM project_resources r JOIN projects p ON p.id = r.project_id "
                "JOIN team_memberships m ON m.id = r.membership_id WHERE p.team_id != m.team_id"
            )).scalar(), 0)
            with self.assertRaises(DemoDataExists):
                seed_demo_data(db, task_count=10)
            missing_risk = db.execute(
                text("SELECT COUNT(*) FROM tasks WHERE risk_level IS NULL OR risk_owner_id IS NULL")
            ).scalar()
            self.assertEqual(missing_risk, 0)
            future_rows = db.execute(
                text("SELECT COUNT(*) FROM task_history WHERE created_at > :now").bindparams(
                    bindparam("now", type_=DateTime(timezone=True))
                ),
                {"now": datetime.now(timezone.utc)},
            ).scalar()
            self.assertEqual(future_rows, 0)
        finally:
            db.close()

        login = self.client.post(
            "/api/auth/login",
            json={"email": "ava.lindqvist@daymark.example", "password": "DemoPass123!"},
        )
        self.assertEqual(login.status_code, 200, login.text)
        headers = {"Authorization": "Bearer {}".format(login.json()["access_token"])}
        teams = self.client.get("/api/teams", headers=headers).json()
        self.assertEqual(len(teams), 3)
        for team in teams:
            report = self.client.get("/api/reports?team_id={}".format(team["id"]), headers=headers)
            self.assertEqual(report.status_code, 200, report.text)
            capacity = self.client.get("/api/teams/{}/capacity".format(team["id"]), headers=headers)
            self.assertEqual(capacity.status_code, 200, capacity.text)
            self.assertTrue(any(item["remaining_effort_hours"] > 0 for item in capacity.json()))
            departments = self.client.get("/api/teams/{}/departments".format(team["id"]), headers=headers)
            self.assertEqual(departments.status_code, 200, departments.text)
            self.assertEqual(len(departments.json()), 3)
            allocations = self.client.get(f"/api/teams/{team['id']}/project-resources", headers=headers).json()
            self.assertTrue(allocations)
            self.assertTrue(any(
                sum(item["weekly_hours"] for item in allocations if item["user_id"] == member["user_id"]) > member["weekly_capacity_hours"]
                for member in capacity.json()
            ))
            for period in ("week", "month", "quarter"):
                spending = self.client.get(
                    f"/api/teams/{team['id']}/spending?anchor={date.today()}&period={period}", headers=headers,
                )
                self.assertEqual(spending.status_code, 200, spending.text)
                figures = spending.json()
                self.assertEqual(figures["missing_rate_entries"], 0)
                self.assertEqual(figures["unestimated_tasks"], 0)
                self.assertGreater(figures["actual_to_date"], 0)
                self.assertGreater(figures["forecast"], figures["actual_to_date"])
                self.assertIsNotNone(figures["budget"])
                self.assertAlmostEqual(figures["series"][-1]["remaining_budget"], figures["budget"] - figures["actual_to_date"], places=2)
            projects = self.client.get(f"/api/teams/{team['id']}/projects", headers=headers).json()
            for project in projects:
                seeded = next(item for item in summary["planning_scenarios"] if item["project"] == project["name"])
                response = self.client.get(
                    f"/api/teams/{team['id']}/spending?anchor={date.today()}&project_id={project['id']}", headers=headers,
                )
                self.assertEqual(response.status_code, 200, response.text)
                figures = response.json()
                self.assertEqual(figures["actual_to_date"], seeded["actual"])
                self.assertEqual(figures["forecast"], seeded["forecast"])
                self.assertEqual(figures["budget"], seeded["budget"])
                if seeded["scenario"] == "Healthy headroom":
                    self.assertLess(figures["forecast"], figures["budget"])
                elif seeded["scenario"] == "Forecast over budget":
                    self.assertLess(figures["actual_to_date"], figures["budget"])
                    self.assertGreater(figures["forecast"], figures["budget"])
                elif seeded["scenario"] == "Already overspent":
                    self.assertGreater(figures["actual_to_date"], figures["budget"])
                else:
                    self.assertGreater(figures["forecast"] / figures["budget"], 0.95)
                    self.assertLess(figures["forecast"], figures["budget"])

    def test_task_paging_scopes_summary_and_activity(self):
        """Keep task pages, counts, filters and activity consistent.

        Check pagination, personal and completed scopes, date windows, sorting,
        invalid parameters and access by outsiders.
        """
        from app.database import SessionLocal
        from app.demo_seed import seed_demo_data

        db = SessionLocal()
        try:
            seed_demo_data(db, task_count=150, seed=11)
        finally:
            db.close()
        login = self.client.post(
            "/api/auth/login",
            json={"email": "ava.lindqvist@daymark.example", "password": "DemoPass123!"},
        )
        headers = {"Authorization": "Bearer {}".format(login.json()["access_token"])}
        ava_id = login.json()["user"]["id"]
        team_id = self.client.get("/api/teams", headers=headers).json()[0]["id"]
        base = "/api/tasks?team_id={}".format(team_id)

        summary = self.client.get("/api/tasks/summary?team_id={}".format(team_id), headers=headers)
        self.assertEqual(summary.status_code, 200, summary.text)
        counts = summary.json()
        self.assertEqual(counts["scopes"]["open"] + counts["scopes"]["done"], counts["scopes"]["all"])
        self.assertEqual(sum(counts["buckets"].values()), counts["scopes"]["open"])
        self.assertEqual(counts["buckets"]["overdue"], counts["scopes"]["overdue"])

        full = self.client.get(base + "&scope=open", headers=headers)
        self.assertEqual(full.headers["X-Total-Count"], str(counts["scopes"]["open"]))
        paged_ids = []
        for offset in range(0, counts["scopes"]["open"], 10):
            page = self.client.get(base + "&scope=open&limit=10&offset={}".format(offset), headers=headers)
            self.assertEqual(page.headers["X-Total-Count"], str(counts["scopes"]["open"]))
            self.assertLessEqual(len(page.json()), 10)
            paged_ids.extend(task["id"] for task in page.json())
        self.assertEqual(paged_ids, [task["id"] for task in full.json()])

        mine = self.client.get(base + "&mine=true&scope=all", headers=headers).json()
        self.assertTrue(mine)
        for task in mine:
            self.assertTrue(any(
                item["user_id"] == ava_id and item["role"] != "Observer" for item in task["assignments"]
            ))
        done = self.client.get(base + "&scope=done", headers=headers).json()
        self.assertTrue(all(task["status"] in {"Completed", "Closed", "Cancelled"} for task in done))

        window_start, window_end = date.today(), date.today() + timedelta(days=13)
        window = self.client.get(
            base + "&scope=all&sort=start&active_from={}&active_to={}".format(window_start, window_end),
            headers=headers,
        ).json()
        self.assertTrue(window)
        for task in window:
            self.assertLessEqual(task["start_date"], window_end.isoformat())
            self.assertGreaterEqual(task["due_date"], window_start.isoformat())

        ranks = {"Critical": 3, "High": 2, "Medium": 1, "Low": 0}
        by_priority = self.client.get(base + "&scope=open&sort=priority", headers=headers).json()
        priority_ranks = [ranks[task["priority"]] for task in by_priority]
        self.assertEqual(priority_ranks, sorted(priority_ranks, reverse=True))

        self.assertEqual(self.client.get(base + "&limit=0", headers=headers).status_code, 422)
        self.assertEqual(self.client.get(base + "&scope=later", headers=headers).status_code, 422)

        single = self.client.get("/api/tasks/{}".format(full.json()[0]["id"]), headers=headers)
        self.assertEqual(single.status_code, 200, single.text)
        outsider = {"Authorization": "Bearer {}".format(self.register("outsider@example.com"))}
        self.assertEqual(
            self.client.get("/api/tasks/{}".format(full.json()[0]["id"]), headers=outsider).status_code,
            404,
        )

        activity = self.client.get("/api/teams/{}/activity?limit=5".format(team_id), headers=headers)
        self.assertEqual(activity.status_code, 200, activity.text)
        self.assertEqual(len(activity.json()), 5)
        team_task_ids = {task["id"] for task in self.client.get(base + "&scope=all", headers=headers).json()}
        self.assertTrue(all(entry["task_id"] in team_task_ids for entry in activity.json()))

    def test_team_membership_assignment_and_reader_permissions(self):
        """Manage membership and assignments while enforcing reader permissions.

        Check duplicate and missing members, reassignment, promotion, removal
        and workspace isolation.
        """
        admin_headers = {
            "Authorization": "Bearer {}".format(self.register("team-admin@example.com"))
        }
        worker_headers = {
            "Authorization": "Bearer {}".format(self.register("team-worker@example.com"))
        }
        reader_headers = {
            "Authorization": "Bearer {}".format(self.register("team-reader@example.com"))
        }
        outsider_headers = {
            "Authorization": "Bearer {}".format(self.register("team-outsider@example.com"))
        }
        admin_id = self.client.get("/api/auth/me", headers=admin_headers).json()["id"]
        worker_id = self.client.get("/api/auth/me", headers=worker_headers).json()["id"]
        team = self.client.get("/api/teams", headers=admin_headers).json()[0]

        add_worker = self.client.post(
            "/api/teams/{}/members".format(team["id"]),
            headers=admin_headers,
            json={"email": "team-worker@example.com", "role": "Standard User"},
        )
        self.assertEqual(add_worker.status_code, 201, add_worker.text)
        add_reader = self.client.post(
            "/api/teams/{}/members".format(team["id"]),
            headers=admin_headers,
            json={"email": "team-reader@example.com", "role": "Reader"},
        )
        self.assertEqual(add_reader.status_code, 201, add_reader.text)
        self.assertEqual(
            self.client.post(
                "/api/teams/{}/members".format(team["id"]),
                headers=admin_headers,
                json={"email": "team-worker@example.com"},
            ).status_code,
            409,
        )
        self.assertEqual(
            self.client.post(
                "/api/teams/{}/members".format(team["id"]),
                headers=admin_headers,
                json={"email": "not-registered@example.com"},
            ).status_code,
            404,
        )

        task_response = self.client.post(
            "/api/tasks?team_id={}".format(team["id"]),
            headers=admin_headers,
            json={
                "title": "Shared launch task",
                "start_date": "2026-04-01",
                "due_date": "2026-04-10",
                "assignments": [
                    {"user_id": admin_id, "role": "Owner"},
                    {"user_id": worker_id, "role": "Responsible"},
                ],
            },
        )
        self.assertEqual(task_response.status_code, 201, task_response.text)
        task = task_response.json()
        self.assertEqual(task["team_id"], team["id"])
        self.assertEqual(
            {assignment["user_id"]: assignment["role"] for assignment in task["assignments"]},
            {admin_id: "Owner", worker_id: "Responsible"},
        )
        self.assertEqual(
            len(self.client.get(
                "/api/tasks?team_id={}".format(team["id"]), headers=worker_headers
            ).json()),
            1,
        )
        self.assertEqual(
            self.client.patch(
                "/api/tasks/{}".format(task["id"]),
                headers=worker_headers,
                json={"progress_percent": 20},
            ).status_code,
            200,
        )
        self.assertEqual(
            self.client.patch(
                "/api/tasks/{}".format(task["id"]),
                headers=worker_headers,
                json={"assignments": [{"user_id": worker_id, "role": "Owner"}]},
            ).status_code,
            403,
        )
        self.assertEqual(
            self.client.get(
                "/api/tasks?team_id={}".format(team["id"]), headers=reader_headers
            ).status_code,
            200,
        )
        self.assertEqual(
            self.client.patch(
                "/api/tasks/{}".format(task["id"]),
                headers=reader_headers,
                json={"status": "Completed"},
            ).status_code,
            403,
        )
        promoted = self.client.patch(
            "/api/teams/{}/members/{}".format(team["id"], self.client.get(
                "/api/auth/me", headers=reader_headers
            ).json()["id"]),
            headers=admin_headers,
            json={"role": "Manager"},
        )
        self.assertEqual(promoted.status_code, 200, promoted.text)
        reassigned = self.client.patch(
            "/api/tasks/{}".format(task["id"]),
            headers=reader_headers,
            json={
                "assignments": [
                    {"user_id": worker_id, "role": "Owner"},
                    {"user_id": promoted.json()["user_id"], "role": "Responsible"},
                ]
            },
        )
        self.assertEqual(reassigned.status_code, 200, reassigned.text)
        self.assertEqual(
            self.client.patch(
                "/api/teams/{}/members/{}".format(team["id"], admin_id),
                headers=admin_headers,
                json={"role": "Manager"},
            ).status_code,
            409,
        )
        team_history = self.client.get(
            "/api/teams/{}/history".format(team["id"]), headers=admin_headers
        )
        self.assertEqual(team_history.status_code, 200, team_history.text)
        self.assertIn("member_role_changed", [entry["action"] for entry in team_history.json()])
        removal = self.client.delete(
            "/api/teams/{}/members/{}".format(team["id"], worker_id),
            headers=admin_headers,
        )
        self.assertEqual(removal.status_code, 204, removal.text)
        remaining_task = self.client.get(
            "/api/tasks?team_id={}".format(team["id"]), headers=admin_headers
        ).json()[0]
        self.assertIn(
            {"user_id": admin_id, "email": "team-admin@example.com", "display_name": "Test User", "role": "Owner"},
            remaining_task["assignments"],
        )
        self.assertEqual(
            self.client.get(
                "/api/teams/{}/history".format(team["id"]), headers=admin_headers
            ).json()[0]["action"],
            "member_removed",
        )
        self.assertEqual(
            self.client.get(
                "/api/tasks?team_id={}".format(team["id"]), headers=outsider_headers
            ).status_code,
            404,
        )

    def test_risk_fields_and_in_app_notifications(self):
        """Record task risks and notify assigned members of relevant changes.

        Check notification events, disabled events, read state, risk owner
        validation and workspace isolation.
        """
        admin_headers = {
            "Authorization": "Bearer {}".format(self.register("risk-admin@example.com"))
        }
        worker_headers = {
            "Authorization": "Bearer {}".format(self.register("risk-worker@example.com"))
        }
        outsider_headers = {
            "Authorization": "Bearer {}".format(self.register("risk-outsider@example.com"))
        }
        team = self.client.get("/api/teams", headers=admin_headers).json()[0]
        admin_id = self.client.get("/api/auth/me", headers=admin_headers).json()["id"]
        worker_id = self.client.get("/api/auth/me", headers=worker_headers).json()["id"]
        self.assertEqual(
            self.client.post(
                "/api/teams/{}/members".format(team["id"]),
                headers=admin_headers,
                json={"email": "risk-worker@example.com"},
            ).status_code,
            201,
        )
        task_response = self.client.post(
            "/api/tasks?team_id={}".format(team["id"]),
            headers=admin_headers,
            json={
                "title": "Launch dependency",
                "start_date": date.today().isoformat(),
                "due_date": (date.today() + timedelta(days=14)).isoformat(),
                "task_type": "Issue",
                "risk_level": "Medium",
                "risk_category": "Dependency",
                "risk_impact": "High",
                "risk_probability": "Medium",
                "mitigation_plan": "Confirm the vendor delivery date.",
                "risk_owner_id": worker_id,
                "assignments": [
                    {"user_id": admin_id, "role": "Owner"},
                    {"user_id": worker_id, "role": "Responsible"},
                ],
            },
        )
        self.assertEqual(task_response.status_code, 201, task_response.text)
        task = task_response.json()
        self.assertEqual(task["risk_owner"], "Test User")
        self.assertEqual(task["risk_category"], "Dependency")
        self.assertEqual(task["mitigation_plan"], "Confirm the vendor delivery date.")
        initial_notifications = self.client.get(
            "/api/notifications?team_id={}".format(team["id"]),
            headers=worker_headers,
        )
        self.assertEqual(initial_notifications.status_code, 200, initial_notifications.text)
        self.assertEqual(initial_notifications.json()[0]["event"], "task_assigned")
        self.assertEqual(
            self.client.patch(
                "/api/notifications/{}/read".format(initial_notifications.json()[0]["id"]),
                headers=worker_headers,
            ).status_code,
            204,
        )

        updated = self.client.patch(
            "/api/tasks/{}".format(task["id"]),
            headers=admin_headers,
            json={"risk_level": "High", "status": "In Progress"},
        )
        self.assertEqual(updated.status_code, 200, updated.text)
        self.assertEqual(
            self.client.post(
                "/api/tasks/{}/comments".format(task["id"]),
                headers=admin_headers,
                json={"comment": "Reviewed mitigation."},
            ).status_code,
            201,
        )
        reassigned = self.client.patch(
            "/api/tasks/{}".format(task["id"]),
            headers=admin_headers,
            json={
                "assignments": [
                    {"user_id": admin_id, "role": "Owner"},
                    {"user_id": worker_id, "role": "Contributor"},
                ]
            },
        )
        self.assertEqual(reassigned.status_code, 200, reassigned.text)
        events = {
            item["event"]
            for item in self.client.get(
                "/api/notifications?team_id={}".format(team["id"]),
                headers=worker_headers,
            ).json()
        }
        self.assertTrue(
            {
                "task_assigned",
                "task_reassigned",
                "status_changed",
                "comment_added",
                "risk_increased",
            }.issubset(events)
        )
        notification_ids = {
            item["id"]
            for item in self.client.get(
                "/api/notifications?team_id={}".format(team["id"]),
                headers=worker_headers,
            ).json()
        }
        team_settings = self.client.get(
            "/api/teams/{}/configuration".format(team["id"]),
            headers=admin_headers,
        ).json()
        team_settings["notifications"]["enabled_events"].remove("comment_added")
        self.assertEqual(
            self.client.put(
                "/api/teams/{}/configuration".format(team["id"]),
                headers=admin_headers,
                json=team_settings,
            ).status_code,
            200,
        )
        self.assertEqual(
            self.client.post(
                "/api/tasks/{}/comments".format(task["id"]),
                headers=admin_headers,
                json={"comment": "This event is disabled."},
            ).status_code,
            201,
        )
        self.assertEqual(
            {
                item["id"]
                for item in self.client.get(
                    "/api/notifications?team_id={}".format(team["id"]),
                    headers=worker_headers,
                ).json()
            },
            notification_ids,
        )
        self.assertEqual(
            self.client.patch(
                "/api/tasks/{}".format(task["id"]),
                headers=admin_headers,
                json={"risk_owner_id": self.client.get(
                    "/api/auth/me", headers=outsider_headers
                ).json()["id"]},
            ).status_code,
            422,
        )
        self.assertEqual(
            self.client.get(
                "/api/notifications?team_id={}".format(team["id"]),
                headers=outsider_headers,
            ).status_code,
            404,
        )
        self.assertEqual(
            self.client.patch(
                "/api/notifications/read-all?team_id={}".format(team["id"]),
                headers=worker_headers,
            ).status_code,
            204,
        )
        self.assertEqual(
            self.client.delete(
                "/api/teams/{}/members/{}".format(team["id"], worker_id),
                headers=admin_headers,
            ).status_code,
            204,
        )
        updated_task = self.client.get(
            "/api/tasks?team_id={}".format(team["id"]),
            headers=admin_headers,
        ).json()[0]
        self.assertIsNone(updated_task["risk_owner_id"])
        self.assertIsNone(updated_task["risk_owner"])

    def test_project_resource_migration_upgrades_existing_database(self):
        database_file = tempfile.NamedTemporaryFile(suffix=".db", delete=False)
        database_file.close()
        existing_engine = create_engine("sqlite:///{}".format(database_file.name))
        try:
            upgrade_database(existing_engine)
            with existing_engine.begin() as connection:
                connection.execute(text("DROP TABLE project_resources"))
                connection.execute(text("UPDATE alembic_version SET version_num = '0001_phase1'"))
                connection.execute(text("CREATE TABLE migration_marker (value INTEGER NOT NULL)"))
                connection.execute(text("INSERT INTO migration_marker (value) VALUES (42)"))
            upgrade_database(existing_engine)
            self.assertIn("project_resources", inspect(existing_engine).get_table_names())
            with existing_engine.connect() as connection:
                self.assertEqual(connection.execute(text("SELECT value FROM migration_marker")).scalar(), 42)
        finally:
            existing_engine.dispose()
            os.unlink(database_file.name)

    def test_project_resource_allocations_and_workspace_membership(self):
        admin_headers = {"Authorization": "Bearer {}".format(self.register("allocation-admin@example.com"))}
        worker_headers = {"Authorization": "Bearer {}".format(self.register("allocation-worker@example.com"))}
        outsider_headers = {"Authorization": "Bearer {}".format(self.register("allocation-outsider@example.com"))}
        team_id = self.client.get("/api/teams", headers=admin_headers).json()[0]["id"]
        worker_id = self.client.get("/api/auth/me", headers=worker_headers).json()["id"]
        outsider_id = self.client.get("/api/auth/me", headers=outsider_headers).json()["id"]
        added = self.client.post(
            "/api/teams/{}/members".format(team_id), headers=admin_headers,
            json={"email": "allocation-worker@example.com", "role": "Standard User"},
        )
        self.assertEqual(added.status_code, 201, added.text)
        project = self.client.post(
            "/api/teams/{}/projects".format(team_id), headers=admin_headers, json={"name": "Allocation project"},
        )
        self.assertEqual(project.status_code, 201, project.text)
        project_id = project.json()["id"]
        url = "/api/projects/{}/resources/{}".format(project_id, worker_id)
        listing = "/api/teams/{}/project-resources".format(team_id)
        self.assertEqual(self.client.get(listing, headers=outsider_headers).status_code, 404)
        self.assertEqual(self.client.put(url, headers=worker_headers, json={"weekly_hours": 10}).status_code, 403)
        self.assertEqual(self.client.delete(url, headers=worker_headers).status_code, 403)
        self.assertEqual(
            self.client.put(
                "/api/projects/{}/resources/{}".format(project_id, outsider_id),
                headers=admin_headers, json={"weekly_hours": 10},
            ).status_code, 422,
        )
        for invalid in (-1, 169):
            self.assertEqual(self.client.put(url, headers=admin_headers, json={"weekly_hours": invalid}).status_code, 422)
        for hours in (0, 60):
            response = self.client.put(url, headers=admin_headers, json={"weekly_hours": hours})
            self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(self.client.get(listing, headers=admin_headers).json(), [
            {"project_id": project_id, "user_id": worker_id, "weekly_hours": 60},
        ])
        self.assertEqual(self.client.delete(url, headers=admin_headers).status_code, 204)
        self.assertEqual(self.client.get(listing, headers=admin_headers).json(), [])
        audit = self.client.get("/api/teams/{}/audit".format(team_id), headers=admin_headers)
        self.assertEqual(audit.status_code, 200, audit.text)
        self.assertIn("project_resource_updated", [item["event_type"] for item in audit.json()])
        self.assertIn("project_resource_removed", [item["event_type"] for item in audit.json()])
        self.assertEqual(self.client.put(url, headers=admin_headers, json={"weekly_hours": 5}).status_code, 200)
        self.assertEqual(self.client.delete(
            "/api/teams/{}/members/{}".format(team_id, worker_id), headers=admin_headers,
        ).status_code, 204)
        self.assertEqual(self.client.get(listing, headers=admin_headers).json(), [])
        self.assertEqual(added.status_code, self.client.post(
            "/api/teams/{}/members".format(team_id), headers=admin_headers,
            json={"email": "allocation-worker@example.com", "role": "Standard User"},
        ).status_code)
        self.assertEqual(self.client.get(listing, headers=admin_headers).json(), [])
        self.assertEqual(self.client.put(url, headers=admin_headers, json={"weekly_hours": 5}).status_code, 200)
        self.assertEqual(self.client.delete("/api/projects/{}".format(project_id), headers=admin_headers).status_code, 204)
        self.assertEqual(self.client.get(listing, headers=admin_headers).json(), [])

    def test_project_structure_validation_and_deletion_preserves_tasks(self):
        """UC-20–22: scope project structure, reject invalid links and preserve tasks on deletion."""
        admin = {"Authorization": "Bearer {}".format(self.register("structure-owner@example.com"))}
        outsider = {"Authorization": "Bearer {}".format(self.register("structure-other@example.com"))}
        team = self.client.get("/api/teams", headers=admin).json()[0]["id"]
        other_team = self.client.get("/api/teams", headers=outsider).json()[0]["id"]
        other_user = self.client.get("/api/auth/me", headers=outsider).json()["id"]
        departments = "/api/teams/{}/departments".format(team)
        projects = "/api/teams/{}/projects".format(team)
        foreign_department = self.client.post(
            "/api/teams/{}/departments".format(other_team), headers=outsider, json={"name": "Other"},
        )
        self.assertEqual(foreign_department.status_code, 201, foreign_department.text)
        for name in ("Delivery", "Support"):
            response = self.client.post(departments, headers=admin, json={"name": name})
            self.assertEqual(response.status_code, 201, response.text)
        department_list = self.client.get(departments, headers=admin).json()
        department_id, support_id = [item["id"] for item in department_list]
        for name, expected in (("  ", 422), ("Delivery", 409)):
            self.assertEqual(self.client.post(departments, headers=admin, json={"name": name}).status_code, expected)
        duplicate = self.client.patch(
            "/api/departments/{}".format(support_id), headers=admin, json={"name": "Delivery"},
        )
        self.assertEqual(duplicate.status_code, 409, duplicate.text)
        self.assertEqual([item["name"] for item in self.client.get(departments, headers=admin).json()], ["Delivery", "Support"])
        for values in (
            {"department_id": foreign_department.json()["id"]},
            {"risk_owner_id": other_user},
            {"risk_level": "Unconfigured"},
        ):
            response = self.client.post(projects, headers=admin, json={"name": "Invalid", **values})
            self.assertEqual(response.status_code, 422, response.text)
        created = self.client.post(
            projects, headers=admin, json={"name": "Launch", "department_id": department_id},
        )
        self.assertEqual(created.status_code, 201, created.text)
        project_id = created.json()["id"]
        self.assertEqual(self.client.post(projects, headers=admin, json={"name": "Launch"}).status_code, 409)
        self.assertEqual(self.client.get(projects, headers=outsider).status_code, 404)
        self.assertEqual(self.client.delete("/api/projects/{}".format(project_id), headers=outsider).status_code, 404)
        task = self.client.post(
            "/api/tasks?team_id={}".format(team), headers=admin,
            json={"title": "Linked work", "start_date": "2026-01-01", "due_date": "2026-01-02", "project_id": project_id},
        )
        self.assertEqual(task.status_code, 201, task.text)
        task_id = task.json()["id"]
        self.assertEqual(task.json()["department_id"], department_id)
        self.assertEqual(self.client.delete("/api/departments/{}".format(department_id), headers=admin).status_code, 204)
        remaining_project = self.client.get(projects, headers=admin).json()[0]
        remaining_task = self.client.get("/api/tasks/{}".format(task_id), headers=admin).json()
        self.assertIsNone(remaining_project["department_id"])
        self.assertIsNone(remaining_task["department_id"])
        self.assertEqual(remaining_task["project_id"], project_id)
        self.assertEqual(self.client.delete("/api/projects/{}".format(project_id), headers=admin).status_code, 204)
        remaining_task = self.client.get("/api/tasks/{}".format(task_id), headers=admin).json()
        self.assertIsNone(remaining_task["project_id"])
        self.assertEqual(remaining_task["project"], "Launch")

    def test_capacity_effort_and_project_allocations_are_separate(self):
        """UC-08, UC-23–24: divide task effort without counting observers or project allocations."""
        admin = {"Authorization": "Bearer {}".format(self.register("capacity-owner@example.com"))}
        worker = {"Authorization": "Bearer {}".format(self.register("capacity-worker@example.com"))}
        observer = {"Authorization": "Bearer {}".format(self.register("capacity-observer@example.com"))}
        team = self.client.get("/api/teams", headers=admin).json()[0]["id"]
        admin_id = self.client.get("/api/auth/me", headers=admin).json()["id"]
        worker_id = self.client.get("/api/auth/me", headers=worker).json()["id"]
        observer_id = self.client.get("/api/auth/me", headers=observer).json()["id"]
        for email in ("capacity-worker@example.com", "capacity-observer@example.com"):
            response = self.client.post(
                "/api/teams/{}/members".format(team), headers=admin, json={"email": email},
            )
            self.assertEqual(response.status_code, 201, response.text)
        capacity_url = "/api/teams/{}/members/{}/capacity".format(team, worker_id)
        for invalid in (0, 169):
            self.assertEqual(self.client.put(capacity_url, headers=admin, json={"weekly_capacity_hours": invalid}).status_code, 422)
        self.assertEqual(self.client.put(capacity_url, headers=worker, json={"weekly_capacity_hours": 10}).status_code, 403)
        capacity = self.client.put(capacity_url, headers=admin, json={"weekly_capacity_hours": 10})
        self.assertEqual(capacity.status_code, 200, capacity.text)
        task = self.client.post(
            "/api/tasks?team_id={}".format(team), headers=admin,
            json={
                "title": "Shared work", "start_date": "2026-01-01", "due_date": "2026-01-02",
                "estimated_effort_hours": 24, "remaining_effort_hours": 24,
                "assignments": [
                    {"user_id": admin_id, "role": "Owner"},
                    {"user_id": worker_id, "role": "Contributor"},
                    {"user_id": observer_id, "role": "Observer"},
                ],
            },
        )
        self.assertEqual(task.status_code, 201, task.text)
        capacities = self.client.get("/api/teams/{}/capacity".format(team), headers=admin)
        self.assertEqual(capacities.status_code, 200, capacities.text)
        by_user = {item["user_id"]: item for item in capacities.json()}
        self.assertEqual(by_user[worker_id]["remaining_effort_hours"], 12)
        self.assertEqual(by_user[worker_id]["capacity_utilization_percent"], 120)
        self.assertEqual(by_user[observer_id]["remaining_effort_hours"], 0)
        project = self.client.post(
            "/api/teams/{}/projects".format(team), headers=admin, json={"name": "Resource planning"},
        )
        self.assertEqual(project.status_code, 201, project.text)
        allocation = self.client.put(
            "/api/projects/{}/resources/{}".format(project.json()["id"], worker_id),
            headers=admin, json={"weekly_hours": 168},
        )
        self.assertEqual(allocation.status_code, 200, allocation.text)
        after = self.client.get("/api/teams/{}/capacity".format(team), headers=admin)
        updated = next(item for item in after.json() if item["user_id"] == worker_id)
        self.assertEqual(updated["remaining_effort_hours"], 12)
        self.assertEqual(updated["capacity_utilization_percent"], 120)

    def test_project_and_department_management_permissions_and_duplicate_edit(self):
        admin_headers = {"Authorization": "Bearer {}".format(self.register("structure-admin@example.com"))}
        worker_headers = {"Authorization": "Bearer {}".format(self.register("structure-worker@example.com"))}
        team_id = self.client.get("/api/teams", headers=admin_headers).json()[0]["id"]
        response = self.client.post(
            "/api/teams/{}/members".format(team_id),
            headers=admin_headers,
            json={"email": "structure-worker@example.com", "role": "Standard User"},
        )
        self.assertEqual(response.status_code, 201, response.text)
        departments_url = "/api/teams/{}/departments".format(team_id)
        projects_url = "/api/teams/{}/projects".format(team_id)
        department = self.client.post(departments_url, headers=admin_headers, json={"name": "Operations"}).json()
        first = self.client.post(projects_url, headers=admin_headers, json={"name": "First"}).json()
        second = self.client.post(projects_url, headers=admin_headers, json={"name": "Second"}).json()
        task_response = self.client.post(
            "/api/tasks?team_id={}".format(team_id),
            headers=admin_headers,
            json={
                "title": "Linked task", "project_id": second["id"],
                "start_date": date.today().isoformat(),
                "due_date": date.today().isoformat(),
            },
        )
        self.assertEqual(task_response.status_code, 201, task_response.text)
        task = task_response.json()

        for url, method, payload in (
            (departments_url, "post", {"name": "Denied"}),
            (projects_url, "post", {"name": "Denied"}),
            ("/api/departments/{}".format(department["id"]), "patch", {"name": "Denied"}),
            ("/api/projects/{}".format(first["id"]), "patch", {"name": "Denied"}),
        ):
            response = getattr(self.client, method)(url, headers=worker_headers, json=payload)
            self.assertEqual(response.status_code, 403, response.text)

        response = self.client.patch(
            "/api/projects/{}".format(second["id"]), headers=admin_headers, json={"name": "First"},
        )
        self.assertEqual(response.status_code, 409, response.text)
        self.assertEqual(self.client.get("/api/tasks/{}".format(task["id"]), headers=admin_headers).json()["project"], "Second")
        response = self.client.patch(
            "/api/projects/{}".format(second["id"]), headers=admin_headers,
            json={"name": "Updated", "department_id": department["id"], "program": "Launch"},
        )
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json()["department"], "Operations")
        self.assertEqual(self.client.get("/api/tasks/{}".format(task["id"]), headers=admin_headers).json()["project"], "Updated")

    def test_projects_effort_capacity_and_immutable_audit(self):
        """Connect projects, logged effort, capacity and immutable audit events.

        Check effort totals, utilization, project risk reporting and rejected
        audit deletion.
        """
        admin_headers = {
            "Authorization": "Bearer {}".format(self.register("phase1-admin@example.com"))
        }
        worker_headers = {
            "Authorization": "Bearer {}".format(self.register("phase1-worker@example.com"))
        }
        admin = self.client.get("/api/auth/me", headers=admin_headers).json()
        worker = self.client.get("/api/auth/me", headers=worker_headers).json()
        team = self.client.get("/api/teams", headers=admin_headers).json()[0]
        self.assertEqual(
            self.client.post(
                "/api/teams/{}/members".format(team["id"]),
                headers=admin_headers,
                json={"email": "phase1-worker@example.com", "role": "Standard User"},
            ).status_code,
            201,
        )
        department_response = self.client.post(
            "/api/teams/{}/departments".format(team["id"]),
            headers=admin_headers,
            json={"name": "Operations"},
        )
        self.assertEqual(department_response.status_code, 201, department_response.text)
        project_response = self.client.post(
            "/api/teams/{}/projects".format(team["id"]),
            headers=admin_headers,
            json={
                "name": "Service launch",
                "department_id": department_response.json()["id"],
                "program": "Customer experience",
                "risk_level": "High",
                "risk_impact": "High",
                "risk_probability": "Medium",
                "mitigation_plan": "Run a staged launch.",
                "risk_owner_id": worker["id"],
            },
        )
        self.assertEqual(project_response.status_code, 201, project_response.text)
        task_response = self.client.post(
            "/api/tasks?team_id={}".format(team["id"]),
            headers=admin_headers,
            json={
                "title": "Launch support",
                "start_date": date.today().isoformat(),
                "due_date": (date.today() + timedelta(days=1)).isoformat(),
                "project_id": project_response.json()["id"],
                "estimated_effort_hours": 10,
                "remaining_effort_hours": 10,
                "assignments": [
                    {"user_id": admin["id"], "role": "Owner"},
                    {"user_id": worker["id"], "role": "Contributor"},
                ],
            },
        )
        self.assertEqual(task_response.status_code, 201, task_response.text)
        task = task_response.json()
        self.assertEqual(task["project"], "Service launch")
        self.assertEqual(task["department"], "Operations")
        self.assertEqual(task["project_program"], "Customer experience")

        logged_effort = self.client.post(
            "/api/tasks/{}/effort".format(task["id"]),
            headers=worker_headers,
            json={"hours": 2.5, "note": "Prepared the rollout checklist."},
        )
        self.assertEqual(logged_effort.status_code, 201, logged_effort.text)
        refreshed_task = self.client.get(
            "/api/tasks?team_id={}".format(team["id"]),
            headers=worker_headers,
        ).json()[0]
        self.assertEqual(refreshed_task["remaining_effort_hours"], 7.5)
        self.assertEqual(refreshed_task["actual_effort_hours"], 2.5)

        capacity_response = self.client.put(
            "/api/teams/{}/members/{}/capacity".format(team["id"], worker["id"]),
            headers=admin_headers,
            json={"weekly_capacity_hours": 6},
        )
        self.assertEqual(capacity_response.status_code, 200, capacity_response.text)
        self.assertEqual(capacity_response.json()["weekly_capacity_hours"], 6)
        self.assertAlmostEqual(
            capacity_response.json()["capacity_utilization_percent"], 62.5
        )

        filtered = self.client.get(
            "/api/tasks",
            params={
                "team_id": team["id"],
                "project_id": project_response.json()["id"],
                "department_id": department_response.json()["id"],
            },
            headers=worker_headers,
        )
        self.assertEqual([item["id"] for item in filtered.json()], [task["id"]])
        report = self.client.get(
            "/api/reports?team_id={}".format(team["id"]),
            headers=admin_headers,
        )
        self.assertEqual(report.status_code, 200, report.text)
        self.assertEqual(report.json()["project_risks"][0]["project"], "Service launch")
        self.assertTrue(
            next(
                item for item in report.json()["workload"]
                if item["user_id"] == worker["id"]
            )["capacity_utilization_percent"]
        )

        audit = self.client.get(
            "/api/teams/{}/audit".format(team["id"]),
            headers=admin_headers,
        )
        self.assertEqual(audit.status_code, 200, audit.text)
        self.assertIn("effort_logged", {entry["event_type"] for entry in audit.json()})
        audit_id = audit.json()[0]["id"]
        with self.assertRaises(IntegrityError):
            with engine.begin() as connection:
                connection.execute(
                    text("DELETE FROM audit_events WHERE id = :audit_id"),
                    {"audit_id": audit_id},
                )
        self.assertEqual(
            self.client.get(
                "/api/teams/{}/audit".format(team["id"]),
                headers=admin_headers,
            ).status_code,
            200,
        )

    def test_closure_rejection_prevents_self_approval_and_allows_resubmission(self):
        """UC-06: reject self-approval and duplicate requests, then allow a new review."""
        admin = {"Authorization": "Bearer {}".format(self.register("review-admin@example.com"))}
        manager = {"Authorization": "Bearer {}".format(self.register("review-manager@example.com"))}
        team = self.client.get("/api/teams", headers=admin).json()[0]["id"]
        added = self.client.post(
            "/api/teams/{}/members".format(team), headers=admin,
            json={"email": "review-manager@example.com", "role": "Manager"},
        )
        self.assertEqual(added.status_code, 201, added.text)
        task = self.client.post(
            "/api/tasks?team_id={}".format(team), headers=admin,
            json={"title": "Review", "start_date": "2026-01-01", "due_date": "2026-01-02"},
        )
        self.assertEqual(task.status_code, 201, task.text)
        task_url = "/api/tasks/{}".format(task.json()["id"])
        requests_url = task_url + "/closure-approvals"
        self.assertEqual(self.client.post(requests_url, headers=admin, json={}).status_code, 409)
        self.assertEqual(self.client.patch(task_url, headers=admin, json={"status": "Completed"}).status_code, 200)
        requested = self.client.post(requests_url, headers=admin, json={"request_note": "Ready"})
        self.assertEqual(requested.status_code, 201, requested.text)
        decision_url = "{}/{}".format(requests_url, requested.json()["id"])
        self.assertEqual(self.client.post(requests_url, headers=admin, json={}).status_code, 409)
        self.assertEqual(self.client.post(decision_url, headers=admin, json={"approved": True}).status_code, 409)
        rejected = self.client.post(
            decision_url, headers=manager, json={"approved": False, "decision_note": "Needs work"},
        )
        self.assertEqual(rejected.status_code, 200, rejected.text)
        self.assertEqual(rejected.json()["status"], "Rejected")
        self.assertEqual(self.client.get(task_url, headers=admin).json()["status"], "Completed")
        self.assertEqual(self.client.post(decision_url, headers=manager, json={"approved": True}).status_code, 409)
        retry = self.client.post(requests_url, headers=admin, json={"request_note": "Updated"})
        self.assertEqual(retry.status_code, 201, retry.text)
        accepted = self.client.post(
            "{}/{}".format(requests_url, retry.json()["id"]), headers=manager, json={"approved": True},
        )
        self.assertEqual(accepted.status_code, 200, accepted.text)
        self.assertEqual(self.client.get(task_url, headers=admin).json()["status"], "Closed")

    def test_manager_approval_required_to_close_task(self):
        """Require a separate manager approval before closing a completed task.

        Direct closure and approval by a standard user are rejected; an
        administrator can approve and close the task.
        """
        admin_headers = {
            "Authorization": "Bearer {}".format(self.register("approval-admin@example.com"))
        }
        worker_headers = {
            "Authorization": "Bearer {}".format(self.register("approval-worker@example.com"))
        }
        admin_id = self.client.get("/api/auth/me", headers=admin_headers).json()["id"]
        worker_id = self.client.get("/api/auth/me", headers=worker_headers).json()["id"]
        team = self.client.get("/api/teams", headers=admin_headers).json()[0]
        self.assertEqual(
            self.client.post(
                "/api/teams/{}/members".format(team["id"]),
                headers=admin_headers,
                json={"email": "approval-worker@example.com", "role": "Standard User"},
            ).status_code,
            201,
        )
        task_response = self.client.post(
            "/api/tasks?team_id={}".format(team["id"]),
            headers=admin_headers,
            json={
                "title": "Review delivery",
                "start_date": date.today().isoformat(),
                "due_date": (date.today() + timedelta(days=2)).isoformat(),
                "assignments": [
                    {"user_id": admin_id, "role": "Owner"},
                    {"user_id": worker_id, "role": "Contributor"},
                ],
            },
        )
        self.assertEqual(task_response.status_code, 201, task_response.text)
        task_id = task_response.json()["id"]
        self.assertEqual(
            self.client.patch(
                "/api/tasks/{}".format(task_id),
                headers=worker_headers,
                json={"status": "Completed"},
            ).status_code,
            200,
        )
        self.assertEqual(
            self.client.patch(
                "/api/tasks/{}".format(task_id),
                headers=admin_headers,
                json={"status": "Closed"},
            ).status_code,
            409,
        )
        approval = self.client.post(
            "/api/tasks/{}/closure-approvals".format(task_id),
            headers=worker_headers,
            json={"request_note": "Ready for review."},
        )
        self.assertEqual(approval.status_code, 201, approval.text)
        self.assertEqual(approval.json()["status"], "Pending")
        self.assertEqual(
            self.client.post(
                "/api/tasks/{}/closure-approvals/{}".format(
                    task_id, approval.json()["id"]
                ),
                headers=worker_headers,
                json={"approved": True},
            ).status_code,
            403,
        )
        decision = self.client.post(
            "/api/tasks/{}/closure-approvals/{}".format(
                task_id, approval.json()["id"]
            ),
            headers=admin_headers,
            json={"approved": True, "decision_note": "Verified."},
        )
        self.assertEqual(decision.status_code, 200, decision.text)
        self.assertEqual(decision.json()["status"], "Approved")
        final_task = self.client.get(
            "/api/tasks?team_id={}".format(team["id"]),
            headers=admin_headers,
        ).json()[0]
        self.assertEqual(final_task["status"], "Closed")

    def test_scheduled_reminders_are_idempotent_and_queue_external_delivery(self):
        """Queue a due-date reminder once and expose pending external deliveries.

        Running the scheduler twice must not duplicate the user's reminder.
        """
        admin_headers = {
            "Authorization": "Bearer {}".format(self.register("reminder-admin@example.com"))
        }
        worker_headers = {
            "Authorization": "Bearer {}".format(self.register("reminder-worker@example.com"))
        }
        admin_id = self.client.get("/api/auth/me", headers=admin_headers).json()["id"]
        worker_id = self.client.get("/api/auth/me", headers=worker_headers).json()["id"]
        team = self.client.get("/api/teams", headers=admin_headers).json()[0]
        self.assertEqual(
            self.client.post(
                "/api/teams/{}/members".format(team["id"]),
                headers=admin_headers,
                json={"email": "reminder-worker@example.com", "role": "Standard User"},
            ).status_code,
            201,
        )
        configuration = self.client.get(
            "/api/teams/{}/configuration".format(team["id"]),
            headers=admin_headers,
        ).json()
        configuration["notifications"]["channels"] = ["in_app", "email", "teams"]
        self.assertEqual(
            self.client.put(
                "/api/teams/{}/configuration".format(team["id"]),
                headers=admin_headers,
                json=configuration,
            ).status_code,
            200,
        )
        task = self.client.post(
            "/api/tasks?team_id={}".format(team["id"]),
            headers=admin_headers,
            json={
                "title": "Due tomorrow",
                "start_date": date.today().isoformat(),
                "due_date": (date.today() + timedelta(days=1)).isoformat(),
                "assignments": [
                    {"user_id": admin_id, "role": "Owner"},
                    {"user_id": worker_id, "role": "Contributor"},
                ],
            },
        )
        self.assertEqual(task.status_code, 201, task.text)
        from app.scheduler import queue_due_date_notifications

        self.assertEqual(queue_due_date_notifications(), 1)
        self.assertEqual(queue_due_date_notifications(), 1)
        worker_notifications = self.client.get(
            "/api/notifications?team_id={}".format(team["id"]),
            headers=worker_headers,
        ).json()
        self.assertEqual(
            sum(item["event"] == "task_due_soon" for item in worker_notifications),
            1,
        )
        deliveries = self.client.get(
            "/api/teams/{}/notification-health".format(team["id"]),
            headers=admin_headers,
        )
        self.assertEqual(deliveries.status_code, 200, deliveries.text)
        self.assertGreater(deliveries.json()["pending_deliveries"], 0)
        self.assertFalse(deliveries.json()["email_configured"])
        self.assertFalse(deliveries.json()["teams_configured"])

    def delivery_fixture(self):
        headers = {"Authorization": "Bearer {}".format(self.register("delivery-admin@example.com"))}
        team_id = self.client.get("/api/teams", headers=headers).json()[0]["id"]
        user_id = self.client.get("/api/auth/me", headers=headers).json()["id"]
        db = SessionLocal()
        notification = models.Notification(user_id=user_id, team_id=team_id, event="task_due_soon", message="Report is due")
        db.add(notification)
        db.flush()
        due = datetime.now(timezone.utc) - timedelta(minutes=1)
        return db, notification, due

    def test_notification_delivery_sends_retries_with_backoff_and_fails_permanently(self):
        from app import notification_delivery

        db, notification, due = self.delivery_fixture()
        future = datetime.now(timezone.utc) + timedelta(hours=1)
        rows = {
            "sent": models.NotificationDelivery(notification_id=notification.id, channel="email", recipient="a@example.com", next_attempt_at=due),
            "retry": models.NotificationDelivery(notification_id=notification.id, channel="teams", recipient="teams", next_attempt_at=due, attempts=1),
            "failed": models.NotificationDelivery(notification_id=notification.id, channel="sms", recipient="+4700000000", next_attempt_at=due, attempts=4),
            "not_due": models.NotificationDelivery(notification_id=notification.id, channel="email", recipient="b@example.com", next_attempt_at=future),
        }
        db.add_all(rows.values())
        db.commit()
        ids = {name: row.id for name, row in rows.items()}
        db.close()

        before = datetime.now(timezone.utc).replace(tzinfo=None)
        with patch.object(notification_delivery, "send_email") as send_email, patch.object(
            notification_delivery, "send_teams_message", side_effect=urllib.error.URLError("offline")
        ) as send_teams:
            self.assertEqual(notification_delivery.deliver_pending_notifications(), 3)
        send_email.assert_called_once_with("a@example.com", "Task Timeline notification", "Report is due")
        send_teams.assert_called_once_with("Report is due")

        db = SessionLocal()
        try:
            result = {name: db.get(models.NotificationDelivery, row_id) for name, row_id in ids.items()}
            self.assertEqual((result["sent"].status, result["sent"].attempts, result["sent"].last_error), ("Sent", 1, None))
            self.assertIsNotNone(result["sent"].sent_at)
            self.assertEqual((result["retry"].status, result["retry"].attempts, result["retry"].last_error), ("Pending", 2, "URLError"))
            retry_delay = (result["retry"].next_attempt_at.replace(tzinfo=None) - before).total_seconds()
            self.assertTrue(240 <= retry_delay <= 250, retry_delay)
            self.assertEqual((result["failed"].status, result["failed"].attempts, result["failed"].last_error), ("Failed", 5, "RuntimeError"))
            self.assertEqual((result["not_due"].status, result["not_due"].attempts), ("Pending", 0))
            self.assertEqual(notification_delivery.pending_delivery_count(db), 3)
        finally:
            db.close()

    def test_email_and_teams_transports_use_configuration_and_reject_failures(self):
        from app import notification_delivery

        with patch.dict(os.environ, {}, clear=True):
            with self.assertRaisesRegex(RuntimeError, "SMTP_HOST"):
                notification_delivery.send_email("a@example.com", "Subject", "Body")
            with self.assertRaisesRegex(RuntimeError, "TEAMS_WEBHOOK_URL"):
                notification_delivery.send_teams_message("Body")
            self.assertEqual(
                notification_delivery.notification_delivery_health(),
                {"email_configured": False, "teams_configured": False},
            )

        smtp_env = {"SMTP_HOST": "smtp.example.com", "SMTP_FROM": "daymark@example.com", "SMTP_PORT": "2525",
                    "SMTP_USERNAME": "mailer", "SMTP_PASSWORD": "secret"}
        with patch.dict(os.environ, smtp_env, clear=True), patch("smtplib.SMTP") as smtp:
            notification_delivery.send_email("a@example.com", "Subject", "Body")
        smtp.assert_called_once_with("smtp.example.com", 2525, timeout=15)
        client = smtp.return_value
        client.starttls.assert_called_once_with()
        client.login.assert_called_once_with("mailer", "secret")
        message = client.send_message.call_args.args[0]
        self.assertEqual((message["From"], message["To"], message["Subject"]), ("daymark@example.com", "a@example.com", "Subject"))
        client.close.assert_called_once_with()

        with patch.dict(os.environ, {**smtp_env, "SMTP_USE_SSL": "true"}, clear=True), patch("smtplib.SMTP_SSL") as smtp_ssl:
            smtp_ssl.return_value.send_message.side_effect = smtplib.SMTPException("rejected")
            with self.assertRaises(smtplib.SMTPException):
                notification_delivery.send_email("a@example.com", "Subject", "Body")
        smtp_ssl.return_value.close.assert_called_once_with()
        smtp_ssl.return_value.starttls.assert_not_called()

        for status, should_fail in ((204, False), (500, True)):
            response = MagicMock(status=status)
            response.__enter__.return_value = response
            with patch.dict(os.environ, {"TEAMS_WEBHOOK_URL": "https://teams.example.com/hook"}, clear=True), patch(
                "urllib.request.urlopen", return_value=response
            ) as urlopen:
                if should_fail:
                    with self.assertRaisesRegex(RuntimeError, "HTTP 500"):
                        notification_delivery.send_teams_message("Body")
                else:
                    notification_delivery.send_teams_message("Body")
            request = urlopen.call_args.args[0]
            self.assertEqual((request.full_url, request.get_method(), request.data), ("https://teams.example.com/hook", "POST", b'{"text": "Body"}'))

    def test_overdue_tasks_escalate_to_assignees_and_managers_once_per_threshold(self):
        admin = {"Authorization": "Bearer {}".format(self.register("escalation-admin@example.com"))}
        worker = {"Authorization": "Bearer {}".format(self.register("escalation-worker@example.com"))}
        team = self.client.get("/api/teams", headers=admin).json()[0]["id"]
        worker_id = self.client.get("/api/auth/me", headers=worker).json()["id"]
        response = self.client.post(f"/api/teams/{team}/members", headers=admin, json={"email": "escalation-worker@example.com", "role": "Standard User"})
        self.assertEqual(response.status_code, 201, response.text)
        overdue = date.today() - timedelta(days=8)
        for title, status in (("Overdue report", "Open"), ("Finished report", "Completed")):
            response = self.client.post(f"/api/tasks?team_id={team}", headers=admin, json={
                "title": title, "status": status, "start_date": (overdue - timedelta(days=2)).isoformat(),
                "due_date": overdue.isoformat(), "assignments": [{"user_id": worker_id, "role": "Owner"}],
            })
            self.assertEqual(response.status_code, 201, response.text)

        from app import scheduler

        with patch.object(scheduler, "deliver_pending_notifications", return_value=0) as deliver:
            scheduler.run_notification_jobs()
            scheduler.run_notification_jobs()
        self.assertEqual(deliver.call_count, 2)
        for headers in (admin, worker):
            messages = sorted(
                item["message"] for item in self.client.get(f"/api/notifications?team_id={team}", headers=headers).json()
                if item["event"] == "task_overdue"
            )
            self.assertEqual(messages, [
                "Overdue report has crossed the 3-day overdue escalation.",
                "Overdue report has crossed the 7-day overdue escalation.",
            ])

    def test_access_tokens_and_password_hashes_reject_tampering_expiry_and_malformed_input(self):
        from app import security

        token, expires_at = security.create_access_token(42)
        self.assertEqual(security.get_token_user_id(token), 42)
        raw = bytearray(base64.urlsafe_b64decode(token + "=" * (-len(token) % 4)))
        raw[-1] ^= 1
        tampered = base64.urlsafe_b64encode(bytes(raw)).decode("ascii").rstrip("=")
        forged_payload = base64.urlsafe_b64encode(b"43:" + str(expires_at).encode() + bytes(raw[-33:])).decode("ascii")
        for invalid in (tampered, forged_payload, "not-a-token", "", "é"):
            self.assertIsNone(security.get_token_user_id(invalid), invalid)
        with patch("app.security.time.time", return_value=expires_at):
            self.assertIsNone(security.get_token_user_id(token))

        stored = security.hash_password("correct horse")
        self.assertTrue(security.verify_password("correct horse", stored))
        self.assertFalse(security.verify_password("wrong horse", stored))
        self.assertFalse(security.verify_password("correct horse", stored.replace("pbkdf2_sha256", "md5", 1)))
        self.assertFalse(security.verify_password("correct horse", "garbled"))

    def test_server_search_filters_and_user_saved_views(self):
        """Search and filter workspace tasks and keep saved views private.

        Check text and structured filters, overdue tasks, invalid dates and
        saved-view access.
        """
        admin_headers = {
            "Authorization": "Bearer {}".format(self.register("search-admin@example.com"))
        }
        member_headers = {
            "Authorization": "Bearer {}".format(self.register("search-member@example.com"))
        }
        outsider_headers = {
            "Authorization": "Bearer {}".format(self.register("search-outsider@example.com"))
        }
        team = self.client.get("/api/teams", headers=admin_headers).json()[0]
        admin_id = self.client.get("/api/auth/me", headers=admin_headers).json()["id"]
        department = self.client.post(
            "/api/teams/{}/departments".format(team["id"]),
            headers=admin_headers,
            json={"name": "Delivery"},
        )
        self.assertEqual(department.status_code, 201, department.text)
        project = self.client.post(
            "/api/teams/{}/projects".format(team["id"]),
            headers=admin_headers,
            json={
                "name": "Atlas",
                "department_id": department.json()["id"],
                "program": "Customer launch",
            },
        )
        self.assertEqual(project.status_code, 201, project.text)
        self.assertEqual(
            self.client.post(
                "/api/teams/{}/members".format(team["id"]),
                headers=admin_headers,
                json={"email": "search-member@example.com"},
            ).status_code,
            201,
        )

        def create_search_task(
            title,
            description,
            priority,
            risk_level,
            project_name,
            project_id=None,
            department_id=None,
        ):
            response = self.client.post(
                "/api/tasks?team_id={}".format(team["id"]),
                headers=admin_headers,
                json={
                    "title": title,
                    "description": description,
                    "start_date": date.today().isoformat(),
                    "due_date": (date.today() + timedelta(days=5)).isoformat(),
                    "priority": priority,
                    "risk_level": risk_level,
                    "project": project_name,
                    "project_id": project_id,
                    "department_id": department_id,
                },
            )
            self.assertEqual(response.status_code, 201, response.text)
            return response.json()

        create_search_task(
            "Vendor review",
            "Check atlas shipment",
            "High",
            "Critical",
            "Atlas",
            project.json()["id"],
            department.json()["id"],
        )
        create_search_task("Write roadmap", "Plan the release", "Low", "Low", "Northstar")
        overdue_task = self.client.post(
            "/api/tasks?team_id={}".format(team["id"]),
            headers=admin_headers,
            json={
                "title": "Overdue audit",
                "start_date": (date.today() - timedelta(days=4)).isoformat(),
                "due_date": (date.today() - timedelta(days=1)).isoformat(),
            },
        )
        self.assertEqual(overdue_task.status_code, 201, overdue_task.text)
        overdue_search = self.client.get(
            "/api/tasks",
            params={"team_id": team["id"], "status": "Overdue"},
            headers=admin_headers,
        )
        self.assertEqual(
            [task["title"] for task in overdue_search.json()],
            ["Overdue audit"],
        )
        search = self.client.get(
            "/api/tasks",
            params={
                "team_id": team["id"],
                "q": "atlas shipment",
                "priority": "High",
                "risk_level": "Critical",
                "owner_id": admin_id,
                "project": "Atlas",
            },
            headers=admin_headers,
        )
        self.assertEqual(search.status_code, 200, search.text)
        self.assertEqual([task["title"] for task in search.json()], ["Vendor review"])
        structured_search = self.client.get(
            "/api/tasks",
            params={
                "team_id": team["id"],
                "project_id": str(project.json()["id"]),
                "department_id": str(department.json()["id"]),
            },
            headers=admin_headers,
        )
        self.assertEqual(structured_search.status_code, 200, structured_search.text)
        self.assertEqual(
            [task["title"] for task in structured_search.json()],
            ["Vendor review"],
        )
        self.assertEqual(
            self.client.get(
                "/api/tasks",
                params={
                    "team_id": team["id"],
                    "q": "%shipment",
                },
                headers=admin_headers,
            ).json(),
            [],
        )
        assigned_search = self.client.get(
            "/api/tasks",
            params={"team_id": team["id"], "q": "Test User"},
            headers=admin_headers,
        )
        self.assertEqual(assigned_search.status_code, 200, assigned_search.text)
        self.assertEqual(len(assigned_search.json()), 3)
        invalid_range = self.client.get(
            "/api/tasks",
            params={
                "team_id": team["id"],
                "due_from": (date.today() + timedelta(days=10)).isoformat(),
                "due_to": date.today().isoformat(),
            },
            headers=admin_headers,
        )
        self.assertEqual(invalid_range.status_code, 422)

        saved = self.client.post(
            "/api/teams/{}/saved-filters".format(team["id"]),
            headers=admin_headers,
            json={
                "name": "Critical Atlas",
                "filters": {
                    "risk_level": "Critical",
                    "project": "Atlas",
                    "project_id": project.json()["id"],
                    "department_id": department.json()["id"],
                },
            },
        )
        self.assertEqual(saved.status_code, 201, saved.text)
        self.assertEqual(
            self.client.get(
                "/api/teams/{}/saved-filters".format(team["id"]),
                headers=admin_headers,
            ).json()[0]["filters"],
            {
                "department_id": str(department.json()["id"]),
                "project": "Atlas",
                "project_id": str(project.json()["id"]),
                "risk_level": "Critical",
            },
        )
        self.assertEqual(
            self.client.get(
                "/api/teams/{}/saved-filters".format(team["id"]),
                headers=member_headers,
            ).json(),
            [],
        )
        self.assertEqual(
            self.client.delete(
                "/api/teams/{}/saved-filters/{}".format(team["id"], saved.json()["id"]),
                headers=member_headers,
            ).status_code,
            404,
        )
        self.assertEqual(
            self.client.get(
                "/api/teams/{}/saved-filters".format(team["id"]),
                headers=outsider_headers,
            ).status_code,
            404,
        )

    def test_admin_configuration_controls_lookups_and_workflow(self):
        """Apply configured statuses and progress requirements to the workflow.

        Reject unauthorized configuration changes and disallowed transitions;
        allow completion after progress reaches 100%.
        """
        admin_headers = {
            "Authorization": "Bearer {}".format(self.register("config-admin@example.com"))
        }
        member_headers = {
            "Authorization": "Bearer {}".format(self.register("config-member@example.com"))
        }
        team = self.client.get("/api/teams", headers=admin_headers).json()[0]
        self.assertEqual(
            self.client.post(
                "/api/teams/{}/members".format(team["id"]),
                headers=admin_headers,
                json={"email": "config-member@example.com", "role": "Standard User"},
            ).status_code,
            201,
        )
        configuration = self.client.get(
            "/api/teams/{}/configuration".format(team["id"]),
            headers=admin_headers,
        )
        self.assertEqual(configuration.status_code, 200, configuration.text)
        settings = configuration.json()
        settings["lookups"]["statuses"].append("Review")
        settings["status_transitions"]["Open"].remove("In Progress")
        settings["status_transitions"]["Open"].append("Review")
        settings["status_transitions"]["Review"] = ["Completed"]
        settings["require_complete_progress"] = True
        updated_settings = self.client.put(
            "/api/teams/{}/configuration".format(team["id"]),
            headers=admin_headers,
            json=settings,
        )
        self.assertEqual(updated_settings.status_code, 200, updated_settings.text)
        self.assertEqual(
            self.client.put(
                "/api/teams/{}/configuration".format(team["id"]),
                headers=member_headers,
                json=settings,
            ).status_code,
            403,
        )

        task = self.client.post(
            "/api/tasks?team_id={}".format(team["id"]),
            headers=admin_headers,
            json={
                "title": "Configured workflow",
                "start_date": date.today().isoformat(),
                "due_date": (date.today() + timedelta(days=5)).isoformat(),
            },
        )
        self.assertEqual(task.status_code, 201, task.text)
        task_id = task.json()["id"]
        self.assertNotIn("In Progress", task.json()["allowed_statuses"])
        self.assertEqual(
            self.client.patch(
                "/api/tasks/{}".format(task_id),
                headers=admin_headers,
                json={"status": "In Progress"},
            ).status_code,
            409,
        )
        review = self.client.patch(
            "/api/tasks/{}".format(task_id),
            headers=admin_headers,
            json={"status": "Review"},
        )
        self.assertEqual(review.status_code, 200, review.text)
        self.assertEqual(review.json()["allowed_statuses"], ["Review", "Completed"])
        self.assertEqual(
            self.client.patch(
                "/api/tasks/{}".format(task_id),
                headers=admin_headers,
                json={"status": "Completed"},
            ).status_code,
            409,
        )
        completed = self.client.patch(
            "/api/tasks/{}".format(task_id),
            headers=admin_headers,
            json={"status": "Completed", "progress_percent": 100},
        )
        self.assertEqual(completed.status_code, 200, completed.text)


if __name__ == "__main__":
    unittest.main()
