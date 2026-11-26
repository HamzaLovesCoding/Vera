# Vera architecture and shared contract

This file is the single source of truth that the backend, the mobile app and the clinician
dashboard all build against. If you need to change anything here, change it here first and
note it in `docs/DECISIONS.md`.

Vera is a prototype. It is designed around HIPAA principles but is NOT HIPAA-compliant.

## Repo layout

```
/backend    Python 3.12+ FastAPI + PostgreSQL (SQLAlchemy 2 + Alembic), ml_client.py, tests, seed
/mobile     React Native, Expo SDK (dev build, not Expo Go), Expo Router, TypeScript
/dashboard  Next.js (App Router) + TypeScript, clinician web dashboard
/docs       ARCHITECTURE, API, ML_CONTRACT, BLE_SPEC, PRIVACY, DECISIONS, DEMO, SAFETY
```

## Language rule (applies to every user-facing string in every UI)

Report what the sensors detected ("The mic didn't pick up speech nearby"). Never judge the
person's experience. Never say or imply an experience "isn't real", "wasn't real", is
"imagined", a "hallucination", a "delusion", or that "nothing is there" / "no one said
anything". Never diagnose. All patient-facing strings live in `mobile/src/strings.ts`; all
clinician-facing strings live in `dashboard/lib/strings.ts`. Each app has a test that fails
if a banned phrase appears in its strings file.

Banned (case-insensitive substrings): `not real`, `isn't real`, `wasn't real`, `aren't real`,
`imagin`, `hallucinat`, `delusion`, `psychotic`, `crazy`, `nothing there`, `no one said`,
`nobody said`, `you're fine`, `calm down`, `diagnos` (except in the phrase "does not diagnose").

## Badge button events

| Gesture | Event code | Action |
|---|---|---|
| Single press | 0x01 `single` | Check-in |
| Long press (2 s) | 0x02 `long` | Quick log (voice reflection) |
| Double tap | 0x03 `double` | Text trusted contact (vibrate, 5 s cancel window) |
| Triple tap | 0x04 `triple` | Call 988 (vibrate, 5 s cancel window) |

Both the on-screen simulator and the real BLE badge feed the same `BadgeEvent` stream in the
app. The BLE GATT spec is in `docs/BLE_SPEC.md` (owned by the mobile build).

## Safety in development (hard rule)

Nothing in development, tests, the seed script or the demo may text or call a real person.
- Backend: `SAFETY_DRY_RUN=true` is the default. Twilio is only used when `SAFETY_DRY_RUN=false`
  AND `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM_NUMBER` are all set. Tests never
  hit the network.
- Mobile: `EXPO_PUBLIC_DEMO_SAFE_MODE=true` is the default. In safe mode the 988 call and the
  native SMS sheet are replaced by a screen that says exactly what would have happened.
- Seed data uses only fictional numbers in the +1-202-555-01xx range.

## Cryptography (libsodium everywhere)

Libraries: backend PyNaCl (tests + seed only; the server never decrypts E2E fields),
mobile `react-native-libsodium` (has a web fallback), dashboard `libsodium-wrappers-sumo`.

Encoding: all binary values in JSON are standard base64 with padding
(`sodium.base64_variants.ORIGINAL`).

### 1. Password → keys (the server never sees the real password)

1. Client calls `GET /api/v1/auth/params?email=...` to get `kdf_salt` (16 bytes). For unknown
   emails the server returns a deterministic fake salt (HMAC of the email) so accounts can't be
   enumerated. At registration the client generates a random 16-byte salt itself.
2. Client computes `seed = crypto_pwhash(64, password, kdf_salt, OPSLIMIT_INTERACTIVE,
   MEMLIMIT_INTERACTIVE, ALG_ARGON2ID13)`.
3. `kek = seed[0:32]` stays on the device. `auth_key = base64(seed[32:64])` is sent to the
   server as the login secret. The server stores `argon2id(auth_key)` (argon2-cffi).

### 2. Identity keypair

Every user (patient and clinician) has an X25519 keypair from `crypto_box_keypair()`.
- `public_key` is stored on the server in plaintext.
- `encrypted_private_key = "v1:" + base64(nonce24 || crypto_secretbox_easy(sk, nonce, kek))`
  is stored on the server, so a user can sign in on a new device. The server cannot open it.
- Mobile also caches the secret key in `expo-secure-store`; dashboard keeps it in memory
  (sessionStorage at most), never in localStorage.

### 3. Journal key (JK) for free text

- Each patient has a symmetric journal key (32 random bytes) with an integer `key_version`
  starting at 1. (`current_key_version` is 0 until the app uploads version 1.)
- Free text (reflection text, saved context-check transcripts) is stored as
  `"v1:" + base64(nonce24 || crypto_secretbox_easy(utf8(text), nonce, JK))` plus its `key_version`.
- The JK is shared by sealing it to each allowed reader's public key:
  `sealed_key = base64(crypto_box_seal(JK, recipient_public_key))`, stored in `key_grants`
  (patient_id, recipient_user_id, key_version, sealed_key). The patient always has a grant
  for themself.
- Approving a clinician: the patient app fetches the clinician's public key, shows its
  fingerprint (first 16 hex chars of BLAKE2b-256 / `crypto_generichash(32, pk)`), seals every
  existing JK version to it and uploads the grants with the approval.
- Revoking a clinician: the server deletes that clinician's grants and marks the link revoked
  in the same transaction, so every later request is refused immediately. The patient app
  then rotates to a new JK version (sealed to the patient and remaining clinicians) for all
  future entries. Honest limit: a clinician who already downloaded an old JK could still
  read entries they already had access to; see PRIVACY.md.

### 4. Structured data at rest

Distress ratings, extracted type/theme/triggers, sensor result fields, trusted-contact
details and health metrics are encrypted by the backend with AES-256-GCM
(`cryptography` package) using `DATA_ENCRYPTION_KEY` (32 bytes, base64, from env) through
SQLAlchemy type decorators. Row ids, user ids and timestamps stay in plaintext so rows can be
ordered and filtered. Production would also use disk encryption and a KMS; TLS terminates at
a reverse proxy in front of uvicorn (documented, not part of the prototype).

## Raw media

Raw audio and images are read into memory, forwarded to the ML client, and discarded. They are
never written to disk, a database, logs or temp files. Request logging must not log bodies.

## API (all routes under `/api/v1`, JSON unless noted, bearer JWT auth)

Errors: `{"detail": "..."}` with the usual status codes. 401 unauthenticated, 403 not allowed
(including revoked clinician access), 404 not found, 409 conflict, 422 validation.

Every user object includes `is_synthetic` (true for seeded demo accounts). Both UIs show a
"Synthetic demo data" banner whenever they display a synthetic account's data.

### Auth and account

- `GET /auth/params?email=` → `{kdf_salt, opslimit, memlimit, alg: "argon2id13"}`
- `POST /auth/register` `{email, password_auth_key, role: "patient"|"clinician", display_name,
  kdf_salt, public_key, encrypted_private_key}` → `{access_token, token_type: "bearer", user}`
- `POST /auth/login` `{email, password_auth_key}` → `{access_token, token_type, user,
  kdf_salt, public_key, encrypted_private_key}`. Simple per-email + per-IP rate limit.
- `GET /me` → `user` with `settings` for patients:
  `{analysis_enabled, save_context_transcripts, earbud_audio, haptics, health_sharing_enabled,
  current_key_version}`
- `PATCH /me/settings` partial update of the settings above (not current_key_version).
- `DELETE /me` → 204. Deletes the account and every row tied to it (check-ins, reflections,
  key grants, invites, care links, audit entries about them, health data, trusted contact).

### Journal keys

- `GET /keys/journal` → `[{key_version, sealed_key}]` grants for the caller (patient: own).
- `POST /keys/journal` (patient) `{key_version, grants: [{recipient_user_id, sealed_key}]}`
  creates a new version (must be current+1, must include a grant for the patient themself,
  may only include actively linked clinicians) and sets `current_key_version`.
- `GET /keys/recipients` (patient) → `[{user_id, display_name, role, public_key}]` the patient
  and their active clinicians, for sealing during rotation.

### Check-ins

- `POST /checkins/analyze` multipart: `audio` (file, up to 15 s, wav/m4a/webm), `image` (file,
  jpeg/png, optional) → `{audio: AudioResult, context: ContextResult|null,
  vision: VisionResult|null}`. `context` is only computed when `audio.speech_detected` and the
  speech is not the user's own voice. Nothing is stored.
- `POST /checkins` `{started_at, source: "badge"|"simulator"|"app", distress_before|null,
  distress_after|null, speech_detected, source_label|null, own_voice|null,
  threat: "none"|"unclear"|"possible"|null, directed_at_user|null, audio_confidence,
  vision_confidence|null, vision_models_agree|null, grounding_completed,
  transcript_ciphertext|null, key_version|null}` → `CheckIn` (with `id`, `created_at`).
  The transcript is only sent when the patient's setting `save_context_transcripts` is on.
- `PATCH /checkins/{id}` partial (`distress_after`, `grounding_completed`).
- `GET /checkins?from=&to=` → `[CheckIn]` newest first.

### Reflections (quick log)

- `POST /reflections/transcribe` multipart `audio` → `{text}` (audio discarded).
- `POST /reflections/extract` `{text}` → `{type: "voice"|"vision"|"misreading"|"other",
  theme, distress: 1-5, triggers: [string], risk_flag: bool}` (text not stored).
- `POST /reflections` `{recorded_at, text_ciphertext, key_version, type, theme,
  distress_before|null, distress_after|null, extracted_distress|null, triggers,
  voice_location: "outside"|"inside"|"unsure"|null, risk_flag}` → `Reflection`.
- `PATCH /reflections/{id}` partial, sets `edited_at`.
- `DELETE /reflections/{id}` → 204.
- `GET /reflections?from=&to=` → `[Reflection]` newest first.
- `GET /journal?from=&to=` → `[{kind: "checkin"|"reflection", at, item}]` merged timeline.

### Safety

- `GET /safety/contact` → `{name, phone_e164, preset_message}` or 404.
- `PUT /safety/contact` same body.
- `POST /safety/text-contact` `{lat|null, lon|null, accuracy_m|null}` →
  `{mode: "sent"|"dry_run"|"not_configured", message_preview, to_masked}`. Message =
  preset message + a maps link when coordinates are present. Only `sent` when Twilio is fully
  configured and `SAFETY_DRY_RUN=false`. The app falls back to the native SMS compose sheet on
  `not_configured`.
- 988 calls are placed by the phone, not the server. The server does not log 988 use.

### Sharing (patient side)

- `POST /sharing/invites` → `{code, expires_at}`; code is 8 chars from an unambiguous alphabet,
  shown as `ABCD-EFGH`, single use, expires after 24 h.
- `GET /sharing/requests` → pending `[{id, clinician: {user_id, display_name, email,
  public_key, fingerprint}, requested_at}]`.
- `POST /sharing/requests/{id}/approve` `{grants: [{key_version, sealed_key}]}` (must cover
  every existing key version) → active link.
- `POST /sharing/requests/{id}/deny` → 204.
- `GET /sharing/clinicians` → active links `[{clinician: {...}, approved_at}]`.
- `DELETE /sharing/clinicians/{clinician_user_id}` → 204; revokes immediately.
- `GET /sharing/audit-log` → `[{at, clinician_display_name, action, resource}]` newest first.

### Clinician side (every request re-checks the link in the DB and writes an audit entry)

- `POST /clinician/access-requests` `{code}` → `{id, status: "pending"}`.
- `GET /clinician/access-requests` → the clinician's requests with status.
- `GET /clinician/patients` → active `[{patient_id, display_name, is_synthetic, linked_since}]`.
- `GET /clinician/patients/{pid}/summary?days=60` → `{patient, episodes_by_day: [{date,
  checkins, reflections}], distress: {avg_before, avg_after, pairs: [{date, before, after}]},
  top_triggers: [{trigger, count}], themes_by_week: [{week_start, theme, count}],
  health_by_day: [{date, sleep_minutes, resting_hr, hrv_ms, steps}]}`.
- `GET /clinician/patients/{pid}/insights` → `Insights` or `{disabled: true}` when the
  patient has analysis turned off.
- `GET /clinician/patients/{pid}/reflections` → `[Reflection]` (ciphertext + fields).
- `GET /clinician/patients/{pid}/keys` → this clinician's grants `[{key_version, sealed_key}]`.

### Health (patient)

- `POST /health/daily` `{days: [{date, sleep_minutes|null, resting_hr|null, hrv_ms|null,
  steps|null}]}` upsert by date; 409 when `health_sharing_enabled` is false.
- `GET /health/daily?from=&to=`.
- `DELETE /health/daily` → 204, deletes all synced health data and turns sharing off.

### Insights (patient's own)

- `GET /insights` → `Insights` or `{disabled: true}`.

## ML interface

All ML calls go through `backend/ml_client.py` (`USE_MOCK_ML=true` by default, otherwise HTTP
to `ML_BASE_URL`). Result shapes (exact JSON schemas in `docs/ML_CONTRACT.md`):

- `AudioResult {speech_detected, transcript, source_label, own_voice, confidence}`
  source_label: `"tv"|"phone_speaker"|"next_room"|"person_nearby"|"radio_music"|"unknown"|null`
- `ContextResult {neutral_reading, directed_at_user, threat: "none"|"unclear"|"possible", confidence}`
- `VisionResult {description, objects: [string], confidence, models_agree}`
- `{text}` from transcribe_reflection
- `JournalExtraction {type, theme, distress, triggers, risk_flag}`
- `Insights {baseline_flags: [string], top_triggers: [string], distress_change, generated_at}`

Confidence is 0..1. UIs show a visible "not sure" state below 0.6.

## Ports for local dev

Backend `http://localhost:8000`, dashboard `http://localhost:3000`, Expo dev server 8081.
