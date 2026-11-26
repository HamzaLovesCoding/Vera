/** Small helpers: base64, UTF-8, multipart bodies, phone numbers, invite codes, journal filters. */
import { buildMultipart } from '../src/api/multipart';
import type { CheckIn, JournalItem, Reflection } from '../src/api/types';
import { distressPairs, filterJournal } from '../src/journal/model';
import { auditActionLabel, formatInviteCode } from '../src/sharing/format';
import { base64ToBytes, bytesToBase64 } from '../src/util/base64';
import { normalizePhone } from '../src/util/phone';
import { utf8Decode, utf8Encode } from '../src/util/utf8';

test('base64 matches Node (standard alphabet, with padding)', () => {
  for (let n = 0; n < 40; n += 1) {
    const bytes = Uint8Array.from({ length: n }, (_, i) => (i * 37 + n) & 0xff);
    const expected = Buffer.from(bytes).toString('base64');
    expect(bytesToBase64(bytes)).toBe(expected);
    expect(Array.from(base64ToBytes(expected))).toEqual(Array.from(bytes));
  }
  expect(() => base64ToBytes('abc')).toThrow();
});

test('UTF-8 round trip including emoji and accents', () => {
  const text = 'café ☕ 🙂 你好';
  expect(Array.from(utf8Encode(text))).toEqual(Array.from(Buffer.from(text, 'utf8')));
  expect(utf8Decode(utf8Encode(text))).toBe(text);
});

test('multipart body: fields and in-memory files', () => {
  const { body, contentType } = buildMultipart(
    [
      { name: 'mock_scenario', value: 'tv_weather' },
      { name: 'audio', filename: 'checkin.wav', contentType: 'audio/wav', data: Uint8Array.from([1, 2, 3]) },
    ],
    'BOUNDARY',
  );
  expect(contentType).toBe('multipart/form-data; boundary=BOUNDARY');
  const text = Buffer.from(body).toString('latin1');
  expect(text).toBe(
    '--BOUNDARY\r\nContent-Disposition: form-data; name="mock_scenario"\r\n\r\ntv_weather\r\n' +
      '--BOUNDARY\r\nContent-Disposition: form-data; name="audio"; filename="checkin.wav"\r\nContent-Type: audio/wav\r\n\r\n\u0001\u0002\u0003\r\n' +
      '--BOUNDARY--\r\n',
  );
});

test('phone numbers are normalized to E.164', () => {
  expect(normalizePhone('+1 (202) 555-0142')).toBe('+12025550142');
  expect(normalizePhone('+44 20 7946 0958')).toBe('+442079460958');
  expect(normalizePhone('202-555-0142')).toBeNull(); // needs the country code
  expect(normalizePhone('+0123')).toBeNull();
  expect(normalizePhone('')).toBeNull();
});

test('invite codes are shown as ABCD-EFGH', () => {
  expect(formatInviteCode('abcd2345')).toBe('ABCD-2345');
  expect(formatInviteCode('ABCD-2345')).toBe('ABCD-2345');
  expect(formatInviteCode('short')).toBe('SHORT');
});

test('access history shows the server action names in plain words', () => {
  expect(auditActionLabel('viewed_reflections')).toBe('viewed your reflections');
  expect(auditActionLabel('access_refused')).toBe('tried to view after access ended (refused)');
  expect(auditActionLabel('some_new_action')).toBe('some new action');
});

describe('journal', () => {
  const checkin = (id: string, at: string, before: number | null, after: number | null): JournalItem => ({
    kind: 'checkin',
    at,
    item: { id, started_at: at, distress_before: before, distress_after: after } as CheckIn,
  });
  const reflection = (id: string, at: string, type: Reflection['type']): JournalItem => ({
    kind: 'reflection',
    at,
    item: { id, created_at: at, type } as Reflection,
  });
  const items = [
    checkin('c1', '2026-11-20T10:00:00Z', 4, 2),
    reflection('r1', '2026-11-21T10:00:00Z', 'voice'),
    checkin('c2', '2026-11-19T10:00:00Z', 5, 3),
    checkin('c3', '2026-11-22T10:00:00Z', 3, null),
    reflection('r2', '2026-11-22T11:00:00Z', 'misreading'),
  ];

  test('filters by kind and type', () => {
    expect(filterJournal(items, 'checkin', 'all')).toHaveLength(3);
    expect(filterJournal(items, 'reflection', 'all')).toHaveLength(2);
    expect(filterJournal(items, 'all', 'voice').map((e) => e.item.id)).toEqual(['r1']);
  });

  test('before/after pairs: only complete check-ins, oldest first', () => {
    expect(distressPairs(items).map((p) => [p.before, p.after])).toEqual([
      [5, 3],
      [4, 2],
    ]);
    expect(distressPairs(items, 1).map((p) => p.before)).toEqual([4]);
  });
});
