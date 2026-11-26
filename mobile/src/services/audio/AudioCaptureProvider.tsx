/**
 * Native microphone capture with expo-audio's AudioStream: raw PCM arrives in JavaScript and is
 * kept only in memory (PcmRingBuffer / PcmRecorder). Nothing is written to a file. The stream
 * runs only while the app is in the foreground and only when the rolling buffer is switched on
 * or a recording is in progress; going to the background stops it and wipes the buffer.
 */
import {
  getRecordingPermissionsAsync,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  useAudioStream,
  type AudioStreamBuffer,
} from 'expo-audio';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AppState } from 'react-native';

import { CHECKIN_AUDIO_SECONDS } from '../../config';
import { useDevice } from '../../state/device';
import { encodeWav, normalizeStreamBuffer, PcmRecorder, PcmRingBuffer, TARGET_SAMPLE_RATE } from './pcm';
import type { AudioCapture, Clip, MicPermission } from './types';

const AudioCaptureContext = createContext<AudioCapture | null>(null);

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export function AudioCaptureProvider({ children }: { children: ReactNode }) {
  const { prefs } = useDevice();
  const [permission, setPermission] = useState<MicPermission>('undetermined');
  const [appActive, setAppActive] = useState(AppState.currentState === 'active');
  const [users, setUsers] = useState(0); // live captures + recordings in progress
  const [isRecording, setIsRecording] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [recordingFull, setRecordingFull] = useState(false);

  const ring = useRef(new PcmRingBuffer(TARGET_SAMPLE_RATE, CHECKIN_AUDIO_SECONDS));
  const live = useRef<PcmRecorder | null>(null);
  const recorder = useRef<PcmRecorder | null>(null);
  const rollingOn = useRef(false);
  rollingOn.current = prefs.rollingAudio && permission === 'granted';

  const onBuffer = useCallback((buffer: AudioStreamBuffer) => {
    const samples = normalizeStreamBuffer(buffer.data, 'int16', buffer.channels || 1, buffer.sampleRate || TARGET_SAMPLE_RATE);
    if (rollingOn.current) ring.current.push(samples);
    live.current?.push(samples);
    const rec = recorder.current;
    if (rec) {
      rec.push(samples);
      if (rec.full) setRecordingFull(true);
    }
  }, []);

  const { stream } = useAudioStream({ sampleRate: TARGET_SAMPLE_RATE, channels: 1, encoding: 'int16', onBuffer });

  useEffect(() => {
    void getRecordingPermissionsAsync()
      .then((res) => setPermission(res.granted ? 'granted' : res.canAskAgain ? 'undetermined' : 'denied'))
      .catch(() => setPermission('unavailable'));
    const sub = AppState.addEventListener('change', (state) => setAppActive(state === 'active'));
    return () => sub.remove();
  }, []);

  const wantStream = appActive && permission === 'granted' && (prefs.rollingAudio || users > 0);

  useEffect(() => {
    if (!stream) return;
    let cancelled = false;
    if (wantStream) {
      void (async () => {
        try {
          await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
          if (!cancelled && !stream.isStreaming) await stream.start();
        } catch {
          // No usable mic (for example some simulators); screens fall back gracefully.
        }
      })();
    } else {
      try {
        if (stream.isStreaming) stream.stop();
      } catch {
        // already stopped
      }
      ring.current.clear();
      void setAudioModeAsync({ allowsRecording: false }).catch(() => undefined);
    }
    return () => {
      cancelled = true;
    };
  }, [stream, wantStream]);

  // Wipe the rolling buffer whenever it is switched off or the app leaves the foreground.
  useEffect(() => {
    if (!prefs.rollingAudio || !appActive) ring.current.clear();
  }, [prefs.rollingAudio, appActive]);

  useEffect(() => {
    if (!isRecording) return;
    const timer = setInterval(() => setRecordingSeconds(recorder.current?.seconds ?? 0), 500);
    return () => clearInterval(timer);
  }, [isRecording]);

  const requestPermission = useCallback(async () => {
    try {
      const res = await requestRecordingPermissionsAsync();
      setPermission(res.granted ? 'granted' : 'denied');
      return res.granted;
    } catch {
      setPermission('unavailable');
      return false;
    }
  }, []);

  const toClip = (samples: Int16Array, source: Clip['source']): Clip => {
    const wav = encodeWav(samples, TARGET_SAMPLE_RATE);
    const seconds = samples.length / TARGET_SAMPLE_RATE;
    samples.fill(0);
    return { wav, seconds, source };
  };

  const takeRecent = useCallback((maxSeconds: number, minSeconds = 3) => {
    if (!rollingOn.current || ring.current.seconds < minSeconds) return null;
    return toClip(ring.current.snapshot(maxSeconds), 'buffer');
  }, []);

  const recordLive = useCallback(
    async (seconds: number) => {
      if (permission !== 'granted') return null;
      const rec = new PcmRecorder(TARGET_SAMPLE_RATE, seconds);
      live.current = rec;
      setUsers((n) => n + 1);
      try {
        const deadline = Date.now() + seconds * 1000 + 1500;
        while (!rec.full && Date.now() < deadline) await wait(100);
      } finally {
        live.current = null;
        setUsers((n) => Math.max(0, n - 1));
      }
      return rec.seconds >= 0.5 ? toClip(rec.take(), 'live') : (rec.clear(), null);
    },
    [permission],
  );

  const startRecording = useCallback(
    async (maxSeconds: number) => {
      if (permission !== 'granted' || recorder.current) return false;
      recorder.current = new PcmRecorder(TARGET_SAMPLE_RATE, maxSeconds);
      setRecordingSeconds(0);
      setRecordingFull(false);
      setIsRecording(true);
      setUsers((n) => n + 1);
      return true;
    },
    [permission],
  );

  const finishRecording = useCallback((keep: boolean): Clip | null => {
    const rec = recorder.current;
    recorder.current = null;
    setIsRecording(false);
    setRecordingFull(false);
    setUsers((n) => Math.max(0, n - 1));
    if (!rec) return null;
    if (!keep || rec.seconds < 0.5) {
      rec.clear();
      return null;
    }
    return toClip(rec.take(), 'recording');
  }, []);

  const stopRecording = useCallback(() => finishRecording(true), [finishRecording]);
  const cancelRecording = useCallback(() => {
    finishRecording(false);
  }, [finishRecording]);

  const value = useMemo<AudioCapture>(
    () => ({
      micSupported: stream !== null,
      permission,
      requestPermission,
      bufferedSeconds: () => (rollingOn.current ? ring.current.seconds : 0),
      takeRecent,
      recordLive,
      startRecording,
      stopRecording,
      cancelRecording,
      isRecording,
      recordingSeconds,
      recordingFull,
    }),
    [stream, permission, requestPermission, takeRecent, recordLive, startRecording, stopRecording, cancelRecording, isRecording, recordingSeconds, recordingFull],
  );

  return <AudioCaptureContext.Provider value={value}>{children}</AudioCaptureContext.Provider>;
}

export function useAudioCapture(): AudioCapture {
  const ctx = useContext(AudioCaptureContext);
  if (!ctx) throw new Error('useAudioCapture must be used inside AudioCaptureProvider');
  return ctx;
}
