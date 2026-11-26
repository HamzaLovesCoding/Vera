/** Tests must never reach the network (project rule: no network in tests). Any fetch fails loudly. */
const blockedFetch = (input: unknown): Promise<never> => {
  throw new Error(`Network access is blocked in tests (tried to fetch ${String(input)})`);
};
(globalThis as { fetch?: unknown }).fetch = blockedFetch;
