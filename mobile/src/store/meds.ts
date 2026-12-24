import * as SecureStore from 'expo-secure-store';
import { create } from 'zustand';

import { getPermission, type Permission, replaceAll, requestPermission } from '../../modules/vera-reminders';
import { S } from '../copy/strings';
import { minutesLabel } from '../meds/display';
import { type Log, type Medication, slotsFor, toggle } from '../meds/schedule';

/**
 * Medication lives only on this phone, in the Keychain, under the account it belongs to. It outlasts a
 * sign-in, because those end after 12 hours and reminders that stopped with them would be worse than none.
 */
const keyFor = (userId: string) => `vera.meds.${userId}`;
type Saved = { meds: Medication[]; log: Log };

type State = Saved & {
  /** Whose list this is; null until it has been read. */
  owner: string | null;
  permission: Permission | null;
  load: (userId: string) => Promise<void>;
  /** Forgets what's in memory. The saved list and its reminders stay. */
  close: () => void;
  save: (med: Medication) => Promise<void>;
  remove: (id: string) => Promise<void>;
  toggleDose: (key: string) => Promise<void>;
  checkPermission: () => Promise<void>;
  askPermission: () => Promise<void>;
};

let writes = Promise.resolve();
// Also one at a time: an older list finishing last would remove reminders the newer one added.
let schedules = Promise.resolve();

export const useMeds = create<State>((set, get) => {
  /** Saves first and shows it after, one change at a time, so two quick taps can't undo each other. */
  function change(next: (s: Saved) => Saved): Promise<void> {
    const owner = get().owner;
    const result = writes.then(async () => {
      if (!owner || owner !== get().owner) throw new Error('session_changed');
      const saved = next({ meds: get().meds, log: get().log });
      await SecureStore.setItemAsync(keyFor(owner), JSON.stringify(saved));
      if (owner === get().owner) set(saved);
    });
    writes = result.catch(() => {});
    return result;
  }

  /** iOS refuses to schedule anything without permission. */
  function schedule(): Promise<void> {
    const result = schedules.then(async () => {
      if (get().permission !== 'granted' || !get().owner) return;
      await replaceAll(
        slotsFor(get().meds).map(({ id, time, weekday }) => ({
          id,
          weekday,
          hour: Math.floor(time / 60),
          minute: time % 60,
          title: S.meds.notifyTitle(minutesLabel(time)),
          body: S.meds.notifyBody,
        })),
      );
    });
    schedules = result.catch(() => {});
    return result;
  }

  return {
    owner: null,
    meds: [],
    log: {},
    permission: null,
    load: async (userId) => {
      const [raw, permission] = await Promise.all([SecureStore.getItemAsync(keyFor(userId)), getPermission()]);
      set({ meds: [], log: {}, ...(raw ? (JSON.parse(raw) as Saved) : {}), owner: userId, permission });
      // Also clears whatever another account on this phone had scheduled.
      await schedule();
    },
    close: () => set({ owner: null, meds: [], log: {} }),
    save: async (med) => {
      await change(({ meds, log }) => ({
        meds: meds.some((m) => m.id === med.id) ? meds.map((m) => (m.id === med.id ? med : m)) : [...meds, med],
        log,
      }));
      if (med.remind && get().permission === 'undetermined') await get().askPermission();
      else await schedule();
    },
    remove: async (id) => {
      await change(({ meds, log }) => ({ meds: meds.filter((m) => m.id !== id), log }));
      await schedule();
    },
    toggleDose: (key) => change(({ meds, log }) => ({ meds, log: toggle(log, key, new Date()) })),
    checkPermission: async () => {
      const was = get().permission;
      const permission = await getPermission();
      set({ permission });
      if (permission === 'granted' && was !== 'granted' && get().owner) await schedule();
    },
    askPermission: async () => {
      await requestPermission();
      await get().checkPermission();
    },
  };
});

/** For signing out on purpose. The list is kept, and its reminders come back at the next sign-in. */
export const pauseReminders = () => replaceAll([]);

/** For deleting the account. */
export async function forgetMeds(userId: string) {
  await replaceAll([]);
  await SecureStore.deleteItemAsync(keyFor(userId));
}
