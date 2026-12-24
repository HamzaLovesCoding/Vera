# Vera badge: Bluetooth LE interface

For whoever builds the badge (ESP32 or Raspberry Pi). The phone side is `mobile/src/badge/ble.ts`; if you change anything here, change it there too.

## Summary

- The badge is a **BLE peripheral** advertising the Vera service. The phone is the central.
- The **badge firmware decides the gesture** (single / double / triple / long) and sends one event per gesture. The phone doesn't see raw presses.
- The phone can tell the badge to **vibrate** a pattern.
- Audio from a badge microphone is **v2** (optional; see the end). The prototype uses the phone's mic.

## Advertising

| | |
|---|---|
| Local name | `Vera Badge` |
| Advertised service UUID | `7e5a0001-6c1f-4d6b-9a2e-5b8f3c1d0e01` |
| Interval | 100–250 ms while unpaired, 1 s after bonding (saves power) |

## Security

- Require **bonding** with LE Secure Connections. "Just Works" is fine for a prototype; use passkey/numeric comparison if the badge gets a display.
- Mark the Button Event and Haptic characteristics **encrypted-only** (ESP-IDF: `ESP_GATT_PERM_READ_ENCRYPTED` / `ESP_GATT_PERM_WRITE_ENCRYPTED`; NimBLE: `BLE_GATT_CHR_F_READ_ENC`, `BLE_GATT_CHR_F_WRITE_ENC`).
- Only one bonded phone at a time. A long press of 10 s while powering on clears bonds.

## GATT layout

Service **Vera Badge** `7e5a0001-6c1f-4d6b-9a2e-5b8f3c1d0e01`

| Characteristic | UUID | Properties | Size |
|---|---|---|---|
| Button Event | `7e5a0002-6c1f-4d6b-9a2e-5b8f3c1d0e01` | Notify, Read | 8 bytes |
| Haptic Command | `7e5a0003-6c1f-4d6b-9a2e-5b8f3c1d0e01` | Write Without Response | 1 or 4 bytes |
| Status | `7e5a0004-6c1f-4d6b-9a2e-5b8f3c1d0e01` | Read, Notify | 4 bytes |
| Media URL | `7e5a0007-6c1f-4d6b-9a2e-5b8f3c1d0e01` | Read | ASCII, ≤ 64 bytes |
| Media Token | `7e5a0008-6c1f-4d6b-9a2e-5b8f3c1d0e01` | Read (**encrypted**) | ASCII, ≤ 64 bytes |
| Media Key | `7e5a0009-6c1f-4d6b-9a2e-5b8f3c1d0e01` | Read (**encrypted**) | 32 bytes |

Optional: the standard **Battery Service** `0x180F` with **Battery Level** `0x2A19`. The app ignores it, because the current badge has no battery and can't measure its power bank.

All multi-byte integers are **little-endian**.

### Button Event (notify)

Sent once per recognised gesture.

| Byte | Field | Value |
|---|---|---|
| 0 | version | `0x01` |
| 1 | event | `0x01` single · `0x02` double · `0x03` triple · `0x04` long (2 s) |
| 2–3 | seq | uint16, increments per event, wraps at 65535 |
| 4–7 | uptime_ms | uint32 milliseconds since boot (for debugging) |

The phone ignores an event whose `seq` equals the last one it saw, so it's safe to re-send the last event after a reconnect. Read returns the most recent event.

Example: double tap, seq 7, uptime 123456 ms →
`01 02 07 00 40 E2 01 00`

### Haptic Command (write without response)

Preset form (1 byte):

| Value | Pattern | Phone meaning |
|---|---|---|
| `0x01` | 1 pulse (200 ms) | Press acknowledged |
| `0x02` | 1 pulse (200 ms) | Check-in: nothing picked up |
| `0x03` | 2 pulses (150 ms on, 150 ms off) | Check-in: speech picked up, source identified |
| `0x04` | 3 pulses (150 on / 150 off) | Check-in: unclear, look at the phone |
| `0x05` | 2 quick pulses (80 on / 120 off) | Double tap confirmed (texting in 5 s) |
| `0x06` | 3 quick pulses (80 on / 120 off) | Triple tap confirmed (calling 988 in 5 s) |

Custom form (4 bytes): `0xFF, count, on_ms/10, off_ms/10`. Example `FF 02 0F 0F` = 2 pulses of 150 ms with 150 ms gaps. Clamp `count` to 1–5 and on/off to 30–800 ms.

The app uses the custom form to say how a text or call is going, for someone whose phone is in a pocket (DECISIONS.md D52):

| Bytes | Feels like | Meaning |
|---|---|---|
| `FF 01 08 08` | 1 short pulse, each second | Counting down. One press cancels |
| `FF 01 50 08` | 1 long pulse (800 ms) | Cancelled |
| `FF 02 32 1E` | 2 long pulses (500 ms) | The text was sent |
| `FF 05 0F 0F` | 5 short pulses (150 ms) | Take out your phone |

The badge doesn't need to know a countdown is running. It reports the cancelling press like any other, and the phone decides what it means.

Breathing form (4 bytes): `0xFE, inhale/100 ms, exhale/100 ms, cycles`. A long buzz marks each in-breath and a short one each out-breath. Default `FE 28 3C 06` = 4 s in, 6 s out, 6 breaths (one minute). Clamp inhale to 2–8 s, exhale to 2–10 s, cycles to 1–12. The app no longer sends this form: it writes `FF 05 14 14` at 0 s and 2 s of each in-breath instead (DECISIONS.md D39).

Stop (1 byte): `0x00` stops whatever is playing. The phone sends it when the person leaves the breathing screen early.

### Status (read, notify)

| Byte | Field |
|---|---|
| 0 | version `0x01` |
| 1 | firmware major |
| 2 | firmware minor |
| 3 | flags: bit0 = has mic, bit1 = has camera, bit2 = charging (ignored by the app) |

### Media URL, Media Token and Media Key (read)

A badge with a camera or mic serves them on the local Wi-Fi, because Bluetooth is too slow for media (15 s of audio is ~480 KB). Media URL is where, e.g. `http://192.168.1.20:8001`; empty if the badge has no media. Media Token is the secret the phone sends as `X-Badge-Token`. It is **encrypted-read**, so only the bonded phone can read it and nobody types it in.

Media Key (also encrypted-read) is 32 bytes that **encrypt both responses**. Each body is a 24-byte nonce followed by XChaCha20-Poly1305 ciphertext (libsodium `crypto_aead_xchacha20poly1305_ietf`), with additional data `vera-badge|frame` or `vera-badge|room_audio`. The key never crosses the Wi-Fi, so someone who sniffs the token from a request still gets only ciphertext. The phone treats anything that doesn't decrypt as no media.

| Route | Returns |
|---|---|
| `GET /room_audio` | The last 15 s as 16 kHz mono 16-bit WAV, from a RAM-only ring buffer (encrypted, as above) |
| `GET /frame` | One JPEG from the camera, taken now |

The phone fetches these at the moment of a single press (4 s timeout) and falls back to its own mic and camera if they don't arrive. The badge never writes audio or images to storage.

## Gesture timing (firmware)

Match the on-screen simulator (`mobile/src/badge/events.ts`) so the two feel the same:

- Debounce: 30 ms.
- **Long press**: button held ≥ **2000 ms** → send `0x04` immediately (don't wait for release). Ignore the release.
- **Taps**: count releases. Each new press within **400 ms** of the previous release continues the sequence.
  - 3rd release → send `0x03` immediately.
  - Otherwise, 400 ms after the last release with no new press → send `0x01` (1 tap) or `0x02` (2 taps).
- Buzz the motor with pattern `0x01` on every recognised gesture so the wearer knows it registered. The app doesn't send `0x01` itself. The phone sends the confirm patterns (`0x05`/`0x06`) for double/triple, then the progress buzzes below. It no longer sends the check-in answers (`0x02`–`0x04`); the badge still accepts them (DECISIONS.md D50).

Pseudo-code:

```c
on_press():   held_since = now(); long_fired = false; cancel(tap_timer)
on_tick():    if pressed && !long_fired && now() - held_since >= 2000:
                  long_fired = true; taps = 0; send_event(0x04)
on_release(): if long_fired: return
              taps++
              if taps == 3: taps = 0; send_event(0x03); return
              start(tap_timer, 400ms)
on_tap_timer(): send_event(taps == 2 ? 0x02 : 0x01); taps = 0
```

## Hardware notes

- The current build is a **Raspberry Pi Zero 2 W** (camera, USB mic, one motor), powered from an external power bank by cable. Its code, wiring and setup are in the ML team's repo: `badge/vera_ble.py`, `badge/badge_server.py`, `docs/HARDWARE.md`.
- ESP32-S3 or ESP32-C3 with NimBLE would use far less power but can't run the camera and Wi-Fi media easily.
- Button to GPIO with internal pull-up; vibration motor through a transistor or a DRV2605L haptic driver.
- Test without the app using **nRF Connect** (iOS/Android): connect, enable notifications on Button Event, press the button, check the bytes.

## Superseded: audio over Bluetooth

The badge mic now goes over Wi-Fi (Media URL above). The Bluetooth-only design below is kept for an ESP32 badge without Wi-Fi.

- Audio Control `7e5a0005-…` (Write): `0x01` = send the last 15 s.
- Audio Data `7e5a0006-…` (Notify): chunks of `[seq u16][last u8][pcm…]`, 16 kHz mono 16-bit PCM (or IMA-ADPCM to cut bandwidth 4×). Request the largest MTU the phone allows (iOS negotiates up to 185).
- 15 s of 16-bit PCM is 480 KB, which takes several seconds over BLE. ADPCM (120 KB) is strongly recommended.
- The buffer must live in RAM only and be overwritten continuously. Never write audio to flash.
