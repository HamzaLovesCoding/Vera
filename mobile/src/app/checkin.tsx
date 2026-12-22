/**
 * Check-in (single press).
 *
 * 1. Audio: the badge's last 15 s when a badge is connected, else the phone's
 *    rolling buffer (both grabbed at the press), else listen for the next 15 s.
 *    Sent to the server straight away.
 * 2. Distress rating before, while the audio is being checked.
 * 3. One photo (optional), sent on its own. Skipped when the badge took one.
 * 4. Results in plain language + vibration pattern (+ earbud audio if on).
 * 5. Slow breathing. It starts by itself unless the words picked up may be
 *    threatening: then the support screen opens first and breathing waits for a tap.
 * 6. One coping idea from the coach, or the grounding offer if the coach has
 *    nothing or is unreachable.
 * 7. "Did that help?" if the idea was tried.
 * 8. Distress rating after, save. Every step from 5 on can be skipped.
 *
 * Audio and photo only exist in memory; the camera's temporary file is
 * deleted the moment it has been read.
 */
import { requestRecordingPermissionsAsync } from 'expo-audio';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { File } from 'expo-file-system';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';

import { api } from '../api/client';
import type {
  AnalyzeOut,
  AudioResult,
  ContextResult,
  CopingRating,
  CopingStrategy,
  CopingSuggestion,
  VisionResult,
} from '../api/types';
import { takePressBadgeMedia, takePressSnapshot } from '../badge/actions';
import { isNoisy, startCapture, stopCapture } from '../capture/audioBuffer';
import { S } from '../copy/strings';
import { b64Standard } from '../crypto/e2e';
import { encryptForSave } from '../crypto/keys';
import { HapticPattern, vibrate } from '../feedback/haptics';
import { type SpeakResult, speakIfEnabled, stopSpeaking } from '../feedback/speech';
import { usePrefs } from '../store/prefs';
import { Breathing, DEFAULT_BREATHING } from '../ui/Breathing';
import { Body, Button, Card, Choice, DistressScale, Pill, Screen, Mark, Spinner, styles, Title, ToggleRow } from '../ui/components';
import { CopingCard } from '../ui/CopingCard';
import { Grounding } from '../ui/Grounding';
import { VeraMark } from '../ui/Logo';
import { font, space } from '../ui/theme';

const LOW_CONFIDENCE = 0.5;
// 1x1 grey JPEG, only sent when "placeholder photo" is on in Demo tools (simulators have no camera).
const PLACEHOLDER_JPEG =
  '/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=';

type Phase = 'before' | 'photo' | 'results' | 'breathing' | 'idea' | 'grounding' | 'idea_breathing' | 'helped' | 'after' | 'done' | 'saveFailed';
type AudioState =
  | { kind: 'listening'; secondsLeft: number }
  | { kind: 'checking' }
  | { kind: 'done'; audio: AudioResult | null; context: ContextResult | null; unavailable: string[]; noisy: boolean | null }
  | { kind: 'no_mic' };
type VisionState = { kind: 'none' } | { kind: 'checking' } | { kind: 'done'; vision: VisionResult | null };
/** s is null when the coach is unreachable; s.strategy is null when nothing approved fits right now. */
type CopingState = { kind: 'waiting' } | { kind: 'done'; s: CopingSuggestion | null; hour: number };
// Strategies with their own step; the rest are done in the moment.
const STEP_FOR: Partial<Record<CopingStrategy, Phase>> = { breathe_more: 'idea_breathing', grounding: 'grounding' };

export default function CheckIn() {
  const prefs = usePrefs();
  const [phase, setPhase] = useState<Phase>('before');
  const [before, setBefore] = useState<number | null>(null);
  const [after, setAfter] = useState<number | null>(null);
  const [audio, setAudio] = useState<AudioState>({ kind: 'checking' });
  const [vision, setVision] = useState<VisionState>({ kind: 'none' });
  const [groundingDone, setGroundingDone] = useState(false);
  const [breathingDone, setBreathingDone] = useState(false);
  const [autoBreathe, setAutoBreathe] = useState(false);
  const [coping, setCoping] = useState<CopingState>({ kind: 'waiting' });
  const [tried, setTried] = useState(false);
  const [rating, setRating] = useState<CopingRating | null>(null);
  const [fromBadge, setFromBadge] = useState({ sound: false, photo: false });
  // 'pending' while the badge is fetching a photo it was asked for; the phone's photo step is skipped then.
  const badgePhoto = useRef<'pending' | 'yes' | 'no'>('no');
  const askedCoach = useRef(false);
  const supportShown = useRef(false);
  const [spoken, setSpoken] = useState<SpeakResult>('off');
  const [saveWords, setSaveWords] = useState(false);
  const [saving, setSaving] = useState(false);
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

  // ---- audio: starts the moment the screen opens --------------------------
  useEffect(() => {
    const owner = Symbol('checkin');
    const seconds = prefs.shortCapture ? 5 : 15;
    let t: ReturnType<typeof setInterval> | undefined;
    let cancelled = false;
    void (async () => {
      // A strict-mode cleanup can run before the effect is mounted again. Consume the press only once.
      await Promise.resolve();
      if (cancelled) return;
      const snapshot = takePressSnapshot();
      const badge = takePressBadgeMedia();
      if (badge && prefs.badgePhoto) badgePhoto.current = 'pending';
      const media = badge ? await badge : null;
      if (cancelled) return;
      badgePhoto.current = media?.jpegB64 ? 'yes' : 'no';
      setFromBadge({ sound: !!media?.wav, photo: !!media?.jpegB64 });
      if (media?.jpegB64) void analyzeImage(media.jpegB64);
      const wav = media?.wav ?? snapshot;
      if (wav) {
        void analyzeAudio(wav);
        return;
      }
      // Ask first: if the permission dialog opened mid-countdown it would eat the listening window.
      const perm = await requestRecordingPermissionsAsync().catch(() => null);
      if (cancelled) return;
      if (!perm?.granted || !startCapture(owner)) {
        setAudio({ kind: 'no_mic' });
        return;
      }
      setAudio({ kind: 'listening', secondsLeft: seconds });
      let left = seconds;
      t = setInterval(() => {
        left -= 1;
        if (left > 0) {
          setAudio({ kind: 'listening', secondsLeft: left });
          return;
        }
        clearInterval(t);
        const wav = stopCapture(owner);
        if (wav) void analyzeAudio(wav);
        else setAudio({ kind: 'no_mic' });
      }, 1000);
    })();
    return () => {
      cancelled = true;
      if (t) clearInterval(t);
      stopCapture(owner);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---- coping idea: once the results are in, so it can use what was picked up ----
  useEffect(() => {
    const audioReady = audio.kind === 'done' || audio.kind === 'no_mic';
    if (askedCoach.current || phase !== 'results' || !audioReady || vision.kind === 'checking') return;
    askedCoach.current = true;
    const hour = new Date().getHours();
    api
      .post<CopingSuggestion>('/coping/suggest', { hour, ...copingContext(audio, vision) })
      .then((s) => setCoping({ kind: 'done', s, hour }))
      .catch(() => setCoping({ kind: 'done', s: null, hour }));
  }, [phase, audio, vision]);

  // ---- possible threat: support options before breathing, even if the result lands late ----
  useEffect(() => {
    if (supportShown.current || phase !== 'breathing') return;
    if (audio.kind !== 'done' || audio.context?.threat !== 'possible') return;
    supportShown.current = true;
    router.push('/support');
  }, [phase, audio]);

  async function analyzeAudio(wav: Uint8Array) {
    setAudio({ kind: 'checking' });
    const noisy = isNoisy(wav);
    try {
      const r = await api.post<AnalyzeOut>(
        '/checkins/analyze',
        { audio_b64: b64Standard(wav), audio_mime: 'audio/wav' },
        { mock: 'audio' },
      );
      setAudio({ kind: 'done', audio: r.audio, context: r.context, unavailable: r.unavailable, noisy });
      if (!focused.current) return;
      void vibrate(hapticFor(r.audio, r.context));
      void speakIfEnabled(spokenSummary(r.audio, r.context)).then(setSpoken);
    } catch {
      setAudio({ kind: 'done', audio: null, context: null, unavailable: ['audio'], noisy });
      if (focused.current) void vibrate('unclear');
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
    const c = coping.kind === 'done' ? coping : null;
    const idea = c?.s;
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
        breathing_completed: breathingDone,
        coping:
          c && idea?.strategy
            ? { strategy: idea.strategy, x: idea.x, propensity: idea.propensity, hour: c.hour, tried, rating: tried ? rating : null }
            : null,
        transcript: saveWords && a?.audio?.transcript ? encryptForSave(a.audio.transcript, 'checkin') : null,
      }, { timeoutMs: 15000 });
      setPhase('done');
    } catch {
      // A timeout can mean the server saved it but the response never arrived.
      setPhase('saveFailed');
    } finally {
      setSaving(false);
    }
  }

  function afterBefore(): Phase {
    return badgePhoto.current === 'no' ? 'photo' : 'results';
  }

  function tryIdea(strategy: CopingStrategy) {
    setTried(true);
    setPhase(STEP_FOR[strategy] ?? 'helped');
  }

  /** Breathing only starts by itself once the sound check is in and its words don't seem threatening. */
  function leaveResults() {
    const settled = audio.kind === 'done' || audio.kind === 'no_mic';
    const possibleThreat = audio.kind === 'done' && audio.context?.threat === 'possible';
    setAutoBreathe(settled && !possibleThreat);
    setPhase('breathing');
  }

  const plan = (coping.kind === 'done' && coping.s?.breathing) || DEFAULT_BREATHING;
  const suggestion = coping.kind === 'done' ? (coping.s?.strategy ?? null) : null;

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
            setPhase(afterBefore());
          }}
        />
        <Button variant="quiet" label={S.skip} onPress={() => setPhase(afterBefore())} />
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
      vision.kind === 'done' && vision.vision?.models_agree && vision.vision.confidence >= LOW_CONFIDENCE
        ? vision.vision.objects.filter((o) => o.confidence >= 0.6 && o.label !== 'person').map((o) => o.label)
        : [];
    return (
      <Screen>
        <Grounding
          objects={objs}
          onDone={() => {
            setGroundingDone(true);
            setPhase(tried ? 'helped' : 'after');
          }}
        />
        <Button variant="quiet" label={S.skip} onPress={() => setPhase(tried ? 'helped' : 'after')} />
      </Screen>
    );
  }

  if (phase === 'breathing' || phase === 'idea_breathing') {
    return (
      <Screen>
        <Breathing
          key={phase}
          plan={plan}
          autoStart={phase === 'idea_breathing' || autoBreathe}
          onDone={(completed) => {
            if (completed) setBreathingDone(true);
            setPhase(phase === 'breathing' ? 'idea' : 'helped');
          }}
        />
      </Screen>
    );
  }

  if (phase === 'idea') {
    return (
      <Screen>
        <Mark />
        {suggestion ? (
          <CopingCard strategy={suggestion} onTry={() => tryIdea(suggestion)} onDismiss={() => setPhase('after')} />
        ) : coping.kind === 'done' ? (
          <>
            <Button label={S.checkin.groundingOffer} onPress={() => setPhase('grounding')} />
            <Button variant="secondary" label={S.checkin.groundingSkip} onPress={() => setPhase('after')} />
          </>
        ) : (
          <>
            <Spinner label={S.checkin.findingIdea} />
            <Button variant="secondary" label={S.skip} onPress={() => setPhase('after')} />
          </>
        )}
      </Screen>
    );
  }

  if (phase === 'helped') {
    // Ideas done in the moment stay on screen while the person tries them.
    const inMoment = suggestion && !STEP_FOR[suggestion] ? S.coping.strategies[suggestion] : null;
    return (
      <Screen>
        <Mark />
        {inMoment ? (
          <Card tone="lavender" icon="leaf-outline" title={inMoment.title}>
            <Body>{inMoment.body}</Body>
            <Body muted>{S.coping.takeYourTime}</Body>
          </Card>
        ) : null}
        <Title center>{S.checkin.helpedTitle}</Title>
        <Choice
          value={rating}
          onChange={(v) => {
            setRating(v as CopingRating);
            setPhase('after');
          }}
          options={[
            { value: 'helped', label: S.checkin.helped },
            { value: 'a_little', label: S.checkin.helpedALittle },
            { value: 'no', label: S.checkin.helpedNo },
          ]}
        />
        <Button variant="quiet" label={S.skip} onPress={() => setPhase('after')} />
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

  if (phase === 'done' || phase === 'saveFailed') {
    return (
      <Screen style={{ justifyContent: 'center' }}>
        <View style={{ alignItems: 'center', marginBottom: space.md }}>
          <VeraMark size={168} animated />
        </View>
        <Title center>{phase === 'done' ? S.checkin.saved : S.checkin.saveUnconfirmed}</Title>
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
      {fromBadge.sound ? <Body muted>{S.badge.soundFromBadge}</Body> : null}
      {spoken === 'no_earbuds' ? <Body muted>{S.checkin.notReadAloud}</Body> : null}
      <VisionResults state={vision} />
      {fromBadge.photo ? <Body muted>{S.badge.photoFromBadge}</Body> : null}
      <View style={{ gap: space.sm, marginTop: space.sm }}>
        <Button label={S.next} onPress={leaveResults} />
        <Button variant="quiet" label={S.checkin.toEnd} onPress={() => setPhase('after')} />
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

/**
 * What the check picked up, as the coach's context. Unknown stays null: the coach only says "no one else
 * was talking" when the mic positively heard no other speech AND the camera positively saw no one.
 */
function copingContext(
  audio: AudioState,
  vision: VisionState,
): { people_nearby: boolean | null; others_talking: boolean | null; noisy: boolean | null } {
  const a = audio.kind === 'done' ? audio.audio : null;
  const v = vision.kind === 'done' ? vision.vision : null;
  // Any speech that isn't the person's own counts, including a TV: better to never wrongly say "no one".
  const others_talking = a ? a.speech_detected && !a.own_voice : null;
  const personSeen = v ? v.objects.some((o) => o.label === 'person' && o.confidence >= 0.6) : null;
  const visionSure = !!v && v.confidence >= LOW_CONFIDENCE && v.models_agree;
  const people_nearby =
    personSeen || a?.source_label === 'person_nearby' ? true : visionSure && personSeen === false ? false : null;
  return { people_nearby, others_talking, noisy: audio.kind === 'done' ? audio.noisy : null };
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
