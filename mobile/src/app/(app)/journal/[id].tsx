/** Edit a quick log: decrypt, edit, re-encrypt with the current journal key, PATCH. */
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator } from 'react-native';

import type { Reflection, ReflectionType, VoiceLocation } from '../../../api/types';
import { AppText } from '../../../components/AppText';
import { Notice } from '../../../components/Banners';
import { Button } from '../../../components/Button';
import { Choice } from '../../../components/Choice';
import { ConfirmDialog } from '../../../components/ConfirmDialog';
import { DistressPicker } from '../../../components/DistressPicker';
import { Screen } from '../../../components/Screen';
import { TextField } from '../../../components/TextField';
import { cachedReflection, forgetReflection, rememberReflections } from '../../../journal/model';
import { useSession } from '../../../state/session';
import { S } from '../../../strings';
import { colors } from '../../../theme';
import { daysAgo, formatDateTime } from '../../../util/format';

type LocationChoice = VoiceLocation | 'none';

export default function EditReflection() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { api, decryptJournalText, encryptJournalText } = useSession();
  const [entry, setEntry] = useState<Reflection | null>(() => (id ? cachedReflection(id) : null));
  const [missing, setMissing] = useState(false);
  const [text, setText] = useState('');
  const [locked, setLocked] = useState(false);
  const [type, setType] = useState<ReflectionType>('other');
  const [location, setLocation] = useState<LocationChoice>('none');
  const [before, setBefore] = useState<number | null>(null);
  const [after, setAfter] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    if (entry || !id) return;
    api.reflections
      .list({ from: daysAgo(3650).toISOString() })
      .then((list) => {
        rememberReflections(list.map((item) => ({ kind: 'reflection' as const, at: item.recorded_at, item })));
        const found = list.find((r) => r.id === id) ?? null;
        setEntry(found);
        setMissing(!found);
      })
      .catch(() => setError(S.common.errorNetwork));
  }, [api, entry, id]);

  useEffect(() => {
    if (!entry) return;
    const plain = decryptJournalText(entry.text_ciphertext, entry.key_version);
    setLocked(plain === null);
    setText(plain ?? '');
    setType(entry.type);
    setLocation(entry.voice_location ?? 'none');
    setBefore(entry.distress_before);
    setAfter(entry.distress_after);
  }, [entry, decryptJournalText]);

  const save = async () => {
    if (!entry) return;
    if (!locked && !text.trim()) return setError(S.quicklog.textEmpty);
    setBusy(true);
    setError(null);
    try {
      const patch: Parameters<typeof api.reflections.update>[1] = {
        type,
        voice_location: location === 'none' ? null : location,
        distress_before: before,
        distress_after: after,
      };
      if (!locked) {
        const enc = await encryptJournalText(text.trim());
        patch.text_ciphertext = enc.ciphertext;
        patch.key_version = enc.keyVersion;
      }
      const updated = await api.reflections.update(entry.id, patch);
      rememberReflections([{ kind: 'reflection', at: updated.recorded_at, item: updated }]);
      setEntry(updated);
      setNotice(S.journal.updated);
    } catch {
      setError(S.common.errorGeneric);
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!entry) return;
    setConfirmDelete(false);
    setBusy(true);
    try {
      await api.reflections.remove(entry.id);
      forgetReflection(entry.id);
      router.back();
    } catch {
      setError(S.common.errorGeneric);
      setBusy(false);
    }
  };

  if (!entry) {
    return (
      <Screen title={S.journal.editTitle} back>
        {missing ? <AppText variant="body">{S.common.errorGeneric}</AppText> : <ActivityIndicator size="large" color={colors.primary} />}
        {error ? <Notice text={error} tone="notSure" /> : null}
      </Screen>
    );
  }

  return (
    <Screen
      title={S.journal.editTitle}
      back
      testID="journal-edit"
      footer={
        <>
          <Button testID="edit-save" label={S.common.save} onPress={() => void save()} loading={busy} large />
          <Button label={S.journal.deleteEntry} variant="quiet" onPress={() => setConfirmDelete(true)} disabled={busy} />
        </>
      }
    >
      <AppText variant="muted">{formatDateTime(entry.recorded_at)}</AppText>
      {entry.edited_at ? <AppText variant="muted">{S.journal.edited(formatDateTime(entry.edited_at))}</AppText> : null}
      {locked ? (
        <Notice text={S.journal.locked} tone="notSure" />
      ) : (
        <TextField testID="edit-text" label={S.quicklog.textLabel} value={text} onChangeText={setText} multiline maxLength={20000} />
      )}
      <AppText variant="heading">{S.quicklog.typeLabel}</AppText>
      <Choice<ReflectionType>
        value={type}
        onChange={setType}
        options={(['voice', 'vision', 'misreading', 'other'] as const).map((t) => ({ value: t, label: S.quicklog.types[t] }))}
      />
      <AppText variant="heading">{S.quicklog.locationTitle}</AppText>
      <Choice<LocationChoice>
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
      <DistressPicker title={S.distress.reflectionBefore} value={before} onChange={setBefore} />
      <DistressPicker title={S.distress.reflectionAfter} value={after} onChange={setAfter} />
      {error ? <Notice text={error} tone="notSure" /> : null}
      {notice ? <Notice text={notice} tone="positive" /> : null}
      <ConfirmDialog
        visible={confirmDelete}
        title={S.journal.deleteConfirmTitle}
        body={S.journal.deleteConfirmBody}
        onDismiss={() => setConfirmDelete(false)}
        actions={[
          { label: S.common.delete, variant: 'primary', onPress: () => void remove() },
          { label: S.common.cancel, onPress: () => setConfirmDelete(false) },
        ]}
      />
    </Screen>
  );
}
