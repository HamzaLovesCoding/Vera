import * as Haptics from 'expo-haptics';
import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, Easing, Text, View } from 'react-native';

import type { Breathing as Plan } from '../api/types';
import { badgeConnected, sendBadgeBreathing, stopBadgeHaptic } from '../badge/ble';
import { S } from '../copy/strings';
import { Body, Button, Card, Heading } from './components';
import { colors, font, space, type } from './theme';

/** Used when the coach is unreachable; same as the ML service's default (4 s in, 6 s out, 6 breaths). */
export const DEFAULT_BREATHING: Plan = { inhale_ms: 4000, exhale_ms: 6000, cycles: 6 };

const SMALL = 0.55;

/**
 * Paced breathing: a circle that grows on the in-breath and shrinks on the out-breath, a light tap on the
 * phone at each change, and the same rhythm on the badge motor when one is connected. With Reduce Motion on,
 * the circle stays still and only the words change.
 */
export function Breathing({ plan, onDone }: { plan: Plan; onDone: (completed: boolean) => void }) {
  const [scale] = useState(() => new Animated.Value(SMALL));
  const [step, setStep] = useState<{ breath: number; inhale: boolean } | null>({ breath: 0, inhale: true });
  const [onBadge] = useState(badgeConnected);
  const finished = useRef(false);

  useEffect(() => {
    let reduceMotion = false;
    void AccessibilityInfo.isReduceMotionEnabled().then((v) => (reduceMotion = v));
    if (onBadge) void sendBadgeBreathing(plan.inhale_ms, plan.exhale_ms, plan.cycles);

    let timer: ReturnType<typeof setTimeout>;
    const run = (breath: number, inhale: boolean) => {
      if (breath >= plan.cycles) {
        finished.current = true;
        setStep(null);
        return;
      }
      setStep({ breath, inhale });
      void Haptics.impactAsync(inhale ? Haptics.ImpactFeedbackStyle.Medium : Haptics.ImpactFeedbackStyle.Light);
      const ms = inhale ? plan.inhale_ms : plan.exhale_ms;
      if (!reduceMotion) {
        Animated.timing(scale, {
          toValue: inhale ? 1 : SMALL,
          duration: ms,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: true,
        }).start();
      }
      timer = setTimeout(() => (inhale ? run(breath, false) : run(breath + 1, true)), ms);
    };
    run(0, true);
    return () => {
      clearTimeout(timer);
      scale.stopAnimation();
      // Leaving early: don't let the badge keep buzzing in someone's pocket.
      if (onBadge && !finished.current) void stopBadgeHaptic();
    };
  }, [plan, onBadge, scale]);

  if (!step) {
    return (
      <Card tone="sage">
        <Body>{S.breathing.finished}</Body>
        <Button label={S.next} onPress={() => onDone(true)} />
      </Card>
    );
  }

  const label = step.inhale ? S.breathing.inhale : S.breathing.exhale;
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
            backgroundColor: colors.sageMid,
            transform: [{ scale }],
          }}
        />
        <Text
          accessibilityLiveRegion="polite"
          style={{ position: 'absolute', fontSize: type.large, fontFamily: font.semibold, color: colors.sageText }}
        >
          {label}
        </Text>
      </View>
      <Body muted center>
        {S.breathing.left(plan.cycles - step.breath)}
      </Body>
      {onBadge ? <Body muted center>{S.breathing.onBadge}</Body> : null}
      <Button
        variant="secondary"
        label={S.breathing.stop}
        onPress={() => {
          onDone(false);
        }}
      />
      <View style={{ height: space.xs }} />
    </Card>
  );
}
