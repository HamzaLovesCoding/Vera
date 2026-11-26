/** The 5-second cancel window before texting the trusted contact or calling 988. */
import { SAFETY_CANCEL_SECONDS } from '../src/config';
import { CancelWindow, type CancelTimers } from '../src/safety/cancelWindow';

function manualTimers() {
  let fn: (() => void) | null = null;
  const timers: CancelTimers = {
    setInterval: (f) => {
      fn = f;
      return 1;
    },
    clearInterval: () => {
      fn = null;
    },
  };
  return { timers, tick: (n = 1) => Array.from({ length: n }).forEach(() => fn?.()), running: () => fn !== null };
}

test('the window is 5 seconds', () => {
  expect(SAFETY_CANCEL_SECONDS).toBe(5);
});

test('counts 5..1, then fires exactly once', () => {
  const { timers, tick, running } = manualTimers();
  const onFire = jest.fn();
  const ticks: number[] = [];
  const w = new CancelWindow(onFire, (s) => ticks.push(s), 5, timers);
  w.start();
  tick(4);
  expect(onFire).not.toHaveBeenCalled();
  expect(w.state).toEqual({ status: 'counting', remaining: 1 });
  tick(1);
  expect(onFire).toHaveBeenCalledTimes(1);
  expect(ticks).toEqual([5, 4, 3, 2, 1, 0]);
  expect(w.state.status).toBe('fired');
  expect(running()).toBe(false);
  tick(5);
  expect(onFire).toHaveBeenCalledTimes(1);
});

test('cancel before the end: nothing fires', () => {
  const { timers, tick } = manualTimers();
  const onFire = jest.fn();
  const w = new CancelWindow(onFire, undefined, 5, timers);
  w.start();
  tick(4);
  expect(w.cancel()).toBe(true);
  tick(10);
  expect(onFire).not.toHaveBeenCalled();
  expect(w.state.status).toBe('cancelled');
  expect(w.cancel()).toBe(false);
});

test('cancel after it fired returns false (too late)', () => {
  const { timers, tick } = manualTimers();
  const onFire = jest.fn();
  const w = new CancelWindow(onFire, undefined, 5, timers);
  w.start();
  tick(5);
  expect(w.cancel()).toBe(false);
  expect(onFire).toHaveBeenCalledTimes(1);
});

test('dispose() (screen closed) stops the action; start() twice does not restart', () => {
  const { timers, tick } = manualTimers();
  const onFire = jest.fn();
  const w = new CancelWindow(onFire, undefined, 5, timers);
  w.start();
  tick(2);
  w.start();
  expect(w.state.remaining).toBe(3);
  w.dispose();
  tick(10);
  expect(onFire).not.toHaveBeenCalled();
});

test('with real timers it fires after 5 s', () => {
  jest.useFakeTimers();
  const onFire = jest.fn();
  const w = new CancelWindow(onFire);
  w.start();
  jest.advanceTimersByTime(4999);
  expect(onFire).not.toHaveBeenCalled();
  jest.advanceTimersByTime(1);
  expect(onFire).toHaveBeenCalledTimes(1);
  jest.useRealTimers();
});
