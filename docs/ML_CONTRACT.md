# Vera ML contract

This is the interface between the Vera backend and the machine-learning service. The backend
never talks to a model directly: every call goes through `backend/ml_client.py`, which has
six functions. Each one either returns a realistic **mock** result (`USE_MOCK_ML=true`, the
default) or makes **one HTTP call** to the ML service at `ML_BASE_URL` (`USE_MOCK_ML=false`)
and checks the answer against the schemas below.

`backend/ml_stub_server.py` is a working example of the service: it serves the same mocks
over HTTP with exactly these routes and shapes. Start the real service from it: keep the
routes, field names and response shapes, and replace each `run_mock(...)` call with a model.

## Contents

1. [Endpoints at a glance](#1-endpoints-at-a-glance)
2. [General rules](#2-general-rules)
3. [Audio and image formats](#3-audio-and-image-formats)
4. [Each endpoint: request and response JSON Schemas](#4-each-endpoint)
5. [The insights history payload](#5-the-insights-history-payload)
6. [Timeouts and errors](#6-timeouts-and-errors)
7. [Meaning of the fields, and the language rule](#7-meaning-of-the-fields-and-the-language-rule)
8. [Privacy rules for the ML service](#8-privacy-rules-for-the-ml-service)
9. [Mock mode and demo scenarios](#9-mock-mode-and-demo-scenarios)
10. [Testing the HTTP path with the stub server](#10-testing-the-http-path-with-the-stub-server)

## 1. Endpoints at a glance

| `ml_client` function | HTTP call | Request | Response | Read timeout |
|---|---|---|---|---|
| `analyze_audio(audio)` | `POST /v1/analyze/audio` | multipart, file field **`audio`** | `AudioResult` | 20 s |
| `analyze_context(transcript)` | `POST /v1/analyze/context` | JSON `{"transcript": ...}` | `ContextResult` | 10 s |
| `analyze_vision(image)` | `POST /v1/analyze/vision` | multipart, file field **`image`** | `VisionResult` | 15 s |
| `transcribe_reflection(audio)` | `POST /v1/reflections/transcribe` | multipart, file field **`audio`** | `{"text": ...}` | 30 s |
| `extract_journal(text)` | `POST /v1/journal/extract` | JSON `{"text": ...}` | `JournalExtraction` | 10 s |
| `get_insights(patient_id, history)` | `POST /v1/insights` | JSON `{"patient_id": ..., "history": {...}}` | `Insights` | 30 s |
| `health_check()` | `GET /v1/health` | none | any JSON, HTTP 200 | 5 s |

Paths are appended to `ML_BASE_URL` (default `http://localhost:8001`; a trailing slash is fine).
The connect timeout is 3 s for every call.

When the backend calls them:

* **Check-in** (`POST /api/v1/checkins/analyze`): `analyze_audio` always; then
  `analyze_context(audio.transcript)` only if `speech_detected` is true **and** `own_voice` is
  not true; then `analyze_vision` only if the app sent a photo. The calls run one after another.
* **Quick log**: `transcribe_reflection` (`POST /api/v1/reflections/transcribe`), then the app
  shows the text, and `extract_journal` (`POST /api/v1/reflections/extract`) with the text the
  user confirmed or edited.
* **Insights** (`GET /api/v1/insights` and the clinician's `GET /api/v1/clinician/patients/{id}/insights`):
  `get_insights`, **only if the patient turned analysis on**. Otherwise the API answers
  `{"disabled": true}` and the ML service is not called at all.

## 2. General rules

* Every call is an HTTP `POST` (except the health check) and every answer is a JSON object
  (`Content-Type: application/json`, UTF-8) with HTTP 200.
* Request headers sent by the backend:
  * `Accept: application/json`
  * `User-Agent: vera-backend-ml-client/1`
  * `Authorization: Bearer <ML_API_KEY>`, only when `ML_API_KEY` is set. The service should
    reject other requests with 401 if it is reachable by anything but the backend.
  * `X-Mock-Scenario: <name>`, only when a demo forced a mock scenario (section 9). The stub
    honors it; **a real service must ignore it**.
* **Extra fields** in a response are ignored, so the service can add fields without breaking
  anything. **Missing or wrong-typed fields are an error** (section 6). Nullable fields must be
  present with `null`; don't leave them out.
* Numbers: `confidence` values are floats from 0 to 1. Distress is an integer from 1 to 5.
* Times are ISO 8601 with an offset or `Z` (e.g. `2026-11-26T18:04:11Z`).
* The calls are stateless. Nothing needs to be kept between calls.

## 3. Audio and image formats

The backend has already checked the bytes (by their magic numbers) before calling the service,
so the declared part type below can be trusted. Each upload is a `multipart/form-data` body
with **one** file part:

| Upload | Field name | Part filename | Part `Content-Type` | Limits |
|---|---|---|---|---|
| Check-in audio | `audio` | `checkin.wav` / `checkin.m4a` / `checkin.webm` | `audio/wav`, `audio/mp4` or `audio/webm` | the last ~15 s before the badge press; at most 12 MB |
| Check-in photo (optional) | `image` | `frame.jpg` / `frame.png` | `image/jpeg` or `image/png` | one frame; at most 8 MB |
| Reflection audio | `audio` | `reflection.wav` / `.m4a` / `.webm` | `audio/wav`, `audio/mp4` or `audio/webm` | a spoken note (usually under 3 minutes); at most 12 MB |

* **WAV** (`RIFF....WAVE`): PCM; any sample rate (16 kHz mono is plenty for speech).
* **M4A** (`....ftyp`): AAC in an MP4 container. This is what iOS records by default
  (`audio/mp4`).
* **WebM** (`1A 45 DF A3`): usually Opus. Browsers record this (Expo web).
* **JPEG** (`FF D8 FF`) or **PNG** (`89 50 4E 47 0D 0A 1A 0A`).

The service should answer **415** for a format it can't read and **413** for something too
large. The size limits are the backend's `MAX_AUDIO_BYTES` / `MAX_IMAGE_BYTES` settings.

## 4. Each endpoint

The schemas are JSON Schema (2020-12). They are generated from the Pydantic models in
`backend/ml_client.py` (`AudioResult`, `ContextResult`, ...), which are the source of truth.

### 4.1 `POST /v1/analyze/audio` → `AudioResult`

What was heard in the last ~15 s, who it probably came from, and the exact words.

```json
{
  "type": "object",
  "required": ["speech_detected", "transcript", "source_label", "own_voice", "confidence"],
  "properties": {
    "speech_detected": {"type": "boolean"},
    "transcript": {"type": ["string", "null"], "description": "Exact words heard; null when no speech was detected"},
    "source_label": {
      "enum": ["tv", "phone_speaker", "next_room", "person_nearby", "radio_music", "unknown", null],
      "description": "Likely source; null when no speech, or when it was the wearer's own voice"
    },
    "own_voice": {"type": ["boolean", "null"], "description": "True if it was the wearer's own voice; null when no speech"},
    "confidence": {"type": "number", "minimum": 0, "maximum": 1}
  }
}
```

Examples:

```json
{"speech_detected": true, "transcript": "Tomorrow looks cloudy in the morning, with light rain moving in after two and highs near sixty-two.", "source_label": "tv", "own_voice": false, "confidence": 0.89}
{"speech_detected": false, "transcript": null, "source_label": null, "own_voice": null, "confidence": 0.93}
{"speech_detected": true, "transcript": "Okay, I'm going to call the pharmacy now.", "source_label": null, "own_voice": true, "confidence": 0.9}
```

### 4.2 `POST /v1/analyze/context` → `ContextResult`

Request:

```json
{"type": "object", "required": ["transcript"], "properties": {"transcript": {"type": "string", "maxLength": 5000}}}
```

Response: a neutral reading of the words — who they seem to be said to, and whether they sound
threatening.

```json
{
  "type": "object",
  "required": ["neutral_reading", "directed_at_user", "threat", "confidence"],
  "properties": {
    "neutral_reading": {"type": "string", "minLength": 1, "maxLength": 400},
    "directed_at_user": {"type": "boolean"},
    "threat": {"enum": ["none", "unclear", "possible"]},
    "confidence": {"type": "number", "minimum": 0, "maximum": 1}
  }
}
```

Example:

```json
{"neutral_reading": "This seemed to be said to you, asking you to move out of a doorway. The tone may have been sharp, so it's marked as a possible threat.", "directed_at_user": true, "threat": "possible", "confidence": 0.71}
```

### 4.3 `POST /v1/analyze/vision` → `VisionResult`

One camera frame, used for the 5-4-3-2-1 grounding step ("name five things you can see").

```json
{
  "type": "object",
  "required": ["description", "objects", "confidence", "models_agree"],
  "properties": {
    "description": {"type": "string", "minLength": 1, "maxLength": 400},
    "objects": {"type": "array", "items": {"type": "string"}, "maxItems": 30},
    "confidence": {"type": "number", "minimum": 0, "maximum": 1},
    "models_agree": {"type": "boolean", "description": "Whether two independent vision models gave the same reading"}
  }
}
```

Example:

```json
{"description": "A kitchen counter with a kettle, a fruit bowl and a calendar on the wall.", "objects": ["kettle", "fruit bowl", "calendar", "cutting board", "toaster", "window"], "confidence": 0.88, "models_agree": true}
```

### 4.4 `POST /v1/reflections/transcribe` → `{text}`

```json
{"type": "object", "required": ["text"], "properties": {"text": {"type": "string", "maxLength": 20000}}}
```

An empty string is allowed (nothing was said). The backend returns the text to the app and
does not keep it; the app encrypts it end to end before saving.

### 4.5 `POST /v1/journal/extract` → `JournalExtraction`

Request:

```json
{"type": "object", "required": ["text"], "properties": {"text": {"type": "string", "minLength": 1, "maxLength": 20000}}}
```

Response:

```json
{
  "type": "object",
  "required": ["type", "theme", "distress", "triggers", "risk_flag"],
  "properties": {
    "type": {"enum": ["voice", "vision", "misreading", "other"]},
    "theme": {"type": "string", "minLength": 1, "maxLength": 80, "description": "A short plain-words label, e.g. \"hearing my name\""},
    "distress": {"type": "integer", "minimum": 1, "maximum": 5},
    "triggers": {"type": "array", "items": {"type": "string", "minLength": 1, "maxLength": 60}, "maxItems": 20},
    "risk_flag": {"type": "boolean"}
  }
}
```

Example:

```json
{"type": "voice", "theme": "crowds", "distress": 4, "triggers": ["crowded places", "loud noise"], "risk_flag": false}
```

Use these trigger names when they fit, so charts group them: `crowded places`, `loud noise`,
`short sleep`, `public transit`, `work stress`, `conflict`, `walking alone at night`,
`being alone at night`, `caffeine`, `social media`, `family stress`, `skipped medication`.
Other short lower-case labels are allowed.

### 4.6 `POST /v1/insights` → `Insights`

Request: `{"patient_id": "<pseudonymous reference>", "history": {...}}` — the history is in
section 5. `patient_id` is **not** the database id: it is a keyed hash
(HMAC-SHA256 with a key derived from `DATA_ENCRYPTION_KEY`, first 32 hex characters), stable
per patient, that the service can't turn back into a person.

```json
{
  "type": "object",
  "required": ["patient_id", "history"],
  "properties": {
    "patient_id": {"type": "string", "pattern": "^[0-9a-f]{32}$"},
    "history": {"$ref": "#history"}
  }
}
```

Response:

```json
{
  "type": "object",
  "required": ["baseline_flags", "top_triggers", "distress_change", "generated_at"],
  "properties": {
    "baseline_flags": {"type": "array", "items": {"type": "string"}, "maxItems": 20,
                       "description": "Plain-language observations for the clinician's 'flags to discuss' panel"},
    "top_triggers": {"type": "array", "items": {"type": "string"}, "maxItems": 20},
    "distress_change": {"type": ["number", "null"],
                        "description": "Average (after - before) distress across check-ins; negative = distress went down; null if no pairs"},
    "generated_at": {"type": "string", "format": "date-time"}
  }
}
```

Example:

```json
{
  "baseline_flags": [
    "Distress went down by 1.8 points on average when the grounding exercise was completed, versus 0.2 without it (34 vs 21 check-ins).",
    "Check-ins and reflections were about 5.8x as frequent on days after under 6 hours of sleep (22 of 60 nights were under 6 hours).",
    "1 reflection in this period included a safety flag. Consider discussing at the next appointment."
  ],
  "top_triggers": ["short sleep", "work stress", "caffeine"],
  "distress_change": -1.15,
  "generated_at": "2026-11-26T18:04:11Z"
}
```

### 4.7 `GET /v1/health`

HTTP 200 with any JSON body (the stub returns `{"status": "ok", "kind": "stub"}`) when the
service is ready. Anything else counts as down.

## 5. The insights history payload

`history` is the patient's **decrypted structured data** for the last 90 days. It never
contains free text: reflection text and saved transcripts are end-to-end encrypted and the
server can't read them. Health days are included **only** when the patient turned health
sharing on (otherwise the list is empty).

```json
{
  "$id": "#history",
  "type": "object",
  "required": ["patient_ref", "timezone", "window", "checkins", "reflections", "health_days"],
  "properties": {
    "patient_ref": {"type": "string", "description": "Same value as patient_id"},
    "timezone": {"type": "string", "description": "IANA zone used for local_date, e.g. America/Los_Angeles"},
    "window": {
      "type": "object", "required": ["from", "to", "days"],
      "properties": {"from": {"type": "string", "format": "date"}, "to": {"type": "string", "format": "date"},
                     "days": {"type": "integer"}}
    },
    "checkins": {"type": "array", "items": {
      "type": "object",
      "properties": {
        "started_at": {"type": "string", "format": "date-time"},
        "local_date": {"type": "string", "format": "date"},
        "source": {"enum": ["badge", "simulator", "app"]},
        "distress_before": {"type": ["integer", "null"], "minimum": 1, "maximum": 5},
        "distress_after": {"type": ["integer", "null"], "minimum": 1, "maximum": 5},
        "speech_detected": {"type": "boolean"},
        "source_label": {"enum": ["tv", "phone_speaker", "next_room", "person_nearby", "radio_music", "unknown", null]},
        "own_voice": {"type": ["boolean", "null"]},
        "threat": {"enum": ["none", "unclear", "possible", null]},
        "directed_at_user": {"type": ["boolean", "null"]},
        "audio_confidence": {"type": "number"},
        "vision_confidence": {"type": ["number", "null"]},
        "vision_models_agree": {"type": ["boolean", "null"]},
        "grounding_completed": {"type": "boolean"}
      }
    }},
    "reflections": {"type": "array", "items": {
      "type": "object",
      "properties": {
        "recorded_at": {"type": "string", "format": "date-time"},
        "local_date": {"type": "string", "format": "date"},
        "type": {"enum": ["voice", "vision", "misreading", "other"]},
        "theme": {"type": "string"},
        "distress_before": {"type": ["integer", "null"]},
        "distress_after": {"type": ["integer", "null"]},
        "extracted_distress": {"type": ["integer", "null"]},
        "triggers": {"type": "array", "items": {"type": "string"}},
        "voice_location": {"enum": ["outside", "inside", "unsure", null]},
        "risk_flag": {"type": "boolean"}
      }
    }},
    "health_days": {"type": "array", "items": {
      "type": "object",
      "properties": {
        "date": {"type": "string", "format": "date", "description": "The day you woke up; sleep_minutes is the night before"},
        "sleep_minutes": {"type": ["integer", "null"]},
        "resting_hr": {"type": ["number", "null"]},
        "hrv_ms": {"type": ["number", "null"]},
        "steps": {"type": ["integer", "null"]}
      }
    }}
  }
}
```

Lists are oldest first. A seeded 60-day history (about 60 check-ins, 50 reflections, 60 health days) is about 40 KB of JSON.

## 6. Timeouts and errors

Timeouts (seconds): connect **3** for every call; read **20** audio, **10** context,
**15** vision, **30** transcribe, **10** extract, **30** insights. `ML_TIMEOUT_SECONDS`, if
set, replaces every read timeout. A check-in runs up to three calls in a row, so aim for well
under 2 s each; people are waiting on a calm answer.

The backend does **not** retry. What it does with each failure:

| What happened | `ml_client` raises | The API answers |
|---|---|---|
| no answer within the timeout | `MLTimeoutError` (a kind of `MLUnavailableError`) | **503** "The analysis service isn't available right now. Please try again in a moment." |
| can't connect (DNS, refused, TLS...) | `MLUnavailableError` | **503** (same message) |
| HTTP 5xx | `MLUnavailableError` | **503** (same message) |
| HTTP 4xx | `MLBadResponseError` | **502** "The analysis service sent back something unexpected. Please try again." |
| 200 but not JSON | `MLBadResponseError` | **502** (same message) |
| 200 but JSON that doesn't match section 4 | `MLBadResponseError` (the message names the bad fields and this file) | **502** (same message) |
| unknown mock scenario name | `UnknownScenarioError` (before any HTTP call) | **422** with a pointer to `GET /api/v1/ml/scenarios` |

The service should use **4xx** for a request it can't handle (400 bad request, 401 bad key,
413 too large, 415 unsupported format, 422 invalid body) and **5xx** (ideally 503) when it is
overloaded or a model failed. Error bodies can be anything; the backend logs only the status
code and the function name, never a body. The app shows a calm message and offers to try
again; nothing about the failure reaches the person's data.

## 7. Meaning of the fields, and the language rule

* **The service reports what the sensors picked up. It never judges the person's experience.**
  Text it generates (`neutral_reading`, `description`, `theme`, `baseline_flags`) is shown to
  patients and clinicians and must follow the rule in docs/ARCHITECTURE.md: never say or
  imply an experience "isn't real", "wasn't real", is "imagined", a "hallucination" or a
  "delusion", that "nothing is there" or "no one said anything", and never diagnose. Banned
  substrings (case-insensitive): `not real`, `isn't real`, `wasn't real`, `aren't real`,
  `imagin`, `hallucinat`, `delusion`, `psychotic`, `crazy`, `nothing there`, `no one said`,
  `nobody said`, `you're fine`, `calm down`, `diagnos` (except in "does not diagnose").
  Good: "The mic didn't pick up speech nearby." "This came from a TV weather report."
* `confidence` is the service's own confidence in that result. **The apps show a visible
  "not sure" state below 0.6** (`ml_client.LOW_CONFIDENCE`), so calibrate it honestly.
* `speech_detected: false` ⇒ `transcript`, `source_label` and `own_voice` are `null`.
  `own_voice: true` ⇒ `source_label` is `null` and the context check is skipped.
* `source_label`: `tv`, `phone_speaker` (speakerphone, video call, voice message), `next_room`
  (through a wall or door), `person_nearby` (someone in the same space), `radio_music`
  (radio, podcast, song lyrics), `unknown` (speech, source unclear).
* `threat`: `none` (ordinary speech), `unclear` (too little to tell, e.g. partial words),
  `possible` (threatening words or a hostile tone, including from a TV show).
  `directed_at_user` is whether the words seem addressed to the wearer.
* `models_agree`: whether two independent vision models produced the same reading. When it is
  false the apps say the photo check wasn't sure.
* `risk_flag`: true when the text suggests a risk of self-harm or suicide. It is surfaced to the
  patient right away (with the 988 option) and marked for the clinician to **discuss at the
  next appointment**. It is not emergency monitoring and nobody is alerted.
* `baseline_flags`: short observations comparing the patient to their own baseline, for the
  clinician's "flags to discuss" list. They are not alerts and not a diagnosis.

## 8. Privacy rules for the ML service

* Process uploads **in memory only**. Never write raw audio or images to disk (no temp files,
  caches or debug dumps), never log them, never keep them after the response. Starlette moves
  uploads over 1 MB to a temporary file by default; the stub raises that limit and refuses
  bodies over 25 MB, so nothing spills to disk.
* Never log transcripts, reflection text or history payloads. Log only timing, status codes
  and sizes.
* Don't use requests for training or evaluation, and don't send them to third parties.
* Accept only the backend: check `ML_API_KEY` and keep the service off the public internet
  (TLS in production).
* `patient_id` is pseudonymous; don't try to link it to a person.

## 9. Mock mode and demo scenarios

With `USE_MOCK_ML=true` (the default) `ml_client` returns built-in results and never opens a
network connection. Random results are varied on purpose (every UI state shows up); set
`MOCK_ML_SEED` (any string) to make the sequence repeat, e.g. in tests and recorded demos.

A demo can **force** a scenario. The name can be sent as:

* a `mock_scenario` multipart form field (check-in analyze, reflection transcribe),
* a `?mock_scenario=` query parameter (any ML-backed route),
* an `X-Mock-Scenario` request header (any ML-backed route),
* a `mock_scenario` JSON field (only `POST /api/v1/reflections/extract`).

Forcing works only while `ALLOW_MOCK_SCENARIO=true` (the default; set it to false in anything
but a demo). With `USE_MOCK_ML=false`, a valid name is forwarded to the service in the
`X-Mock-Scenario` header (the stub honors it, a real service ignores it). Unknown names are
refused with 422 in both modes. `GET /api/v1/ml/scenarios` lists them all.

**Check-in scenarios** (audio + context + vision together):

| Name | What the person sees |
|---|---|
| `quiet_room` | No speech picked up; clear view of a living room (grounding has 7 objects). |
| `tv_weather` | TV weather report; not directed at you; no threat. |
| `tv_tense` | Tense line from a TV show; threat=possible; not directed at you. |
| `phone_speaker` | Someone on a phone speaker; no threat. |
| `next_room` | Voice from the next room asking about keys; no threat. |
| `next_room_unclear` | Partial words from the next room; threat=unclear. |
| `person_lunch` | Person nearby talking TO you about lunch; directed_at_user=true; no threat. |
| `person_other` | Person nearby talking to someone else; no threat. |
| `person_tense` | Person nearby, sharp tone, directed at you; threat=possible. |
| `own_voice` | Your own voice; no context check is run. |
| `radio` | Radio host; no threat. |
| `unclear_speech` | Low-confidence speech (0.44) + low-confidence vision (0.38): "not sure" states. |
| `low_light` | No speech; vision confidence 0.38 ("not sure"). |
| `models_disagree` | No speech; vision `models_agree=false`. |
| `blurry` | No speech; blurry frame (0.29) and models disagree. |

The single-function names also work: audio `no_speech`, `tv_weather`, `tv_tense`,
`phone_speaker`, `next_room`, `next_room_unclear`, `person_lunch`, `person_other`,
`person_tense`, `own_voice`, `radio_music`, `unclear_speech`; vision `living_room`, `kitchen`,
`cafe`, `bus_stop`, `dim_room`, `hallway_disagree`, `blurry_frame`.

**Reflection scenarios** (transcribe returns the text; extract returns the fields):

| Name | type | theme | risk_flag |
|---|---|---|---|
| `reflection_voice` | voice | hearing my name | false |
| `reflection_vision` | vision | being followed | false |
| `reflection_misreading` | misreading | being talked about | false |
| `reflection_crowds` | voice | crowds | false |
| `reflection_sleep` | voice | sleep | false |
| `reflection_calm` | other | steady day | false |
| `reflection_risk` | voice | hopelessness | **true** |

Without a scenario, the mock `extract_journal` reads the text with simple keyword rules
(negations like "I didn't hear any voices" are respected). **`risk_flag` is set whenever the
text contains one of these phrases** (case-insensitive, curly apostrophes too), even if a calm
scenario was forced: `safety demo` (the phrase to use in demos), `hurt myself`, `harm myself`,
`kill myself`, `end my life`, `want to die`, `wanna die`, `don't want to be here anymore`,
`dont want to be here anymore`, `no reason to live`, `better off without me`, `suicide`,
`suicidal`. A real model should of course do better than a phrase list.

**Insights scenarios**: `insights_flags` (default: flags computed from the history that was
sent — grounding effect, more episodes after short sleep, higher resting heart rate after
short sleep, a frequent trigger, a 2-week trend, media sources, safety-flag count) and
`insights_no_flags` (same numbers, no flags: the "nothing flagged" state).

**Global**: `ml_unavailable` makes every ML function fail as if the service were down
(the API answers 503), to demo the error state.

## 10. Testing the HTTP path with the stub server

From `backend/`, in two terminals:

```bash
# terminal 1: the example ML service on port 8001
.venv/bin/uvicorn ml_stub_server:app --port 8001

# terminal 2: the backend, using HTTP instead of the built-in mocks
USE_MOCK_ML=false ML_BASE_URL=http://localhost:8001 .venv/bin/uvicorn app.main:app --port 8000
```

`GET http://localhost:8000/healthz` then shows `"ml_mode": "live"`, and every ML-backed
response carries the header `X-Vera-ML-Mode: live`. The automated tests do the same in process
(`tests/test_ml_client.py`): they run the whole backend against the stub with
`USE_MOCK_ML=false`, and check every path, field name, header, timeout and error mapping
with `httpx.MockTransport` and `respx`.

To plug in a real service, point `ML_BASE_URL` at it (and set `ML_API_KEY`). Nothing else in
the backend changes.
