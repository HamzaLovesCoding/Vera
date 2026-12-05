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
| Interval | 100–250 ms while unpaired, 1 s after bonding (battery) |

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

Also include the standard **Battery Service** `0x180F` with **Battery Level** `0x2A19` (uint8 %, Read + Notify).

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
| `0x01` | 1 short pulse (60 ms) | Press acknowledged |
| `0x02` | 1 long pulse (400 ms) | Check-in: nothing picked up |
| `0x03` | 2 pulses (150 ms on, 150 ms off) | Check-in: speech picked up, source identified |
| `0x04` | 3 pulses (150 on / 150 off) | Check-in: unclear, look at the phone |
| `0x05` | 2 quick pulses (80 on / 120 off) | Double tap confirmed (texting in 5 s) |
| `0x06` | 3 quick pulses (80 on / 120 off) | Triple tap confirmed (calling 988 in 5 s) |

Custom form (4 bytes): `0xFF, count, on_ms/10, off_ms/10`. Example `FF 02 0F 0F` = 2 pulses of 150 ms with 150 ms gaps. Clamp `count` to 1–5 and on/off to 30–800 ms.

### Status (read, notify)

| Byte | Field |
|---|---|
| 0 | version `0x01` |
| 1 | firmware major |
| 2 | firmware minor |
| 3 | flags: bit0 = has mic, bit1 = has camera, bit2 = charging |

## Gesture timing (firmware)

Match the on-screen simulator (`mobile/src/badge/events.ts`) so the two feel the same:

- Debounce: 30 ms.
- **Long press**: button held ≥ **2000 ms** → send `0x04` immediately (don't wait for release). Ignore the release.
- **Taps**: count releases. Each new press within **400 ms** of the previous release continues the sequence.
  - 3rd release → send `0x03` immediately.
  - Otherwise, 400 ms after the last release with no new press → send `0x01` (1 tap) or `0x02` (2 taps).
- Buzz the motor with pattern `0x01` on every recognised gesture so the wearer knows it registered. The phone sends the confirm patterns (`0x05`/`0x06`) for double/triple.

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

- ESP32-S3 or ESP32-C3 with NimBLE is the simplest path. A Raspberry Pi Zero 2 W works with BlueZ (`bluezero` or `bless` in Python) but uses far more power.
- Button to GPIO with internal pull-up; vibration motor through a transistor or a DRV2605L haptic driver.
- Test without the app using **nRF Connect** (iOS/Android): connect, enable notifications on Button Event, press the button, check the bytes.

## v2 (optional): badge microphone

If the badge gets a mic, it can keep the rolling 15 s buffer itself so the phone doesn't need to listen.

- Audio Control `7e5a0005-…` (Write): `0x01` = send the last 15 s.
- Audio Data `7e5a0006-…` (Notify): chunks of `[seq u16][last u8][pcm…]`, 16 kHz mono 16-bit PCM (or IMA-ADPCM to cut bandwidth 4×). Request the largest MTU the phone allows (iOS negotiates up to 185).
- 15 s of 16-bit PCM is 480 KB, which takes several seconds over BLE. ADPCM (120 KB) is strongly recommended.
- The buffer must live in RAM only and be overwritten continuously. Never write audio to flash.
