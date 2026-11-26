import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet } from 'react-native';

import type { CheckIn, JournalItem, Reflection } from '../../../api/types';
import { isNotSure } from '../../../checkin/presentation';
import { AppText } from '../../../components/AppText';
import { Notice, NotSureBadge } from '../../../components/Banners';
import { Card } from '../../../components/Card';
import { Choice } from '../../../components/Choice';
import { DistressChart } from '../../../components/DistressChart';
import { Screen } from '../../../components/Screen';
import { distressPairs, filterJournal, rememberReflections, type KindFilter, type TypeFilter } from '../../../journal/model';
import { safeModelText } from '../../../language';
import { useSession } from '../../../state/session';
import { S } from '../../../strings';
import { colors } from '../../../theme';
import { daysAgo, formatDateTime } from '../../../util/format';

const RANGES = [7, 30, 90] as const;

function localTimeZone(): string | undefined {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch {
    return undefined;
  }
}

export default function Journal() {
  const { api } = useSession();
  const [items, setItems] = useState<JournalItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [kind, setKind] = useState<KindFilter>('all');
  const [type, setType] = useState<TypeFilter>('all');
  const [days, setDays] = useState<(typeof RANGES)[number]>(30);

  useFocusEffect(
    useCallback(() => {
      let alive = true;
      setError(null);
      api
        .journal({ from: daysAgo(days).toISOString(), tz: localTimeZone() })
        .then((res) => {
          if (!alive) return;
          rememberReflections(res);
          setItems(res);
        })
        .catch(() => alive && setError(S.common.errorNetwork));
      return () => {
        alive = false;
      };
    }, [api, days]),
  );

  const shown = useMemo(() => (items ? filterJournal(items, kind, type) : []), [items, kind, type]);
  const pairs = useMemo(() => (items ? distressPairs(items) : []), [items]);

  return (
    <Screen title={S.journal.title} back testID="journal-screen">
      <Choice<KindFilter>
        testID="journal-kind"
        label={S.journal.title}
        value={kind}
        onChange={(v) => {
          setKind(v);
          if (v === 'checkin') setType('all');
        }}
        options={[
          { value: 'all', label: S.journal.filterAll, accessibilityLabel: S.journal.filterKindA11y(S.journal.filterAll) },
          { value: 'checkin', label: S.journal.filterCheckins, accessibilityLabel: S.journal.filterKindA11y(S.journal.filterCheckins) },
          { value: 'reflection', label: S.journal.filterReflections, accessibilityLabel: S.journal.filterKindA11y(S.journal.filterReflections) },
        ]}
      />
      <Choice<string>
        testID="journal-range"
        value={String(days)}
        onChange={(v) => setDays(Number(v) as (typeof RANGES)[number])}
        options={RANGES.map((d) => ({ value: String(d), label: S.journal.range(d), accessibilityLabel: S.journal.rangeA11y(d) }))}
      />
      {kind !== 'checkin' ? (
        <Choice<TypeFilter>
          testID="journal-type"
          value={type}
          onChange={setType}
          options={[
            { value: 'all', label: S.journal.typeAll },
            { value: 'voice', label: S.quicklog.types.voice },
            { value: 'vision', label: S.quicklog.types.vision },
            { value: 'misreading', label: S.quicklog.types.misreading },
            { value: 'other', label: S.quicklog.types.other },
          ]}
        />
      ) : null}

      {kind !== 'reflection' && items ? <DistressChart points={pairs} /> : null}

      {error ? <Notice text={error} tone="notSure" /> : null}
      {!items && !error ? <ActivityIndicator size="large" color={colors.primary} accessibilityLabel={S.common.loading} /> : null}
      {items && shown.length === 0 ? <AppText variant="muted">{S.journal.empty}</AppText> : null}

      {shown.map((entry) =>
        entry.kind === 'checkin' ? <CheckinEntry key={`c-${entry.item.id}`} item={entry.item} at={entry.at} /> : <ReflectionEntry key={`r-${entry.item.id}`} item={entry.item} at={entry.at} />,
      )}
    </Screen>
  );
}

function distressText(before: number | null, after: number | null): string {
  if (before !== null && after !== null) return S.journal.distressPair(String(before), String(after));
  if (before !== null) return S.journal.distressPair(String(before), S.journal.noRating);
  if (after !== null) return S.journal.distressPair(S.journal.noRating, String(after));
  return '';
}

function CheckinEntry({ item, at }: { item: CheckIn; at: string }) {
  const { decryptJournalText } = useSession();
  const words = item.transcript_ciphertext && item.key_version ? decryptJournalText(item.transcript_ciphertext, item.key_version) : null;
  const locked = !!item.transcript_ciphertext && words === null;
  const distress = distressText(item.distress_before, item.distress_after);
  return (
    <Card testID="journal-checkin">
      <AppText variant="label">{`${S.journal.checkin} · ${formatDateTime(at)}`}</AppText>
      <AppText variant="body" bold>
        {item.speech_detected ? S.journal.speechYes : S.journal.speechNo}
      </AppText>
      {item.speech_detected && item.source_label ? <AppText variant="body">{S.checkin.sources[item.source_label] ?? S.checkin.sources.unknown}</AppText> : null}
      {isNotSure(item.audio_confidence) || (item.vision_confidence !== null && isNotSure(item.vision_confidence, item.vision_models_agree)) ? <NotSureBadge /> : null}
      {distress ? <AppText variant="body">{distress}</AppText> : null}
      {item.grounding_completed ? <AppText variant="muted">{S.journal.groundingDone}</AppText> : null}
      {words ? (
        <>
          <AppText variant="label">{S.journal.savedWords}</AppText>
          <AppText variant="body">{S.checkin.quote(words)}</AppText>
        </>
      ) : null}
      {locked ? <AppText variant="muted">{S.journal.locked}</AppText> : null}
    </Card>
  );
}

function ReflectionEntry({ item, at }: { item: Reflection; at: string }) {
  const router = useRouter();
  const { decryptJournalText } = useSession();
  const text = decryptJournalText(item.text_ciphertext, item.key_version);
  const theme = safeModelText(item.theme);
  const distress = distressText(item.distress_before, item.distress_after);
  const when = formatDateTime(at);
  return (
    <Pressable
      testID="journal-reflection"
      onPress={() => router.push({ pathname: '/journal/[id]', params: { id: item.id } })}
      accessibilityRole="button"
      accessibilityLabel={S.journal.openEntryA11y(when)}
      style={({ pressed }) => (pressed ? styles.pressed : null)}
    >
      <Card>
        <AppText variant="label">{`${S.journal.reflection} · ${when}`}</AppText>
        <AppText variant="body" bold>
          {S.quicklog.types[item.type] ?? S.quicklog.types.other}
          {theme ? ` · ${theme}` : ''}
        </AppText>
        {distress ? <AppText variant="body">{distress}</AppText> : item.extracted_distress ? <AppText variant="body">{S.journal.distressOne(item.extracted_distress)}</AppText> : null}
        {item.voice_location ? <AppText variant="body">{S.journal.voiceLocation[item.voice_location]}</AppText> : null}
        {item.triggers.length ? <AppText variant="muted">{`${S.journal.triggersLabel}: ${item.triggers.join(', ')}`}</AppText> : null}
        {text !== null ? (
          <AppText variant="body" numberOfLines={6}>
            {text}
          </AppText>
        ) : (
          <AppText variant="muted">{S.journal.locked}</AppText>
        )}
        {item.risk_flag ? <AppText variant="muted">{S.journal.supportNoted}</AppText> : null}
        {item.edited_at ? <AppText variant="muted">{S.journal.edited(formatDateTime(item.edited_at))}</AppText> : null}
      </Card>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  pressed: { opacity: 0.85 },
});
