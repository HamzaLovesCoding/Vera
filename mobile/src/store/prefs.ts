import * as SecureStore from 'expo-secure-store';
import { create } from 'zustand';

export type Prefs = {
  listeningEnabled: boolean;
  earbuds: boolean;
  showSimulator: boolean;
  /** Double tap sends through Vera's server (Twilio) instead of the phone's Messages app. */
  alertViaServer: boolean;
  /** Which side of the header the 988 button sits on. Comparing both is a design choice still open. */
  crisisButtonSide: 'left' | 'right';
  /** The badge takes one photo when pressed (needs a badge with a camera). Off until the user turns it on. */
  badgePhoto: boolean;
  // Demo tools: only affect the mock ML (USE_MOCK_ML=true on the server).
  mockAudio: string | null;
  mockVision: string | null;
  mockReflection: string | null;
  shortCapture: boolean;
  simulatedPhoto: boolean;
  /** Demo tools: a badge served from a laptop (badge_server.py with BADGE_FAKE=1), for simulators. */
  pretendBadgeUrl: string | null;
  pretendBadgeToken: string;
  /** The key badge_server.py prints at start (64 hex characters); a real badge hands it over Bluetooth. */
  pretendBadgeKey: string;
};

const DEFAULTS: Prefs = {
  listeningEnabled: false,
  earbuds: false,
  showSimulator: true,
  alertViaServer: false,
  crisisButtonSide: 'right',
  badgePhoto: false,
  mockAudio: null,
  mockVision: null,
  mockReflection: null,
  shortCapture: false,
  simulatedPhoto: false,
  pretendBadgeUrl: null,
  pretendBadgeToken: '',
  pretendBadgeKey: '',
};

const KEY = 'vera.prefs';

type State = Prefs & {
  loaded: boolean;
  load: () => Promise<void>;
  update: (p: Partial<Prefs>) => void;
  reset: () => Promise<void>;
};

export const usePrefs = create<State>((set, get) => ({
  ...DEFAULTS,
  loaded: false,
  load: async () => {
    const raw = await SecureStore.getItemAsync(KEY);
    set({ ...DEFAULTS, ...(raw ? JSON.parse(raw) : {}), loaded: true });
  },
  update: (p) => {
    set(p);
    const { loaded, load, update, reset, ...prefs } = { ...get(), ...p };
    void SecureStore.setItemAsync(KEY, JSON.stringify(prefs));
  },
  reset: async () => {
    await SecureStore.deleteItemAsync(KEY);
    set({ ...DEFAULTS });
  },
}));
