import { ActivityIndicator, Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import { colors, MIN_TOUCH, radius, space } from '../theme';
import { AppText } from './AppText';

export type ButtonVariant = 'primary' | 'secondary' | 'quiet' | 'crisis' | 'crisisOutline' | 'calmStrong';

type Props = {
  label: string;
  onPress: () => void;
  variant?: ButtonVariant;
  /** Screen-reader label; defaults to the visible label. */
  accessibilityLabel?: string;
  accessibilityHint?: string;
  disabled?: boolean;
  loading?: boolean;
  /** Second line under the label (home screen buttons). */
  help?: string;
  large?: boolean;
  style?: StyleProp<ViewStyle>;
  testID?: string;
};

const VARIANTS: Record<ButtonVariant, { bg: string; pressed: string; fg: string; border: string }> = {
  primary: { bg: colors.primary, pressed: colors.primaryPressed, fg: colors.onPrimary, border: colors.primary },
  secondary: { bg: colors.surface, pressed: colors.surfaceAlt, fg: colors.primary, border: colors.primary },
  quiet: { bg: 'transparent', pressed: colors.surfaceAlt, fg: colors.primary, border: 'transparent' },
  calmStrong: { bg: colors.secondary, pressed: colors.text, fg: colors.onPrimary, border: colors.secondary },
  // Red is used only on the crisis screen (docs: "no red except the crisis screen").
  crisis: { bg: colors.crisis, pressed: colors.crisisPressed, fg: colors.onCrisis, border: colors.crisis },
  crisisOutline: { bg: colors.surface, pressed: colors.crisisBg, fg: colors.crisis, border: colors.crisis },
};

export function Button({
  label,
  onPress,
  variant = 'primary',
  accessibilityLabel,
  accessibilityHint,
  disabled,
  loading,
  help,
  large,
  style,
  testID,
}: Props) {
  const v = VARIANTS[variant];
  const inactive = disabled || loading;
  return (
    <Pressable
      testID={testID}
      onPress={onPress}
      disabled={inactive}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? (help ? `${label}. ${help}` : label)}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled: !!inactive, busy: !!loading }}
      hitSlop={8}
      style={({ pressed }) => [
        styles.base,
        large ? styles.large : null,
        { backgroundColor: pressed ? v.pressed : v.bg, borderColor: v.border },
        inactive ? styles.disabled : null,
        style,
      ]}
    >
      <View style={styles.row}>
        {loading ? <ActivityIndicator color={v.fg} style={styles.spinner} /> : null}
        <AppText variant={large ? 'heading' : 'body'} color={v.fg} bold center>
          {label}
        </AppText>
      </View>
      {help ? (
        <AppText variant="small" color={v.fg} center style={styles.help}>
          {help}
        </AppText>
      ) : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: {
    minHeight: MIN_TOUCH,
    borderRadius: radius.md,
    borderWidth: 2,
    paddingHorizontal: space.lg,
    paddingVertical: space.sm + 4,
    justifyContent: 'center',
    alignItems: 'center',
  },
  large: { minHeight: 72, paddingVertical: space.md },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center' },
  spinner: { marginRight: space.sm },
  help: { marginTop: 2, opacity: 0.92 },
  disabled: { opacity: 0.5 },
});
