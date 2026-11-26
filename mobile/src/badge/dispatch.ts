/**
 * Where a badge gesture goes. Screens can register interceptors: the cancel-window screens take
 * every press as "Cancel", and the check-in / quick-log screens swallow repeated single / long
 * presses while they are busy. Safety gestures are never swallowed by those screens.
 */
import { isStale } from './protocol';
import type { BadgeEvent, Gesture } from './types';

export type Interceptor = (event: BadgeEvent) => boolean;

export const ROUTE_FOR_GESTURE: Record<Gesture, '/checkin' | '/quicklog' | '/safety/text' | '/safety/call'> = {
  single: '/checkin',
  long: '/quicklog',
  double: '/safety/text',
  triple: '/safety/call',
};

export type DispatchResult =
  | { kind: 'stale' }
  | { kind: 'intercepted' }
  | { kind: 'navigate'; route: (typeof ROUTE_FOR_GESTURE)[Gesture] };

export function dispatchBadgeEvent(event: BadgeEvent, interceptors: readonly Interceptor[]): DispatchResult {
  // A press that sat in a Bluetooth queue for seconds is not acted on (see docs/BLE_SPEC.md).
  if (event.source === 'badge' && isStale(event.ageMs)) return { kind: 'stale' };
  for (let i = interceptors.length - 1; i >= 0; i -= 1) {
    if (interceptors[i](event)) return { kind: 'intercepted' };
  }
  return { kind: 'navigate', route: ROUTE_FOR_GESTURE[event.gesture] };
}
