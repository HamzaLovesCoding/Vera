# 4-minute demo walkthrough

A suggested run-through of the *software*, for whoever is presenting. It is not the competition narrative; write that yourselves. Timings are targets.

## Before you start (5 min, off-camera)

1. Backend running with mock ML, freshly seeded:
   ```bash
   cd backend && source .venv/bin/activate && python -m scripts.seed_demo && uvicorn app.main:app --host 0.0.0.0 --port 8000
   ```
2. Dashboard running (`cd dashboard && npm run dev`), signed in as `clinician@demo.vera.test` / `vera-demo-clinician`, with **James (synthetic)** open in a browser tab.
3. Phone (or iOS Simulator) signed in as **Casey**: `casey@demo.vera.test` / `vera-demo-patient`. Casey has no clinician yet, which is what the access demo needs.
4. On the phone, Settings → Demo tools:
   - Check-in sound result: `person_lunch`
   - Check-in photo result: `living_room`
   - Quick log recording result: `risk` (switch to `voice_inside` if you'd rather not show the support screen)
   - Turn on "Use 5-second listening" (and "placeholder photo" if you're on a simulator)
5. Phone volume low, Do Not Disturb on, Read aloud off.
6. Set 1–3 trusted contacts for Casey (Settings → Trusted contacts) using teammates' numbers. Run the backend with `SMS_PRACTICE=true` and leave "Send it for me" on: the whole flow runs and nothing is really sent. Without it, double tap opens Messages with the text ready (on the simulator, "This phone can't send texts"), so don't tap Send unless you mean it.

7. Optional, to show the badge's camera and mic from a simulator: on the laptop, in the ML team's repo, run `BADGE_FAKE=1 BADGE_TOKEN=demo python3 badge/badge_server.py`, then in Demo tools set **Pretend badge** to `http://<laptop IP>:8001` and the token to `demo`.

All data shown is synthetic. Say so once, out loud, at the start.

---

## 0:00–0:20 · What you're looking at
- Home screen: the **988 button is always at the top**, one tap.
- With the real badge connected, the home screen says **Vera badge · Connected** and the practice badge is hidden: use the button. Without it, scroll to **Practice badge**: "The same four gestures, on screen, using the same Bluetooth event format the badge sends."
- Point at the "Synthetic demo data" label at the bottom of the screen.

## 0:20–1:30 · Check-in (single press)
1. Tap the round badge **once**. Feel/hear one buzz.
2. "It grabs the audio right away. While that's analysed, one tap to rate distress." Tap **4**.
3. Take the photo (or Skip).
4. Results:
   - **Sound:** "The mic picked up speech. Likely source: someone nearby."
   - **Exact words** in quotes, then the neutral reading: *"This was said to someone else, about lunch. No threat detected."*
   - **Around you:** scene description and the objects it found.
5. Say the key line: *"It reports what the sensors detected. It never tells the person their experience isn't real. That came straight from the clinicians we talked to."*
6. Tap **Next**: slow breathing starts by itself. The ring grows for 4 s and shrinks for 6 s, and the badge buzzes on each in-breath. **Stop** after a breath or two.
7. Vera suggests **one coping idea**. Tap **Try it**. If it's grounding, show the "5 things you can see" step using the objects the camera found. Skip through.
8. Answer **Did that help?** "That answer teaches Vera which ideas help this person." Then rate after: **2**. Leave "Save the exact words" off. Finish.

Optional 15 s variant: switch the sound result to `unclear` and show that Vera says **"Unclear"** instead of guessing.

## 1:30–2:15 · Quick log + safety
1. On Home, tap **Quick log**. (Holding the badge for 2 seconds now answers "where did that sound come from?" instead.)
2. Rate distress, tap **Start recording**, speak for a few seconds, **Stop**.
3. Transcript appears. With speech to text set up (Settings → Speech to text on this phone; download it before the demo), say: "That was turned into text on the phone. The recording never left it, and only an encrypted copy of the words goes to our server." Demo scenarios in Demo tools use the server's mock instead, so clear the Quick log scenario to show this.
4. Tap **Continue**. With the `risk` scenario, the **support screen** opens immediately: calm, 988 call/text, text trusted contact. "No diagnosis, no alarm, just people to talk to. This is the only red in the app."
5. Back to Vera.

## 2:15–2:40 · Double and triple tap
1. **Double-tap** the badge: two buzzes, then "Texting Sam and Riley in 5…" with a huge **Cancel**. With a real badge, **tap it once** → a long buzz and "Cancelled. Nothing was sent." On the simulator, press Cancel. (Optionally let it run: in practice mode it says who Vera would have texted.)
2. **Triple-tap:** "Calling 988 in 5…" → tap the badge once, or press Cancel.
3. One sentence: "On Android it dials directly; on iPhone, Apple requires one confirmation tap, so we show the system prompt."

## 2:40–3:30 · Sharing with a clinician
1. Phone: Settings → Clinicians and sharing → **Create an invite code**.
2. Dashboard: type the code → **Request access**. "Nothing is visible yet."
3. Phone: **Approve** (point out the security code).
4. Dashboard: Casey appears. Switch to the **James** tab:
   - Banner: "not emergency monitoring".
   - **Flags to discuss**: "More logged episodes after short sleep" and "Shift toward \"commanding voice\" reflections" (patterns built into James's synthetic data).
   - Episodes per week with the sleep line, Apple Health (sleep, resting heart rate, variability, steps), distress before vs after, triggers, themes.
   - **Show reflections**: "These are decrypted here in the browser with the clinician's key. The server only stores ciphertext."
   - **What helped** and **Coping ideas Vera may suggest**: turn one idea off. "The clinician can turn off anything that isn't right for this patient. The patient sees the change in their audit log."

## 3:30–4:00 · Control stays with the patient
1. Phone (Casey): **Remove access**, confirm. It says it re-locked the journal with a new key.
2. Dashboard: refresh Casey → "This patient has removed your access."
3. Phone: Settings → **Who has viewed my data** shows the clinician's views and the revoke.
4. Close: point at Settings → **Delete all my data** (don't press it on a seeded account mid-demo, or re-seed after).

---

## If something goes wrong
- **"Can't reach the Vera server"** → check `EXPO_PUBLIC_API_URL` / `NEXT_PUBLIC_API_URL` and that the backend is on `0.0.0.0:8000`.
- **Journal says "Locked"** → sign out and back in; the journal key reloads from the server.
- **Clinician page blank after re-seeding** → sign out of the dashboard; re-seeding changes all IDs.
- **Mic result says "wasn't available"** on a simulator → allow microphone when asked, or use Demo tools; the mock ignores the audio content anyway.
