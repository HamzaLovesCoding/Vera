/** Journal-key operations that involve the server: approve, rotate, and encrypt-for-save. */
import { api } from '../api/client';
import type { Grant } from '../api/types';
import { useSession } from '../store/session';
import { b64d, decryptText, E2EBlob, encryptText, Kind, newJournalKey, sealKey } from './e2e';

function need() {
  const s = useSession.getState();
  if (!s.user || !s.identity || !s.journalKey) throw new Error('locked');
  return { user: s.user, identity: s.identity, key: s.journalKey, version: s.keyVersion };
}

export function encryptForSave(text: string, kind: Kind): E2EBlob {
  const { user, key, version } = need();
  return encryptText(text, key, user.id, kind, version);
}

export function decryptMine(blob: E2EBlob, kind: Kind): string | null {
  try {
    const { user, key, version } = need();
    if (blob.key_version !== version) {
      if (__DEV__) console.warn(`decryptMine: key version ${blob.key_version} != local ${version}`);
      return null;
    }
    return decryptText(blob, key, user.id, kind);
  } catch (e) {
    // Error text only, never the ciphertext or key.
    if (__DEV__) console.warn('decryptMine failed:', String(e));
    return null;
  }
}

/** Approve a clinician: seal the current journal key to their public key. */
export async function approveClinician(grant: Grant) {
  const { key, version } = need();
  if (!grant.clinician_public_key) throw new Error('no_key');
  await api.post(`/access/grants/${grant.id}/approve`, {
    key_version: version,
    sealed_key: sealKey(key, b64d(grant.clinician_public_key)),
  });
}

/**
 * After revoking someone: make a new journal key, re-encrypt every entry and
 * saved transcript on this phone, and seal the new key only to the patient
 * and the clinicians who still have access. A revoked clinician who kept a
 * copy of the old key can't read anything stored after this.
 */
export async function rotateJournalKey() {
  const { user, identity, key, version } = need();
  const token = useSession.getState().token;
  type Item = E2EBlob & { id: string };
  const [{ entries, checkins }, grants] = await Promise.all([
    api.get<{ entries: Item[]; checkins: Item[] }>('/keys/rotation-items'),
    api.get<Grant[]>('/access/grants'),
  ]);
  const nextKey = newJournalKey();
  const nextVersion = version + 1;
  const re = (blob: Item, kind: Kind) => {
    if (blob.key_version !== version) throw new Error('key_version_mismatch');
    const plain = decryptText(blob, key, user.id, kind);
    const out = encryptText(plain, nextKey, user.id, kind, nextVersion);
    return { id: blob.id, previous_nonce: blob.nonce, ciphertext: out.ciphertext, nonce: out.nonce };
  };
  const active = grants.filter((g) => g.status === 'active' && g.clinician_public_key);
  if (useSession.getState().token !== token) throw new Error('session_changed');
  await api.post('/keys/rotate', {
    new_version: nextVersion,
    envelopes: [
      { recipient_id: user.id, sealed_key: sealKey(nextKey, identity.publicKey) },
      ...active.map((g) => ({ recipient_id: g.clinician_id, sealed_key: sealKey(nextKey, b64d(g.clinician_public_key!)) })),
    ],
    entries: entries.map((e) => re(e, 'entry')),
    checkins: checkins.map((c) => re(c, 'checkin')),
  });
  if (useSession.getState().token === token) await useSession.getState().setJournalKey(nextKey, nextVersion);
}
