/**
 * Vera badge Bluetooth LE protocol, version 1. The normative description is docs/BLE_SPEC.md;
 * keep the two in sync.
 */
import { EVENT_CODE, GESTURE_BY_CODE, type Gesture } from './types';

export const PROTOCOL_VERSION = 0x01;

/** Custom 128-bit UUIDs (lower case, as react-native-ble-plx reports them). */
export const VERA_SERVICE_UUID = '5935a001-cfd2-4822-b181-dfb6cf111b00';
export const BUTTON_EVENT_CHAR_UUID = '5935a002-cfd2-4822-b181-dfb6cf111b00';
export const HAPTIC_COMMAND_CHAR_UUID = '5935a003-cfd2-4822-b181-dfb6cf111b00';
export const BADGE_INFO_CHAR_UUID = '5935a004-cfd2-4822-b181-dfb6cf111b00';

/** Standard Bluetooth SIG Battery Service / Battery Level. */
export const BATTERY_SERVICE_UUID = '0000180f-0000-1000-8000-00805f9b34fb';
export const BATTERY_LEVEL_CHAR_UUID = '00002a19-0000-1000-8000-00805f9b34fb';

/** Advertised local name: "Vera Badge" or "Vera Badge XXXX" (last 4 hex digits of the address). */
export const ADVERTISED_NAME_PREFIX = 'Vera Badge';

/** Events older than this when they reach the phone are not acted on. */
export const STALE_EVENT_MS = 3000;

export type ButtonEventPayload = {
  version: number;
  code: number;
  gesture: Gesture;
  /** uint16, +1 per gesture, wraps 65535 -> 0. */
  seq: number;
  /** uint32 ms since the badge booted, when the gesture was recognised; null if not sent. */
  uptimeMs: number | null;
};

export type ParseResult<T> = { ok: true; value: T } | { ok: false; error: string };

/**
 * Button-event characteristic value (notify):
 *   byte 0      protocol version (0x01)
 *   byte 1      event code (0x01 single, 0x02 long, 0x03 double, 0x04 triple)
 *   bytes 2-3   sequence number, uint16 little-endian
 *   bytes 4-7   uptime in ms, uint32 little-endian (OPTIONAL: the payload may stop after byte 3)
 *   bytes 8+    reserved; v1 readers ignore them
 */
export function parseButtonEvent(bytes: Uint8Array): ParseResult<ButtonEventPayload> {
  if (bytes.length < 4) return { ok: false, error: `too short (${bytes.length} bytes, need at least 4)` };
  const version = bytes[0];
  if (version !== PROTOCOL_VERSION) return { ok: false, error: `unsupported protocol version ${version}` };
  const code = bytes[1];
  const gesture = GESTURE_BY_CODE[code];
  if (!gesture) return { ok: false, error: `unknown event code 0x${code.toString(16).padStart(2, '0')}` };
  const seq = bytes[2] | (bytes[3] << 8);
  let uptimeMs: number | null = null;
  if (bytes.length >= 8) {
    uptimeMs = (bytes[4] | (bytes[5] << 8) | (bytes[6] << 16) | (bytes[7] << 24)) >>> 0;
  } else if (bytes.length > 4) {
    return { ok: false, error: `bad length ${bytes.length} (expected 4, or 8 and more)` };
  }
  return { ok: true, value: { version, code, gesture, seq, uptimeMs } };
}

/** The badge side of parseButtonEvent (used by tests and as a reference for firmware). */
export function encodeButtonEvent(gesture: Gesture, seq: number, uptimeMs?: number): Uint8Array {
  const out = new Uint8Array(uptimeMs === undefined ? 4 : 8);
  out[0] = PROTOCOL_VERSION;
  out[1] = EVENT_CODE[gesture];
  out[2] = seq & 0xff;
  out[3] = (seq >> 8) & 0xff;
  if (uptimeMs !== undefined) {
    const u = uptimeMs >>> 0;
    out[4] = u & 0xff;
    out[5] = (u >>> 8) & 0xff;
    out[6] = (u >>> 16) & 0xff;
    out[7] = (u >>> 24) & 0xff;
  }
  return out;
}

/** Haptic-command characteristic (write): byte 0 = pattern id, byte 1 (optional) = intensity %. */
export const HAPTIC = {
  stop: 0x00,
  /** Two short buzzes: the phone accepted a double/triple tap and the cancel window started. */
  confirm: 0x01,
  /** One long buzz: the action was cancelled. */
  cancel: 0x02,
  /** Three gentle pulses: the check-in is finished. */
  checkinDone: 0x03,
  /** Two medium buzzes: please look at your phone (e.g. a press was skipped). */
  attention: 0x04,
  /** Short-short-long: the text was sent or the call started. */
  sent: 0x05,
} as const;

export type HapticPatternName = keyof typeof HAPTIC;

export function encodeHapticCommand(pattern: HapticPatternName, intensityPercent?: number): Uint8Array {
  if (intensityPercent === undefined) return Uint8Array.of(HAPTIC[pattern]);
  const clamped = Math.max(0, Math.min(100, Math.round(intensityPercent)));
  return Uint8Array.of(HAPTIC[pattern], clamped);
}

export type BadgeInfo = {
  version: number;
  bonded: boolean;
  pairingMode: boolean;
  uptimeMs: number;
  firmwareMajor: number;
  firmwareMinor: number;
};

/**
 * Badge-info characteristic (read), 8 bytes:
 *   byte 0      protocol version
 *   byte 1      flags: bit 0 = has a bond, bit 1 = in pairing mode
 *   bytes 2-5   current uptime in ms, uint32 little-endian
 *   byte 6      firmware major, byte 7 firmware minor
 */
export function parseBadgeInfo(bytes: Uint8Array): ParseResult<BadgeInfo> {
  if (bytes.length < 8) return { ok: false, error: `too short (${bytes.length} bytes, need 8)` };
  if (bytes[0] !== PROTOCOL_VERSION) return { ok: false, error: `unsupported protocol version ${bytes[0]}` };
  return {
    ok: true,
    value: {
      version: bytes[0],
      bonded: (bytes[1] & 0x01) !== 0,
      pairingMode: (bytes[1] & 0x02) !== 0,
      uptimeMs: (bytes[2] | (bytes[3] << 8) | (bytes[4] << 16) | (bytes[5] << 24)) >>> 0,
      firmwareMajor: bytes[6],
      firmwareMinor: bytes[7],
    },
  };
}

/**
 * Drops repeated notifications. A sequence number is new when it is 1..32767 steps ahead of the
 * last one (mod 65536). Call reset() on every new connection, because the badge may have rebooted.
 */
export class EventDeduper {
  private last: number | null = null;

  reset(): void {
    this.last = null;
  }

  accept(seq: number): boolean {
    const s = seq & 0xffff;
    if (this.last === null) {
      this.last = s;
      return true;
    }
    const ahead = (s - this.last + 0x10000) & 0xffff;
    if (ahead >= 1 && ahead <= 0x7fff) {
      this.last = s;
      return true;
    }
    return false;
  }
}

/**
 * How old an event is, using the offset between the phone clock and the badge uptime
 * (phoneMs - badgeUptimeMs, measured when the badge-info characteristic was read).
 * Returns null when it can't be known.
 */
export function eventAgeMs(nowMs: number, clockOffsetMs: number | null, uptimeMs: number | null): number | null {
  if (clockOffsetMs === null || uptimeMs === null) return null;
  return Math.max(0, nowMs - (clockOffsetMs + uptimeMs));
}

export function isStale(ageMs: number | null | undefined): boolean {
  return ageMs !== null && ageMs !== undefined && ageMs > STALE_EVENT_MS;
}
