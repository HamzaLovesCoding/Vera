/**
 * Local Expo module (autolinked from mobile/modules). Reports whether audio would play through
 * private outputs (wired headphones, Bluetooth earbuds/headsets, USB headsets) or not.
 * Returns null on web, in tests, or before the native app has been rebuilt with this module.
 */
import { requireOptionalNativeModule } from 'expo';

export type OutputRoute = {
  /** true when EVERY current output is a private one (earbuds/headphones). */
  isPrivate: boolean;
  /** Platform port names, for debugging. */
  ports: string[];
};

type NativeModuleShape = { getOutputRoute(): OutputRoute };

const native = requireOptionalNativeModule<NativeModuleShape>('VeraAudioRoute');

export function getOutputRoute(): OutputRoute | null {
  if (!native) return null;
  try {
    return native.getOutputRoute();
  } catch {
    return null;
  }
}
