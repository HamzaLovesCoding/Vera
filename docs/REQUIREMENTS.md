# Vera requirements (from the team's brief, verbatim)

I'm a high school student on a 4-person team building "Vera" for the Presidential AI Challenge (Track II, technical). Build the full software system EXCEPT the AI/ML models, which my teammate is building separately. Every ML call must go through a clean interface with realistic mock responses so we can plug in the real models later by flipping one config flag.

## What Vera is
A wearable badge + phone app for people with schizophrenia-spectrum conditions who experience voices that sound external, or who sometimes misread what others say as threatening. One button press tells them, calmly, what the badge's sensors detected and helps them feel grounded. It NEVER tells the user their experience "isn't real" — clinicians we consulted said the goal is reducing distress, not arguing with the experience. Check-ins and reflections build a private log the user can optionally share with their clinician.

## Components to build
1. Patient mobile app — React Native (Expo dev build, NOT Expo Go, because we need HealthKit and Bluetooth). iOS first, Android-compatible.
2. Clinician web dashboard — Next.js + TypeScript.
3. Backend API — Python FastAPI + PostgreSQL (Python so my ML teammate can integrate easily).
4. Badge simulator inside the app — the hardware isn't built yet, so add an on-screen simulator with the four button inputs. Also define the real Bluetooth LE interface (GATT service + characteristic for button events) in a spec doc so our hardware teammate can match it with an ESP32 or Raspberry Pi.

## Button controls (badge, single button)
- Single press → Check-in
- Long press (2 sec) → Quick log (voice reflection)
- Double tap → Text trusted contact
- Triple tap → Call 988
Double and triple tap: badge/phone vibrates to confirm, then a 5-second cancel window on the phone before anything is sent.

## Features
1. Check-in (single press): send the last 15 seconds of audio + one camera frame to the ML interface. Display results in calm, plain language:
   - Audio: speech detected yes/no, transcript, likely source (TV, phone speaker, next room, etc.), whether it was the user's own voice
   - Context check: when real speech was detected, show the EXACT words plus a neutral reading (e.g., "This was said to someone else, about lunch. No threat detected."). If the ML returns "unclear," say unclear — never guess.
   - Vision: scene description, with a visible "not sure" state when confidence is low
   - Grounding step: a guided 5-4-3-2-1 exercise using the objects the vision result detected
   - Output must be discreet: phone screen + optional earbud audio + vibration patterns. Never play results through a loud speaker by default.
   - LANGUAGE RULE (enforce in all UI copy): report what sensors detected ("The mic didn't pick up speech nearby"), never judge the experience ("That wasn't real"). Put all user-facing strings in one file so we can review them.
2. Quick log (long press): user records a voice reflection — what they experienced, how it felt, whether the voice seemed outside or inside their head. Send to the ML transcription/extraction interface, save the TEXT, delete the audio. User rates distress 1–5 before the check-in and again after. User can edit entries later.
3. Journal view: timeline of entries with extracted fields (type: voice / vision / misreading someone; theme; distress; triggers) from the ML interface. Show distress before vs. after check-ins.
4. Safety:
   - Double tap: text a preset message + current location to a trusted contact the user chose during setup. Use Twilio from the backend (iOS doesn't let apps send SMS silently); fall back to the native SMS compose sheet if Twilio isn't configured.
   - Triple tap: call 988. Android: place the call directly with the CALL_PHONE permission. iOS: open the dialer with 988 pre-filled (Apple doesn't allow auto-dialing) — handle both and document it.
   - If the ML journal extraction returns risk_flag=true, immediately show a calm screen with 988 and the trusted contact button. Never diagnose.
   - Crisis resources (988) always reachable in one tap from the home screen.
5. Clinician dashboard:
   - Patient generates an invite code; clinician enters it to request access; patient approves. Patient can revoke anytime, and revoking takes effect immediately.
   - Views: episodes over time, distress before vs. after check-ins, top triggers, theme trends, and a "flags to discuss at next appointment" panel (from the ML insights interface). These are for reviewing trends, NOT emergency monitoring — say so in the UI.
   - Audit log the patient can see: which clinician viewed what, when.
6. Apple Health integration: with explicit permission, read sleep, resting heart rate, HRV and daily steps via HealthKit (react-native-health or equivalent). Send to the backend for the insights ML. Include a toggle to stop sharing and delete synced health data.

## Privacy & security (judges will check this — take it seriously)
- Raw audio and images are never stored anywhere — process, then discard. Context-check transcripts saved only if the user chooses.
- Free-text reflections and transcripts: end-to-end encrypted with libsodium. Only the patient and clinicians they approve can decrypt (use public-key encryption to share keys with approved clinicians). The server stores ciphertext only.
- Structured data (timestamps, distress ratings, extracted categories, health metrics): encrypted at rest (AES-256) and in transit (TLS). The ML insights service can read it only if the user has turned on analysis.
- There is a real tradeoff between E2E encryption and server-side ML. Explain it clearly in docs/PRIVACY.md so our team describes it accurately — don't overclaim.
- Secure auth for patients and clinicians, hashed passwords, no secrets in the repo (.env.example only).
- "Delete all my data" button that actually deletes everything.
- Note in docs: designed around HIPAA principles; NOT HIPAA-compliant as a prototype.

## ML interface (mocked — do NOT build real models)
Create one module (backend/ml_client.py) with these functions, each calling an HTTP endpoint my teammate will host. Use the env var USE_MOCK_ML=true to return realistic mock data instead. Write docs/ML_CONTRACT.md with exact request/response JSON schemas so my teammate can build to it.
- analyze_audio(audio) → {speech_detected, transcript, source_label, own_voice, confidence}
- analyze_context(transcript) → {neutral_reading, directed_at_user, threat: "none"|"unclear"|"possible", confidence}
- analyze_vision(image) → {description, objects[], confidence, models_agree}
- transcribe_reflection(audio) → {text}
- extract_journal(text) → {type, theme, distress, triggers[], risk_flag}
- get_insights(patient_id) → {baseline_flags[], top_triggers[], distress_change, generated_at}
Mocks should vary realistically, including low-confidence, "unclear," and risk_flag cases, so every UI state can be demoed.

## Demo data
Seed script that creates 3–4 SYNTHETIC patient personas with ~60 days of check-ins, reflections, distress ratings and health data, with patterns built in (e.g., episodes rise after short sleep). Label all of it clearly as "Synthetic demo data" in both UIs. Never present it as real.

## How to work
- Build in this order: (1) backend + data model + ML mocks, (2) patient app with badge simulator and check-in flow, (3) quick log + journal, (4) safety features, (5) clinician dashboard, (6) HealthKit, (7) encryption hardening, (8) seed data + demo polish.
- Make reasonable decisions without stopping to ask, and record each significant choice in docs/DECISIONS.md.
- Monorepo: /mobile, /dashboard, /backend, /docs. README with setup steps a high schooler can follow, and a 4-minute demo walkthrough script (docs/DEMO.md).
- Write tests for the backend API, the encryption, and the access-revoke flow.
- Accessible, calm UI: large text, high contrast, soft colors, no alarming red except for the crisis screen.
- Do NOT write our competition narrative or essay — the rules require us to write it ourselves.
