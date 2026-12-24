// The five seconds before a text or a 988 call: when a badge tap cancels, when it doesn't, and what happens with
// the phone locked. Runs the real countdown and gesture code with a fake clock, phone and badge.
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { mock } from 'node:test';

const fakes = {
  'react-native': `
    const subs = new Set();
    export const AppState = {
      currentState: 'active',
      addEventListener: (_e, f) => { subs.add(f); return { remove: () => subs.delete(f) }; },
      go(s) { this.currentState = s; [...subs].forEach((f) => f(s)); },
    };`,
  'expo-router': `export const went = []; export const router = { push: (p) => went.push(p), replace: (p) => went.push('replace ' + p) };`,
  '../../modules/vera-background': `export const stayAwake = () => {};`,
  '../capture/audioBuffer': `export const snapshotRolling = () => null; export const useAudio = { getState: () => ({ captureActive: false }) };`,
  '../feedback/haptics': `export const vibrate = async () => {};`,
  '../store/prefs': `export const usePrefs = { getState: () => ({}) };`,
  './badgeMedia': `export const badgeMediaAvailable = () => false; export const fetchBadgeMedia = async () => null;`,
};
registerHooks({
  resolve(spec, ctx, next) {
    if (fakes[spec]) return { url: `data:text/javascript,${encodeURIComponent(fakes[spec])}`, shortCircuit: true };
    return next(/^\.\.?\/.*\/(countdown|whenVisible)$/.test(spec) ? `${spec}.ts` : spec, ctx);
  },
});
mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
// In small steps: the fake clock moves Date to the end of a tick first, which would look like the phone being asleep.
const pass = (ms) => {
  for (; ms > 0; ms -= 50) mock.timers.tick(Math.min(ms, 50));
};

const { AppState } = await import('react-native');
const { went } = await import('expo-router');
const { alertRunning, cancelOnPress, createCountdown } = await import('../src/safety/countdown.ts');
const { handleGesture } = await import('../src/badge/actions.ts');

/** Stands in for a screen: counts down, and stops when it's cancelled. */
function alert({ badge = true } = {}) {
  const a = { badge, ticks: [], result: null };
  const release = cancelOnPress(() => finish('cancelled'));
  const c = createCountdown({
    inView: () => AppState.currentState === 'active',
    badge: () => a.badge,
    onTick: (n) => a.ticks.push(n),
    onPause: () => {},
    onElapsed: () => finish('sent'),
  });
  const sub = AppState.addEventListener('change', c.sync);
  function finish(r) {
    assert.equal(a.result, null, 'cancelled and sent');
    a.result = r;
    c.stop();
    release();
    sub.remove();
  }
  c.sync();
  return a;
}
function check(name, fn) {
  AppState.currentState = 'active';
  went.length = 0;
  fn();
  pass(10_000);
  AppState.go('active');
  pass(10_000);
  assert.equal(alertRunning(), false, `${name}: left an alert behind`);
}

for (const locked of [false, true]) {
  for (const path of ['/safety/text', '/safety/call']) {
    check(`left alone (${path}, locked: ${locked})`, () => {
      if (locked) AppState.go('background');
      const a = alert();
      pass(4999);
      assert.equal(a.result, null);
      pass(1000);
      assert.deepEqual([a.result, a.ticks], ['sent', [5, 4, 3, 2, 1, 0]]);
    });
    for (const g of ['single', 'double', 'long']) {
      check(`${g} tap cancels (${path}, locked: ${locked})`, () => {
        if (locked) AppState.go('background');
        const a = alert();
        pass(2500);
        handleGesture(g, path);
        assert.equal(a.result, 'cancelled');
        assert.deepEqual(went, [], 'the cancelling tap must not also open something');
      });
    }
  }
}

check('a tap in the last moment still counts, though the badge reports it 400 ms later', () => {
  const a = alert();
  pass(4950 + 450);
  handleGesture('single', '/safety/text');
  assert.equal(a.result, 'cancelled');
});

check('a stray fourth tap does not cancel the call, and a later tap does', () => {
  const a = alert();
  pass(600);
  handleGesture('single', '/safety/call');
  assert.equal(a.result, null);
  pass(600);
  handleGesture('single', '/safety/call');
  assert.equal(a.result, 'cancelled');
});

check('triple tap always means 988', () => {
  const call = alert();
  pass(2000);
  handleGesture('triple', '/safety/call');
  assert.deepEqual([call.result, went], [null, []]);
  pass(10_000);
  assert.equal(call.result, 'sent');
  const text = alert();
  pass(2000);
  handleGesture('triple', '/safety/text');
  assert.deepEqual([text.result, went], [null, ['replace /safety/call']]);
  pass(10_000);
});

check('with a finished alert still on screen, a double tap starts a new one', () => {
  handleGesture('double', '/safety/text');
  handleGesture('double', '/home');
  assert.deepEqual(went, ['replace /safety/text', '/safety/text']);
});

check('without a badge, nothing counts down out of sight, and coming back gives five new seconds', () => {
  const a = alert({ badge: false });
  pass(3000);
  AppState.go('background');
  pass(60_000);
  assert.equal(a.result, null);
  AppState.go('active');
  pass(4900);
  assert.equal(a.result, null);
  pass(200);
  assert.equal(a.result, 'sent');
});

check('a badge that drops out while the phone is locked stops the countdown for good', () => {
  AppState.go('background');
  const a = alert();
  pass(2000);
  a.badge = false;
  pass(2000);
  a.badge = true;
  pass(60_000);
  assert.equal(a.result, null);
});

check('unlocking the phone part way does not restart the count', () => {
  AppState.go('background');
  const a = alert();
  pass(3000);
  AppState.go('active');
  pass(2700);
  assert.equal(a.result, 'sent');
});

check('if iOS paused the app, a stale text is not sent when it wakes', () => {
  AppState.go('background');
  const a = alert();
  pass(1500);
  mock.timers.setTime(Date.now() + 3 * 60 * 60_000); // asleep for three hours, then the overdue timer fires
  assert.equal(a.result, null);
  pass(30_000);
  assert.equal(a.result, null);
});

check('a press with the phone locked opens the check-in once it is unlocked, unless that was long ago', () => {
  AppState.go('background');
  handleGesture('single', '/home');
  assert.deepEqual(went, []);
  pass(30_000);
  AppState.go('active');
  assert.deepEqual(went, ['/checkin']);
  AppState.go('background');
  handleGesture('long', '/home');
  pass(5 * 60_000);
  AppState.go('active');
  assert.deepEqual(went, ['/checkin']);
  AppState.go('background');
  handleGesture('single', '/home');
  handleGesture('triple', '/home');
  AppState.go('active');
  assert.deepEqual(went, ['/checkin', '/safety/call'], 'a call replaces a waiting check-in');
});

check('a hold opens the sound source screen, and holding again there checks again', () => {
  handleGesture('long', '/home');
  handleGesture('long', '/source');
  assert.deepEqual(went, ['/source', 'replace /source']);
});

console.log('Safety countdown passed: one tap cancels, triple tap always means 988, nothing stale is sent.');
