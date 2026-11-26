/**
 * Check-in (single press): distress before (optional) -> last 15 s of sound + one camera frame
 * -> POST /checkins/analyze (media discarded right after) -> calm results -> optional 5-4-3-2-1
 * grounding -> distress after (optional). The check-in is saved as soon as results arrive
 * (POST /checkins) and completed with PATCH /checkins/{id}.
 */
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Platform, StyleSheet, View } from 'react-native';

import type { MediaFile } from '../../api/client';
import { ApiError } from '../../api/client';
import type { AnalyzeResponse, CheckInSource } from '../../api/types';
import { useBadge, useBadgeInterceptor } from '../../badge/BadgeProvider';
import { CheckinCamera, useCameraAccess, type CameraHandle } from '../../checkin/CheckinCamera';
import { GroundingView } from '../../checkin/GroundingView';
import { buildCheckinBody, parseSource, spokenSummary } from '../../checkin/presentation';
import { ResultsView } from '../../checkin/ResultsView';
import { AppText } from '../../components/AppText';
import { Notice } from '../../components/Banners';
import { Button } from '../../components/Button';
import { DistressPicker } from '../../components/DistressPicker';
import { Screen } from '../../components/Screen';
import { CHECKIN_AUDIO_SECONDS, DEMO_TOOLS } from '../../config';
import { useAudioCapture } from '../../services/audio/AudioCaptureProvider';
import { wipe } from '../../services/audio/pcm';
import { placeholderWav } from '../../services/audio/placeholder';
import { speakIfAllowed, stopSpeaking } from '../../services/speech';
import { useDevice } from '../../state/device';
import { useSession } from '../../state/session';
import { S } from '../../strings';
import { colors, space } from '../../theme';

type Step = 'before' | 'capture' | 'results' | 'grounding' | 'after' | 'done';
type AudioPlan = 'buffer' | 'live' | 'demo' | 'none';

const LIVE_SECONDS = 5;

export default function CheckIn() {
  const router = useRouter();
  const params = useLocalSearchParams<{ source?: string }>();
  const source: CheckInSource = parseSource(params.source);
  const { api, settings, encryptJournalText } = useSession();
  const { prefs } = useDevice();
  const { feedback } = useBadge();
  const audio = useAudioCapture();
  const cameraAccess = useCameraAccess();

  const startedAt = useRef(new Date());
  const camera = useRef<CameraHandle>(null);
  const [step, setStep] = useState<Step>('before');
  const [distressBefore, setDistressBefore] = useState<number | null>(null);
  const [distressAfter, setDistressAfter] = useState<number | null>(null);
  const [audioPlan, setAudioPlan] = useState<AudioPlan>('buffer');
  const [useCamera, setUseCamera] = useState(false);
  const [analysis, setAnalysis] = useState<AnalyzeResponse | null>(null);
  const [cameraSkipped, setCameraSkipped] = useState(false);
  const [demoMedia, setDemoMedia] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saveState, setSaveState] = useState<'idle' | 'saved' | 'failed'>('idle');
  const [speechNote, setSpeechNote] = useState<string | null>(null);
  const [grounded, setGrounded] = useState(false);
  const [finishing, setFinishing] = useState(false);

  // While this screen is open, another single or long press doesn't start a second flow.
  // Double and triple taps (safety) always go through.
  useBadgeInterceptor((e) => e.gesture === 'single' || e.gesture === 'long');
  useEffect(() => () => stopSpeaking(), []);

  const savePromise = useRef<Promise<string | null> | null>(null);

  const capture = async (before: number | null) => {
    setError(null);
    setStep('capture');
    const isWeb = Platform.OS === 'web' || !audio.micSupported;

    // ---- plan the sound ----
    let micOk = audio.permission === 'granted';
    if (!isWeb && !micOk && audio.permission !== 'denied') micOk = await audio.requestPermission();
    const recent = !isWeb && micOk ? audio.takeRecent(CHECKIN_AUDIO_SECONDS, 3) : null;
    const plan: AudioPlan = isWeb ? 'demo' : !micOk ? 'none' : recent ? 'buffer' : 'live';
    setAudioPlan(plan);
    if (plan === 'none') {
      if (recent) wipe(recent.wav);
      setStep('results');
      return;
    }

    // ---- plan the camera ----
    let camOk = isWeb;
    if (!isWeb) {
      camOk = cameraAccess.granted;
      if (!camOk && cameraAccess.canAskAgain) camOk = await cameraAccess.request();
    }
    setCameraSkipped(!camOk);
    setUseCamera(camOk);

    let audioFile: MediaFile | null = null;
    let imageFile: MediaFile | null = null;
    try {
      const [clip, frame] = await Promise.all([
        plan === 'demo'
          ? Promise.resolve({ wav: placeholderWav(), seconds: 1.5, source: 'placeholder' as const })
          : plan === 'buffer'
            ? Promise.resolve(recent)
            : audio.recordLive(LIVE_SECONDS),
        camOk ? waitForCamera().then((cam) => cam?.capture() ?? null) : Promise.resolve(null),
      ]);
      setUseCamera(false); // unmount the camera as soon as the frame is in memory
      if (!clip) {
        setAudioPlan('none');
        setStep('results');
        return;
      }
      audioFile = { data: clip.wav, filename: 'checkin.wav', contentType: 'audio/wav' };
      imageFile = frame;
      if (camOk && !frame) setCameraSkipped(true);
      setDemoMedia(plan === 'demo');

      const scenario = DEMO_TOOLS ? prefs.demoCheckinScenario : null;
      const result = await api.checkins.analyze(audioFile, imageFile, scenario);
      setAnalysis(result);
      feedback('checkinDone');
      const decision = speakIfAllowed(spokenSummary(result), {
        earbudSetting: settings?.earbud_audio ?? false,
        speakWhenRouteUnknown: prefs.speakWhenRouteUnknown,
      });
      setSpeechNote(decision === 'quiet-no-earbuds' ? S.checkin.earbudsQuiet : null);
      setStep('results');
      savePromise.current = save(result, before);
    } catch (err) {
      setError(err instanceof ApiError && err.detail ? `${S.checkin.analyzeFailed} (${err.detail})` : S.checkin.analyzeFailed);
      setStep('results');
    } finally {
      // Raw media is discarded right away (memory only, never stored).
      wipe(audioFile?.data);
      wipe(imageFile?.data);
      setUseCamera(false);
    }
  };

  // The camera view mounts on the next render; wait (briefly) until its handle is attached.
  const waitForCamera = async (): Promise<CameraHandle | null> => {
    const deadline = Date.now() + 2000;
    while (!camera.current && Date.now() < deadline) await new Promise((r) => setTimeout(r, 50));
    return camera.current;
  };

  const save = async (result: AnalyzeResponse, before: number | null): Promise<string | null> => {
    try {
      let transcriptCiphertext: string | null = null;
      let keyVersion: number | null = null;
      if (settings?.save_context_transcripts && result.audio.speech_detected && result.audio.transcript) {
        const enc = await encryptJournalText(result.audio.transcript);
        transcriptCiphertext = enc.ciphertext;
        keyVersion = enc.keyVersion;
      }
      const created = await api.checkins.create(
        buildCheckinBody(result, { startedAt: startedAt.current, source, distressBefore: before, transcriptCiphertext, keyVersion }),
      );
      setSaveState('saved');
      return created.id;
    } catch {
      setSaveState('failed');
      return null;
    }
  };

  const finish = async (after: number | null) => {
    setFinishing(true);
    const checkinId = savePromise.current ? await savePromise.current : null;
    if (checkinId && (after !== null || grounded)) {
      try {
        await api.checkins.update(checkinId, { distress_after: after, grounding_completed: grounded });
      } catch {
        setSaveState('failed');
      }
    }
    setFinishing(false);
    setStep('done');
  };

  const goHome = () => (router.canGoBack() ? router.back() : router.replace('/'));

  const readAloud = () => {
    if (!analysis) return;
    const decision = speakIfAllowed(spokenSummary(analysis), {
      earbudSetting: settings?.earbud_audio ?? false,
      speakWhenRouteUnknown: prefs.speakWhenRouteUnknown,
      explicitRequest: true,
    });
    setSpeechNote(decision === 'speak' ? null : S.checkin.earbudsQuiet);
  };

  // ---------------------------------------------------------------------------------------------

  if (step === 'before') {
    return (
      <Screen title={S.checkin.title} back testID="checkin-before">
        <DistressPicker
          testID="distress-before"
          title={S.distress.beforeTitle}
          value={distressBefore}
          onChange={setDistressBefore}
          onSkip={() => {
            setDistressBefore(null);
            void capture(null);
          }}
        />
        <Button testID="checkin-continue" label={S.common.continue} onPress={() => void capture(distressBefore)} large />
        <AppText variant="muted">{S.checkin.mediaNotKept}</AppText>
      </Screen>
    );
  }

  if (step === 'capture') {
    return (
      <Screen title={S.checkin.title} testID="checkin-capture">
        <View style={styles.center}>
          <ActivityIndicator size="large" color={colors.primary} />
          <AppText variant="heading" center accessibilityLiveRegion="polite">
            {S.checkin.capturing}
          </AppText>
        </View>
        <AppText variant="body">{audioPlan === 'live' ? S.checkin.captureLive : audioPlan === 'buffer' ? S.checkin.captureBuffer : S.checkin.analyzing}</AppText>
        {useCamera ? (
          <>
            <AppText variant="body">{S.checkin.capturePhoto}</AppText>
            <CheckinCamera ref={camera} />
          </>
        ) : null}
        <AppText variant="muted">{S.checkin.mediaNotKept}</AppText>
      </Screen>
    );
  }

  if (step === 'results') {
    const threatPossible = analysis?.context?.threat === 'possible';
    return (
      <Screen
        title={S.checkin.resultsTitle}
        testID="checkin-results"
        footer={
          <>
            <Button testID="start-grounding" label={S.checkin.startGrounding} onPress={() => setStep('grounding')} large />
            <Button testID="skip-grounding" label={S.checkin.skipGrounding} variant="quiet" onPress={() => setStep('after')} />
          </>
        }
      >
        {error ? (
          <>
            <Notice text={error} tone="notSure" testID="checkin-error" />
            <Button label={S.common.retry} variant="secondary" onPress={() => void capture(distressBefore)} />
          </>
        ) : null}
        {audioPlan === 'none' ? (
          <>
            <Notice text={S.checkin.audioSkipped} tone="notSure" />
            <AppText variant="body">{S.checkin.noMicHelp}</AppText>
          </>
        ) : null}
        {analysis ? <ResultsView analysis={analysis} cameraSkipped={cameraSkipped} /> : null}
        {demoMedia ? <AppText variant="muted">{S.checkin.demoMedia}</AppText> : null}
        {analysis ? <AppText variant="muted">{S.checkin.mediaNotKept}</AppText> : null}
        {threatPossible ? <Button testID="get-support" label={S.checkin.getSupport} variant="calmStrong" onPress={() => router.push('/crisis')} /> : null}
        {analysis ? <Button testID="read-aloud" label={S.checkin.readAloud} variant="secondary" onPress={readAloud} /> : null}
        {speechNote ? <AppText variant="muted">{speechNote}</AppText> : null}
        {saveState === 'saved' ? <AppText variant="muted">{S.checkin.saved}</AppText> : null}
        {saveState === 'failed' ? <Notice text={S.checkin.saveFailed} tone="notSure" /> : null}
        {!analysis && !error && audioPlan !== 'none' ? <AppText variant="muted">{S.checkin.notSaved}</AppText> : null}
      </Screen>
    );
  }

  if (step === 'grounding') {
    return (
      <Screen title={S.grounding.title} testID="checkin-grounding">
        <GroundingView
          vision={analysis?.vision ?? null}
          onFinish={(completed) => {
            setGrounded(completed);
            if (completed) feedback('checkinDone');
            setStep('after');
          }}
        />
      </Screen>
    );
  }

  if (step === 'after') {
    return (
      <Screen
        title={S.checkin.title}
        testID="checkin-after"
        footer={<Button testID="checkin-finish" label={S.checkin.finish} onPress={() => void finish(distressAfter)} loading={finishing} large />}
      >
        {grounded ? <Notice text={S.grounding.finished} tone="positive" /> : null}
        <DistressPicker
          testID="distress-after"
          title={S.distress.afterTitle}
          value={distressAfter}
          onChange={setDistressAfter}
          onSkip={() => void finish(null)}
        />
      </Screen>
    );
  }

  return (
    <Screen title={S.checkin.title} testID="checkin-done" footer={<Button testID="checkin-home" label={S.checkin.backHome} onPress={goHome} large />}>
      {saveState === 'saved' ? <Notice text={S.checkin.saved} tone="positive" /> : null}
      {saveState === 'failed' ? <Notice text={S.checkin.saveFailed} tone="notSure" /> : null}
      {saveState === 'idle' ? <AppText variant="body">{S.checkin.notSaved}</AppText> : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  center: { alignItems: 'center', gap: space.md, paddingVertical: space.lg },
});
