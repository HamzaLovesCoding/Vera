# Vera API

The backend implements the API in docs/ARCHITECTURE.md exactly. This page adds the practical
details: how to browse it, error formats, limits, and the few extensions the apps can use.

## See it and try it: `/docs`

Start the backend (see backend/README.md), then open:

* **http://localhost:8000/docs**: interactive Swagger UI. Every route, every field and
  every response is listed, and you can send real requests from the page.
  1. Get a token. `POST /api/v1/auth/login` needs a `password_auth_key`, which an app derives
     from the password (Argon2id, docs/ARCHITECTURE.md section 1), so you can't just type the
     password into `/docs`. For a demo account, the seed script does the derivation for you:

     ```bash
     cd backend
     .venv/bin/python -m seed --token maya.demo@vera.example
     ```

  2. Click **Authorize** at the top of `/docs` and paste the token.
* **http://localhost:8000/redoc**: the same reference as one long page.
* **http://localhost:8000/openapi.json**: the OpenAPI 3.1 document, for code generators.
  To save a copy: `curl -s localhost:8000/openapi.json > openapi.json`.
* **http://localhost:8000/healthz**: `{"status": "ok", "database": "ok", "ml_mode": "mock",
  "safety_dry_run": true, "version": "0.1.0"}` (HTTP 503 with `"database": "unreachable"`
  when Postgres is down).

## Basics

* Base path: **`/api/v1`**. JSON in and out, except the two upload routes (multipart).
* Auth: `Authorization: Bearer <access_token>` from `/auth/register` or `/auth/login`.
  Tokens are HS256 JWTs and last **7 days for patients** and **12 hours for clinicians**
  (`expires_in` in the response says how many seconds). Every request re-reads the account
  from the database, so a deleted account's token stops working at once.
* Roles: a route is for patients, clinicians, or both. The wrong role gets **403**.
* All binary values (keys, salts, ciphertext) are standard base64 **with padding**.
  Ciphertext fields must look like `v1:<base64>`; the server checks the format and never
  decrypts them.
* Times are ISO 8601. Send them with an offset or `Z` (no offset is read as UTC). Responses
  are UTC with an offset.
* Every response has `Cache-Control: no-store`, `X-Content-Type-Options: nosniff`,
  `Referrer-Policy: no-referrer` and `X-Frame-Options: DENY`.
* CORS allows the dashboard (`http://localhost:3000`) and Expo (`http://localhost:8081`,
  `http://localhost:19006`), set by `CORS_ORIGINS` / `CORS_ORIGIN_REGEX`. No cookies are used.

## Errors

Always `{"detail": "<one calm sentence>"}` with the status code:

| Code | Meaning |
|---|---|
| 400 | Malformed upload (no multipart boundary, unexpected file field) |
| 401 | Not signed in, token expired/invalid, or wrong email/password ("Email or password is incorrect.") |
| 403 | Signed in but not allowed (wrong role, or no active link to that patient, **including right after a revoke**) |
| 404 | Not found (or not yours) |
| 409 | Conflict: duplicate email, duplicate pending request, wrong next key version, health sharing off, transcript sent while saving transcripts is off, no journal key yet |
| 413 | Body too large |
| 415 | Upload isn't WAV/M4A/WebM audio or JPEG/PNG image |
| 422 | Invalid input. Also has `errors: [{loc, msg, type}]`. **Submitted values are never echoed back** (they can be secrets or ciphertext); only field names are. |
| 429 | Too many attempts. Has a `Retry-After` header (seconds). |
| 502 | The ML service sent back something unexpected |
| 503 | The ML service (or the database, on `/healthz`) isn't available |
| 500 | `{"detail": "Something went wrong on our side. Please try again."}` and nothing else |

Example 422:

```json
{"detail": "phone_e164: String should match pattern '^\\+[1-9][0-9]{7,14}$'",
 "errors": [{"loc": ["phone_e164"], "msg": "String should match pattern '^\\+[1-9][0-9]{7,14}$'", "type": "string_pattern_mismatch"}]}
```

## Limits

| What | Limit |
|---|---|
| Login | 5 failed tries per email and 30 per IP address in 15 minutes → 429. A successful login clears the email's count. |
| Invite codes | 10 wrong codes per clinician in 15 minutes → 429 |
| Live texts to the trusted contact | 5 per patient in 10 minutes → 429 (only when really sending) |
| Upload size | audio 12 MB, image 8 MB (`MAX_AUDIO_BYTES`, `MAX_IMAGE_BYTES`); JSON bodies 2 MB |
| Text | reflection/transcript ciphertext ≤ 200 000 characters; text to extract ≤ 20 000; theme ≤ 80; trigger ≤ 60 (≤ 20 per entry); trusted-contact message ≤ 300 |
| Lists | `limit` ≤ 2000 (default 1000); audit log default 500 |

The rate limits are kept in memory, so they reset when the server restarts and aren't shared
between several server processes (fine for the prototype; production would use Redis or the
database).

## Date ranges: `?from=&to=&tz=`

`GET /checkins`, `/reflections`, `/journal`, `/clinician/patients/{pid}/reflections` and
`/health/daily` accept:

* a **date** (`2026-11-01`): that whole day in the time zone `tz` (default
  `DEFAULT_TIMEZONE`, America/Los_Angeles). `to` includes the whole day.
* a **date-time** (`2026-11-01T09:30:00Z`): used exactly.
* `tz`: an IANA name such as `America/New_York` (unknown names → 422).

## Routes

Everything in docs/ARCHITECTURE.md, with the role that may call it and the success code.
"P" = patient, "C" = clinician.

### Auth and account

| Route | Who | OK | Notes |
|---|---|---|---|
| `GET /auth/params?email=` | anyone | 200 | `{kdf_salt, opslimit: 2, memlimit: 67108864, alg: "argon2id13"}`. Unknown emails get a stable fake salt, so accounts can't be discovered. |
| `POST /auth/register` | anyone | **201** | `{access_token, token_type, expires_in, user}`. 409 if the email is taken. New patients start with every setting off except haptics, and `current_key_version: 0`. |
| `POST /auth/login` | anyone | 200 | adds `kdf_salt, public_key, encrypted_private_key`. Wrong password and unknown email get the same 401 and take about the same time. |
| `GET /me` | P, C | 200 | `user` (+ `settings` for patients) |
| `PATCH /me/settings` | P | 200 | any of `analysis_enabled, save_context_transcripts, earbud_audio, haptics, health_sharing_enabled`; returns the settings |
| `DELETE /me` | P, C | 204 | deletes everything (see docs/PRIVACY.md) |

### Journal keys

| Route | Who | OK | Notes |
|---|---|---|---|
| `GET /keys/journal` | P, C | 200 | `[{key_version, sealed_key, patient_id}]`. A clinician gets the grants of every actively linked patient (each patient's audit log records it). |
| `POST /keys/journal` | P | **201** | `{key_version, current_key_version, recipient_user_ids}`. See the version rules below. |
| `GET /keys/recipients` | P | 200 | `[{user_id, display_name, role, public_key, fingerprint}]` |

**Version rules.** A new patient has `current_key_version: 0` (no journal key yet). The
first `POST /keys/journal` must use `key_version: 1`; each rotation must be exactly
current + 1 (otherwise 409). The grants must include one for the patient (422 otherwise), may
only name the patient and actively linked clinicians (403 otherwise), and each recipient once.
Saving a reflection or a transcript before the first key exists is 409; a `key_version` above
the current one is 422. Older versions stay valid for reading and writing.

### Check-ins

| Route | Who | OK | Notes |
|---|---|---|---|
| `POST /checkins/analyze` | P | 200 | multipart: `audio` (required), `image` (optional), `mock_scenario` (optional, demo). The upload is read into memory and never stored. Response header `X-Vera-ML-Mode: mock` or `live`. |
| `POST /checkins` | P | **201** | `CheckIn`. A `transcript_ciphertext` is refused with 409 unless `save_context_transcripts` is on, and needs `key_version`. |
| `GET /checkins?from=&to=&tz=&limit=` | P | 200 | newest first |
| `PATCH /checkins/{id}` | P | 200 | `distress_after`, `grounding_completed` (and `distress_before`) |
| `DELETE /checkins/{id}` | P | 204 | *extension* |

### Reflections (quick log)

| Route | Who | OK | Notes |
|---|---|---|---|
| `POST /reflections/transcribe` | P | 200 | multipart `audio` (+ `mock_scenario`) → `{text}`; audio discarded, text not stored |
| `POST /reflections/extract` | P | 200 | `{text, mock_scenario?}` → `{type, theme, distress, triggers, risk_flag}`; text not stored |
| `POST /reflections` | P | **201** | `Reflection` |
| `GET /reflections?from=&to=&tz=&limit=` | P | 200 | newest first |
| `PATCH /reflections/{id}` | P | 200 | partial; sets `edited_at`. `text_ciphertext` and `key_version` go together. |
| `DELETE /reflections/{id}` | P | 204 | |
| `GET /journal?from=&to=&tz=&limit=` | P | 200 | `[{kind: "checkin"|"reflection", at, item}]`, newest first |

### Safety (see docs/SAFETY.md)

| Route | Who | OK | Notes |
|---|---|---|---|
| `GET /safety/contact` | P | 200 | `{name, phone_e164, preset_message}`, or 404 "No trusted contact is set up yet." |
| `PUT /safety/contact` | P | 200 | same body; `phone_e164` like `+12025550123` |
| `POST /safety/text-contact` | P | 200 | `{lat?, lon?, accuracy_m?}` → `{mode: "sent"|"dry_run"|"not_configured", message_preview, to_masked}`. 404 without a contact, 502 if Twilio refused, 429 over the limit. |

### Sharing (patient side)

| Route | Who | OK | Notes |
|---|---|---|---|
| `POST /sharing/invites` | P | **201** | `{code: "ABCD-EFGH", expires_at}`; single use, 24 h; stored only as a keyed hash |
| `GET /sharing/requests` | P | 200 | pending requests with the clinician's `public_key` and `fingerprint` (and `is_synthetic`) |
| `POST /sharing/requests/{id}/approve` | P | 200 | `{grants: [{key_version, sealed_key}]}` covering **exactly** versions 1..current (422 otherwise; `[]` when there is no key yet) → `{id, clinician, approved_at}` |
| `POST /sharing/requests/{id}/deny` | P | 204 | |
| `GET /sharing/clinicians` | P | 200 | `[{id, clinician, approved_at}]` |
| `DELETE /sharing/clinicians/{clinician_user_id}` | P | 204 | deletes the grants and marks the link revoked in one transaction; 404 if not active |
| `GET /sharing/audit-log?limit=` | P | 200 | `[{at, clinician_display_name, action, resource}]`, newest first |

Audit `action` values: `access_requested`, `access_approved`, `access_denied`,
`access_revoked`, `access_refused` (a revoked clinician tried again), `viewed_patient_list`,
`viewed_summary`, `viewed_insights`, `viewed_reflections`, `downloaded_keys`.

### Clinician side

Every patient route re-checks the care link **in the database on every request** and writes an
audit entry the patient can see. No active link → 403 "You don't have access to this
patient's data." (with an `access_refused` entry if the link was revoked).

| Route | OK | Notes |
|---|---|---|
| `POST /clinician/access-requests` `{code}` | **201** | `{id, status: "pending"}`. Any bad, used or expired code → the same 404. 409 if a request or access already exists. |
| `GET /clinician/access-requests` | 200 | `[{id, status, requested_at, approved_at, denied_at, revoked_at, patient: {patient_id, display_name, is_synthetic}}]`, newest first. Writes no audit entry, so it is the cheap way to re-check access. |
| `GET /clinician/patients` | 200 | `[{patient_id, display_name, is_synthetic, linked_since}]` (audit: `viewed_patient_list` per patient) |
| `GET /clinician/patients/{pid}/summary?days=60&tz=` | 200 | as in ARCHITECTURE.md, plus `days`, `timezone`, and `patient.{analysis_enabled, health_sharing_enabled}`. `episodes_by_day` has every day (zeros included). `health_by_day` is empty when health sharing is off. |
| `GET /clinician/patients/{pid}/insights` | 200 | `Insights`, or `{disabled: true}` when the patient turned analysis off (the ML service is not called) |
| `GET /clinician/patients/{pid}/reflections?from=&to=&tz=&limit=` | 200 | `[Reflection]` (ciphertext + fields), newest first |
| `GET /clinician/patients/{pid}/keys` | 200 | `[{key_version, sealed_key}]` sealed to the caller |

### Health and insights (patient)

| Route | OK | Notes |
|---|---|---|
| `POST /health/daily` `{days: [...]}` | 200 | `{upserted: n}`; 1–400 days per call; 409 when health sharing is off |
| `GET /health/daily?from=&to=` | 200 | oldest first |
| `DELETE /health/daily` | 204 | deletes every synced day and turns health sharing off |
| `GET /insights` | 200 | `Insights` or `{disabled: true}` |

## Extensions (not in ARCHITECTURE.md, safe to ignore)

* `GET /healthz` (outside `/api/v1`).
* `DELETE /checkins/{id}`.
* `GET /ml/scenarios` (any signed-in user): `{ml_mode, low_confidence_threshold: 0.6,
  risk_demo_phrase: "safety demo", how_to_force, scenarios}` for demo tooling.
* `mock_scenario` (form field, query parameter or `X-Mock-Scenario` header) on every
  ML-backed route, honored only when `USE_MOCK_ML=true` and `ALLOW_MOCK_SCENARIO=true`.
  Names: docs/ML_CONTRACT.md section 9.
* Response header `X-Vera-ML-Mode: mock|live` on ML-backed routes.
* Extra response fields: `expires_in` on tokens, `patient_id` on journal grants and entries,
  `is_synthetic` on clinician info, `days`/`timezone`/patient flags on the summary,
  `fingerprint` on recipients, `id` on active links.
* `?from=&to=&tz=&limit=` on the clinician reflections route, and `tz` on the summary and
  insights routes.
* Creating things answers 201 (register, journal key, check-in, reflection, invite, access
  request).
