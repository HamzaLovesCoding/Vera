// The clinician's session, kept ONLY in this tab's memory.
//
// Nothing here is written to localStorage or sessionStorage: reloading or closing the tab
// signs the clinician out, and the private key and journal keys are gone with it.
// Journal keys are held per patient only while that patient's view is open, and are wiped
// when the view closes or when the server answers 403 (the patient stopped sharing).

import { wipe } from "./crypto";
import type { User } from "./types";

export interface ClinicianSession {
  token: string;
  user: User;
  publicKey: Uint8Array;
  privateKey: Uint8Array;
  /** First 16 hex chars of BLAKE2b-256(publicKey), computed in this browser. */
  fingerprint: string;
  /** True if the server's stored public key differs from the one derived from our private key. */
  serverKeyMismatch: boolean;
}

export type SignOutReason = "user" | "expired" | "idle";
export type WipeReason = "revoked" | "left-view";

export type SessionEvent =
  | { type: "signed-in" }
  | { type: "signed-out"; reason: SignOutReason }
  | { type: "patient-wiped"; patientId: string; reason: WipeReason }
  | { type: "all-patients-wiped"; reason: WipeReason };

type Listener = (event: SessionEvent) => void;

export class SessionStore {
  #session: ClinicianSession | null = null;
  #journalKeys = new Map<string, Map<number, Uint8Array>>();
  #epochs = new Map<string, number>();
  #globalEpoch = 0;
  #listeners = new Set<Listener>();
  #version = 0;
  #lastSignOut: SignOutReason | null = null;
  #notice: string | null = null;

  get current(): ClinicianSession | null {
    return this.#session;
  }

  get token(): string | null {
    return this.#session?.token ?? null;
  }

  /** Changes on every event; used as the React snapshot. */
  get version(): number {
    return this.#version;
  }

  /** Why the last session ended (shown once on the sign-in page). */
  get lastSignOut(): SignOutReason | null {
    return this.#lastSignOut;
  }

  start(session: ClinicianSession): void {
    this.#wipeEverything();
    this.#session = session;
    this.#lastSignOut = null;
    this.#emit({ type: "signed-in" });
  }

  signOut(reason: SignOutReason): void {
    const hadSession = this.#session !== null;
    this.#wipeEverything();
    this.#notice = null;
    if (hadSession) {
      this.#lastSignOut = reason;
      this.#emit({ type: "signed-out", reason });
    }
  }

  /** A one-time message for the next page (for example "Your account is ready"). */
  setNotice(message: string | null): void {
    this.#notice = message;
  }

  takeNotice(): string | null {
    const message = this.#notice;
    this.#notice = null;
    return message;
  }

  clearLastSignOut(): void {
    this.#lastSignOut = null;
  }

  /**
   * A token that changes every time this patient's data (or every patient's data) is wiped,
   * and on sign-in/sign-out. A view reads it when it starts loading and passes it back with
   * the keys it unsealed; keys from a load that started before a wipe are discarded.
   */
  patientEpoch(patientId: string): string {
    return `${this.#globalEpoch}:${this.#epochs.get(patientId) ?? 0}`;
  }

  /** Stores unsealed journal keys for one patient. Returns false (and wipes them) if stale. */
  setJournalKeys(patientId: string, keys: Iterable<[number, Uint8Array]>, epoch: string): boolean {
    const entries = Array.from(keys);
    if (!this.#session || epoch !== this.patientEpoch(patientId)) {
      for (const [, key] of entries) wipe(key);
      return false;
    }
    this.#wipeKeysOf(patientId);
    this.#journalKeys.set(patientId, new Map(entries));
    return true;
  }

  journalKey(patientId: string, keyVersion: number): Uint8Array | undefined {
    return this.#journalKeys.get(patientId)?.get(keyVersion);
  }

  journalKeyVersions(patientId: string): number[] {
    return Array.from(this.#journalKeys.get(patientId)?.keys() ?? []).sort((a, b) => a - b);
  }

  hasPatientKeys(patientId: string): boolean {
    return (this.#journalKeys.get(patientId)?.size ?? 0) > 0;
  }

  /** Clears one patient's keys from memory and tells every open view to drop that patient's data. */
  wipePatient(patientId: string, reason: WipeReason): void {
    this.#wipeKeysOf(patientId);
    this.#epochs.set(patientId, (this.#epochs.get(patientId) ?? 0) + 1);
    this.#emit({ type: "patient-wiped", patientId, reason });
  }

  /** Clears every patient's keys (used when a 403 isn't tied to one patient). */
  wipeAllPatients(reason: WipeReason): void {
    for (const patientId of Array.from(this.#journalKeys.keys())) this.#wipeKeysOf(patientId);
    this.#globalEpoch += 1;
    this.#emit({ type: "all-patients-wiped", reason });
  }

  subscribe(listener: Listener): () => void {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  #wipeKeysOf(patientId: string): void {
    const keys = this.#journalKeys.get(patientId);
    if (keys) {
      for (const key of keys.values()) wipe(key);
      keys.clear();
      this.#journalKeys.delete(patientId);
    }
  }

  #wipeEverything(): void {
    for (const patientId of Array.from(this.#journalKeys.keys())) this.#wipeKeysOf(patientId);
    this.#globalEpoch += 1;
    if (this.#session) {
      wipe(this.#session.privateKey);
      this.#session = null;
    }
  }

  #emit(event: SessionEvent): void {
    this.#version += 1;
    for (const listener of Array.from(this.#listeners)) {
      try {
        listener(event);
      } catch {
        // A failing listener must not stop the others from wiping their data.
      }
    }
  }
}

/** The one session for this browser tab. */
export const session = new SessionStore();
