# Integration handoff: ML and hardware

For whoever builds Vera's ML models and badge hardware, and for the coding agent helping them. It describes the software side as it stands (December 2026), where your work plugs in, what you're free to redesign and what has to hold no matter what.

**You own the ML and hardware design.** The contracts in [ML_CONTRACT.md](ML_CONTRACT.md) and [BADGE_BLE_SPEC.md](BADGE_BLE_SPEC.md) are what the software side was built against so it could run end to end with mocks. They are a starting proposal, not a requirement. If a different shape suits your models or hardware better (merged or split endpoints, streaming, different fields, on-device inference, a different transport), change it. Section 5 lists every file that has to move with it so the app keeps working.

---

## 1. What exists today

| Part | Status |
|---|---|
| Backend API (`backend/`, FastAPI) | Built, 72 passing tests. Auth, check-ins, journal, clinician access, encryption, safety actions |
| Patient app (`mobile/`, Expo iOS) | Built and running in the iOS simulator. Check-in, quick log, journal, settings, 988 and trusted-contact flows |
| Clinician dashboard (`dashboard/`, Next.js) | Built. Patient list, charts, decrypted reflections, flags panel |
| **ML** | **Mocked.** `backend/ml_mocks.py` returns realistic canned results. No real model exists yet |
| **Badge hardware** | **Not built.** The app has an on-screen badge simulator and a BLE client written to the spec, never tested against a real device |
| Audio source | The phone's microphone, in a rolling 15-second in-memory buffer |
| Image source | The phone's camera (one photo per check-in, optional) |

## 2. How the pieces connect

```
 Badge (BLE peripheral)          Phone app (Expo)                 Backend (FastAPI)              ML service (yours)
 ─────────────────────           ────────────────                 ─────────────────              ──────────────────
 button gesture  ──notify──▶  mobile/src/badge/ble.ts
                              → events.ts (same stream as
                                the on-screen simulator)
                              → badge/actions.ts routes it:
                                single → check-in
                                long   → quick log
                                double → text trusted contacts
                                triple → call 988 (5 s cancel)
 haptic pattern  ◀──write───  result vibration (1/2/3 pulses)

                              capture/audioBuffer.ts
                              (16 kHz mono PCM, RAM only)
                              → WAV, base64 ──POST /checkins/analyze──▶ ml_client.py ──POST /v1/analyze_audio──▶
                                                                                    ──POST /v1/analyze_context─▶ (only if speech)
                              camera JPEG ────POST /checkins/analyze──▶             ──POST /v1/analyze_vision──▶
                              quick-log WAV ──POST /journal/transcribe─▶            ──POST /v1/transcribe_reflection─▶
                              edited text ────POST /journal/extract───▶             ──POST /v1/extract_journal──▶
                                                         clinician dashboard ─GET─▶ ──POST /v1/get_insights──▶
```

The ML service never talks to the phone, the dashboard or the database. Only `backend/ml_client.py` calls it, and only with what that request needs.

### Check-in (single press)
1. Phone grabs the last 15 s of audio (or listens for the next 15 s if the rolling buffer is off) and sends it to `POST /checkins/analyze` ([checkins.py](../backend/app/routers/checkins.py)).
2. Backend calls `analyze_audio`. If speech was detected, it then calls `analyze_context` with the transcript.
3. The user can take one photo, which goes through the same route to `analyze_vision`.
4. The phone shows the results, vibrates, and offers a grounding exercise built from the vision `objects`.
5. Only a summary is saved: distress before/after, `speech_detected`, `source_label`, `own_voice`, `threat`, whether vision was confident. The transcript is end-to-end encrypted on the phone before saving. Audio and images are never stored.

### Quick log (long press)
1. Phone records up to 3 minutes and sends it to `POST /journal/transcribe` → `transcribe_reflection`.
2. The user can edit the text, then the phone sends it to `POST /journal/extract` → `extract_journal`.
3. If `risk_flag` is true, the app immediately opens a support screen with 988 and the trusted contacts.
4. The phone encrypts the text and saves it. The server only stores the ciphertext plus the extracted fields (`type`, `theme`, `distress`, `triggers`).

### Insights (clinician view)
Only if the patient turned on pattern analysis. [services/insights.py](../backend/app/services/insights.py) builds a 60-day structured summary (check-in ratings, entry fields, optional daily health metrics) and sends it to `get_insights`. No journal text, transcripts, names or contact details are sent.

## 3. How the app uses each ML field

What your outputs actually change on screen, so you know which fields matter most.

| Field | What the app does with it | Where |
|---|---|---|
| `audio.confidence` < 0.5, or `source_label == "unknown"` | Shows "Vera isn't sure about this one". That, or `threat == "unclear"`, also triggers the 3-pulse "look at the phone" vibration | `mobile/src/app/checkin.tsx` (`LOW_CONFIDENCE = 0.5`) |
| `audio.source_label` | Shown as a plain phrase ("a TV", "someone nearby"…), saved to the check-in, used in insights | `S.sources` in `mobile/src/copy/strings.ts` |
| `audio.own_voice` | Shows "This sounded like your own voice." and hides the context card | `checkin.tsx` |
| `context.threat` | `none` → calm card. `unclear` → says so honestly. `possible` → adds a support line | `checkin.tsx` |
| `context.directed_at_user` | One line: for you / for someone else / unclear | `checkin.tsx` |
| `context.neutral_reading` | Shown verbatim to the patient | `checkin.tsx` |
| `vision.confidence` < 0.5, or `models_agree == false` | Shows a "Not sure" label | `checkin.tsx` |
| `vision.objects` (confidence ≥ 0.6, not `person`) | Become the "find these things around you" grounding exercise | `checkin.tsx` |
| `extract.risk_flag` | Opens the support screen immediately | `mobile/src/app/quicklog.tsx`, `support.tsx` |
| `extract.theme`, `triggers` | Grouped and counted over time in the journal and dashboard, so keep the vocabulary stable | journal + dashboard charts |
| `insights.*` | The clinician dashboard's flags panel and charts | `dashboard/src/components/PatientView.tsx` |

Any non-200 response, timeout or schema mismatch counts as "unavailable": the app says "Vera couldn't check right now" and never shows partial output.

## 4. What has to hold, whatever you build

These are product and safety commitments, not implementation details. The rest of the system and the privacy claims in [PRIVACY.md](PRIVACY.md) depend on them.

1. **Don't store or log media or text.** Audio, images, transcripts and reflection text are processed, answered and discarded. No training on user data without a separate, explicit consent design.
2. **Report, don't judge.** Text shown to patients describes what was detected. It never says whether an experience was real, never diagnoses. See [LANGUAGE.md](LANGUAGE.md). The backend replaces failing text (`ml_client.language_ok`), but that's a backstop.
3. **Uncertainty is honest.** When unsure, say so (`"unclear"`, low confidence). Never guess a threat level.
4. **Risk detection prefers false positives.** A missed `risk_flag` is far worse than an extra support screen.
5. **The insights service only sees what it's sent.** No database access, no free text, no identities.
6. **Fail closed.** Bad output must be rejected, not partly shown.
7. **Badge audio, if added, stays in RAM.** Never written to flash.

## 5. Changing the ML contract

Everything else is yours to change: endpoints, fields, models, hosting, batching, streaming, moving inference onto the phone or badge. When you change the contract, update these together:

| File | What it holds |
|---|---|
| `backend/ml_client.py` | Pydantic models (the source of truth), the HTTP calls, the mock switch |
| `backend/ml_mocks.py` | Mock responses, including the low-confidence, unclear and risk cases. Keep mocks for every UI state, since the demo depends on them |
| `docs/ml_contract.schema.json` | Regenerate with `python ml_client.py --schema` from `backend/` |
| `docs/ML_CONTRACT.md` | Human-readable contract |
| `backend/tests/test_ml_client.py` | `test_real_mode_*` checks exactly what goes over the wire |
| `backend/app/routers/checkins.py`, `journal.py`, `clinician.py`, `services/insights.py` | The call sites |
| `mobile/src/api/types.ts` | The app's copy of the result types |
| `mobile/src/app/checkin.tsx`, `quicklog.tsx` | Where results are displayed and thresholds applied |
| `dashboard/src/lib/types.ts`, `components/PatientView.tsx` | Insights types and display |

Then run `pytest` in `backend/` and `npm run typecheck && npm run check:copy` in `mobile/`.

To point the backend at a real service, set this in `backend/.env` and restart:

```
USE_MOCK_ML=false
ML_BASE_URL=http://localhost:9000
ML_API_KEY=            # optional; sent as "Authorization: Bearer <key>"
ML_TIMEOUT_SECONDS=20
```

## 6. Changing the hardware interface

The badge is a BLE peripheral. The phone is the central. The firmware decides the gesture and sends one event per gesture. Full GATT layout, byte formats, haptic patterns and gesture timing are in [BADGE_BLE_SPEC.md](BADGE_BLE_SPEC.md).

| File | What it holds |
|---|---|
| `docs/BADGE_BLE_SPEC.md` | UUIDs, byte layouts, timing |
| `mobile/src/badge/ble.ts` | Scanning, connecting, decoding Button Events, writing haptics |
| `mobile/src/badge/events.ts` | Gesture codes and the press detector the simulator uses (match its timing) |
| `mobile/src/badge/actions.ts` | What each gesture does in the app |
| `mobile/src/badge/BadgeSimulator.tsx` | On-screen stand-in for the badge |

Open hardware questions the software side hasn't decided:
- **Badge mic (v2 in the spec).** Would move the 15-second buffer off the phone. 15 s of 16-bit PCM is about 480 KB over BLE, so compression (IMA-ADPCM or similar) matters. The phone side for receiving badge audio isn't written yet.
- **Badge camera.** The Status characteristic has a `has camera` flag, but nothing uses it. Images currently come from the phone.
- **On-badge inference.** Nothing assumes it can't happen. If some detection runs on the badge, define what it sends and the backend/app can take results instead of raw media.

## 7. Running it to test against

You only need the backend to test an ML service. From `backend/` (see the root README for full setup):

```bash
python3 -m venv .venv && source .venv/bin/activate && pip install -r requirements-dev.txt
cp .env.example .env   # fill JWT_SECRET and DATA_ENCRYPTION_KEY; DATABASE_URL=sqlite:///./vera-dev.db is fine
python -m scripts.seed_demo
uvicorn app.main:app --port 8000
```

Then call the same route the phone uses:

```bash
TOKEN=$(curl -s localhost:8000/auth/login -H 'content-type: application/json' \
  -d '{"email":"alex@demo.vera.test","password":"vera-demo-patient"}' | python3 -c 'import sys,json;print(json.load(sys.stdin)["token"])')
curl -s localhost:8000/checkins/analyze -H "authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -d "{\"audio_b64\":\"$(base64 -i sample.wav)\",\"audio_mime\":\"audio/wav\"}"
```

With `USE_MOCK_ML=true` that returns a mock result. With `false` it goes through your service. Interactive API docs are at <http://localhost:8000/docs>.

The full app (iOS simulator, dashboard) is in the root [README](../README.md). It isn't needed for ML work, but it's the best way to see how results feel to a patient.

## 8. Further reading

- [ML_CONTRACT.md](ML_CONTRACT.md): current request/response JSON for all six endpoints
- [BADGE_BLE_SPEC.md](BADGE_BLE_SPEC.md): current badge interface
- [PRIVACY.md](PRIVACY.md): what's encrypted and where protection stops
- [DECISIONS.md](DECISIONS.md): why things are the way they are (D5–D10 are the ML- and capture-related ones)
- [LANGUAGE.md](LANGUAGE.md): the language rule for anything shown to patients
