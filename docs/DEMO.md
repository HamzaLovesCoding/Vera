# 4-minute demo walkthrough

This is a click-by-click run sheet for showing Vera. It is not a pitch: your team writes what you
say. Timings are a guide.

Everything shown is **synthetic demo data**, and both UIs label it that way. Say so out loud too.

## Before you start (5 minutes, not counted)

1. Start the database, backend, dashboard and app as in the top-level `README.md`.
2. Reset the demo so it starts clean: `cd backend && python -m seed --reset`.
3. Window A, the phone: the app's web preview at http://localhost:8081 (or the dev build on a
   phone). Sign in as `maya.demo@vera.example` / `vera-demo-2026`.
4. Window B, the laptop: the dashboard at http://localhost:3000. Sign in as
   `chen.demo@vera.example` / `vera-demo-2026`. Dr. Chen has a pending request to Maya.
5. Keep `EXPO_PUBLIC_DEMO_SAFE_MODE=true` and `SAFETY_DRY_RUN=true` (the defaults), so the
   988 and text steps show what would happen instead of calling or texting.
6. If you want a specific result on screen, long-press the "Badge simulator" title to open the
   demo scenario picker (it only works with mock ML).

## 0:00 to 0:20 — The home screen (Window A)

- Point out the "Synthetic demo data" banner, the badge simulator card and the one-tap 988 button.
- Explain the four gestures on the badge: single press, long press, double tap, triple tap.

## 0:20 to 1:30 — Check-in (single press)

1. In the scenario picker, choose `person_lunch`.
2. Press the big simulator button once. Rate distress (or skip).
3. Show the result: speech detected, the exact words, the likely source, and the neutral reading
   ("said to someone else, about lunch, no threat detected").
4. Run the 5-4-3-2-1 grounding step. Point out that it uses the objects the camera result listed.
5. Rate distress again.
6. Optional second check-in with `next_room_unclear` or `models_disagree` to show the "Not sure"
   state. Vera says unclear rather than guessing.

Point to note: the wording reports what the sensors detected and never judges the experience.
Every phrase is in `mobile/src/strings.ts`, and a test enforces the rule.

## 1:30 to 2:15 — Quick log and journal (long press)

1. Hold the simulator button for 2 seconds. Record a short reflection (on the web preview, a
   placeholder recording is used). Answer "outside / inside / unsure".
2. Show the transcribed text, correct a word, save. The audio is deleted; only the text is kept,
   encrypted end to end.
3. Open the Journal: the extracted type, theme, triggers, and distress before vs. after check-ins.

Optional: choose `reflection_risk` in the picker (or include "safety demo" in the text) to show
that a risk flag opens the calm support screen right away.

## 2:15 to 2:45 — Safety (double and triple tap)

1. Double tap: the phone vibrates, then a 5-second cancel window. Let it finish: safe mode shows
   the exact text and location link that would go to the trusted contact.
2. Triple tap: same cancel window, then safe mode shows that iOS would open the dialer with 988
   (Android would place the call). See `docs/SAFETY.md` for why iOS and Android differ.

## 2:45 to 3:45 — Sharing with a clinician (both windows)

1. Window A: open Sharing. Under "Waiting for your answer" is Dr. Chen's request with a key
   fingerprint. Window B: the dashboard's Account page shows the same fingerprint. Approve.
2. Window B: open Maya. Show the "not for emergency monitoring" banner, episodes over time,
   distress before vs. after, top triggers, themes, sleep, and the "Flags to discuss at next
   appointment" panel. Open Reflections: the text is decrypted in the browser.
3. Window A: open Access history. Dr. Chen's views are listed with times.
4. Window A: Stop sharing with Dr. Chen.
5. Window B: click anything. The next request is refused and the dashboard shows that the patient
   has stopped sharing. Its keys are wiped from memory.

## 3:45 to 4:00 — Privacy close

- Raw audio and images are never stored. Free text is end-to-end encrypted. Structured data is
  encrypted at rest. "Delete all my data" (Settings) removes everything.
- It is a prototype: designed around HIPAA principles, not HIPAA-compliant. Details in
  `docs/PRIVACY.md`.

After the demo, run `python -m seed --reset` to restore the starting state.
