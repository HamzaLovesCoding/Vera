import { setAudioModeAsync } from 'expo-audio';
import * as Speech from 'expo-speech';

import { isPrivateOutputConnected } from '../../modules/vera-audio-route';
import { useAudio } from '../capture/audioBuffer';
import { usePrefs } from '../store/prefs';

export type SpeakResult = 'spoken' | 'off' | 'no_earbuds';

let generation = 0;

function waitFor(cond: () => boolean, ms: number): Promise<void> {
  return new Promise((resolve) => {
    const start = Date.now();
    const tick = () => (cond() || Date.now() - start > ms ? resolve() : setTimeout(tick, 50));
    tick();
  });
}

/**
 * Read only when the preference is on and the native check reports a
 * private output. Recheck after pausing the microphone.
 *
 * The mic stream is paused while speaking: the stream holds the audio session
 * in record-only mode (nothing can play), and the rolling buffer shouldn't
 * capture Vera's own voice.
 */
export async function speakIfEnabled(text: string): Promise<SpeakResult> {
  if (!usePrefs.getState().earbuds || !text) return 'off';
  const audio = useAudio.getState();
  if (audio.captureActive) return 'off'; // a new press is recording; don't talk over it

  const current = ++generation;
  audio.setSpeechActive(true);
  const release = () => {
    if (current === generation) useAudio.getState().setSpeechActive(false);
  };
  const ready = () => {
    const state = useAudio.getState();
    return current === generation && state.speechActive && !state.streaming && !state.captureActive && usePrefs.getState().earbuds;
  };
  try {
    await Speech.stop();
    await waitFor(() => current !== generation || !useAudio.getState().streaming, 1500);
    if (ready()) await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true });
    if (!ready()) {
      release();
      return 'off';
    }
    if (!isPrivateOutputConnected()) {
      release();
      return 'no_earbuds';
    }
    Speech.speak(text, { rate: 0.95, pitch: 1.0, onDone: release, onStopped: release, onError: release });
    return 'spoken';
  } catch {
    release();
    return 'off';
  }
}

export function stopSpeaking() {
  generation++;
  useAudio.getState().setSpeechActive(false);
  void Speech.stop().catch(() => {});
}
