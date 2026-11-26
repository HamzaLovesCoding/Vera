/**
 * Where sound would play right now. Backed by the local native module in
 * modules/vera-audio-route (AVAudioSession on iOS, AudioManager on Android). Returns null when
 * the route can't be known (web, or a build without the module), so callers stay quiet.
 */
import { getOutputRoute, type OutputRoute } from '../../modules/vera-audio-route';

export type { OutputRoute };

export function currentOutputRoute(): OutputRoute | null {
  try {
    return getOutputRoute();
  } catch {
    return null;
  }
}
