/** BLE payloads exactly as docs/BLE_SPEC.md describes them. */
import {
  ADVERTISED_NAME_PREFIX,
  BATTERY_LEVEL_CHAR_UUID,
  BATTERY_SERVICE_UUID,
  BUTTON_EVENT_CHAR_UUID,
  EventDeduper,
  HAPTIC,
  STALE_EVENT_MS,
  VERA_SERVICE_UUID,
  encodeButtonEvent,
  encodeHapticCommand,
  eventAgeMs,
  isStale,
  parseBadgeInfo,
  parseButtonEvent,
} from '../src/badge/protocol';

const bytes = (...values: number[]) => Uint8Array.from(values);

describe('button event', () => {
  test('spec examples', () => {
    expect(parseButtonEvent(bytes(0x01, 0x01, 0x07, 0x00))).toEqual({
      ok: true,
      value: { version: 1, code: 1, gesture: 'single', seq: 7, uptimeMs: null },
    });
    expect(parseButtonEvent(bytes(0x01, 0x04, 0x02, 0x01, 0x40, 0x42, 0x0f, 0x00))).toEqual({
      ok: true,
      value: { version: 1, code: 4, gesture: 'triple', seq: 258, uptimeMs: 1_000_000 },
    });
  });

  test('all four codes and a large uptime (unsigned)', () => {
    const gestures = ['single', 'long', 'double', 'triple'] as const;
    gestures.forEach((g, i) => {
      const parsed = parseButtonEvent(bytes(1, i + 1, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff));
      expect(parsed.ok && parsed.value).toMatchObject({ gesture: g, seq: 65535, uptimeMs: 4294967295 });
    });
  });

  test('encode/parse round trip, with and without uptime', () => {
    expect(parseButtonEvent(encodeButtonEvent('double', 513))).toMatchObject({ ok: true, value: { gesture: 'double', seq: 513, uptimeMs: null } });
    expect(parseButtonEvent(encodeButtonEvent('long', 9, 123456))).toMatchObject({ ok: true, value: { gesture: 'long', uptimeMs: 123456 } });
    expect(Array.from(encodeButtonEvent('single', 7))).toEqual([1, 1, 7, 0]);
  });

  test('extra trailing bytes are reserved and ignored', () => {
    expect(parseButtonEvent(bytes(1, 2, 5, 0, 1, 0, 0, 0, 0xaa, 0xbb)).ok).toBe(true);
  });

  test('bad payloads are rejected', () => {
    expect(parseButtonEvent(bytes(1, 1, 0)).ok).toBe(false); // too short
    expect(parseButtonEvent(bytes(1, 1, 0, 0, 9)).ok).toBe(false); // 5 bytes
    expect(parseButtonEvent(bytes(1, 1, 0, 0, 9, 9, 9)).ok).toBe(false); // 7 bytes
    expect(parseButtonEvent(bytes(2, 1, 0, 0)).ok).toBe(false); // unknown version
    expect(parseButtonEvent(bytes(1, 0x09, 0, 0)).ok).toBe(false); // unknown event code
    expect(parseButtonEvent(bytes(1, 0x00, 0, 0)).ok).toBe(false);
  });
});

describe('badge info', () => {
  test('parses flags, uptime and firmware', () => {
    expect(parseBadgeInfo(bytes(1, 0b11, 0x04, 0x03, 0x02, 0x01, 0, 1))).toEqual({
      ok: true,
      value: { version: 1, bonded: true, pairingMode: true, uptimeMs: 0x01020304, firmwareMajor: 0, firmwareMinor: 1 },
    });
    expect(parseBadgeInfo(bytes(1, 0b01, 0, 0, 0, 0, 2, 3))).toMatchObject({ ok: true, value: { bonded: true, pairingMode: false } });
    expect(parseBadgeInfo(bytes(1, 0, 0)).ok).toBe(false);
    expect(parseBadgeInfo(bytes(7, 0, 0, 0, 0, 0, 0, 0)).ok).toBe(false);
  });
});

describe('haptic command', () => {
  test('pattern ids', () => {
    expect(HAPTIC).toEqual({ stop: 0, confirm: 1, cancel: 2, checkinDone: 3, attention: 4, sent: 5 });
    expect(Array.from(encodeHapticCommand('confirm'))).toEqual([1]);
    expect(Array.from(encodeHapticCommand('sent', 50))).toEqual([5, 50]);
    expect(Array.from(encodeHapticCommand('cancel', 180))).toEqual([2, 100]);
    expect(Array.from(encodeHapticCommand('attention', -4))).toEqual([4, 0]);
  });
});

describe('de-duplication by sequence number', () => {
  test('repeats and old numbers are dropped; wrap-around is accepted', () => {
    const d = new EventDeduper();
    expect(d.accept(10)).toBe(true);
    expect(d.accept(10)).toBe(false);
    expect(d.accept(9)).toBe(false);
    expect(d.accept(11)).toBe(true);
    expect(d.accept(20)).toBe(true); // gaps are fine (missed notifications)
    const w = new EventDeduper();
    expect(w.accept(65535)).toBe(true);
    expect(w.accept(0)).toBe(true);
    expect(w.accept(65535)).toBe(false);
  });

  test('reset() forgets the last number (new connection, badge may have rebooted)', () => {
    const d = new EventDeduper();
    d.accept(500);
    expect(d.accept(3)).toBe(false);
    d.reset();
    expect(d.accept(3)).toBe(true);
  });
});

describe('staleness', () => {
  test('age from the badge clock offset', () => {
    // badge read 10_000 ms uptime at phone time 1_000_000 -> offset 990_000
    expect(eventAgeMs(1_000_500, 990_000, 10_000)).toBe(500);
    expect(eventAgeMs(1_000_500, null, 10_000)).toBeNull();
    expect(eventAgeMs(1_000_500, 990_000, null)).toBeNull();
    expect(eventAgeMs(0, 990_000, 10_000)).toBe(0); // never negative
  });

  test('more than 3 s old is stale; unknown age is not', () => {
    expect(STALE_EVENT_MS).toBe(3000);
    expect(isStale(3000)).toBe(false);
    expect(isStale(3001)).toBe(true);
    expect(isStale(null)).toBe(false);
    expect(isStale(undefined)).toBe(false);
  });
});

test('UUIDs and name match the spec', () => {
  expect(VERA_SERVICE_UUID).toBe('5935a001-cfd2-4822-b181-dfb6cf111b00');
  expect(BUTTON_EVENT_CHAR_UUID).toBe('5935a002-cfd2-4822-b181-dfb6cf111b00');
  expect(BATTERY_SERVICE_UUID).toBe('0000180f-0000-1000-8000-00805f9b34fb');
  expect(BATTERY_LEVEL_CHAR_UUID).toBe('00002a19-0000-1000-8000-00805f9b34fb');
  expect(ADVERTISED_NAME_PREFIX).toBe('Vera Badge');
});
