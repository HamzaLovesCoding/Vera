/**
 * Web preview: no microphone capture. Check-ins and quick logs use generated demo audio
 * (placeholder.ts) and say so on screen.
 */
import { createContext, useContext, useMemo, type ReactNode } from 'react';

import type { AudioCapture } from './types';

const AudioCaptureContext = createContext<AudioCapture | null>(null);

export function AudioCaptureProvider({ children }: { children: ReactNode }) {
  const value = useMemo<AudioCapture>(
    () => ({
      micSupported: false,
      permission: 'unavailable',
      requestPermission: async () => false,
      bufferedSeconds: () => 0,
      takeRecent: () => null,
      recordLive: async () => null,
      startRecording: async () => false,
      stopRecording: () => null,
      cancelRecording: () => undefined,
      isRecording: false,
      recordingSeconds: 0,
      recordingFull: false,
    }),
    [],
  );
  return <AudioCaptureContext.Provider value={value}>{children}</AudioCaptureContext.Provider>;
}

export function useAudioCapture(): AudioCapture {
  const ctx = useContext(AudioCaptureContext);
  if (!ctx) throw new Error('useAudioCapture must be used inside AudioCaptureProvider');
  return ctx;
}
