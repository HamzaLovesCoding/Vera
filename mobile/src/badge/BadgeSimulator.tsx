/**
 * The on-screen badge: four labelled buttons, plus one realistic big button that uses the same
 * gesture timings as the real badge (GestureDetector). Long-pressing the title opens the hidden
 * demo scenario picker (only when EXPO_PUBLIC_DEMO_TOOLS is on).
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { AppText } from '../components/AppText';
import { Button } from '../components/Button';
import { Card } from '../components/Card';
import { DEMO_TOOLS } from '../config';
import { safeModelText } from '../language';
import { useDevice } from '../state/device';
import { useSession } from '../state/session';
import { S } from '../strings';
import { colors, MIN_TOUCH, radius, space } from '../theme';
import { useBadge } from './BadgeProvider';
import { GestureDetector, type DetectorSnapshot } from './gestureDetector';
import { BUILT_IN_CHECKIN_SCENARIOS, BUILT_IN_REFLECTION_SCENARIOS, type ScenarioOption } from './scenarios';
import { GESTURES, type Gesture } from './types';

const LABEL: Record<Gesture, string> = {
  single: S.simulator.single,
  long: S.simulator.long,
  double: S.simulator.double,
  triple: S.simulator.triple,
};

export function BadgeSimulator() {
  const { emit, feedback } = useBadge();
  const { prefs } = useDevice();
  const [snap, setSnap] = useState<DetectorSnapshot>({ pressed: false, pressStartedAt: null, tapCount: 0 });
  const [detected, setDetected] = useState<Gesture | null>(null);
  const [holdMs, setHoldMs] = useState(0);
  const [pickerOpen, setPickerOpen] = useState(false);

  const detector = useMemo(
    () =>
      new GestureDetector(
        (gesture) => {
          setDetected(gesture);
          emit(gesture, 'simulator');
        },
        undefined,
        undefined,
        setSnap,
      ),
    [emit],
  );
  useEffect(() => () => detector.reset(), [detector]);

  // Show how long the big button has been held (so the 2-second long press is easy to learn).
  useEffect(() => {
    if (!snap.pressed || snap.pressStartedAt === null) {
      setHoldMs(0);
      return;
    }
    const started = snap.pressStartedAt;
    const timer = setInterval(() => setHoldMs(Date.now() - started), 100);
    return () => clearInterval(timer);
  }, [snap.pressed, snap.pressStartedAt]);

  const status = snap.pressed
    ? S.simulator.holding((holdMs / 1000).toFixed(1))
    : snap.tapCount > 0
      ? S.simulator.taps(snap.tapCount)
      : detected
        ? S.simulator.detected(S.simulator.gesture[detected])
        : S.simulator.bigButtonHelp;

  const activeScenario = prefs.demoCheckinScenario ?? prefs.demoReflectionScenario;

  return (
    <Card tone="soft" testID="badge-simulator">
      <Pressable
        onLongPress={DEMO_TOOLS ? () => setPickerOpen(true) : undefined}
        delayLongPress={800}
        accessibilityRole="header"
        accessibilityLabel={S.simulator.title}
        accessibilityHint={DEMO_TOOLS ? S.simulator.titleA11yHint : undefined}
        accessibilityActions={DEMO_TOOLS ? [{ name: 'longpress', label: S.simulator.scenarioTitle }] : undefined}
        onAccessibilityAction={() => setPickerOpen(true)}
      >
        <AppText variant="heading">{S.simulator.title}</AppText>
      </Pressable>
      <AppText variant="muted">{S.simulator.body}</AppText>
      {DEMO_TOOLS && activeScenario ? (
        <AppText variant="small" color={colors.synthetic}>
          {S.simulator.scenarioActive(activeScenario)}
        </AppText>
      ) : null}

      <View style={styles.bigWrap}>
        <Pressable
          testID="badge-big-button"
          onPressIn={() => {
            feedback('tick');
            detector.pressIn();
          }}
          onPressOut={() => detector.pressOut()}
          accessibilityRole="button"
          accessibilityLabel={S.simulator.bigButtonA11y}
          style={[styles.bigButton, snap.pressed ? styles.bigPressed : null]}
        >
          <AppText variant="heading" color={colors.onPrimary} center>
            {S.simulator.bigButton}
          </AppText>
        </Pressable>
        <AppText variant="body" center accessibilityLiveRegion="polite" testID="badge-status">
          {status}
        </AppText>
      </View>

      <AppText variant="label">{S.simulator.tapToShow}</AppText>
      <View style={styles.grid}>
        {GESTURES.map((g) => (
          <Button key={g} testID={`sim-${g}`} label={LABEL[g]} variant="secondary" onPress={() => emit(g, 'simulator')} style={styles.gridButton} />
        ))}
      </View>

      {DEMO_TOOLS ? <ScenarioPicker visible={pickerOpen} onClose={() => setPickerOpen(false)} /> : null}
    </Card>
  );
}

function ScenarioPicker({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const { api } = useSession();
  const { prefs, setPrefs } = useDevice();
  const [checkins, setCheckins] = useState<ScenarioOption[]>(BUILT_IN_CHECKIN_SCENARIOS.map((name) => ({ name, about: null })));
  const [reflections, setReflections] = useState<ScenarioOption[]>(BUILT_IN_REFLECTION_SCENARIOS.map((name) => ({ name, about: null })));
  const [builtIn, setBuiltIn] = useState(false);
  const loaded = useRef(false);

  useEffect(() => {
    if (!visible || loaded.current) return;
    loaded.current = true;
    api
      .mlScenarios()
      .then((res) => {
        const toOptions = (rec?: Record<string, string>) =>
          Object.entries(rec ?? {}).map(([name, about]) => ({ name, about: safeModelText(about) }));
        const global = toOptions(res.scenarios.global);
        if (res.scenarios.checkin) setCheckins([...toOptions(res.scenarios.checkin), ...global]);
        if (res.scenarios.reflection) setReflections([...toOptions(res.scenarios.reflection), ...global]);
      })
      .catch(() => setBuiltIn(true));
  }, [visible, api]);

  const section = (title: string, options: ScenarioOption[], value: string | null, onPick: (v: string | null) => void) => (
    <View style={styles.section}>
      <AppText variant="heading">{title}</AppText>
      {[{ name: '', about: null }, ...options].map((opt) => {
        const selected = (value ?? '') === opt.name;
        const label = opt.name || S.simulator.scenarioRandom;
        return (
          <Pressable
            key={opt.name || 'random'}
            onPress={() => onPick(opt.name || null)}
            accessibilityRole="radio"
            accessibilityLabel={S.simulator.scenarioA11y(label)}
            accessibilityState={{ selected, checked: selected }}
            style={[styles.option, selected ? styles.optionSelected : null]}
          >
            <AppText variant="body" bold={selected} color={selected ? colors.onPrimary : colors.text}>
              {label}
            </AppText>
            {opt.about ? (
              <AppText variant="small" color={selected ? colors.onPrimary : colors.textMuted}>
                {opt.about}
              </AppText>
            ) : null}
          </Pressable>
        );
      })}
    </View>
  );

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose} transparent={false}>
      <View style={styles.modal}>
        <ScrollView contentContainerStyle={styles.modalContent}>
          <AppText variant="title">{S.simulator.scenarioTitle}</AppText>
          <AppText variant="muted">{S.simulator.scenarioHelp}</AppText>
          {builtIn ? <AppText variant="small">{S.simulator.scenarioBuiltIn}</AppText> : null}
          {section(S.simulator.scenarioCheckins, checkins, prefs.demoCheckinScenario, (v) => setPrefs({ demoCheckinScenario: v }))}
          {section(S.simulator.scenarioReflections, reflections, prefs.demoReflectionScenario, (v) =>
            setPrefs({ demoReflectionScenario: v }),
          )}
        </ScrollView>
        <View style={styles.modalFooter}>
          <Button label={S.common.close} onPress={onClose} />
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  bigWrap: { alignItems: 'center', gap: space.sm, paddingVertical: space.sm },
  bigButton: {
    width: 148,
    height: 148,
    borderRadius: 74,
    backgroundColor: colors.primary,
    borderWidth: 6,
    borderColor: colors.primarySoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  bigPressed: { backgroundColor: colors.primaryPressed, transform: [{ scale: 0.97 }] },
  grid: { gap: space.sm },
  gridButton: { minHeight: MIN_TOUCH },
  modal: { flex: 1, backgroundColor: colors.background, paddingTop: space.xl },
  modalContent: { padding: space.lg, gap: space.md, maxWidth: 720, width: '100%', alignSelf: 'center' },
  modalFooter: { padding: space.lg, borderTopWidth: 1, borderTopColor: colors.border },
  section: { gap: space.sm },
  option: {
    minHeight: MIN_TOUCH,
    borderRadius: radius.md,
    borderWidth: 2,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    padding: space.md,
    gap: 2,
  },
  optionSelected: { backgroundColor: colors.primary, borderColor: colors.primary },
});
