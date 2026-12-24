// Runs the real src/health/healthkit.ts against a fake Apple Health with nights shaped like a watch records them.
// Clinicians read these numbers, and a wrong day or a double-counted night still looks plausible.
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

process.env.TZ = 'America/Los_Angeles';

const fakes = {
  'react-native': `export const Platform = { OS: 'ios' };`,
  '@kingstinct/react-native-healthkit': `
    export const CategoryValueSleepAnalysis = { inBed: 0, asleepUnspecified: 1, awake: 2, asleepCore: 3, asleepDeep: 4, asleepREM: 5 };
    export const health = { sleep: [], rhr: [], hrv: [], walks: [], broken: false, calls: 0 };
    const hit = (s, f) => s.endDate > f.date.startDate && s.startDate < f.date.endDate;
    export const isHealthDataAvailable = () => true;
    export const requestAuthorization = async () => true;
    export const queryCategorySamples = async (_t, o) => {
      health.calls++;
      if (health.broken) throw new Error('locked');
      return health.sleep.filter((s) => hit(s, o.filter));
    };
    export const queryQuantitySamples = async (t, o) => (t.includes('Resting') ? health.rhr : health.hrv).filter((s) => hit(s, o.filter));
    // Like HealthKit: each bucket is a day long and starts at the anchor's time of day.
    export const queryStatisticsCollectionForQuantity = async (_t, _s, anchor, _i, o) => {
      const out = [];
      for (let a = new Date(anchor); a < o.filter.date.endDate; ) {
        const b = new Date(a); b.setDate(b.getDate() + 1);
        const n = health.walks.filter((w) => w.at >= a && w.at < b && hit({ startDate: w.at, endDate: new Date(+w.at + 1) }, o.filter)).reduce((t, w) => t + w.n, 0);
        out.push(n ? { startDate: a, endDate: b, sumQuantity: { unit: 'count', quantity: n } } : { startDate: a, endDate: b });
        a = b;
      }
      return out;
    };`,
  '../api/client': `export const posts = []; export const api = { post: async (path, body) => void posts.push({ path, ...body }) };`,
  '../store/session': `
    export const session = { token: 't1', user: { health_sharing_enabled: true, is_synthetic: false } };
    export const useSession = { getState: () => session };`,
};
registerHooks({
  resolve(spec, ctx, next) {
    if (fakes[spec]) return { url: `data:text/javascript,${encodeURIComponent(fakes[spec])}`, shortCircuit: true };
    return next(spec === './days' ? './days.ts' : spec, ctx);
  },
});

const { health, CategoryValueSleepAnalysis: Z } = await import('@kingstinct/react-native-healthkit');
const { posts } = await import('../api/client');
const { session } = await import('../store/session');
const { readHealthDays, syncHealth, syncHealthIfStale } = await import(process.argv[2] ?? '../src/health/healthkit.ts');

const at = (s) => new Date(s); // no zone, so local time
const sleep = (from, to, value) => ({ startDate: at(from), endDate: at(to), value });
const reading = (when, quantity) => ({ startDate: at(when), endDate: at(when), quantity });
const now = at('2026-12-22T14:12:00');
const read = async () => Object.fromEntries((await readHealthDays(30, now)).map((d) => [d.day, d]));

// Two watch nights that start before midnight, with time awake. 7.25 h asleep, then 6 h.
health.sleep = [
  sleep('2026-12-19T22:15:00', '2026-12-20T06:30:00', Z.inBed),
  sleep('2026-12-19T22:30:00', '2026-12-19T23:15:00', Z.asleepCore),
  sleep('2026-12-19T23:15:00', '2026-12-19T23:45:00', Z.asleepDeep),
  sleep('2026-12-19T23:45:00', '2026-12-20T00:15:00', Z.awake),
  sleep('2026-12-20T00:15:00', '2026-12-20T03:00:00', Z.asleepCore),
  sleep('2026-12-20T03:00:00', '2026-12-20T06:15:00', Z.asleepREM),
  sleep('2026-12-20T21:00:00', '2026-12-20T23:00:00', Z.asleepCore),
  sleep('2026-12-21T01:00:00', '2026-12-21T05:00:00', Z.asleepCore),
];
let d = await read();
assert.equal(d['2026-12-20'].sleep_hours, 7.25, 'a night counts for the day you wake up, all of it');
assert.equal(d['2026-12-21'].sleep_hours, 6);
assert.equal(d['2026-12-19'], undefined, 'nothing lands on the evening before');

// The phone or a sleep app recording the same night must not add to it.
health.sleep.push(sleep('2026-12-20T00:30:00', '2026-12-20T06:00:00', Z.asleepUnspecified));
assert.equal((await read())['2026-12-20'].sleep_hours, 7.25, 'overlapping sources count once');

// An afternoon nap belongs to its own day.
health.sleep.push(sleep('2026-12-20T14:00:00', '2026-12-20T15:00:00', Z.asleepCore));
assert.equal((await read())['2026-12-20'].sleep_hours, 8.25);

// The clocks go back at 2 am on Nov 1, 2026: 11 pm to 7 am is nine hours.
health.sleep = [sleep('2026-10-31T23:00:00', '2026-11-01T07:00:00', Z.asleepCore)];
const nov = await readHealthDays(30, at('2026-11-05T09:00:00'));
assert.equal(nov[0].sleep_hours, 9);
assert.equal(nov[0].utc_offset_min, -480);

// Steps are midnight to midnight, whatever time it is now, and today's aren't a total yet.
health.sleep = [];
health.walks = [
  { at: at('2026-11-22T00:30:00'), n: 100 },
  { at: at('2026-12-20T09:00:00'), n: 3000 },
  { at: at('2026-12-20T20:00:00'), n: 2000 },
  { at: at('2026-12-21T08:00:00'), n: 4000 },
  { at: at('2026-12-22T09:00:00'), n: 700 },
];
d = await read();
assert.equal(d['2026-12-20'].steps, 5000);
assert.equal(d['2026-12-21'].steps, 4000);
assert.equal(d['2026-12-19'], undefined);
assert.equal(d['2026-11-22'].steps, 100, 'the first day is a whole day');
assert.equal(d['2026-12-22'], undefined, 'no partial total for today');

// Resting heart rate and variability: the day's average, on the day they were measured.
health.rhr = [reading('2026-12-20T07:00:00', 61), reading('2026-12-21T23:50:00', 66)];
health.hrv = [reading('2026-12-20T03:00:00', 40), reading('2026-12-20T15:00:00', 51)];
d = await read();
assert.equal(d['2026-12-20'].resting_hr, 61);
assert.equal(d['2026-12-20'].hrv_ms, 46);
assert.deepEqual(d['2026-12-21'], { day: '2026-12-21', sleep_hours: null, resting_hr: 66, hrv_ms: null, steps: 4000, utc_offset_min: -480 });

// A failed read must not be sent as empty days, which would wipe good ones.
health.broken = true;
await assert.rejects(syncHealth(), /health_unreadable/);
assert.equal(posts.length, 0);
await syncHealthIfStale(); // quiet, and tries again next time
health.broken = false;
await syncHealthIfStale();
const after = health.calls;
await syncHealthIfStale();
assert.equal(health.calls, after, 'at most once an hour');
session.user = { health_sharing_enabled: true, is_synthetic: true };
session.token = 't2';
await syncHealthIfStale();
assert.equal(health.calls, after, 'a demo account never picks up a real phone’s data');
session.user = { health_sharing_enabled: false, is_synthetic: false };
await syncHealthIfStale();
assert.equal(health.calls, after, 'nothing is read with sharing off');

console.log('Health check passed: right day, no double counting, no partial days.');
