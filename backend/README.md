# Vera backend

The API server for Vera: Python, FastAPI and PostgreSQL. The phone app and the clinician
dashboard both talk to it. All ML goes through `ml_client.py`, which returns realistic mock
results by default, so you don't need any ML service to run it.

> Vera is a prototype: designed around HIPAA principles, **NOT HIPAA-compliant**. Use only the
> synthetic demo data. Nothing it does can text or call anyone unless you change the safety
> settings (don't).

## What you need

- **Python 3.12 or newer.** Check with `python3 --version` (on Windows: `py --version`).
- **PostgreSQL 16.** The easiest way is Docker Desktop; a normal PostgreSQL install works too.
- About 10 minutes.

## Set it up (one time)

Run these in a terminal. Lines starting with `#` are comments; you don't type them.

**1. Start the database.** From the repo's top folder (the one with `docker-compose.yml`):

```bash
docker compose up -d
```

This starts PostgreSQL 16 on your computer only, with two databases: `vera` (for the app) and
`vera_test` (for the tests).

No Docker? Install PostgreSQL 16 and create the two databases yourself:

```bash
createdb -U postgres vera
createdb -U postgres vera_test
```

If your PostgreSQL needs a password, you'll add it to the database address in step 4.

**2. Go to the backend folder:**

```bash
cd backend
```

**3. Make a virtual environment and install the packages.** A virtual environment keeps Vera's
packages separate from the rest of your computer.

```bash
python3 -m venv .venv            # Windows: py -m venv .venv
source .venv/bin/activate        # Windows: .venv\Scripts\activate
pip install -r requirements.txt
```

After `activate`, your prompt starts with `(.venv)`. Do the `source` (or `activate`) line again
each time you open a new terminal.

**4. Make your secrets file:**

```bash
python scripts/generate_secrets.py
```

This creates `backend/.env` with two fresh random secrets (`JWT_SECRET` and
`DATA_ENCRYPTION_KEY`). Every setting is explained in `.env.example`. Never share or commit `.env`
(it's in `.gitignore`). If you changed the database setup, edit `DATABASE_URL` in `.env`, for
example `postgresql+psycopg://postgres:YOURPASSWORD@localhost:5432/vera`.

**5. Create the tables:**

```bash
alembic upgrade head
```

**6. Load the demo data:**

```bash
python -m seed
```

This creates 4 synthetic patients and 2 synthetic clinicians with about 60 days of history,
then prints the logins (also listed below). It takes less than a minute. Running it again keeps
the data as it is (it only prints a fresh invite code); `python -m seed --reset` deletes the demo accounts and creates them again.

## Run it

```bash
uvicorn app.main:app --reload --port 8000
```

Then open:

- http://localhost:8000/healthz: should show `"status": "ok"`.
- http://localhost:8000/docs: every route, and you can try them from the page. To sign in
  there, get a token for a demo account and click **Authorize**:

  ```bash
  python -m seed --token maya.demo@vera.example
  ```

`--reload` restarts the server when you edit code. Stop it with Ctrl+C.

To use the backend from a real phone on your Wi-Fi, start it with `--host 0.0.0.0` and point the
app at your computer's address (for example `EXPO_PUBLIC_API_URL=http://192.168.1.20:8000`; see
the mobile app's README). There's no HTTPS in the prototype, so only do this on a network you
trust.

## Demo logins

The password for **all six** accounts is `vera-demo-2026`. Every account is fictional and marked
synthetic, and both apps show a "Synthetic demo data" banner.

| Email | Role | What its data shows |
|---|---|---|
| `maya.demo@vera.example` | patient | More episodes after short sleep; grounding lowers distress; one reflection with a safety flag; analysis on; transcripts saved. Shares with Dr. Rivera; Dr. Chen's request is waiting for approval. |
| `jordan.demo@vera.example` | patient | Triggers cluster around crowded places. Shares with Dr. Rivera. Each seed run prints a fresh invite code from Jordan. |
| `sam.demo@vera.example` | patient | Analysis turned **off**, so insights show as turned off. Shares with Dr. Chen. |
| `alex.demo@vera.example` | patient | Revoked Dr. Chen 12 days ago (the audit log shows the refused attempt the next day); journal key rotated to version 2. Shares with Dr. Rivera. |
| `rivera.demo@vera.example` | clinician | Dr. Lena Rivera (synthetic): sees Maya, Jordan and Alex. |
| `chen.demo@vera.example` | clinician | Dr. Owen Chen (synthetic): sees Sam; lost access to Alex; request to Maya pending. Enter Jordan's printed invite code to demo the request and approve flow. |

Trusted contacts use fictional +1-202-555-01xx numbers.

## Run the tests

```bash
python -m pytest
```

The tests use the `vera_test` database (never `vera`) and take under a minute. They can't reach
the network: every connection is blocked, so nothing can text anyone or call an ML service. All
tests should pass.

## Useful settings (in `backend/.env`)

| Setting | Default | What it does |
|---|---|---|
| `USE_MOCK_ML` | `true` | `true`: realistic mock ML results. `false`: call the real ML service at `ML_BASE_URL` (see `docs/ML_CONTRACT.md`). |
| `MOCK_ML_SEED` | blank | Set any value to make the mock results repeat in the same order every time the server starts. |
| `ALLOW_MOCK_SCENARIO` | `true` | Lets a demo force a mock result with `mock_scenario` (names in `docs/ML_CONTRACT.md` section 9, or `GET /api/v1/ml/scenarios`). |
| `SAFETY_DRY_RUN` | `true` | **Keep it `true`.** Texts to the trusted contact are only previewed, never sent. See `docs/SAFETY.md`. |
| `TWILIO_*` | blank | Leave blank. Only used when `SAFETY_DRY_RUN=false` and all three are set. |
| `DEFAULT_TIMEZONE` | `America/Los_Angeles` | Time zone used to group entries into days. |

To try the real HTTP path without a real ML service, run the example ML server in a second
terminal and switch the backend to it:

```bash
uvicorn ml_stub_server:app --port 8001                      # terminal 1
USE_MOCK_ML=false uvicorn app.main:app --port 8000          # terminal 2
```

(On Windows, put `USE_MOCK_ML=false` in `.env` instead, and change it back afterwards.)

## What's in this folder

| Path | What it is |
|---|---|
| `app/` | The API: `main.py` (the app), `routers/` (one file per group of routes), `services/` (summary, insights, texting, deleting), `models.py` (tables), `schemas.py` (request and response shapes), `crypto_at_rest.py` (AES-256-GCM), `media.py` (in-memory uploads) |
| `alembic/` | Database migrations (`alembic upgrade head` applies them) |
| `ml_client.py` | The only module that talks to the ML service: mocks, or HTTP to `ML_BASE_URL` |
| `ml_stub_server.py` | An example ML service that follows `docs/ML_CONTRACT.md` |
| `client_crypto.py` | Client-side crypto (PyNaCl), used only by the seed and the tests to act like the apps |
| `seed.py` | Creates the synthetic demo data |
| `scripts/` | `generate_secrets.py`, and the Docker database setup |
| `tests/` | The pytest suite |

More docs: `docs/API.md` (routes and errors), `docs/ML_CONTRACT.md` (for the ML teammate),
`docs/PRIVACY.md` (what is protected and what isn't), `docs/SAFETY.md` (double tap, triple tap,
988), `docs/ARCHITECTURE.md` (the shared contract).

## If something goes wrong

| Message | Fix |
|---|---|
| `DATA_ENCRYPTION_KEY is missing` or `JWT_SECRET is missing` | Run `python scripts/generate_secrets.py` in `backend/`. |
| `connection refused` / `could not connect to server` | The database isn't running. Run `docker compose up -d` in the top folder, or start PostgreSQL. |
| `database "vera" does not exist` | Create it: `createdb -U postgres vera` (and `vera_test` for the tests). |
| `relation "users" does not exist` | Run `alembic upgrade head`. |
| `No module named ...` | Activate the virtual environment (step 3), then `pip install -r requirements.txt`. |
| The seed says `only some demo accounts exist` | Run `python -m seed --reset`. |
| Everything fails to decrypt after you replaced `DATA_ENCRYPTION_KEY` | Data stored with the old key can't be read any more. Run `python -m seed --reset`. |
| `address already in use` | Something else uses port 8000. Stop it, or use `--port 8010` (and tell the apps). |
