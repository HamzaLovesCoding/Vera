/**
 * The five seconds before a text or a 988 call, and the badge tap that stops it. Kept apart from the
 * screens so `npm run check:safety` can test it. The reasons are in docs/DECISIONS.md D52.
 */
export const CANCEL_WINDOW_SECONDS = 5;
/** The badge waits 400 ms for another tap before reporting one, so a last-moment tap arrives after zero. */
export const LATE_TAP_MS = 700;
/** Tapping four times instead of three isn't a change of mind: a press this soon after the start doesn't cancel. */
export const STRAY_TAP_MS = 1000;
/** A tick this late means iOS paused the app, and nobody has been counting along. */
const ASLEEP_MS = 3000;

type Alert = { since: number; cancel: () => void };
let alert: Alert | null = null;

/** From now until the returned function is called, a badge press cancels instead of doing its usual job. */
export function cancelOnPress(cancel: () => void): () => void {
  const mine: Alert = { since: Date.now(), cancel };
  alert = mine;
  return () => {
    if (alert === mine) alert = null;
  };
}

export function alertRunning(): boolean {
  return alert !== null;
}

/** True if an alert was running, which uses the press up. */
export function pressDuringAlert(): boolean {
  if (!alert) return false;
  if (Date.now() - alert.since >= STRAY_TAP_MS) alert.cancel();
  return true;
}

/**
 * Counts down only while it can be cancelled: with the Cancel button in view, or with a badge connected.
 * Losing both stops it, and only looking at the screen again starts a fresh five seconds.
 */
export function createCountdown(o: {
  inView: () => boolean;
  badge: () => boolean;
  onTick: (left: number) => void;
  onPause: () => void;
  onElapsed: () => void;
}) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let left = 0;
  let due = 0;

  function wait(ms: number) {
    due = Date.now() + ms;
    timer = setTimeout(step, ms);
  }
  function start() {
    left = CANCEL_WINDOW_SECONDS;
    o.onTick(left);
    wait(1000);
  }
  function stop() {
    if (!timer) return;
    clearTimeout(timer);
    timer = undefined;
    o.onPause();
  }
  function step() {
    const slept = Date.now() - due > ASLEEP_MS;
    if (!o.inView() && (slept || !o.badge())) return stop();
    if (slept) return start();
    if (left > 0) {
      o.onTick(--left);
      if (left > 0) return wait(1000);
      if (o.badge()) return wait(LATE_TAP_MS);
    }
    timer = undefined;
    o.onElapsed();
  }

  return {
    /** Call at the start and whenever Vera comes into or goes out of view. */
    sync() {
      if (!o.inView() && !o.badge()) stop();
      else if (!timer) start();
    },
    stop,
  };
}
