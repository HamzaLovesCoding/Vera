# Vera

A wearable badge + phone app for people with schizophrenia-spectrum conditions who hear voices that sound external or sometimes misread what others say as threatening. One press tells them calmly what the badge's sensors actually picked up, and helps them feel grounded. Check-ins and reflections build a private journal they can choose to share with their clinician.

> Student prototype for the Presidential AI Challenge. **Not a medical device.** Designed around HIPAA principles, **not HIPAA-compliant.** All demo data is synthetic.

```
vera/
├── backend/      FastAPI + Postgres API, ML interface (mocked), tests
├── mobile/       Patient app: React Native (Expo dev build), badge simulator
├── dashboard/    Clinician dashboard: Next.js + TypeScript + Tailwind
└── docs/         Privacy, decisions, ML contract, badge BLE spec, demo script
```

| Doc | What's in it |
|---|---|
| [docs/INTEGRATION.md](docs/INTEGRATION.md) | **Start here for ML or hardware work.** What the software side does, how data flows, what's open to redesign |
| [docs/PRIVACY.md](docs/PRIVACY.md) | What's encrypted, how, and where protection stops. Read before describing Vera's privacy. |
| [docs/ML_CONTRACT.md](docs/ML_CONTRACT.md) | Exact request/response JSON for the six ML endpoints (for the ML teammate) |
| [docs/BADGE_BLE_SPEC.md](docs/BADGE_BLE_SPEC.md) | Bluetooth GATT service for the badge (for the hardware teammate) |
| [docs/DECISIONS.md](docs/DECISIONS.md) | Every significant design choice and its tradeoff |
| [docs/LANGUAGE.md](docs/LANGUAGE.md) | The "report, don't judge" language rule and how it's enforced |
| [docs/DEMO.md](docs/DEMO.md) | 4-minute demo walkthrough |

---

## Setup

You need:
- **Python 3.9+** (`python3 --version`)
- **Node.js 20+** (`node --version`)
- For the iPhone app: a **Mac with Xcode** and **CocoaPods** (`brew install cocoapods`)
- Optional: **Docker**, for a local Postgres

Work through the steps in order. Each one has its own terminal window.

### 1. Backend

```bash
cd backend
```

```bash
python3 -m venv .venv
```

```bash
source .venv/bin/activate
```

```bash
pip install -r requirements-dev.txt
```

```bash
cp .env.example .env
```

Now open `backend/.env` and fill in two secrets. Generate them with:

```bash
python -c "import secrets; print('JWT_SECRET=' + secrets.token_urlsafe(48))"
```

```bash
python -c "import os,base64; print('DATA_ENCRYPTION_KEY=' + base64.b64encode(os.urandom(32)).decode())"
```

Paste each output line into `.env`, replacing the `replace-me` lines.

**Database: pick one.**
- *Fast path (no install):* in `.env`, set `DATABASE_URL=sqlite:///./vera-dev.db`. Good enough for development and demos.
- *Postgres (what production uses):* from the repo root run `docker compose up -d`, and keep the default `DATABASE_URL`.

Load the synthetic demo data, then start the server:

```bash
python -m scripts.seed_demo
```

```bash
uvicorn app.main:app --host 0.0.0.0 --port 8000 --reload
```

Check it at <http://localhost:8000/docs> (interactive API docs).

Run the tests (no database needed; they use in-memory SQLite):

```bash
pytest
```

### 2. Clinician dashboard

```bash
cd dashboard
```

```bash
npm install
```

```bash
cp .env.example .env.local
```

```bash
npm run dev
```

Open <http://localhost:3000> and sign in as `clinician@demo.vera.test` / `vera-demo-clinician`.

### 3. Patient app (iOS)

This is an **Expo dev build**, not Expo Go: Vera uses HealthKit, Bluetooth and libsodium, which Expo Go doesn't include. The first build takes 10–20 minutes.

```bash
cd mobile
```

```bash
npm install
```

(`npm install` also applies two small patches in `mobile/patches/`; see DECISIONS D16 and D23.)

```bash
cp .env.example .env
```

- **iOS Simulator:** leave `EXPO_PUBLIC_API_URL=http://localhost:8000`.
- **Real iPhone:** set it to your Mac's Wi-Fi IP, e.g. `http://192.168.1.20:8000` (find it with `ipconfig getifaddr en0`). Phone and Mac must be on the same Wi-Fi.

Build and launch (CocoaPods needs the UTF-8 setting or it crashes):

```bash
LANG=en_US.UTF-8 npx expo run:ios
```

After the first build, you only need the JS server:

```bash
npm start
```

Sign in as `james@demo.vera.test` / `vera-demo-patient` (or `jordan`, `sam`, `casey`).

Before committing app changes, run:

```bash
npm run typecheck && npm run check:copy && npm run check:extract
```

### Demo accounts (synthetic)

| Who | Email | Password | Notes |
|---|---|---|---|
| Clinician | `clinician@demo.vera.test` | `vera-demo-clinician` | Has access to James, Jordan, Sam, Taylor |
| James | `james@demo.vera.test` | `vera-demo-patient` | More episodes after short sleep |
| Jordan | `jordan@demo.vera.test` | `vera-demo-patient` | Misreading at work; busier last week |
| Sam | `sam@demo.vera.test` | `vera-demo-patient` | Evening voices, improving |
| Taylor | `taylor@demo.vera.test` | `vera-demo-patient` | Steady, then less sleep and fewer steps for 2 weeks ("Changes from their usual") |
| Casey | `casey@demo.vera.test` | `vera-demo-patient` | Analysis/health off; not connected (use for the live invite demo) |

---

## Plugging in the real ML models

Everything ML goes through `backend/ml_client.py`. When the models are ready:

```
USE_MOCK_ML=false
ML_BASE_URL=http://localhost:9000
```

Build the service to [docs/ML_CONTRACT.md](docs/ML_CONTRACT.md). JSON Schemas are in `docs/ml_contract.schema.json`.

## Real badge and updates

**Updating from an earlier version?** The database schema changed (D25) and there are no migrations yet. Delete `backend/vera-dev.db` (or run `docker compose down -v`) and re-run the seed.

**Real badge:** see [docs/BADGE_BLE_SPEC.md](docs/BADGE_BLE_SPEC.md). In the app: Settings → Vera badge → Look for my badge.

## What has and hasn't been tested

Tested:
- Backend: 119 automated tests (API, at-rest and end-to-end encryption, the access/revoke/key-rotation flow, delete-all, 1–3 trusted contacts and texting them, quick-log ↔ check-in link, theme shifts, ML client, language rule).
- The iOS app builds (Xcode 27.0, iOS 27 simulator) and runs: sign-in, journal decryption, check-in, grounding, quick log with mic capture, and saving an encrypted entry.
- Cross-platform encryption: the dashboard decrypts entries made on the phone, and the phone and dashboard both decrypt entries made by the Python seed script.
- The dashboard builds and renders every chart, flags and decrypted reflections against seeded data.

**Not yet tested:**
- Android: never built. The libsodium patch is iOS-only; the Android module may need the same fix.
- HealthKit with real iPhone or Watch recordings. Made-up samples written into the simulator's Apple Health reached the server and the dashboard with the right numbers.
- Bluetooth with real hardware (none exists yet).
- The 988 call. It can't be placed from a simulator.
- Sending a real double-tap text, from Vera's number or from the phone. The simulator has no Messages app, and there's no Twilio number yet. Practice mode (`SMS_PRACTICE=true`) runs the rest.
- Badge presses with a real iPhone locked. With the simulator locked and a pretend badge, texts went out in practice mode and one tap cancelled both texts and calls. The simulator has no Bluetooth, so whether a real press wakes a locked iPhone every time is unknown.
- Read-aloud with real earbuds (the simulator has none; it correctly stays silent).
- Backend against Postgres. The tests use SQLite; run the app on Postgres before the demo.
