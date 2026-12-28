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
| Storage | **Do not store or log** audio, images, transcripts or text. Process, respond, discard. Per-patient state (the coping coach's model, the voiceprint) is kept by Vera, encrypted, and sent with each call that needs it; the service returns any update and keeps nothing. |
| Language | Free-text fields are shown to patients. Describe what was detected; never judge whether an experience was real, never diagnose. See [LANGUAGE.md](LANGUAGE.md). The backend replaces any text that fails the check, but please don't rely on that. |

Audio arrives as 16 kHz mono 16-bit PCM WAV (`audio/wav`), from the phone or, when one is connected, the badge's own microphone (the phone fetches it over Wi-Fi and forwards it unchanged). Always read `mime_type`.

---

## 1. `POST /v1/analyze_audio`

The last ~15 seconds of audio around the user during a check-in.

Request
```json
{ "audio_b64": "UklGRi...", "mime_type": "audio/wav", "voiceprint": [0.031, -0.112, "…192 numbers"] }
```
`voiceprint` is only present when the patient did "Teach Vera my voice" (see `enroll_voice`). Use it to set `own_voice`; never store it.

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

> The app now runs a copy of these rules on the phone so the text never leaves it unencrypted (DECISIONS.md D37), and no longer calls this endpoint. It stays in the contract for the backend route and tests. Rule changes need the same change in `mobile/src/journal/extract.ts`.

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
| `theme` | string | Short phrase, lowercase, reused across entries so trends group well. Keep a stable vocabulary (`commanding voice`, `commenting voice`, `hearing my name`, `feeling watched or talked about`...): the dashboard tracks how theme counts change over time, which only works if the same experience gets the same label. |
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
    ],
    "coping": [
      { "at": "2026-11-20T21:05:00Z", "strategy": "hum", "rating": "a_little", "hour": 21, "people_nearby": false }
    ]
  }
}
```
`health` is empty unless the patient also turned on health sharing. Any health field can be `null`. `sleep_hours` is the night that ended on `day`. Every `at` has an offset: the patient's own when their phone has sent it, otherwise UTC, so match `at` to `day` by its date as written, without converting to UTC first. `coping` has one item per coping idea the coach suggested at a check-in; `rating` is `null` if the patient didn't try it or didn't answer.

Response
```json
{
  "baseline_flags": [
    { "title": "More logged episodes after short sleep",
      "detail": "On days after less than 6 hours of sleep (25 days), an average of 1.3 episodes were logged, compared with 0.6 on other days." }
  ],
  "top_triggers": [{ "trigger": "poor sleep", "count": 32 }],
  "distress_change": -1.2,
  "coping": [{ "strategy": "hum", "suggested": 9, "rated": 6, "help_rate": 0.67 }],
  "early_signs": {
    "status": "one_change", "recent_days": 14, "usual_days": 45,
    "signals": [{ "key": "sleep_hours", "area": "sleep", "recent": 5.7, "usual": 7.6, "n_recent": 14, "n_usual": 45, "changed": true }]
  },
  "generated_at": "2026-11-26T20:21:47Z"
}
```

| Field | Notes |
|---|---|
| `baseline_flags` | Conversation prompts, phrased as observations about the data. Not diagnoses, not risk scores. Expected to include theme shifts when one theme's share grows clearly, e.g. `Shift toward "commanding voice" reflections` (the mock flags a theme whose share of the last 3 weeks rose by 15+ points). |
| `top_triggers` | Most common first |
| `distress_change` | Mean of (after − before) across rated check-ins. Negative = distress went down. `null` if none. |
| `coping` | Optional. Per strategy: times suggested, times rated, and the mean rating (helped 1, a little 0.5, no 0), `null` if never rated. Shown on the dashboard as "What helped". Situation patterns ("humming helped more in the evening") go in `baseline_flags`. |
| `early_signs` | Optional. The last 14 full days next to the patient's own earlier days, shown as "Changes from their usual". **Not a relapse prediction and never a probability** (DECISIONS D56). `status` counts areas, not signals: `usual`, `one_change`, `several_changes` (2 or more), or `not_enough_data`. `experiences` is per day; `night` and `theme` are shares from 0 to 1; `label` names the theme. |
| `generated_at` | ISO 8601 |

## 7. `POST /v1/suggest_coping`

After a check-in's results, pick **one** coping idea from the patient's approved list. A contextual bandit that learns per patient from "Did that help?".

The service keeps no state: `model` is the patient's model from the last call (`null` the first time). Vera stores it encrypted and sends it back.

Request
```json
{
  "model": null,
  "approved": ["breathe_more", "hum", "grounding"],
  "context": { "hour": 21, "at_home": null, "sleep_hours": 5.5, "people_nearby": false, "others_talking": false,
               "noisy": null, "earbuds": true, "check_shown": true }
}
```
`approved: null` means every strategy is approved. Unknown context values are `null`, never guessed.

Response
```json
{ "strategy": "hum", "propensity": 0.412, "x": [1, 0, 1, 0, 0, 1, 0, 0, 0], "model": { "…": "…" },
  "breathing": { "inhale_ms": 4000, "exhale_ms": 6000, "cycles": 6 } }
```

| Field | Notes |
|---|---|
| `strategy` | One of `breathe_more`, `hum`, `grounding`, `music`, `reach_out`, `postpone`, `check_reminder`, or `null` when nothing approved fits right now. The app has the wording for each id; an unknown id is treated as `null`. |
| `propensity` | Probability the policy picked this strategy. Kept for off-policy evaluation. |
| `x` | The feature vector the choice was made on. Sent back unchanged with the rating. |
| `model` | The patient's updated model. Vera saves it. |
| `breathing` | The paced-breathing rhythm for the screen and the badge motor. |

When a strategy can be used: `music` needs `earbuds: true`; `reach_out` and `postpone` only 7:00–22:00; `check_reminder` only when `people_nearby` **and** `others_talking` are both `false` (unknown doesn't count).

## 8. `POST /v1/rate_coping`

The patient's answer to "Did that help?".

Request
```json
{ "model": { "…": "…" }, "strategy": "hum", "x": [1, 0, 1, 0, 0, 1, 0, 0, 0], "rating": "helped" }
```
`rating` is `helped`, `a_little` or `no`. Response: `{ "model": { … } }`, which Vera saves. 422 if the strategy isn't in the model or `x` has the wrong length.

## 9. `POST /v1/enroll_voice`

"Teach Vera my voice": about 12 s of the patient reading aloud becomes a voiceprint.

Request: `{ "audio_b64": "UklGRi...", "mime_type": "audio/wav" }`

Response
```json
{ "voiceprint": [0.031, -0.112, "…192 numbers"], "windows": 4, "consistency": 0.78 }
```
422 if there are under 8 s of audio. `consistency` is the lowest agreement between 3-second windows; low values usually mean noise or another voice, and the app suggests recording again. The service must not keep the audio or the voiceprint.

---

## Testing your service against the backend

1. Run your service on port 9000.
2. In `backend/.env`: `USE_MOCK_ML=false`, `ML_BASE_URL=http://localhost:9000`.
3. Restart the backend and do a check-in from the app.
4. `backend/tests/test_ml_client.py` shows exactly what the backend sends (look at `test_real_mode_*`).

The mocks in `backend/ml_mocks.py` are a good reference for realistic outputs, including the low-confidence, "unclear" and risk cases.
