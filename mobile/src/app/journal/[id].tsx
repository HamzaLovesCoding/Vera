import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Alert } from 'react-native';

import { api } from '../../api/client';
import type { CheckIn, Entry, EntryFields, JournalType } from '../../api/types';
import { S } from '../../copy/strings';
import { decryptMine, encryptForSave } from '../../crypto/keys';
import { Body, Button, Card, Choice, DistressScale, ErrorText, Field, Heading, Screen, Spinner, SyntheticBanner } from '../../ui/components';

export default function EditEntry() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [entry, setEntry] = useState<Entry | null>(null);
  const [text, setText] = useState<string | null>(null);
  const [fields, setFields] = useState<EntryFields | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api
      .get<Entry[]>('/journal/entries')
      .then((all) => {
        const e = all.find((x) => x.id === id) ?? null;
        setEntry(e);
        if (e) {
          setFields(e.fields);
          setText(decryptMine(e.text, 'entry'));
        }
      })
      .catch(() => setError(S.networkError));
  }, [id]);

  async function save() {
    if (!fields) return;
    setBusy(true);
    try {
      await api.patch(`/journal/entries/${id}`, {
        fields: { ...fields, extracted_by: fields.extracted_by === 'ml' ? 'ml_edited' : fields.extracted_by },
        ...(text !== null ? { text: encryptForSave(text, 'entry') } : {}),
      });
      router.back();
    } catch {
      setError(S.networkError);
    } finally {
      setBusy(false);
    }
  }

  function remove() {
    Alert.alert(S.journal.deleteConfirm, '', [
      { text: S.cancel, style: 'cancel' },
      {
        text: S.delete,
        style: 'destructive',
        onPress: async () => {
          await api.del(`/journal/entries/${id}`);
          router.back();
        },
      },
    ]);
  }

  if (error) return <Screen><ErrorText>{error}</ErrorText></Screen>;
  if (!entry || !fields) return <Screen><Spinner /></Screen>;

  return (
    <Screen>
      {entry.is_synthetic ? <SyntheticBanner /> : null}
      {entry.latest_checkin ? <LatestCheckin c={entry.latest_checkin} /> : null}
      {text === null ? (
        <Body muted>{S.journal.locked}</Body>
      ) : (
        <Field label={S.quicklog.textLabel} value={text} onChangeText={setText} multiline />
      )}
      <Heading>{S.quicklog.typeLabel}</Heading>
      <Choice
        value={fields.type}
        onChange={(v) => setFields({ ...fields, type: v as JournalType })}
        options={Object.entries(S.types).map(([value, label]) => ({ value, label }))}
      />
      <Field label={S.quicklog.themeLabel} value={fields.theme} onChangeText={(theme) => setFields({ ...fields, theme })} />
      <Heading>{S.quicklog.whereTitle}</Heading>
      <Choice
        value={fields.perceived_location ?? null}
        onChange={(v) => setFields({ ...fields, perceived_location: v as EntryFields['perceived_location'] })}
        options={Object.entries(S.quicklog.where).map(([value, label]) => ({ value, label }))}
      />
      <Heading>{S.journal.distress(fields.distress)}</Heading>
      <DistressScale value={fields.distress} onChange={(n) => setFields({ ...fields, distress: n })} />
      <Button label={S.save} onPress={save} busy={busy} />
      <Button variant="quiet" label={S.delete} onPress={remove} />
    </Screen>
  );
}

function LatestCheckin({ c }: { c: CheckIn }) {
  const time = new Date(c.created_at).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  return (
    <Card tone="sage">
      <Heading>{S.journal.latestCheckin}</Heading>
      <Body muted>{S.journal.latestCheckinAt(time)}</Body>
      <Body>
        {c.speech_detected
          ? S.journal.speechFrom(S.sources[c.source_label ?? 'unknown'] ?? S.sources.unknown)
          : S.journal.speechNone}
      </Body>
      <Body muted>{S.journal.distressChange(c.distress_before, c.distress_after)}</Body>
    </Card>
  );
}
