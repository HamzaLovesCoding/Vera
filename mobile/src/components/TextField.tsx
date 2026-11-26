import { StyleSheet, TextInput, View, type TextInputProps } from 'react-native';

import { colors, fontSize, MAX_FONT_SCALE, MIN_TOUCH, radius, space } from '../theme';
import { AppText } from './AppText';

type Props = TextInputProps & { label: string; hint?: string; error?: string | null };

export function TextField({ label, hint, error, style, multiline, ...rest }: Props) {
  return (
    <View style={styles.wrap}>
      <AppText variant="label">{label}</AppText>
      <TextInput
        accessibilityLabel={label}
        accessibilityHint={error ?? hint}
        placeholderTextColor={colors.textMuted}
        maxFontSizeMultiplier={MAX_FONT_SCALE}
        multiline={multiline}
        style={[styles.input, multiline ? styles.multiline : null, error ? styles.inputError : null, style]}
        {...rest}
      />
      {error ? (
        <AppText variant="small" color={colors.notSureText} accessibilityLiveRegion="polite">
          {error}
        </AppText>
      ) : hint ? (
        <AppText variant="muted">{hint}</AppText>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: space.xs },
  input: {
    minHeight: MIN_TOUCH,
    borderWidth: 2,
    borderColor: colors.border,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    fontSize: fontSize.body,
    color: colors.text,
  },
  multiline: { minHeight: 160, textAlignVertical: 'top', paddingTop: space.md },
  inputError: { borderColor: colors.notSureBorder },
});
