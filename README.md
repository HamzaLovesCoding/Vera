# Vera

Vera is a wearable badge plus a phone app. One press of the badge tells the wearer, calmly, what
the badge's microphone and camera picked up, then walks them through a short grounding exercise.
Check-ins and voice reflections build a private journal that the wearer can choose to share with
their clinician.

> **Prototype.** Vera is designed around HIPAA principles but is **NOT HIPAA-compliant**. Use only
> the synthetic demo data that the seed script creates. The AI/ML models are mocked (see
> `docs/ML_CONTRACT.md`). Texting and calling are in dry-run / safe mode by default, so nothing
> can text or call anyone while you develop.

## What's in this repo

| Folder | What it is |
|---|---|
| `backend/` | Python FastAPI + PostgreSQL API. `ml_client.py` is the one place all ML calls go through. |
| `mobile/` | Patient app: React Native with Expo (a development build, not Expo Go). Has the on-screen badge simulator. Also runs in a web browser for quick demos. |
| `dashboard/` | Clinician web dashboard: Next.js + TypeScript. |
| `docs/` | How everything works. Start with `ARCHITECTURE.md`. |

Key docs:
- `docs/DEMO.md`: a 4-minute demo walkthrough.
- `docs/ML_CONTRACT.md`: exact JSON the ML service must accept and return. Flip `USE_MOCK_ML=false` and set `ML_BASE_URL` to use the real models.
- `docs/BLE_SPEC.md` and `docs/hardware/`: the Bluetooth interface the real badge must match (ESP32 / Raspberry Pi references, untested on hardware).
- `docs/PRIVACY.md`: what is end-to-end encrypted, what is encrypted at rest, what is never stored, and the honest tradeoffs.
- `docs/SAFETY.md`: how the double tap (text trusted contact) and triple tap (988) work on iOS and Android, and the dry-run switches.
- `docs/DECISIONS.md`: every significant choice and why.
- `docs/API.md`: the API reference (the live version is at http://localhost:8000/docs).

## Quick start (about 20 minutes the first time)

You need: Python 3.12+, Node.js 20+ (22 recommended), and PostgreSQL 16 (easiest with Docker Desktop).

**1. Database** (from this folder):
```bash
docker compose up -d
```

**2. Backend** (new terminal):
```bash
cd backend
python3 -m venv .venv
source .venv/bin/activate          # Windows: .venv\Scripts\activate
pip install -r requirements.txt
python scripts/generate_secrets.py # makes backend/.env with fresh secrets
alembic upgrade head               # creates the tables
python -m seed                     # loads the synthetic demo accounts
uvicorn app.main:app --reload --port 8000
```
Open http://localhost:8000/docs to see every API route.

**3. Clinician dashboard** (new terminal):
```bash
cd dashboard
npm install
cp .env.example .env.local
npm run dev
```
Open http://localhost:3000.

**4. Patient app, web preview** (new terminal):
```bash
cd mobile
npm install
npx expo start --web
```
Open http://localhost:8081. To run on a real phone (needed for Bluetooth, HealthKit, camera and
microphone), see `mobile/README.md`: `npx expo prebuild` then `npx expo run:ios` on a Mac with
Xcode, or `npx expo run:android`.

Each folder's own README has more detail and troubleshooting.

## Demo accounts (all synthetic, password `vera-demo-2026`)

| Email | Role | What it shows |
|---|---|---|
| `maya.demo@vera.example` | patient | More episodes after short sleep; one safety-flagged entry; Dr. Chen's request is waiting for approval |
| `jordan.demo@vera.example` | patient | Crowded places is the top trigger; the seed prints a fresh invite code from Jordan |
| `sam.demo@vera.example` | patient | Analysis turned off |
| `alex.demo@vera.example` | patient | Revoked Dr. Chen; journal key rotated to version 2 |
| `rivera.demo@vera.example` | clinician | Sees Maya, Jordan and Alex |
| `chen.demo@vera.example` | clinician | Sees Sam; lost access to Alex; request to Maya pending |

`python -m seed --reset` (in `backend/`) puts the demo back to its starting state.

## Tests

```bash
cd backend && python -m pytest     # API, encryption, access-revoke, delete-all, safety dry-run, ML client
cd mobile && npm test               # language rule, gestures, BLE parser, crypto, cancel window, safe mode
cd dashboard && npm test            # language rule, crypto, 403 wipes keys
```
With the backend running: `cd dashboard && npm run smoke` and `cd mobile && npm run test:integration`.

## Language rule

Vera reports what its sensors detected ("The mic didn't pick up speech nearby"). It never judges
the experience and never says it "isn't real". All patient-facing text is in
`mobile/src/strings.ts` and all clinician-facing text is in `dashboard/lib/strings.ts`, and a test
in each app fails if a banned phrase appears.
