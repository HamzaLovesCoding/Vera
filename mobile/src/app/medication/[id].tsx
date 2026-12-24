import { Stack, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';

import { TimePicker } from '../../../modules/vera-reminders';
import { S } from '../../copy/strings';
import { daysLabel, minutesLabel, WEEK, weekday } from '../../meds/display';
import { EVERY_DAY, MAX_SLOTS, type Medication, slotsFor } from '../../meds/schedule';
import { useMeds } from '../../store/meds';
import { Button, Card, ErrorText, Field, Icon, ListGroup, ListRow, Screen, Section, styles as ui, ToggleRow } from '../../ui/components';
import { goBack } from '../../ui/nav';
import { colors, font, space, type } from '../../ui/theme';

const EIGHT_AM = 8 * 60;
const FOUR_HOURS = 4 * 60;
const blank = (): Medication => ({
  id: Date.now().toString(36),
  name: '',
  amount: '',
  times: [EIGHT_AM],
  days: EVERY_DAY,
  remind: true,
});

/** /medication/new adds one; any other id edits it. */
export default function EditMedication() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const existing = useMeds((m) => m.meds.find((x) => x.id === id));
  const [med, setMed] = useState<Medication>(() => existing ?? blank());
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const edit = (patch: Partial<Medication>) => setMed((m) => ({ ...m, ...patch }));
  const setTime = (i: number, t: number) => setMed((m) => ({ ...m, times: m.times.map((x, j) => (j === i ? t : x)) }));

  async function run(work: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await work();
      goBack();
    } catch {
      setError(S.meds.saveFailed);
      setBusy(false);
    }
  }

  function save() {
    const next = { ...med, name: med.name.trim(), amount: med.amount.trim(), times: [...new Set(med.times)].sort((a, b) => a - b) };
    if (!next.name) return setError(S.meds.needName);
    if (!next.days.length) return setError(S.meds.needDay);
    const { meds, save: store } = useMeds.getState();
    if (slotsFor([...meds.filter((m) => m.id !== next.id), next]).length > MAX_SLOTS) return setError(S.meds.tooMany);
    void run(() => store(next));
  }

  function remove() {
    Alert.alert(S.meds.removeTitle(med.name), S.meds.removeBody, [
      { text: S.cancel, style: 'cancel' },
      { text: S.meds.remove, style: 'destructive', onPress: () => void run(() => useMeds.getState().remove(med.id)) },
    ]);
  }

  return (
    <Screen>
      <Stack.Screen options={{ title: existing ? S.meds.edit : S.meds.add }} />
      <Card>
        <Field label={S.meds.name} value={med.name} onChangeText={(name) => edit({ name })} autoCorrect={false} returnKeyType="done" />
        <Field
          label={S.meds.amount}
          placeholder={S.meds.amountPlaceholder}
          value={med.amount}
          onChangeText={(amount) => edit({ amount })}
          returnKeyType="done"
        />
      </Card>

      <Section title={S.meds.times}>
        <ListGroup plain>
          {med.times.map((t, i) => (
            <View key={i} style={[ui.listRow, { paddingVertical: space.sm }]}>
              <Text style={[ui.rowTitle, { flex: 1 }]}>{med.times.length > 1 ? S.meds.timeN(i + 1) : S.meds.time}</Text>
              {TimePicker ? (
                <TimePicker
                  minutes={t}
                  label={S.meds.timeN(i + 1)}
                  tint={colors.primary}
                  onPick={(e) => setTime(i, e.nativeEvent.minutes)}
                  style={styles.picker}
                />
              ) : (
                <Text style={ui.hint}>{minutesLabel(t)}</Text>
              )}
              {med.times.length > 1 ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={S.meds.removeTime(minutesLabel(t))}
                  hitSlop={12}
                  onPress={() => edit({ times: med.times.filter((_, j) => j !== i) })}
                >
                  <Icon name="close-circle" size={22} color={colors.faint} />
                </Pressable>
              ) : null}
            </View>
          ))}
          <ListRow
            title={S.meds.addTime}
            right={<Icon name="add" size={20} color={colors.text} />}
            onPress={() => edit({ times: [...med.times, (med.times.at(-1)! + FOUR_HOURS) % 1440] })}
          />
        </ListGroup>
      </Section>

      <Section title={S.meds.days}>
        <Card>
          <View style={styles.week}>
            {WEEK.map((d) => {
              const on = med.days.includes(d);
              return (
                <Pressable
                  key={d}
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: on }}
                  accessibilityLabel={weekday(d, 'long')}
                  hitSlop={{ top: 8, bottom: 8 }}
                  onPress={() => edit({ days: on ? med.days.filter((x) => x !== d) : [...med.days, d] })}
                  style={[styles.day, on && styles.dayOn]}
                >
                  <Text style={[styles.dayText, on && { color: colors.onInk }]}>{weekday(d, 'narrow')}</Text>
                </Pressable>
              );
            })}
          </View>
          <Text style={[ui.hint, { textAlign: 'center' }]}>{med.days.length ? daysLabel(med.days) : S.meds.noDays}</Text>
        </Card>
      </Section>

      <Section footer={S.meds.remindFooter}>
        <ListGroup>
          <ToggleRow grouped icon="notifications-outline" label={S.meds.remind} value={med.remind} onChange={(remind) => edit({ remind })} />
        </ListGroup>
      </Section>

      {error ? <ErrorText>{error}</ErrorText> : null}
      <View style={{ gap: space.sm, marginTop: space.sm }}>
        <Button label={S.save} onPress={save} busy={busy} />
        {existing ? <Button variant="quiet" label={S.meds.remove} disabled={busy} onPress={remove} /> : null}
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  picker: { width: 116, height: 40 },
  week: { flexDirection: 'row', justifyContent: 'space-between' },
  day: { width: 40, height: 40, borderRadius: 20, backgroundColor: colors.surfaceAlt, alignItems: 'center', justifyContent: 'center' },
  dayOn: { backgroundColor: colors.ink },
  dayText: { fontFamily: font.semibold, fontSize: type.small, color: colors.muted },
});
