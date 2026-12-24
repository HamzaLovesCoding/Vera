/**
 * Quick log (long press): voice reflection -> text -> extracted fields -> saved.
 *
 * The recording is held in memory and dropped once it's text. If speech to text is set up on this phone
 * (journal/transcriber.ts), it never leaves the phone; otherwise it's sent once to be transcribed.
 * The details (type, theme, triggers, risk flag) are always worked out here (journal/extract.ts), so the
 * text only leaves the phone encrypted.
 * If extraction returns risk_flag=true, the calm support screen opens at once.
 */
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Animated, View } from 'react-native';

import { api } from '../api/client';
import type { EntryFields, Extraction, JournalType } from '../api/types';
import { captureReachedLimit, startCapture, stopCapture, useAudio } from '../capture/audioBuffer';
import { S } from '../copy/strings';
import { b64Standard } from '../crypto/e2e';
import { encryptForSave } from '../crypto/keys';
import { extractOnDevice } from '../journal/extract';
import { onDeviceReady, transcribeOnDevice } from '../journal/transcriber';
import { usePrefs } from '../store/prefs';
import {
  Body,
  Button,
  Card,
  Choice,
  DistressScale,
  ErrorText,
  Field,
  Heading,
  Icon,
  Pill,
  Row,
  Screen,
  Mark,
  Spinner,
  Title,
} from '../ui/components';
import { VeraMark } from '../ui/Logo';
import { colors, space } from '../ui/theme';

type Phase = 'rate' | 'record' | 'transcribing' | 'edit' | 'review' | 'saved';

export default function QuickLog() {
  const [phase, setPhase] = useState<Phase>('rate');
  const [distress, setDistress] = useState<number | null>(null);
  const [text, setText] = useState('');
  const [where, setWhere] = useState<string | null>(null);
  const [fields, setFields] = useState<EntryFields | null>(null);
  const [mlFields, setMlFields] = useState<Extraction | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  // Demo scenarios go through the mock ML, so a scripted reflection still works without speaking.
  const [here] = useState(() => onDeviceReady() && !usePrefs.getState().mockReflection);
  const [owner] = useState(() => Symbol('quicklog'));
  const capturing = useAudio((a) => a.captureOwner === owner);
  const busy = useAudio((a) => a.captureActive || a.speechActive);
  const seconds = useAudio((a) => Math.floor(a.captureSeconds));

  useEffect(() => () => void stopCapture(owner), [owner]);

  useEffect(() => {
    if (capturing && captureReachedLimit()) void stopRecording(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seconds]);

  async function stopRecording(hitLimit = false) {
    const wav = stopCapture(owner);
    if (hitLimit) setError(S.quicklog.tooLong);
    if (!wav) {
      setPhase('edit');
      return;
    }
    setPhase('transcribing');
    try {
      if (here) {
        // Never falls back to the server: the person chose to keep recordings on the phone.
        setText(await transcribeOnDevice(wav));
      } else {
        const r = await api.post<{ text: string }>(
          '/journal/transcribe',
          { audio_b64: b64Standard(wav), audio_mime: 'audio/wav' },
          { mock: 'reflection' },
        );
        setText(r.text);
      }
    } catch {
      setError(S.quicklog.transcribeFailed);
    }
    setPhase('edit');
  }

  async function analyse() {
    setError(null);
    const base: EntryFields = {
      type: 'other',
      theme: '',
      distress: distress ?? 3,
      triggers: [],
      risk_flag: false,
      perceived_location: (where as EntryFields['perceived_location']) ?? null,
      extracted_by: 'user',
    };
    const ex = extractOnDevice(text);
    setMlFields(ex);
    const f: EntryFields = { ...base, ...ex, distress: distress ?? ex.distress, extracted_by: 'ml' };
    setFields(f);
    if (ex.risk_flag) {
      // Support must work even while a network save is stalled.
      router.push('/support');
      await save(f);
      return;
    }
    setPhase('review');
  }

  async function save(f: EntryFields) {
    setSaving(true);
    try {
      const edited = mlFields && (f.type !== mlFields.type || f.theme !== mlFields.theme || f.triggers.length !== mlFields.triggers.length);
      await api.post('/journal/entries', {
        fields: { ...f, extracted_by: f.extracted_by === 'ml' && edited ? 'ml_edited' : f.extracted_by },
        text: encryptForSave(text, 'entry'),
      }, { timeoutMs: 30000 });
      setPhase('saved');
    } catch {
      setError(S.networkError);
    } finally {
      setSaving(false);
    }
  }

  if (phase === 'rate') {
    return (
      <Screen>
        <Mark />
        <Title center>{S.distress.before}</Title>
        <DistressScale
          value={distress}
          onChange={(n) => {
            setDistress(n);
            setPhase('record');
          }}
        />
        <Button variant="quiet" label={S.skip} onPress={() => setPhase('record')} />
      </Screen>
    );
  }

  if (phase === 'record') {
    return (
      <Screen>
        <Mark />
        <Body center>{S.quicklog.intro}</Body>
        <Card tone="primarySoft" icon="bulb-outline" title={S.quicklog.promptsTitle}>
          {S.quicklog.prompts.map((p) => (
            <Body key={p}>{`•  ${p}`}</Body>
          ))}
        </Card>
        {capturing ? (
          <>
            <RecordingPulse />
            <Heading>{S.quicklog.recording(seconds)}</Heading>
            <Button big icon="stop" label={S.quicklog.stop} onPress={() => void stopRecording()} />
          </>
        ) : (
          <Button big icon="mic" label={S.quicklog.record} disabled={busy} onPress={() => startCapture(owner)} />
        )}
        <Body muted>{here ? S.quicklog.audioNoteHere : S.quicklog.audioNote}</Body>
        {!capturing ? <Button variant="secondary" label={S.quicklog.typeInstead} onPress={() => setPhase('edit')} /> : null}
      </Screen>
    );
  }

  if (phase === 'transcribing') {
    return (
      <Screen>
        <Spinner label={here ? S.quicklog.transcribingHere : S.quicklog.transcribing} />
      </Screen>
    );
  }

  if (phase === 'edit') {
    return (
      <Screen>
        {error ? <ErrorText>{error}</ErrorText> : null}
        <Field label={S.quicklog.textLabel} hint={S.quicklog.textHint} value={text} onChangeText={setText} multiline />
        <Heading>{S.quicklog.whereTitle}</Heading>
        <Choice
          value={where}
          onChange={setWhere}
          options={Object.entries(S.quicklog.where).map(([value, label]) => ({ value, label }))}
        />
        <Button label={S.quicklog.analyse} onPress={analyse} busy={saving} disabled={!text.trim()} />
      </Screen>
    );
  }

  if (phase === 'saved') {
    return (
      <Screen style={{ justifyContent: 'center' }}>
        <View style={{ alignItems: 'center', marginBottom: space.md }}>
          <VeraMark size={168} animated />
        </View>
        <Title center>{S.quicklog.saved}</Title>
        <Button label={S.done} onPress={() => router.dismissTo('/home')} />
      </Screen>
    );
  }

  // review
  const f = fields!;
  return (
    <Screen>
      {error ? <ErrorText>{error}</ErrorText> : null}
      <Mark />
        <Title center>{S.quicklog.detailsTitle}</Title>
      <Heading>{S.quicklog.typeLabel}</Heading>
      <Choice
        value={f.type}
        onChange={(v) => setFields({ ...f, type: v as JournalType })}
        options={Object.entries(S.types).map(([value, label]) => ({ value, label }))}
      />
      <Field label={S.quicklog.themeLabel} value={f.theme} onChangeText={(theme) => setFields({ ...f, theme })} />
      <Heading>{S.quicklog.triggersLabel}</Heading>
      <Row style={{ flexWrap: 'wrap' }}>
        {f.triggers.length ? f.triggers.map((t) => <Pill key={t} label={t} />) : <Body muted>{S.quicklog.noTriggers}</Body>}
      </Row>
      <Heading>{S.distress.after}</Heading>
      <DistressScale value={f.distress} onChange={(n) => setFields({ ...f, distress: n })} />
      <View style={{ marginTop: space.md }}>
        <Button label={S.save} onPress={() => void save({ ...f, theme: f.theme.trim() || 'general reflection' })} busy={saving} />
      </View>
    </Screen>
  );
}

function RecordingPulse() {
  const v = useState(() => new Animated.Value(0))[0];
  useEffect(() => {
    const loop = Animated.loop(Animated.timing(v, { toValue: 1, duration: 1600, useNativeDriver: true }));
    loop.start();
    return () => loop.stop();
  }, [v]);
  return (
    <View style={{ height: 150, alignItems: 'center', justifyContent: 'center' }} accessibilityElementsHidden>
      <Animated.View
        style={{
          position: 'absolute',
          width: 120,
          height: 120,
          borderRadius: 60,
          backgroundColor: colors.lavender,
          opacity: v.interpolate({ inputRange: [0, 1], outputRange: [0.9, 0] }),
          transform: [{ scale: v.interpolate({ inputRange: [0, 1], outputRange: [0.8, 1.25] }) }],
        }}
      />
      <View
        style={{
          width: 88,
          height: 88,
          borderRadius: 44,
          backgroundColor: colors.lavenderStrong,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <Icon name="mic" size={36} color={colors.onPrimary} />
      </View>
    </View>
  );
}
