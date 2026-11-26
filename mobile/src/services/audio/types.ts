/** What the check-in and quick-log screens can ask of the microphone. */
export type ClipSource = 'buffer' | 'live' | 'recording' | 'placeholder';

export type Clip = {
  /** A complete WAV file, in memory only. Wipe it (fill(0)) after upload. */
  wav: Uint8Array;
  seconds: number;
  source: ClipSource;
};

export type MicPermission = 'granted' | 'denied' | 'undetermined' | 'unavailable';

export type AudioCapture = {
  /** False in the web preview: screens use generated demo audio there. */
  micSupported: boolean;
  permission: MicPermission;
  requestPermission: () => Promise<boolean>;
  /** Seconds currently held by the rolling buffer (0 when it is off). */
  bufferedSeconds: () => number;
  /** The most recent audio from the rolling buffer, or null if it holds less than `minSeconds`. */
  takeRecent: (maxSeconds: number, minSeconds?: number) => Clip | null;
  /** Records `seconds` of live audio (used when the rolling buffer is off). */
  recordLive: (seconds: number) => Promise<Clip | null>;
  /** Quick log: start / stop a recording of up to `maxSeconds`. */
  startRecording: (maxSeconds: number) => Promise<boolean>;
  stopRecording: () => Clip | null;
  cancelRecording: () => void;
  isRecording: boolean;
  /** Seconds recorded so far (updates about twice a second while recording). */
  recordingSeconds: number;
  /** True once the recording reached its maximum length. */
  recordingFull: boolean;
};
