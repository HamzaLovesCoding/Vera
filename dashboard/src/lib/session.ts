"use client";
import { create } from "zustand";

import { b64d, b64e, Identity } from "./e2e";

export type Clinician = { id: string; email: string; display_name: string; role: string; public_key: string | null };

/**
 * Kept in sessionStorage (cleared when the tab closes). The private key is in
 * there too, so the dashboard survives a page refresh. That's a tradeoff:
 * malicious script on this origin could read it. See docs/PRIVACY.md.
 */
const KEY = "vera.clinician";

type State = {
  ready: boolean;
  token: string | null;
  user: Clinician | null;
  identity: Identity | null;
  load: () => void;
  set: (token: string, user: Clinician, identity: Identity) => void;
  clear: () => void;
};

export const useSession = create<State>((set) => ({
  ready: false,
  token: null,
  user: null,
  identity: null,
  load: () => {
    try {
      const raw = sessionStorage.getItem(KEY);
      if (raw) {
        const s = JSON.parse(raw);
        set({ token: s.token, user: s.user, identity: { publicKey: b64d(s.pk), privateKey: b64d(s.sk) } });
      }
    } catch {
      sessionStorage.removeItem(KEY);
    }
    set({ ready: true });
  },
  set: (token, user, identity) => {
    sessionStorage.setItem(
      KEY,
      JSON.stringify({ token, user, pk: b64e(identity.publicKey), sk: b64e(identity.privateKey) }),
    );
    set({ token, user, identity });
  },
  clear: () => {
    sessionStorage.removeItem(KEY);
    set({ token: null, user: null, identity: null });
  },
}));
