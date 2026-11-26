/** Double tap: text the trusted contact (server first, SMS composer fallback, safe mode shows it). */
import { ApiError } from '../src/api/client';
import type { TextContactResponse, TrustedContact } from '../src/api/types';
import { buildContactMessage, maskPhone, textTrustedContact, type TextContactDeps } from '../src/safety/textContact';
import { NO_COORDS } from '../src/services/location';

const CONTACT: TrustedContact = { name: 'Sam', phone_e164: '+12025550142', preset_message: 'Please check on me.' };
const HERE = { lat: 38.8977123, lon: -77.0365456, accuracy_m: 14.6 };

function deps(response: TextContactResponse | Error, overrides: Partial<TextContactDeps> = {}) {
  return {
    safeMode: true,
    textContact: jest.fn(async () => {
      if (response instanceof Error) throw response;
      return response;
    }),
    getContact: jest.fn(async () => CONTACT),
    cachedContact: CONTACT,
    openComposer: jest.fn(async () => 'opened' as const),
    ...overrides,
  };
}

test('message text matches the server format, with a map link when there is a location', () => {
  expect(buildContactMessage(' Please check on me. ', NO_COORDS)).toBe('Please check on me.');
  const withPlace = buildContactMessage('Please check on me.', HERE);
  expect(withPlace).toContain('https://maps.google.com/?q=38.89771,-77.03655');
  expect(withPlace).toContain('15');
});

test('phone numbers are masked except the last 4 digits', () => {
  expect(maskPhone('+12025550142')).toBe('+1••••••0142');
  expect(maskPhone('12345')).toBe('•••••');
});

test('dry run: shows what the server would have sent, opens nothing', async () => {
  const d = deps({ mode: 'dry_run', message_preview: 'Please check on me.', to_masked: '+1••••••0142' });
  const out = await textTrustedContact(d, HERE);
  expect(out).toMatchObject({ kind: 'dry-run', preview: 'Please check on me.', withLocation: true });
  expect(d.textContact).toHaveBeenCalledWith(HERE);
  expect(d.openComposer).not.toHaveBeenCalled();
});

test('sent by the server', async () => {
  const d = deps({ mode: 'sent', message_preview: 'x', to_masked: '+1••••••0142' }, { safeMode: false });
  expect((await textTrustedContact(d, NO_COORDS)).kind).toBe('sent');
  expect(d.openComposer).not.toHaveBeenCalled();
});

test('not configured: safe mode shows the composer text but never opens it', async () => {
  const d = deps({ mode: 'not_configured', message_preview: 'Please check on me.', to_masked: 'x' });
  const out = await textTrustedContact(d, NO_COORDS);
  expect(out).toMatchObject({ kind: 'composer-safe', preview: 'Please check on me.', offline: false, withLocation: false });
  expect(d.openComposer).not.toHaveBeenCalled();
});

test('not configured, safe mode off: opens the composer with the full number', async () => {
  const d = deps({ mode: 'not_configured', message_preview: 'Please check on me.', to_masked: 'x' }, { safeMode: false });
  expect((await textTrustedContact(d, NO_COORDS)).kind).toBe('composer-opened');
  expect(d.openComposer).toHaveBeenCalledWith('+12025550142', 'Please check on me.');
});

test('server unreachable: falls back to the cached contact and builds the text on the phone', async () => {
  const d = deps(new TypeError('Network request failed'));
  const out = await textTrustedContact(d, HERE);
  expect(out).toMatchObject({ kind: 'composer-safe', offline: true, withLocation: true });
  expect(out.kind === 'composer-safe' && out.preview).toContain('maps.google.com');
});

test('server error 5xx also falls back; 404 means no contact; 400 is an error', async () => {
  expect((await textTrustedContact(deps(new ApiError(503, 'down')), NO_COORDS)).kind).toBe('composer-safe');
  expect((await textTrustedContact(deps(new ApiError(404, 'none')), NO_COORDS)).kind).toBe('no-contact');
  expect(await textTrustedContact(deps(new ApiError(400, 'bad')), NO_COORDS)).toEqual({ kind: 'error', message: 'bad' });
  expect((await textTrustedContact(deps(new TypeError('x'), { cachedContact: null }), NO_COORDS)).kind).toBe('error');
});
