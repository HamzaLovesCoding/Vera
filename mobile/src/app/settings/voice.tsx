import { requestRecordingPermissionsAsync } from 'expo-audio';
import { useEffect, useRef, useState } from 'react';
import { Alert, Text } from 'react-native';

import { api, ApiError } from '../../api/client';
import type { VoiceStatus } from '../../api/types';
import { startCapture, stopCapture } from '../../capture/audioBuffer';
import { S } from '../../copy/strings';
import { b64Standard } from '../../crypto/e2e';
import { Body, Button, Card, Screen, Spinner, styles } from '../../ui/components';

// The ML service needs at least 8 s of speech; a few extra seconds covers pauses at the start.
const READ_SECONDS = 12;
// Below this the recording probably had noise or other voices in it (ECAPA window agreement). A guess
// until it's measured on real recordings: see docs/DECISIONS.md.
const LOW_CONSISTENCY = 0.5;

type State =
  | { kind: 'loading' }
  | { kind: 'unknown' }
  | { kind: 'idle'; enrolled: boolean; consistency?: number | null; note?: string }
  | { kind: 'reading'; left: number }
  | { kind: 'checking' };

/** Teach Vera my voice: about 12 s of reading aloud becomes a voiceprint, kept encrypted on Vera's server. */
export default function VoiceSettings() {
  const [state, setState] = useState<State>({ kind: 'loading' });
  const [owner] = useState(() => Symbol('voice'));
  const [reload, setReload] = useState(0);
  const mounted = useRef(false);
  const timer = useRef<ReturnType<typeof setInterval> | undefined>(undefined);

  useEffect(() => {
    mounted.current = true;
    let live = true;
    api
      .get<VoiceStatus>('/voice', { timeoutMs: 15000 })
      .then((v) => live && setState({ kind: 'idle', enrolled: v.enrolled }))
      .catch(() => live && setState({ kind: 'unknown' }));
    return () => {
      live = false;
      mounted.current = false;
      clearInterval(timer.current);
      stopCapture(owner);
    };
  }, [owner, reload]);

  async function start() {
    if (state.kind !== 'idle') return;
    const enrolled = state.enrolled;
    setState({ kind: 'checking' });
    const perm = await requestRecordingPermissionsAsync().catch(() => null);
    if (!mounted.current) return;
    if (!perm?.granted || !startCapture(owner)) {
      setState({ ...state, note: S.voice.noMic });
      return;
    }
    let left = READ_SECONDS;
    setState({ kind: 'reading', left });
    timer.current = setInterval(() => {
      left -= 1;
      if (left > 0) return setState({ kind: 'reading', left });
      clearInterval(timer.current);
      const wav = stopCapture(owner);
      void enroll(wav, enrolled);
    }, 1000);
  }

  async function enroll(wav: Uint8Array | null, enrolled: boolean) {
    if (!wav) {
      setState({ kind: 'idle', enrolled, note: S.voice.noMic });
      return;
    }
    setState({ kind: 'checking' });
    try {
      const r = await api.post<VoiceStatus>('/voice/enroll', { audio_b64: b64Standard(wav), audio_mime: 'audio/wav' }, { timeoutMs: 30000 });
      setState({ kind: 'idle', enrolled: r.enrolled, consistency: r.consistency });
    } catch (e) {
      const tooShort = e instanceof ApiError && e.status === 422;
      if (!enrolled && (!(e instanceof ApiError) || !e.status)) {
        setState({ kind: 'unknown' });
        return;
      }
      setState({ kind: 'idle', enrolled, note: tooShort ? S.voice.tooShort : S.voice.unavailable });
    }
  }

  function forget() {
    Alert.alert(S.voice.forgetConfirm, '', [
      { text: S.cancel, style: 'cancel' },
      {
        text: S.voice.forget,
        style: 'destructive',
        onPress: async () => {
          try {
            await api.del('/voice');
            setState({ kind: 'idle', enrolled: false, note: S.voice.forgotten });
          } catch {
            Alert.alert(S.networkError);
          }
        },
      },
    ]);
  }

  if (state.kind === 'loading')
    return (
      <Screen>
        <Spinner />
      </Screen>
    );

  if (state.kind === 'unknown')
    return (
      <Screen>
        <Body>{S.networkError}</Body>
        <Button label={S.retry} onPress={() => {
          setState({ kind: 'loading' });
          setReload((n) => n + 1);
        }} />
      </Screen>
    );

  return (
    <Screen>
      <Body muted>{S.voice.body}</Body>
      <Card tone="primarySoft">
        <Text style={[styles.quote, { backgroundColor: 'transparent', padding: 0 }]}>{S.voice.passage}</Text>
      </Card>
      {state.kind === 'reading' ? (
        <Card tone="sage">
          <Body>{S.voice.reading(state.left)}</Body>
        </Card>
      ) : state.kind === 'checking' ? (
        <Spinner label={S.voice.checking} />
      ) : (
        <>
          <Card tone={state.enrolled ? 'sage' : 'surface'}>
            <Body>{state.enrolled ? S.voice.enrolled : S.voice.notEnrolled}</Body>
            {state.enrolled && state.consistency != null && state.consistency < LOW_CONSISTENCY ? (
              <Body muted>{S.voice.lowConsistency}</Body>
            ) : null}
            {state.note ? <Body muted>{state.note}</Body> : null}
          </Card>
          <Button icon="mic-outline" label={state.enrolled ? S.voice.redo : S.voice.start} onPress={start} />
          {state.enrolled ? <Button variant="secondary" label={S.voice.forget} onPress={forget} /> : null}
        </>
      )}
      <Body muted>{S.voice.privacy}</Body>
    </Screen>
  );
}
