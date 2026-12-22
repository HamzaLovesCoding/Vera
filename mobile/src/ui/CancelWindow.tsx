import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Animated, AppState, Easing, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import Svg, { Circle } from 'react-native-svg';

import { S } from '../copy/strings';
import { Body, Button } from './components';
import { colors, font, radius, space, type } from './theme';

export const CANCEL_WINDOW_SECONDS = 5;

/**
 * Full-screen 5-second countdown with one huge Cancel button. Nothing is
 * sent or dialled until it reaches zero.
 */
export function CancelWindow({
  title,
  line,
  detail,
  onElapsed,
  onCancel,
}: {
  title: string;
  line: (secondsLeft: number) => string;
  detail: string;
  onElapsed: () => void;
  onCancel: () => void;
}) {
  const [left, setLeft] = useState(CANCEL_WINDOW_SECONDS);
  const fired = useRef(false);
  const progress = useState(() => new Animated.Value(1))[0];
  const beat = useState(() => new Animated.Value(1))[0];

  useFocusEffect(
    useCallback(() => {
      let timer: ReturnType<typeof setInterval> | undefined;
      function stop() {
        clearInterval(timer);
        timer = undefined;
        progress.stopAnimation();
      }
      function sync() {
        stop();
        if (fired.current || AppState.currentState !== 'active') return;
        // Returning from another route or the lock screen restores all five seconds.
        let remaining = CANCEL_WINDOW_SECONDS;
        setLeft(remaining);
        progress.setValue(1);
        Animated.timing(progress, {
          toValue: 0,
          duration: CANCEL_WINDOW_SECONDS * 1000,
          easing: Easing.linear,
          useNativeDriver: false,
        }).start();
        const tick = setInterval(() => {
          if (timer !== tick || fired.current || AppState.currentState !== 'active') return;
          setLeft(--remaining);
          if (remaining === 0) {
            fired.current = true;
            stop();
            onElapsed();
          }
        }, 1000);
        timer = tick;
      }
      const sub = AppState.addEventListener('change', sync);
      sync();
      return () => {
        sub.remove();
        stop();
      };
    }, [onElapsed, progress]),
  );

  function cancel() {
    if (fired.current) return;
    fired.current = true;
    onCancel();
  }

  useEffect(() => {
    // A soft beat on each second so the countdown is felt, not just read.
    Animated.sequence([
      Animated.timing(beat, { toValue: 1.08, duration: 140, useNativeDriver: true }),
      Animated.spring(beat, { toValue: 1, useNativeDriver: true, speed: 20, bounciness: 8 }),
    ]).start();
  }, [left, beat]);

  const n = Math.max(left, 0);
  return (
    <SafeAreaView style={styles.root}>
      <View style={styles.top}>
        <Text accessibilityRole="header" style={styles.title}>
          {title}
        </Text>
        <Animated.View style={[styles.dial, { transform: [{ scale: beat }] }]}>
          {/* The logo's dotted sensor orbit, around the count. */}
          <Svg width={DIAL} height={DIAL} viewBox="0 0 200 200" style={StyleSheet.absoluteFill}>
            <Circle cx={100} cy={100} r={96} fill={colors.lavender} />
            <Circle cx={100} cy={100} r={86} stroke={colors.lavenderStrong} strokeWidth={2.6} strokeLinecap="round" strokeDasharray="0.1 7" fill="none" />
          </Svg>
          <View style={styles.dialInner}>
            <Text style={styles.count} accessibilityElementsHidden importantForAccessibility="no">
              {n}
            </Text>
          </View>
        </Animated.View>
        <Text accessibilityLiveRegion="assertive" style={styles.line}>
          {line(n)}
        </Text>
        <View style={styles.track}>
          <Animated.View
            style={[styles.fill, { width: progress.interpolate({ inputRange: [0, 1], outputRange: ['0%', '100%'] }) }]}
          />
        </View>
        <Body muted center>
          {detail}
        </Body>
      </View>
      <Button big icon="close" label={S.safety.cancelBig} variant="secondary" onPress={cancel} />
    </SafeAreaView>
  );
}

const DIAL = 184;

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg, padding: space.lg, justifyContent: 'space-between' },
  top: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: space.lg },
  title: { fontFamily: font.display, fontSize: type.large + 3, color: colors.text, textAlign: 'center' },
  dial: {
    width: DIAL,
    height: DIAL,
    borderRadius: DIAL / 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dialInner: {
    width: DIAL - 48,
    height: DIAL - 48,
    borderRadius: (DIAL - 48) / 2,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  count: { fontFamily: font.display, fontSize: 84, color: colors.primary, letterSpacing: -2 },
  line: { fontFamily: font.bold, fontSize: type.large + 3, color: colors.text, textAlign: 'center' },
  track: { width: '70%', height: 8, borderRadius: radius.pill, backgroundColor: colors.bgDeep, overflow: 'hidden' },
  fill: { height: 8, borderRadius: radius.pill, backgroundColor: colors.primary },
});
