# Vera privacy and security

> **Vera is a prototype. It is designed around HIPAA principles, but it is NOT HIPAA-compliant.**
> Use it only with the synthetic demo accounts from the seed script. Don't put real health
> information into it.

This page says exactly what Vera protects, from whom, and where the protection stops, so the
team can describe it accurately. Where something is a limit, it says so. File paths are relative
to `backend/` unless they start with another folder. The crypto scheme itself is specified in
`docs/ARCHITECTURE.md` ("Cryptography").

## 1. The short version

- **Raw audio and camera frames are never stored.** The backend reads them into memory, passes
  them to the ML service and wipes them when the request ends. They never go to disk, the
  database, logs or temporary files.
- **Free text is end-to-end (E2E) encrypted.** Reflection text, and check-in transcripts if the
  patient turns on saving them, are encrypted on the phone with libsodium before upload. The
  database holds only ciphertext. Only the patient and the clinicians they approve hold the key.
- **But the server does see that text briefly.** Speech-to-text and the journal extraction run on
  the server side, so the backend and the ML service see the words while they process them. E2E
  encryption protects the text *where it is kept*, not that moment. Section 3 explains this
  tradeoff.
- **Structured data is encrypted at rest with a key the server holds** (AES-256-GCM). That
  protects a copy of the database. It does not hide the data from the server itself, which has
  to read these values to build the clinician summary and, when the patient turns analysis on,
  the ML insights.
- **The password never leaves the device.** The server can't recover it, and there is no
  password reset.
- **Sharing is the patient's choice.** It starts with an invite code, needs the patient's
  approval and is logged for the patient. Revoking takes effect on the clinician's very next
  request.
- **"Delete all my data" deletes every row tied to the account** (a test counts the rows in every
  table). It can't reach backups or copies that other people already made.
- **No TLS in the prototype.** It runs over plain HTTP on your own computer. A real deployment
  must put TLS in front of it.

## 2. Who can read what

| Data | How it is stored | Who can read it |
|---|---|---|
| Reflection text | E2E: `"v1:"` + libsodium secretbox with the patient's journal key (`reflections.text_ciphertext`) | The patient, and approved clinicians with a grant for that key version. Not the server, except briefly while it is processed (section 3). |
| Check-in transcript | Not stored, unless the patient turns on "save transcripts". Then E2E with the same journal key (`checkins.transcript_ciphertext`) | The patient. The clinician API doesn't return check-ins, only counts and averages. |
| Private key (X25519) | E2E: secretbox with the key-encryption key (KEK) made from the password (`users.encrypted_private_key`) | Only the account owner, after entering their password. |
| Journal keys | Sealed with `crypto_box_seal` to each reader's public key (`key_grants.sealed_key`) | Each reader that has a grant. |
| Check-in fields: source, distress before/after, speech detected, likely source, own voice, threat, said to the user, confidences, vision models agree, grounding done | AES-256-GCM at rest (`checkins`) | The server; the patient; approved clinicians as counts and averages in the summary; the ML insights service, only when analysis is on. |
| Reflection fields: type, theme, the three distress ratings, triggers, voice location, risk flag | AES-256-GCM at rest (`reflections`) | The server; the patient; approved clinicians; the ML insights service, only when analysis is on. |
| Health days: sleep, resting heart rate, HRV, steps | AES-256-GCM at rest (`health_days`) | The server; the patient; clinicians and the insights service only while health sharing is on. |
| Email and display name | AES-256-GCM, plus a keyed hash of the email to find the account at sign-in (`users`) | The server; the account owner. Clinicians see a patient's display name. A patient sees a requesting clinician's name, email and key fingerprint. |
| Trusted contact: name, phone, preset message | AES-256-GCM (`trusted_contacts`) | The server; the patient; Twilio and the contact when a real text is sent. |
| Clinician name in the audit log | AES-256-GCM (`audit_log.clinician_display_name`) | The server; the patient. |
| Raw audio and camera frames | Never stored | The backend and the ML service, during that one request. |
| Location sent with a double-tap text | Never stored | The backend during the request; after that it is only in the text message itself. |
| Password | Never leaves the device | Nobody else. |

## 3. The tradeoff: end-to-end encryption vs. server-side ML

End-to-end encryption means only the patient's devices, and the clinicians they approve, can
read the text. Server-side ML means a service outside the phone has to read its input. Both
can't be fully true for the same data at the same moment. This is exactly where Vera lands:

| Step | What leaves the phone | Who sees it in plaintext | What is kept |
|---|---|---|---|
| Check-in (`POST /checkins/analyze`) | Up to 15 s of audio and one camera frame | The backend and the ML service, during the request. The transcript comes back to the phone in plaintext. | Nothing. The phone then saves the structured result (`POST /checkins`), plus the transcript, E2E encrypted, only if "save transcripts" is on. |
| Quick log, speech to text (`POST /reflections/transcribe`) | The voice recording | The backend and the ML service; the text comes back to the phone | Nothing. |
| Quick log, extraction (`POST /reflections/extract`) | The reflection text | The backend and the ML service | Nothing. The phone then saves the text E2E encrypted, with the extracted fields (`POST /reflections`). |
| Insights (`GET /insights`, and the clinician's insights view) | Nothing new from the phone | The backend decrypts up to 90 days of structured history (check-in and reflection fields, plus health days if health sharing is on) and sends it to the ML service under a pseudonymous id | Nothing (insights are worked out on each request). **Only when analysis is on.** |
| Clinician summary | Nothing new from the phone | The backend decrypts structured fields to count and average them | Nothing. No ML is involved, so the analysis setting doesn't apply. |

What this means, said plainly:

- E2E encryption protects the text **where it is kept**: the database, its backups, and anyone who
  later gets a copy of them, including the server's operator.
- It does **not** hide the text from the backend and the ML service **while they process it**. An
  honest server forgets it right away; this one stores and logs none of it. A modified, dishonest
  server could keep a copy at that moment. You have to trust the server code that is running.
- Saved transcripts follow the same rule: the stored copy is E2E encrypted, but the server saw
  the transcript once, when it was produced.
- Structured fields are **not** E2E encrypted, on purpose: the clinician summary and the insights
  need them on the server, so the server can always decrypt them.
- The analysis setting only controls whether the structured history goes to the ML **insights**
  service. Check-ins and quick logs always use the ML service, because that is how those features
  work.
- The ML service sees whatever it is sent, and the backend can't check what it does with it.
  `docs/ML_CONTRACT.md` section 8 sets its rules (memory only, no logging, no training). In mock
  mode, the default, nothing is sent anywhere.

Ways to shrink the tradeoff later (not built): run speech-to-text and extraction on the phone,
work out insights on the phone, or run the ML service in confidential computing with remote
attestation.

## 4. What is never stored

- **Raw audio and camera frames.** The backend reads uploads with its own in-memory parser
  (`app/media.py`), because the web framework's default parser moves uploads over 1 MB to a
  temporary file on disk. The buffers are overwritten and dropped when the request ends.
  `tests/test_checkins.py::test_large_audio_never_touches_the_disk` watches every file the process
  opens during a large upload and fails if any is opened for writing. Limits: Python can't promise
  that no copy stays in freed memory until it is reused, and an operating system can move memory
  to a swap file. Production servers should use encrypted swap or none.
- The text sent to `/reflections/transcribe` and `/reflections/extract`, and the ML results
  themselves. The server returns them to the phone and keeps nothing; the phone then saves what
  it chooses with `POST /checkins` and `POST /reflections`.
- The password, the key-encryption key, and private or journal keys in plaintext. The server only
  holds wrapped (encrypted) or sealed copies.
- The location sent with a double-tap text. It is used to build the message, then dropped.
- Insights results. They are worked out again on each request.
- 988 use. The phone places the call; the server isn't involved and records nothing about it.

## 5. What is not encrypted (metadata)

Column-level encryption leaves these in plaintext, so the database can sort, filter and join:

- Ids (UUIDs) and which rows belong to which user; the role (patient or clinician);
  `is_synthetic`.
- Timestamps: when an account was made, when each check-in started, when each reflection was
  recorded or edited, which days have health data, and `created_at` / `updated_at`.
- Who is linked to whom, the link status (pending, active, denied, revoked) and when each change
  happened. Invite creation, expiry and use times (but not the codes).
- The settings switches (analysis, save transcripts, earbud audio, haptics, health sharing) and
  the current journal key version.
- The key version of each entry, and which reader holds a grant for which version. Public keys,
  key-derivation salts and limits, the password hash and the wrapped private key.
- Audit actions and resource labels with their times (for example `viewed_reflections` and
  `Reflections (36)`). Only the clinician's name is encrypted.
- A keyed hash of each email, used to find the account at sign-in. Without the server key it
  can't be reversed or checked against a guessed email.
- Whether an optional field is empty: NULL stays NULL (for example, whether a check-in had an
  "after" rating or a camera frame).
- Sizes. Structured values are padded to 32-byte blocks, so `true`/`false` or `"none"`/`"possible"`
  look the same, but a long trigger list makes a longer ciphertext. E2E text isn't padded, so the
  ciphertext shows about how long each reflection is.

So someone with only the database can't read what anyone wrote or rated, but can see patterns:
how often and when a patient checks in, which clinicians they share with, and when a clinician
looked.

The team's brief also lists timestamps as structured data to encrypt at rest. `docs/ARCHITECTURE.md`
keeps them in plaintext so rows can be ordered and filtered by date. In production, disk
encryption would cover them at rest; the prototype doesn't set that up.

## 6. What different people could see

**Someone with only a copy of the database** (a stolen backup, a leaked dump):

- Sees the metadata in section 5 and ciphertext for everything else.
- Can't read structured fields, emails, names or contacts without `DATA_ENCRYPTION_KEY`, which
  isn't stored in the database.
- Can't read E2E text without the user's password. But they **can guess passwords offline**: the
  salt and the wrapped private key are enough to test a guess, and each guess costs one Argon2id
  run (64 MiB, libsodium's "interactive" setting). That makes guessing slow, not impossible. E2E
  text is only as strong as the password.

**Someone with the database and `DATA_ENCRYPTION_KEY`** (whoever runs the server, or an attacker
who takes it over):

- Can read all structured data, health days, emails, display names, trusted contacts and the
  clinician names in audit logs.
- Still can't read E2E text without passwords; the same offline guessing applies.

**Whoever controls the running backend** (its operator, or someone who changes its code):

- Sees what requests carry while they are processed: raw media, transcripts, reflection text
  during speech-to-text and extraction, the location in a double-tap text, and each user's login
  secret (`password_auth_key`) at sign-in. The login secret lets them sign in as that user. It
  doesn't reveal the password or the key-encryption key, so it doesn't unlock E2E text.
- Could change the code to keep copies of any of that, keep serving data to a revoked clinician,
  or hand out a wrong public key so a journal key is sealed to the wrong reader. The defenses: a
  patient sees each clinician's key fingerprint before approving, and should compare it with the
  fingerprint on the clinician's own dashboard, in person; both apps refuse key-derivation
  settings weaker than libsodium's "interactive" limits. In the end, the backend code has to be
  trusted with everything it sees in plaintext.
- The same is true of the web dashboard: whoever hosts its code could ship a version that leaks a
  clinician's keys after sign-in. This is a known limit of end-to-end encryption in web apps.

**The ML service** sees the raw media, transcripts and reflection text of each check-in and quick
log. Only when analysis is on, it also gets the structured history with a pseudonymous
`patient_id`: a keyed hash that is the same for every request about one patient, so requests can
be linked to each other but not to a name without the server's key. That is pseudonymous, not
anonymous: dates and patterns, combined with other data, could still point to someone.

**Twilio** (only when live texting is turned on; see `docs/SAFETY.md`) sees the contact's number,
Vera's sending number and the whole message, including the location link. Phone carriers see the
message too. If the contact opens the link, Google Maps sees the coordinates.

**An approved clinician** sees what the dashboard shows: the patient's display name, the summary
(counts, distress, triggers, themes, and health days while health sharing is on), insights while
analysis is on, and every reflection with its decrypted text and fields. Approval covers the
**whole history** (every journal key version, and summaries of up to 365 days), not just entries
made after approval. A clinician can copy or screenshot anything they see. Revoking stops future
access; it can't take back what was already seen.

**A revoked clinician** is refused (HTTP 403) on their next request for that patient's data, and
each refused attempt is added to the patient's audit log. Section 8 covers what they may still
hold.

## 7. Passwords, keys and signing in

- **The password stays on the device.** The app runs Argon2id (libsodium `crypto_pwhash`,
  Argon2id13, opslimit 2, memlimit 64 MiB: the "interactive" limits) with a random 16-byte salt.
  The 64-byte result is split. The first 32 bytes are the key-encryption key (KEK), which never
  leaves the device. The last 32 bytes are the login secret (`password_auth_key`), sent at sign-in.
- **The server hashes the login secret again** with Argon2id (argon2-cffi: time cost 3, 64 MiB,
  parallelism 4, its own random salt; set by the `ARGON2_*` variables). A stolen database holds
  nothing that signs in directly.
- **Finding out who has an account.** For an email without an account, `GET /auth/params` returns
  a fake salt that is the same every time (made from the email with a server key), so the answer
  looks like a real account's. A wrong password and an unknown email get the same error, and the
  server spends about the same Argon2id time on both. Limit: registering with an email that is
  already taken answers 409, so registration does show whether an email has an account, as on
  most sites.
- **Rate limits:** 5 failed sign-ins per email and 30 per IP address in 15 minutes. They are kept
  in memory, so they reset when the server restarts and aren't shared between server processes.
  Behind a reverse proxy, the per-IP limit only works if uvicorn is told the real client address
  (`--proxy-headers`).
- **No password reset, recovery or change.** The KEK comes from the password, so without the
  password nobody can open the private key or the journal. A forgotten password means a new
  account. Production would need a recovery key the patient keeps somewhere safe, and a
  change-password flow that re-wraps the private key.
- **Tokens** are signed JWTs (HS256 with `JWT_SECRET`) that last 7 days for patients and 12 hours
  for clinicians. Every request loads the account from the database again, so a deleted account's
  token stops working at once, and every clinician request re-checks the link. But there is no
  list of revoked tokens: signing out deletes the token on the device, and a stolen token keeps
  working until it expires (or until `JWT_SECRET` is changed, which signs everyone out).
- **Keys on devices:** the phone keeps the private key in `expo-secure-store` (the iOS Keychain or
  the Android Keystore). The dashboard keeps keys in memory only (see `docs/DECISIONS.md`).

## 8. Sharing with clinicians, and the old-key limit

How sharing works:

1. The patient creates an invite code: 8 characters from a 31-character alphabet, single use,
   expires after 24 hours. The server stores only a keyed hash of it. Each clinician account gets
   10 wrong tries per 15 minutes.
2. The clinician enters the code, which sends a request. Nothing is shared yet.
3. The patient sees the clinician's name, email and key fingerprint, and approves or denies.
   Approving seals every journal key version to the clinician's public key.
4. Every clinician request for the patient's data re-checks the link in the database and writes
   an audit entry.

Revoking (`DELETE /sharing/clinicians/{id}`) deletes the clinician's key grants and marks the link
revoked in one database transaction. From the next request on, the clinician gets 403 for that
patient's data. The patient app then creates a new journal key version, sealed only to the
patient and the clinicians who still have access, and uses it for every new entry.

**The honest limit:** revoking can't take back what the clinician already has. A clinician who
downloaded an old journal key (the dashboard does this to show reflections) and kept a copy of
it, together with the ciphertext or the text they saw, can still read those older entries. They
can't get anything new through the API, and entries written after the rotation use a key they
never had. Re-encrypting old entries under the new key wouldn't help against someone who already
copied them. The dashboard keeps keys and data in memory only and wipes them on a 403, which
protects against accidents, not against a clinician who deliberately keeps copies.

## 9. Settings that change what is shared

| Setting | Default | What it does |
|---|---|---|
| Analysis (`analysis_enabled`) | Off | Off: the ML insights service is never called, and the insights endpoints answer `{"disabled": true}`. On: each insights request sends the structured history (section 3). It doesn't change check-ins or quick logs, and doesn't stop the server from reading structured data for the clinician summary. |
| Save check-in transcripts (`save_context_transcripts`) | Off | Off: the server refuses (409) to store a transcript. On: the app stores it E2E encrypted. |
| Health sharing (`health_sharing_enabled`) | Off | Off: the server refuses (409) new health data, and the days already synced are left out of the clinician summary and the insights at once, but stay on the server. `DELETE /health/daily` deletes all of them and turns sharing off. |

## 10. The audit log: what it records, and its limits

The patient sees (`GET /sharing/audit-log`), with the time and the clinician's name:

- sharing events: `access_requested`, `access_approved`, `access_denied`, `access_revoked`, and
  `access_refused` (a revoked clinician asked for the patient's data again);
- every clinician read: `viewed_patient_list`, `viewed_summary`, `viewed_insights`,
  `viewed_reflections` (with how many entries) and `downloaded_keys`.

Limits:

- It records what the server **sent**, not what a person read. `Reflections (36)` means 36
  encrypted entries were downloaded.
- It can't see what happens on the clinician's screen afterwards (copies, screenshots, notes).
- It doesn't record reads by the server's operator or by anyone with database access.
- It lives in the same database and is written by the same server, so someone with write access to
  the database can change or delete entries. It isn't append-only or signed.
- If a clinician deletes their account, their entries stay in the patient's log, with the name
  shown at the time.

## 11. Deleting data

`DELETE /me` (the app's "Delete all my data") removes the account and every row tied to it in one
transaction: check-ins, reflections, health days, trusted contact, settings, invites, links,
key grants (the patient's own and those sealed to others) and the patient's whole audit log.
`tests/test_delete_me.py` counts the rows in every table before and after. For a clinician
account it removes the account, its links and every key grant sealed to it; patients keep their
audit entries about that clinician.

What deletion can't reach:

- **Backups.** The prototype makes none. A real deployment would keep deleted data until its
  backups expire, unless each user's data had its own key that is destroyed on delete
  (crypto-shredding).
- **The disk.** PostgreSQL marks deleted rows as free space and reuses it later (`VACUUM`); it
  doesn't wipe the bytes at once. Most of those bytes are ciphertext.
- **Copies other people already have:** what approved clinicians saw or saved, what the ML service
  processed (by contract it keeps nothing), and text messages already sent.
- **Server logs.** They hold no bodies, but access lines with IP addresses and paths stay until
  the logs are rotated.
- What the app keeps on the phone is cleared by the app itself.

## 12. Logs

- Nothing logs request or response bodies.
- The access log keeps the method, path, status and client IP address, but replaces the query
  string with `[redacted]` (otherwise `/auth/params?email=...` would log an email). Paths can
  contain ids, for example a patient id in a clinician request.
- Crash logs keep where the error happened (file, line, function) and the exception type, but not
  its message, which could quote a value.
- Validation errors (422) name the field and the problem, never the value that was sent.
- Database errors don't print the values in the query (`hide_parameters=True`).
- ML and Twilio failures log what failed (the ML function, the error type or HTTP status, or which
  response field didn't match the contract), never the data that was sent.
- Responses carry `Cache-Control: no-store`, so browsers and proxies don't keep copies.

`tests/test_privacy_logging.py` checks these.

## 13. Other known limits

- **No TLS in the prototype.** Everything runs over plain HTTP on localhost. "Encrypted in
  transit" becomes true only when a reverse proxy or hosting platform terminates TLS in front of
  uvicorn, and the database and ML connections use TLS too. Over plain HTTP on a shared network,
  others could read the traffic: the login secret, and during processing the media and the text.
- **Clinicians aren't verified.** Anyone can create a clinician account with any name. What
  protects patients is that they have to hand over an invite code and then approve, after seeing
  the name, email and key fingerprint. Share codes in person or through a channel you trust.
- **One server key for all structured data,** read from an environment variable. There is no key
  management service, no per-user key and no tool to rotate `DATA_ENCRYPTION_KEY` (the `a1:`
  prefix leaves room for a new format). Losing or changing the key makes the stored structured
  data unreadable.
- **Bystanders.** A check-in's audio can include other people's voices, and they haven't agreed to
  it. Vera keeps no audio, and keeps the words only if the patient turns on saving transcripts.
  Laws about recording conversations differ from place to place.
- **Rate limits** are in memory and per process (section 7).
- **Demo accounts aren't secret.** The seed uses one public password (`vera-demo-2026`) and
  derives the demo accounts' keys from public labels, so a reseed recreates the same keys. Anyone
  with the repo can decrypt the seeded reflections. That is fine for synthetic data and wrong for
  anything else. Real accounts get random salts and keys.

## 14. What a production version would add

- TLS everywhere: a reverse proxy in front of uvicorn, TLS to PostgreSQL and the ML service, HSTS.
- Key management: `DATA_ENCRYPTION_KEY` in a key management service or HSM with envelope
  encryption and rotation, and per-user data keys so that deleting a key deletes that user's data
  everywhere, backups included (crypto-shredding).
- Encrypted disks and backups with a retention limit; encrypted swap or none.
- Account recovery with a recovery key the patient keeps, and a password change. Possibly OPAQUE
  (an asymmetric PAKE), so the server never sees even the login secret.
- Two-factor sign-in, at least for clinicians; a token deny list and shorter sessions.
- Clinician verification (licence checks, organization accounts) and key transparency, so public
  keys can't be swapped without anyone noticing.
- An append-only, tamper-evident audit log kept apart from the main database.
- Rate limits in a shared store (for example Redis), and limits on registration.
- On-device ML for speech-to-text and extraction, to remove the plaintext moment in section 3.
- For HIPAA: Business Associate Agreements with the hosting provider, Twilio and the ML host; a
  risk analysis; written policies; breach procedures; access reviews; training.

## 15. HIPAA statement

Vera is **designed around HIPAA principles**: minimum necessary sharing, access the patient
controls, an audit trail of who saw what, encryption at rest (and, in a real deployment, in
transit), and a delete that really deletes. It is **NOT HIPAA-compliant as a prototype**. It has no
Business Associate Agreements, no risk analysis, no administrative or physical safeguards, no TLS,
no backups or disaster recovery plan, and no outside review. Use it only with synthetic data. The
seeded demo data is fictional, every demo account has `is_synthetic: true`, and both apps label
it "Synthetic demo data".

## 16. Where these claims are tested

| Claim | Test file (in `backend/tests/`) |
|---|---|
| Structured columns hold ciphertext; padding; tampered or swapped values fail; NULL stays NULL | `test_at_rest.py` |
| E2E round trip and key rotation; a wrong password gets nowhere; malformed ciphertext is refused | `test_crypto_e2e.py` |
| Uploads never touch the disk; analysis stores nothing; transcripts only with the setting on | `test_checkins.py` |
| Speech-to-text and extraction store nothing | `test_reflections.py` |
| Revoking is immediate; rotation works | `test_revoke_flow.py` |
| Deleting removes every row | `test_delete_me.py` |
| Analysis off never calls the ML service; insights get structured history only; health only with sharing on | `test_clinician.py` |
| Fake salts, the same error for wrong password and unknown email, rate limits, only a hash stored | `test_auth.py` |
| Logs hold no secrets or text; query strings and exception messages removed; values never echoed | `test_privacy_logging.py` |
| Texting is a dry run by default; tests can't reach the network | `test_safety.py` |
