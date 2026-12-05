import * as SecureStore from 'expo-secure-store';
import { create } from 'zustand';

import type { User } from '../api/types';
import { b64d, b64e, Identity, KeyBackup, openEnvelope, unwrapIdentity } from '../crypto/e2e';

// Everything secret lives in the iOS Keychain / Android Keystore via SecureStore.
const K = { token: 'vera.token', user: 'vera.user', identity: 'vera.identity', journal: 'vera.journal' };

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
  loadJournalKeyFromServer: () => Promise<void>;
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
    const id = identity ? JSON.parse(identity) : null;
    const jk = journal ? JSON.parse(journal) : null;
    set({
      hydrated: true,
      token,
      user: user ? JSON.parse(user) : null,
      identity: id ? { publicKey: b64d(id.pk), privateKey: b64d(id.sk) } : null,
      journalKey: jk ? b64d(jk.key) : null,
      keyVersion: jk ? jk.version : 0,
    });
  },

  signIn: async (token, user, keys, password, known) => {
    // Argon2id unwrap of the private key happens here, on the phone.
    const identity = known ?? unwrapIdentity(keys, password);
    await SecureStore.setItemAsync(K.token, token);
    await SecureStore.setItemAsync(K.user, JSON.stringify(user));
    await SecureStore.setItemAsync(
      K.identity,
      JSON.stringify({ pk: b64e(identity.publicKey), sk: b64e(identity.privateKey) }),
    );
    set({ token, user, identity });
    await get().loadJournalKeyFromServer();
  },

  setUser: async (user) => {
    await SecureStore.setItemAsync(K.user, JSON.stringify(user));
    set({ user });
  },

  setJournalKey: async (key, version) => {
    await SecureStore.setItemAsync(K.journal, JSON.stringify({ key: b64e(key), version }));
    set({ journalKey: key, keyVersion: version });
  },

  loadJournalKeyFromServer: async () => {
    const { identity } = get();
    if (!identity) return;
    const { api } = await import('../api/client');
    const envs = await api.get<{ key_version: number; sealed_key: string }[]>('/keys/envelopes');
    if (!envs.length) return;
    const latest = envs.reduce((a, b) => (b.key_version > a.key_version ? b : a));
    await get().setJournalKey(openEnvelope(latest.sealed_key, identity), latest.key_version);
  },

  signOut: async () => {
    await Promise.all(Object.values(K).map((k) => SecureStore.deleteItemAsync(k)));
    set({ token: null, user: null, identity: null, journalKey: null, keyVersion: 0 });
  },
}));
