import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Alert, AppState, Linking, Pressable, StyleSheet, Text, View } from 'react-native';

import { remindersAvailable } from '../../../../modules/vera-reminders';
import { S } from '../../../copy/strings';
import { vibrate } from '../../../feedback/haptics';
import { dayKey } from '../../../health/days';
import { daysLabel, minutesLabel } from '../../../meds/display';
import { type Dose, dosesOn, type Medication, upNext } from '../../../meds/schedule';
import { useMeds } from '../../../store/meds';
import { useSession } from '../../../store/session';
import {
  Body,
  Button,
  Card,
  Heading,
  Icon,
  IconTile,
  ListGroup,
  ListRow,
  Row,
  Screen,
  Spinner,
  styles as ui,
  SyntheticNote,
} from '../../../ui/components';
import { colors, font, outline, radius, space, type } from '../../../ui/theme';

const add = () => router.push('/medication/new');

/** The time, kept current while this page is on screen, so "next" and "today" don't go stale. */
function useNow() {
  const [now, setNow] = useState(() => new Date());
  useFocusEffect(
    useCallback(() => {
      const tick = () => {
        setNow(new Date());
        void useMeds.getState().checkPermission();
      };
      tick();
      const timer = setInterval(() => setNow(new Date()), 30_000);
      const sub = AppState.addEventListener('change', (st) => st === 'active' && tick());
      return () => {
        clearInterval(timer);
        sub.remove();
      };
    }, []),
  );
  return now;
}

export default function MedicationPage() {
  const synthetic = useSession((s) => !!s.user?.is_synthetic);
  const { owner, meds, log, permission } = useMeds();
  const now = useNow();

  if (!remindersAvailable) return <Screen inTab><Body muted>{S.meds.unavailable}</Body></Screen>;
  if (!owner) return <Screen inTab><Spinner /></Screen>;
  if (!meds.length)
    return (
      <Screen inTab>
        <Card style={{ gap: space.md }}>
          <IconTile name="notifications-outline" />
          <View style={{ gap: space.xs }}>
            <Heading>{S.meds.emptyTitle}</Heading>
            <Body muted>{S.meds.empty}</Body>
          </View>
          <Button label={S.meds.add} onPress={add} />
        </Card>
        {synthetic ? <SyntheticNote /> : null}
      </Screen>
    );

  const doses = dosesOn(meds, now);
  const taken = log[dayKey(now)] ?? {};
  const marked = doses.filter((d) => taken[d.key] != null).length;
  const next = upNext(doses, taken, now);
  return (
    <Screen inTab>
      {permission !== 'granted' && meds.some((m) => m.remind) ? <PermissionRow asked={permission === 'denied'} /> : null}
      <Block title={S.meds.today} right={doses.length ? <Text style={styles.progress}>{S.meds.progress(marked, doses.length)}</Text> : null}>
        {doses.length ? (
          <ListGroup>
            {doses.map((d) => (
              <DoseRow
                key={d.key}
                dose={d}
                at={taken[d.key]}
                status={next?.doses.includes(d) ? (next.due ? S.meds.dueNow : S.meds.next) : undefined}
              />
            ))}
          </ListGroup>
        ) : (
          <Card>
            <Body muted>{S.meds.nothingToday}</Body>
          </Card>
        )}
      </Block>
      <Block title={S.meds.yours} right={<AddButton />}>
        <ListGroup plain>
          {meds.map((m) => (
            <MedRow key={m.id} med={m} />
          ))}
        </ListGroup>
      </Block>
      {synthetic ? <SyntheticNote /> : null}
    </Screen>
  );
}

/** One of the page's two parts. The heading is bold because it's what people scan for here. */
function Block({ title, right, children }: { title: string; right?: React.ReactNode; children: React.ReactNode }) {
  return (
    <View style={styles.block}>
      <Row style={styles.blockHead}>
        <Text style={styles.blockTitle} accessibilityRole="header">
          {title}
        </Text>
        {right}
      </Row>
      {children}
    </View>
  );
}

function AddButton() {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={S.meds.add}
      hitSlop={8}
      onPress={add}
      style={({ pressed }) => [styles.add, pressed && { backgroundColor: colors.surfaceAlt }]}
    >
      <Icon name="add" size={18} color={colors.text} />
      <Text style={styles.addText}>{S.meds.addShort}</Text>
    </Pressable>
  );
}

/** iOS shows its question once. After a no, only the Settings app can change it. */
function PermissionRow({ asked }: { asked: boolean }) {
  return (
    <ListGroup>
      <ListRow
        icon="notifications-off-outline"
        title={S.meds.notificationsOff}
        subtitle={asked ? S.meds.openSettings : S.meds.allow}
        onPress={() => void (asked ? Linking.openSettings() : useMeds.getState().askPermission())}
      />
    </ListGroup>
  );
}

/** `status` marks the one to look at: what's due now, or else what's next. */
function DoseRow({ dose, at, status }: { dose: Dose; at?: number; status?: string }) {
  const done = at != null;
  // One or the other, so the row keeps its height when it's marked.
  const detail = done ? S.meds.takenAt(minutesLabel(at)) : dose.med.amount;
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityState={{ checked: done }}
      accessibilityLabel={[dose.med.name, minutesLabel(dose.time), status, detail].filter(Boolean).join('. ')}
      accessibilityHint={done ? S.meds.unmarkHint : S.meds.markHint}
      onPress={() => {
        void vibrate('press');
        useMeds.getState().toggleDose(dose.key).catch(() => Alert.alert(S.meds.saveFailed));
      }}
      style={({ pressed }) => [ui.listRow, styles.row, pressed && { backgroundColor: colors.surfaceAlt }]}
    >
      {/* As wide as an icon tile, so the divider lines up. */}
      <View style={styles.checkBox}>
        <View style={[styles.check, done && styles.checked]}>{done ? <Icon name="checkmark" size={18} color={colors.onPrimary} /> : null}</View>
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={[styles.name, done && styles.quiet]}>{dose.med.name}</Text>
        {detail ? <Text style={ui.hint}>{detail}</Text> : null}
      </View>
      <View style={{ alignItems: 'flex-end', gap: 2 }}>
        <Text style={[styles.time, done && styles.quiet]}>{minutesLabel(dose.time)}</Text>
        {status ? <Text style={styles.status}>{status}</Text> : null}
      </View>
    </Pressable>
  );
}

function MedRow({ med }: { med: Medication }) {
  return (
    <ListRow
      strong
      title={med.name}
      subtitle={`${daysLabel(med.days)} · ${med.times.map(minutesLabel).join(', ')}`}
      detail={med.remind ? undefined : S.meds.remindersOff}
      onPress={() => router.push(`/medication/${med.id}`)}
    />
  );
}

const styles = StyleSheet.create({
  block: { gap: space.sm + 4, marginTop: space.sm },
  // As tall as the Add button, so both headings sit the same distance above their list.
  blockHead: { justifyContent: 'space-between', minHeight: 36, paddingHorizontal: space.xs },
  blockTitle: { flex: 1, fontFamily: font.extrabold, fontSize: type.large + 3, color: colors.text, letterSpacing: -0.4 },
  progress: { fontFamily: font.semibold, fontSize: type.small, color: colors.muted, fontVariant: ['tabular-nums'] },
  add: {
    ...outline,
    minHeight: 36,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
    paddingLeft: 10,
    paddingRight: 14,
    borderRadius: radius.pill,
    backgroundColor: colors.surface,
  },
  addText: { fontFamily: font.bold, fontSize: type.small, color: colors.text },
  row: { minHeight: 72 },
  name: { fontFamily: font.bold, fontSize: type.body, color: colors.text },
  time: { fontFamily: font.bold, fontSize: type.body, color: colors.text, fontVariant: ['tabular-nums'] },
  quiet: { fontFamily: font.semibold, color: colors.muted },
  status: { fontFamily: font.bold, fontSize: type.small, color: colors.primary, lineHeight: type.small * 1.4 },
  checkBox: { width: 40, alignItems: 'center' },
  check: {
    width: 28,
    height: 28,
    borderRadius: 14,
    borderWidth: 1.5,
    borderColor: colors.faint,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checked: { backgroundColor: colors.sageStrong, borderColor: colors.sageStrong },
});
