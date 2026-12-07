# Task Timeline

A React task-management application with a FastAPI REST API and SQLAlchemy persistence. It supports authenticated users, shared workspaces, task execution, operational reporting, and configurable notifications.

## Requirements

- Python 3.9+
- Node.js 22.12+
- PostgreSQL for shared/production use (SQLite is the local default)
- `pg_dump` and `pg_restore` on `PATH` when using PostgreSQL backup/restore scripts

## Phase 1 capabilities

- Tasks have configurable workflows, priorities, owners and assignees, due dates, progress, task/project risk, effort tracking, comments, history, and dependency relationships.
- Workspaces support Administrator, Manager, Standard User, and Reader roles. Project and department records provide structured grouping and project-level risk ownership.
- Managers and Administrators can set weekly member capacity. Reports compare assigned remaining effort with capacity and show effort logged in the last seven days.
- When enabled, closing a Completed task requires a separate approval from a Manager or Administrator; requesters cannot approve their own request.
- Task search supports full-text queries, status, priority, owner, responsible person, project, department, category, risk, task type, and due-date filters. Users can save personal workspace views.
- In-app notifications, due-date reminders, and overdue escalations are configurable. SMTP email and a Microsoft Teams incoming webhook are supported by the separate notification worker.
- Administrators can configure lookup values, status transitions, notification events/channels, reminder/escalation intervals, completion requirements, and closure approval.
- Workspace audit events are append-only through database triggers. This protects records from ordinary application updates/deletes; database administrators and infrastructure controls remain within the operator's trust boundary.

## Reporting

The Reports section includes task status, completion trends, workload, capacity utilization, task and project risks, and due-date-based SLA metrics. The API endpoint is `GET /api/reports?team_id=<id>` and requires workspace membership.

Exports include CSV (Excel-compatible UTF-8 BOM), Excel workbooks, and browser print/PDF. Completion timing is inferred from task activity history; older tasks without complete history may have less precise metrics. SLA currently uses the task due date rather than a configurable policy.

## Run locally

Create and install the API environment:

```bash
python3 -m venv .venv
source .venv/bin/activate
python -m pip install -r backend/requirements.txt
```

In another terminal, install the web dependencies:

```bash
npm install
```

With the Python environment activated, start the API, frontend, and notification worker:

```bash
npm run dev
```

Open [http://localhost:5173](http://localhost:5173). The API is at [http://localhost:8000](http://localhost:8000); interactive API documentation is at [http://localhost:8000/docs](http://localhost:8000/docs).

The default SQLite database is `backend/tasks.db`. Set `DATABASE_URL` to a SQLAlchemy URL to use PostgreSQL, for example:

```text
postgresql+psycopg://app_user:password@localhost/tasktimeline
```

Alembic migrations run when the API starts. Back up the database before upgrades; the initial baseline migration intentionally does not support downgrade.

### Application settings

Configure these as environment variables (use a secret manager outside local development):

| Variable | Purpose | Default |
| --- | --- | --- |
| `DATABASE_URL` | SQLAlchemy database connection | `sqlite:///./backend/tasks.db` |
| `APP_ENV` | Set to `production` to require a persistent signing secret | `development` |
| `APP_SECRET_KEY` | Persistent access-token signing key; required in production | Random per process if unset in development |
| `DB_POOL_SIZE` | SQLAlchemy pool size for PostgreSQL | `10` |
| `DB_POOL_MAX_OVERFLOW` | Maximum connections above pool size | `20` |
| `DB_POOL_TIMEOUT_SECONDS` | Connection checkout timeout | `30` |
| `NOTIFICATION_POLL_MINUTES` | Scheduler interval | `5` |
| `LOG_LEVEL` | Notification worker log level | `INFO` |

Set `APP_SECRET_KEY` consistently across API instances. Without it, development sessions are invalidated when the process restarts. Terminate HTTPS at a trusted reverse proxy/load balancer in deployed environments; TLS, at-rest encryption, monitoring, availability, and deployment infrastructure are not provisioned by this repository.

### Email and Teams delivery

In the workspace Configuration screen, enable the desired channels. Email delivery uses the task member's registered email address. Teams notifications are posted to the configured incoming webhook.

| Variable | Purpose | Default |
| --- | --- | --- |
| `SMTP_HOST` | SMTP server hostname | unset |
| `SMTP_PORT` | SMTP server port | `587` |
| `SMTP_FROM` | Sender address | unset |
| `SMTP_USERNAME` / `SMTP_PASSWORD` | Optional SMTP credentials | unset |
| `SMTP_STARTTLS` | Use STARTTLS for non-SSL SMTP | `true` |
| `SMTP_USE_SSL` | Use implicit SSL instead of STARTTLS | `false` |
| `TEAMS_WEBHOOK_URL` | Incoming webhook endpoint | unset |

The notification worker attempts delivery up to five times and exposes delivery readiness/status to workspace Administrators. Run one worker instance per environment; `npm run dev` starts one worker for local development. For a separately managed worker, activate the Python environment and run `python backend/run_scheduler.py`.

### Backups and restore

The scripts create timestamped backups and prune files older than the configured retention period. Schedule the backup command daily using the host's scheduler; this repository does not install a system-level scheduled backup.

```bash
python backend/scripts/backup_database.py
```

| Variable | Purpose | Default |
| --- | --- | --- |
| `BACKUP_DIRECTORY` | Backup output directory | `./backups` |
| `BACKUP_RETENTION_DAYS` | Backup file retention (minimum 1 day) | `30` |

Restore replaces the configured database. Verify the target and selected backup before confirming:

```bash
python backend/scripts/restore_database.py --backup ./backups/tasktimeline-YYYYMMDDTHHMMSSZ.sqlite3 --confirm-overwrite
```

For PostgreSQL, select the `.dump` file; the scripts require PostgreSQL client utilities. Test restore procedures against a non-production database before relying on them.

### Demo data

Seed a fresh database with realistic, deterministic demo data:

```bash
python backend/scripts/seed_demo_data.py --member-email you@example.com
```

This creates 3 workspaces (Northwind Operations, Contoso Digital, Fabrikam Engineering) and 20 users across all roles. It also creates departments, projects and programs with project risks, and about 1,000 tasks. Every task has risk attributes. Each task gets a coherent lifecycle: status history, assignments and reassignments, comments, dependencies, closure approvals, estimated, actual and remaining effort with logged time entries, notifications, saved filters and audit events. Weekly capacities are set per member, and a few members are deliberately overloaded so the capacity and risk views have something to show.

All demo users sign in as `first.last@daymark.example` with password `DemoPass123!`; for example, `ava.lindqvist@daymark.example` is an Administrator in every workspace. `--member-email` adds an existing account as Administrator in the demo workspaces. Use `--tasks` and `--seed` to change the volume or the random seed.

The seeder refuses to run if demo users already exist. Audit events are immutable, so seeded data cannot be deleted. Take a backup first, then restore it or point `DATABASE_URL` at a new database to start over.

## Authentication and scope

The application currently provides local username/password authentication and role-based workspace access. Entra ID/OIDC/SSO and MFA are intentionally out of scope. Attachments, invitation emails, external integrations, Azure deployment, and infrastructure-level availability/performance guarantees are also not implemented.

## Run checks

```bash
source .venv/bin/activate
python -m unittest discover -s backend/tests -t backend -v
npm test
npm run build
```

## Project layout

- `frontend/` — React application and report exports
- `backend/app/` — FastAPI routes, authentication, scheduler, and database models
- `backend/migrations/` — Alembic migrations
- `backend/scripts/` — database backup and restore utilities
- `backend/tests/` — API integration tests
