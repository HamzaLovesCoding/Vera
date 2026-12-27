import * as SecureStore from 'expo-secure-store';
import { create } from 'zustand';

import type { User } from '../api/types';
import { clearPressMedia } from '../badge/actions';
import { disconnectBadge } from '../badge/ble';
import { resetAudio } from '../capture/audioBuffer';
import { useLock } from './lock';
import { usePrefs } from './prefs';
import { b64d, b64e, Identity, KeyBackup, openEnvelope, unwrapIdentity } from '../crypto/e2e';

// Everything secret lives in the iOS Keychain / Android Keystore via SecureStore.
const K = { token: 'vera.token', user: 'vera.user', identity: 'vera.identity', journal: 'vera.journal' };

let generation = 0;
let writes = Promise.resolve();

// A late save from the previous account must finish before sign-out cleanup.
function serialize(write: () => Promise<void>) {
  const result = writes.then(write);
  writes = result.catch(() => {});
  return result;
}

async function clearCredentials() {
  const results = await Promise.allSettled(Object.values(K).map((k) => SecureStore.deleteItemAsync(k)));
  if (results.some((r) => r.status === 'rejected')) throw new Error('session_cleanup_failed');
}

type State = {
  hydrated: boolean;
  token: string | null;
  user: User | null;
  identity: Identity | null;
  journalKey: Uint8Array | null;
  keyVersion: number;
  hydrate: () => Promise<void>;
  /** Pass `known` right after registering, to skip a second Argon2id run. */
  signIn: (token: string, user: User, keys: KeyBackup, password: string, known?: Identity) => Promise<void>;
  setUser: (user: User) => Promise<void>;
  setJournalKey: (key: Uint8Array, version: number) => Promise<void>;
  signOut: () => Promise<void>;
};

export const useSession = create<State>((set, get) => ({
  hydrated: false,
  token: null,
  user: null,
  identity: null,
  journalKey: null,
  keyVersion: 0,

  hydrate: async () => {
    const [token, user, identity, journal] = await Promise.all(
      [K.token, K.user, K.identity, K.journal].map((k) => SecureStore.getItemAsync(k)),
    );
    if (!token || !user || !identity || !journal) {
      if (token || user || identity || journal) await clearCredentials();
      set({ hydrated: true });
      return;
    }
    const id = JSON.parse(identity);
    const jk = JSON.parse(journal);
    set({
      hydrated: true,
      token,
      user: JSON.parse(user),
      identity: { publicKey: b64d(id.pk), privateKey: b64d(id.sk) },
      journalKey: b64d(jk.key),
      keyVersion: jk.version,
    });
  },

  signIn: async (token, user, keys, password, known) => {
    const attempt = ++generation;
    const identity = known ?? unwrapIdentity(keys, password);
    const { api } = await import('../api/client');
    const envs = await api.get<{ key_version: number; sealed_key: string }[]>('/keys/envelopes', { auth: token });
    if (!envs.length) throw new Error('missing_envelope');
    const latest = envs.reduce((a, b) => (b.key_version > a.key_version ? b : a));
    const journalKey = openEnvelope(latest.sealed_key, identity);
    const keyVersion = latest.key_version;
    await serialize(async () => {
      if (attempt !== generation || get().token) throw new Error('session_changed');
      try {
        // Write the token last. A partial login cannot hydrate as a patient.
        await SecureStore.setItemAsync(K.user, JSON.stringify(user));
        await SecureStore.setItemAsync(K.identity, JSON.stringify({ pk: b64e(identity.publicKey), sk: b64e(identity.privateKey) }));
        await SecureStore.setItemAsync(K.journal, JSON.stringify({ key: b64e(journalKey), version: keyVersion }));
        await SecureStore.setItemAsync(K.token, token);
        await useLock.getState().load(user.id, true);
        if (attempt !== generation) throw new Error('session_changed');
        set({ token, user, identity, journalKey, keyVersion });
      } catch (error) {
        await clearCredentials();
        throw error;
      }
    });
  },

  setUser: (user) => serialize(async () => {
    if (user.id !== get().user?.id) return;
    await SecureStore.setItemAsync(K.user, JSON.stringify(user));
    if (user.id === get().user?.id) set({ user });
  }),

  setJournalKey: (key, version) => serialize(async () => {
    if (!get().token) return;
    await SecureStore.setItemAsync(K.journal, JSON.stringify({ key: b64e(key), version }));
    if (get().token) set({ journalKey: key, keyVersion: version });
  }),

  signOut: async () => {
    generation++;
    set({ token: null, user: null, identity: null, journalKey: null, keyVersion: 0 });
    useLock.getState().close();
    resetAudio();
    clearPressMedia();
    void disconnectBadge().catch(() => {});
    await serialize(async () => {
      await Promise.all([clearCredentials(), usePrefs.getState().reset()]);
    });
  },
}));
