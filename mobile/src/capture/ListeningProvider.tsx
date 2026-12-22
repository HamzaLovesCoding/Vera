import { requestRecordingPermissionsAsync, setAudioModeAsync, useAudioStream } from 'expo-audio';
import { useEffect } from 'react';
import { AppState } from 'react-native';

import { usePrefs } from '../store/prefs';
import { onPcm, useAudio } from './audioBuffer';

let loggedFirstBuffer = false;

/**
 * Owns the single microphone stream. It runs only while the app is in the
 * foreground AND (a capture is active OR the rolling buffer is switched on and
 * Vera isn't reading a result aloud).
 * iOS shows its orange mic indicator whenever it runs.
 */
export function ListeningProvider() {
  const listeningEnabled = usePrefs((p) => p.listeningEnabled);
  const captureActive = useAudio((a) => a.captureActive);
  const speechActive = useAudio((a) => a.speechActive);
  const setRollingWanted = useAudio((a) => a.setRollingWanted);
  const setStreaming = useAudio((a) => a.setStreaming);

  const { stream } = useAudioStream({
    sampleRate: 16000,
    channels: 1,
    encoding: 'int16',
    onBuffer: (b) => {
      if (__DEV__ && !loggedFirstBuffer) {
        loggedFirstBuffer = true;
        console.log(`mic stream: first buffer ${b.data.byteLength} bytes @ ${b.sampleRate} Hz x${b.channels}`);
      }
      onPcm(b.data, b.sampleRate, b.channels);
    },
  });

  useEffect(() => {
    setRollingWanted(listeningEnabled);
  }, [listeningEnabled, setRollingWanted]);

  useEffect(() => {
    let cancelled = false;
    let requested = false;
    const want = captureActive || (listeningEnabled && !speechActive);

    async function sync(active: boolean) {
      requested = active;
      if (active && !stream.isStreaming) {
        const perm = await requestRecordingPermissionsAsync();
        if (!perm.granted || cancelled || !requested) return;
        await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
        if (cancelled || !requested) return;
        await stream.start();
        const current = useAudio.getState();
        const stillWanted = current.captureActive || (current.rollingWanted && !current.speechActive);
        if (AppState.currentState !== 'active' || !stillWanted) {
          stream.stop();
          setStreaming(false);
        } else {
          setStreaming(true);
        }
      } else if (!active && stream.isStreaming) {
        stream.stop();
        setStreaming(false);
      }
    }

    const run = (active: boolean) =>
      sync(active).catch((e) => {
        if (__DEV__) console.warn('mic stream failed:', String(e));
      });
    void run(want && AppState.currentState === 'active');
    const sub = AppState.addEventListener('change', (s) => {
      if (s !== 'active') setRollingWanted(false); // drop buffered audio when leaving the app
      else setRollingWanted(usePrefs.getState().listeningEnabled);
      void run(want && s === 'active');
    });
    return () => {
      cancelled = true;
      sub.remove();
    };
  }, [listeningEnabled, captureActive, speechActive, stream, setStreaming, setRollingWanted]);

  return null;
}
