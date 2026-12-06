# Daymark – Task Timeline

Daymark is a task management app for teams. It covers tasks, workflows, assignments, dependencies, effort and capacity, risks, notifications, reports, and an immutable audit trail.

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
| Python | 3.9 or newer (tested on 3.9 and 3.13) | Must include `pip` and `venv` |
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
   python3 --version
   node --version
   ```

2. **Clone the repository:**

   ```bash
   git clone https://github.com/tosornmo/TaskTimelineApp.git
   cd TaskTimelineApp
   ```

3. **Create a Python virtual environment and install the backend packages:**

   ```bash
   python3 -m venv .venv
   source .venv/bin/activate
   python -m pip install --upgrade pip
   pip install -r backend/requirements.txt
   ```

4. **Install the frontend packages:**

   ```bash
   npm install
   ```

5. **Optional: load demo data** (see [Demo data](#demo-data)).

Run `source .venv/bin/activate` in every new terminal before starting the app or running backend commands.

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
   python -m venv .venv
   .\.venv\Scripts\Activate.ps1
   python -m pip install --upgrade pip
   pip install -r backend\requirements.txt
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

### Run the parts separately

Use one terminal per process, each with the virtual environment activated:

```bash
python -m uvicorn app.main:app --app-dir backend --reload   # API
npx vite --host 127.0.0.1                                   # frontend
python backend/run_scheduler.py                             # notification worker (optional)
```

### Demo data

The demo data adds 3 workspaces, 20 users and about 1,000 tasks with assignments, risks, dependencies, comments, effort logs and capacity. It only loads into an empty database:

```bash
python backend/scripts/seed_demo_data.py
```

Options: `--tasks 500` sets the number of tasks, `--seed 42` gives different random data, and `--member-email you@example.com` adds your existing account as Administrator in every demo workspace.

Every demo user signs in as `<first.last>@daymark.example` with the password `DemoPass123!`. For example, `ava.lindqvist@daymark.example` is an Administrator in all three workspaces.

To start over, stop the app and delete `backend/tasks.db` (and `backend/tasks.db-*`), then seed again.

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

| Suite | Command | What it covers |
| --- | --- | --- |
| Backend | `python -m unittest discover -s backend/tests -t backend` | API, permissions, workflow rules, reports and paging. Uses its own temporary database |
| Frontend | `npm test` | Helpers for view models and report exports (Node's built-in test runner) |
| Build check | `npm run build` | Confirms the frontend compiles |

Run all of them before you push:

```bash
# macOS / Linux
source .venv/bin/activate
python -m unittest discover -s backend/tests -t backend && npm test && npm run build
```

```powershell
# Windows PowerShell
.\.venv\Scripts\Activate.ps1
python -m unittest discover -s backend/tests -t backend; if ($?) { npm test }; if ($?) { npm run build }
```

To run a single backend test:

```bash
python -m unittest discover -s backend/tests -t backend -k test_name_fragment
```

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
| `npm run dev` says `python` is not found | Activate the virtual environment first |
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
  tests/            Backend unit tests
  run_scheduler.py  Notification worker entry point
  requirements.txt
frontend/
  src/              React app (App.jsx, api.js, taskViewModel.js, styles.css, …)
  tests/            Frontend unit tests
package.json        npm scripts: dev, build, test, preview
vite.config.js      Vite config (root: frontend/, dev proxy to the API, output: dist/)
```
