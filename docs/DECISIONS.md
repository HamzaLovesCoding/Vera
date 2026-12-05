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
