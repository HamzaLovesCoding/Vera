# Vera safety features

This page describes, end to end, what happens when someone uses Vera's safety features: the
double tap (text a trusted contact), the triple tap (call 988), the crisis screen, and the
`risk_flag` from a quick log. It also explains the safety switches that stop development and
demos from ever texting or calling anyone.

The contract is `docs/ARCHITECTURE.md` ("Badge button events", "Safety in development",
"Safety" routes). The app side is in `mobile/src/safety/`, `mobile/src/services/phone.ts` and
`mobile/src/app/(app)/safety/`; the server side is `backend/app/routers/safety.py` and
`backend/app/services/sms.py`. For the badge itself, see `docs/BLE_SPEC.md`.

**Vera is not an emergency service and doesn't watch over anyone.** Nothing alerts a clinician or
anyone else automatically. The clinician dashboard is for reviewing trends at the next
appointment, not for emergency monitoring, and says so. Only the person wearing the badge starts
a text or a call.

## 1. Safe by default: nothing in development texts or calls anyone

| Where | Switch | Default | What it does |
|---|---|---|---|
| Backend | `SAFETY_DRY_RUN` | `true` | The text-contact route builds the message and returns it as a preview (`mode: "dry_run"`). It never contacts Twilio. |
| Backend | `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM_NUMBER` | blank | Twilio is used only when `SAFETY_DRY_RUN=false` **and** all three are set. |
| Mobile | `EXPO_PUBLIC_DEMO_SAFE_MODE` | `true` | The 988 call and the phone's SMS compose sheet are replaced by a screen that says exactly what would have happened. |
| Seed and tests | — | — | Only fictional numbers in the +1-202-555-01xx range. |
| Tests | network guard | always on | `backend/tests/conftest.py` makes every network connection from Python fail, loopback included, and removes proxy settings, so no test can reach Twilio or anything else. |

`GET /healthz` reports `safety_dry_run`, so you can check the setting of a running backend.

## 2. Double tap: text the trusted contact

### Setup

During setup the patient picks a trusted contact: a name, a phone number in E.164 form (for
example `+12025550134`) and a preset message such as "I'm having a hard time. Could you call
me?". The app saves it with `PUT /api/v1/safety/contact`; the server stores it encrypted at rest.
Right after the contact is saved, the app asks once for permission to use the location.

### Step by step

1. **The gesture.** A double tap on the badge (BLE event `0x03 double`) or on the in-app badge
   simulator opens the text screen. Double and triple taps always reach the safety actions, even
   while a check-in or quick log is open.
2. **Confirmation.** The phone vibrates (and so does the badge, if it has a motor and vibration is
   turned on).
3. **A 5-second cancel window.** A full-screen countdown with a large Cancel button. Pressing
   Cancel, or pressing the badge again, stops it, and nothing is sent. During the countdown the
   app quietly looks up the location if permission was given before; it never shows a permission
   prompt at this moment. If there is no trusted contact, the screen offers to set one up instead.
4. **The request.** When the countdown ends, the app calls `POST /api/v1/safety/text-contact` with
   `{lat, lon, accuracy_m}`; each can be `null` if the location isn't available.
5. **The message.** The backend builds:

   ```
   <preset message>
   My location: https://maps.google.com/?q=37.77493,-122.41942 (within about 12 m)
   ```

   The location line is added only when both coordinates are present (rounded to 5 decimal
   places, about 1 m); the "within about" part only when the accuracy is known. The location is
   not stored or logged.
6. **What the backend does**, checked in this order:

   | Situation | `mode` | What happens next |
   |---|---|---|
   | No trusted contact saved | HTTP 404 | The app offers to set one up. |
   | `SAFETY_DRY_RUN=true` (the default) | `dry_run` | Nothing is sent. The app shows the message and who it would have gone to. |
   | Dry run off, but any of the three `TWILIO_*` variables blank | `not_configured` | The app opens the phone's own SMS compose sheet with the number and message filled in, and the person presses Send. (iOS doesn't let apps send a text without that tap, which is why silent sending has to go through a server and Twilio.) |
   | Dry run off and all three `TWILIO_*` set | `sent` | The backend sends the text through Twilio's REST API and the app confirms it was sent. |

   Every answer includes `message_preview` (the exact text) and `to_masked`, the number with the
   middle hidden (`+1••••••0134`).
7. **When live sending can't go through:**
   - More than 5 live texts from one patient within 10 minutes: HTTP 429 with `Retry-After`,
     asking the person to use their phone's messaging app for now.
   - Twilio is unreachable or refuses the message: HTTP 502, "The text couldn't be sent. Please
     use your phone's messaging app instead."
   - In both cases, and whenever the server can't be reached at all, the app falls back to the
     phone's SMS compose sheet. It uses the contact it keeps on the phone and builds the same
     message itself.
8. **In demo safe mode** the compose sheet is never opened; the screen shows the message and the
   masked number instead.

From the crisis screen (section 4), the trusted-contact button skips the countdown, because that
tap is already deliberate.

### Turning on real texting

Leave `SAFETY_DRY_RUN=true` in development, tests and demos. A real deployment would set
`SAFETY_DRY_RUN=false` and the three `TWILIO_*` variables in `backend/.env` (never in the repo).
The backend calls `POST https://api.twilio.com/2010-04-01/Accounts/{sid}/Messages.json` with the
account SID and auth token, and logs only the HTTP status or error type, never the number or the
message. Twilio and the phone carriers then see the message; see `docs/PRIVACY.md` section 6.

## 3. Triple tap: call 988

988 is the US Suicide & Crisis Lifeline (call or text, 24/7).

1. **The gesture.** A triple tap on the badge (BLE event `0x04 triple`) or the simulator.
2. **Confirmation and a 5-second cancel window**, exactly as for the double tap.
3. **The call**, when the countdown ends:

   | Phone | What happens | Why |
   |---|---|---|
   | Android | The app asks for the `CALL_PHONE` permission (the first time) and, if it's granted, starts the call to 988 directly. If permission is refused, it opens the dialer with 988 filled in and the person presses Call. | Android lets an app place a call with `CALL_PHONE`. |
   | iOS | The app opens `tel:988`. iOS shows 988 ready to call, and the person taps Call. | Apple doesn't let apps place a call without the person's own tap. |
   | Demo safe mode (any phone) | Nothing is dialed. The screen says what would have happened on this kind of phone. | `EXPO_PUBLIC_DEMO_SAFE_MODE=true` |

4. **The server isn't involved.** The phone places the call. There is no API call for it, and
   nothing on the server records that 988 was called or dialed.

## 4. Help is always one tap away

- **Home screen:** a crisis button opens the crisis screen in one tap. It is the only screen in
  the app that uses red. It offers 988 (call or text), the trusted contact, and 911 for immediate
  danger. Its wording is calm and doesn't label what the person feels.
- **`risk_flag` from a quick log.** When the ML journal extraction returns `risk_flag: true`, the
  app immediately shows the crisis screen, with 988 and the trusted-contact button. It does not
  diagnose. The reflection is saved with `risk_flag: true` (encrypted at rest). Approved
  clinicians see a note on that entry, and when analysis is on it is counted in the insights'
  "flags to discuss", but no one is notified in real time.
- **After a check-in:** if the context check reads a possible threat in what was said nearby, the
  results screen also offers a "get support" button that opens the crisis screen.

To show the `risk_flag` path in a demo, include the phrase **"safety demo"** in a quick log's
text, or force the `reflection_risk` mock scenario. The mock also sets `risk_flag` for a short
list of risk phrases; see `docs/ML_CONTRACT.md` section 9. A real model should do much better
than a phrase list.

## 5. How this is tested

Backend (`backend/tests/test_safety.py`, run with the rest of the suite):

- Dry run is the default and makes no network call. `send_sms` and every HTTP request are
  replaced with stubs that fail the test if they are ever reached.
- `not_configured` when dry run is off but a Twilio variable is missing, with no network call.
- Dry run wins even when Twilio is fully configured.
- `sent` only when fully configured. The Twilio request (to a mocked URL, never the real one)
  carries the right number, sender, message and location link.
- A Twilio failure becomes a calm 502; the sixth live text in 10 minutes gets a 429.
- The network guard really blocks connections, loopback included.

The mobile app has its own tests that safe mode never reaches the dialer or the SMS sheet (see
`mobile/__tests__/`).

## 6. Known limits

- **Text messages aren't guaranteed.** Twilio or the carrier can delay or drop a text, and a
  `sent` answer means Twilio accepted it, not that it arrived. The compose-sheet fallback depends
  on the phone having service and the person pressing Send.
- **Location can be missing or rough.** Indoors, or when permission wasn't given, the text goes
  without the location line, or with a large "within about" figure.
- **988 is a US number.** Outside the US, the app would need the local crisis line.
- **The badge works while Vera is open.** v1 doesn't use background Bluetooth (see
  `docs/BLE_SPEC.md`), so with the app closed, badge taps don't reach the phone. The home screen's
  crisis button and the phone's own dialer still work.
- **Rate limits are in memory** and reset when the backend restarts.
