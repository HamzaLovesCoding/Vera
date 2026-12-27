import { router, useFocusEffect } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { api } from '../../../api/client';
import type { CheckIn, CopingStrategy, Entry, HealthDay } from '../../../api/types';
import { S } from '../../../copy/strings';
import { capital } from '../../../journal/display';
import { distress, during, harder, helped, type PartOfDay, type Range, SHORT_NIGHT_HOURS, type SoundSource, sounds } from '../../../journal/trends';
import { useSession } from '../../../store/session';
import { Figure, RatingChart, Stat } from '../../../ui/charts';
import {
  Block,
  Body,
  Button,
  Card,
  ErrorText,
  Heading,
  type IconName,
  IconTile,
  ListGroup,
  ListRow,
  Screen,
  Spinner,
  SyntheticNote,
  Tabs,
} from '../../../ui/components';
import { colors, space } from '../../../ui/theme';

type Data = { entries: Entry[]; checkins: CheckIn[]; health: HealthDay[]; at: Date };
const RANGES: Range[] = [7, 28, 84];

const IDEA_ICON: Record<CopingStrategy, IconName> = {
  breathe_more: 'leaf-outline',
  hum: 'musical-note-outline',
  grounding: 'eye-outline',
  music: 'headset-outline',
  reach_out: 'chatbubble-outline',
  postpone: 'time-outline',
  check_reminder: 'ear-outline',
};
const PART_ICON: Record<PartOfDay, IconName> = {
  morning: 'partly-sunny-outline',
  afternoon: 'sunny-outline',
  evening: 'cloudy-night-outline',
  night: 'moon-outline',
};

const SOURCE_ICON: Record<SoundSource, IconName> = {
  device: 'tv-outline',
  person: 'people-outline',
  own: 'mic-outline',
  unsure: 'help-circle-outline',
};
const SITUATION_ICON: Record<string, IconName> = {
  'poor sleep': 'bed-outline',
  'crowded place': 'people-outline',
  'work stress': 'briefcase-outline',
  'loud noise': 'volume-high-outline',
  conflict: 'chatbubbles-outline',
  'being alone': 'person-outline',
  caffeine: 'cafe-outline',
};

/**
 * Four questions the person might have: how have I been, what helps me, what tends to be going on when it's harder, and
 * where the sounds I checked came from. What a clinician needs is on the dashboard (docs/DECISIONS.md D55).
 */
export default function TrendsPage() {
  const user = useSession((s) => s.user);
  const sharesHealth = !!user?.health_sharing_enabled;
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState(false);

  const load = useCallback(() => {
    Promise.all([
      api.get<Entry[]>('/journal/entries'),
      api.get<CheckIn[]>('/checkins'),
      sharesHealth ? api.get<HealthDay[]>('/health/daily') : [],
    ])
      .then(([entries, checkins, health]) => {
        setData({ entries, checkins, health, at: new Date() });
        setError(false);
      })
      .catch(() => setError(true));
  }, [sharesHealth]);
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
  if (!data) return <Screen inTab><Spinner /></Screen>;

  return (
    <Screen inTab>
      {data.entries.length || data.checkins.length ? (
        <>
          <Been data={data} />
          <Helped data={data} />
          <Harder data={data} sharesHealth={sharesHealth} />
          <Sounds data={data} />
        </>
      ) : (
        <Card style={{ gap: space.md }}>
          <IconTile name="stats-chart-outline" />
          <View style={{ gap: space.xs }}>
            <Heading>{S.trends.emptyTitle}</Heading>
            <Body muted>{S.trends.empty}</Body>
          </View>
          <Button label={S.home.quickLog} onPress={() => router.push('/quicklog')} />
        </Card>
      )}
      {user?.is_synthetic ? <SyntheticNote /> : null}
    </Screen>
  );
}

/** Ratings go back into the words people tap when they give them. */
const level = (rating: number) => S.distress.short[Math.round(rating) - 1];
const LEVELS = [1, 3, 5].map((at) => ({ at, label: level(at) }));

function Been({ data }: { data: Data }) {
  const [range, setRange] = useState<Range>(28);
  const [selected, setSelected] = useState<number | null>(null);
  const { avg, n, change, buckets } = useMemo(() => distress(data.entries, range, data.at), [data, range]);

  const day = (d: Date) => d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  const picked = selected == null ? null : buckets[selected];
  const value = picked ? picked.avg : avg;
  const label = !picked
    ? S.trends.average
    : range === 7
      ? picked.from.toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' })
      : S.trends.weekOf(day(picked.from));
  // Always one line, so the chart doesn't jump under the finger.
  const detail = picked
    ? picked.n
      ? S.trends.from(S.trends.reflections(picked.n))
      : ' '
    : change
      ? S.trends.change[change](S.trends.ranges[range])
      : n
        ? S.trends.from(S.trends.reflections(n))
        : range === 84
          ? ' '
          : S.trends.tryLonger;
  const { from, to } = picked ?? { from: buckets[0].from, to: buckets[buckets.length - 1].to };
  const totals = useMemo(() => during(data.entries, data.health, from, to), [data, from, to]);
  const shown = value == null ? S.trends.nothingLogged : level(value);

  return (
    <Block title={S.trends.been} detail={S.trends.beenDetail}>
      <Card style={{ gap: space.lg }}>
        <Tabs
          value={`${range}`}
          onChange={(v) => {
            setRange(Number(v) as Range);
            // The same column is a different day or week in another range.
            setSelected(null);
          }}
          tabs={RANGES.map((r) => ({ value: `${r}`, label: S.trends.ranges[r] }))}
        />
        <Figure label={label} value={shown} detail={detail} />
        <RatingChart
          columns={buckets.map((b) => ({
            value: b.avg,
            tick: range === 7 ? b.from.toLocaleDateString(undefined, { weekday: 'narrow' }) : range === 28 ? day(b.from) : undefined,
          }))}
          levels={LEVELS}
          selected={selected}
          onSelect={setSelected}
          start={day(buckets[0].from)}
          end={range === 84 ? S.trends.thisWeek : S.trends.today}
          accessibilityLabel={S.trends.chartLabel}
          accessibilityValue={[label, shown, detail.trim()].filter(Boolean).join('. ')}
        />
        {/* These follow the chart, so picking a week shows that week's. */}
        <View style={styles.stats}>
          <Stat value={totals.n ? S.trends.calmerOf(totals.calmer, totals.n) : S.trends.none} label={S.trends.calmer} />
          {data.health.length ? <Stat value={totals.sleep == null ? S.trends.none : S.trends.sleepTime(totals.sleep)} label={S.trends.sleep} /> : null}
        </View>
      </Card>
    </Block>
  );
}

function Helped({ data }: { data: Data }) {
  const { checkins, ideas } = useMemo(() => helped(data.checkins, data.at), [data]);
  if (!checkins && !ideas.length) return null;
  return (
    <Block title={S.trends.helped} detail={S.trends.helpedDetail}>
      <ListGroup>
        {ideas.map((i) => (
          <ListRow
            key={i.strategy}
            strong
            icon={IDEA_ICON[i.strategy]}
            title={S.coping.strategies[i.strategy].title}
            subtitle={S.trends.ideaDetail(i.helped, i.tried)}
          />
        ))}
        {checkins ? (
          <ListRow strong icon="scan-outline" title={S.trends.checkingIn} subtitle={S.trends.checkingInDetail(checkins.lower, checkins.n)} />
        ) : null}
      </ListGroup>
    </Block>
  );
}

function Harder({ data, sharesHealth }: { data: Data; sharesHealth: boolean }) {
  const { n, time, situations, shortNights } = useMemo(() => harder(data.entries, data.health, data.at), [data]);
  // On its own, the Apple Health row would sit under a heading about patterns that aren't there yet.
  if (!time && !situations.length && !shortNights) return null;
  return (
    <Block title={S.trends.harder} detail={S.trends.harderDetail}>
      <ListGroup>
        {time ? <ListRow strong icon={PART_ICON[time.part]} title={S.trends.parts[time.part]} subtitle={S.trends.timeDetail(time.n, n)} /> : null}
        {situations.map((s) => (
          <ListRow
            key={s.label}
            strong
            icon={SITUATION_ICON[s.label] ?? 'bookmark-outline'}
            title={S.trends.situations[s.label] ?? capital(s.label)}
            subtitle={S.trends.situationDetail(s.n, n)}
          />
        ))}
        {shortNights ? <ListRow strong icon="bed-outline" title={S.trends.shortNights} subtitle={S.trends.shortNightsDetail(SHORT_NIGHT_HOURS)} /> : null}
        {sharesHealth ? null : (
          <ListRow strong icon="heart-outline" title={S.trends.addHealth} subtitle={S.trends.addHealthSub} onPress={() => router.push('/settings/health')} />
        )}
      </ListGroup>
    </Block>
  );
}

function Sounds({ data }: { data: Data }) {
  const found = useMemo(() => sounds(data.checkins, data.at), [data]);
  if (!found) return null;
  return (
    <Block title={S.trends.sounds} detail={S.trends.soundsDetail}>
      <ListGroup>
        {found.sources.map((s) => (
          <ListRow key={s.source} strong icon={SOURCE_ICON[s.source]} title={S.trends.soundSources[s.source]} subtitle={S.trends.soundTimes(s.n, found.n)} />
        ))}
      </ListGroup>
    </Block>
  );
}

const styles = StyleSheet.create({
  stats: { flexDirection: 'row', gap: space.md, borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.border, paddingTop: space.md },
});
