/** Where each badge gesture goes, stale presses, and screen interceptors. */
import { ROUTE_FOR_GESTURE, dispatchBadgeEvent, type Interceptor } from '../src/badge/dispatch';
import type { BadgeEvent } from '../src/badge/types';
import { isSafetyGesture } from '../src/badge/types';

const ev = (over: Partial<BadgeEvent> = {}): BadgeEvent => ({ gesture: 'single', source: 'simulator', receivedAt: 0, ...over });

test('gesture -> screen (docs/ARCHITECTURE.md)', () => {
  expect(ROUTE_FOR_GESTURE).toEqual({ single: '/checkin', long: '/quicklog', double: '/safety/text', triple: '/safety/call' });
  expect(dispatchBadgeEvent(ev({ gesture: 'triple' }), [])).toEqual({ kind: 'navigate', route: '/safety/call' });
});

test('badge presses older than 3 s are skipped; the simulator is never stale', () => {
  expect(dispatchBadgeEvent(ev({ source: 'badge', gesture: 'double', ageMs: 3500 }), [])).toEqual({ kind: 'stale' });
  expect(dispatchBadgeEvent(ev({ source: 'badge', gesture: 'double', ageMs: 200 }), []).kind).toBe('navigate');
  expect(dispatchBadgeEvent(ev({ source: 'badge', ageMs: null }), []).kind).toBe('navigate');
  expect(dispatchBadgeEvent(ev({ source: 'simulator', ageMs: 99999 }), []).kind).toBe('navigate');
});

test('newest interceptor first; false passes the event on', () => {
  const calls: string[] = [];
  const older: Interceptor = () => {
    calls.push('older');
    return true;
  };
  const passThrough: Interceptor = () => {
    calls.push('newer');
    return false;
  };
  expect(dispatchBadgeEvent(ev(), [older, passThrough])).toEqual({ kind: 'intercepted' });
  expect(calls).toEqual(['newer', 'older']);
});

test('a check-in style interceptor never swallows safety gestures', () => {
  const checkinScreen: Interceptor = (e) => !isSafetyGesture(e.gesture);
  expect(dispatchBadgeEvent(ev({ gesture: 'single' }), [checkinScreen]).kind).toBe('intercepted');
  expect(dispatchBadgeEvent(ev({ gesture: 'double' }), [checkinScreen])).toEqual({ kind: 'navigate', route: '/safety/text' });
  expect(dispatchBadgeEvent(ev({ gesture: 'triple' }), [checkinScreen])).toEqual({ kind: 'navigate', route: '/safety/call' });
});
