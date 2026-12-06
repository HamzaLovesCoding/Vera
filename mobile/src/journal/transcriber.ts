/**
 * Speech to text on this phone (whisper.cpp through whisper.rn), so a Quick log recording never leaves it.
 *
 * The model (Whisper base.en, quantised, ~60 MB) is downloaded once, when the person turns this on in
 * Settings, and kept in the app's documents folder. It's the same model family the ML service uses, so
 * transcripts read the same either way. The recording itself never touches the disk: whisper.rn takes the
 * raw 16 kHz samples straight from memory.
 */
import { Directory, File, Paths } from 'expo-file-system';
// whisper.rn's exports map has no root entry, only "./*", so the bare package name doesn't resolve for TypeScript.
import { initWhisper, type WhisperContext } from 'whisper.rn/index';
import { create } from 'zustand';

const MODEL_NAME = 'ggml-base.en-q5_1.bin';
const MODEL_URL = `https://huggingface.co/ggerganov/whisper.cpp/resolve/main/${MODEL_NAME}`;
// Checked before the file is ever loaded, so a cut-off or altered download is thrown away instead.
const MODEL_BYTES = 59721011;
const MODEL_MD5 = '55309cc6613788f07ac7988985210734';
const WAV_HEADER_BYTES = 44;

export type ModelStatus = 'checking' | 'missing' | 'downloading' | 'ready' | 'failed';

export const useTranscriber = create<{ status: ModelStatus; progress: number }>(() => ({
  status: 'checking',
  progress: 0,
}));

const dir = () => new Directory(Paths.document, 'whisper');
const modelFile = () => new File(dir(), MODEL_NAME);
let context: Promise<WhisperContext> | null = null;

function intact(f: File, checkHash: boolean): boolean {
  if (!f.exists) return false;
  const info = f.info({ md5: checkHash });
  return info.size === MODEL_BYTES && (!checkHash || info.md5 === MODEL_MD5);
}

/** Looks for an already-downloaded model. Called once at startup and by the settings screen. */
export function refreshModelStatus(): void {
  const { status } = useTranscriber.getState();
  if (status === 'downloading') return;
  try {
    // Size only: hashing 60 MB would stall startup, and only a file that passed the hash is ever moved here.
    useTranscriber.setState({ status: intact(modelFile(), false) ? 'ready' : 'missing' });
  } catch {
    useTranscriber.setState({ status: 'missing' });
  }
}

export function onDeviceReady(): boolean {
  return useTranscriber.getState().status === 'ready';
}

export async function downloadModel(): Promise<void> {
  if (useTranscriber.getState().status === 'downloading') return;
  useTranscriber.setState({ status: 'downloading', progress: 0 });
  const part = new File(dir(), `${MODEL_NAME}.part`);
  try {
    dir().create({ intermediates: true, idempotent: true });
    if (part.exists) part.delete();
    const task = File.createDownloadTask(MODEL_URL, part, {
      onProgress: ({ bytesWritten }) => useTranscriber.setState({ progress: Math.min(1, bytesWritten / MODEL_BYTES) }),
    });
    await task.downloadAsync();
    if (!intact(part, true)) throw new Error('model check failed');
    const final = modelFile();
    if (final.exists) final.delete();
    part.move(final);
    useTranscriber.setState({ status: 'ready', progress: 1 });
  } catch {
    try {
      if (part.exists) part.delete();
    } catch {
      // Nothing more to clean up.
    }
    useTranscriber.setState({ status: 'failed', progress: 0 });
  }
}

export async function deleteModel(): Promise<void> {
  const c = context;
  context = null;
  if (c) await (await c).release().catch(() => undefined);
  const f = modelFile();
  if (f.exists) f.delete();
  useTranscriber.setState({ status: 'missing', progress: 0 });
}

/** The WAV from audioBuffer.stopCapture(): 16 kHz mono int16 after a 44-byte header. Throws if it fails. */
export async function transcribeOnDevice(wav: Uint8Array): Promise<string> {
  const loading = context ?? initWhisper({ filePath: modelFile().uri });
  if (!context) {
    context = loading;
    loading.catch(() => {
      context = null; // try loading again next time
    });
  }
  const whisper = await loading;
  // A copy, so whisper.rn gets an ArrayBuffer holding only the samples.
  const pcm = wav.slice(WAV_HEADER_BYTES).buffer;
  const { promise } = whisper.transcribeData(pcm, { language: 'en' });
  const { result } = await promise;
  // whisper.cpp writes sounds it can't put into words as tags like [BLANK_AUDIO] or (music); they aren't the person's words.
  return result
    .replace(/\[[^\]]*\]|\([^)]*\)/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
