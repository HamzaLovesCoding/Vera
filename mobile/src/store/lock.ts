import * as LocalAuthentication from 'expo-local-authentication';
import * as SecureStore from 'expo-secure-store';
import { create } from 'zustand';

import { S } from '../copy/strings';

/**
 * The app lock: Face ID, Touch ID or the phone's passcode before anything private shows (docs/DECISIONS.md D56).
 *
 * Kept per account and outside `prefs`, because sign-ins last 12 hours and signing out clears those. A lock that
 * quietly turned itself off every day would be worse than none.
 */
const keyFor = (userId: string) => `vera.lock.${userId}`;

type State = {
  owner: string | null;
  on: boolean;
  /** Starts true, so if the setting can't be read Vera asks rather than opens. */
  locked: boolean;
  /** Vera is in the app switcher or behind a system sheet: hide the page, but don't ask again. */
  covered: boolean;
  /** Already asked since Vera was last opened. Cancelling leaves the Unlock button instead of asking in a loop. */
  asked: boolean;
  /** `unlocked`: the person has only just typed their password. */
  load: (userId: string, unlocked?: boolean) => Promise<void>;
  close: () => void;
  onAppState: (state: string) => void;
  unlock: () => Promise<void>;
  /** Asks first, both ways, so someone handed an open phone can't change it. */
  setOn: (on: boolean) => Promise<'ok' | 'cancelled' | 'no_passcode'>;
};

let asking = false;

async function ask(message: string): Promise<boolean> {
  asking = true;
  try {
    return (await LocalAuthentication.authenticateAsync({ promptMessage: message, cancelLabel: S.cancel })).success;
  } finally {
    asking = false;
  }
}

/** False when the phone has no passcode at all. Turning one off takes the passcode, so its owner did that. */
async function phoneCanAsk(): Promise<boolean> {
  return (await LocalAuthentication.getEnrolledLevelAsync()) !== LocalAuthentication.SecurityLevel.NONE;
}

export const useLock = create<State>((set, get) => ({
  owner: null,
  on: false,
  locked: true,
  covered: false,
  asked: false,

  load: async (userId, unlocked = false) => {
    const on = await SecureStore.getItemAsync(keyFor(userId)).then((v) => v === 'on', () => true);
    set({ owner: userId, on, locked: on && !unlocked, covered: false, asked: false });
  },

  close: () => set({ owner: null, on: false, locked: true, covered: false, asked: false }),

  onAppState: (state) => {
    if (!get().on) return;
    if (state === 'active') set({ covered: false });
    // The Face ID prompt takes the app out of 'active' too. That isn't leaving.
    else if (asking) return;
    else if (state === 'background') set({ locked: true, covered: true, asked: false });
    else set({ covered: true });
  },

  unlock: async () => {
    const { owner, locked } = get();
    if (!locked || asking) return;
    set({ asked: true });
    const ok = await ask(S.lock.prompt).catch(() => false);
    const open = ok || !(await phoneCanAsk().catch(() => true));
    // Someone else may have signed in while the prompt was up.
    if (open && owner === get().owner) set({ locked: false });
  },

  setOn: async (on) => {
    const { owner } = get();
    if (!owner || asking) return 'cancelled';
    if (!(await phoneCanAsk())) {
      if (on) return 'no_passcode';
    } else if (!(await ask(on ? S.lock.turnOnPrompt : S.lock.turnOffPrompt))) return 'cancelled';
    if (owner !== get().owner) return 'cancelled';
    if (on) await SecureStore.setItemAsync(keyFor(owner), 'on');
    else await SecureStore.deleteItemAsync(keyFor(owner));
    if (owner === get().owner) set({ on, locked: false });
    return 'ok';
  },
}));

/** Getting help never waits for Face ID. These screens show who the trusted contacts are, and nothing else. */
export const opensWithoutUnlock = (path: string) => path.startsWith('/safety/') || path === '/support';

/** For deleting the account. */
export const forgetLock = (userId: string) => SecureStore.deleteItemAsync(keyFor(userId));
