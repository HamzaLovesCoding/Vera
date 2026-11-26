/**
 * Safe mode (EXPO_PUBLIC_DEMO_SAFE_MODE=true, the default) must never dial or open SMS. All real
 * side effects are injected, so these tests prove safe mode never reaches them.
 */
import { DEMO_SAFE_MODE, parseFlag } from '../src/config';
import { callOutcomeText } from '../src/safety/callText';
import { callNumber, defaultPhoneDeps, textNumber, type PhoneDeps } from '../src/services/phone';
import S from '../src/strings';

function deps(overrides: Partial<PhoneDeps> = {}) {
  const d = {
    platform: 'ios',
    safeMode: true,
    openUrl: jest.fn(async () => true),
    requestCallPermission: jest.fn(async () => true),
    startCallIntent: jest.fn(async () => undefined),
    openSms: jest.fn(async () => 'opened' as const),
    ...overrides,
  };
  return d;
}

const untouched = (d: ReturnType<typeof deps>) => {
  expect(d.openUrl).not.toHaveBeenCalled();
  expect(d.requestCallPermission).not.toHaveBeenCalled();
  expect(d.startCallIntent).not.toHaveBeenCalled();
  expect(d.openSms).not.toHaveBeenCalled();
};

describe('safe mode', () => {
  test('is on by default, and only an explicit false turns it off', () => {
    expect(DEMO_SAFE_MODE).toBe(true);
    expect(parseFlag(undefined, true)).toBe(true);
    expect(parseFlag('', true)).toBe(true);
    expect(parseFlag('maybe', true)).toBe(true);
    expect(parseFlag('TRUE', true)).toBe(true);
    expect(parseFlag('false', true)).toBe(false);
    expect(parseFlag(' 0 ', true)).toBe(false);
  });

  test.each(['ios', 'android', 'web'])('calling 988 on %s dials nothing', async (platform) => {
    const d = deps({ platform });
    await expect(callNumber(d)).resolves.toBe('safe-mode');
    untouched(d);
    expect(callOutcomeText('safe-mode', platform)).toMatch(/988/);
  });

  test('texting 988 opens nothing', async () => {
    const d = deps();
    await expect(textNumber(d, '988', 'hello')).resolves.toBe('safe-mode');
    untouched(d);
  });

  test('defaultPhoneDeps() uses the safe-mode flag', () => {
    expect(defaultPhoneDeps().safeMode).toBe(true);
  });

  test('the safe-mode screens say what would have happened', () => {
    expect(S.safety.callSafeIos).toMatch(/988/);
    expect(S.safety.callSafeAndroid).toMatch(/988/);
  });
});

describe('when safe mode is off (real phones only)', () => {
  test('iOS opens the dialer with 988 (Apple does not allow auto-dialing)', async () => {
    const d = deps({ safeMode: false, platform: 'ios' });
    await expect(callNumber(d)).resolves.toBe('dialer-opened');
    expect(d.openUrl).toHaveBeenCalledWith('tel:988');
    expect(d.startCallIntent).not.toHaveBeenCalled();
  });

  test('Android with CALL_PHONE places the call directly', async () => {
    const d = deps({ safeMode: false, platform: 'android' });
    await expect(callNumber(d)).resolves.toBe('call-placed');
    expect(d.startCallIntent).toHaveBeenCalledWith('tel:988');
    expect(d.openUrl).not.toHaveBeenCalled();
  });

  test('Android without the permission falls back to the dialer', async () => {
    const d = deps({ safeMode: false, platform: 'android', requestCallPermission: jest.fn(async () => false) });
    await expect(callNumber(d)).resolves.toBe('permission-denied-dialer-opened');
    expect(d.startCallIntent).not.toHaveBeenCalled();
    expect(d.openUrl).toHaveBeenCalledWith('tel:988');
  });

  test('a failing dialer reports unavailable instead of throwing', async () => {
    const d = deps({ safeMode: false, openUrl: jest.fn(async () => Promise.reject(new Error('no dialer'))) });
    await expect(callNumber(d)).resolves.toBe('unavailable');
  });

  test('texting uses the composer first, then the sms: link', async () => {
    const d = deps({ safeMode: false, openSms: jest.fn(async () => 'unavailable' as const) });
    await expect(textNumber(d, '988', '')).resolves.toBe('opened');
    expect(d.openUrl).toHaveBeenCalledWith('sms:988');
  });
});
