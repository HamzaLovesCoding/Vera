import { useEffect, useState } from 'react';
import { AccessibilityInfo, Animated, Easing, StyleProp, Text, View, ViewStyle } from 'react-native';
import Svg, { Circle, ClipPath, Defs, G, LinearGradient, RadialGradient, Rect, Stop } from 'react-native-svg';

import { S } from '../copy/strings';
import { colors, font } from './theme';

/** True when the person has asked their phone to reduce motion. */
export function useReducedMotion() {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    void AccessibilityInfo.isReduceMotionEnabled().then(setReduced);
    const sub = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduced);
    return () => sub.remove();
  }, []);
  return reduced;
}

type Variant = 'light' | 'dark';

// Geometry measured off the logo artwork, on a 200x200 grid centred at 100,100.
const C = 100;
const R_RING = 97;
const R_ORBIT = 83.5;
const R_DISK = 71.5;
const R_LOBE = 42.5;
const LOBE_DX = 20.75;
const BARE_HALF = LOBE_DX + R_LOBE + 1;
// The three sensor dots sit on the orbit at 12, 4 and 8 o'clock.
const ORBIT_DOTS = [-90, 30, 150].map((deg) => {
  const a = (deg * Math.PI) / 180;
  return { x: C + R_ORBIT * Math.cos(a), y: C + R_ORBIT * Math.sin(a) };
});

const palette: Record<Variant, { ring: string; orbit: string; dot: string; disk: string }> = {
  light: { ring: colors.border, orbit: colors.lavenderMid, dot: colors.overlap, disk: '#FAFCFB' },
  dark: { ring: 'rgba(204, 219, 214, 0.28)', orbit: 'rgba(201, 193, 232, 0.55)', dot: colors.lavenderMid, disk: colors.nightRaised },
};

/** The two lobes and their overlap: the heart of the mark, usable on its own. */
function Lobes({ id }: { id: string }) {
  return (
    <>
      <Defs>
        <ClipPath id={id}>
          <Circle cx={C + LOBE_DX} cy={C} r={R_LOBE} />
        </ClipPath>
      </Defs>
      <Circle cx={C - LOBE_DX} cy={C} r={R_LOBE} fill={colors.sageMid} />
      <Circle cx={C + LOBE_DX} cy={C} r={R_LOBE} fill={colors.lavenderMid} />
      <Circle cx={C - LOBE_DX} cy={C} r={R_LOBE} fill={colors.overlap} clipPath={`url(#${id})`} />
      <Circle cx={C} cy={C} r={5.5} fill="#FFFFFF" />
    </>
  );
}

let uid = 0;

/**
 * Vera's mark. `bare` draws only the two overlapping circles (for small sizes
 * and inline use); otherwise the full badge with its ring and sensor orbit.
 * `animated` turns the orbit slowly (one turn a minute) and lets the centre
 * breathe at ~6 breaths a minute; both stop when Reduce Motion is on.
 */
export function VeraMark({
  size = 64,
  variant = 'light',
  bare,
  animated,
  style,
}: {
  size?: number;
  variant?: Variant;
  bare?: boolean;
  animated?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const [id] = useState(() => `vera-lens-${uid++}`);
  const reduced = useReducedMotion();
  const spin = useState(() => new Animated.Value(0))[0];
  const breathe = useState(() => new Animated.Value(0))[0];
  const live = animated && !reduced;

  useEffect(() => {
    if (!live) return;
    const orbit = Animated.loop(Animated.timing(spin, { toValue: 1, duration: 60000, easing: Easing.linear, useNativeDriver: true }));
    const breath = Animated.loop(
      Animated.sequence([
        Animated.timing(breathe, { toValue: 1, duration: 4000, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
        Animated.timing(breathe, { toValue: 0, duration: 4000, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
      ]),
    );
    orbit.start();
    breath.start();
    return () => {
      orbit.stop();
      breath.stop();
    };
  }, [live, spin, breathe]);

  const p = palette[variant];
  const rotate = spin.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] });
  const scale = breathe.interpolate({ inputRange: [0, 1], outputRange: [1, 1.045] });
  const layer = { position: 'absolute' as const, top: 0, left: 0, width: size, height: size };

  if (bare) {
    return (
      <View style={[{ width: size, height: size }, style]} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <Animated.View style={[layer, live && { transform: [{ scale }] }]}>
          {/* Crop the viewBox to the lobes so `size` is the mark's real width. */}
          <Svg width={size} height={size} viewBox={`${C - BARE_HALF} ${C - BARE_HALF} ${2 * BARE_HALF} ${2 * BARE_HALF}`}>
            <Lobes id={id} />
          </Svg>
        </Animated.View>
      </View>
    );
  }

  return (
    <View style={[{ width: size, height: size }, style]} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Svg width={size} height={size} viewBox="0 0 200 200" style={layer}>
        <Circle cx={C} cy={C} r={R_RING} stroke={p.ring} strokeWidth={2.4} fill="none" />
        <Circle cx={C} cy={C} r={R_DISK} fill={p.disk} />
      </Svg>
      <Animated.View style={[layer, live && { transform: [{ rotate }] }]}>
        <Svg width={size} height={size} viewBox="0 0 200 200">
          <Circle
            cx={C}
            cy={C}
            r={R_ORBIT}
            stroke={p.orbit}
            strokeWidth={2.2}
            strokeLinecap="round"
            strokeDasharray="0.1 6.2"
            fill="none"
          />
          <G>
            {ORBIT_DOTS.map((d, i) => (
              <Circle key={i} cx={d.x} cy={d.y} r={5.2} fill={p.dot} />
            ))}
          </G>
        </Svg>
      </Animated.View>
      <Animated.View style={[layer, live && { transform: [{ scale }] }]}>
        <Svg width={size} height={size} viewBox="0 0 200 200">
          <Lobes id={id} />
        </Svg>
      </Animated.View>
    </View>
  );
}

/** Mark + "Vera" set in the wordmark serif. */
export function Wordmark({ size = 30, variant = 'light' }: { size?: number; variant?: Variant }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: size * 0.28 }} accessible accessibilityLabel={S.appName}>
      {/* At wordmark sizes the rings and orbit turn to mush, so only the circles are drawn. */}
      <VeraMark size={size} variant={variant} bare />
      <Text
        style={{
          fontFamily: font.display,
          fontSize: size * 0.8,
          color: variant === 'dark' ? colors.onNight : colors.text,
          letterSpacing: -0.3,
          marginTop: -size * 0.06,
        }}
      >
        {S.appName}
      </Text>
    </View>
  );
}

/**
 * Two soft glows, sage and lavender, the same pair as the mark. Sits behind
 * the top of a screen to give it some colour without adding anything to read.
 */
export function Aura({ height = 380, variant = 'light', style }: { height?: number; variant?: Variant; style?: StyleProp<ViewStyle> }) {
  const a = variant === 'dark' ? 0.34 : 0.75;
  const base = variant === 'dark' ? colors.night : colors.bg;
  return (
    <View
      pointerEvents="none"
      style={[{ position: 'absolute', top: 0, left: 0, right: 0, height }, style]}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <Svg width="100%" height="100%" preserveAspectRatio="none" viewBox="0 0 100 100">
        <Defs>
          <RadialGradient id="aura-sage" cx="12" cy="18" r="62" gradientUnits="userSpaceOnUse">
            <Stop offset="0" stopColor={colors.sageMid} stopOpacity={a} />
            <Stop offset="1" stopColor={colors.sageMid} stopOpacity={0} />
          </RadialGradient>
          <RadialGradient id="aura-lav" cx="92" cy="8" r="58" gradientUnits="userSpaceOnUse">
            <Stop offset="0" stopColor={colors.lavenderMid} stopOpacity={a} />
            <Stop offset="1" stopColor={colors.lavenderMid} stopOpacity={0} />
          </RadialGradient>
          {/* Fades the glow out at the top edge so it meets a header or the status bar without a seam. */}
          <LinearGradient id="aura-fade" x1="0" y1="0" x2="0" y2="30" gradientUnits="userSpaceOnUse">
            <Stop offset="0" stopColor={base} stopOpacity={1} />
            <Stop offset="1" stopColor={base} stopOpacity={0} />
          </LinearGradient>
        </Defs>
        <Rect x="0" y="0" width="100" height="100" fill="url(#aura-sage)" />
        <Rect x="0" y="0" width="100" height="100" fill="url(#aura-lav)" />
        <Rect x="0" y="0" width="100" height="30" fill="url(#aura-fade)" />
      </Svg>
    </View>
  );
}
