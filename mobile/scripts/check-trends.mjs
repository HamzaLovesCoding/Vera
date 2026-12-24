// The numbers on the Trends tab, and which reminders a medication list turns into. Both look plausible when wrong.
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

process.env.TZ = 'America/Los_Angeles';
registerHooks({ resolve: (spec, ctx, next) => next(spec === '../health/days' ? '../health/days.ts' : spec, ctx) });

const { compare, leader, partOfDay, trends } = await import('../src/journal/trends.ts');
const { dosesOn, slotsFor, toggle, upNext, EVERY_DAY } = await import('../src/meds/schedule.ts');

const now = new Date('2026-12-22T14:00:00');
const entry = (when, distress, { theme = 'feeling watched', triggers = [] } = {}) => ({
  occurred_at: new Date(when).toISOString(),
  fields: { type: 'voice', theme, distress, triggers },
});
const checkin = (when, before, after, coping_strategy = null, coping_rating = null) => ({
  created_at: new Date(when).toISOString(),
  distress_before: before,
  distress_after: after,
  coping_strategy,
  coping_rating,
});
const run = (data, days = 7) => trends({ entries: [], checkins: [], health: [], ...data }, days, now);

// --- Days are the phone's own days
let t = run({ entries: [entry('2026-12-16T00:05:00', 2), entry('2026-12-22T09:00:00', 4), entry('2026-12-22T13:00:00', 5), entry('2026-12-15T23:55:00', 5)] });
assert.equal(t.distress.n, 3, 'seven days, today included; the evening before is out');
assert.equal(t.distress.buckets.length, 7);
assert.deepEqual([t.distress.buckets[0].avg, t.distress.buckets[6].avg, t.distress.buckets[6].n], [2, 4.5, 2]);
assert.equal(t.distress.buckets[3].avg, null, 'a day with nothing logged is empty, not zero');
assert.equal(run({}, 28).distress.buckets.length, 28);
assert.equal(run({}, 84).distress.buckets.length, 12);

// --- A comparison needs a whole earlier period
const recent = [3, 3, 3].map((d, i) => entry(`2026-12-2${i}T10:00:00`, d));
const earlier = [5, 5, 5].map((d, i) => entry(`2026-12-1${i}T10:00:00`, d));
assert.equal(run({ entries: [...recent, ...earlier] }).distress.before, null, 'started part way through the earlier week');
assert.equal(run({ entries: recent }).themes[0].before, null);
assert.deepEqual(run({ entries: recent.slice(1) }).themes, [], "two reflections can't say what comes up most");
t = run({ entries: [...recent, ...earlier, entry('2026-12-01T10:00:00', 1)] });
assert.equal(t.distress.before, 5);
assert.deepEqual(t.themes[0], { label: 'feeling watched', n: 3, before: 3 });

// --- Counting
const plain = entry('2026-12-22T01:00:00', 3, { theme: 'general reflection' });
t = run({ entries: [plain, plain, entry('2026-12-22T01:00:00', 3, { theme: 'general reflection', triggers: ['caffeine', 'caffeine'] })] });
assert.deepEqual(t.themes, [], "the extractor's placeholder is not a theme");
assert.equal(t.triggers[0].n, 1, 'one reflection counts a trigger once');
assert.deepEqual([4, 5, 11, 12, 16, 17, 21, 22].map((h) => partOfDay(new Date(2026, 11, 22, h))), [
  'night', 'morning', 'morning', 'afternoon', 'afternoon', 'evening', 'evening', 'night',
]);
assert.equal(leader([{ n: 4 }, { n: 4 }]), null, 'a tie has no leader');
assert.equal(leader([{ n: 2 }, { n: 0 }]), null, 'two is too few to say');
assert.deepEqual(leader([{ n: 1 }, { n: 5 }]), { n: 5 });
assert.deepEqual(compare(3.04, 2.96), { by: '0.0', dir: 'same' }, 'numbers that look the same are called the same');
assert.deepEqual(compare(2.6, 3.1), { by: '0.5', dir: 'lower' });

// --- Check-ins and what helped
const day = '2026-12-21T10:00:00';
assert.equal(run({ checkins: [checkin(day, 4, 2), checkin(day, 4, 2)] }).checkins, null, 'two is too few');
t = run({ checkins: [checkin(day, 4, 2, 'hum', 'helped'), checkin(day, 5, 2, 'hum', 'no'), checkin(day, 3, 2, 'grounding', 'a_little'), checkin(day, 5, null, 'music', null)] });
assert.deepEqual(t.checkins, { n: 3, before: 4, after: 2 }, 'only check-ins rated both times');
assert.deepEqual(t.coping, [{ strategy: 'grounding', tried: 1, helped: 1 }, { strategy: 'hum', tried: 2, helped: 1 }], 'unrated ideas are left out');

assert.deepEqual(run({ checkins: [checkin(day, 4, 4, 'hum', 'no')] }).coping, [], "an idea that never helped isn't listed under what helped");

// --- Sleep: each day counts once
const nights = [5, 5.9, 4, 6, 7, 8].map((h, i) => ({ day: `2026-12-${17 + i}`, sleep_hours: h }));
const logged = [5, 4, 3, 1, 2, 3].map((d, i) => entry(`2026-12-${17 + i}T10:00:00`, d));
t = run({ entries: logged, health: nights });
assert.deepEqual(t.sleep, { short: 4, other: 2, shortDays: 3, otherDays: 3 }, 'six hours exactly is not a short night');
assert.equal(run({ entries: logged, health: nights.slice(1) }).sleep, null, 'two short nights are too few');

// --- Medication: what's due, and which notifications that means
const med = (id, times, days = EVERY_DAY, remind = true) => ({ id, name: id, amount: '', times, days, remind });
const tuesday = now;
assert.deepEqual(dosesOn([med('b', [480, 1200]), med('a', [480]), med('monday', [600], [1])], tuesday).map((d) => d.key), ['a@480', 'b@480', 'b@1200']);
assert.deepEqual(slotsFor([med('a', [480]), med('b', [480, 1200])]), [{ id: '480', time: 480 }, { id: '1200', time: 1200 }], 'one buzz for two at 8 am');
assert.deepEqual(slotsFor([med('a', [480], [0, 6])]), [{ id: '480.1', time: 480, weekday: 1 }, { id: '480.7', time: 480, weekday: 7 }], 'iOS counts Sunday as 1');
assert.deepEqual(slotsFor([med('a', [480], [1, 2, 3, 4, 5]), med('b', [480], [0, 6])]), [{ id: '480', time: 480 }], 'together they cover every day');
assert.deepEqual(slotsFor([med('a', [480], EVERY_DAY, false)]), [], 'reminders off means none');

const day3 = dosesOn([med('a', [480, 1200]), med('b', [480])], tuesday);
const up = (time, taken = {}) => {
  const n = upNext(day3, taken, new Date(`2026-12-22T${time}:00`));
  return n && [n.due, ...n.doses.map((d) => d.key)];
};
assert.deepEqual(up('07:00'), [false, 'a@480', 'b@480']);
assert.deepEqual(up('08:00'), [true, 'a@480', 'b@480'], 'due from the minute the reminder arrives');
assert.deepEqual(up('08:10', { 'a@480': 485 }), [true, 'b@480'], 'only what is still open');
assert.deepEqual(up('09:00'), [false, 'a@1200'], 'an hour later the next one leads, marked or not');
assert.equal(up('21:30'), null);
assert.deepEqual(up('07:00', { 'a@480': 1, 'b@480': 1 }), [false, 'a@1200'], 'taken early');

let log = toggle({}, 'a@480', now);
assert.deepEqual(log, { '2026-12-22': { 'a@480': 840 } });
assert.deepEqual(toggle(log, 'a@480', now), { '2026-12-22': {} }, 'a second tap undoes it');
assert.deepEqual(toggle(log, 'a@480', new Date('2026-12-23T08:00:00')), { '2026-12-23': { 'a@480': 480 } }, 'a new day starts unmarked');

console.log('Trends and medication schedule check passed.');
