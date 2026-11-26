/**
 * Quick log (long press): a voice reflection. The recording lives only in memory; it is sent to
 * POST /reflections/transcribe and wiped. The person corrects the text, Vera sorts it
 * (POST /reflections/extract), and the text is end-to-end encrypted with the journal key before
 * POST /reflections. If the sorting flags risk, the crisis screen opens straight away.
 */
import { useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';

import type { JournalExtraction, VoiceLocation } from '../../api/types';
import { useBadge, useBadgeInterceptor } from '../../badge/BadgeProvider';
import { AppText } from '../../components/AppText';
import { Notice } from '../../components/Banners';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { Choice } from '../../components/Choice';
import { DistressPicker } from '../../components/DistressPicker';
import { Screen } from '../../components/Screen';
import { TextField } from '../../components/TextField';
import { DEMO_TOOLS, QUICKLOG_MAX_SECONDS } from '../../config';
import { safeModelText } from '../../language';
import { useAudioCapture } from '../../services/audio/AudioCaptureProvider';
import { wipe } from '../../services/audio/pcm';
import { placeholderWav } from '../../services/audio/placeholder';
import { useDevice } from '../../state/device';
import { useSession } from '../../state/session';
import { S } from '../../strings';
import { colors, space } from '../../theme';

type Step = 'intro' | 'recording' | 'transcribing' | 'review' | 'extracting' | 'sorted' | 'saved';
type LocationChoice = VoiceLocation | 'none';

export default function QuickLog() {
  const router = useRouter();
  const { api, encryptJournalText } = useSession();
  const { prefs } = useDevice();
  const { feedback } = useBadge();
  const audio = useAudioCapture();
  const recordedAt = useRef(new Date());
  const [step, setStep] = useState<Step>('intro');
  const [text, setText] = useState('');
  const [typed, setTyped] = useState(false);
  const [location, setLocation] = useState<LocationChoice | null>(null);
  const [before, setBefore] = useState<number | null>(null);
  const [after, setAfter] = useState<number | null>(null);
  const [extraction, setExtraction] = useState<JournalExtraction | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [deleted, setDeleted] = useState(false);
  const [demo, setDemo] = useState(false);
  const [saving, setSaving] = useState(false);
  const scenario = DEMO_TOOLS ? prefs.demoReflectionScenario : null;

  useBadgeInterceptor((e) => e.gesture === 'single' || e.gesture === 'long');

  // Never leave a recording running when the screen closes.
  useEffect(() => () => audio.cancelRecording(), [audio.cancelRecording]); // eslint-disable-line react-hooks/exhaustive-deps

  const transcribe = async (wav: Uint8Array) => {
    setStep('transcribing');
    setError(null);
    try {
      const res = await api.reflections.transcribe({ data: wav, filename: 'reflection.wav', contentType: 'audio/wav' }, scenario);
      setText(res.text);
      setTyped(false);
      setStep('review');
    } catch {
      setError(S.quicklog.failedTranscribe);
      setStep('intro');
    } finally {
      wipe(wav); // the recording is gone from memory as soon as the server answered
      setDeleted(true);
    }
  };

  const startRecording = async () => {
    setError(null);
    if (!audio.micSupported) {
      setDemo(true);
      await transcribe(placeholderWav(2));
      return;
    }
    const ok = audio.permission === 'granted' || (await audio.requestPermission());
    if (!ok) {
      setError(S.quicklog.noMic);
      return;
    }
    recordedAt.current = new Date();
    if (await audio.startRecording(QUICKLOG_MAX_SECONDS)) {
      feedback('longAck');
      setStep('recording');
    }
  };

  const stopRecording = async () => {
    const clip = audio.stopRecording();
    feedback('tick');
    if (!clip) {
      setStep('intro');
      return;
    }
    await transcribe(clip.wav);
  };

  // Recordings stop by themselves at the maximum length.
  useEffect(() => {
    if (step === 'recording' && audio.recordingFull) void stopRecording();
  }, [step, audio.recordingFull]); // eslint-disable-line react-hooks/exhaustive-deps

  const sort = async () => {
    if (!text.trim()) {
      setError(S.quicklog.textEmpty);
      return;
    }
    setError(null);
    setStep('extracting');
    try {
      const res = await api.reflections.extract(text.trim(), scenario);
      setExtraction(res);
      setStep('sorted');
      if (res.risk_flag) {
        feedback('attention');
        router.push('/crisis');
      }
    } catch {
      setExtraction(null);
      setError(S.quicklog.failedExtract);
      setStep('sorted');
    }
  };

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      const { ciphertext, keyVersion } = await encryptJournalText(text.trim());
      await api.reflections.create({
        recorded_at: recordedAt.current.toISOString(),
        text_ciphertext: ciphertext,
        key_version: keyVersion,
        type: extraction?.type ?? 'other',
        theme: (extraction && safeModelText(extraction.theme)) || S.quicklog.fallbackTheme,
        distress_before: before,
        distress_after: after,
        extracted_distress: extraction?.distress ?? null,
        triggers: extraction?.triggers ?? [],
        voice_location: location && location !== 'none' ? location : null,
        risk_flag: extraction?.risk_flag ?? false,
      });
      feedback('sent');
      setStep('saved');
    } catch {
      setError(S.quicklog.saveFailed);
    } finally {
      setSaving(false);
    }
  };

  const goHome = () => (router.canGoBack() ? router.back() : router.replace('/'));

  if (step === 'intro') {
    return (
      <Screen
        title={S.quicklog.title}
        back
        testID="quicklog-intro"
        footer={
          <>
            <Button testID="quicklog-record" label={audio.micSupported ? S.quicklog.record : S.quicklog.useDemoRecording} onPress={() => void startRecording()} large />
            <Button
              testID="quicklog-type"
              label={S.quicklog.typeInstead}
              variant="secondary"
              onPress={() => {
                setTyped(true);
                setText('');
                setStep('review');
              }}
            />
          </>
        }
      >
        <AppText variant="body">{S.quicklog.intro}</AppText>
        <Card tone="soft" title={S.quicklog.promptsTitle}>
          {S.quicklog.prompts.map((p) => (
            <AppText key={p} variant="body">
              {`• ${p}`}
            </AppText>
          ))}
        </Card>
        <AppText variant="muted">{audio.micSupported ? S.quicklog.maxLength : S.quicklog.demoAudio}</AppText>
        {error ? <Notice text={error} tone="notSure" /> : null}
      </Screen>
    );
  }

  if (step === 'recording') {
    const seconds = Math.floor(audio.recordingSeconds);
    return (
      <Screen title={S.quicklog.title} testID="quicklog-recording">
        <View style={styles.center}>
          <View style={styles.recDot} />
          <AppText variant="title" center accessibilityLiveRegion="polite">
            {S.quicklog.recording(seconds)}
          </AppText>
          <AppText variant="muted" center>
            {S.quicklog.maxLength}
          </AppText>
        </View>
        <Card tone="soft" title={S.quicklog.promptsTitle}>
          {S.quicklog.prompts.map((p) => (
            <AppText key={p} variant="body">
              {`• ${p}`}
            </AppText>
          ))}
        </Card>
        <Button testID="quicklog-stop" label={S.quicklog.stop} accessibilityLabel={S.quicklog.stopA11y(seconds)} onPress={() => void stopRecording()} large />
      </Screen>
    );
  }

  if (step === 'transcribing' || step === 'extracting') {
    return (
      <Screen title={S.quicklog.title} testID={`quicklog-${step}`}>
        <View style={styles.center}>
          <ActivityIndicator size="large" color={colors.primary} />
          <AppText variant="heading" center accessibilityLiveRegion="polite">
            {step === 'transcribing' ? S.quicklog.transcribing : S.quicklog.extracting}
          </AppText>
        </View>
      </Screen>
    );
  }

  if (step === 'review') {
    return (
      <Screen
        title={S.quicklog.title}
        back={() => setStep('intro')}
        testID="quicklog-review"
        footer={<Button testID="quicklog-continue" label={S.common.continue} onPress={() => void sort()} large />}
      >
        {deleted ? <Notice text={S.quicklog.recordingDeleted} tone="positive" /> : null}
        {demo ? <AppText variant="muted">{S.quicklog.demoAudio}</AppText> : null}
        <AppText variant="heading">{typed ? S.quicklog.typeTitle : S.quicklog.reviewTitle}</AppText>
        <TextField testID="quicklog-text" label={S.quicklog.textLabel} value={text} onChangeText={setText} multiline maxLength={20000} />
        <AppText variant="heading">{S.quicklog.locationTitle}</AppText>
        <Choice<LocationChoice>
          testID="quicklog-location"
          label={S.quicklog.locationTitle}
          vertical
          value={location}
          onChange={setLocation}
          options={[
            { value: 'outside', label: S.quicklog.locationOutside },
            { value: 'inside', label: S.quicklog.locationInside },
            { value: 'unsure', label: S.quicklog.locationUnsure },
            { value: 'none', label: S.quicklog.locationNone },
          ]}
        />
        <DistressPicker testID="quicklog-before" title={S.distress.reflectionBefore} value={before} onChange={setBefore} />
        <DistressPicker testID="quicklog-after" title={S.distress.reflectionAfter} value={after} onChange={setAfter} />
        {error ? <Notice text={error} tone="notSure" /> : null}
      </Screen>
    );
  }

  if (step === 'sorted') {
    const theme = extraction ? safeModelText(extraction.theme) : null;
    return (
      <Screen
        title={S.quicklog.title}
        back={() => setStep('review')}
        testID="quicklog-sorted"
        footer={<Button testID="quicklog-save" label={S.quicklog.save} onPress={() => void save()} loading={saving} large />}
      >
        {extraction ? (
          <Card title={S.quicklog.extractedTitle}>
            <AppText variant="label">{S.quicklog.typeLabel}</AppText>
            <AppText variant="body">{S.quicklog.types[extraction.type] ?? S.quicklog.types.other}</AppText>
            <AppText variant="label">{S.quicklog.themeLabel}</AppText>
            <AppText variant="body">{theme ?? S.quicklog.fallbackTheme}</AppText>
            <AppText variant="label">{S.quicklog.triggersLabel}</AppText>
            <AppText variant="body">{extraction.triggers.length ? extraction.triggers.join(', ') : S.quicklog.noTriggers}</AppText>
          </Card>
        ) : null}
        {extraction?.risk_flag ? <Button label={S.safety.openCrisis} variant="calmStrong" onPress={() => router.push('/crisis')} /> : null}
        <Card tone="soft" title={S.quicklog.textLabel}>
          <AppText variant="body">{text}</AppText>
        </Card>
        {error ? <Notice text={error} tone="notSure" /> : null}
      </Screen>
    );
  }

  return (
    <Screen title={S.quicklog.title} testID="quicklog-saved" footer={<Button label={S.quicklog.backHome} onPress={goHome} large />}>
      <Notice text={S.quicklog.saved} tone="positive" />
      {deleted ? <AppText variant="body">{S.quicklog.recordingDeleted}</AppText> : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  center: { alignItems: 'center', gap: space.md, paddingVertical: space.lg },
  recDot: { width: 28, height: 28, borderRadius: 14, backgroundColor: colors.secondary },
});
