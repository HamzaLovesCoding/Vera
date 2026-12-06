/**
 * Check-in (single press).
 *
 * 1. Audio: the last 15 s from the rolling buffer (grabbed at the press), or
 *    if that's off, listen for the next 15 s. Sent to the server straight away.
 * 2. Distress rating before, while the audio is being checked.
 * 3. One photo (optional), sent on its own.
 * 4. Results in plain language + vibration pattern (+ earbud audio if on).
 * 5. Optional 5-4-3-2-1 grounding, distress rating after, save.
 *
 * Audio and photo only exist in memory; the camera's temporary file is
 * deleted the moment it has been read.
 */
import { requestRecordingPermissionsAsync } from 'expo-audio';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { File } from 'expo-file-system';
import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';

import { api } from '../api/client';
import type { AnalyzeOut, AudioResult, ContextResult, VisionResult } from '../api/types';
import { takePressSnapshot } from '../badge/actions';
import { startCapture, stopCapture, useAudio } from '../capture/audioBuffer';
import { S } from '../copy/strings';
import { b64Standard } from '../crypto/e2e';
import { encryptForSave } from '../crypto/keys';
import { HapticPattern, vibrate } from '../feedback/haptics';
import { type SpeakResult, speakIfEnabled, stopSpeaking } from '../feedback/speech';
import { usePrefs } from '../store/prefs';
import { Body, Button, Card, DistressScale, Pill, Screen, Mark, Spinner, styles, Title, ToggleRow } from '../ui/components';
import { Grounding } from '../ui/Grounding';
import { VeraMark } from '../ui/Logo';
import { font, space } from '../ui/theme';

const LOW_CONFIDENCE = 0.5;
// 1x1 grey JPEG, only sent when "placeholder photo" is on in Demo tools (simulators have no camera).
const PLACEHOLDER_JPEG =
  '/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=';

type Phase = 'before' | 'photo' | 'results' | 'grounding' | 'after' | 'done';
type AudioState =
  | { kind: 'listening'; secondsLeft: number }
  | { kind: 'checking' }
  | { kind: 'done'; audio: AudioResult | null; context: ContextResult | null; unavailable: string[] }
  | { kind: 'no_mic' };
type VisionState = { kind: 'none' } | { kind: 'checking' } | { kind: 'done'; vision: VisionResult | null };

export default function CheckIn() {
  const prefs = usePrefs();
  const [phase, setPhase] = useState<Phase>('before');
  const [before, setBefore] = useState<number | null>(null);
  const [after, setAfter] = useState<number | null>(null);
  const [audio, setAudio] = useState<AudioState>({ kind: 'checking' });
  const [vision, setVision] = useState<VisionState>({ kind: 'none' });
  const [groundingDone, setGroundingDone] = useState(false);
  const [spoken, setSpoken] = useState<SpeakResult>('off');
  const [saveWords, setSaveWords] = useState(false);
  const [saving, setSaving] = useState(false);
  const started = useRef(false);

  // ---- audio: starts the moment the screen opens --------------------------
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const snapshot = takePressSnapshot();
    if (snapshot) {
      void analyzeAudio(snapshot);
      return;
    }
    const seconds = prefs.shortCapture ? 5 : 15;
    let t: ReturnType<typeof setInterval> | undefined;
    let cancelled = false;
    void (async () => {
      // Ask first: if the permission dialog opened mid-countdown it would eat the listening window.
      const perm = await requestRecordingPermissionsAsync();
      if (cancelled) return;
      if (!perm.granted) {
        setAudio({ kind: 'no_mic' });
        return;
      }
      startCapture();
      setAudio({ kind: 'listening', secondsLeft: seconds });
      let left = seconds;
      t = setInterval(() => {
        left -= 1;
        if (left > 0) {
          setAudio({ kind: 'listening', secondsLeft: left });
          return;
        }
        clearInterval(t);
        const wav = stopCapture();
        if (wav) void analyzeAudio(wav);
        else setAudio({ kind: 'no_mic' });
      }, 1000);
    })();
    return () => {
      cancelled = true;
      if (t) clearInterval(t);
      if (useAudio.getState().captureActive) stopCapture();
      stopSpeaking();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function analyzeAudio(wav: Uint8Array) {
    setAudio({ kind: 'checking' });
    try {
      const r = await api.post<AnalyzeOut>(
        '/checkins/analyze',
        { audio_b64: b64Standard(wav), audio_mime: 'audio/wav' },
        { mock: 'audio' },
      );
      setAudio({ kind: 'done', audio: r.audio, context: r.context, unavailable: r.unavailable });
      void vibrate(hapticFor(r.audio, r.context));
      void speakIfEnabled(spokenSummary(r.audio, r.context)).then(setSpoken);
    } catch {
      setAudio({ kind: 'done', audio: null, context: null, unavailable: ['audio'] });
      void vibrate('unclear');
    }
  }

  async function analyzeImage(b64: string) {
    setVision({ kind: 'checking' });
    try {
      const r = await api.post<AnalyzeOut>('/checkins/analyze', { image_b64: b64, image_mime: 'image/jpeg' }, { mockVision: true });
      setVision({ kind: 'done', vision: r.vision });
    } catch {
      setVision({ kind: 'done', vision: null });
    }
  }

  async function finish() {
    setSaving(true);
    const a = audio.kind === 'done' ? audio : null;
    const v = vision.kind === 'done' ? vision.vision : null;
    try {
      await api.post('/checkins', {
        distress_before: before,
        distress_after: after,
        speech_detected: a?.audio?.speech_detected ?? null,
        source_label: a?.audio?.source_label ?? null,
        own_voice: a?.audio?.own_voice ?? null,
        threat: a?.context?.threat ?? null,
        vision_confident: v ? v.confidence >= LOW_CONFIDENCE && v.models_agree : null,
        grounding_completed: groundingDone,
        transcript: saveWords && a?.audio?.transcript ? encryptForSave(a.audio.transcript, 'checkin') : null,
      });
    } catch {
      // A failed save shouldn't block someone who is mid-distress; they still saw the results.
    }
    setSaving(false);
    setPhase('done');
  }

  // ---- render -------------------------------------------------------------
  if (phase === 'before') {
    return (
      <Screen>
        <Mark />
        <Title center>{S.distress.before}</Title>
        <DistressScale
          value={before}
          onChange={(n) => {
            setBefore(n);
            setPhase('photo');
          }}
        />
        <Button variant="quiet" label={S.skip} onPress={() => setPhase('photo')} />
        {/* Below the scale so the rows don't move under the user's finger when the status clears. */}
        <AudioStatusLine state={audio} />
      </Screen>
    );
  }

  if (phase === 'photo') {
    return (
      <PhotoStep
        simulatedPhoto={prefs.simulatedPhoto}
        onPhoto={(b64) => {
          void analyzeImage(b64);
          setPhase('results');
        }}
        onSkip={() => setPhase('results')}
      />
    );
  }

  if (phase === 'grounding') {
    const objs =
      vision.kind === 'done' && vision.vision && vision.vision.confidence >= LOW_CONFIDENCE
        ? vision.vision.objects.filter((o) => o.confidence >= 0.6 && o.label !== 'person').map((o) => o.label)
        : [];
    return (
      <Screen>
        <Grounding
          objects={objs}
          onDone={() => {
            setGroundingDone(true);
            setPhase('after');
          }}
        />
      </Screen>
    );
  }

  if (phase === 'after') {
    const words = audio.kind === 'done' ? audio.audio?.transcript : '';
    return (
      <Screen>
        <Mark />
        <Title center>{S.distress.after}</Title>
        <DistressScale value={after} onChange={setAfter} />
        {words ? (
          <ToggleRow label={S.checkin.saveTranscript} detail={S.checkin.saveTranscriptDetail} value={saveWords} onChange={setSaveWords} />
        ) : null}
        <Button label={S.checkin.finish} onPress={finish} busy={saving} />
      </Screen>
    );
  }

  if (phase === 'done') {
    return (
      <Screen style={{ justifyContent: 'center' }}>
        <View style={{ alignItems: 'center', marginBottom: space.md }}>
          <VeraMark size={168} animated />
        </View>
        <Title center>{S.checkin.saved}</Title>
        <Button label={S.done} onPress={() => router.replace('/home')} />
      </Screen>
    );
  }

  // results
  return (
    <Screen>
      <Mark />
        <Title center>{S.checkin.resultsTitle}</Title>
      <AudioResults state={audio} />
      {spoken === 'no_earbuds' ? <Body muted>{S.checkin.notReadAloud}</Body> : null}
      <VisionResults state={vision} />
      <View style={{ gap: space.sm, marginTop: space.sm }}>
        <Button label={S.checkin.groundingOffer} onPress={() => setPhase('grounding')} />
        <Button variant="secondary" label={S.checkin.groundingSkip} onPress={() => setPhase('after')} />
      </View>
    </Screen>
  );
}

// ---- pieces ---------------------------------------------------------------

function AudioStatusLine({ state }: { state: AudioState }) {
  if (state.kind === 'listening')
    return (
      <Card tone="primarySoft">
        <Body>{S.checkin.listeningNow(state.secondsLeft)}</Body>
        <Body muted>{S.checkin.listeningNowDetail}</Body>
      </Card>
    );
  if (state.kind === 'checking')
    return (
      <Card tone="primarySoft">
        <Body>{S.checkin.gotAudio}</Body>
      </Card>
    );
  return null;
}

function PhotoStep({
  simulatedPhoto,
  onPhoto,
  onSkip,
}: {
  simulatedPhoto: boolean;
  onPhoto: (b64: string) => void;
  onSkip: () => void;
}) {
  const [perm, requestPerm] = useCameraPermissions();
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const cam = useRef<CameraView>(null);

  useEffect(() => {
    if (perm && !perm.granted && perm.canAskAgain) void requestPerm();
  }, [perm, requestPerm]);

  async function take() {
    setBusy(true);
    try {
      const pic = await cam.current?.takePictureAsync({ base64: true, quality: 0.4, shutterSound: false });
      if (pic?.uri) {
        try {
          new File(pic.uri).delete(); // never keep the photo on disk
        } catch {}
      }
      if (pic?.base64) return onPhoto(pic.base64);
      throw new Error('no photo');
    } catch {
      if (simulatedPhoto) return onPhoto(PLACEHOLDER_JPEG);
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  const unavailable = failed || (perm && !perm.granted && !perm.canAskAgain);
  return (
    <Screen>
      <Mark />
        <Title center>{S.checkin.photoTitle}</Title>
      <Body muted center>{S.checkin.photoBody}</Body>
      {unavailable ? (
        <Card tone="sand">
          <Body>{S.checkin.noCamera}</Body>
        </Card>
      ) : perm?.granted ? (
        <View style={{ height: 320, borderRadius: 22, overflow: 'hidden' }}>
          <CameraView ref={cam} style={{ flex: 1 }} facing="back" animateShutter={false} onMountError={() => setFailed(true)} />
        </View>
      ) : null}
      {!unavailable ? <Button label={S.checkin.takePhoto} onPress={take} busy={busy} disabled={!perm?.granted && !simulatedPhoto} /> : null}
      {unavailable && simulatedPhoto ? <Button label={S.checkin.takePhoto} onPress={() => onPhoto(PLACEHOLDER_JPEG)} /> : null}
      <Button variant="secondary" label={S.checkin.skipPhoto} onPress={onSkip} />
    </Screen>
  );
}

function AudioResults({ state }: { state: AudioState }) {
  if (state.kind === 'listening' || state.kind === 'checking') {
    return (
      <Card icon="ear-outline" title={S.checkin.audioHeading}>
        {state.kind === 'listening' ? <Body>{S.checkin.listeningNow(state.secondsLeft)}</Body> : <Spinner label={S.checkin.checking} />}
      </Card>
    );
  }
  if (state.kind === 'no_mic') {
    return (
      <Card tone="sand" icon="ear-outline" title={S.checkin.audioHeading}>
        <Body>{S.checkin.micUnavailable}</Body>
      </Card>
    );
  }
  const { audio, context, unavailable } = state;
  if (!audio) {
    return (
      <Card tone="sand" icon="ear-outline" title={S.checkin.audioHeading}>
        <Body>{S.checkin.audioUnavailable}</Body>
      </Card>
    );
  }
  if (!audio.speech_detected) {
    return (
      <Card tone="sage" icon="ear-outline" title={S.checkin.audioHeading}>
        <Body>{S.checkin.noSpeech}</Body>
      </Card>
    );
  }
  const unsure = audio.confidence < LOW_CONFIDENCE || audio.source_label === 'unknown';
  return (
    <>
      <Card tone={unsure ? 'sand' : 'surface'} icon="ear-outline" title={S.checkin.audioHeading}>
        <Body>{audio.own_voice ? S.checkin.ownVoice : S.checkin.speech}</Body>
        {!audio.own_voice ? (
          <Body>
            <Text style={{ fontFamily: font.bold }}>{S.checkin.likelySource}: </Text>
            {S.sources[audio.source_label] ?? S.sources.unknown}
          </Body>
        ) : null}
        {unsure ? <Body muted>{S.checkin.audioUnsure}</Body> : null}
        <Body muted>{S.checkin.exactWords}</Body>
        <Text style={styles.quote} accessibilityLabel={`${S.checkin.exactWords}: ${audio.transcript}`}>
          “{audio.transcript}”
        </Text>
      </Card>
      {!audio.own_voice ? <ContextResults context={context} unavailable={unavailable.includes('context')} /> : null}
    </>
  );
}

function ContextResults({ context, unavailable }: { context: ContextResult | null; unavailable: boolean }) {
  if (!context) {
    return unavailable ? (
      <Card tone="sand">
        <Body>{S.checkin.contextUnavailable}</Body>
      </Card>
    ) : null;
  }
  const threatLine =
    context.threat === 'none' ? S.checkin.threatNone : context.threat === 'unclear' ? S.checkin.threatUnclear : S.checkin.threatPossible;
  const directed =
    context.directed_at_user === 'yes' ? S.checkin.directedYes : context.directed_at_user === 'no' ? S.checkin.directedNo : S.checkin.directedUnclear;
  return (
    <Card tone={context.threat === 'none' ? 'sage' : 'sand'} icon="chatbubble-ellipses-outline" title={S.checkin.contextHeading}>
      <Body>{context.neutral_reading}</Body>
      <Body muted>{directed}</Body>
      <Body style={{ fontFamily: font.semibold }}>{threatLine}</Body>
      {context.threat === 'possible' ? <Body muted>{S.checkin.possibleSupport}</Body> : null}
    </Card>
  );
}

function VisionResults({ state }: { state: VisionState }) {
  if (state.kind === 'none')
    return (
      <Card icon="eye-outline" title={S.checkin.visionHeading}>
        <Body muted>{S.checkin.noPhoto}</Body>
      </Card>
    );
  if (state.kind === 'checking')
    return (
      <Card icon="eye-outline" title={S.checkin.visionHeading}>
        <Spinner label={S.checkin.checking} />
      </Card>
    );
  const v = state.vision;
  if (!v)
    return (
      <Card tone="sand" icon="eye-outline" title={S.checkin.visionHeading}>
        <Body>{S.checkin.visionUnavailable}</Body>
      </Card>
    );
  const unsure = v.confidence < LOW_CONFIDENCE || !v.models_agree;
  return (
    <Card tone={unsure ? 'sand' : 'surface'} icon="eye-outline" title={S.checkin.visionHeading}>
      {unsure ? (
        <>
          <Pill label={S.checkin.visionUnsure} />
          <Body muted>{S.checkin.visionUnsureDetail}</Body>
        </>
      ) : null}
      <Body>{v.description}</Body>
      {v.objects.length ? (
        <Body muted>{`${S.checkin.visionSeen}: ${v.objects.map((o) => o.label).join(', ')}`}</Body>
      ) : null}
    </Card>
  );
}

function hapticFor(a: AudioResult | null, c: ContextResult | null): HapticPattern {
  if (!a) return 'unclear';
  if (!a.speech_detected) return 'quiet';
  if (a.confidence < LOW_CONFIDENCE || a.source_label === 'unknown' || c?.threat === 'unclear') return 'unclear';
  return 'identified';
}

function spokenSummary(a: AudioResult | null, c: ContextResult | null): string {
  if (!a) return S.checkin.audioUnavailable;
  if (!a.speech_detected) return S.checkin.noSpeech;
  if (a.own_voice) return S.checkin.ownVoice;
  const src = S.sources[a.source_label] ?? S.sources.unknown;
  return `${S.checkin.speech} ${S.checkin.likelySource}: ${src}. ${c?.neutral_reading ?? ''}`;
}
