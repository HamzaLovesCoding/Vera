import { useLocalSearchParams } from 'expo-router';
import { type ReactNode, useEffect, useState } from 'react';
import { Alert, Text, View } from 'react-native';

import { api } from '../../api/client';
import type { CheckIn, Entry, EntryFields, JournalType } from '../../api/types';
import { S } from '../../copy/strings';
import { decryptMine, encryptForSave } from '../../crypto/keys';
import { capital, heard } from '../../journal/display';
import {
  Body,
  Button,
  Card,
  Choice,
  DistressScale,
  ErrorText,
  Field,
  ListGroup,
  ListRow,
  Screen,
  Section,
  Spinner,
  styles,
  SyntheticNote,
  Title,
} from '../../ui/components';
import { dayLabel, timeLabel } from '../../ui/dates';
import { goBack } from '../../ui/nav';
import { space } from '../../ui/theme';

export default function EditEntry() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <EntryEditor key={id} id={id} />;
}

function EntryEditor({ id }: { id: string }) {
  const [entry, setEntry] = useState<Entry | null>(null);
  const [text, setText] = useState<string | null>(null);
  const [fields, setFields] = useState<EntryFields | null>(null);
  const [reload, setReload] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    api
      .get<Entry[]>('/journal/entries', { timeoutMs: 15000 })
      .then((all) => {
        if (!live) return;
        const e = all.find((x) => x.id === id) ?? null;
        if (!e) return setError(S.journal.missing);
        setEntry(e);
        setFields(e.fields);
        setText(decryptMine(e.text, 'entry'));
      })
      .catch(() => live && setError(S.networkError));
    return () => { live = false; };
  }, [id, reload]);

  async function save() {
    if (!fields) return;
    setError(null);
    setBusy(true);
    try {
      await api.patch(`/journal/entries/${id}`, {
        fields: { ...fields, extracted_by: fields.extracted_by === 'ml' ? 'ml_edited' : fields.extracted_by },
        ...(text !== null ? { text: encryptForSave(text, 'entry') } : {}),
      });
      goBack();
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
          setError(null);
          setBusy(true);
          try {
            await api.del(`/journal/entries/${id}`);
            goBack();
          } catch {
            setError(S.networkError);
          } finally {
            setBusy(false);
          }
        },
      },
    ]);
  }

  if (error && !entry)
    return (
      <Screen>
        <ErrorText>{error}</ErrorText>
        <Button
          label={S.retry}
          onPress={() => {
            setError(null);
            setReload((n) => n + 1);
          }}
        />
        <Button variant="quiet" label={S.done} onPress={goBack} />
      </Screen>
    );
  if (!entry || !fields) return <Screen><Spinner /></Screen>;

  const at = new Date(entry.occurred_at);
  return (
    <Screen>
      <View style={{ gap: space.xs }}>
        <Title>{capital(fields.theme)}</Title>
        <Body muted>{`${dayLabel(at)}, ${timeLabel(at)}`}</Body>
      </View>
      {text === null ? (
        <Body muted>{S.journal.locked}</Body>
      ) : (
        <Field label={S.quicklog.textLabel} value={text} onChangeText={setText} multiline />
      )}

      <Section title={S.journal.details}>
        <Card style={{ gap: space.lg }}>
          <Detail label={S.quicklog.typeLabel}>
            <Choice
              value={fields.type}
              onChange={(v) => setFields({ ...fields, type: v as JournalType })}
              options={Object.entries(S.types).map(([value, label]) => ({ value, label }))}
            />
          </Detail>
          <Field label={S.quicklog.themeLabel} value={fields.theme} onChangeText={(theme) => setFields({ ...fields, theme })} />
          <Detail label={S.quicklog.whereTitle}>
            <Choice
              value={fields.perceived_location ?? null}
              onChange={(v) => setFields({ ...fields, perceived_location: v as EntryFields['perceived_location'] })}
              options={Object.entries(S.quicklog.where).map(([value, label]) => ({ value, label }))}
            />
          </Detail>
        </Card>
      </Section>

      <Section title={S.journal.distress(fields.distress)}>
        <DistressScale value={fields.distress} onChange={(n) => setFields({ ...fields, distress: n })} />
      </Section>

      {entry.latest_checkin ? <LatestCheckin c={entry.latest_checkin} /> : null}

      {error ? <ErrorText>{error}</ErrorText> : null}
      <View style={{ gap: space.sm, marginTop: space.sm }}>
        <Button label={S.save} onPress={save} busy={busy} />
        <Button variant="quiet" label={S.delete} disabled={busy} onPress={remove} />
      </View>
      {entry.is_synthetic ? <SyntheticNote /> : null}
    </Screen>
  );
}

function Detail({ label, children }: { label: string; children: ReactNode }) {
  return (
    <View style={{ gap: space.sm }}>
      <Text style={styles.label}>{label}</Text>
      {children}
    </View>
  );
}

function LatestCheckin({ c }: { c: CheckIn }) {
  return (
    <Section title={S.journal.latestCheckin}>
      <ListGroup>
        <ListRow
          icon="scan-outline"
          title={heard(c)}
          subtitle={`${timeLabel(new Date(c.created_at))} · ${S.journal.distressChange(c.distress_before, c.distress_after)}`}
        />
      </ListGroup>
    </Section>
  );
}
