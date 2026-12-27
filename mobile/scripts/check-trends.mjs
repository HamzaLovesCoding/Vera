// The numbers on the Trends tab, and which reminders a medication list turns into. Both look plausible when wrong.
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

process.env.TZ = 'America/Los_Angeles';
registerHooks({ resolve: (spec, ctx, next) => next(spec === '../health/days' ? '../health/days.ts' : spec, ctx) });

const { compare, distress, during, harder, helped, partOfDay, sounds } = await import('../src/journal/trends.ts');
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

// --- Days are the phone's own days
let t = distress([entry('2026-12-16T00:05:00', 2), entry('2026-12-22T09:00:00', 4), entry('2026-12-22T13:00:00', 5), entry('2026-12-15T23:55:00', 5)], 7, now);
assert.equal(t.n, 3, 'seven days, today included; the evening before is out');
assert.equal(t.buckets.length, 7);
assert.deepEqual([t.buckets[0].avg, t.buckets[6].avg, t.buckets[6].n], [2, 4.5, 2]);
assert.equal(t.buckets[3].avg, null, 'a day with nothing logged is empty, not zero');
assert.equal(distress([], 28, now).buckets.length, 4, 'four weeks go by week');
assert.equal(distress([], 84, now).buckets.length, 12);

// --- A comparison needs a whole earlier period, and a difference someone would notice
const recent = [3, 3, 3].map((d, i) => entry(`2026-12-2${i}T10:00:00`, d));
const earlier = [5, 5, 5].map((d, i) => entry(`2026-12-1${i}T10:00:00`, d));
const start = entry('2026-12-01T10:00:00', 1);
assert.equal(distress([...recent, ...earlier], 7, now).change, null, 'started part way through the earlier week');
assert.equal(distress([...recent, ...earlier, start], 7, now).change, 'lower');
assert.equal(distress([...recent, ...earlier.slice(1), start], 7, now).change, null, 'two earlier ratings are too few');
assert.equal(compare(2.8, 3.2), 'same', 'less than half a step is not a change');
assert.equal(compare(3.3, 2.8), 'higher', 'exactly half a step is, whatever the floating point says');
assert.equal(compare(2.5, 3), 'lower');

// --- What helped
const day = '2026-12-21T10:00:00';
const times = (n, ...args) => Array.from({ length: n }, () => checkin(day, ...args));
assert.equal(helped(times(2, 4, 2), now).checkins, null, 'two is too few');
assert.deepEqual(helped([...times(3, 4, 2), checkin(day, 3, 3), checkin(day, 5, null)], now).checkins, { lower: 3, n: 4 }, 'only check-ins rated both times');
assert.equal(helped([...times(2, 4, 2), ...times(2, 3, 3)], now).checkins, null, 'half the time is not "helped"');
assert.deepEqual(
  helped([...times(2, 4, 2, 'hum', 'helped'), checkin(day, 4, 4, 'hum', 'no'), ...times(2, 4, 3, 'grounding', 'a_little'), checkin(day, 4, 2, 'music', 'helped'), checkin(day, 4, 2, 'postpone', null)], now).ideas,
  [{ strategy: 'grounding', tried: 2, helped: 2 }, { strategy: 'hum', tried: 3, helped: 2 }],
  'once is not a pattern, and unrated ideas are left out',
);
assert.deepEqual(helped([...times(2, 4, 4, 'hum', 'helped'), ...times(2, 4, 4, 'hum', 'no')], now).ideas, [], 'an idea that helped half the time is not listed');
assert.deepEqual(helped(Array.from({ length: 3 }, () => checkin('2026-09-20T10:00:00', 4, 2, 'hum', 'helped')), now), { checkins: null, ideas: [] }, 'older than 12 weeks');

// --- Around harder moments
assert.deepEqual([4, 5, 11, 12, 16, 17, 21, 22].map((h) => partOfDay(new Date(2026, 11, 22, h))), [
  'night', 'morning', 'morning', 'afternoon', 'afternoon', 'evening', 'evening', 'night',
]);
const at = (n, hour, d, triggers = []) => Array.from({ length: n }, () => entry(`2026-12-20T${String(hour).padStart(2, "0")}:00:00`, d, { triggers }));
assert.deepEqual(harder(at(5, 18, 4, ['caffeine']), [], now), { n: 5, time: null, situations: [], shortNights: false }, 'five are too few');
let h = harder([...at(4, 18, 4, ['caffeine', 'caffeine']), ...at(2, 9, 3), ...at(9, 9, 1, ['conflict'])], [], now);
assert.equal(h.n, 6);
assert.deepEqual(h.time, { part: 'evening', n: 4 }, 'calm mornings do not make mornings hard');
assert.deepEqual(h.situations, [{ label: 'caffeine', n: 4 }], 'one reflection counts a trigger once');
assert.equal(harder([...at(4, 18, 4), ...at(3, 9, 4)], [], now).time, null, 'one ahead is not a pattern');
h = harder([...at(6, 18, 4, ['feeling watched', 'night time', 'missed medication', 'work stress', 'loud noise', 'conflict']), ...at(1, 18, 4, ['loud noise'])], [], now);
assert.deepEqual(h.situations.map((s) => s.label), ['loud noise', 'conflict'], 'at most two, and never the ones left for the clinician');

// --- Sleep: each day counts once
const nights = [5, 5.9, 4, 5, 3, 6, 7, 8, 7, 9].map((x, i) => ({ day: `2026-12-${10 + i}`, sleep_hours: x }));
const logged = [5, 4, 4, 4, 4, 2, 2, 3, 2, 2].map((d, i) => entry(`2026-12-${10 + i}T10:00:00`, d, { triggers: ['poor sleep'] }));
h = harder(logged, nights, now);
assert.equal(h.shortNights, true, 'six hours exactly is not a short night');
assert.deepEqual(h.situations, [], 'poor sleep is not said twice');
assert.deepEqual(harder(logged, [], now).situations, [{ label: 'poor sleep', n: 6 }]);
assert.equal(harder(logged, nights.slice(1), now).shortNights, false, 'four short nights are too few');
assert.equal(harder(logged.map((e) => ({ ...e, fields: { ...e.fields, distress: 3 } })), nights, now).shortNights, false, 'no difference, nothing to say');

// --- The two numbers under the chart
const span = [new Date(2026, 11, 10), new Date(2026, 11, 13)];
assert.deepEqual(during([...logged, entry('2026-12-12T10:00:00', 2)], [...nights, { day: '2026-12-11', sleep_hours: null }], ...span), {
  n: 4, calmer: 1, sleep: (5 + 5.9 + 4) / 3,
}, 'the last day is included, the one after is not, and a night without data is not zero');
assert.deepEqual(during([], [], ...span), { n: 0, calmer: 0, sleep: null });

// --- Where sounds came from
const heard = (n, source_label, own_voice = false, speech_detected = true) =>
  Array.from({ length: n }, () => ({ ...checkin(day, null, null), speech_detected, source_label, own_voice }));
assert.equal(sounds([...heard(4, 'tv'), ...heard(9, 'none', false, false)], now), null, 'four are too few, and silence is not a sound');
assert.deepEqual(sounds([...heard(4, 'unknown'), ...heard(1, 'tv'), ...heard(1, 'radio_music'), ...heard(3, 'person_nearby'), ...heard(1, 'person_nearby', true)], now), {
  n: 10,
  sources: [{ source: 'person', n: 3 }, { source: 'device', n: 2 }, { source: 'own', n: 1 }, { source: 'unsure', n: 4 }],
}, 'the rows add up to the total, and not sure comes last');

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
