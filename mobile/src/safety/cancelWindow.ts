/**
 * The 5-second cancel window used before texting the trusted contact or calling 988.
 * Pure logic with injectable timers so it can be tested without waiting.
 */
import { SAFETY_CANCEL_SECONDS } from '../config';

export type CancelWindowStatus = 'idle' | 'counting' | 'cancelled' | 'fired';

export type CancelTimers = {
  setInterval: (fn: () => void, ms: number) => unknown;
  clearInterval: (handle: unknown) => void;
};

const realTimers: CancelTimers = {
  setInterval: (fn, ms) => setInterval(fn, ms),
  clearInterval: (handle) => clearInterval(handle as ReturnType<typeof setInterval>),
};

export class CancelWindow {
  private status: CancelWindowStatus = 'idle';
  private remaining: number;
  private handle: unknown = null;

  constructor(
    private readonly onFire: () => void,
    private readonly onTick: (remainingSeconds: number) => void = () => undefined,
    private readonly seconds: number = SAFETY_CANCEL_SECONDS,
    private readonly timers: CancelTimers = realTimers,
  ) {
    this.remaining = seconds;
  }

  get state(): { status: CancelWindowStatus; remaining: number } {
    return { status: this.status, remaining: this.remaining };
  }

  start(): void {
    if (this.status !== 'idle') return;
    this.status = 'counting';
    this.remaining = this.seconds;
    this.onTick(this.remaining);
    this.handle = this.timers.setInterval(() => this.tick(), 1000);
  }

  /** Returns true when this call stopped the action (false if it already fired or was cancelled). */
  cancel(): boolean {
    if (this.status !== 'counting') return false;
    this.status = 'cancelled';
    this.stopTimer();
    return true;
  }

  dispose(): void {
    if (this.status === 'counting') this.status = 'cancelled';
    this.stopTimer();
  }

  private tick(): void {
    if (this.status !== 'counting') return;
    this.remaining -= 1;
    if (this.remaining <= 0) {
      this.remaining = 0;
      this.status = 'fired';
      this.stopTimer();
      this.onTick(0);
      this.onFire();
      return;
    }
    this.onTick(this.remaining);
  }

  private stopTimer(): void {
    if (this.handle !== null) {
      this.timers.clearInterval(this.handle);
      this.handle = null;
    }
  }
}
