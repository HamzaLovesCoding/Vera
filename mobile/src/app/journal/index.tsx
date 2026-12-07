import { router, useFocusEffect } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { Text, View } from 'react-native';

import { api } from '../../api/client';
import type { CheckIn, Entry } from '../../api/types';
import { S } from '../../copy/strings';
import { useSession } from '../../store/session';
import {
  Body,
  Card,
  DistressDots,
  ErrorText,
  IconCircle,
  type IconName,
  Pill,
  Row,
  Screen,
  SectionLabel,
  Spinner,
  SyntheticBanner,
  Tappable,
} from '../../ui/components';
import { colors, font, radius, space, type } from '../../ui/theme';

type Item = { kind: 'entry'; at: Date; entry: Entry } | { kind: 'checkin'; at: Date; checkin: CheckIn };

export default function Journal() {
  const user = useSession((s) => s.user);
  const [entries, setEntries] = useState<Entry[] | null>(null);
  const [checkins, setCheckins] = useState<CheckIn[]>([]);
  const [error, setError] = useState(false);
  const [loadedAt, setLoadedAt] = useState(0);

  useFocusEffect(
    useCallback(() => {
      Promise.all([api.get<Entry[]>('/journal/entries'), api.get<CheckIn[]>('/checkins')])
        .then(([e, c]) => {
          setEntries(e);
          setCheckins(c);
          setLoadedAt(Date.now());
          setError(false);
        })
        .catch(() => setError(true));
    }, []),
  );

  const items = useMemo<Item[]>(() => {
    const all: Item[] = [
      ...(entries ?? []).map((e) => ({ kind: 'entry' as const, at: new Date(e.occurred_at), entry: e })),
      ...checkins.map((c) => ({ kind: 'checkin' as const, at: new Date(c.created_at), checkin: c })),
    ];
    return all.sort((a, b) => b.at.getTime() - a.at.getTime());
  }, [entries, checkins]);

  const beforeAfter = useMemo(() => {
    const since = loadedAt - 30 * 86400_000;
    const rated = checkins.filter(
      (c) => c.distress_before && c.distress_after && new Date(c.created_at).getTime() >= since,
    );
    if (!rated.length) return null;
    const avg = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
    return {
      before: avg(rated.map((c) => c.distress_before!)),
      after: avg(rated.map((c) => c.distress_after!)),
      n: rated.length,
    };
  }, [checkins, loadedAt]);

  const themes = useMemo(() => themeTrend(entries ?? []), [entries]);

  if (error) return <Screen><ErrorText>{S.networkError}</ErrorText></Screen>;
  if (!entries) return <Screen><Spinner /></Screen>;

  return (
    <Screen>
      {user?.is_synthetic ? <SyntheticBanner /> : null}
      <Card tone="primarySoft" icon="trending-down-outline" title={S.journal.beforeAfterTitle}>
        {beforeAfter ? (
          <>
            <Body>{S.journal.beforeAfterBody(beforeAfter.before.toFixed(1), beforeAfter.after.toFixed(1), beforeAfter.n)}</Body>
            <Bar label={S.journal.before} value={beforeAfter.before} color={colors.faint} />
            <Bar label={S.journal.after} value={beforeAfter.after} color={colors.ink} />
          </>
        ) : (
          <Body muted>{S.journal.beforeAfterNone}</Body>
        )}
      </Card>

      <Card icon="git-branch-outline" title={S.journal.themesTitle}>
        {themes.length ? (
          <>
            <Body muted>{S.journal.themesHelp}</Body>
            {themes.map((t) => (
              <View key={t.theme} accessible style={{ gap: 2 }}>
                <Row style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
                  <Body style={{ fontFamily: font.semibold }}>{t.theme}</Body>
                  <Pill
                    tone={t.recent > t.before ? 'lavender' : 'sage'}
                    label={t.recent > t.before ? S.journal.themeMore : t.recent < t.before ? S.journal.themeFewer : S.journal.themeSame}
                  />
                </Row>
                <Body muted>{S.journal.themeLine(t.recent, t.before)}</Body>
              </View>
            ))}
          </>
        ) : (
          <Body muted>{S.journal.themesNone}</Body>
        )}
      </Card>

      {!items.length ? <Body muted>{S.journal.empty}</Body> : null}
      {items.map((it, i) => {
        const day = dayLabel(it.at);
        const header = i === 0 || dayLabel(items[i - 1].at) !== day ? <SectionLabel key={`h-${day}`}>{day}</SectionLabel> : null;
        const time = it.at.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
        return (
          <View key={it.kind === 'entry' ? it.entry.id : it.checkin.id} style={{ gap: space.sm }}>
            {header}
            {it.kind === 'entry' ? (
              <Tappable
                accessibilityLabel={`${S.types[it.entry.fields.type] ?? it.entry.fields.type}, ${it.entry.fields.theme}, ${time}`}
                onPress={() => router.push(`/journal/${it.entry.id}`)}
              >
                <Card>
                  <Row>
                    <IconCircle name={TYPE_ICON[it.entry.fields.type] ?? 'leaf-outline'} tone="lavender" size={40} />
                    <View style={{ flex: 1 }}>
                      <Body style={{ fontFamily: font.bold }}>{it.entry.fields.theme}</Body>
                      <Body muted style={{ fontSize: type.small }}>
                        {`${S.types[it.entry.fields.type] ?? it.entry.fields.type} · ${time}`}
                      </Body>
                    </View>
                    <DistressDots value={it.entry.fields.distress} />
                  </Row>
                  {it.entry.fields.triggers.length ? (
                    <Row style={{ flexWrap: 'wrap' }}>
                      {it.entry.fields.triggers.map((t) => (
                        <Pill key={t} label={t} />
                      ))}
                    </Row>
                  ) : null}
                </Card>
              </Tappable>
            ) : (
              <Card tone="sage">
                <Row>
                  <IconCircle name="scan-outline" tone="surface" size={40} />
                  <View style={{ flex: 1 }}>
                    <Body style={{ fontFamily: font.bold }}>{S.journal.checkin}</Body>
                    <Body muted style={{ fontSize: type.small }}>{time}</Body>
                  </View>
                </Row>
                <Body>{S.journal.distressChange(it.checkin.distress_before, it.checkin.distress_after)}</Body>
                <Body muted>
                  {it.checkin.speech_detected
                    ? S.journal.speechFrom(S.sources[it.checkin.source_label ?? 'unknown'] ?? S.sources.unknown)
                    : S.journal.speechNone}
                </Body>
              </Card>
            )}
          </View>
        );
      })}
    </Screen>
  );
}

const TYPE_ICON: Record<string, IconName> = {
  voice: 'ear-outline',
  vision: 'eye-outline',
  misreading: 'chatbubbles-outline',
  other: 'leaf-outline',
};

const WINDOW_MS = 21 * 86400_000;
const NOT_A_THEME = 'general reflection';

/** Theme counts for the last 3 weeks vs the 3 weeks before, biggest movers first. */
function themeTrend(entries: Entry[]) {
  const now = Date.now();
  const recent = new Map<string, number>();
  const before = new Map<string, number>();
  for (const e of entries) {
    const age = now - new Date(e.occurred_at).getTime();
    const theme = e.fields.theme;
    if (!theme || theme === NOT_A_THEME) continue;
    if (age <= WINDOW_MS) recent.set(theme, (recent.get(theme) ?? 0) + 1);
    else if (age <= 2 * WINDOW_MS) before.set(theme, (before.get(theme) ?? 0) + 1);
  }
  const total = [...recent.values()].reduce((a, b) => a + b, 0);
  if (total < 3) return [];
  return [...new Set([...recent.keys(), ...before.keys()])]
    .map((theme) => ({ theme, recent: recent.get(theme) ?? 0, before: before.get(theme) ?? 0 }))
    .sort((a, b) => Math.abs(b.recent - b.before) - Math.abs(a.recent - a.before) || b.recent - a.recent)
    .slice(0, 4);
}

function Bar({ label, value, color }: { label: string; value: number; color: string }) {
  return (
    <View accessible accessibilityLabel={`${label}: ${value.toFixed(1)} of 5`} style={{ gap: 6 }}>
      <Text style={{ fontFamily: font.semibold, fontSize: type.small, color: colors.text, fontVariant: ['tabular-nums'] }}>
        {`${label} · ${value.toFixed(1)}`}
      </Text>
      <View style={{ height: 8, backgroundColor: colors.surface, borderRadius: radius.pill }}>
        <View style={{ width: `${(value / 5) * 100}%`, height: 8, backgroundColor: color, borderRadius: radius.pill }} />
      </View>
    </View>
  );
}

function dayLabel(d: Date): string {
  return d.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
}
