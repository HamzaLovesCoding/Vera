import { router, useFocusEffect } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';

import { api } from '../../../api/client';
import type { CheckIn, Entry } from '../../../api/types';
import { S } from '../../../copy/strings';
import { capital, heard, periodLabel, TYPE_ICON } from '../../../journal/display';
import { useSession } from '../../../store/session';
import {
  Body,
  Button,
  DistressDots,
  ErrorText,
  Icon,
  ListGroup,
  ListRow,
  Row,
  Screen,
  Section,
  Spinner,
  SyntheticNote,
} from '../../../ui/components';
import { shortDayTime } from '../../../ui/dates';
import { colors } from '../../../ui/theme';

type Item = { id: string; at: Date; entry?: Entry; checkin?: CheckIn };

export default function Journal() {
  const user = useSession((s) => s.user);
  const [entries, setEntries] = useState<Entry[] | null>(null);
  const [checkins, setCheckins] = useState<CheckIn[]>([]);
  const [error, setError] = useState(false);
  const [loadedAt, setLoadedAt] = useState(0);

  const load = useCallback(() => {
    Promise.all([api.get<Entry[]>('/journal/entries'), api.get<CheckIn[]>('/checkins')])
      .then(([e, c]) => {
        setEntries(e);
        setCheckins(c);
        setLoadedAt(Date.now());
        setError(false);
      })
      .catch(() => setError(true));
  }, []);
  useFocusEffect(load);

  if (error)
    return (
      <Screen inTab>
        <ErrorText>{S.networkError}</ErrorText>
        <Button
          label={S.retry}
          onPress={() => {
            setError(false);
            load();
          }}
        />
      </Screen>
    );
  if (!entries) return <Screen inTab><Spinner /></Screen>;

  return (
    <Screen inTab>
      <Entries entries={entries} checkins={checkins} now={loadedAt} />
      {user?.is_synthetic ? <SyntheticNote /> : null}
    </Screen>
  );
}

function Entries({ entries, checkins, now }: { entries: Entry[]; checkins: CheckIn[]; now: number }) {
  const periods = useMemo(() => {
    const items: Item[] = [
      ...entries.map((entry) => ({ id: entry.id, at: new Date(entry.occurred_at), entry })),
      ...checkins.map((checkin) => ({ id: checkin.id, at: new Date(checkin.created_at), checkin })),
    ].sort((a, b) => b.at.getTime() - a.at.getTime());
    const out: { label: string; items: Item[] }[] = [];
    for (const it of items) {
      const label = periodLabel(it.at, new Date(now));
      if (out.at(-1)?.label !== label) out.push({ label, items: [] });
      out.at(-1)!.items.push(it);
    }
    return out;
  }, [entries, checkins, now]);

  if (!periods.length) return <Body muted>{S.journal.empty}</Body>;
  return (
    <>
      {periods.map((p, i) => (
        <Section key={p.label} title={p.label} footer={i === 0 ? S.journal.dotsKey : undefined}>
          <ListGroup>
            {p.items.map((it) => (it.entry ? <EntryRow key={it.id} entry={it.entry} at={it.at} /> : <CheckInRow key={it.id} c={it.checkin!} at={it.at} />))}
          </ListGroup>
        </Section>
      ))}
    </>
  );
}

function EntryRow({ entry, at }: { entry: Entry; at: Date }) {
  const f = entry.fields;
  const title = capital(f.theme);
  const kind = S.types[f.type] ?? f.type;
  const triggers = f.triggers.length ? S.journal.triggers(f.triggers.join(', ')) : undefined;
  return (
    <ListRow
      icon={TYPE_ICON[f.type] ?? TYPE_ICON.other}
      title={title}
      subtitle={shortDayTime(at)}
      detail={triggers}
      accessibilityLabel={[title, kind, shortDayTime(at), S.journal.distress(f.distress), triggers].filter(Boolean).join('. ')}
      onPress={() => router.push(`/journal/${entry.id}`)}
      right={
        <Row>
          <DistressDots value={f.distress} />
          <Icon name="chevron-forward" size={18} color={colors.faint} />
        </Row>
      }
    />
  );
}

/** Check-ins can't be opened or edited, so there's no arrow. */
function CheckInRow({ c, at }: { c: CheckIn; at: Date }) {
  return (
    <ListRow
      icon="scan-outline"
      title={S.journal.checkin}
      subtitle={shortDayTime(at)}
      detail={`${S.journal.distressChange(c.distress_before, c.distress_after)} · ${heard(c)}`}
    />
  );
}
