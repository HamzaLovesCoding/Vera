# Vera badge Bluetooth LE spec (protocol version 1)

This is the contract between the Vera badge (ESP32, Raspberry Pi, or anything else with
Bluetooth LE) and the Vera phone app. The app side is implemented in
`mobile/src/badge/protocol.ts` (byte layouts, de-duplication, staleness) and
`mobile/src/badge/bleClient.ts` (scan, connect, reconnect). If you change anything here,
change `protocol.ts` and its tests too.

Two untested reference implementations live in `docs/hardware/`:
`esp32_badge/esp32_badge.ino` (Arduino) and `raspberry_pi_badge.py` (Python, BlueZ).

## 1. Roles and scope

- The **badge** is the BLE *peripheral* and *GATT server*. It has one button, one vibration
  motor, and a battery.
- The **phone** is the BLE *central* and *GATT client*. It scans, connects, subscribes to button
  events and sends vibration commands.
- In version 1 the badge sends **only button events**. The check-in's 15 seconds of sound and the
  camera frame are captured by the phone. (A badge microphone or camera would need far more
  bandwidth than BLE notifications give; that is future work.)
- The badge never stores or sends audio, images, location or anything about the wearer.

## 2. Advertising

| Item | Value |
|---|---|
| Advertising type | Connectable, undirected (`ADV_IND`) |
| Advertising packet | Flags + the **Vera service UUID** (128-bit, see below) |
| Scan response | Complete local name: `Vera Badge` or `Vera Badge XXXX` (`XXXX` = last 4 hex digits of the BLE address, so two badges in a classroom can be told apart) |
| Interval | 100 ms for the first 30 s after boot or after a disconnect, then 1000 ms to save battery |
| TX power | Default (0 dBm is fine) |

The phone scans **only** for the Vera service UUID, so the UUID must be in the advertising packet
(the name alone is not enough). A 128-bit UUID takes 18 bytes, which is why the name goes in the
scan response.

## 3. GATT table

All Vera UUIDs share the base `5935xxxx-cfd2-4822-b181-dfb6cf111b00`.

| Service / characteristic | UUID | Properties | Security |
|---|---|---|---|
| **Vera service** (primary) | `5935a001-cfd2-4822-b181-dfb6cf111b00` | | |
| Button Event | `5935a002-cfd2-4822-b181-dfb6cf111b00` | Notify (+ CCCD `0x2902`) | Encrypted link required |
| Haptic Command | `5935a003-cfd2-4822-b181-dfb6cf111b00` | Write, Write Without Response | Encrypted link required |
| Badge Info | `5935a004-cfd2-4822-b181-dfb6cf111b00` | Read | Encrypted link required |
| **Battery Service** (standard) | `0x180F` | | |
| Battery Level (standard) | `0x2A19` | Read, Notify | Open (standard) |
| Device Information (optional) | `0x180A` / Firmware Revision `0x2A26` | Read | Open |

All multi-byte numbers are **little-endian**. The phone reads at most the bytes listed below
and ignores extra trailing bytes ("reserved"), so later versions can add fields at the end.

### 3.1 Button Event (notify), 4 or 8 bytes

| Byte | Field | Type | Notes |
|---|---|---|---|
| 0 | protocol version | uint8 | `0x01` |
| 1 | event code | uint8 | `0x01` single, `0x02` long, `0x03` double, `0x04` triple |
| 2–3 | sequence number | uint16 LE | +1 for every gesture, wraps 65535 → 0. Starts at any value after boot |
| 4–7 | uptime | uint32 LE | **Optional.** Milliseconds since the badge booted, taken when the gesture was recognised |

Examples (hex):

- Single press, sequence 7, no uptime: `01 01 07 00`
- Triple tap, sequence 258, uptime 1,000,000 ms: `01 04 02 01 40 42 0F 00`

Rules:

- Send exactly **one notification per gesture**, at the moment the gesture is recognised.
- **Never queue events while disconnected.** If no phone is subscribed when a gesture is
  recognised, drop it and play the `attention` pattern on the badge (it means "look at your
  phone"). A double tap that reaches the phone 5 minutes late must not text anyone.
- The phone drops a notification whose sequence number is not 1 to 32767 steps ahead of the
  previous one (so repeats from retries are ignored). It forgets the last sequence number on every
  new connection, because the badge may have rebooted.
- Payloads shorter than 4 bytes, with 5–7 bytes, an unknown version or an unknown event code are
  ignored by the phone.

### 3.2 Badge Info (read), 8 bytes

| Byte | Field | Type | Notes |
|---|---|---|---|
| 0 | protocol version | uint8 | `0x01` |
| 1 | flags | uint8 | bit 0 = has a bond, bit 1 = in pairing mode, other bits 0 |
| 2–5 | current uptime | uint32 LE | Milliseconds since boot, at the moment of the read |
| 6 | firmware major | uint8 | |
| 7 | firmware minor | uint8 | |

The phone reads Badge Info right after connecting and every 5 minutes. It uses the uptime to
learn the offset between the badge clock and the phone clock, and with that, how old each button
event is (section 6).

### 3.3 Haptic Command (write), 1 or 2 bytes

| Byte | Field | Notes |
|---|---|---|
| 0 | pattern id | see table |
| 1 | intensity | **Optional.** 0–100 % motor strength (PWM duty). Default 80 % |

| Id | Name | When the phone sends it | Suggested motor timing (on/off in ms) |
|---|---|---|---|
| `0x00` | stop | Stop any pattern now | – |
| `0x01` | confirm | The phone got a double or triple tap and the 5-second cancel window has started | 120 on, 120 off, 120 on |
| `0x02` | cancel | The text or call was cancelled | 500 on |
| `0x03` | checkinDone | A check-in finished (or the grounding exercise was completed) | 60 on, 180 off, 60 on, 180 off, 60 on, at 60 % |
| `0x04` | attention | Please look at the phone (for example, a press was skipped) | 250 on, 250 off, 250 on |
| `0x05` | sent | The text was sent / the call started / the quick log was saved | 80 on, 120 off, 80 on, 120 off, 300 on |

A new command replaces a pattern that is still playing. Unknown ids are ignored. The phone only
sends commands when the wearer has "Vibration patterns" turned on in Settings.

### 3.4 Battery Level (standard)

uint8, 0–100 %. Notify when the value changes by 5 % or more. The app shows it on the badge
screen.

## 4. Gesture detection (on the badge)

Gesture detection runs **on the badge**, not on the phone, so a slow or busy BLE link cannot turn a
triple tap into a single press. Use these timings (they match the on-screen simulator in
`mobile/src/badge/gestureDetector.ts`):

| Timing | Value | Meaning |
|---|---|---|
| Debounce | 25 ms | The contact must be stable this long before a press or release counts |
| Long press | 2000 ms | Held this long = **long**. Report it *while the button is still down*, so the wearer feels it at 2 s and knows they can let go |
| Multi-tap gap | 400 ms | After a release, wait this long for another press |

State machine:

1. Press down: start the 2000 ms long-press timer; stop the gap timer.
2. If the long-press timer fires while the button is still down: report `long`, forget any
   earlier taps in this sequence, and ignore the release that follows.
3. Release before 2000 ms: that is one tap. Start the 400 ms gap timer.
4. If the gap timer fires: report 1 tap = `single`, 2 taps = `double`, 3 or more taps = `triple`.
5. A tap followed by a hold reports only `long`.

Local feedback on the badge (so the wearer knows the button registered, even before the phone
answers):

- On every debounced press: a 30 ms tick.
- When a long press is recognised: one 150 ms pulse.
- The phone then sends `confirm` for double and triple taps. If the wearer does not feel `confirm`
  within about 2 seconds, the phone did not get the tap.

## 5. Pairing and bonding

- Use **LE Secure Connections** with **"Just Works"** pairing (the badge has no screen or
  keypad) and **bonding** (keys are stored on both sides).
- The three Vera characteristics require an encrypted link. The phone's first read of Badge Info
  therefore triggers the system pairing prompt (iOS: "Bluetooth Pairing Request"). The app's badge
  screen explains this.
- **Pairing mode**: the badge accepts a new bond only when it has no bond yet, or for 60 seconds
  after the wearer switches it on while holding the button and keeps holding for 5 seconds (the
  badge then deletes the old bond and plays three long pulses). Doing this at power-on keeps it
  separate from the 2-second long press. Outside pairing mode the badge refuses new bonds, so only
  its bonded phone can use the Vera characteristics.
- One bonded phone at a time keeps it simple.
- Known limit: "Just Works" has no protection against someone nearby joining *during* the
  60-second pairing window. That is acceptable for a prototype because nothing happens on the
  phone without the 5-second cancel window, and the phone shows every action on screen. A badge
  with a display could use numeric comparison instead.

## 6. Timing and stale events

- The phone computes an event's age as `now - (clockOffset + uptime)`, where
  `clockOffset = phoneTime - badgeUptime` measured when Badge Info was read.
- Events **older than 3000 ms** when they reach the phone are not acted on. The phone shows a
  short note that the press was skipped and asks the wearer to press again (text in
  `mobile/src/strings.ts`, `safety.staleSkipped`). Nothing is sent or dialed.
- If the badge does not include the uptime (4-byte payload), the age is unknown and the phone acts
  on the event. Including the uptime is strongly recommended.

## 7. Connection and reconnection

- The phone remembers the paired badge's device id and connects to it automatically when Vera
  opens.
- After an unexpected disconnect the phone retries after 1, 2, 5 and 10 seconds, then every 30
  seconds, for as long as Vera is open.
- After a disconnect the badge goes straight back to fast advertising (section 2).
- Supervision timeout: 4–6 seconds is a good choice; connection interval 30–50 ms is plenty for
  button events.
- **Foreground only in v1**: the phone app does not ask iOS for background Bluetooth
  (`bluetooth-central` background mode), so badge presses work while Vera is open. Background
  support (with iOS state restoration) is future work.

## 8. What the phone does with each event

| Event | Phone action |
|---|---|
| `0x01` single | Opens a check-in |
| `0x02` long | Opens a quick log and starts recording |
| `0x03` double | Vibrates `confirm`, shows a 5-second cancel window, then texts the trusted contact |
| `0x04` triple | Vibrates `confirm`, shows a 5-second cancel window, then calls 988 (iOS: opens the dialer) |

During a cancel window, **any** badge press cancels (the phone then sends `cancel`). While a
check-in or quick log is open, single and long presses are absorbed by that screen, but double and
triple taps always reach the safety actions. In demo safe mode (`EXPO_PUBLIC_DEMO_SAFE_MODE=true`,
the default) the phone only shows what it would have sent or dialed.

## 9. Testing a badge without the app

Use a generic BLE app (for example nRF Connect) on a phone:

1. Scan: you should see `Vera Badge XXXX` advertising service `5935a001-…`.
2. Connect and bond; read Badge Info (`5935a004-…`), expect 8 bytes starting with `01`.
3. Enable notifications on Button Event (`5935a002-…`), press the button once, expect
   `01 01 <seq> <seq> …`.
4. Write `01` to Haptic Command (`5935a003-…`), expect two short buzzes.
