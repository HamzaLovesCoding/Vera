import { useEffect, useRef, useState } from 'react';
import { Animated, Pressable, StyleSheet, Text, View } from 'react-native';

import { S } from '../copy/strings';
import { Icon, type IconName, Tappable } from '../ui/components';
import { VeraMark } from '../ui/Logo';
import { colors, font, outline, radius, space, type } from '../ui/theme';
import { BadgeGesture, emitBadgeGesture, PressPatternDetector } from './events';

/**
 * On-screen stand-in for the badge until the hardware exists. The round
 * "badge" uses the same press-pattern timing as the firmware; the four
 * tiles below trigger each gesture directly (handy for demos and for
 * people who find multi-taps hard).
 */
export function BadgeSimulator() {
  const [holding, setHolding] = useState(false);
  const det = useRef<PressPatternDetector | null>(null);
  const press = useState(() => new Animated.Value(1))[0];

  useEffect(() => {
    det.current = new PressPatternDetector((g) => emitBadgeGesture(g, 'simulator'), setHolding);
    return () => det.current?.dispose();
  }, []);

  const springTo = (v: number) => Animated.timing(press, { toValue: v, duration: 120, useNativeDriver: true }).start();

  const direct: { g: BadgeGesture; label: string; desc: string; icon: IconName; tone: string; fg: string }[] = [
    { g: 'single', label: S.badge.single, desc: S.badge.singleDesc, icon: 'scan-outline', tone: colors.surface, fg: colors.text },
    { g: 'long', label: S.badge.long, desc: S.badge.longDesc, icon: 'mic-outline', tone: colors.surface, fg: colors.text },
    { g: 'double', label: S.badge.double, desc: S.badge.doubleDesc, icon: 'chatbubbles-outline', tone: colors.surface, fg: colors.text },
    { g: 'triple', label: S.badge.triple, desc: S.badge.tripleDesc, icon: 'call-outline', tone: colors.crisisSoft, fg: colors.crisis },
  ];

  return (
    <View style={[styles.card, outline]}>
      <View style={styles.stage}>
        <View style={styles.ring} />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={S.badge.simulatorTitle}
          accessibilityHint={S.badge.simulatorHint}
          onPressIn={() => {
            springTo(0.94);
            det.current?.pressIn();
          }}
          onPressOut={() => {
            springTo(1);
            det.current?.pressOut();
          }}
        >
          {/* The badge face is the logo, as the physical badge will be. */}
          <Animated.View style={[styles.badge, { transform: [{ scale: press }] }]}>
            <VeraMark size={BADGE - 12} />
            {holding ? (
              <View style={styles.holdChip}>
                <Icon name="mic" size={26} color={colors.onPrimary} />
              </View>
            ) : null}
          </Animated.View>
        </Pressable>
      </View>
      <Text style={[styles.hint, holding && styles.hintHolding]} accessibilityLiveRegion="polite">
        {holding ? S.badge.holding : S.badge.simulatorHint}
      </Text>

      <View style={styles.grid}>
        {direct.map((d) => (
          <Tappable
            key={d.g}
            accessibilityLabel={`${d.label}: ${d.desc}`}
            onPress={() => emitBadgeGesture(d.g, 'simulator')}
            containerStyle={styles.cellBox}
            style={styles.cell}
          >
            <View style={[styles.cellIcon, { backgroundColor: d.tone }]}>
              <Icon name={d.icon} size={20} color={d.fg} />
            </View>
            <Text style={styles.cellDesc}>{d.desc}</Text>
            <Text style={styles.cellLabel}>{d.label}</Text>
          </Tappable>
        ))}
      </View>
    </View>
  );
}

const BADGE = 148;

const styles = StyleSheet.create({
  card: { backgroundColor: colors.surface, borderRadius: radius.lg, padding: space.lg - 4, gap: space.md, overflow: 'hidden' },
  stage: { height: BADGE + 48, alignItems: 'center', justifyContent: 'center' },
  ring: {
    position: 'absolute',
    width: BADGE + 32,
    height: BADGE + 32,
    borderRadius: (BADGE + 32) / 2,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surfaceAlt,
  },
  badge: {
    width: BADGE,
    height: BADGE,
    borderRadius: BADGE / 2,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  holdChip: {
    position: 'absolute',
    width: 60,
    height: 60,
    borderRadius: 30,
    backgroundColor: colors.ink,
    alignItems: 'center',
    justifyContent: 'center',
  },
  hint: { fontFamily: font.medium, fontSize: type.small, color: colors.muted, textAlign: 'center', lineHeight: type.small * 1.4 },
  hintHolding: { fontFamily: font.bold, color: colors.text },
  grid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: space.sm + 4 },
  cellBox: { width: '48%' },
  cell: {
    minHeight: 96,
    backgroundColor: colors.surfaceAlt,
    borderRadius: radius.md,
    padding: space.md,
    gap: space.xs,
  },
  cellIcon: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center', marginBottom: space.xs },
  cellDesc: { fontFamily: font.bold, fontSize: type.body - 1, color: colors.text },
  cellLabel: { fontFamily: font.medium, fontSize: type.small - 1, color: colors.muted },
});
