# Testing the real badge

What to do when the Pi Zero 2 W parts arrive. Test one layer at a time (Pi, then Bluetooth, then the app) so a failure points at one layer. None of the Bluetooth code has run on a real Pi yet, so expect a few fixes at the first boot.

Build guide, parts and wiring: `docs/HARDWARE.md` in the partner repo (armaanmansurii/reality-check-wearable).

**Fast path for the demo:** steps 1, 3, 5, and the first two checks in step 6. Do steps 2 and 7 if something fails or there's time.

## Before the parts arrive

The $165 list is missing a tactile push button, a 2×20 GPIO header (or solder wires straight to the pads), female-to-female jumper wires, and a **Pi Zero camera cable** (22-pin to 15-pin). The Camera Module 3 usually ships with the full-size cable, which doesn't fit the Zero.

## 1. Build and boot the Pi

1. Wire it as in the partner's `HARDWARE.md`: button on pins 22/20, motor on pins 4/6/16, mic through the OTG adapter into the port marked **USB**.
2. With Raspberry Pi Imager, write **Raspberry Pi OS Lite (64-bit)**. In its settings, set the Wi-Fi, a username and SSH.
3. SSH in and run (the setup files are on `vera-integration` until that PR is merged):
   ```bash
   git clone https://github.com/armaanmansurii/reality-check-wearable
   cd reality-check-wearable && git checkout vera-integration
   bash badge/setup_pi.sh
   sudo reboot
   ```
4. `journalctl -u vera-badge -f`. Two tiny motor ticks mean it's ready.

## 2. Camera and mic on their own

- On the Pi: `rpicam-still -o test.jpg`. "No cameras available" means the wrong cable or the ribbon is in backwards.
- On the Pi: `arecord -l` should list a USB device.
- From the laptop, with the token from `sudo cat /etc/vera-badge.env` on the Pi:
  ```bash
  curl -H "X-Badge-Token: TOKEN" http://PI-IP:8001/frame -o frame.bin
  ```
  It should download but **not** open as a picture: the badge encrypts it (the phone decrypts with the key from Bluetooth). To see the real photo and sound, run `python scripts/check_setup.py --badge` in the ML repo with `BADGE_URL`, `BADGE_TOKEN` and `BADGE_MEDIA_KEY` (both from `/etc/vera-badge.env`) set.

## 3. Bluetooth with nRF Connect (no Vera app yet)

With the free nRF Connect app on the iPhone:

1. Scan, connect to **Vera Badge**. Before pairing, write `03` to `…0003`: the motor should **not** buzz (only a paired phone may drive it). Then read `…0009`; iOS should ask to pair. Accept.
2. Service `7e5a0001-…`: turn on notifications for `…0002`, press the button. A single tap shows `01 01 …`.
3. Write `03` to `…0003`: two pulses. `FE 28 3C 06`: breathing pulses. `00`: stops.
4. Read `…0007` (Wi-Fi address), `…0008` (token) and `…0009` (32-byte media key).

## 4. Vera on a real iPhone

The simulator has no Bluetooth.

1. On the laptop: start the ML service (`ml_service.py`, real models; run it once with internet so the voice model downloads) and the backend with `uvicorn app.main:app --host 0.0.0.0 --port 8000`.
2. In `mobile/.env`, set `EXPO_PUBLIC_API_URL=http://LAPTOP-IP:8000`. `localhost` doesn't reach the laptop from the phone.
3. Phone plugged in, rebuild the dev client (`app.json` changed, so an older build won't do): `cd mobile && npx expo run:ios --device`.
4. Allow **Bluetooth** and **Local Network** when iOS asks. Without Local Network, check-ins quietly fall back to the phone's own mic.

## 5. Pair in the app

Settings → Badge → Scan → Connect. Firmware, mic and camera should show. Turn on "Badge takes one photo when pressed" to use the badge camera.

## 6. End to end

- [ ] **Single press on the badge** → a check-in on the phone using the badge's sound (and photo, if on), and the badge buzzes the answer.
- [ ] **Breathing** from the coping card → the motor pulses in time with the circle on screen and stops if you leave early.
- [ ] **"Did that help?"** → the dashboard's "What helped" updates.
- [ ] **Quick log with speech to text on the phone:** Settings → Speech to text on this phone → Download, then hold the badge 2 s and record. The screen says it's turning it into text on this phone.
- [ ] **Teach Vera my voice**, then a check-in while you talk says it's your own voice.
- [ ] **Switch the Pi off mid check-in** → the app falls back to the phone's mic.

## 7. Battery

Charge fully, use it normally, time it. The 5–8 hour estimate is unmeasured. The camera stays switched on so a photo is ready at once, and that is probably the biggest drain. If the battery falls short, switching it on only for each press is the first fix (costs about a second per photo).

## Demo-day traps

- Phone, Pi and laptop must be on the **same Wi-Fi**. School and guest networks often block devices from reaching each other; use home Wi-Fi or a hotspot. Add that network to the Pi ahead of time with `sudo nmtui`.
- When something breaks, `journalctl -u vera-badge -n 100` on the Pi is the first thing to look at.
