# Morning notes: Dec 22, 2026

`demo-night` is pushed in both repos; `main` is untouched. Model results: `MODEL_REPORT.md` in the ML repo.

## Do first

1. **Plug the Mac in.** It ran on battery all night: 15% left at 1:35 a.m.
2. **Restart your servers** (commands below). The ones on :8000 and :9000 still run the old code.
3. **Sign out and back in on the phone.** Sign-ins last 12 hours, and an expired one drops you out mid check-in.

## What doesn't work

- **The self-harm flag misses most wording.** It caught 2 of 60 journal sentences I wrote to be indirect or casual ("I don't want to exist anymore" gets nothing), and fired on 7 of 60 harmless ones. The phone and the ML service use the same word list, so nothing backs it up. **Don't claim Vera detects risk.** The 988 button and support screen still work any time. I didn't change it, as you asked; fixes are in `MODEL_REPORT.md`.
- **Threatening words:** 5 of 40 were marked "possible". For that scene, use "kill", "knife" or "gun".
- **TV scene:** a TV with talking was called "a person nearby" 19 of 62 times. Do a test take with your exact clip.
- **Person on a screen:** Vera said so for 34 of 100 photos.
- **Noise:** word errors go from 6% to 15%. Film talking somewhere quiet.

## What works (real models)

- New check-in: results, breathing, one idea, "Did that help?", distress after. Every step can be skipped. Run start to finish in the simulator (`docs/night-screenshots/`).
- Possible threat: support opens first and breathing waits for a tap. Breathing stops on Stop, on leaving the screen, and in the background.
- Every dashboard panel loads for Alex, with the short-sleep pattern and the synthetic label. No seed change needed.
- Right about a person being in a photo 95% of the time. Made-up words on 3 of 100 clips with no speech. 200 requests in a row, no errors.
- Checks pass: backend 89, ML 174 (1 skipped), mobile typecheck/copy/extract, dashboard build.

**Not tested:** the real iPhone and badge (Bluetooth, both vibrations, camera, mic), the grounding step in the new order, and "reach out" opening Messages.

## Start everything, in this order (one Terminal window each)

Stop the old servers first with Ctrl+C in their windows.

**1. ML service.** Wait for "ready" (15–30 s). `YOLO_AUTOINSTALL=false` stops one bad photo from freezing it for 9 s.
```bash
cd ~/Developer/reality-check-wearable && git checkout demo-night && YOLO_AUTOINSTALL=false .venv/bin/uvicorn ml_service:app --port 9000
```
**2. Check it.** You want `"ready":true`, `"fake":false`, `"missing":[]`.
```bash
curl -s localhost:9000/health
```
**3. Backend.**
```bash
cd ~/Developer/vera && git checkout demo-night && cd backend && .venv/bin/uvicorn app.main:app --host 0.0.0.0 --port 8000
```
**4. Dashboard** at http://localhost:3000.
```bash
cd ~/Developer/vera/dashboard && npm run dev
```
**5. App.** No native code changed, so the build on the phone is fine.
```bash
cd ~/Developer/vera/mobile && npm start
```

**Real timings, median (slowest):** 15 s of sound 1.1 s (5.1 s), transcribing 15 s 0.9 s (1.2 s), photo 0.2 s (1.3 s). First requests after start: 0.8–1.1 s, 0.5–0.6 s and 0.5–0.7 s.

## 10-minute checklist: real iPhone and badge

1. Same Wi-Fi. `ipconfig getifaddr en0` must match `mobile/.env` (192.168.12.136 last night). If not, edit it and redo step 5.
2. Sign out, sign in as Alex. Settings → Badge → Look for my badge.
3. Press once and say a sentence. Results should say "Sound from your badge" and show your words.
4. Next. The badge should buzz about 4 s on "Breathe in" and stay still on "Breathe out". Tap Stop mid-buzz.
5. Does the phone vibrate too? iOS may mute it while the mic is on. If so, turn off "Keep the last 15 seconds ready".
6. Try the idea, answer "Did that help?", finish. Refresh Alex on the dashboard.
7. Double press, then **Cancel** within 5 s. Nothing should be sent.

## If demo-night breaks

No database changes were made. Switch back, then restart the servers:
```bash
git -C ~/Developer/vera checkout fix/checkin-status-layout && git -C ~/Developer/reality-check-wearable checkout vera-integration
```
Database backup: `~/vera-backups/vera-dev-2026-12-22-0055.db`. To demo without models, set `USE_MOCK_ML=true` in `backend/.env`.

## Choices I made

- **No per-patient coach folder or `forget_coping`.** Vera already had a coach that keeps each person's data encrypted in its own database and deletes it with the account. The folder would have put unencrypted patient data on the ML machine (docs/DECISIONS.md D30, D39).
- "Reach out" opens a blank text and never sends. The other text screen can send by itself after a countdown.
- `hardware/badge-case/` was being edited overnight by something else. I left those newer edits uncommitted.
- In the iPhone 18 Pro simulator, Demo tools now hold my test token and key. Re-enter yours.
- Test datasets are in `~/vera-eval` (about 4 GB). Delete them whenever you like.
