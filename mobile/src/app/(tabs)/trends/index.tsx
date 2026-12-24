import { router, useFocusEffect } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { StyleSheet, Text } from 'react-native';

import { api } from '../../../api/client';
import type { CheckIn, Entry, HealthDay } from '../../../api/types';
import { S } from '../../../copy/strings';
import { capital } from '../../../journal/display';
import { compare, type Count, leader, type Range, SHORT_NIGHT_HOURS, trends, type Trends } from '../../../journal/trends';
import { useSession } from '../../../store/session';
import { BarRow, Figure, RatingChart } from '../../../ui/charts';
import { Body, Button, Card, ErrorText, ListGroup, ListRow, Screen, Section, Spinner, styles as ui, SyntheticNote, Tabs } from '../../../ui/components';
import { colors, space } from '../../../ui/theme';

type Data = { entries: Entry[]; checkins: CheckIn[]; health: HealthDay[] };
const RANGES: Range[] = [7, 28, 84];

export default function TrendsPage() {
  const user = useSession((s) => s.user);
  const sharesHealth = !!user?.health_sharing_enabled;
  const [range, setRange] = useState<Range>(28);
  const [data, setData] = useState<Data | null>(null);
  const [loadedAt, setLoadedAt] = useState(0);
  const [error, setError] = useState(false);

  const load = useCallback(() => {
    Promise.all([
      api.get<Entry[]>('/journal/entries'),
      api.get<CheckIn[]>('/checkins'),
      sharesHealth ? api.get<HealthDay[]>('/health/daily') : [],
    ])
      .then(([entries, checkins, health]) => {
        setData({ entries, checkins, health });
        setLoadedAt(Date.now());
        setError(false);
      })
      .catch(() => setError(true));
  }, [sharesHealth]);
  useFocusEffect(load);

  const t = useMemo(() => (data ? trends(data, range, new Date(loadedAt)) : null), [data, range, loadedAt]);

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
  if (!data || !t) return <Screen inTab><Spinner /></Screen>;

  const nothing = !t.distress.n && !t.checkins && !t.coping.length;
  return (
    <Screen inTab>
      <Tabs value={`${range}`} onChange={(v) => setRange(Number(v) as Range)} tabs={RANGES.map((r) => ({ value: `${r}`, label: S.trends.ranges[r] }))} />
      {nothing ? <Body muted>{data.entries.length ? S.trends.emptyRange : S.trends.empty}</Body> : null}
      {/* Remounting drops the selected column, which means nothing in another range. */}
      {t.distress.n ? <Distress key={range} t={t} range={range} /> : null}
      <TimeOfDay t={t} />
      <Counts title={S.trends.themes} rows={t.themes} range={range} />
      <Counts title={S.trends.triggers} rows={t.triggers} range={range} />
      <CheckIns t={t} />
      <Sleep t={t} />
      {sharesHealth ? null : (
        <Section title={S.trends.sleep}>
          <ListGroup>
            <ListRow icon="heart-outline" title={S.trends.addHealth} subtitle={S.trends.addHealthSub} onPress={() => router.push('/settings/health')} />
          </ListGroup>
        </Section>
      )}
      {user?.is_synthetic ? <SyntheticNote /> : null}
    </Screen>
  );
}

/** The page's headline: one number, how it compares, and the days behind it. */
function Distress({ t, range }: { t: Trends; range: Range }) {
  const [selected, setSelected] = useState<number | null>(null);
  const { avg, n, before, buckets } = t.distress;
  const picked = selected == null ? null : buckets[selected];
  const day = (d: Date) => d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  const when = (b: (typeof buckets)[number]) =>
    range === 84 ? S.trends.weekOf(day(b.from)) : b.from.toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' });

  const value = picked ? picked.avg : avg;
  const change = before == null || avg == null ? null : compare(avg, before);
  const label = picked ? when(picked) : S.trends.averageOf(S.trends.reflections(n));
  // Always one line, so the chart doesn't jump under the finger.
  const detail = picked
    ? picked.n
      ? S.trends.reflections(picked.n)
      : ' '
    : change
      ? S.trends.change[change.dir](change.by, S.trends.before[range])
      : S.trends.since(day(buckets[0].from));

  return (
    <Section title={S.trends.distress} footer={S.trends.distressFooter}>
      <Card style={{ gap: space.lg }}>
        <Figure
          label={label}
          value={value == null ? S.trends.nothingLogged : value.toFixed(1)}
          unit={value == null ? undefined : S.trends.outOf5}
          detail={detail}
        />
        <RatingChart
          columns={buckets.map((b) => ({ value: b.avg, tick: range === 7 ? b.from.toLocaleDateString(undefined, { weekday: 'short' }) : undefined }))}
          selected={selected}
          onSelect={setSelected}
          start={day(buckets[0].from)}
          end={range === 84 ? S.trends.thisWeek : S.trends.today}
          accessibilityLabel={S.trends.chartLabel}
          accessibilityValue={[label, value == null ? S.trends.nothingLogged : `${value.toFixed(1)}${S.trends.outOf5}`, detail.trim()].filter(Boolean).join('. ')}
        />
      </Card>
    </Section>
  );
}

function TimeOfDay({ t }: { t: Trends }) {
  const most = leader(t.time);
  if (t.distress.n < 3) return null;
  const max = Math.max(...t.time.map((x) => x.n));
  return (
    <Section title={S.trends.time} footer={most ? S.trends.mostOften[most.part] : undefined}>
      <Card style={styles.bars}>
        {t.time.map((x) => (
          <BarRow key={x.part} label={S.trends.parts[x.part]} value={x.n} max={max} shown={`${x.n}`} />
        ))}
      </Card>
    </Section>
  );
}

function Counts({ title, rows, range }: { title: string; rows: Count[]; range: Range }) {
  if (!rows.length) return null;
  const compared = rows.some((r) => r.before != null);
  return (
    <Section title={title} footer={compared ? S.trends.comparedWith(S.trends.before[range]) : undefined}>
      <Card style={styles.bars}>
        {rows.map((r) => (
          <BarRow
            key={r.label}
            label={capital(r.label)}
            value={r.n}
            max={rows[0].n}
            shown={`${r.n}`}
            sub={r.before == null ? undefined : S.trends.countChange(r.n, r.before)}
          />
        ))}
      </Card>
    </Section>
  );
}

function CheckIns({ t }: { t: Trends }) {
  return (
    <>
      {t.checkins ? (
        <Section title={S.trends.checkins} footer={S.trends.checkinsFooter(t.checkins.n)}>
          <Card style={styles.bars}>
            <Rating label={S.trends.beforeCheckin} value={t.checkins.before} color={colors.faint} />
            <Rating label={S.trends.afterCheckin} value={t.checkins.after} />
          </Card>
        </Section>
      ) : null}
      {t.coping.length ? (
        <Section title={S.trends.coping} footer={S.trends.copingFooter}>
          <ListGroup plain>
            {t.coping.map((c) => (
              <ListRow
                key={c.strategy}
                title={S.coping.strategies[c.strategy].title}
                right={<Text style={ui.hint}>{S.trends.helped(c.helped, c.tried)}</Text>}
              />
            ))}
          </ListGroup>
        </Section>
      ) : null}
    </>
  );
}

function Sleep({ t }: { t: Trends }) {
  if (!t.sleep) return null;
  return (
    <Section title={S.trends.sleep} footer={S.trends.sleepFooter(t.sleep.shortDays + t.sleep.otherDays)}>
      <Card style={styles.bars}>
        <Rating label={S.trends.shortNight(SHORT_NIGHT_HOURS)} value={t.sleep.short} />
        <Rating label={S.trends.otherNight(SHORT_NIGHT_HOURS)} value={t.sleep.other} color={colors.faint} />
      </Card>
    </Section>
  );
}

function Rating({ label, value, color }: { label: string; value: number; color?: string }) {
  const shown = value.toFixed(1);
  return <BarRow label={label} value={value} max={5} shown={shown} color={color} accessibilityLabel={`${label}. ${shown}${S.trends.outOf5}`} />;
}

const styles = StyleSheet.create({
  bars: { gap: space.md + 2 },
});
