import * as Haptics from 'expo-haptics';
import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { AccessibilityInfo, Animated, AppState, Easing, Text, View } from 'react-native';

import type { Breathing as Plan } from '../api/types';
import { badgeConnected, sendBadgeInhale, stopBadgeHaptic } from '../badge/ble';
import { S } from '../copy/strings';
import { Body, Button, Card, Heading } from './components';
import { colors, font, space, type } from './theme';

/** Used when the coach is unreachable; same as the ML service's default (4 s in, 6 s out, 6 breaths). */
export const DEFAULT_BREATHING: Plan = { inhale_ms: 4000, exhale_ms: 6000, cycles: 6 };

const SMALL = 0.55;
/** One badge write buzzes for 2 s, so it is repeated through the in-breath. */
const BUZZ_MS = 2000;
/** The badge's 200 ms on + 200 ms off, copied on the phone so the two feel the same. */
const PULSE_MS = 400;

/**
 * Paced breathing: a ring that grows on the in-breath and shrinks on the out-breath. The badge and the phone
 * buzz on the in-breath only. With Reduce Motion on, the ring stays still and only the words change.
 *
 * Everything stops when the person taps Stop, leaves the screen, opens another one (988) or locks the phone.
 */
export function Breathing({
  plan,
  autoStart,
  onDone,
}: {
  plan: Plan;
  /** False when the words picked up may be threatening: the person starts it themselves. */
  autoStart: boolean;
  onDone: (completed: boolean) => void;
}) {
  const [scale] = useState(() => new Animated.Value(SMALL));
  const [state, setState] = useState<'ready' | 'running' | 'finished'>(autoStart ? 'running' : 'ready');
  const [step, setStep] = useState({ breath: 0, inhale: true });
  const [onBadge] = useState(badgeConnected);
  // The plan at the start of the exercise; a late answer from the coach must not restart it half way.
  const [{ inhale_ms, exhale_ms, cycles }] = useState(plan);

  const interrupt = useCallback(() => setState((s) => (s === 'running' ? 'ready' : s)), []);
  useFocusEffect(useCallback(() => interrupt, [interrupt]));
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'background') interrupt();
    });
    return () => sub.remove();
  }, [interrupt]);

  useEffect(() => {
    if (state !== 'running') return;
    let stopped = false;
    let reduceMotion = false;
    const timers = new Set<ReturnType<typeof setTimeout>>();
    const after = (ms: number, fn: () => void) => {
      const t = setTimeout(() => {
        timers.delete(t);
        fn();
      }, ms);
      timers.add(t);
    };

    const grow = (inhale: boolean) => {
      if (reduceMotion) return;
      Animated.timing(scale, {
        toValue: inhale ? 1 : SMALL,
        duration: inhale ? inhale_ms : exhale_ms,
        easing: Easing.inOut(Easing.sin),
        useNativeDriver: true,
      }).start();
    };
    const run = (breath: number) => {
      if (breath >= cycles) {
        setState('finished');
        return;
      }
      setStep({ breath, inhale: true });
      grow(true);
      for (let t = 0; t < inhale_ms; t += BUZZ_MS) after(t, () => void sendBadgeInhale());
      for (let t = 0; t < inhale_ms; t += PULSE_MS) {
        after(t, () => void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {}));
      }
      after(inhale_ms, () => {
        setStep({ breath, inhale: false });
        grow(false);
      });
      after(inhale_ms + exhale_ms, () => run(breath + 1));
    };

    void AccessibilityInfo.isReduceMotionEnabled()
      .catch(() => false)
      .then((v) => {
        if (stopped) return;
        reduceMotion = v;
        run(0);
      });
    return () => {
      stopped = true;
      timers.forEach(clearTimeout);
      scale.stopAnimation();
      scale.setValue(SMALL);
      // Don't let the badge finish its 2 s buzz in someone's pocket.
      void stopBadgeHaptic();
    };
  }, [state, scale, inhale_ms, exhale_ms, cycles]);

  if (state === 'finished') {
    return (
      <Card tone="sage">
        <Body>{S.breathing.finished}</Body>
        <Button label={S.next} onPress={() => onDone(true)} />
      </Card>
    );
  }

  const running = state === 'running';
  return (
    <Card tone="sage" style={{ alignItems: 'stretch' }}>
      <Heading>{S.breathing.title}</Heading>
      <Body muted>{S.breathing.intro}</Body>
      <View style={{ height: 240, alignItems: 'center', justifyContent: 'center' }}>
        <Animated.View
          style={{
            width: 220,
            height: 220,
            borderRadius: 110,
            borderWidth: 14,
            borderColor: colors.sageMid,
            transform: [{ scale }],
          }}
        />
        {running ? (
          <Text
            accessibilityLiveRegion="polite"
            style={{ position: 'absolute', fontSize: type.large, fontFamily: font.semibold, color: colors.sageText }}
          >
            {step.inhale ? S.breathing.inhale : S.breathing.exhale}
          </Text>
        ) : null}
      </View>
      {running ? (
        <Body muted center>
          {S.breathing.left(cycles - step.breath)}
        </Body>
      ) : null}
      {onBadge ? <Body muted center>{S.breathing.onBadge}</Body> : null}
      {running ? (
        <Button label={S.breathing.stop} onPress={() => onDone(false)} />
      ) : (
        <>
          <Button label={S.breathing.start} onPress={() => setState('running')} />
          <Button variant="secondary" label={S.skip} onPress={() => onDone(false)} />
        </>
      )}
      <View style={{ height: space.xs }} />
    </Card>
  );
}
