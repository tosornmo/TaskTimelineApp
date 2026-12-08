"""pytest hooks for the backend API tests.

The tests are plain unittest cases, so they still run with ``python -m unittest``.
When they run under pytest with allure-pytest, this adds Allure labels so the API
results sit next to the Playwright results in the same report.
"""

import pytest
from fastapi.testclient import TestClient

try:
    import allure
except ImportError:  # allure-pytest is optional
    allure = None

FEATURES = {
    "test_registration_login_and_private_tasks": "Authentication",
    "test_rejects_bad_dates_and_duplicate_email": "Validation",
    "test_requires_authentication_for_task_data": "Authentication",
    "test_exact_status_filter_distinguishes_custom_overdue_status": "Task lists and paging",
    "test_legacy_task_database_migrates_risk_fields": "Database migrations",
    "test_dependency_rules_cycles_and_status_transitions": "Workflow and dependencies",
    "test_task_metadata_comments_and_history_are_private": "Comments and history",
    "test_team_reports_include_metrics_workload_and_team_scoped_tasks": "Reports and metrics",
    "test_demo_seed_produces_consistent_workspaces_and_capacity": "Demo data",
    "test_task_paging_scopes_summary_and_activity": "Task lists and paging",
    "test_team_membership_assignment_and_reader_permissions": "Teams and permissions",
    "test_risk_fields_and_in_app_notifications": "Risks and notifications",
    "test_project_resource_migration_upgrades_existing_database": "Database migrations",
    "test_project_resource_allocations_and_workspace_membership": "Projects and resources",
    "test_project_structure_validation_and_deletion_preserves_tasks": "Projects and resources",
    "test_capacity_effort_and_project_allocations_are_separate": "Effort, capacity and audit",
    "test_project_and_department_management_permissions_and_duplicate_edit": "Projects and resources",
    "test_projects_effort_capacity_and_immutable_audit": "Effort, capacity and audit",
    "test_closure_rejection_prevents_self_approval_and_allows_resubmission": "Workflow and dependencies",
    "test_manager_approval_required_to_close_task": "Workflow and dependencies",
    "test_scheduled_reminders_are_idempotent_and_queue_external_delivery": "Risks and notifications",
    "test_server_search_filters_and_user_saved_views": "Search and saved views",
    "test_admin_configuration_controls_lookups_and_workflow": "Configuration",
}


@pytest.fixture(autouse=True)
def api_reporting(request, monkeypatch):
    if allure is not None:
        allure.dynamic.epic("Backend API")
        allure.dynamic.feature(FEATURES.get(request.node.name, "General"))
        allure.dynamic.label("layer", "integration")
        allure.dynamic.tag("api")
    instance = request.instance
    client = getattr(instance, "client", None)
    if not isinstance(client, TestClient):
        return

    original_request = client.request

    def request_with_context(*args, **kwargs):
        response = original_request(*args, **kwargs)
        message = "{} {} returned HTTP {}".format(
            response.request.method, response.request.url.path, response.status_code
        )
        print(message)
        if allure is not None:
            with allure.step(message):
                pass
        return response

    monkeypatch.setattr(client, "request", request_with_context)


@pytest.hookimpl(tryfirst=True)
def pytest_runtest_call(item):
    description = getattr(item.function, "__doc__", None)
    if allure is not None and description:
        allure.dynamic.title(description.strip().splitlines()[0])
