/**
 * The signed-in patient: token, user + settings, identity keypair and journal keys.
 * Also owns the API client, the trusted contact, and the journal encrypt/decrypt helpers.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';

import { ApiError, createApi, type Api } from '../api/client';
import type { KeyGrant, PatientSettings, TrustedContact, User } from '../api/types';
import { API_BASE } from '../config';
import { cryptoReady, decryptText, encryptText, type Identity } from '../crypto/vera';
import { clearJournalCache } from '../journal/model';
import { setHapticsEnabled } from '../services/haptics';
import { ALL_STORAGE_KEYS, STORAGE_KEYS } from '../storage/keys';
import { getItem, removeItem, setItem } from '../storage/secureStore';
import { S } from '../strings';
import {
  loadKeyring,
  loginPatient,
  parseIdentity,
  parseStoredSession,
  registerPatient,
  rotateJournalKey,
  sealAllVersions,
  serializeIdentity,
  type Keyring,
  type SessionData,
} from './sessionLogic';

export type SessionStatus = 'loading' | 'signedOut' | 'signedIn';

type SettingsPatch = Partial<Omit<PatientSettings, 'current_key_version'>>;

export type SessionContextValue = {
  status: SessionStatus;
  /** A message to show on the sign-in screen (for example after the token expired). */
  notice: string | null;
  api: Api;
  user: User | null;
  settings: PatientSettings | null;
  identity: Identity | null;
  isSynthetic: boolean;
  contact: TrustedContact | null;
  contactLoaded: boolean;
  register: (email: string, password: string, displayName: string) => Promise<void>;
  login: (email: string, password: string) => Promise<void>;
  signOut: (notice?: string | null) => Promise<void>;
  deleteAccount: () => Promise<void>;
  refreshUser: () => Promise<void>;
  updateSettings: (patch: SettingsPatch) => Promise<void>;
  saveContact: (contact: TrustedContact) => Promise<void>;
  reloadContact: () => Promise<TrustedContact | null>;
  /** Encrypts free text with the current journal key. */
  encryptJournalText: (text: string) => Promise<{ ciphertext: string; keyVersion: number }>;
  /** Returns null when this phone doesn't hold that key version. */
  decryptJournalText: (ciphertext: string, keyVersion: number) => string | null;
  journalKeyVersions: () => number[];
  /** Seals every journal key version (1..current) to a clinician's public key (sharing approval). */
  sealJournalKeysFor: (publicKey: string) => Promise<KeyGrant[]>;
  reloadKeys: () => Promise<void>;
  rotateKey: () => Promise<number>;
};

const SessionContext = createContext<SessionContextValue | null>(null);

function normalizeSettingsResponse(res: unknown, fallback: PatientSettings): PatientSettings {
  if (res && typeof res === 'object') {
    const obj = res as Record<string, unknown>;
    if (obj.settings && typeof obj.settings === 'object') return obj.settings as PatientSettings;
    if ('analysis_enabled' in obj) return { ...fallback, ...(obj as unknown as PatientSettings) };
  }
  return fallback;
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<SessionStatus>('loading');
  const [notice, setNotice] = useState<string | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [identity, setIdentity] = useState<Identity | null>(null);
  const [contact, setContact] = useState<TrustedContact | null>(null);
  const [contactLoaded, setContactLoaded] = useState(false);
  const [keysVersion, setKeysVersion] = useState(0); // bumps when the keyring changes

  const tokenRef = useRef<string | null>(null);
  const keysRef = useRef<Keyring>(new Map());
  const userRef = useRef<User | null>(null);
  userRef.current = user;
  const identityRef = useRef<Identity | null>(null);
  identityRef.current = identity;
  const signOutRef = useRef<(notice?: string | null) => Promise<void>>(async () => undefined);

  const api = useMemo(
    () =>
      createApi({
        baseUrl: API_BASE,
        getToken: () => tokenRef.current,
        onUnauthorized: () => {
          if (tokenRef.current) void signOutRef.current(S.common.errorSession);
        },
      }),
    [],
  );

  const setToken = useCallback((token: string | null) => {
    tokenRef.current = token;
  }, []);

  const wipeMemory = useCallback(() => {
    clearJournalCache();
    for (const key of keysRef.current.values()) key.fill(0);
    keysRef.current = new Map();
    identityRef.current?.secretKey.fill(0);
    tokenRef.current = null;
    setUser(null);
    setIdentity(null);
    setContact(null);
    setContactLoaded(false);
    setKeysVersion((v) => v + 1);
  }, []);

  const persist = useCallback(async (data: { token: string; user: User; identity?: Identity }) => {
    await setItem(STORAGE_KEYS.session, JSON.stringify({ token: data.token, user: data.user }));
    if (data.identity) await setItem(STORAGE_KEYS.identity, serializeIdentity(data.user.id, data.identity));
  }, []);

  const loadContact = useCallback(async (): Promise<TrustedContact | null> => {
    try {
      const c = await api.safety.getContact();
      setContact(c);
      await setItem(STORAGE_KEYS.contact, JSON.stringify(c));
      return c;
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) {
        setContact(null);
        await removeItem(STORAGE_KEYS.contact);
        return null;
      }
      // Offline: keep whatever is cached on the phone.
      const cached = await getItem(STORAGE_KEYS.contact);
      const parsed = cached ? (JSON.parse(cached) as TrustedContact) : null;
      setContact(parsed);
      return parsed;
    } finally {
      setContactLoaded(true);
    }
  }, [api]);

  const adopt = useCallback(
    async (data: SessionData) => {
      tokenRef.current = data.token;
      keysRef.current = data.keys;
      setKeysVersion((v) => v + 1);
      setIdentity(data.identity);
      setUser(data.user);
      setNotice(null);
      await persist(data);
      setStatus('signedIn');
      void loadContact();
    },
    [persist, loadContact],
  );

  // Restore a saved session on launch.
  useEffect(() => {
    let alive = true;
    void (async () => {
      await cryptoReady();
      const stored = parseStoredSession(await getItem(STORAGE_KEYS.session));
      const storedIdentity = stored ? parseIdentity(await getItem(STORAGE_KEYS.identity), stored.user.id) : null;
      if (!alive) return;
      if (!stored || !storedIdentity) {
        setStatus('signedOut');
        return;
      }
      tokenRef.current = stored.token;
      setIdentity(storedIdentity);
      setUser(stored.user);
      setStatus('signedIn');
      try {
        const fresh = await api.me.get();
        if (!alive) return;
        setUser(fresh);
        await setItem(STORAGE_KEYS.session, JSON.stringify({ token: stored.token, user: fresh }));
        keysRef.current = await loadKeyring(api, storedIdentity);
        setKeysVersion((v) => v + 1);
        void loadContact();
      } catch {
        // Offline or expired: a 401 already signed us out through onUnauthorized.
        const cached = await getItem(STORAGE_KEYS.contact);
        if (alive && cached) setContact(JSON.parse(cached) as TrustedContact);
        setContactLoaded(true);
      }
    })();
    return () => {
      alive = false;
    };
  }, [api, loadContact]);

  const settings = user?.settings ?? null;

  useEffect(() => {
    setHapticsEnabled(settings?.haptics ?? true);
  }, [settings?.haptics]);

  const register = useCallback(
    async (email: string, password: string, displayName: string) => {
      await adopt(await registerPatient(api, setToken, { email, password, displayName }));
    },
    [api, adopt, setToken],
  );

  const login = useCallback(
    async (email: string, password: string) => {
      await adopt(await loginPatient(api, setToken, { email, password }));
    },
    [api, adopt, setToken],
  );

  const signOut = useCallback(
    async (message: string | null = null) => {
      wipeMemory();
      await removeItem(STORAGE_KEYS.session);
      await removeItem(STORAGE_KEYS.identity);
      await removeItem(STORAGE_KEYS.contact);
      setNotice(message);
      setStatus('signedOut');
    },
    [wipeMemory],
  );
  signOutRef.current = signOut;

  const deleteAccount = useCallback(async () => {
    await api.me.deleteAccount();
    wipeMemory();
    for (const key of ALL_STORAGE_KEYS) await removeItem(key);
    setNotice(S.deleteAccount.deleted);
    setStatus('signedOut');
  }, [api, wipeMemory]);

  const refreshUser = useCallback(async () => {
    const fresh = await api.me.get();
    setUser(fresh);
    if (tokenRef.current) await setItem(STORAGE_KEYS.session, JSON.stringify({ token: tokenRef.current, user: fresh }));
  }, [api]);

  const updateSettings = useCallback(
    async (patch: SettingsPatch) => {
      const before = userRef.current;
      if (!before?.settings) return;
      const optimistic: User = { ...before, settings: { ...before.settings, ...patch } };
      setUser(optimistic);
      try {
        const res = await api.me.updateSettings(patch);
        const next: User = { ...optimistic, settings: normalizeSettingsResponse(res, optimistic.settings as PatientSettings) };
        setUser(next);
        if (tokenRef.current) await setItem(STORAGE_KEYS.session, JSON.stringify({ token: tokenRef.current, user: next }));
      } catch (err) {
        setUser(before);
        throw err;
      }
    },
    [api],
  );

  const saveContact = useCallback(
    async (next: TrustedContact) => {
      const saved = await api.safety.putContact(next);
      const value = saved && typeof saved === 'object' && 'phone_e164' in saved ? saved : next;
      setContact(value);
      setContactLoaded(true);
      await setItem(STORAGE_KEYS.contact, JSON.stringify(value));
    },
    [api],
  );

  const reloadKeys = useCallback(async () => {
    const id = identityRef.current;
    if (!id) return;
    keysRef.current = await loadKeyring(api, id);
    setKeysVersion((v) => v + 1);
  }, [api]);

  const encryptJournalText = useCallback(
    async (text: string) => {
      let version = userRef.current?.settings?.current_key_version ?? 0;
      let key = keysRef.current.get(version);
      if (!key) {
        await refreshUser().catch(() => undefined);
        await reloadKeys();
        version = userRef.current?.settings?.current_key_version ?? 0;
        key = keysRef.current.get(version);
      }
      if (!key) throw new Error('No journal key on this phone');
      return { ciphertext: encryptText(text, key), keyVersion: version };
    },
    [refreshUser, reloadKeys],
  );

  const decryptJournalText = useCallback(
    (ciphertext: string, keyVersion: number) => {
      const key = keysRef.current.get(keyVersion);
      if (!key) return null;
      try {
        return decryptText(ciphertext, key);
      } catch {
        return null;
      }
    },
    // keysVersion makes consumers re-render (and re-decrypt) when keys arrive.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [keysVersion],
  );

  const journalKeyVersions = useCallback(
    () => [...keysRef.current.keys()].sort((a, b) => a - b),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [keysVersion],
  );

  const sealJournalKeysFor = useCallback(
    async (publicKey: string) => {
      await refreshUser();
      const current = userRef.current?.settings?.current_key_version ?? 0;
      const missing = Array.from({ length: current }, (_, i) => i + 1).some((v) => !keysRef.current.has(v));
      if (missing) await reloadKeys();
      return sealAllVersions(keysRef.current, publicKey, current);
    },
    [refreshUser, reloadKeys],
  );

  const rotateKey = useCallback(async () => {
    const u = userRef.current;
    const id = identityRef.current;
    if (!u || !id) throw new Error('Not signed in');
    const { version, key } = await rotateJournalKey(api, u, id);
    keysRef.current = new Map(keysRef.current).set(version, key);
    setKeysVersion((v) => v + 1);
    await refreshUser();
    return version;
  }, [api, refreshUser]);

  const value = useMemo<SessionContextValue>(
    () => ({
      status,
      notice,
      api,
      user,
      settings,
      identity,
      isSynthetic: user?.is_synthetic ?? false,
      contact,
      contactLoaded,
      register,
      login,
      signOut,
      deleteAccount,
      refreshUser,
      updateSettings,
      saveContact,
      reloadContact: loadContact,
      encryptJournalText,
      decryptJournalText,
      journalKeyVersions,
      sealJournalKeysFor,
      reloadKeys,
      rotateKey,
    }),
    [
      status,
      notice,
      api,
      user,
      settings,
      identity,
      contact,
      contactLoaded,
      register,
      login,
      signOut,
      deleteAccount,
      refreshUser,
      updateSettings,
      saveContact,
      loadContact,
      encryptJournalText,
      decryptJournalText,
      journalKeyVersions,
      sealJournalKeysFor,
      reloadKeys,
      rotateKey,
    ],
  );

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionContextValue {
  const ctx = useContext(SessionContext);
  if (!ctx) throw new Error('useSession must be used inside SessionProvider');
  return ctx;
}
