# Morning notes: Dec 22, 2026

Branch `demo-night` is pushed in both repos. `main` is untouched. *(First version, written before the model tests. Updated at the end of the night.)*

## Read this first

1. **Plug the Mac in.** It was on battery all night so far.
2. **Your servers on :8000 and :9000 are still running last night's code.** Stop them and start again with the commands below.
3. **Sign out and back in on the phone before filming.** Sign-ins last 12 hours. An expired one drops you on the welcome screen in the middle of a check-in (it happened to me in the simulator).
4. **I didn't build the per-patient coach folder or `forget_coping` you asked for in A2.** Vera already has a coach with the same endpoints. It keeps each person's data encrypted in Vera's database, deletes it with the account, and stores nothing on the ML service. The folder version would have added unencrypted patient data on a second machine. Everything else in A2 is built on the existing one (docs/DECISIONS.md D30 and D39).

## Biggest problem found overnight

**The self-harm safety flag misses almost everything that isn't phrased the exact way its word list expects.** I wrote 60 journal sentences that should open the support screen, mostly indirect or casual ones. It caught **2 of 60**. "I don't want to exist anymore" and "I started self harming again this week" both get nothing. It also fired on 7 of 60 ordinary sentences, like "I don't want to wake up at six for the early shift".
The same word list runs on the phone and in the ML service, so there is no second check behind it. The 988 button and the support screen still work at any time. **Don't say in the film or the PDF that Vera detects risk in the journal.** I changed nothing, as you asked. The fix and its risks will be in `MODEL_REPORT.md` in the ML repo.

Overheard threats have the same problem: 5 of 40 threatening sentences were marked "possible". "I'll break your arm" got "didn't pick up threatening words". If you film the threat path, use the word "kill", "knife" or "gun".

## What works (checked with the real models)

- ML service: ready in 21 s, `missing: []`. Silence, speech, a photo, journal extract, transcription and insights all came back correctly through the backend.
- New check-in order: results, breathing, one idea, "Did that help?", distress after. Every step can be skipped. Run start to finish in the simulator; screenshots are in `docs/night-screenshots/`.
- If the words may be threatening, the support screen opens first and breathing waits for a tap.
- Breathing stops when you tap Stop, open another screen or leave the app.
- "Did that help?" trains only the signed-in person's coach. There is a test that one patient can't rate another's suggestion.
- Dashboard: every panel loads for Alex, including "More logged episodes after short sleep". I didn't need to change the seed data. The synthetic label is visible.
- Checks: backend 89 tests, ML repo 174 tests (1 skipped), mobile typecheck, copy and extract checks, and dashboard build all pass.

## What I couldn't test

- The real iPhone and the real badge: Bluetooth, the badge motor, the phone's vibration, the real camera and mic.
- **The phone may not vibrate while its mic is on.** iOS normally mutes vibration during recording, and "Keep the last 15 seconds ready" keeps the mic on. The badge isn't affected.
- "Reach out" opening Messages (the simulator has none). It opens a blank text and never sends by itself.

## Start everything for filming, in this order

Stop anything already on :8000 and :9000 first (Ctrl+C in its window, or `lsof -ti:8000,9000 | xargs kill`). One Terminal window each.

**1. ML service.** Wait for the `ready after … s` line (about 20–30 s).
```bash
cd ~/Developer/reality-check-wearable && git checkout demo-night && .venv/bin/uvicorn ml_service:app --port 9000
```
**2. Check it.** You want `"ready":true`, `"fake":false`, `"missing":[]`.
```bash
curl -s localhost:9000/health
```
**3. Backend.** `backend/.env` already has `USE_MOCK_ML=false` and points at :9000.
```bash
cd ~/Developer/vera && git checkout demo-night && cd backend && .venv/bin/uvicorn app.main:app --host 0.0.0.0 --port 8000
```
**4. Dashboard.** Then open http://localhost:3000 and sign in as the demo clinician (README).
```bash
cd ~/Developer/vera/dashboard && npm run dev
```
**5. App.** No native code changed, so the dev build already on the phone is fine.
```bash
cd ~/Developer/vera/mobile && npm start
```
No good Wi-Fi? Put `HF_HUB_OFFLINE=1 TRANSFORMERS_OFFLINE=1` in front of `.venv/bin/uvicorn` in step 1.

## Real model timings

First requests after warm-up: sound 1.1 s, photo 0.7 s, transcribing 15 s 0.6 s. Through the backend: spoken clip 0.8–2.0 s, photo 1.1 s.

## 10-minute checklist: real iPhone and badge

1. Mac and iPhone on the same Wi-Fi. `ipconfig getifaddr en0` must match the address in `mobile/.env` (it was 192.168.12.136 tonight). If it changed, edit `.env` and restart step 5.
2. Open Vera, sign out, sign in as Alex.
3. Settings → Badge → Look for my badge. It should say connected.
4. Press once. One buzz, then the check-in opens. Say a sentence out loud.
5. Results say "Sound from your badge" and show your words. If they say the phone listened instead, the badge's Wi-Fi link isn't working.
6. Tap Next. The badge buzzes for about 4 s on "Breathe in" and is still on "Breathe out". Tap Stop mid-buzz: it stops at once.
7. Does the phone vibrate too? If not, turn off "Keep the last 15 seconds ready" and try again.
8. Try the idea, answer "Did that help?", finish.
9. Double press, then **Cancel** inside 5 s. Nothing should be sent.
10. Refresh Alex on the dashboard.

## If demo-night breaks

There were no database changes, so switching back is only this, then restart the servers:
```bash
git -C ~/Developer/vera checkout fix/checkin-status-layout && git -C ~/Developer/reality-check-wearable checkout vera-integration
```
To demo without the models, set `USE_MOCK_ML=true` in `backend/.env`. A database backup from before I started is at `~/vera-backups/vera-dev-2026-12-22-0055.db`.

## Other things to know

- `postpone`, `music` and `check_reminder` are never suggested now. The dashboard says "Not suggested in this version" next to them, but Alex's made-up history still lists "Pick a later time" and "Calming music" under What helped.
- Files in `hardware/badge-case/` were being changed by someone else at 12:54 a.m. I committed the version from before that and left the newer edits uncommitted.
- In the iPhone 18 Pro simulator, the pretend badge's token and key now hold my test values. Re-enter yours if you use it.
