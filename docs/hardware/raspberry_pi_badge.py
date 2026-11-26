#!/usr/bin/env python3
"""
Vera badge - Raspberry Pi reference (Python, BlueZ)
====================================================

UNTESTED REFERENCE. Written to match docs/BLE_SPEC.md (protocol v1), but the Bluetooth and GPIO
parts have NOT been run on a Raspberry Pi by the software team. Only the pure parts (payload
encoding and the gesture state machine) were checked, with:

    python3 raspberry_pi_badge.py --self-test

Hardware: Raspberry Pi 3, 4, 5 or Zero 2 W (built-in Bluetooth LE).
  GPIO17 (pin 11) -> push button -> GND      (internal pull-up, pressed = LOW)
  GPIO18 (pin 12) -> 1 kOhm -> NPN transistor base; coin motor between 3V3 and collector,
                     emitter to GND, flyback diode across the motor.
  The Pi has no analog input, so the standard Battery Service is only added when you give
  read_battery_percent() a real reading (for example from a UPS HAT); the app treats it as optional.

Setup (Raspberry Pi OS):
  sudo apt install python3-pip python3-gpiozero bluez
  pip install bless          # BLE GATT server on top of BlueZ (uses D-Bus)
  # "Just Works" pairing needs an agent without input or output:
  sudo bluetoothctl --agent NoInputNoOutput   (then: power on, default-agent; leave it running)

Run:
  python3 raspberry_pi_badge.py
  python3 raspberry_pi_badge.py --pairing     # forget the old phone and accept a new one for 60 s
"""
from __future__ import annotations

import argparse
import asyncio
import os
import subprocess
import sys
import time
from dataclasses import dataclass, field

# ---- Protocol constants (docs/BLE_SPEC.md, mobile/src/badge/protocol.ts) --------------------------
PROTOCOL_VERSION = 0x01
FW_MAJOR, FW_MINOR = 0, 1

VERA_SERVICE_UUID = "5935a001-cfd2-4822-b181-dfb6cf111b00"
BUTTON_EVENT_UUID = "5935a002-cfd2-4822-b181-dfb6cf111b00"
HAPTIC_COMMAND_UUID = "5935a003-cfd2-4822-b181-dfb6cf111b00"
BADGE_INFO_UUID = "5935a004-cfd2-4822-b181-dfb6cf111b00"
BATTERY_SERVICE_UUID = "0000180f-0000-1000-8000-00805f9b34fb"
BATTERY_LEVEL_UUID = "00002a19-0000-1000-8000-00805f9b34fb"

EVENT_CODES = {"single": 0x01, "long": 0x02, "double": 0x03, "triple": 0x04}

DEBOUNCE_MS = 25
LONG_PRESS_MS = 2000
MULTI_TAP_GAP_MS = 400
POLL_MS = 5
PAIRING_WINDOW_S = 60

BUTTON_GPIO = 17
MOTOR_GPIO = 18

# Haptic patterns as (on ms, off ms) steps, BLE_SPEC.md section 3.3.
PATTERNS: dict[str, list[tuple[int, int]]] = {
    "confirm": [(120, 120), (120, 0)],
    "cancel": [(500, 0)],
    "checkinDone": [(60, 180), (60, 180), (60, 0)],
    "attention": [(250, 250), (250, 0)],
    "sent": [(80, 120), (80, 120), (300, 0)],
    # local-only feedback
    "tick": [(30, 0)],
    "longAck": [(150, 0)],
    "pairing": [(400, 200), (400, 200), (400, 0)],
}
PATTERN_BY_ID = {0x01: "confirm", 0x02: "cancel", 0x03: "checkinDone", 0x04: "attention", 0x05: "sent"}


# ---- Pure helpers (covered by --self-test) -----------------------------------------------------------
def encode_button_event(gesture: str, seq: int, uptime_ms: int | None) -> bytes:
    """[version, code, seq LE16, (uptime LE32)] - 4 or 8 bytes."""
    out = bytes([PROTOCOL_VERSION, EVENT_CODES[gesture]]) + (seq & 0xFFFF).to_bytes(2, "little")
    if uptime_ms is not None:
        out += (uptime_ms & 0xFFFFFFFF).to_bytes(4, "little")
    return out


def encode_badge_info(bonded: bool, pairing_mode: bool, uptime_ms: int) -> bytes:
    flags = (0x01 if bonded else 0) | (0x02 if pairing_mode else 0)
    return bytes([PROTOCOL_VERSION, flags]) + (uptime_ms & 0xFFFFFFFF).to_bytes(4, "little") + bytes([FW_MAJOR, FW_MINOR])


def parse_haptic_command(data: bytes) -> tuple[str, int] | None:
    """Returns (pattern name or 'stop', intensity %) or None for unknown/empty commands."""
    if not data:
        return None
    intensity = min(100, data[1]) if len(data) >= 2 else 80
    if data[0] == 0x00:
        return ("stop", intensity)
    name = PATTERN_BY_ID.get(data[0])
    return (name, intensity) if name else None


@dataclass
class GestureDetector:
    """Poll-based detector, same rules as docs/BLE_SPEC.md section 4 and the ESP32 sketch.

    Call update(raw_pressed, now_ms) every few milliseconds. It returns a list of events:
    "down" (a debounced press, for the local tick), then "long", "single", "double" or "triple".
    """

    debounce_ms: int = DEBOUNCE_MS
    long_ms: int = LONG_PRESS_MS
    gap_ms: int = MULTI_TAP_GAP_MS
    _raw_last: bool = False
    _raw_changed_at: int = 0
    _pressed: bool = False
    _pressed_at: int = 0
    _long_fired: bool = False
    _taps: int = 0
    _released_at: int = 0
    _events: list[str] = field(default_factory=list)

    def update(self, raw_pressed: bool, now_ms: int) -> list[str]:
        events: list[str] = []
        if raw_pressed != self._raw_last:
            self._raw_last = raw_pressed
            self._raw_changed_at = now_ms
        if raw_pressed != self._pressed and now_ms - self._raw_changed_at >= self.debounce_ms:
            self._pressed = raw_pressed
            if raw_pressed:
                self._pressed_at = now_ms
                self._long_fired = False
                events.append("down")
            elif self._long_fired:
                self._long_fired = False  # long press was reported while held
            else:
                self._taps += 1
                self._released_at = now_ms
        if self._pressed and not self._long_fired and now_ms - self._pressed_at >= self.long_ms:
            self._long_fired = True
            self._taps = 0  # tap then hold = long only
            events.append("long")
        if not self._pressed and self._taps > 0 and now_ms - self._released_at >= self.gap_ms:
            events.append("single" if self._taps == 1 else "double" if self._taps == 2 else "triple")
            self._taps = 0
        return events


def self_test() -> None:
    assert encode_button_event("single", 7, None).hex(" ") == "01 01 07 00"
    assert encode_button_event("triple", 258, 1_000_000).hex(" ") == "01 04 02 01 40 42 0f 00"
    assert encode_button_event("long", 65536 + 5, None)[2:4] == b"\x05\x00"  # sequence wraps
    info = encode_badge_info(True, False, 0x01020304)
    assert info.hex(" ") == "01 01 04 03 02 01 00 01" and len(info) == 8
    assert parse_haptic_command(b"\x01") == ("confirm", 80)
    assert parse_haptic_command(b"\x05\x32") == ("sent", 50)
    assert parse_haptic_command(b"\x00") == ("stop", 80)
    assert parse_haptic_command(b"\x09") is None and parse_haptic_command(b"") is None

    def run(presses: list[tuple[int, int]], until: int, bounce: bool = False) -> list[str]:
        det, out = GestureDetector(), []
        for t in range(0, until, POLL_MS):
            raw = any(a <= t < b for a, b in presses)
            if bounce and any(a <= t < a + 15 for a, _ in presses):
                raw = (t // POLL_MS) % 2 == 0  # contact chatter for the first 15 ms
            out += [e for e in det.update(raw, t) if e != "down"]
        return out

    assert run([(0, 100)], 1000) == ["single"]
    assert run([(0, 100), (250, 350)], 1200) == ["double"]
    assert run([(0, 100), (250, 350), (500, 600)], 1500) == ["triple"]
    assert run([(0, 80), (200, 280), (400, 480), (600, 680)], 1600) == ["triple"]
    assert run([(0, 2500)], 3500) == ["long"]
    assert run([(0, 100), (250, 3000)], 4000) == ["long"]
    assert run([(0, 100), (1000, 1100)], 2000) == ["single", "single"]  # gap > 400 ms: two singles
    assert run([(0, 120)], 1000, bounce=True) == ["single"]
    held = GestureDetector()
    downs = sum(held.update(True, t).count("down") for t in range(0, 100, POLL_MS))
    assert downs == 1
    print("self-test passed: payloads and gesture timings match docs/BLE_SPEC.md")


# ---- Hardware + BLE (UNTESTED) -------------------------------------------------------------------
def bluetoothctl(*args: str) -> str:
    """One-shot bluetoothctl command (BlueZ 5.50+)."""
    try:
        return subprocess.run(["bluetoothctl", *args], capture_output=True, text=True, timeout=10).stdout
    except (OSError, subprocess.SubprocessError):
        return ""


def paired_devices() -> list[str]:
    out = bluetoothctl("devices", "Paired")  # BlueZ 5.65+
    if "Device " not in out:
        out = bluetoothctl("paired-devices")  # older BlueZ
    return sorted({line.split()[1] for line in out.splitlines() if line.startswith("Device ")})


def read_battery_percent() -> int | None:
    """Return 0-100 from your battery hardware, or None if there is no reading (service is skipped)."""
    return None


class Motor:
    """Plays (on, off) step patterns on a PWM pin; a new pattern replaces the one playing."""

    def __init__(self, gpio: int):
        from gpiozero import PWMOutputDevice  # imported here so --self-test needs no hardware

        self._out = PWMOutputDevice(gpio, frequency=1000, initial_value=0)
        self._task: asyncio.Task | None = None

    def play(self, name: str, intensity: int = 80) -> None:
        if self._task:
            self._task.cancel()
        if name == "stop":
            self._out.value = 0
            return
        self._task = asyncio.get_running_loop().create_task(self._run(PATTERNS[name], intensity / 100))

    async def _run(self, steps: list[tuple[int, int]], level: float) -> None:
        try:
            for on_ms, off_ms in steps:
                self._out.value = level
                await asyncio.sleep(on_ms / 1000)
                self._out.value = 0
                await asyncio.sleep(off_ms / 1000)
        finally:
            self._out.value = 0


async def run_badge(pairing_requested: bool) -> None:
    from bless import BlessServer, GATTAttributePermissions, GATTCharacteristicProperties
    from gpiozero import Button

    started = time.monotonic()

    def uptime_ms() -> int:
        return int((time.monotonic() - started) * 1000)

    button = Button(BUTTON_GPIO, pull_up=True, bounce_time=None)
    motor = Motor(MOTOR_GPIO)

    if pairing_requested:
        for address in paired_devices():
            bluetoothctl("remove", address)
        motor.play("pairing")
    pairing_mode = pairing_requested or not paired_devices()
    if pairing_mode:
        bluetoothctl("pairable", "on")
        bluetoothctl("discoverable", "on")

    enc_read = getattr(GATTAttributePermissions, "read_encryption_required", GATTAttributePermissions.readable)
    enc_write = getattr(GATTAttributePermissions, "write_encryption_required", GATTAttributePermissions.writeable)
    props = GATTCharacteristicProperties

    loop = asyncio.get_running_loop()
    suffix = bluetoothctl("show").split("Controller ")[-1][12:17].replace(":", "") or "0000"
    server = BlessServer(name=f"Vera Badge {suffix.upper()}", loop=loop)

    def on_read(characteristic, **_kwargs) -> bytearray:
        if str(characteristic.uuid).lower() == BADGE_INFO_UUID:
            return bytearray(encode_badge_info(bool(paired_devices()), pairing_mode, uptime_ms()))
        return characteristic.value

    def on_write(characteristic, value, **_kwargs) -> None:
        if str(characteristic.uuid).lower() == HAPTIC_COMMAND_UUID:
            command = parse_haptic_command(bytes(value))
            if command:
                loop.call_soon_threadsafe(motor.play, *command)

    server.read_request_func = on_read
    server.write_request_func = on_write

    await server.add_new_service(VERA_SERVICE_UUID)
    await server.add_new_characteristic(VERA_SERVICE_UUID, BUTTON_EVENT_UUID, props.notify, None, enc_read)
    await server.add_new_characteristic(
        VERA_SERVICE_UUID, HAPTIC_COMMAND_UUID, props.write | props.write_without_response, None, enc_write
    )
    await server.add_new_characteristic(
        VERA_SERVICE_UUID, BADGE_INFO_UUID, props.read, bytearray(encode_badge_info(False, pairing_mode, 0)), enc_read
    )
    battery = read_battery_percent()
    if battery is not None:
        await server.add_new_service(BATTERY_SERVICE_UUID)
        await server.add_new_characteristic(
            BATTERY_SERVICE_UUID, BATTERY_LEVEL_UUID, props.read | props.notify, bytearray([battery]),
            GATTAttributePermissions.readable,
        )
    await server.start()
    print("Vera badge advertising. Press Ctrl+C to stop.")

    seq = int.from_bytes(os.urandom(2), "little")
    detector = GestureDetector()
    pairing_until = time.monotonic() + PAIRING_WINDOW_S
    last_battery_check = time.monotonic()

    async def send(gesture: str) -> None:
        nonlocal seq
        if not await server.is_connected():
            motor.play("attention")  # never queue a press for later (BLE_SPEC.md 3.1)
            return
        seq = (seq + 1) & 0xFFFF
        server.get_characteristic(BUTTON_EVENT_UUID).value = bytearray(encode_button_event(gesture, seq, uptime_ms()))
        server.update_value(VERA_SERVICE_UUID, BUTTON_EVENT_UUID)

    try:
        while True:
            for event in detector.update(button.is_pressed, uptime_ms()):
                if event == "down":
                    motor.play("tick")
                elif event == "long":
                    motor.play("longAck")
                    await send("long")
                else:
                    await send(event)
            now = time.monotonic()
            if pairing_mode and now >= pairing_until and paired_devices():
                pairing_mode = False
                bluetoothctl("pairable", "off")
                bluetoothctl("discoverable", "off")
            if battery is not None and now - last_battery_check >= 60:
                last_battery_check = now
                level = read_battery_percent()
                if level is not None and abs(level - battery) >= 5:
                    battery = level
                    server.get_characteristic(BATTERY_LEVEL_UUID).value = bytearray([level])
                    server.update_value(BATTERY_SERVICE_UUID, BATTERY_LEVEL_UUID)
            await asyncio.sleep(POLL_MS / 1000)
    finally:
        await server.stop()


def main() -> int:
    parser = argparse.ArgumentParser(description="Vera badge reference (untested)")
    parser.add_argument("--self-test", action="store_true", help="check payloads and gesture timings, no hardware")
    parser.add_argument("--pairing", action="store_true", help="forget the paired phone and accept a new one")
    args = parser.parse_args()
    if args.self_test:
        self_test()
        return 0
    try:
        asyncio.run(run_badge(args.pairing))
    except KeyboardInterrupt:
        pass
    return 0


if __name__ == "__main__":
    sys.exit(main())
