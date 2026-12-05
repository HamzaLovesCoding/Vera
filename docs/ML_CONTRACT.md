# ML contract

This is the agreement between the Vera backend and the ML service. Build your service to this and Vera will work with it by changing one setting:

```
USE_MOCK_ML=false
ML_BASE_URL=http://<your-service>:9000
ML_API_KEY=<optional shared secret>
```

The backend side lives in **`backend/ml_client.py`**. Its pydantic models are the source of truth; the exact JSON Schemas are exported to [`ml_contract.schema.json`](ml_contract.schema.json) (regenerate with `python ml_client.py --schema`). If your response doesn't match, `ml_client` raises `MLUnavailable` and the app shows "Vera couldn't check right now". It never shows half-parsed output.

## General rules

| | |
|---|---|
| Transport | `POST`, JSON body, JSON response, HTTP 200 on success |
| Auth | If `ML_API_KEY` is set, every request has `Authorization: Bearer <key>` |
| Media | Audio and images are **standard base64** (with `+/=`) in the JSON body |
| Timeout | Backend waits `ML_TIMEOUT_SECONDS` (default 20) |
| Errors | Any non-200, timeout or schema mismatch = "unavailable". No partial results. |
| Confidence | Always 0.0–1.0 |
| Storage | **Do not store or log** audio, images, transcripts or text. Process, respond, discard. |
| Language | Free-text fields are shown to patients. Describe what was detected; never judge whether an experience was real, never diagnose. See [LANGUAGE.md](LANGUAGE.md). The backend replaces any text that fails the check, but please don't rely on that. |

Audio arrives as 16 kHz mono 16-bit PCM WAV (`audio/wav`) from the phone. The badge may later send other formats; always read `mime_type`.

---

## 1. `POST /v1/analyze_audio`

The last ~15 seconds of audio around the user during a check-in.

Request
```json
{ "audio_b64": "UklGRi...", "mime_type": "audio/wav" }
```

Response
```json
{
  "speech_detected": true,
  "transcript": "Do you want to grab lunch after this?",
  "source_label": "person_nearby",
  "own_voice": false,
  "confidence": 0.84
}
```

| Field | Type | Notes |
|---|---|---|
| `speech_detected` | bool | |
| `transcript` | string | **Exact words.** `""` when no speech. Use `[inaudible]` for gaps; don't fill them in. |
| `source_label` | enum | `none`, `tv`, `phone_speaker`, `radio_music`, `person_nearby`, `next_room`, `user`, `unknown` |
| `own_voice` | bool | The wearer's own voice. If true, `source_label` should be `user`. |
| `confidence` | float | Below 0.5 the app shows "Vera isn't sure about this one." |

## 2. `POST /v1/analyze_context`

Only called when speech was detected. Gives a neutral reading of the words.

Request
```json
{ "transcript": "Do you want to grab lunch after this?" }
```

Response
```json
{
  "neutral_reading": "This was said to someone else, about lunch. No threat detected.",
  "directed_at_user": "no",
  "threat": "none",
  "confidence": 0.86
}
```

| Field | Type | Notes |
|---|---|---|
| `neutral_reading` | string | 1–2 calm sentences about what the words were and who they seem to be for. |
| `directed_at_user` | `"yes"` \| `"no"` \| `"unclear"` | |
| `threat` | `"none"` \| `"unclear"` \| `"possible"` | **If you're not sure, return `"unclear"`. Never guess.** The app shows "Unclear" honestly. |
| `confidence` | float | |

## 3. `POST /v1/analyze_vision`

One camera frame from the check-in.

Request
```json
{ "image_b64": "/9j/4AAQ...", "mime_type": "image/jpeg" }
```

Response
```json
{
  "description": "A living room with a grey couch, a lamp that's switched on, and a window. No people in view.",
  "objects": [{ "label": "couch", "confidence": 0.95 }, { "label": "lamp", "confidence": 0.91 }],
  "confidence": 0.9,
  "models_agree": true
}
```

| Field | Type | Notes |
|---|---|---|
| `description` | string | Plain description. Say whether people are in view. |
| `objects` | `[{label, confidence}]` | Simple nouns. The grounding exercise uses labels with confidence ≥ 0.6 (and skips `person`). |
| `confidence` | float | Below 0.5 the app shows a visible **"Not sure"** label. |
| `models_agree` | bool | If you run an ensemble: did the models agree? `false` also shows "Not sure". |

## 4. `POST /v1/transcribe_reflection`

A Quick log voice reflection (up to ~3 minutes).

Request
```json
{ "audio_b64": "UklGRi...", "mime_type": "audio/wav" }
```

Response
```json
{ "text": "The voice was back this evening, more inside my head this time..." }
```

## 5. `POST /v1/extract_journal`

Structured fields from a reflection's text (the user may have edited the transcript first).

Request
```json
{ "text": "At work two people were laughing near the printer and I was sure it was about me..." }
```

Response
```json
{
  "type": "misreading",
  "theme": "feeling watched or talked about",
  "distress": 4,
  "triggers": ["work stress", "feeling watched"],
  "risk_flag": false
}
```

| Field | Type | Notes |
|---|---|---|
| `type` | `voice` \| `vision` \| `misreading` \| `other` | `misreading` = misreading what someone said or meant |
| `theme` | string | Short phrase, lowercase, reused across entries so trends group well. Keep a stable vocabulary (`commanding voice`, `commenting voice`, `hearing my name`, `feeling watched or talked about`...): the patient app and dashboard track how theme counts change over time, which only works if the same experience gets the same label. |
| `distress` | int 1–5 | A suggestion; the user's own rating overrides it |
| `triggers` | string[] | Short, reusable labels (`poor sleep`, `crowded place`, `work stress`...) |
| `risk_flag` | bool | **True if the text suggests risk of self-harm or suicide.** The app immediately shows a calm screen with 988 and the trusted contact. Prefer false positives over false negatives. Never diagnose. |

## 6. `POST /v1/get_insights`

Patterns for the clinician's "flags to discuss at next appointment" panel. **Only called if the patient turned on pattern analysis.**

Your service has no database access. You get exactly the structured data below and nothing else: no journal text, no transcripts, no names or contact details.

Request
```json
{
  "patient_id": "5b337b95-...",
  "data": {
    "window_days": 60,
    "checkins": [
      { "at": "2026-11-20T21:04:00Z", "distress_before": 4, "distress_after": 2, "speech_detected": true, "source_label": "tv" }
    ],
    "entries": [
      { "at": "2026-11-20T20:55:00Z", "type": "voice", "theme": "hearing my name", "distress": 4, "triggers": ["poor sleep"] }
    ],
    "health": [
      { "day": "2026-11-20", "sleep_hours": 5.2, "resting_hr": 69, "hrv_ms": 38, "steps": 4200 }
    ]
  }
}
```
`health` is empty unless the patient also turned on health sharing. Any health field can be `null`.

Response
```json
{
  "baseline_flags": [
    { "title": "More logged episodes after short sleep",
      "detail": "On days after less than 6 hours of sleep (25 days), an average of 1.3 episodes were logged, compared with 0.6 on other days." }
  ],
  "top_triggers": [{ "trigger": "poor sleep", "count": 32 }],
  "distress_change": -1.2,
  "generated_at": "2026-11-26T20:21:47Z"
}
```

| Field | Notes |
|---|---|
| `baseline_flags` | Conversation prompts, phrased as observations about the data. Not diagnoses, not risk scores. Expected to include theme shifts when one theme's share grows clearly, e.g. `Shift toward "commanding voice" reflections` (the mock flags a theme whose share of the last 3 weeks rose by 15+ points). |
| `top_triggers` | Most common first |
| `distress_change` | Mean of (after − before) across rated check-ins. Negative = distress went down. `null` if none. |
| `generated_at` | ISO 8601 |

---

## Testing your service against the backend

1. Run your service on port 9000.
2. In `backend/.env`: `USE_MOCK_ML=false`, `ML_BASE_URL=http://localhost:9000`.
3. Restart the backend and do a check-in from the app.
4. `backend/tests/test_ml_client.py` shows exactly what the backend sends (look at `test_real_mode_*`).

The mocks in `backend/ml_mocks.py` are a good reference for realistic outputs, including the low-confidence, "unclear" and risk cases.
