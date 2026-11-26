# Vera clinician dashboard

This is the website a clinician (a doctor, therapist or nurse) uses to look at what their
patients have chosen to share from the Vera app. Vera is a wearable badge plus a phone app for
people who live with schizophrenia-spectrum conditions. When something unsettling happens,
the patient presses the badge, Vera reports what its sensors picked up, and the patient can log
how they felt. This dashboard shows those logs as charts, so patient and clinician can talk
about patterns at the next appointment.

> **Vera is a prototype.** It was designed around HIPAA principles, but it is **not**
> HIPAA-compliant, and it is **not** for emergency monitoring. Nobody watches it live and it
> sends no alerts. In an emergency, call 911, or call or text 988.

The data in the demo is **synthetic**: made-up people created for testing. Every screen that
shows a demo persona says "Synthetic demo data".

## What a clinician can do

1. **Create an account or sign in.** Your password never leaves your browser (see below).
2. **Ask for access.** The patient makes an 8-character invite code in their app (like
   `ABCD-EFGH`) and tells it to you. You type it on the *Request access* page. The patient then
   approves or declines in their app. You can follow the status there: waiting, sharing,
   declined, or sharing stopped.
3. **Review a patient's trends** on their overview page:
   - episodes per day (check-ins and reflections),
   - distress before vs. after check-ins, with averages,
   - the triggers mentioned most, and themes week by week,
   - sleep, resting heart rate, heart rate variability and steps, if the patient shares health data,
   - "Flags to discuss at next appointment" from Vera's analysis, unless the patient turned
     analysis off,
   - the patient's reflections, decrypted in your browser.
4. **Read the "About your access" page**, which explains what you can and can't see.

Every chart has a written summary and a "Show the numbers as a table" option, so you never
need to read colors to understand it.

## How the privacy works, in plain words

- **Your password turns into two keys, inside your browser.** A slow function called Argon2id
  mixes your password with a random "salt" and produces 64 bytes. The first 32 bytes are your
  *key-encryption key*. It never leaves your browser. The other 32 bytes are what actually gets
  sent to sign you in. So the server never sees your password.
- **You have a key pair.** When you register, your browser makes a public key (safe to share,
  like a mailbox address) and a private key (the only key that opens that mailbox). The private
  key is locked with your key-encryption key before it is stored on the server, so the server
  can't use it. When you sign in, your browser unlocks it **in memory only**. It is never saved
  in the browser's storage.
- **Patients lock their reflections.** Each patient has a *journal key* that encrypts what they
  write. When they approve you, their phone puts a copy of that key in a "sealed box" that only
  your private key can open. Your browser opens it and decrypts the reflections. The server
  only ever stores scrambled text.
- **Your fingerprint** (on the *Account* page, like `f20f 6a39 327f e114`) is a short code made
  from your public key. Patients compare it with what their app shows before approving you, so
  they know the request really came from you.
- **Patients stay in charge.** A patient can stop sharing at any moment. The server then refuses
  your next request for their data (HTTP 403). The dashboard reacts by wiping that patient's
  data and keys from memory and showing "This patient has stopped sharing with you." An open
  patient page also re-checks every 30 seconds, so it clears even if you don't click anything.
- **Everything you view is logged for the patient.** Each time you open a patient's summary,
  flags, reflections or keys, the server writes an entry in an audit log that the patient can
  read in their app. Opening your patient list records that each name was shown to you. (The
  30-second re-check above reads only your own request statuses, so it adds nothing to the log.)
- **Leaving clears things.** Closing a patient's page wipes their keys from memory. Signing
  out, closing the tab, reloading the page, or 15 minutes without using the keyboard or mouse
  signs you out and wipes everything. That's why a reload asks you to sign in again.

## Run it on your computer

You need [Node.js](https://nodejs.org) 20.9 or newer, and the Vera backend running.

1. **Start the backend** first, as [`../backend/README.md`](../backend/README.md) explains. It
   should answer at <http://localhost:8000/healthz>.
2. **Install the dashboard's packages** (only the first time):

   ```bash
   cd dashboard
   npm install
   ```

3. **(Optional) point it at another backend.** Copy `.env.example` to `.env.local` and change
   `NEXT_PUBLIC_API_URL`. The default is `http://localhost:8000`.
4. **Start the dashboard:**

   ```bash
   npm run dev
   ```

   Open <http://localhost:3000>. For a faster, production-style version, run
   `npm run build` and then `npm start` instead.
5. **Sign in** with a demo clinician account. The backend's seed script (`backend/seed.py`)
   creates these synthetic accounts; both use the password `vera-demo-2026`:

   | Email | Sees |
   | --- | --- |
   | `rivera.demo@vera.example` | Maya, Jordan and Alex (Alex's reflections use two key versions) |
   | `chen.demo@vera.example` | Sam, who has analysis turned off; Alex stopped sharing; Maya hasn't answered yet |

   Signing in takes a second or two, because Argon2id is slow on purpose (that is what makes
   passwords hard to guess).

## Check that it works

| Command | What it does |
| --- | --- |
| `npm test` | Runs the unit tests (crypto, the 403 wipe, page logic, and the wording check). |
| `npm run lint` | Looks for code mistakes. |
| `npm run typecheck` | Checks the TypeScript types. |
| `npm run build` | Builds the production site. |
| `npm run smoke` | Signs in to the running backend as the demo clinician, the same way the dashboard does, and decrypts every shared reflection. Prints PASS or FAIL. |
| `npm run smoke -- --revoke` | Also creates two throwaway accounts, shares, stops sharing, checks that the next request is refused, and deletes both accounts. |
| `npm run test:integration` | Runs the dashboard's own code (sign-in, API client, decryption, the 403 wipe) and its patient-overview components against the running backend. |

The smoke check reads `VERA_API_URL`, `VERA_SMOKE_EMAIL` and `VERA_SMOKE_PASSWORD` from your
shell if you want to use another backend or account. It never prints reflection text or keys.
The last two commands need the backend running with its demo data. Like any real visit, they
add "viewed" entries to the demo patients' audit logs; run `python -m seed --reset` in the
backend folder to get a fresh demo.

The crypto tests compare the dashboard's results with values made by PyNaCl, the Python
version of the same library (libsodium) that the backend's tools use, so both sides are known to
agree byte for byte.

## Words we use

The dashboard follows Vera's language rule: it reports what the sensors detected and what the
patient logged, and never judges an experience or labels the person. We say "episodes" and
"voice experiences". A test (`tests/strings.test.ts`) fails if a banned phrase from
`docs/ARCHITECTURE.md` shows up anywhere in the dashboard's code, and all the text you see
lives in one file, `lib/strings.ts`, so it is easy to review.

## Where things are

```
app/          the pages (Next.js "App Router"): login, register, patients, requests, account, about
components/   the building blocks: charts, banners, the patient overview, forms
lib/          the logic, with no React: crypto, API client, session (keys in memory), strings
tests/        unit tests (Vitest); tests/fixtures/ holds PyNaCl test vectors and the script that makes them
integration/  tests that need a running backend (npm run test:integration)
scripts/      smoke.mjs, the command-line check against a real backend
```

## When something goes wrong

- **"The Vera server couldn't be reached"**: the backend isn't running, or it runs on another
  address. Check <http://localhost:8000/healthz> and `NEXT_PUBLIC_API_URL`. If you open the
  dashboard on a different address than `http://localhost:3000`, add that address to the
  backend's `CORS_ORIGINS` setting.
- **"Email or password is incorrect"** with a demo account: the backend's seed script may not
  have run yet (`python -m seed` in the backend folder; see `../backend/README.md`).
- **Too many sign-in attempts**: the backend pauses sign-ins after repeated mistakes. Wait
  about 15 minutes.
- **Changed `.env.local` but nothing happened**: `NEXT_PUBLIC_*` values are built into the
  site, so stop the server and run `npm run dev` (or `npm run build`) again.
- **Port 3000 is busy**: stop the other program, or run `npx next dev -p 3001` and add
  `http://localhost:3001` to the backend's `CORS_ORIGINS`.
