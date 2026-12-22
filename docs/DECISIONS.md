# Decisions

Each significant choice, why we made it, and what it costs. Newest at the bottom.

### D1. Monorepo: `backend/`, `mobile/`, `dashboard/`, `docs/`
One repo, so the API, both clients and the docs change together. No shared package between the two TypeScript apps. The duplication (types, the crypto helper) is small and keeps each app buildable on its own.

### D2. Backend: FastAPI + SQLAlchemy 2 + Postgres; tests on SQLite
Python so the ML teammate can work in the same language. Postgres in production (`docker-compose.yml` starts one). The test suite runs on in-memory SQLite so anyone can run `pytest` without installing Postgres. Models only use portable column types. **Cost:** a Postgres-only bug wouldn't show up in tests. Run the app on Postgres before the demo.

### D3. Tables created on startup, no migrations yet
`Base.metadata.create_all` at startup. Fine for a prototype; add Alembic before the schema has real data to preserve.

### D4. Code is Python 3.9-compatible
The dev machine has Python 3.9 (Xcode's). Code uses `Optional[...]` rather than `X | None` and lower-bound-only dependency pins, so it also runs on 3.11+.

### D5. One ML module with a mock switch
`backend/ml_client.py` is the only file that talks to ML. `USE_MOCK_ML=true` returns realistic mocks from `ml_mocks.py`; `false` POSTs JSON to `ML_BASE_URL`. Responses are validated with pydantic, so a contract mismatch fails loudly instead of showing garbage. See [ML_CONTRACT.md](ML_CONTRACT.md).
- `get_insights(patient_id, data)` takes the structured data as an argument instead of the ML service querying our database. That keeps a clean privacy boundary: the ML service only sees what we send.
- `directed_at_user` is `"yes" | "no" | "unclear"` rather than a boolean, so the model can say it doesn't know.
- Mock scenarios can be forced per request with an `X-Mock-Scenario` header (Settings → Demo tools), so every UI state can be shown on cue. Ignored when real models are on.

### D6. ML text is checked against the language rule on the backend
Model-written sentences are shown to patients, so `ml_client` replaces any that contain judging or diagnostic language. This is defence in depth; the ML service should still follow [LANGUAGE.md](LANGUAGE.md).

### D7. Media goes up as base64 JSON, not multipart
Multipart uploads in Starlette spill to a temporary file on disk above 1 MB. JSON keeps audio and images in memory so we can truthfully say they're never written to disk. **Cost:** about 33% bigger uploads; there's a 16 MB request cap.

### D8. "Last 15 seconds": in-memory rolling buffer, opt-in
The spec wants the 15 seconds *before* the press. We use `expo-audio`'s PCM stream into a 15-second ring buffer in memory, downsampled to 16 kHz mono, only while the app is open **and** "Keep the last 15 seconds ready" is on (iOS shows its mic indicator). If it's off, a check-in listens for the next 15 seconds instead (5 s in demo mode). **Why not always-on:** a phone that silently records in the background is a privacy and battery problem, and iOS would need a background audio mode, which App Review scrutinises. The better long-term answer is a mic on the badge with its own RAM-only buffer (v2 in [BADGE_BLE_SPEC.md](BADGE_BLE_SPEC.md)).

### D9. Check-in flow order
Press → audio is grabbed instantly and sent → distress rating (while it's analysed) → optional photo → results → optional grounding → distress after → save. Rating *before* is one tap with Skip, so it doesn't delay someone who's struggling.

### D10. Discreet output: never out loud
Results show on screen, with a vibration pattern (1 / 2 / 3 pulses) so they can be felt without looking. "Read aloud" is **off by default**, and even when on it only speaks if earbuds or headphones are connected at that moment (see D27). Otherwise the result says "Not read aloud" and nothing plays.

### D11. E2E encryption design
libsodium everywhere; see [PRIVACY.md](PRIVACY.md). A per-patient journal key is sealed to each reader's X25519 key. Password-wrapped private-key backup so a reinstall doesn't lose the journal. **Key rotation on revoke** re-encrypts everything on the phone. That's heavier than just deleting the envelope, but it's the only way a revoked clinician's cached key stops working. Writes with an old key version are refused (409), so a stale device can't keep using a revoked key.

### D12. AES-256-GCM application-level encryption for structured data
A SQLAlchemy column type encrypts JSON fields with a server key (`DATA_ENCRYPTION_KEY`), prefixed `v1:` for future key rotation. Timestamps and IDs stay plaintext so the database can sort and join. Charts are computed in Python, which is fine at this scale. In production you'd *also* use disk encryption on the database host.

### D13. Auth: Argon2id + JWT
Argon2id password hashes; 12-hour JWTs with a per-user `token_version` for instant invalidation. No refresh tokens or login rate limiting yet (listed in PRIVACY.md).

### D14. Access is checked on every request, no caching
`active_grant_or_403` queries the grant every time, so revoke is immediate. The dashboard also polls a non-audited endpoint every 20 s so a revoked clinician sees "access removed" without reloading.

### D15. Mobile: Expo SDK 58 dev build, Expo Router, Zustand
Dev build (not Expo Go) because HealthKit, BLE and libsodium are native. Expo Router for screens (`mobile/src/app`). Zustand for state; SecureStore (Keychain/Keystore) for the token, private key, journal key and preferences.

### D16. libsodium on React Native: `react-native-libsodium`, with a patch
It's the maintained JSI binding with the API we need (pwhash, sealed boxes, XChaCha20). **But** v1.7.0 doesn't compile on React Native 0.82+ (bridgeless only): it uses the removed `RCTCxxBridge`. `mobile/patches/react-native-libsodium+1.7.0.patch` gets the JS runtime from `RCTBridgeProxy` instead; `patch-package` reapplies it on every `npm install`. Also, its `'text'` output format always throws, so we decode bytes ourselves. **Check for an upstream fix before upgrading.** Android: the Java module wasn't changed and hasn't been built or tested.

### D17. HealthKit: `@kingstinct/react-native-healthkit`, not `react-native-health`
`react-native-health` is flagged unmaintained and untested on the New Architecture (which RN 0.88 requires). The kingstinct library is maintained and built for it. Costs one extra native dependency (`react-native-nitro-modules`). Steps use HealthKit statistics queries so iPhone + Watch steps aren't double-counted. Android Health Connect isn't implemented.

### D18. 988 calling differs by platform
- **Android:** with the `CALL_PHONE` permission (asked at runtime), triple tap places the call directly via `Intent.ACTION_CALL` (`expo-intent-launcher`). If refused, it opens the dialer.
- **iOS:** Apple doesn't let apps place calls without confirmation. Opening `tel:988` shows the system "Call 988?" prompt and the user taps once more. The countdown screen says so.
- Both paths go through a 5-second cancel window first. The on-screen "Call 988" button on the home screen opens the dialer immediately (one tap), since it's a deliberate on-screen action.
- 988 is US-only. A non-US deployment needs local numbers.

### D19. Trusted-contact texting: from the phone by default (superseded in part by D24)
Originally Twilio-first. Now the default is the phone's own Messages app (D24); Twilio (plain `httpx`, no SDK, 5 alerts per 10 minutes) is an opt-in setting. Location is used for that message only and isn't stored.

### D20. Clinician dashboard decrypts in the browser
Patient pages are client components. Ciphertext and envelopes are fetched with the clinician's token and decrypted with `libsodium-wrappers-sumo` (the "sumo" build is needed for `crypto_pwhash`). The Next.js server never sees patient data. Charts use Recharts (one dependency, about 100 KB gzipped). Hand-drawn SVG was the alternative, but four chart types made Recharts worth it.

### D21. The dashboard is not emergency monitoring
Stated on every patient page. No alerts, no real-time feed. The risk-flag response happens on the patient's phone (the support screen), not on the clinician's side.

### D22. Synthetic demo data
`python -m scripts.seed_demo` creates four personas with 60 days of data and built-in patterns. Every row has `is_synthetic=true`, and both UIs show a "Synthetic demo data — not a real person" label. Demo passwords are test values in the seed script. Re-running replaces only synthetic accounts.

### D23. Upstream workaround: Expo dev launcher on Xcode 27.0
`expo-dev-launcher` 58.1.0 uses a SwiftUI API that only exists in the iOS 27.1 SDK but gates it on compiler version, so it fails to build on Xcode 27.0. `mobile/patches/expo-dev-launcher+58.1.0.patch` removes that (cosmetic) toolbar tweak. Drop the patch once the team is on Xcode 27.1+ or Expo ships a fix.

### D24. Double tap texts 1–3 contacts from the phone's own number
Settings → Trusted contacts holds up to three people, one message, and an "Add my location" toggle. Double tap opens the phone's Messages compose sheet addressed to all of them, with the message, a map link and the time filled in. **The user has to tap Send:** neither iOS nor Android lets an app send a text silently (on Android, `SEND_SMS` is restricted by Google Play to default SMS apps). What we gain: the text comes from the user's own number (contacts recognise it), and location never touches Vera's server. "Send without opening Messages" (off by default) sends through Twilio instead, with no tap but a Vera number; anyone Twilio can't reach falls back to the compose sheet. Location permission is asked when contacts are saved, not mid-alert. A 10-digit number is assumed to be US (+1) since 988 is US-only. Old single-contact rows are read transparently.

### D25. Quick logs link to the latest check-in
When an entry is created, the server links the patient's most recent check-in from the previous 2 hours (`journal_entries.checkin_id`, `ON DELETE SET NULL`), and the entry carries that check-in's result (sound source, distress before/after; never its transcript). Two hours because an older check-in is probably about something else. **Schema change:** there are no migrations (D3), so delete `backend/vera-dev.db` (or `docker compose down -v`) and re-seed.

### D26. Theme shifts over time
The extractor has a `commanding voice` theme (separate from `commenting voice`). The patient's journal shows a "How your themes are changing" card (last 3 weeks vs the 3 weeks before, counted on the phone). The insights mock adds a `Shift toward "<theme>" reflections` flag for the clinician. Alex's synthetic data shifts toward commanding voices in the last 3 weeks so the demo shows it.

### D27. Earbud detection: a small local native module
`mobile/modules/vera-audio-route` (no third-party dependency, ~40 lines of Swift/Kotlin) reports whether audio would go to earbuds or headphones (wired, Bluetooth, USB). Car audio, AirPlay and the speaker count as "out loud". While speaking, Vera pauses the mic stream: the stream holds iOS's audio session in record-only mode (nothing can play), and the buffer shouldn't capture Vera's own voice. **Untested with real earbuds** (the simulator has none); a Bluetooth speaker that reports as A2DP would be treated as earbuds.

### D28. Visual design: warm, soft, rounded (superseded for the patient app by D29)
Both apps share one palette (cream `#F5F1EB`, walnut `#8A5A3B`, olive and lavender accents; every text pair passes WCAG AA, lowest 4.8:1), the Urbanist typeface, pill buttons, 26–34 px card radii, soft warm shadows and small motion (fade-and-lift on screens, a slow "breathing" halo on the badge, a press spring, a pulsing countdown dial). Motion uses React Native's built-in `Animated` with the native driver, so no Reanimated setup. Red still appears only for crisis actions (988 and the support screen). The distress scale runs olive → sand, never red. **Dependencies added:** `@expo-google-fonts/urbanist` (~400 KB of fonts, loaded at runtime), `@expo/vector-icons` (Ionicons only, ~0.4 MB font), `expo-font` (already in the native build). The dashboard uses `next/font/google`, which is built into Next and self-hosts the font at build time. The alternative was the system font and no icons: free, but noticeably plainer.

### D29. Patient app redesign and the 988 header button
The patient app moved to a quieter look: near-white background (`#F7F7F5`), ink text and black primary buttons, hairline borders instead of shadows, pastel tiles only on the home screen's Quick log and Journal shortcuts, and one dark Check in card as the single bold element. Removed: background gradients ("aura"), the breathing halo, looping motion and status pills. Tokens are in `mobile/src/ui/theme.ts`. The crisis action moved from a large row on the home screen to a small `988` button in the top bar of every screen (`mobile/src/ui/CrisisButton.tsx`). It runs the same 5-second cancel window as a badge triple tap. Which side it sits on is a setting under Demo tools (`crisisButtonSide`, default right) while both are compared. **No dependencies added.**

### D30. The coping coach keeps no state on the ML service
The ML team's coach (a LinearThompson contextual bandit over 9 situation features) saved one person's model to `model.json` on the ML host. That breaks "the ML service stores nothing" and only works for one user. Instead Vera keeps each patient's model encrypted at rest (`coping_profiles`, `EncryptedJSON`) and sends it with every `suggest_coping` / `rate_coping` call; the service returns the updated model and forgets it. Same algorithm and features, so the ML team's research results carry over. **Tradeoff:** each call carries the model (a few KB), and two check-ins rated at the same moment could race; for one person's phone that doesn't happen in practice.

*Reviewed Dec 22, 2026.* A folder of coach files per patient on the ML host (named by a hash of the patient id, with `forget_coping` to clear it) was considered again for the check-in change in D39 and not done: it would put unencrypted per-patient data on a second machine that account deletion then has to reach. The current design covers the same needs: a rating only ever reaches the signed-in user's own model, and deleting the account deletes the model in the same transaction.

### D31. The voiceprint lives in Vera, encrypted, and goes with each audio check
"Teach Vera my voice" sends ~12 s of reading aloud to `enroll_voice`, which returns 192 numbers (SpeechBrain ECAPA). Vera stores only those, encrypted (`voice_prints`), and sends them with `analyze_audio`. The recording is never kept. This replaces the ML repo's single `voiceprint.json`, which also cached a missing voiceprint as `None` and failed when SpeechBrain wasn't installed. A voiceprint is biometric-derived data: it is listed in PRIVACY.md, "Forget my voice" deletes it, and so does Delete all my data. **Tradeoff:** ~2 KB more per audio request. **Dependency (ML side):** `speechbrain` added to the ML repo's `models` extra (~80 MB model download; torch was already there).

### D32. Coping wording lives in the app, keyed by strategy id
The ML service returns only an id (`hum`, `reach_out`…). The words are in `mobile/src/copy/strings.ts` (`S.coping.strategies`) so they pass `check:copy` and get reviewed with everything else; an unknown id is treated as "no suggestion". Changes from the ML team's toolkit text: `postpone` drops "I'll remind you at 6" (Vera has no scheduled notifications), `music` says "put on a song that calms you" (Vera has no playlist), and `reach_out` opens a **blank** text to the trusted contacts, never the double-tap alert message: the person writes it and taps Send. `reach_out` is only offered once the person has set up trusted contacts (`/coping/suggest` drops it otherwise; the live test showed Try it could only end in an error). The clinician approves or turns off each idea on the dashboard (`PUT /clinician/patients/{id}/toolkit`, audited). Grounding and slow breathing stay available as the patient's own choice when the coach has nothing to suggest or can't be reached. **Tradeoff:** wording and the ML toolkit can drift; the id list in `ml_client.COPING_STRATEGIES` is the join point.

### D33. Badge camera and mic go over Wi-Fi; the token over bonded Bluetooth
15 s of audio is ~480 KB, too slow over BLE. The badge (Pi Zero 2 W) serves `/room_audio` and `/frame` on the local network. Media URL (`7e5a0007`) says where; Media Token (`7e5a0008`, encrypted read, so only the bonded phone can read it) is sent as `X-Badge-Token`. Nobody types a token. The phone fetches at the instant of a single press (4 s timeout) and falls back to its own mic and camera. The badge photo is **off by default** (Settings → Badge); when on, the phone's photo step is skipped. Simulators have no Bluetooth, so Demo tools has a "Pretend badge" address for a laptop running `badge_server.py` with `BADGE_FAKE=1`. **Tradeoff:** plain HTTP on the LAN, so D36 encrypts the bodies; `NSLocalNetworkUsageDescription` was added to `app.json`, so the dev client needs a rebuild.

### D34. Breathing plays on the badge motor, with an on-screen fallback
Haptic Command gets two forms: `FE inhale/100ms exhale/100ms cycles` (default `FE 28 3C 06`, 4 s in, 6 s out, one minute) and `00` (stop). The app's breathing screen (`mobile/src/ui/Breathing.tsx`) animates a circle, taps the phone at each change and, when a badge is connected, starts the same rhythm on the motor; leaving early sends `00`. With Reduce Motion on, the circle stays still. **No dependencies added** (React Native `Animated`, `expo-haptics`).

### D35. What the check-in tells the coach, and unknowns stay unknown
`people_nearby`: a person in the photo (≥ 0.6) or `source_label = person_nearby` → true; a confident photo with no person → false; otherwise null. `others_talking`: any speech that isn't the person's own voice, **including a TV**, so the coach never wrongly says "no one else was talking"; null if the sound check failed. `sleep_hours` comes from Apple Health only when sharing is on. `noisy` is worked out on the phone from the check-in's sound (RMS ≥ 0.05, the coach's own cut-off), so only the yes/no leaves the phone; null if there was no sound. `at_home` stays null: see D38. `check_reminder` ("the check didn't pick up anyone else talking") can only appear when both are positively false. **Tradeoff:** that idea is rarely offered without a photo. That's on purpose.

### D36. Badge sound and photo are encrypted on the Wi-Fi, with a key only Bluetooth carries
D33's token alone stopped casual requests but not someone on the same network reading the HTTP traffic. The badge now encrypts `/frame` and `/room_audio` with XChaCha20-Poly1305 (libsodium, the same cipher as journal text) under a 32-byte Media Key that the phone reads over bonded Bluetooth (`7e5a0009`, encrypted read). The key never crosses the Wi-Fi, so a sniffed token gets only ciphertext. Each body binds what it is (`frame` / `room_audio`) as additional data, and the phone drops anything that doesn't decrypt instead of using it, so a device pretending to be the badge can't inject sound or a photo. `setup_pi.sh` writes the key to `/etc/vera-badge.env`. **No app dependencies added** (`react-native-libsodium` was already there); the Pi gets `python3-nacl` from apt. **Tradeoff:** HTTPS with a pinned certificate would also hide which URLs are fetched; with no domain or CA on a home network, this is simpler and the content is what matters.

### D37. Quick log can turn speech into text on the phone; extraction always runs on the phone
Before, a Quick log recording went to the server to be transcribed and the text went back up for extraction, so the words passed through the server in plaintext (inside TLS) even though the saved copy was end-to-end encrypted. Now:
- **Extraction** (type, theme, triggers, distress, risk flag) runs on the phone, always (`mobile/src/journal/extract.ts`). It's a copy of the ML repo's keyword rules; `npm run check:extract` compares it with cases labelled by the Python version. As a side effect the risk check and support screen work offline.
- **Transcription** runs on the phone once the person downloads the model in Settings → Speech to text on this phone (`whisper.rn`, Whisper base.en quantised, ~60 MB, checked by size and MD5 before it's loaded). The recording stays in memory; whisper.rn takes the raw samples. If on-phone transcription fails, Vera asks the person to type rather than quietly sending the audio to the server.
- Without the model, recordings still go to `/journal/transcribe` as before, and the screen says so.

**Dependency:** `whisper.rn` (~26 MB package, native, so a dev-client rebuild; no other packages). Alternative considered: Apple's on-device speech recognition (`expo-speech-recognition`), which has no download but needs the recording written to a file or takes over the mic, differs from the server's Whisper, and can't be tested in the simulator. **Tradeoffs:** a 60 MB download and some battery; the ML team can't upgrade extraction server-side without the app (`/v1/extract_journal` stays in the contract, but the app no longer calls it); check-in sound and photos still go to the ML service, because sound and object recognition aren't on the phone.

### D38. The coach doesn't know whether the person is at home

The coach has an `at_home` input, but Vera doesn't ask for location. Getting it would mean location permission (or the Wi-Fi network name, which iOS also gates behind location), and an app that tracks where someone is is a poor fit for people who may already fear being watched. **Tradeoff:** the coach learns a little slower about strategies that only suit home. If it's wanted later, the gentler path is a one-tap "I'm at home" on the check-in, never background location.

### D39. Check-in order: results, breathing, one idea, "Did that help?"
Breathing now follows the results by itself, then one coping idea, then "Did that help?" on its own screen, then the distress rating. Every step can be skipped. If the words picked up may be threatening (`context.threat = "possible"`), the support screen opens first and breathing waits for a tap; the same if that result arrives late. During each in-breath the app writes `FF 05 14 14` to the badge at 0 s and 2 s (5 pulses each, 200 ms on and off) and pulses the phone the same way; nothing buzzes on the out-breath. This replaces the single `FE` command from D34, which also marked the out-breath. Leaving the screen, opening 988 or locking the phone stops the ring and sends `00`.

Never suggested for now: `postpone` (Vera has no reminders), and `music` and `check_reminder`, because the backend always sends `earbuds` and `check_shown` as false. The dashboard says so next to each one. `reach_out` still opens a blank text. It does not open the double-tap alert screen, because that screen starts a countdown and can send by itself when "Send without opening Messages" is on. **Tradeoff:** the badge needs 12 writes a minute instead of one, so a dropped connection stops the buzzing part way; the ring on screen carries on. **No dependencies added.**

### D40. A wider word list for the risk flag
A test on Dec 22 showed the risk flag missed most indirect wording, and never matched the curly apostrophes iPhones can type. The list in `mobile/src/journal/extract.ts` and its twin in the ML repo now cover far more ways of saying it, including self-injury, not feeling safe tonight, and thoughts of hurting someone else. On 1,000 crisis-forum posts not used to write it, it flags 46% (was 32%); on ordinary posts, false alarms went from under 1% to 1.5%. **Alternative:** a small text classifier, which would likely catch more but needs a new model on the phone and proper review first. **Tradeoff:** a few more people see the support screen when they didn't need it, and it still misses many real cases, so the 988 button stays on every screen and nothing in the app or its description should promise detection. Not reviewed by a clinician.

### D41. Rotate from a complete snapshot

The patient app reads every encrypted item from `GET /keys/rotation-items` after a revocation. The ordinary journal and check-in lists keep their display limits. Each replacement in `POST /keys/rotate` includes the item's `previous_nonce` so the server can reject a stale snapshot if another device edited a reflection. PostgreSQL serializes rotation and conflicting writes on the patient row. SQLite tests cover sequential changes but do not exercise PostgreSQL locking.

Update the API and mobile client together. The full snapshot costs memory on the phone, and the 16 MiB upload limit still applies. Revocation blocks access even if rotation needs a retry.

### D42. Clear sensitive state at account boundaries

Sign-in waits for the patient's journal key before saving the session token. Signing out or expiring a session clears local preferences, pending media and in-memory recordings. The next person starts with capture and server alerts off. Returning users must re-enable their preferences after signing in again. Removing synced health days also removes cached insights. If sharing changes during analysis, the server discards the result.

### D43. Count down only while Cancel is visible

Leaving the alert or call screen, including putting the app in the background, stops its timer. Returning starts a fresh five-second window. This can delay an action after an interruption, but keeps the full cancellation window available. A flagged quick log opens support immediately, even while the network save is pending.
