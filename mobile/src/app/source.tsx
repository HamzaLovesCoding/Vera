/**
 * Sound source (hold the badge for 2 seconds): where did that sound come from?
 *
 * One question, one answer. No distress rating, photo or breathing, and nothing is saved. It uses the badge's last
 * 15 s when a badge is connected, else the phone's rolling buffer (both grabbed at the press), else it listens for
 * the next 15 s. The sound only ever exists in memory.
 */
import { requestRecordingPermissionsAsync } from 'expo-audio';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';

import { api } from '../api/client';
import type { AnalyzeOut } from '../api/types';
import { handleGesture, takePressBadgeMedia, takePressSnapshot } from '../badge/actions';
import { isNoisy, startCapture, stopCapture } from '../capture/audioBuffer';
import { S } from '../copy/strings';
import { b64Standard } from '../crypto/e2e';
import { vibrate } from '../feedback/haptics';
import { type SpeakResult, speakIfEnabled, stopSpeaking } from '../feedback/speech';
import { usePrefs } from '../store/prefs';
import { Body, Button, Mark, Screen, Title } from '../ui/components';
import { AudioResults, type AudioState, hapticFor, spokenSummary } from '../ui/SoundResult';

export default function SoundSource() {
  const seconds = usePrefs((p) => p.shortCapture) ? 5 : 15;
  const [audio, setAudio] = useState<AudioState>({ kind: 'checking' });
  const [fromBadge, setFromBadge] = useState(false);
  const [spoken, setSpoken] = useState<SpeakResult>('off');
  const focused = useRef(false);
  useFocusEffect(
    useCallback(() => {
      focused.current = true;
      return () => {
        focused.current = false;
        stopSpeaking();
      };
    }, []),
  );

  useEffect(() => {
    const owner = Symbol('source');
    let t: ReturnType<typeof setInterval> | undefined;
    let cancelled = false;
    void (async () => {
      // A strict-mode cleanup can run before the effect is mounted again. Consume the press only once.
      await Promise.resolve();
      if (cancelled) return;
      const snapshot = takePressSnapshot();
      const media = await takePressBadgeMedia();
      if (cancelled) return;
      setFromBadge(!!media?.wav);
      const wav = media?.wav ?? snapshot;
      if (wav) return void check(wav);
      const perm = await requestRecordingPermissionsAsync().catch(() => null);
      if (cancelled) return;
      if (!perm?.granted || !startCapture(owner)) return setAudio({ kind: 'no_mic' });
      let left = seconds;
      setAudio({ kind: 'listening', secondsLeft: left });
      t = setInterval(() => {
        left -= 1;
        if (left > 0) return setAudio({ kind: 'listening', secondsLeft: left });
        clearInterval(t);
        const heard = stopCapture(owner);
        if (heard) void check(heard);
        else setAudio({ kind: 'no_mic' });
      }, 1000);
    })();

    async function check(wav: Uint8Array) {
      setAudio({ kind: 'checking' });
      const noisy = isNoisy(wav);
      const r = await api
        .post<AnalyzeOut>('/checkins/analyze', { audio_b64: b64Standard(wav), audio_mime: 'audio/wav' }, { mock: 'audio' })
        .catch(() => null);
      if (cancelled) return;
      setAudio({ kind: 'done', audio: r?.audio ?? null, context: r?.context ?? null, unavailable: r?.unavailable ?? ['audio'], noisy });
      if (!focused.current) return;
      void vibrate(hapticFor(r?.audio ?? null, r?.context ?? null));
      if (r) void speakIfEnabled(spokenSummary(r.audio, r.context)).then(setSpoken);
    }

    return () => {
      cancelled = true;
      if (t) clearInterval(t);
      stopCapture(owner);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const found = audio.kind === 'done' ? audio.audio : null;
  const personOrTv = !!found?.speech_detected && !found.own_voice && ['person_nearby', 'tv'].includes(found.source_label);
  return (
    <Screen>
      <Mark />
      <Title center>{headline(audio)}</Title>
      <AudioResults state={audio} fromBadge={fromBadge} />
      {personOrTv ? <Body muted>{S.source.personOrTv}</Body> : null}
      {spoken === 'no_earbuds' ? <Body muted>{S.checkin.notReadAloud}</Body> : null}
      <Body muted>{S.source.notSaved}</Body>
      <Button label={S.done} onPress={() => router.dismissTo('/home')} />
      <Button variant="secondary" label={S.source.checkIn} onPress={() => handleGesture('single', '/source')} />
    </Screen>
  );
}

function headline(state: AudioState): string {
  if (state.kind === 'listening') return S.source.listening;
  if (state.kind === 'checking') return S.source.checking;
  if (state.kind === 'no_mic' || !state.audio) return S.source.unavailable;
  if (!state.audio.speech_detected) return S.source.none;
  if (state.audio.own_voice) return S.source.own;
  // The same rule as the 3-pulse vibration, without the words' meaning: this screen is only about the source.
  return hapticFor(state.audio, null) === 'unclear' ? S.source.unsure : S.source.likely(S.sources[state.audio.source_label] ?? S.sources.unknown);
}
