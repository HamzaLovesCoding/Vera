# Vera patient app (mobile)

The phone app for Vera. Press the badge (or the on-screen badge simulator) and the app calmly
shows what the sensors picked up: speech or no speech, the likely source, a context check, and
what the camera saw. Each result shows how confident the sensors are, and a clear "Not sure" when
they aren't. It also has a private journal, a grounding exercise, safety actions (text your
trusted contact, call 988), sharing with a clinician, and Apple Health.

Built with Expo SDK 58 (React Native 0.88), Expo Router and TypeScript. It runs on iPhone
(main target), Android, and in a web browser for demos.

> **Safe mode is on by default.** In safe mode the app never calls or texts anyone. A triple
> tap shows "Vera would now start a call to 988" instead of dialing, and a double tap shows the
> text that would have been sent. The demo accounts hold only made-up ("synthetic") data.
> Vera does not diagnose anything. It reports what the sensors detected.

## Contents

1. [What you need](#what-you-need)
2. [Install](#install)
3. [Quickest start: the web preview](#quickest-start-the-web-preview)
4. [Why Expo Go won't work](#why-expo-go-wont-work)
5. [Run on an iPhone or the iOS Simulator (Mac + Xcode)](#run-on-an-iphone-or-the-ios-simulator-mac--xcode)
6. [Run on Android](#run-on-android)
7. [Use a phone with a backend on your computer](#use-a-phone-with-a-backend-on-your-computer)
8. [Settings (environment variables)](#settings-environment-variables)
9. [Demo accounts and demo tools](#demo-accounts-and-demo-tools)
10. [Tests and checks](#tests-and-checks)
11. [How the code is organized](#how-the-code-is-organized)
12. [If something goes wrong](#if-something-goes-wrong)

## What you need

- **Node.js 22** (22.13 or newer; 24 works too) and npm. Check with `node --version`.
- **The Vera backend** running on your computer. See [backend/README.md](../backend/README.md);
  it starts at http://localhost:8000.
- For iPhone: a **Mac with Xcode** (from the Mac App Store) and an Apple ID.
- For Android: **Android Studio** (it installs the Android SDK and an emulator).

Everything builds on your own computer. We don't use EAS (Expo's cloud builds), which needs an
Expo account.

## Install

```bash
cd mobile
npm install
```

Optional: copy the settings file and change what you need (see
[Settings](#settings-environment-variables)):

```bash
cp .env.example .env.local
```

`.env.local` is ignored by git. Never commit it.

## Quickest start: the web preview

The web preview needs no Xcode and no phone. It's great for trying the screens and for demos.

1. Start the backend (in another terminal): `cd backend && uvicorn app.main:app --reload --port 8000`
2. Start the app in the browser:

   ```bash
   npx expo start --web
   ```

3. It opens http://localhost:8081. Choose **Sign in** and use a
   [demo account](#demo-accounts-and-demo-tools), for example `maya.demo@vera.example` with the
   password `vera-demo-2026`.

What's different on the web:

- There is no microphone, camera, Bluetooth or Apple Health. Check-ins and quick logs use a
  generated demo sound and picture, and the screen says so.
- Use the **badge simulator** on the home screen: single press = check-in, long press = quick
  log, double tap = text your trusted contact, triple tap = call 988.
- Keys are kept in the tab's session storage, so closing the tab signs you out.

To build static files instead (for example to host the demo): `npm run export:web` writes them
to `dist/`.

## Why Expo Go won't work

Expo Go is a ready-made app from the App Store with a fixed set of native code inside. Vera needs
native code that Expo Go doesn't have:

- Bluetooth for the badge (`react-native-ble-plx`)
- Apple Health (`@kingstinct/react-native-healthkit`)
- fast encryption (`react-native-libsodium`)
- our own small module that tells whether earbuds are connected (`modules/vera-audio-route`)
- its own permission texts and the HealthKit entitlement

So instead you build a **development build**: your own version of "Expo Go" with Vera's native
code inside. You build it once. After that, editing TypeScript reloads instantly, just like Expo
Go. You only build again when you add a native package or change `app.config.ts`.

If you open the project in Expo Go anyway, it won't start, because those native modules are
missing.

## Run on an iPhone or the iOS Simulator (Mac + Xcode)

1. Generate the native project folders (`ios/` and `android/`) from `app.config.ts`:

   ```bash
   npx expo prebuild
   ```

   These folders are generated, so they are in `.gitignore`. Never commit them. If you change
   `app.config.ts` or add a native package, run `npx expo prebuild --clean` to make them again.

2. Build and start the app in the **iOS Simulator**:

   ```bash
   npx expo run:ios
   ```

   The first build takes a while (10 minutes or more). The app then opens in the simulator and
   connects to the Metro bundler that the command started.

3. On a **real iPhone** (better, because it has Bluetooth, the mic and the camera):
   - Plug the iPhone into the Mac and turn on Developer Mode on the phone
     (Settings > Privacy & Security > Developer Mode).
   - Open `ios/Vera.xcworkspace` in Xcode, select the **Vera** target, then **Signing &
     Capabilities**, and choose your Apple ID as the **Team**. If the bundle id is taken, set
     your own with `VERA_APP_ID` (see [Settings](#settings-environment-variables)) and run
     `npx expo prebuild --clean` again.
   - Run `npx expo run:ios --device` and pick your iPhone.
   - Apple Health needs the HealthKit capability. If Xcode says your team can't use it (some
     free Apple accounts can't), use the iOS Simulator, or a team in the paid Apple Developer
     Program.

4. Next time, you don't need to rebuild. Start the bundler with `npx expo start` (or
   `npm start`) and open the Vera app on the phone or simulator.

The iOS Simulator has no Bluetooth or camera, so use the badge simulator there. It does have the
Health app, where you can add sample sleep and step data.

## Run on Android

1. Start an emulator from Android Studio (Device Manager), or plug in an Android phone with USB
   debugging turned on.
2. Build and start the app:

   ```bash
   npx expo run:android
   ```

Apple Health exists only on iPhone, so the Health screen says it isn't available on Android.
Everything else works. Bluetooth needs a real phone.

## Use a phone with a backend on your computer

The app finds the backend through `EXPO_PUBLIC_API_URL` (default `http://localhost:8000`).
`localhost` means "this device", so it only works in the iOS Simulator and in the web preview on
the same computer. For everything else:

| Where the app runs | Set `EXPO_PUBLIC_API_URL` to |
|---|---|
| iOS Simulator or web preview on the same computer | `http://localhost:8000` (the default) |
| Android emulator | `http://10.0.2.2:8000` (the emulator's name for your computer) |
| A real phone on your Wi-Fi | `http://<your computer's address>:8000`, for example `http://192.168.1.20:8000` |

For a real phone:

1. Put the phone and the computer on the **same Wi-Fi** network.
2. Find your computer's address on that network:
   - Mac: `ipconfig getifaddr en0`
   - Windows: `ipconfig` (look for "IPv4 Address")
   - Linux: `hostname -I`
3. Start the backend so other devices can reach it:

   ```bash
   cd backend
   uvicorn app.main:app --reload --host 0.0.0.0 --port 8000
   ```

4. In `mobile/.env.local`, set `EXPO_PUBLIC_API_URL=http://192.168.1.20:8000` (your address).
5. Restart the bundler with a clean cache, because the address is built into the app's
   JavaScript: `npx expo start -c`
6. On iPhone, allow **Local Network** when Vera asks. Without it the app can't reach your
   computer.
7. Check: the welcome and sign-in screens (and Settings > About) show the server address the app
   is using. In the phone's browser, `http://192.168.1.20:8000/healthz` should show
   `"status": "ok"`.

Good to know:

- Development builds allow plain `http://` on your local network. A build you give to other
  people needs an `https://` backend.
- If the phone can't connect, your computer's firewall may be blocking port 8000.
- Only do this on a network you trust; the prototype backend has no HTTPS.
- Phones don't need CORS. Only the web preview does: if you open the web preview from another
  computer, add that page's address to `CORS_ORIGINS` in `backend/.env`.

## Settings (environment variables)

Put these in `mobile/.env.local` (copy `.env.example`). After changing one, restart the bundler
with `npx expo start -c`.

| Variable | Default | What it does |
|---|---|---|
| `EXPO_PUBLIC_API_URL` | `http://localhost:8000` | Where the backend is (see above). |
| `EXPO_PUBLIC_DEMO_SAFE_MODE` | `true` | Safe mode. Only the exact value `false` turns it off. With safe mode off, a triple tap really calls 988 and a double tap really opens your messages app. Keep it on unless you truly mean that. |
| `EXPO_PUBLIC_DEMO_TOOLS` | `true` | Shows the hidden demo scenario picker (below). |
| `VERA_APP_ID` | `org.verademo.patient` | The app's bundle id / package name. Use one your team owns for signed builds. |

No secrets ever go in these files: anything starting with `EXPO_PUBLIC_` ends up inside the app.

## Demo accounts and demo tools

The backend's seed creates synthetic demo accounts (see
[backend/README.md](../backend/README.md#demo-logins)). The password for all of them is
`vera-demo-2026`. Patient accounts for this app:

- `maya.demo@vera.example`: about 60 days of check-ins and journal entries; Dr. Chen's sharing
  request is waiting for approval.
- `jordan.demo@vera.example`, `sam.demo@vera.example` (analysis turned off),
  `alex.demo@vera.example` (revoked a clinician; journal key rotated).

Clinician accounts (`rivera.demo@vera.example`, `chen.demo@vera.example`) are for the dashboard,
not this app.

**Badge simulator.** The card on the home screen works exactly like the real badge: press the
big button (hold it for 2 seconds for a long press, or tap 2 or 3 times quickly), or use the four
labelled buttons below it.

**Demo scenario picker.** Long-press the "Badge simulator" title to open it. It makes the mock
ML service on the backend return a chosen result, so you can show every state on purpose, for
example:

- `next_room_unclear` or `unclear_speech`: the "Not sure" state
- `models_disagree`: the two camera models disagree
- `quiet_room`: no speech picked up
- `reflection_risk` (quick log): the crisis screen opens right away

The backend lists all names at `GET /api/v1/ml/scenarios`. The picker only works while the
backend runs with mock ML.

## Tests and checks

```bash
npm test                  # unit tests (no network, no devices)
npm run typecheck         # TypeScript, for the app and for the tests
```

`npm test` covers the language rule (no banned phrases in any app text), gesture timings, the
Bluetooth message parser, the encryption (checked against vectors made with PyNaCl, the library
the backend uses), the 5-second cancel window, safe mode (it can never dial or text), and the
results screen's "Not sure" state.

Two more checks need the backend running on your computer (with the seed loaded, mock ML and
`SAFETY_DRY_RUN=true`; they refuse to run otherwise):

```bash
npm run test:integration                  # the app's code against the real API
npm run export:web && npm run smoke:web   # the web build, clicked through screen by screen
```

`test:integration` signs in as the demo patient (reading only), then does every write with a
throwaway account that it deletes at the end: check-in, quick log, trusted contact and a dry-run
text, Apple Health upload, sharing with a clinician (sealed keys, revoke, new key), and "Delete
all my data".

`smoke:web` runs the exported web app in jsdom (a browser simulated in Node) and prints what each
screen says. It deletes the check-in and quick log it saves, then registers a throwaway account
and deletes it with "Delete all my data". It can't check layout, the camera or the mic.

## How the code is organized

| Folder | What's in it |
|---|---|
| `src/app/` | The screens (Expo Router: one file per screen). `(app)/` is everything after sign-in. |
| `src/strings.ts` | Every word the app shows or speaks. The language rule is checked by a test. |
| `src/badge/` | Gesture detection, the Bluetooth client (`docs/BLE_SPEC.md`) and the simulator. |
| `src/checkin/` | Check-in results, "Not sure" rules and the 5-4-3-2-1 grounding exercise. |
| `src/crypto/` | Encryption, exactly as `docs/ARCHITECTURE.md` describes. |
| `src/api/` | The typed client for the backend API. |
| `src/safety/` | Text trusted contact, call 988, and the cancel window. |
| `src/health/` | Apple Health: reading, daily summaries and upload. |
| `src/services/` | Wrappers around phone features (mic, haptics, location, SMS, phone, speech). A `.web.ts(x)` file next to one is the web version. |
| `src/state/` | Sign-in session, keys, and on-phone preferences. |
| `modules/vera-audio-route/` | A tiny native module (Swift and Kotlin): are earbuds connected? |
| `__tests__/`, `test/` | Unit tests and their setup. |
| `integration/` | The checks that need a running backend. |

Privacy, in short:

- Audio stays in memory and is never written to disk.
- The camera library always saves its photo to a file, so Vera reads it and deletes it right away.
- Journal text is end-to-end encrypted on the phone.
- "Delete all my data" (in Settings) removes the account from the server and wipes the phone.

The badge hardware is described in [docs/BLE_SPEC.md](../docs/BLE_SPEC.md). Reference badge code
for an ESP32 and a Raspberry Pi is in [docs/hardware/](../docs/hardware/). It is a starting point
and hasn't been tested on hardware yet.

## If something goes wrong

| Problem | Try this |
|---|---|
| "Vera couldn't reach the server" | Check the server address on the sign-in screen, that the backend is running, the same Wi-Fi, the firewall, and (iPhone) Local Network permission. |
| The app doesn't pick up a changed `.env.local` | Restart with `npx expo start -c` (clears the cache). |
| "No development build installed" or Expo Go opens | Build the app first with `npx expo run:ios` or `npx expo run:android`. |
| A native error after adding a package or changing `app.config.ts` | `npx expo prebuild --clean`, then build again. |
| Signing errors in Xcode | Pick your Team under Signing & Capabilities; change `VERA_APP_ID` if the bundle id is taken. |
| Sign-in says "Too many tries" | The backend allows 5 wrong passwords per email in 15 minutes. Wait, or restart the backend. |
| The web preview shows a CORS error | Use http://localhost:8081, or add your page's address to `CORS_ORIGINS` in `backend/.env`. |
