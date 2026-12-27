// The app lock: when it asks, when it doesn't, and that it fails closed. Runs the real store with a fake phone.
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

const fakes = {
  'expo-secure-store': `
    export const saved = new Map(); export const phone = { broken: false };
    const io = async (f) => { if (phone.broken) throw new Error('keychain'); return f(); };
    export const getItemAsync = (k) => io(() => saved.get(k) ?? null);
    export const setItemAsync = (k, v) => io(() => void saved.set(k, v));
    export const deleteItemAsync = (k) => io(() => void saved.delete(k));`,
  'expo-local-authentication': `
    export const SecurityLevel = { NONE: 0, SECRET: 1 };
    export const face = { level: 1, prompts: 0, answer: null };
    export const getEnrolledLevelAsync = async () => face.level;
    export const authenticateAsync = () => { face.prompts++; return new Promise((r) => { face.answer = (success) => r({ success }); }); };`,
  '../copy/strings': `export const S = { cancel: '', lock: {} };`,
};
registerHooks({
  resolve: (spec, ctx, next) =>
    fakes[spec] ? { url: `data:text/javascript,${encodeURIComponent(fakes[spec])}`, shortCircuit: true } : next(spec, ctx),
});

const { saved, phone } = await import('expo-secure-store');
const { face } = await import('expo-local-authentication');
const { useLock, opensWithoutUnlock, forgetLock } = await import('../src/store/lock.ts');
const lock = () => useLock.getState();
const settle = () => new Promise((r) => setTimeout(r));
async function answer(promise, success) {
  await settle();
  face.answer(success);
  return promise;
}

async function check(name, fn) {
  saved.clear();
  Object.assign(phone, { broken: false });
  Object.assign(face, { level: 1, prompts: 0 });
  lock().close();
  try {
    await fn();
  } catch (e) {
    e.message = `${name}: ${e.message}`;
    throw e;
  }
}
const turnOn = async (id = 'casey') => {
  await lock().load(id, true);
  assert.equal(await answer(lock().setOn(true), true), 'ok');
};

await check('off by default, and leaving the app then changes nothing', async () => {
  await lock().load('casey');
  lock().onAppState('inactive');
  lock().onAppState('background');
  assert.deepEqual([lock().on, lock().locked, lock().covered], [false, false, false]);
});

await check('locks on leaving, stays locked on a refusal, opens on a match', async () => {
  await turnOn();
  assert.equal(lock().locked, false);
  lock().onAppState('background');
  lock().onAppState('active');
  assert.equal(lock().locked, true);
  await answer(lock().unlock(), false);
  assert.deepEqual([lock().locked, lock().asked], [true, true]);
  await answer(lock().unlock(), true);
  assert.equal(lock().locked, false);
});

await check('the app switcher hides the page without locking', async () => {
  await turnOn();
  lock().onAppState('inactive');
  assert.deepEqual([lock().covered, lock().locked], [true, false]);
  lock().onAppState('active');
  assert.deepEqual([lock().covered, lock().locked], [false, false]);
});

await check('the Face ID prompt itself does not count as leaving, so it cannot ask in a loop', async () => {
  await turnOn();
  lock().onAppState('background');
  lock().onAppState('active');
  const asking = lock().unlock();
  lock().onAppState('inactive');
  void lock().unlock();
  assert.equal(face.prompts, 2, 'one to turn it on, one to unlock');
  await answer(asking, false);
  lock().onAppState('active');
  assert.equal(lock().asked, true);
});

await check('outlasts signing out, and typing the password opens it', async () => {
  await turnOn();
  lock().close();
  assert.equal(lock().locked, true);
  await lock().load('casey', true);
  assert.deepEqual([lock().on, lock().locked], [true, false]);
  await lock().load('casey');
  assert.equal(lock().locked, true, 'opening the app again asks');
  await lock().load('james');
  assert.equal(lock().on, false, 'another account has its own setting');
});

await check('turning it on or off needs a match', async () => {
  await lock().load('casey', true);
  assert.equal(await answer(lock().setOn(true), false), 'cancelled');
  assert.deepEqual([lock().on, saved.size], [false, 0]);
  await turnOn();
  assert.equal(await answer(lock().setOn(false), false), 'cancelled');
  assert.deepEqual([lock().on, saved.size], [true, 1]);
  assert.equal(await answer(lock().setOn(false), true), 'ok');
  assert.deepEqual([lock().on, saved.size], [false, 0]);
});

await check('a failed save leaves the setting as it was', async () => {
  await lock().load('casey', true);
  phone.broken = true;
  await assert.rejects(answer(lock().setOn(true), true));
  assert.equal(lock().on, false);
});

await check('if the setting cannot be read, Vera asks', async () => {
  phone.broken = true;
  await lock().load('casey');
  assert.equal(lock().locked, true);
});

await check('a phone with no passcode: cannot turn it on, and cannot be shut out', async () => {
  await lock().load('casey', true);
  face.level = 0;
  assert.equal(await lock().setOn(true), 'no_passcode');
  face.level = 1;
  await turnOn();
  lock().onAppState('background');
  face.level = 0;
  await answer(lock().unlock(), false);
  assert.equal(lock().locked, false);
});

await check('an answer for one account never opens another', async () => {
  await turnOn('james');
  await turnOn('casey');
  lock().onAppState('background');
  const asking = lock().unlock();
  lock().close();
  await lock().load('james');
  await answer(asking, true);
  assert.equal(lock().locked, true);
});

await check('deleting the account removes the setting', async () => {
  await turnOn();
  await forgetLock('casey');
  assert.equal(saved.size, 0);
});

for (const p of ['/safety/call', '/safety/text', '/support']) assert.equal(opensWithoutUnlock(p), true, p);
for (const p of ['/', '/home', '/journal', '/journal/1', '/settings/contact', '/medication', '/checkin', '/source'])
  assert.equal(opensWithoutUnlock(p), false, p);

console.log('App lock passed: asks on every return, fails closed, and never stands in front of 988.');
