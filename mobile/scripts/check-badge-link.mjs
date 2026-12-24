// Runs the real src/badge/ble.ts against a fake Bluetooth stack: simulators have none, and this is the code
// that keeps a badge working after it goes out of range.
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

const fakes = {
  'react-native': `export const Platform = { OS: 'ios' }; export const PermissionsAndroid = {};`,
  'expo-secure-store': `
    export const store = new Map();
    export const getItemAsync = async (k) => store.get(k) ?? null;
    export const setItemAsync = async (k, v) => void store.set(k, v);
    export const deleteItemAsync = async (k) => void store.delete(k);`,
  'react-native-ble-plx': `
    export const State = { PoweredOn: 'PoweredOn' };
    export const radio = { inRange: true, pending: [], connects: 0, writes: [], onPress: null, drop: null, power: null, refuse: false };
    const STATUS = btoa(String.fromCharCode(1, 0, 1, 3));
    const link = (id) => ({
      id,
      discoverAllServicesAndCharacteristics: async () => {},
      readCharacteristicForService: async (_s, c) => ({ value: c.startsWith('7e5a0004') ? STATUS : null }),
      monitorCharacteristicForService: (_s, _c, cb) => { radio.onPress = (b) => cb(null, { value: btoa(String.fromCharCode(...b)) }); return { remove() {} }; },
      onDisconnected: (cb) => { radio.drop = cb; return { remove() {} }; },
      writeCharacteristicWithoutResponseForService: async (_s, _c, v) => void radio.writes.push([...atob(v)].map((x) => x.charCodeAt(0))),
    });
    export class BleManager {
      onStateChange(cb, now) { radio.power = cb; if (now) queueMicrotask(() => cb('PoweredOn')); return { remove() { radio.power = null; } }; }
      async state() { return 'PoweredOn'; }
      async startDeviceScan() {}
      async stopDeviceScan() {}
      connectToDevice(id) {
        radio.connects++;
        if (radio.refuse) return Promise.reject(new Error('refused'));
        if (radio.inRange) return Promise.resolve(link(id));
        return new Promise((ok, no) => radio.pending.push({ id, ok: () => ok(link(id)), no }));
      }
      async cancelDeviceConnection(id) { radio.pending.filter((p) => p.id === id).forEach((p) => p.no(new Error('cancelled'))); radio.pending = radio.pending.filter((p) => p.id !== id); }
    }`,
  '../crypto/e2e': `
    export const b64Standard = (b) => btoa(String.fromCharCode(...b));
    export const b64StandardDecode = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));`,
};
registerHooks({
  resolve(spec, ctx, next) {
    if (fakes[spec]) return { url: `data:text/javascript,${encodeURIComponent(fakes[spec])}`, shortCircuit: true };
    return next(spec === './events' ? './events.ts' : spec, ctx);
  },
});

const { radio } = await import('react-native-ble-plx');
const { store } = await import('expo-secure-store');
const { connectBadge, disconnectBadge, forgetBadge, resumeBadge, sendBadgeHaptic, useBadgeBle } = await import('../src/badge/ble.ts');
const { onBadgeGesture } = await import('../src/badge/events.ts');
const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms));
const status = () => useBadgeBle.getState().status;
const presses = [];
onBadgeGesture((g) => presses.push(g));

// No badge yet: signing in must not touch Bluetooth (iOS would ask for permission out of nowhere).
await resumeBadge('alex');
await tick();
assert.equal(radio.power, null);

await connectBadge('B1', 'Vera Badge');
assert.equal(status(), 'connected');
assert.deepEqual(useBadgeBle.getState().info, { firmware: '0.1', hasMic: true, hasCamera: true });
radio.onPress([1, 1, 0, 0, 10, 0, 0, 0]);
await sendBadgeHaptic(3);
assert.deepEqual([presses, radio.writes], [['single'], [[3]]]);

// Out of range, then back: reconnects by itself, ignores the replayed press, takes a new one.
radio.inRange = false;
radio.drop();
assert.equal(status(), 'waiting');
await tick(1100);
assert.equal(radio.pending.length, 1);
radio.pending.shift().ok();
await tick();
assert.equal(status(), 'connected');
radio.onPress([1, 1, 0, 0, 10, 0, 0, 0]);
radio.onPress([1, 2, 1, 0, 20, 0, 0, 0]);
assert.deepEqual(presses, ['single', 'double']);

// Sign-out while waiting cancels the request; someone else's sign-in never reaches this badge.
radio.drop();
await tick(1100);
await disconnectBadge();
assert.deepEqual([status(), radio.pending.length], ['idle', 0]);
let before = radio.connects;
await resumeBadge('jordan');
await tick();
assert.deepEqual([status(), radio.connects], ['idle', before]);

// The same person signs back in: the badge comes back without pairing again.
await disconnectBadge();
radio.inRange = true;
await resumeBadge('alex');
await tick();
assert.equal(status(), 'connected');

// Bluetooth switched back on after a failed attempt.
radio.refuse = true;
radio.drop();
await tick(1100);
assert.equal(status(), 'waiting');
radio.refuse = false;
radio.power('PoweredOn');
await tick();
assert.equal(status(), 'connected');

// Disconnect means disconnect.
await forgetBadge();
before = radio.connects;
await resumeBadge('alex');
await tick(1100);
assert.deepEqual([status(), store.has('vera.badge'), radio.connects], ['idle', false, before]);

console.log('Badge link passed: reconnects by itself, only for its owner.');
process.exit(0);
