/** Every key Vera writes to the secure store, so "Delete all my data" can wipe them all. */
export const STORAGE_KEYS = {
  /** Access token and the signed-in user. */
  session: 'vera.session.v1',
  /** The X25519 identity keypair (secret key cached as the architecture allows). */
  identity: 'vera.identity.v1',
  /** Local-only preferences (rolling audio, earbud choice, paired badge, demo scenario). */
  device: 'vera.device.v1',
  /** The trusted contact, so a double tap still works when the server can't be reached. */
  contact: 'vera.contact.v1',
} as const;

export const ALL_STORAGE_KEYS: string[] = Object.values(STORAGE_KEYS);
