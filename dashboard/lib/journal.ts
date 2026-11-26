// Journal keys and reflection text for one patient, decrypted only in this browser.
//
// Flow (docs/ARCHITECTURE.md section 3):
//  1. GET /clinician/patients/{pid}/keys -> this clinician's sealed grants [{key_version, sealed_key}]
//  2. Open each with crypto_box_seal_open(sealed, our public key, our private key) -> JK
//  3. Decrypt each reflection's "v1:" text with the JK of its key_version.
// Entries whose key version we don't hold stay locked and show a placeholder.

import type { ApiClient } from "./api";
import { decryptTextV1, unsealJournalKey, wipe } from "./crypto";
import type { SessionStore } from "./session";
import type { KeyGrant, Reflection } from "./types";

export interface KeyLoadResult {
  /** Versions we could open and now hold in memory. */
  versions: number[];
  /** Versions whose grant couldn't be opened with our private key. */
  failed: number[];
  /** False when the patient's data was wiped while we were loading (keys discarded). */
  stored: boolean;
}

export async function unsealGrants(
  grants: KeyGrant[],
  publicKey: Uint8Array,
  privateKey: Uint8Array,
): Promise<{ keys: [number, Uint8Array][]; failed: number[] }> {
  const keys: [number, Uint8Array][] = [];
  const failed: number[] = [];
  for (const grant of grants) {
    try {
      keys.push([grant.key_version, await unsealJournalKey(grant.sealed_key, publicKey, privateKey)]);
    } catch {
      failed.push(grant.key_version);
    }
  }
  return { keys, failed };
}

/** Fetches, unseals and stores this clinician's journal keys for one patient. */
export async function loadJournalKeys(
  client: ApiClient,
  store: SessionStore,
  patientId: string,
  epoch: string,
  signal?: AbortSignal,
): Promise<KeyLoadResult> {
  const grants = await client.patientKeys(patientId, signal);
  const current = store.current;
  if (!current) return { versions: [], failed: [], stored: false };
  const { keys, failed } = await unsealGrants(grants ?? [], current.publicKey, current.privateKey);
  const versions = keys.map(([v]) => v).sort((a, b) => a - b);
  const stored = store.setJournalKeys(patientId, keys, epoch);
  if (!stored) for (const [, key] of keys) wipe(key);
  return { versions: stored ? versions : [], failed, stored };
}

export type DecryptedState = "ok" | "no-text" | "locked" | "no-version" | "unreadable";

export interface DecryptedReflection {
  reflection: Reflection;
  state: DecryptedState;
  text: string | null;
}

/** Decrypts reflection text with whatever journal keys the session holds for this patient. */
export async function decryptReflections(
  store: SessionStore,
  patientId: string,
  reflections: Reflection[],
): Promise<DecryptedReflection[]> {
  const out: DecryptedReflection[] = [];
  for (const reflection of reflections) {
    const ciphertext = reflection.text_ciphertext;
    if (!ciphertext) {
      out.push({ reflection, state: "no-text", text: null });
      continue;
    }
    if (reflection.key_version === null || reflection.key_version === undefined) {
      out.push({ reflection, state: "no-version", text: null });
      continue;
    }
    const key = store.journalKey(patientId, reflection.key_version);
    if (!key) {
      out.push({ reflection, state: "locked", text: null });
      continue;
    }
    try {
      out.push({ reflection, state: "ok", text: await decryptTextV1(ciphertext, key) });
    } catch {
      // Wrong key, damaged data or an unknown format: show a placeholder, never garbage.
      out.push({ reflection, state: "unreadable", text: null });
    }
  }
  return out;
}
