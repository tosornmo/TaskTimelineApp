# Daymark – Task Timeline

Daymark is a task management app for teams. It covers tasks, workflows, assignments, dependencies, effort and capacity, risks, notifications, reports, and an immutable audit trail.

For an actor-based requirements review and revision checklist, see the [use case overview](USE_CASE_OVERVIEW.md).

| Part | Technology | Location |
| --- | --- | --- |
| Frontend | React 18, Vite | `frontend/` |
| API | Python, FastAPI, SQLAlchemy, Alembic | `backend/app/` |
| Notification worker | APScheduler (reminders, escalations, email/Teams delivery) | `backend/run_scheduler.py` |
| Database | SQLite (default, for development) or PostgreSQL | `backend/tasks.db` |

All commands below are run from the repository root.

---

## 1. Prerequisites

| Tool | Version | Notes |
| --- | --- | --- |
| Python | 3.9-3.13 (tested on 3.9 and 3.13) | Must include `pip` and `venv` |
| Node.js | 20.19+ or 22.12+ | Includes `npm`; Vite 8 requires these versions |
| Git | any recent | To clone the repository |
| PostgreSQL | 14+ (optional) | Only if you don't want SQLite. `pg_dump`/`pg_restore` must be on `PATH` for backups |

---

## 2. Set up on macOS

1. **Install the tools.** The easiest way is [Homebrew](https://brew.sh):

   ```bash
   brew install python@3.12 node git
   ```

   Check the versions:

   ```bash
   python3.12 --version
   node --version
   ```

2. **Clone the repository:**

   ```bash
   git clone https://github.com/tosornmo/TaskTimelineApp.git
   cd TaskTimelineApp
   ```

3. **Create a Python virtual environment and install the backend packages:**

   ```bash
   python3.12 -m venv .venv
   source .venv/bin/activate
   python -m pip install --upgrade pip
   pip install -r backend/requirements-dev.txt
   ```

4. **Install the frontend packages:**

   ```bash
   npm install
   ```

5. **Optional: load demo data** (see [Demo data](#demo-data)).

The project scripts automatically prefer `.venv` when it exists; activate it manually only when running Python commands directly.

---

## 3. Set up on Windows

Use **PowerShell** (Windows Terminal is recommended).

1. **Install the tools:**

   ```powershell
   winget install Python.Python.3.12
   winget install OpenJS.NodeJS.LTS
   winget install Git.Git
   ```

   If you use the python.org installer instead, tick **"Add python.exe to PATH"**. Close and reopen PowerShell, then check the versions:

   ```powershell
   python --version
   node --version
   ```

   If `python` opens the Microsoft Store, turn off the `python.exe`/`python3.exe` entries under **Settings → Apps → Advanced app settings → App execution aliases**.

2. **Clone the repository:**

   ```powershell
   git clone https://github.com/tosornmo/TaskTimelineApp.git
   cd TaskTimelineApp
   ```

3. **Create a Python virtual environment and install the backend packages:**

   ```powershell
   py -3.12 -m venv .venv
   .\.venv\Scripts\Activate.ps1
   python -m pip install --upgrade pip
   pip install -r backend\requirements-dev.txt
   ```

   If activation fails with *"running scripts is disabled on this system"*, allow local scripts once, then activate again:

   ```powershell
   Set-ExecutionPolicy -Scope CurrentUser RemoteSigned
   ```

   In Command Prompt (`cmd.exe`), activate with `.venv\Scripts\activate.bat` instead.

4. **Install the frontend packages:**

   ```powershell
   npm install
   ```

5. **Optional: load demo data** (see [Demo data](#demo-data)).

Run `.\.venv\Scripts\Activate.ps1` in every new terminal before starting the app or running backend commands.

---

## 4. Run the app (development)

With the virtual environment activated:

```bash
npm run dev
```

This starts three processes together:

| Name | What it runs | Address |
| --- | --- | --- |
| `api` | FastAPI with auto-reload | http://127.0.0.1:8000 (interactive docs at `/docs`) |
| `web` | Vite dev server with hot reload; `/api` is proxied to port 8000 | http://127.0.0.1:5173 |
| `worker` | Notification scheduler (reminders, escalations, email/Teams delivery) | — |

Open http://127.0.0.1:5173 and create an account, or sign in as a demo user. Press `Ctrl+C` to stop all three.

The database schema is created and migrated automatically when the API starts.

### Local control panel

Instead of `npm run dev`, run this from the repository root on macOS or Windows:

```bash
npm run control
```

Open **http://127.0.0.1:5400**. This starts the API, frontend and notification worker and serves the existing Allure report without a separate Allure server. The panel provides:

| Control | Behavior |
| --- | --- |
| Start services | Starts the API on 8000, frontend on 5173 and notification worker. Shows process state and API/frontend readiness. |
| Stop services | Stops only processes started by the panel, including their child processes. Keeps the panel and saved reports available. |
| Rebuild & restart | Runs the frontend production build, then restarts the development services. If the build fails, existing services are left running. Does not install dependencies, reset data or seed the database. |
| Run all tests | Runs frontend/control-panel unit tests, backend API tests and Playwright, then regenerates Allure. Shows per-suite progress, pass/fail counts and logs. |
| Start / Stop SonarQube | Starts or stops the local Docker Compose stack without deleting its database or history. |
| Run static analysis | Runs SonarQube analysis and shows execution status and the quality gate separately. |
| Run passive ZAP | Runs the isolated authenticated browser journey through ZAP, then links its HTML report and displays alert counts. |

Use the panel links to open Daymark, API documentation, the Allure report or the Allure dashboard. Reports reflect the last generated run; refresh their tab when tests finish. Test results are saved in `.daymark-control/test-status.json`, so the latest status survives a panel restart. Logs show the latest 300 output chunks for the current panel session. API code changes require a restart; the frontend retains Vite hot reload.

Security controls are opt-in and disabled until a running Docker **Linux engine** is detected; Docker Desktop is never installed or started automatically by the panel. On Windows they are unavailable by default, becoming enabled only after Docker Desktop is running. On macOS the same daemon check protects against unavailable Docker. Availability refreshes while the panel is open. Ordinary services and **Run all tests** do not require Docker or run security scans.

Start SonarQube, wait for **UP**, then run static analysis. The panel stores a generated local database password if none is configured. On a fresh default SonarQube instance, the first scan changes the initial administrator password, creates the project and stores the password locally; otherwise provide `SONAR_TOKEN` in the panel's environment or use the existing saved credentials. Temporary analysis tokens are revoked after use. Security execution status and summaries are saved under `security-results/`, including failures; logs remain session-local. SonarQube remains running when the panel exits: use **Stop SonarQube** to stop its stack without deleting history.

Stop any existing `npm run dev` or separately started API/frontend before switching to the panel. Occupied service ports are reported; the panel does not adopt or kill unrelated services. Actions run one at a time; the test runner also prevents overlapping combined test runs. Tests use the isolated database on ports 8100/5190 and do not reset your development data.

Press `Ctrl+C` in the panel terminal to close the panel and its managed processes. The panel binds to loopback only and requires a per-session token for actions. It is a trusted-local-development tool, not a production administration interface; do not expose it through a public proxy. Set `DAYMARK_CONTROL_PORT` to change the panel port (for example `DAYMARK_CONTROL_PORT=5500 npm run control` on macOS, or `$env:DAYMARK_CONTROL_PORT="5500"; npm run control` in PowerShell).

### Task board

Select **Board** in the sidebar for project swimlanes in the current workspace. Expand a project to see its configured status columns, including completed and cancelled tasks. **No project** includes unlinked tasks (including legacy project text) and starts expanded; other lanes load cards only when expanded. Search or switch between **Everyone** and **My tasks**; use **Show more** to load additional cards in a column. Drag between statuses within the same project or use a card's **Move to** menu. To change projects, edit the task. All moves retain the task editor's permission, workflow, dependency and approval checks.

### Projects and departments

Workspace administrators and managers can open **Projects** in the sidebar to browse and search the Projects and Departments lists. Select a row to edit it, or use **New project** or **New department** to create one. Project entries show their department, program and risk level; the project form also manages risk details. Deleting a project leaves its name on linked tasks as legacy text, while deleting a department removes its links from projects and tasks.

After creating a project, open it to add workspace members as resources and set their allocated hours per week. Resource changes are saved separately from project details. The project form and **Capacity** show each member's total project allocation against their workspace weekly capacity and warn when it is exceeded; over-allocation is allowed. Project allocations are independent of task effort and do not change the existing planned-effort utilization calculation. Removing a resource, project, or workspace member removes the associated allocation.

### Capacity, time and spending

**Capacity** is a dedicated sidebar page, not a popup. Administrators and Managers can edit weekly workspace capacities and view project allocations. Members can filter their own dated task time entries and correct hours, notes and work dates; Managers and Administrators can filter by employee and correct any workspace entry. Readers cannot edit. Time entries are paginated (100 per page; date ranges up to 366 days). New time is logged from the existing task form with a work date, which cannot be in the future. Older entries without a work date use their creation date. Last-seven-day capacity actuals use work dates.

Corrections are audited and leave the task's remaining-effort estimate unchanged; edit the task separately when the work estimate needs revision. New effort logging retains its existing automatic remaining-effort reduction.

Only Administrators and Managers can access **costs, budgets and forecasting**, both in the UI and API:

- Save employee hourly costs in **NOK**, effective from a chosen date, and project lifetime budgets. Saving the same employee/date updates that rate; backdated changes deliberately recalculate historical spending.
- Choose a project or the workspace and a weekly, monthly or quarterly calendar period. The budget burndown shows lifetime budget less cumulative actual spending through each day; period spending is also shown separately. Expand the chart's daily table for accessible values.
- Forecast at completion = actual spending through today + remaining task effort split equally across non-Observer assignees at their current hourly rates. Completed, Closed and Cancelled tasks add no remaining cost. Weekly project allocations are not counted again.
- Missing applicable rates or remaining estimates are flagged rather than silently valued at zero. Forecasts are available only for the current period. Workspace budgets require a budget for every project; workspace costs also include unlinked tasks. Amounts exclude tax and overhead.

### Run the parts separately

Use one terminal per process, each with the virtual environment activated:

```bash
python -m uvicorn app.main:app --app-dir backend --reload   # API
npx vite --host 127.0.0.1                                   # frontend
python backend/run_scheduler.py                             # notification worker (optional)
```

### Demo data

The demo data adds 3 workspaces, 20 users and about 1,000 tasks with assignments, risks, dependencies, comments, dated effort logs, capacity, project allocations, NOK hourly rates and budgets. It refuses to overwrite an existing demo dataset:

```bash
python backend/scripts/seed_demo_data.py
```

Options: `--tasks 500` sets the number of tasks, `--seed 42` gives different random data, and `--member-email you@example.com` adds your existing account as Administrator in every demo workspace.

The standard dataset supports the new project and Capacity views without entering financial setup manually:

- Every working member has a randomized current hourly price of **NOK 950–1,700**, a historical rate, and a scheduled next-quarter rate (also within that range). Future rates do not affect today's forecast. Current prices are displayed in the **Employee hourly prices** table in Capacity, with an edit action per employee.
- Every project has a budget and resource allocations. Employees split weekly allocations across two projects, with both spare capacity and over-allocation examples. Ava's administrative capacity is deliberately left unallocated.
- Time entries have explicit work dates across past months and the current week; some are entered two days after the work was done.
- The four projects in each workspace demonstrate **healthy headroom**, **forecast over budget** (actual still below budget), **already overspent**, and **near budget limit**, in their definition order. In Northwind these are ERP Upgrade 2027, Office Relocation Oslo, Customer Portal Refresh and Year-End Close.
- The generator prints each project's budget, actual cost and forecast for checking the UI. Budgets are constructed from the sample effort/cost data to demonstrate these scenarios, not to represent independent business estimates. The default 1,000-task dataset fills all scenarios; very small `--tasks` values may leave projects empty.

Administrators and Managers see an always-visible **Project budgets and forecasts** table on Projects and Capacity, including editable project budgets, actual spend, forecast at completion, forecast headroom and budget status. These financial figures are never added to public project responses or exposed to Standard Users/Readers.

Every demo user signs in as `<first.last>@daymark.example` with the password `DemoPass123!`. For example, `ava.lindqvist@daymark.example` is an Administrator in all three workspaces.

To start over, back up the existing database first with `python backend/scripts/backup_database.py`. Seed a fresh database using a different `DATABASE_URL`, validate it, then use `backend/scripts/restore_database.py --backup <new-database-path> --confirm-overwrite` to replace the intended local database. Stop the app before a manual restore, verify the target `DATABASE_URL`, then restart and sign in again. Do not remove database files while the app is running.

---

## 5. Build

To create a production build of the frontend:

```bash
npm run build
```

The optimized static files are written to `dist/`. To try the production build locally, run the API without `--reload` in one terminal and the preview server in another:

```bash
python -m uvicorn app.main:app --app-dir backend --host 127.0.0.1 --port 8000
npm run preview
```

The preview server is at http://127.0.0.1:4173 and proxies `/api` to port 8000.

In a real deployment, serve `dist/` from a web server or CDN that routes `/api` to the API. Run the API with `APP_ENV=production` and a fixed `APP_SECRET_KEY` (see [Configuration](#configuration)), and run `backend/run_scheduler.py` as a separate long-running process.

---

## 6. Test

There are three test suites, and one command runs them all and gathers the results in a single Allure report:

| Suite | Layer | Location | Run on its own |
| --- | --- | --- | --- |
| Frontend and control-panel unit tests | unit | `frontend/tests/`, `scripts/tests/` | `npm test` |
| Backend API tests | integration | `backend/tests/` | `npm run test:api` (venv active) |
| UI end-to-end tests | e2e | `e2e/tests/` | `npm run test:e2e` |

For a quick development check, run `npm test`. The frontend unit suite needs no running server or browser; it tests task and board rules, timeline calculations, exports, and the API client with mocked requests. Run one file with `node --test frontend/tests/api.test.js`.

### One-time setup

After the setup steps above (which install `backend/requirements-dev.txt`, including pytest and allure-pytest), install the Playwright browser:

```bash
npx playwright install chromium
```

### Run everything

```bash
npm run test:all        # all three suites, then builds the Allure report
npm run allure:open     # opens the report in your browser (Ctrl+C to stop)
```

The command is the same on macOS and Windows. The virtual environment's Python is found automatically, so you don't need to activate it; set `E2E_PYTHON` to use another interpreter.

Every suite runs even if an earlier one fails. At the end you get a PASS/FAIL summary per suite, and the exit code is non-zero if anything failed. Extra arguments go to Playwright, for example `npm run test:all -- --headed`.

Also run `npm run build` before you push to confirm the frontend compiles.

### The Allure report

The report has two views:

- **Report** (`allure-report/awesome`): every test grouped by epic and feature (Frontend · Backend API · UI end-to-end). For each test it shows the steps, screenshots, parameters and labels, plus traces and video for failed browser tests.
- **Dashboard** (`allure-report/dashboard`): pass rate, status trends over time, the testing pyramid (unit / integration / e2e), severities, durations and stability.

Each run adds a line to `allure-history.jsonl`, which feeds the trend charts. Delete that file to reset the history.

API results include a scenario description and HTTP method, path and response status for each request. Request bodies, query strings and credentials are not included in these steps. An HTTP step records the response, not whether that response was expected; the test's assertions determine the result. On failure, pytest includes the assertion's expected and actual values and captured request context. Playwright assertions include a plain-language expectation alongside the framework's expected and actual values.

The Allure CLI is installed through npm, so Java isn't needed. `npm run test:all` also removes the Google Analytics tag that Allure 3 adds to its reports, so viewing a report never contacts a third party.

### Opt-in simulated network performance

Run from the control dashboard with **Run performance tests**, or use:

```bash
npm run test:performance -- all 5
npm run test:performance -- constrained 3
```

The dashboard button uses the selected network profile and sample count; constrained/slow selections include baseline for comparison. The inputs lock during the run, and the chosen context is shown and saved with the results. Restart `npm run control` after backend control-panel changes; a still-running older dashboard cannot execute newly added actions. An open page refreshes its control token before actions, so a dashboard restart does not require reselecting the test context. A token rotated between refresh and POST is retried once; origin checks remain enforced. Refresh the browser once after frontend control-panel changes. Launch errors remain visible until the next action.

These tests remain opt-in and are not executed by **Run all tests**. They work without Docker on macOS and Windows, using the existing Python environment and Playwright Chromium installation.

| Profile | Added latency | Download | Upload |
| --- | --- | --- | --- |
| `baseline` | 0 ms | Unrestricted | Unrestricted |
| `constrained` | 100 ms | 5 Mbps | 1 Mbps |
| `slow` | 200 ms | 2 Mbps | 0.5 Mbps |

Select `all`, `baseline`, `constrained`, or `slow`; constrained and slow also run baseline for comparison. Repetitions default to 5 per profile and must be 3–20. Mbps uses decimal megabits; Chromium receives bytes/second.

Each run builds its own production frontend, starts an isolated seeded API on **8102** and preview on **5192**, and measures seven journeys: cold login screen, login to Overview, task creation, task search, Board readiness, moving a task, and Reports readiness. Each sample starts a fresh browser context; calibration and the cold login screen disable browser caching, while later SPA actions enable it. Calibration records observed ping and effective download/upload rates, including protocol overhead; configured rates are not claims of achieved rates.

Reports in `performance-results/<run-id>/` contain median, nearest-rank p95, sample counts and baseline deltas, API request timings/failures/cancellations, screenshots taken after measured actions, and type-strict before/expected/actual correctness checks. The dashboard shows progress and links to HTML, raw JSON and screenshots; results survive dashboard restarts. Small-sample p95 is exploratory, often the maximum. **Timing is report-only**, not a pass/fail threshold; correctness, infrastructure and cleanup failures fail the run.

Every completed performance run also writes Allure results and regenerates the combined report, preserving existing ordinary test results. In Allure's **Performance** epic, each profile/sample contains journey screenshots, named before/expected/actual checks, and raw calibration/request evidence. **Graphs and run summary** has three expandable PNG attachments: per-journey median/p95 comparisons and baseline deltas; configured versus observed latency/download/upload calibration; and median/p95 trends across the latest ten passing performance runs. Axes are independent per panel, sample counts are shown, and missing measurements are never treated as zero. Failed samples remain visible but do not enter timing distributions; failed runs do not enter passing-run trends.

Open with `npm run allure:open`, or use the dashboard's Allure link. `npm run allure:generate` rebuilds the report from saved results without executing tests and imports the latest completed performance run (including older saved runs). Subsequent `npm run test:all` runs retain that latest performance suite without rerunning performance tests. Performance history comes from the retained `performance-results/` summaries, separate from Allure's suite-duration history; removing those run directories removes their graph history. Shared reporting operations reject concurrent test/report generation, and generated reports retain the existing telemetry removal.

Each sample deletes its created task and project, keeping those workload counts stable; the entire temporary database and build are removed afterward. Existing development services and data are not modified. A separate lock prevents concurrent performance runs. These are browser-level bandwidth/latency simulations, **not packet jitter, packet loss or concurrent-user load tests**. Jitter via Toxiproxy is deferred.

### Backend API tests

These are written with `unittest` and run through FastAPI's test client against a temporary database. They cover authentication, permissions, workflow rules, dependencies, reports, search, notifications, effort and audit. Run them with either runner:

```bash
python -m pytest                                          # or: npm run test:api
python -m pytest -k test_name_fragment                    # a single test
python -m unittest discover -s backend/tests -t backend   # without pytest
```

### UI end-to-end tests (Playwright)

The browser tests sign in as Ava and follow one task through its whole lifecycle in the Northwind Operations workspace:

1. Create a task with details and assign demo users (Noah Berg as Responsible, Omar Haddad as Contributor)
2. Change its status from Open to In Progress
3. Add workload (estimated and remaining effort)
4. Log time spent and check that the totals update
5. Delete it

Each step is checked in the UI and against the REST API.

For reusable screen objects, naming conventions, and a step-by-step example of a new flow, see the [E2E object repository and guide](e2e/README.md).

The tests start their own servers and never touch your development database:

- An API on port 8100 (`e2e/start_api.py`), using a fresh SQLite database in `e2e/.data/` loaded with the standard demo data
- Vite on port 5190, with its proxy pointed at that API

They can run while `npm run dev` is running.

| Command | What it does |
| --- | --- |
| `npm run test:e2e` | Runs only the browser tests. The Playwright HTML report goes to `playwright-report/` (`npx playwright show-report`) |
| `npx playwright test --ui` | Interactive mode for writing and debugging tests |
| `npx playwright test --headed` | Runs with a visible browser |

If a port is busy, override it with `E2E_API_PORT` / `E2E_WEB_PORT`:

```bash
E2E_API_PORT=8200 E2E_WEB_PORT=5290 npm run test:all           # macOS / Linux
```

```powershell
$env:E2E_API_PORT = "8200"; $env:E2E_WEB_PORT = "5290"; npm run test:all   # Windows PowerShell
```

### Local static and passive security scans

These are separate from `npm run test:all` and Allure. Install and start Docker Desktop (or Docker Engine with Compose); the first run downloads several large images. For safety the scripts run the Docker CLI from its standard install location (`/usr/local/bin`, `/opt/homebrew/bin` or Docker.app on macOS, `/usr/bin` or `/usr/local/bin` on Linux, `Program Files\Docker` on Windows) rather than searching `PATH`; set `DAYMARK_DOCKER` to the full path of the `docker` executable if yours is elsewhere (for example Colima). SonarQube requires at least 4 GB of available Docker memory. On Apple Silicon the scanner image may run under AMD64 emulation.

#### SonarQube Community Build

1. Choose a local PostgreSQL password, store it securely, and set it in the current terminal without putting it in the repository or shell history (macOS/Linux):

   ```bash
   printf "SonarQube database password: "; read -rs SONAR_DB_PASSWORD; echo
   export SONAR_DB_PASSWORD
   npm run sonar:up
   ```

2. Open http://127.0.0.1:9001 when the server is ready. Sign in with the initial `admin` / `admin` account and change its password. Create a local project with key `task-timeline-app` and generate a project analysis token.
3. Enter the token without putting it in shell history and run the scanner:

   ```bash
   printf "SonarQube token: "; read -rs SONAR_TOKEN; echo
   export SONAR_TOKEN
   npm run sonar:scan
   ```

Review findings and quality gates in the SonarQube dashboard. The scan covers application code and tests. Before scanning, `npm run sonar:scan` regenerates coverage by running the frontend/script unit tests (Node's built-in coverage, LCOV) and the backend API tests (coverage.py, Cobertura XML) into the gitignored `coverage/` folder; failing tests stop the scan rather than uploading misleading coverage. It then runs the Playwright E2E suite with `DAYMARK_E2E_COVERAGE=1`: Chromium V8 coverage of the React UI is source-mapped to `frontend/src` (`coverage/e2e/lcov.info`, via `e2e/support/coverage.js`), and the E2E API runs under coverage.py so its data is combined with the API tests. Normal `npm run test:e2e` runs are unaffected; E2E specs import `test`/`expect` from `e2e/support/coverage.js`. Run `npm run test:coverage` to produce the reports alone (about 3 minutes), or `node scripts/coverage.mjs --unit-only` to skip the browser suite. Report paths are repository-relative because the scanner runs in Docker. `e2e/**` and `security/**` are test tooling, and the orchestration scripts that drive Docker, browsers or whole suites (`performance-tests`, `zap-scan`, `sonar-scan`, `run-all-tests`, `coverage`) are verified by running them, so they are excluded from coverage; their pure logic lives in unit-tested modules. Install `coverage` with `pip install -r backend/requirements-dev.txt`. Community Build analyzes the main branch, not individual pull requests. The server and scanner communicate locally; SonarQube telemetry and its update center are disabled. The database is on Docker's internal network, and the dashboard is published only on localhost.

If your local instance was initialized with generated credentials, they are in the gitignored `.daymark-control/sonar-db-password` and `.daymark-control/sonar-admin-password` files. In macOS/Linux, load the saved database password with `export SONAR_DB_PASSWORD="$(< .daymark-control/sonar-db-password)"`; the admin password file applies until you change that password.

On Windows PowerShell, set the two variables using the equivalent secure prompts instead:

```powershell
$env:SONAR_DB_PASSWORD = [System.Net.NetworkCredential]::new("", (Read-Host "SonarQube database password" -AsSecureString)).Password
npm run sonar:up
# Create the project and token as described above.
$env:SONAR_TOKEN = [System.Net.NetworkCredential]::new("", (Read-Host "SonarQube token" -AsSecureString)).Password
npm run sonar:scan
```

`npm run sonar:stop` stops the server without deleting its Docker volumes or analysis history. Keep and re-enter the **same** `SONAR_DB_PASSWORD` whenever starting or stopping the stack in a new terminal; changing the environment variable does not change the stored PostgreSQL password. Unset the token when finished with `unset SONAR_TOKEN` (PowerShell: `Remove-Item Env:SONAR_TOKEN`). Images use rolling tags, so back up the volumes before updating them. To troubleshoot startup, run `docker compose -f compose.sonar.yml logs sonarqube db`.

#### OWASP ZAP passive scan

```bash
npm run security:zap
```

The command starts a temporary ZAP container in safe mode with its calls home disabled and visits Overview, Tasks, Board and Reports with a demo account through its proxy. It uses a uniquely named, freshly seeded SQLite database, not the development or E2E database. It verifies that ZAP observed successful login and authenticated task traffic, waits for passive scanning, writes HTML and JSON reports under `security-results/zap/<run-id>/`, and stops the container and removes the temporary database. It does not spider or run active attacks. Alerts are report-only; infrastructure, authentication and scan failures cause a non-zero exit.

The scan targets a temporary production build served by `vite preview`, so it evaluates the bundle and headers that ship rather than the Vite dev server; the build directory is deleted afterwards. The walkthrough fails if the browser reports any Content-Security-Policy violation.

#### Security headers

`security/headers.js` defines the frontend headers used by Vite: `Content-Security-Policy`, `X-Content-Type-Options: nosniff` and `Referrer-Policy`. `vite preview` uses the strict production policy (`'self'` only, no inline scripts or styles, `frame-ancestors 'none'` against clickjacking). The dev server additionally allows inline scripts and styles, required by React Refresh and Vite's CSS injection. The API adds `nosniff` to every response and `default-src 'none'; frame-ancestors 'none'` to all except `/docs` and `/redoc`, which load Swagger UI/ReDoc from a CDN. When deploying elsewhere, configure the web server, CDN or load balancer to send `productionHeaders` with `index.html` and the built assets.

Ports 8098, 8101 and 5191 must be free. Vite binds to all network interfaces on port 5191 so the container can reach it; run this only on a trusted local network. The ZAP API/proxy port is bound to localhost and protected by a temporary API key. Reports and Playwright failure output can contain demo data or request evidence: they are gitignored and should be reviewed before sharing. A successful passive scan is not a comprehensive security audit.

---

## Configuration

All settings are environment variables, and all are optional in development.

| Variable | Default | Purpose |
| --- | --- | --- |
| `DATABASE_URL` | `sqlite:///./backend/tasks.db` | Database connection, e.g. `postgresql+psycopg://user:pass@host:5432/daymark` |
| `APP_ENV` | `development` | Set to `production` to require `APP_SECRET_KEY` |
| `APP_SECRET_KEY` | random per start | Signs login tokens. If it's not set, everyone is logged out whenever the API restarts |
| `LOG_LEVEL` | `INFO` | API log level |
| `DB_POOL_SIZE` / `DB_POOL_MAX_OVERFLOW` / `DB_POOL_TIMEOUT_SECONDS` | `10` / `20` / `30` | PostgreSQL connection pool |
| `NOTIFICATION_POLL_MINUTES` | `5` | How often the worker checks for reminders and escalations |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USERNAME`, `SMTP_PASSWORD`, `SMTP_FROM` | port `587` | Email delivery |
| `SMTP_USE_SSL` / `SMTP_STARTTLS` | `false` / `true` | Set `SMTP_USE_SSL=true` for implicit TLS (port 465). Otherwise STARTTLS is used unless `SMTP_STARTTLS=false` |
| `TEAMS_WEBHOOK_URL` | — | Microsoft Teams incoming webhook for notifications |
| `BACKUP_DIRECTORY` | `./backups` | Where backups are written |
| `BACKUP_RETENTION_DAYS` | `30` | Backups older than this are deleted after a new backup |

Set a variable for the current terminal:

```bash
export APP_SECRET_KEY="change-me-to-a-long-random-string"         # macOS / Linux
```

```powershell
$env:APP_SECRET_KEY = "change-me-to-a-long-random-string"         # Windows PowerShell
```

Never commit secrets. `.env` files are ignored by Git.

### Backup and restore

```bash
python backend/scripts/backup_database.py
python backend/scripts/restore_database.py --backup backups/<file> --confirm-overwrite
```

Both work with SQLite and PostgreSQL; PostgreSQL needs `pg_dump`/`pg_restore` on `PATH`. Schedule the backup command daily, with cron on macOS or Task Scheduler on Windows.

---

## Troubleshooting

| Problem | Fix |
| --- | --- |
| Python was not found | Install Python 3.9-3.13 and make `python3` available, or create the project `.venv` as shown above |
| `ModuleNotFoundError: fastapi` | The virtual environment isn't active, or you need to run `pip install -r backend/requirements.txt` |
| Vite complains about the Node version | Upgrade Node.js to 20.19+ or 22.12+ |
| Port 8000 or 5173 already in use | Stop the old process: `lsof -i :8000` on macOS, `netstat -ano \| findstr :8000` then `taskkill /PID <pid>` on Windows |
| Logged out after restarting the API | Set a fixed `APP_SECRET_KEY` |
| Seeding says the data already exists | Delete `backend/tasks.db*` or point `DATABASE_URL` at an empty database |

---

## Project layout

```text
backend/
  app/              FastAPI app: main.py (routes), models.py, schemas.py, security.py, scheduler.py, …
  migrations/       Alembic migrations (applied automatically when the API starts)
  scripts/          seed_demo_data.py, backup_database.py, restore_database.py
  tests/            Backend API tests (unittest, run with pytest or unittest)
  run_scheduler.py  Notification worker entry point
  requirements.txt      Runtime dependencies
  requirements-dev.txt  Runtime + test dependencies (pytest, allure-pytest)
frontend/
  src/              React app (App.jsx, api.js, taskViewModel.js, styles.css, …)
  tests/            Frontend unit tests
e2e/
  tests/            Playwright end-to-end tests (auth.setup.js, task-lifecycle.spec.js)
  support/          Shared helpers for the e2e tests
  start_api.py      Isolated, freshly seeded API for e2e runs
scripts/
  run-all-tests.mjs   Runs unit, API and e2e tests and builds one Allure report
  allure-node-reporter.mjs  Writes Allure results for the frontend unit tests
package.json        npm scripts: dev, build, test, test:api, test:e2e, test:all, allure:open, preview
pytest.ini          pytest config for the backend API tests
playwright.config.js  Playwright config (test servers, reporters)
allurerc.mjs        Allure 3 config (report and dashboard plugins, history)
vite.config.js      Vite config (root: frontend/, dev proxy to the API (DAYMARK_API_URL), output: dist/)
```
