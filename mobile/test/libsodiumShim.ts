/**
 * Test-only stand-in for react-native-libsodium: the same libsodium API, from the
 * libsodium-wrappers-sumo package (which is also what react-native-libsodium uses on the web).
 */
import sodiumWrappers from 'libsodium-wrappers-sumo';

export const ready: Promise<void> = sodiumWrappers.ready;
export const loadSumoVersion = (): void => undefined;

const sodium = new Proxy({} as typeof sodiumWrappers, {
  get: (_target, prop) => (sodiumWrappers as unknown as Record<string | symbol, unknown>)[prop],
});

export default sodium;
