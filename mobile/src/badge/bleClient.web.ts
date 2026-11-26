/** The web preview has no Bluetooth: report "unsupported" and do nothing. */
import type { BadgeClient, BadgeStatus } from './bleClient';

export type { BadgeClient, BadgeConnectionState, BadgeStatus, FoundBadge, ReceivedButtonEvent } from './bleClient';

const STATUS: BadgeStatus = { state: 'unsupported', deviceId: null, name: null, battery: null };

export function createBadgeClient(): BadgeClient {
  return {
    supported: false,
    getStatus: () => STATUS,
    subscribeStatus: (listener) => {
      listener(STATUS);
      return () => undefined;
    },
    onButtonEvent: () => () => undefined,
    startScan: async () => undefined,
    stopScan: () => undefined,
    connect: async () => undefined,
    disconnect: async () => undefined,
    sendHaptic: async () => undefined,
    destroy: () => undefined,
  };
}
