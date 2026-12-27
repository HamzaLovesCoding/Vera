import Ionicons from '@expo/vector-icons/Ionicons';
import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  Easing,
  Pressable,
  ScrollView,
  StyleProp,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  TextInputProps,
  TextStyle,
  View,
  ViewStyle,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';

import { S } from '../copy/strings';
import { VeraMark } from './Logo';
import { colors, font, outline, radius, shadow, space, touch, type } from './theme';

/** One easing curve for every transition in the app. */
const EASE = Easing.bezier(0.2, 0, 0, 1);

export type IconName = React.ComponentProps<typeof Ionicons>['name'];

export function Icon({ name, size = 22, color = colors.primary }: { name: IconName; size?: number; color?: string }) {
  return <Ionicons name={name} size={size} color={color} accessibilityElementsHidden importantForAccessibility="no" />;
}

type Tone = 'surface' | 'sage' | 'sand' | 'lavender' | 'primarySoft';
const toneFg: Record<Tone, string> = {
  surface: colors.primary,
  primarySoft: colors.primary,
  sage: colors.sageText,
  sand: colors.sandText,
  lavender: colors.lavenderText,
};

/** An icon in a soft round chip, used to lead rows and cards. */
export function IconCircle({ name, tone = 'primarySoft', size = 44 }: { name: IconName; tone?: Tone; size?: number }) {
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        backgroundColor: tone === 'surface' ? colors.primarySoft : colors[tone],
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <Icon name={name} size={size * 0.48} color={toneFg[tone]} />
    </View>
  );
}

/**
 * Neutral rounded-square icon for list and toggle rows. Icons in the chrome
 * take the text colour; colour is kept for the pastel tiles and real meaning.
 */
export function IconTile({ name }: { name: IconName }) {
  return (
    <View style={styles.iconTile}>
      <Icon name={name} size={20} color={colors.text} />
    </View>
  );
}

/** Fades and lifts its children in once, on mount. */
export function FadeIn({
  children,
  delay = 0,
  style,
}: {
  children: React.ReactNode;
  delay?: number;
  style?: StyleProp<ViewStyle>;
}) {
  const v = useState(() => new Animated.Value(0))[0];
  useEffect(() => {
    Animated.timing(v, { toValue: 1, duration: 280, delay, easing: EASE, useNativeDriver: true }).start();
  }, [v, delay]);
  return (
    <Animated.View
      style={[
        style,
        { opacity: v, transform: [{ translateY: v.interpolate({ inputRange: [0, 1], outputRange: [8, 0] }) }] },
      ]}
    >
      {children}
    </Animated.View>
  );
}

export function Screen({
  children,
  scroll = true,
  inTab = false,
  style,
}: {
  children: React.ReactNode;
  scroll?: boolean;
  /** Above the tab bar, where iOS already leaves room for it at the end of the page. */
  inTab?: boolean;
  style?: ViewStyle;
}) {
  const { bottom } = useSafeAreaInsets();
  const inner = (
    <FadeIn style={{ flexGrow: 1 }}>
      <View style={[styles.inner, style]}>{children}</View>
    </FadeIn>
  );
  return (
    // Scrolling pages run on under the home indicator instead of being cut off above it.
    <SafeAreaView style={styles.screen} edges={scroll ? ['left', 'right'] : ['bottom', 'left', 'right']}>
      {/* "handled": one tap on a button works even while the keyboard is open. */}
      {scroll ? (
        <ScrollView
          // Stretching a short page to the full height would put its last line under the tab bar.
          contentContainerStyle={inTab ? undefined : [styles.scroll, { paddingBottom: bottom }]}
          keyboardShouldPersistTaps="handled"
          // The phone-number pad has no Done key; dragging the page dismisses it.
          keyboardDismissMode="on-drag"
          showsVerticalScrollIndicator={false}
        >
          {inner}
        </ScrollView>
      ) : (
        inner
      )}
    </SafeAreaView>
  );
}

/** Small muted label above a title. */
export function Eyebrow({ children, color = colors.sageText }: { children: React.ReactNode; color?: string }) {
  return <Text style={[styles.eyebrow, { color }]}>{children}</Text>;
}

/** The two overlapping circles from the logo, centred above a screen's title. */
export function Mark({ size = 46, animated }: { size?: number; animated?: boolean }) {
  return (
    <View style={{ alignItems: 'center', marginBottom: -space.xs }}>
      <VeraMark bare size={size} animated={animated} />
    </View>
  );
}

export function Title({ children, center }: { children: React.ReactNode; center?: boolean }) {
  return (
    <Text style={[styles.title, center && { textAlign: 'center' }]} accessibilityRole="header">
      {children}
    </Text>
  );
}

export function Heading({ children }: { children: React.ReactNode }) {
  return (
    <Text style={styles.heading} accessibilityRole="header">
      {children}
    </Text>
  );
}

/** Quiet label above a group of rows. It names the group; the rows are what people read. */
export function SectionLabel({ children }: { children: React.ReactNode }) {
  return (
    <Text style={styles.sectionLabel} accessibilityRole="header">
      {children}
    </Text>
  );
}

/** A labelled group with an optional explanation underneath, like a section of the iPhone's own Settings. */
export function Section({ title, footer, children }: { title?: string; footer?: string; children: React.ReactNode }) {
  return (
    <View style={styles.section}>
      {title ? <SectionLabel>{title}</SectionLabel> : null}
      {children}
      {footer ? <Text style={styles.sectionFooter}>{footer}</Text> : null}
    </View>
  );
}

/** One of a page's main parts. The heading is large because it's what people scan for; `detail` is the one line that explains it. */
export function Block({ title, detail, right, children }: { title: string; detail?: string; right?: React.ReactNode; children: React.ReactNode }) {
  return (
    <View style={styles.block}>
      <View style={{ paddingHorizontal: space.xs }}>
        <Row style={styles.blockHead}>
          <Text style={styles.blockTitle} accessibilityRole="header">
            {title}
          </Text>
          {right}
        </Row>
        {detail ? <Text style={styles.hint}>{detail}</Text> : null}
      </View>
      {children}
    </View>
  );
}

export function Body({
  children,
  muted,
  style,
  center,
}: {
  children: React.ReactNode;
  muted?: boolean;
  style?: TextStyle;
  center?: boolean;
}) {
  return <Text style={[styles.body, muted && styles.muted, center && { textAlign: 'center' }, style]}>{children}</Text>;
}

// `bright` and `quietNight` are for buttons sitting on a `night` surface.
type Variant = 'primary' | 'secondary' | 'quiet' | 'crisis' | 'bright' | 'quietNight';

/** Pressable with a soft spring-scale on press. */
export function Tappable({
  children,
  onPress,
  style,
  containerStyle,
  disabled,
  ...a11y
}: {
  children: React.ReactNode;
  onPress: () => void;
  style?: ViewStyle | ViewStyle[];
  /** Layout for the outer touch target (e.g. flexBasis in a grid). */
  containerStyle?: ViewStyle;
  disabled?: boolean;
  accessibilityLabel?: string;
  accessibilityHint?: string;
  accessibilityRole?: 'button' | 'link' | 'radio';
  accessibilityState?: { disabled?: boolean; selected?: boolean; checked?: boolean };
}) {
  const scale = useState(() => new Animated.Value(1))[0];
  const to = (v: number) => Animated.timing(scale, { toValue: v, duration: 120, easing: EASE, useNativeDriver: true }).start();
  return (
    <Pressable
      accessibilityRole={a11y.accessibilityRole ?? 'button'}
      {...a11y}
      onPress={onPress}
      disabled={disabled}
      onPressIn={() => to(0.97)}
      onPressOut={() => to(1)}
      style={containerStyle}
    >
      <Animated.View style={[style, containerStyle && { flexGrow: 1 }, { transform: [{ scale }] }]}>{children}</Animated.View>
    </Pressable>
  );
}

export function Button({
  label,
  onPress,
  variant = 'primary',
  disabled,
  busy,
  sub,
  big,
  icon,
  trailingIcon,
  accessibilityHint,
}: {
  label: string;
  onPress: () => void;
  variant?: Variant;
  disabled?: boolean;
  busy?: boolean;
  sub?: string;
  big?: boolean;
  icon?: IconName;
  /** Big buttons show an arrow unless this is null, for the ones that don't lead anywhere. */
  trailingIcon?: IconName | null;
  accessibilityHint?: string;
}) {
  const v = variants[variant];
  const off = !!disabled || !!busy;
  return (
    <Tappable
      accessibilityLabel={sub ? `${label}. ${sub}` : label}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled: off }}
      onPress={onPress}
      disabled={off}
      style={[
        styles.button,
        big ? styles.buttonBig : {},
        { backgroundColor: v.bg, borderColor: v.border },
        off ? { opacity: 0.45 } : {},
      ]}
    >
      {busy ? (
        <ActivityIndicator color={v.fg} />
      ) : big ? (
        // Big buttons read as a row: icon chip, label, arrow. Easier to scan than centred text.
        <View style={styles.bigRow}>
          {icon ? (
            <View style={[styles.bigChip, { backgroundColor: v.chip }]}>
              <Icon name={icon} size={24} color={v.fg} />
            </View>
          ) : null}
          <View style={{ flex: 1 }}>
            <Text style={[styles.buttonText, styles.buttonTextBig, { color: v.fg, textAlign: 'left' }]}>{label}</Text>
            {sub ? <Text style={[styles.buttonSub, { color: v.fg, textAlign: 'left' }]}>{sub}</Text> : null}
          </View>
          {trailingIcon === null ? null : <Icon name={trailingIcon ?? 'arrow-forward'} size={22} color={v.fg} />}
        </View>
      ) : (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
          {icon ? <Icon name={icon} size={20} color={v.fg} /> : null}
          <View style={{ flexShrink: 1 }}>
            <Text style={[styles.buttonText, { color: v.fg }]}>{label}</Text>
            {sub ? <Text style={[styles.buttonSub, { color: v.fg }]}>{sub}</Text> : null}
          </View>
          {trailingIcon ? <Icon name={trailingIcon} size={20} color={v.fg} /> : null}
        </View>
      )}
    </Tappable>
  );
}

const variants: Record<Variant, { bg: string; fg: string; border: string; chip: string }> = {
  primary: { bg: colors.ink, fg: colors.onInk, border: colors.ink, chip: 'rgba(255,255,255,0.12)' },
  secondary: { bg: colors.surface, fg: colors.text, border: colors.border, chip: colors.surfaceAlt },
  quiet: { bg: 'transparent', fg: colors.text, border: 'transparent', chip: 'transparent' },
  crisis: { bg: colors.crisis, fg: colors.onCrisis, border: colors.crisis, chip: 'rgba(255,255,255,0.16)' },
  bright: { bg: colors.onNight, fg: colors.night, border: colors.onNight, chip: colors.sageMid },
  quietNight: { bg: 'transparent', fg: colors.onNight, border: 'transparent', chip: 'transparent' },
};

export function Card({
  children,
  tone = 'surface',
  style,
  icon,
  title,
}: {
  children?: React.ReactNode;
  tone?: Tone;
  style?: ViewStyle;
  icon?: IconName;
  title?: string;
}) {
  return (
    <View style={[styles.card, { backgroundColor: colors[tone] }, tone === 'surface' && outline, style]}>
      {title ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
          {icon ? <Icon name={icon} size={20} color={colors.text} /> : null}
          <Text style={styles.cardTitle} accessibilityRole="header">
            {title}
          </Text>
        </View>
      ) : null}
      {children}
    </View>
  );
}

/** Neutral outlined chip. The tone only colours a small leading dot, so meaning survives without loud fills. */
export function Pill({
  label,
  tone,
  icon,
}: {
  label: string;
  tone?: 'sand' | 'sage' | 'lavender' | 'primary';
  icon?: IconName;
}) {
  const dot = tone ? { sand: '#C9952F', sage: colors.sageStrong, lavender: colors.lavenderStrong, primary: colors.primary }[tone] : null;
  return (
    <View style={styles.pill}>
      {icon ? <Icon name={icon} size={14} color={colors.muted} /> : dot ? <View style={[styles.pillDot, { backgroundColor: dot }]} /> : null}
      <Text style={styles.pillText}>{label}</Text>
    </View>
  );
}

export function Field(props: TextInputProps & { label: string; hint?: string }) {
  const { label, hint, style, onFocus, onBlur, ...rest } = props;
  const [focused, setFocused] = useState(false);
  return (
    <View style={{ gap: space.xs }}>
      {label ? <Text style={styles.label}>{label}</Text> : null}
      <TextInput
        accessibilityLabel={label || props.placeholder}
        placeholderTextColor={colors.faint}
        selectionColor={colors.primary}
        onFocus={(e) => {
          setFocused(true);
          onFocus?.(e);
        }}
        onBlur={(e) => {
          setFocused(false);
          onBlur?.(e);
        }}
        style={[
          styles.input,
          focused && { borderColor: colors.primary },
          rest.multiline && { minHeight: 120, textAlignVertical: 'top', paddingTop: space.md },
          style,
        ]}
        {...rest}
      />
      {hint ? <Text style={styles.hint}>{hint}</Text> : null}
    </View>
  );
}

export function ToggleRow({
  label,
  detail,
  value,
  onChange,
  disabled,
  icon,
  grouped,
}: {
  label: string;
  detail?: string;
  value: boolean;
  onChange: (v: boolean) => void;
  disabled?: boolean;
  icon?: IconName;
  /** Inside a ListGroup, where it lines up with the ListRows around it. */
  grouped?: boolean;
}) {
  return (
    <View style={grouped ? styles.listRow : styles.toggleRow}>
      {icon ? <IconTile name={icon} /> : null}
      <View style={{ flex: 1, gap: 3 }}>
        <Text style={styles.rowTitle}>{label}</Text>
        {detail ? <Text style={styles.hint}>{detail}</Text> : null}
      </View>
      <Switch
        accessibilityLabel={label}
        value={value}
        onValueChange={onChange}
        disabled={disabled}
        trackColor={{ true: colors.sageStrong, false: colors.bgDeep }}
        ios_backgroundColor={colors.bgDeep}
        style={{ alignSelf: 'center' }} // React Native pins switches to the top of a row by default
      />
    </View>
  );
}

export function Choice({
  options,
  value,
  onChange,
  vertical,
}: {
  options: { value: string; label: string }[];
  value: string | null | undefined;
  onChange: (v: string) => void;
  vertical?: boolean;
}) {
  return (
    <View style={[styles.choiceWrap, vertical && { flexDirection: 'column' }]} accessibilityRole="radiogroup">
      {options.map((o) => {
        const selected = o.value === value;
        return (
          <Tappable
            key={o.value}
            accessibilityRole="radio"
            accessibilityLabel={o.label}
            accessibilityState={{ selected }}
            onPress={() => onChange(o.value)}
            style={[styles.choice, selected ? styles.choiceSelected : {}, vertical ? { alignSelf: 'stretch' } : {}]}
          >
            <Text style={[styles.choiceText, selected && { color: colors.onPrimary }]}>{o.label}</Text>
          </Tappable>
        );
      })}
    </View>
  );
}

/** Switches between views of one screen. Only one is ever shown, so each can stay simple. */
export function Tabs<T extends string>({
  tabs,
  value,
  onChange,
}: {
  tabs: { value: T; label: string }[];
  value: T;
  onChange: (v: T) => void;
}) {
  return (
    <View style={styles.tabs} accessibilityRole="tablist">
      {tabs.map((t) => {
        const selected = t.value === value;
        return (
          <Pressable
            key={t.value}
            accessibilityRole="tab"
            accessibilityState={{ selected }}
            onPress={() => onChange(t.value)}
            style={[styles.tab, selected && styles.tabSelected]}
          >
            <Text style={[styles.tabText, selected && { color: colors.text }]}>{t.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

// Calm ramp along the logo's colours, sage (low) through blue to plum (high); never red.
// Dark enough that the white number on each dot passes AA.
const DISTRESS_DOT = ['#3F7D6B', '#3E7591', '#4A5E9A', '#6450A6', '#7A4A92'];

export function DistressScale({ value, onChange }: { value: number | null; onChange: (n: number) => void }) {
  return (
    <View style={{ gap: space.sm }} accessibilityRole="radiogroup">
      {S.distress.short.map((label, i) => {
        const n = i + 1;
        const selected = value === n;
        return (
          <Tappable
            key={n}
            accessibilityRole="radio"
            accessibilityLabel={S.distress.scale[i]}
            accessibilityState={{ selected }}
            onPress={() => onChange(n)}
            style={[styles.scaleRow, selected ? styles.scaleRowSelected : {}]}
          >
            <View style={[styles.scaleDot, { backgroundColor: DISTRESS_DOT[i] }]}>
              <Text style={styles.scaleNum}>{n}</Text>
            </View>
            <Text style={styles.scaleLabel}>{label}</Text>
            {selected ? <Icon name="checkmark-circle" size={24} color={colors.ink} /> : null}
          </Tappable>
        );
      })}
    </View>
  );
}

/** Five dots showing a 1-5 rating at a glance. */
export function DistressDots({ value }: { value: number }) {
  return (
    <View style={{ flexDirection: 'row', gap: 4 }} accessible accessibilityLabel={`${value} of 5`}>
      {[1, 2, 3, 4, 5].map((n) => (
        <View
          key={n}
          style={{
            width: 8,
            height: 8,
            borderRadius: 4,
            backgroundColor: n <= value ? DISTRESS_DOT[value - 1] : colors.bgDeep,
          }}
        />
      ))}
    </View>
  );
}

/** The demo-data label. Always the last thing on a page, so it's there without competing with the content. */
export function SyntheticNote() {
  return (
    <View style={styles.synthetic} accessibilityRole="text">
      <Icon name="flask-outline" size={14} color={colors.muted} />
      <Text style={styles.syntheticText}>{S.synthetic}</Text>
    </View>
  );
}

export function Row({ children, style }: { children: React.ReactNode; style?: ViewStyle }) {
  return <View style={[{ flexDirection: 'row', gap: space.sm, alignItems: 'center' }, style]}>{children}</View>;
}

/** A white rounded group of ListRows, iOS-settings style but softer. */
export function ListGroup({ children, plain }: { children: React.ReactNode; /** Rows without icons. */ plain?: boolean }) {
  const items = React.Children.toArray(children).filter(Boolean);
  return (
    <View style={[styles.group, outline]}>
      {items.map((c, i) => (
        <View key={i}>
          {i > 0 ? <View style={[styles.divider, plain && { marginLeft: space.md }]} /> : null}
          {c}
        </View>
      ))}
    </View>
  );
}

export function ListRow({
  icon,
  tone = 'primarySoft',
  title,
  subtitle,
  detail,
  strong,
  onPress,
  right,
  accessibilityLabel,
}: {
  icon?: IconName;
  tone?: Tone;
  title: string;
  subtitle?: string;
  /** A second, quieter line under the subtitle. */
  detail?: string;
  /** A bold title, for lists where the names are the content. */
  strong?: boolean;
  onPress?: () => void;
  right?: React.ReactNode;
  accessibilityLabel?: string;
}) {
  const body = (
    <View style={styles.listRow}>
      {icon ? <IconTile name={icon} /> : null}
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={[styles.rowTitle, strong && { fontFamily: font.bold }]}>{title}</Text>
        {subtitle ? <Text style={styles.hint}>{subtitle}</Text> : null}
        {detail ? <Text style={styles.rowDetail}>{detail}</Text> : null}
      </View>
      {right ?? (onPress ? <Icon name="chevron-forward" size={18} color={colors.faint} /> : null)}
    </View>
  );
  if (!onPress) return body;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? [title, subtitle, detail].filter(Boolean).join('. ')}
      onPress={onPress}
      style={({ pressed }) => [pressed && { backgroundColor: colors.surfaceAlt }]}
    >
      {body}
    </Pressable>
  );
}

export function Spinner({ label }: { label?: string }) {
  return (
    <View style={{ alignItems: 'center', gap: space.md, paddingVertical: space.lg }}>
      <ActivityIndicator size="large" color={colors.muted} />
      {label ? <Body muted center>{label}</Body> : null}
    </View>
  );
}

export function ErrorText({ children }: { children: React.ReactNode }) {
  return (
    <View style={styles.error}>
      <Icon name="information-circle-outline" size={20} color={colors.sandText} />
      <Text style={[styles.body, { color: colors.sandText, flex: 1 }]} accessibilityLiveRegion="polite">
        {children}
      </Text>
    </View>
  );
}

export const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  scroll: { flexGrow: 1 },
  inner: { paddingHorizontal: space.lg, paddingTop: space.md, paddingBottom: space.xl, gap: space.md, flexGrow: 1 },
  eyebrow: { fontFamily: font.semibold, fontSize: type.small },
  title: {
    fontFamily: font.bold,
    fontSize: type.title,
    color: colors.text,
    lineHeight: type.title * 1.2,
    letterSpacing: -0.6,
  },
  heading: { fontFamily: font.bold, fontSize: type.large, color: colors.text, marginTop: space.xs, letterSpacing: -0.2 },
  section: { gap: space.sm, marginTop: space.sm },
  sectionLabel: { fontFamily: font.semibold, fontSize: type.small, color: colors.muted, marginLeft: space.md },
  sectionFooter: {
    fontFamily: font.medium,
    fontSize: type.tiny,
    color: colors.muted,
    lineHeight: type.tiny * 1.45,
    marginHorizontal: space.md,
  },
  block: { gap: space.sm + 4, marginTop: space.sm },
  // As tall as a small button, so headings sit the same distance above their list with or without one.
  blockHead: { justifyContent: 'space-between', minHeight: 36 },
  blockTitle: { flex: 1, fontFamily: font.extrabold, fontSize: type.large + 3, color: colors.text, letterSpacing: -0.4 },
  cardTitle: { fontFamily: font.bold, fontSize: type.body + 1, color: colors.text, flex: 1 },
  body: { fontFamily: font.medium, fontSize: type.body, color: colors.text, lineHeight: type.body * 1.45 },
  muted: { color: colors.muted },
  label: { fontFamily: font.semibold, fontSize: type.small, color: colors.muted },
  hint: { fontFamily: font.medium, fontSize: type.small, color: colors.muted, lineHeight: type.small * 1.4 },
  rowTitle: { fontFamily: font.semibold, fontSize: type.body, color: colors.text },
  rowDetail: { fontFamily: font.medium, fontSize: type.tiny, color: colors.muted, lineHeight: type.tiny * 1.4 },
  button: {
    minHeight: touch,
    borderRadius: radius.pill,
    borderWidth: 1,
    paddingHorizontal: space.lg,
    paddingVertical: space.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  buttonBig: { minHeight: 76, borderRadius: radius.lg, alignItems: 'stretch', paddingLeft: space.md - 4, paddingRight: space.lg },
  bigRow: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  bigChip: { width: 52, height: 52, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  buttonText: { fontFamily: font.bold, fontSize: type.body, textAlign: 'center' },
  buttonTextBig: { fontSize: type.large - 1, letterSpacing: -0.1 },
  buttonSub: { fontFamily: font.medium, fontSize: type.small, marginTop: 1, textAlign: 'center', opacity: 0.9 },
  card: { borderRadius: radius.lg, padding: space.lg - 4, gap: space.sm + 4 },
  pill: {
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    paddingHorizontal: 12,
    paddingVertical: 6,
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  pillDot: { width: 6, height: 6, borderRadius: 3 },
  pillText: { fontFamily: font.semibold, fontSize: type.tiny + 1, color: colors.text },
  iconTile: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: colors.surfaceAlt,
    alignItems: 'center',
    justifyContent: 'center',
  },
  input: {
    minHeight: touch,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    fontFamily: font.medium,
    fontSize: type.body,
    color: colors.text,
  },
  toggleRow: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: space.xs },
  tabs: { flexDirection: 'row', backgroundColor: colors.bgDeep, borderRadius: radius.md, padding: 4 },
  tab: { flex: 1, minHeight: 44, alignItems: 'center', justifyContent: 'center', borderRadius: radius.sm },
  tabSelected: { backgroundColor: colors.surface, ...shadow },
  tabText: { fontFamily: font.semibold, fontSize: type.small, color: colors.muted },
  choiceWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  choice: {
    minHeight: 48,
    paddingHorizontal: space.md + 2,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    justifyContent: 'center',
  },
  choiceSelected: { backgroundColor: colors.ink, borderColor: colors.ink },
  choiceText: { fontFamily: font.semibold, fontSize: type.body - 1, color: colors.text },
  scaleRow: {
    minHeight: touch + 4,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    paddingHorizontal: space.md,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    borderWidth: 1.5,
    borderColor: colors.border,
  },
  scaleRowSelected: { borderColor: colors.ink, backgroundColor: colors.surface },
  scaleDot: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center' },
  scaleNum: { fontFamily: font.bold, fontSize: type.body + 1, color: colors.onPrimary },
  scaleLabel: { fontFamily: font.semibold, fontSize: type.body, color: colors.text, flex: 1 },
  synthetic: {
    marginTop: 'auto',
    paddingTop: space.sm,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  syntheticText: { color: colors.muted, fontSize: type.tiny, fontFamily: font.medium, textAlign: 'center' },
  group: { backgroundColor: colors.surface, borderRadius: radius.lg, overflow: 'hidden' },
  divider: { height: StyleSheet.hairlineWidth, backgroundColor: colors.border, marginLeft: 72 },
  listRow: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: space.md, minHeight: 64, paddingVertical: space.sm + 4 },
  error: {
    flexDirection: 'row',
    gap: space.sm,
    backgroundColor: colors.sand,
    borderRadius: radius.md,
    padding: space.md,
    alignItems: 'flex-start',
  },
  quote: {
    fontFamily: font.semibold,
    fontSize: type.large - 1,
    color: colors.text,
    backgroundColor: colors.surfaceAlt,
    borderRadius: radius.md,
    padding: space.md,
    lineHeight: (type.large - 1) * 1.4,
    overflow: 'hidden',
  },
});
