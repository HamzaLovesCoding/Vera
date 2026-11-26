# Decisions

Significant choices made while building Vera, with the reason for each.

## Overall
- Contract-first build: docs/ARCHITECTURE.md fixes the API and crypto scheme so the backend, app and dashboard could be built in parallel.
- Password never reaches the server: Argon2id on the client splits into a local key-encryption key and a login secret (see ARCHITECTURE.md).
- Safety actions default to dry-run / demo-safe mode so development can never text or call anyone.


## Dashboard
- Next.js 16 (App Router) + React 19, all data fetched in the browser; ESLint 9 and TypeScript 5 because eslint-config-next doesn't support ESLint 10 / TS 7 yet.
- Keys and the session token live in memory only (not sessionStorage): a reload, closed tab, sign-out or 15 idle minutes wipes them. Less convenient, but nothing is left in the browser.
- Fingerprint shown from the public key derived from the decrypted private key, with a warning if it differs from the server's copy, so a swapped key on the server is visible.
- KDF limits from /auth/params must be at least INTERACTIVE (and below sane maximums), so a bad server can't weaken key derivation.
- Any 403 on a patient route wipes that patient's keys before the error reaches the page; a per-patient epoch discards keys from requests still in flight; the view's "revoked" state can't be left.
- No caching: fetches use `cache: "no-store"` and patient data lives only in the open view's state. Titles never contain patient names (browser history).
- The open patient view re-checks access every 30 s via GET /clinician/access-requests, not /clinician/patients, because the patient list writes an audit entry per patient on each call.
- Reflections are requested with `?from=` set to the summary's first day (backend extra, not in the contract), so only the days on screen are downloaded and audit-logged.
- Charts: before/after distress as a dumbbell, health as aligned small multiples (no dual axes), themes as small multiples; a blue/aqua palette checked for color-vision deficiency, no red. Every chart has a text summary and a table.
- Crypto tests use vectors generated with PyNaCl (same as backend/client_crypto.py) to prove byte-for-byte interop.
- Checks that need a running backend (scripts/smoke.mjs, `npm run test:integration`) are separate commands, so `npm test` never touches the network. Their throwaway accounts use the reserved .example domain and are deleted at the end.

## Backend
- FastAPI + SQLAlchemy 2 + Alembic + psycopg 3, plain synchronous routes, one migration (0001). Simple for the ML teammate to read; ml_client.py stays synchronous and is run in a threadpool.
- `current_key_version` is 0 until the app uploads journal key v1 (`POST /keys/journal`); reflections and saved transcripts get 409 until then. Only the app can make the key; versions still start at 1 as in ARCHITECTURE.md.
- Uploads are parsed by our own in-memory multipart reader (app/media.py), not `UploadFile`, because Starlette moves uploads over 1 MB to a temp file on disk. Buffers are wiped after each request; a test watches file opens during an upload.
- At-rest format `a1:` + base64(nonce12 || ciphertext || tag) with the column name as AES-GCM associated data (a value copied into another column fails to decrypt) and JSON padded to 32-byte blocks (true/false and enum values have the same length). NULL stays NULL.
- Email and display name are encrypted too; accounts are found by an HMAC of the normalized email. Separate HKDF sub-keys of DATA_ENCRYPTION_KEY make the email lookup, the fake KDF salts, invite-code hashes (codes are never stored) and the ML patient_ref.
- Request bodies reject unknown fields, and 422 answers name the field but never echo the value (it can be ciphertext or a login secret).
- Logs: no body logging anywhere, the access log's query string is redacted (`/auth/params?email=`), exception messages are dropped from crash tracebacks, and SQLAlchemy hides bound parameters.
- ML errors map to calm answers: unreachable/timeout 503, malformed response 502, unknown mock_scenario 422.
- mock_scenario can be forced by form field, query parameter or X-Mock-Scenario header, only while USE_MOCK_ML and ALLOW_MOCK_SCENARIO are true; MOCK_ML_SEED makes the mock sequence repeatable. In live mode the name is only forwarded as a header.
- Insights call the ML service only when analysis is on, with the decrypted structured history (90 days, health days only while health sharing is on) under a pseudonymous patient_ref, never the database id or any free text. Results aren't stored.
- Health data is left out of the clinician summary and insights whenever health sharing is off; `DELETE /health/daily` deletes it and turns sharing off.
- A transcript sent while "save transcripts" is off gets 409 instead of being dropped silently, so the app knows it wasn't saved.
- Audit entries copy the clinician's name (encrypted) and set their time in Python, so the log stays readable if the clinician deletes their account (clinician_id becomes NULL) and entries from one request keep their order. A revoked clinician's attempts are logged as `access_refused`.
- DELETE /me spells out every table's delete in one transaction instead of relying only on ON DELETE CASCADE; a test fails if a new table isn't listed.
- Twilio through its REST API with httpx (no SDK). Order: dry run, then not_configured, then a live send; 5 live texts per patient per 10 minutes (429) and Twilio failures give 502, so the app falls back to the SMS sheet. The location is never stored.
- Tokens: HS256 JWT, 7 days for patients (phone) and 12 hours for clinicians (web). Every request reloads the user, so a deleted account's token stops working; there is no deny list (documented in PRIVACY.md).
- Rate limits (login 5 per email and 30 per IP per 15 min, invite codes 10 per clinician per 15 min) are in memory: enough for a one-process prototype.
- Plain dates in `from`/`to` mean whole days in `tz` (default DEFAULT_TIMEZONE). Small extensions beyond the contract are listed in docs/API.md.
- client_crypto.py (PyNaCl) is only for the seed and tests, which act as real clients; a test fails if server code imports it or nacl.
- The seed drives the real API in-process with real client crypto (Argon2id INTERACTIVE, secretbox, sealed keys) and then backdates times with SQL, so the demo data goes through the same validation as the apps' data. Demo keys come from public labels and the password is public (vera-demo-2026), so reseeds are reproducible; acceptable only because the data is synthetic.
- The seed is idempotent, refuses partial or non-synthetic states, and `--reset` deletes only is_synthetic accounts, by id, so it still works after DATA_ENCRYPTION_KEY was replaced.
- Tests block every Python network connection, loopback included, and remove proxy variables, because a local HTTP proxy could otherwise forward a request to the internet.
- ml_stub_server.py refuses bodies over 25 MB and raises Starlette's spool limit, so the example ML service never writes uploads to disk either.

## Mobile
- Expo SDK 58 development build (not Expo Go), Expo Router, TypeScript. BLE, HealthKit, libsodium (JSI) and our earbud-route module aren't in Expo Go. `ios/` and `android/` come from `npx expo prebuild` and are never committed.
- Every native feature sits behind a small service with a `.web` file (and the badge behind a simulator), so the web preview runs the same screens with a generated demo sound and picture.
- Safe mode (`EXPO_PUBLIC_DEMO_SAFE_MODE`) is on unless set to exactly `false`; in safe mode the call and text code never reaches the dialer or SMS sheet (unit-tested for iOS, Android and web). The server's dry run is shown as such.
- Gestures are detected on the badge and sent as event codes (docs/BLE_SPEC.md v1); the same timings drive the on-screen simulator. Radio delay can't then turn a double tap into two single presses.
- BLE: foreground only in v1, LESC "Just Works" bonding to one phone, and events older than 3 s are skipped with an attention vibration, so a delayed message never starts a safety action late. Just Works has no MITM protection; noted in the spec.
- Crypto: react-native-libsodium (libsodium.js on the web). Tests check it byte for byte against PyNaCl vectors (same as backend/client_crypto.py), and the integration test decrypts the seed's journal. The secret key is cached in expo-secure-store on phones and in sessionStorage on the web preview.
- Audio stays in memory (PCM ring buffer, WAV built in memory). expo-camera can only save a photo to a file, so the app reads the frame and deletes the file before uploading.
- No microphone permission means no analysis and nothing saved; the screen says why. The camera is optional.
- "Not sure" shows below 0.6 confidence and whenever the two vision models disagree. Model text that breaks the language rule is hidden by a runtime guard, not shown.
- Results are read aloud only when earbuds/headphones are the audio route (local module `vera-audio-route`); an unknown route asks first.
- Location permission is asked once, when the trusted contact is set up. On a double tap the phone looks up the location quietly during the 5-second cancel window (never a prompt then), uses it only for that text after the window ends, and drops it on cancel. The build has no "Always" location, motion or Face ID permission strings.
- Apple Health via @kingstinct/react-native-healthkit (maintained, Nitro-based, has a config plugin), read only. Sleep counts toward the wake-up day with overlaps merged; steps come from Apple's statistics query, which avoids counting phone and watch twice; out-of-range values go up as null. Auto-sync of 7 days at most every 6 h while sharing is on; manual sync of 30 days. Android Health Connect is not built.
- Stack.Protected gets explicit `redirectTo` values, because by default a signed-out user landed on sign-in instead of the welcome screen.
- The access history shows the backend's action names in plain words; unknown names are shown with spaces.
- TypeScript 6 no longer loads @types automatically, so tsconfig.json leaves the tests out and tsconfig.test.json adds the node and jest types.
- Checks that need a backend (`npm run test:integration`, `npm run smoke:web` in jsdom) are separate from `npm test`, refuse servers that aren't local, mock ML and dry run, and delete what they create.
- The ESP32 and Raspberry Pi badge references in docs/hardware are untested on hardware; the Pi file has `--self-test` for the payloads and gesture timings.
