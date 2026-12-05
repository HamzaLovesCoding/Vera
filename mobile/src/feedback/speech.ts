import { setAudioModeAsync } from 'expo-audio';
import * as Speech from 'expo-speech';

import { isPrivateOutputConnected } from '../../modules/vera-audio-route';
import { useAudio } from '../capture/audioBuffer';
import { usePrefs } from '../store/prefs';

export type SpeakResult = 'spoken' | 'off' | 'no_earbuds';

function waitFor(cond: () => boolean, ms: number): Promise<void> {
  return new Promise((resolve) => {
    const start = Date.now();
    const tick = () => (cond() || Date.now() - start > ms ? resolve() : setTimeout(tick, 50));
    tick();
  });
}

/**
 * Reads text aloud ONLY if "Read results aloud" is on (off by default) AND
 * earbuds or headphones are connected right now. Results are never spoken
 * through the phone speaker.
 *
 * The mic stream is paused while speaking: the stream holds the audio session
 * in record-only mode (nothing can play), and the rolling buffer shouldn't
 * capture Vera's own voice.
 */
export async function speakIfEnabled(text: string): Promise<SpeakResult> {
  if (!usePrefs.getState().earbuds || !text) return 'off';
  const audio = useAudio.getState();
  if (audio.captureActive) return 'off'; // a new press is recording; don't talk over it

  audio.setSpeechActive(true);
  const release = () => useAudio.getState().setSpeechActive(false);
  await waitFor(() => !useAudio.getState().streaming, 1500);
  try {
    await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true });
  } catch {
    // keep going; the route check below still decides
  }
  if (!isPrivateOutputConnected()) {
    release();
    return 'no_earbuds';
  }
  Speech.stop();
  Speech.speak(text, { rate: 0.95, pitch: 1.0, onDone: release, onStopped: release, onError: release });
  return 'spoken';
}

export function stopSpeaking() {
  Speech.stop();
}
