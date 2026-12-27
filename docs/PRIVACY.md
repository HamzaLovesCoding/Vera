# Privacy and security

Vera handles some of the most sensitive data a person has. This document says exactly what is protected, how, and **where the protection stops**. Please describe Vera using this document and don't round anything up.

> **Status:** Vera is a student prototype. It is *designed around* HIPAA principles (minimum necessary data, access control, audit logging, encryption, patient control). It is **not HIPAA-compliant**: there is no signed Business Associate Agreement with any host, no formal risk assessment, no security audit, and no compliance program. Don't use it with real patient data.

## The short version

| Data | Where it goes | How it's protected | Who can read it |
|---|---|---|---|
| Check-in audio (15 s) | Phone memory → server memory → ML service | TLS in transit. **Never written to disk** on the phone or server. Discarded after analysis. | The ML service, briefly |
| Check-in photo | Phone → server memory → ML service | TLS. Camera's temp file deleted right after reading. Never stored. | The ML service, briefly |
| Badge sound and photo (if a badge is connected; photos on a single press and on a two-second hold are on by default, and each can be turned off) | Badge RAM → phone memory (local Wi-Fi) → server memory → ML service | Badge-to-phone: **encrypted** (XChaCha20-Poly1305) on the local Wi-Fi with a key that only travels over bonded Bluetooth, plus a per-badge token. Phone-to-server: TLS. Never written to disk on the badge, phone or server | The ML service, briefly |
| Voiceprint (only after "Teach Vera my voice") | Stored on server, sent with each check-in's audio | AES-256-GCM at rest. 192 numbers derived from the voice; the recording itself is never kept. **Biometric-derived data**: "Forget my voice" deletes it | The server; the ML service per request |
| Coping coach model and "Did that help?" answers | Stored on server, sent to the ML service per suggestion | AES-256-GCM at rest. Only numbers, strategy ids (like `hum`) and ratings; no text, sound or photos | The server; the ML service per request; clinicians see per-idea totals; the insights service only if analysis is on |
| Quick log recording | **With speech to text on the phone set up:** stays in phone memory, turned into text there. **Otherwise:** phone memory → server memory → ML service | Never stored. TLS when sent | Nobody but the phone, or the ML service briefly |
| Reflection text, saved check-in words | Stored on server | **End-to-end encrypted** (libsodium) on the phone before upload | The patient + clinicians they approved. **Not the server.** |
| Ratings, categories, triggers, timestamps | Stored on server | TLS + **AES-256-GCM at rest** | The server; clinicians the patient approved; the insights service only if analysis is on |
| Health metrics (sleep, HR, HRV, steps, UTC offset) | Stored on server only if sharing is on | TLS + AES-256-GCM at rest | Same as above |
| Trusted contacts (1–3 names and numbers, message) | Stored on server. With "Send it for me" on, the numbers and message also go to Twilio when a text is sent | AES-256-GCM at rest | The server (so they survive a reinstall); Twilio, for texts it sends |
| Location (double tap) | **"Send it for me" on:** phone → server memory → Twilio → contacts. **Off:** phone → the phone's own Messages app → contacts, and Vera's server never sees it | TLS as far as Twilio, then carrier SMS (not encrypted). Never stored or logged by Vera. **Twilio keeps its own record of the texts it sends** | The trusted contacts; with it on, also the server briefly, and Twilio |
| Medication list, times and today's marks | The phone's Keychain only. Never sent anywhere | iOS Keychain. Reminders on the lock screen don't mention medication | The person. **Not the server, not clinicians** |
| Passwords | Server | Argon2id hash | Nobody |

## End-to-end encryption

### What it covers
Free-text reflections and any check-in transcript the patient chooses to save. These are the most personal things in Vera, and they're encrypted so that **someone with full access to the database or the server cannot read them**.

### How it works
All of this uses libsodium, through `react-native-libsodium` on the phone, `libsodium-wrappers-sumo` in the dashboard, and PyNaCl in tests and the seed script. All three are byte-compatible, and that's tested.

1. **Identity keys.** On sign-up, each user's device makes an X25519 key pair (`crypto_box_keypair`). The public key goes to the server.
2. **Key backup.** The private key is encrypted with a key derived from the user's password (Argon2id, `crypto_pwhash`) and that wrapped copy is stored on the server, so the user can sign in on a new phone. The server only ever has the *wrapped* key.
3. **Journal key.** Each patient has a random 32-byte journal key. Text is encrypted with XChaCha20-Poly1305 under this key. (If a pitch says "AES-256 on the device": the cipher is XChaCha20-Poly1305 with a 256-bit key, which is equally strong and is libsodium's portable choice. Say "256-bit end-to-end encryption" to be accurate. AES-256-GCM is what's used at rest on the server.) The additional data is `vera|<patient id>|<entry or checkin>`, so ciphertext can't be quietly moved to another patient or record type.
4. **Sharing with clinicians.** When a patient approves a clinician, the phone seals the journal key to the clinician's public key (`crypto_box_seal`) and uploads that "envelope". The clinician's browser opens it with their private key and decrypts entries locally. The server stores envelopes but can't open them.
5. **Revoking.** Revoking deletes the clinician's envelope and blocks their access on the very next request. The phone then **rotates the key**: it makes a new journal key, re-encrypts every entry and saved transcript, and seals the new key only to the patient and the clinicians who still have access. A revoked clinician who saved a copy of the old key can't read anything on the server after rotation. (They could still have kept copies of things they already read. No system can take back what someone has already seen.)

Tests: `backend/tests/test_encryption.py` and `test_access_revoke.py` check, among other things, that the plaintext never appears anywhere in a full database dump, that an unapproved clinician can't open an envelope, and that a cached old key fails after rotation.

### Where E2E encryption stops (read this before you describe it)

**1. The ML tradeoff, and what now runs on the phone.** Some models run on a server, and a model has to see what it analyses.

- **Reflection details** (type, theme, triggers, risk flag) are worked out **on the phone** (D37). Typed reflections never leave it except encrypted.
- **Quick log speech to text** runs **on the phone** once the person downloads the model (Settings → Speech to text on this phone, ~60 MB). Then the recording and its text never leave the phone except as the encrypted saved copy. Without the model, the recording goes to the server and ML service in plaintext (inside TLS), is turned into text in memory, and is discarded.
- **Check-in sound and photos** still go to the ML service in plaintext (inside TLS): sound and object recognition don't run on the phone. A compromised server could capture them while they're processed. E2E protects the database and backups, not the server at processing time.

Accurate: *"With on-phone speech to text set up, your reflections never leave your phone unencrypted, not even as a recording."* / *"Reflections are end-to-end encrypted. Vera's server can't read them."*
Not accurate: ~~"Vera never sees anything you record."~~ (check-ins are analysed on the server) ~~"Every reflection stays on your phone."~~ (only with the model set up).

What would go further: running the check-in's sound and vision models on the phone too.

**2. Structured data is not E2E encrypted.** Categories, ratings, triggers and health metrics are encrypted at rest with a key the *server* holds. That's deliberate: the clinician charts and the insights service need to compute over them. It protects a stolen database or backup, but not a compromised running server.

**3. The password unlocks the key backup.** The server sees the password at sign-in (over TLS) before hashing it, so a malicious server operator *could* capture it and unwrap the private key. A production version would use a protocol where the server never sees the password (OPAQUE) or a separate recovery code.

**4. Trusting public keys.** The server hands out clinicians' public keys, so a malicious server could swap one in. To check, both apps show a **security code** (a fingerprint of the clinician's public key); patient and clinician can compare it at an appointment. Most people won't, which is normal for E2E apps.

**5. The dashboard runs in a browser.** The clinician's private key is held in `sessionStorage` while the tab is open, so a page refresh doesn't log them out. Malicious JavaScript running on the dashboard's origin could read it. It's cleared when the tab closes or on sign-out.

## Pattern analysis (the insights service)

- **Off by default.** The patient turns it on in Settings → Pattern analysis.
- When it's on, the backend sends the insights service only structured data: timestamps, ratings, categories, triggers, which coping idea was suggested and how it was rated (with the hour and whether someone was nearby), and health metrics if health sharing is also on. **Never text, never names, never contact details.** The ML service has no database access; it only gets what's in the request.

## The coping coach and the voiceprint

- The ML service keeps no per-patient state. What Vera saves for the coach is numbers, strategy ids and ratings only. The coach's model and the voiceprint are stored by Vera, encrypted at rest, and sent with the calls that need them ([DECISIONS.md](DECISIONS.md) D30, D31). The ML contract requires the service not to keep them; Vera can't technically enforce that.
- Every idea is on until a connected clinician turns it off; Vera doesn't require a clinician to review them first, so don't say one approved them. Each change is in the patient's audit log.
- Turning it off stops future analysis and deletes cached results.

## Apple Health

- Off by default; asks for read-only HealthKit permission for sleep, resting heart rate, HRV and steps. Vera never writes to Health.
- While sharing is on, the phone sends the last 30 days when the app opens (at most once an hour) and when the person presses Sync. Each day has the four numbers and the phone's offset from UTC, which gives a rough idea of region but not a location.
- Clinicians the person has approved see the daily numbers on the dashboard.
- Turning sharing off **deletes every synced health day** from the server in the same request.

## Medication reminders

- The list never leaves the phone. iOS schedules the reminders locally, with no push server.
- It stays in the Keychain after signing out, under that account, so it's there at the next sign-in. Another account on the same phone can't see it. iOS can keep Keychain items after an app is deleted, so **Delete all my data** is the way to remove it.
- Vera asks for notification permission the first time someone saves a medication with reminders on, not before.

## Raw audio and images

- Check-in audio is held in an in-memory ring buffer on the phone (only while "Keep the last 15 seconds ready" is on and the app is open; iOS shows its orange mic dot) or captured for 15 seconds after the press. It's never written to a file.
- The server receives audio and images as base64 inside a JSON body rather than a file upload. That's deliberate: multipart uploads can spill to a temporary file on disk, and JSON bodies stay in memory. Nothing is written to the database or logs.
- iOS's camera API writes the photo to a temp file first; Vera deletes it as soon as it's read.
- The badge keeps its last 15 s of sound in a RAM ring buffer and takes a photo only when asked. The phone fetches both over the local Wi-Fi at the press and passes them straight to the server; neither is written to the badge's SD card or the phone.
- The ML service is required by the contract not to store or log media ([ML_CONTRACT.md](ML_CONTRACT.md)). That's a promise in the contract, not something Vera can technically enforce.

## Access control and audit

- Clinicians see nothing until the patient creates an invite code, the clinician enters it, **and** the patient approves on their phone.
- Every clinician request re-checks the grant in the database, with no caching, so a revoke works on the very next request (`test_revoke_takes_effect_on_the_very_next_request`).
- Every clinician view writes an audit event (who, what, when). Patients see their audit log in Settings → Who has viewed my data. If a clinician deletes their account, the patient keeps the log.

## Authentication

- Passwords: Argon2id (`argon2-cffi`). Minimum 10 characters.
- Sessions: signed JWTs (HS256, 12-hour expiry) with a per-user token version, so "log out everywhere" and account deletion invalidate old tokens immediately.
- Login gives the same error and similar timing whether or not the email exists.
- No secrets in the repo. Only `.env.example` files with placeholders.

Not done yet (needed before real use): rate limiting on login, refresh tokens, 2FA for clinicians, and clinician identity verification (anyone can currently sign up as a "clinician"; the patient-approval step is the only gate).

## Locking the app

- Settings → Lock Vera asks for Face ID, Touch ID or the phone's passcode each time Vera is opened, and hides the page in the app switcher (iPhone only). **Off by default.** The phone does the check; Vera never sees face or fingerprint data.
- 988, the trusted-contact text and the support screen open without unlocking. They show the trusted contacts' names.
- It hides the screen. It isn't extra encryption, and anyone who knows the phone's passcode can open it.

## In transit

- All production traffic must be HTTPS. Set `REQUIRE_HTTPS=true` behind a TLS-terminating host. The API then refuses plain HTTP and sends HSTS.
- Local development uses plain HTTP on `localhost`.

## "Delete all my data"

Settings → Delete all my data asks twice, then calls `DELETE /me`, which deletes the user row. Every patient-owned table has `ON DELETE CASCADE`, so check-ins, journal entries, health data, key envelopes, trusted contact, invites, access grants, audit log, cached insights, the voiceprint and the coping coach's model are removed in the same transaction. The phone then wipes its token, keys, preferences and medication list from the Keychain. `test_delete_all.py` checks that no row in any table mentions the user afterwards.

Not covered: database backups taken before deletion (a real deployment needs a backup-retention policy), and copies the clinician already read.

## Threats Vera does not defend against

- A compromised phone (malware with access to the unlocked app).
- Someone holding the unlocked phone while Lock Vera is off, or who knows its passcode.
- A compromised clinician browser or account.
- A malicious server operator at processing time (see "Where E2E encryption stops").
- Traffic analysis: the server knows *when* someone checks in, even when it can't read the content.
