import { requireOptionalNativeModule } from 'expo';

type Native = { isPrivateOutputConnected(): boolean };

// Optional so a JS-only reload on an older dev build doesn't crash: without
// the native side we can't confirm earbuds, so we report "not private".
const native = requireOptionalNativeModule<Native>('VeraAudioRoute');

/**
 * True only when sound would go to earbuds or headphones (wired, Bluetooth,
 * USB). False for the phone speaker, car audio, AirPlay, or if unsure.
 */
export function isPrivateOutputConnected(): boolean {
  try {
    return native?.isPrivateOutputConnected() ?? false;
  } catch {
    return false;
  }
}
