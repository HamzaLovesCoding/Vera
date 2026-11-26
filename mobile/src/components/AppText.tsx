import { StyleSheet, Text, type TextProps } from 'react-native';

import { colors, fontSize, lineHeight, MAX_FONT_SCALE } from '../theme';

export type TextVariant = 'display' | 'title' | 'heading' | 'body' | 'small' | 'muted' | 'label';

type Props = TextProps & { variant?: TextVariant; color?: string; center?: boolean; bold?: boolean };

/** Text that follows the phone's text size (Dynamic Type), up to MAX_FONT_SCALE. */
export function AppText({ variant = 'body', color, center, bold, style, ...rest }: Props) {
  const isHeading = variant === 'display' || variant === 'title' || variant === 'heading';
  return (
    <Text
      accessibilityRole={isHeading ? 'header' : undefined}
      maxFontSizeMultiplier={MAX_FONT_SCALE}
      style={[
        styles[variant],
        color ? { color } : null,
        center ? styles.center : null,
        bold ? styles.bold : null,
        style,
      ]}
      {...rest}
    />
  );
}

const styles = StyleSheet.create({
  display: { fontSize: fontSize.display, lineHeight: lineHeight.display, fontWeight: '700', color: colors.text },
  title: { fontSize: fontSize.title, lineHeight: lineHeight.title, fontWeight: '700', color: colors.text },
  heading: { fontSize: fontSize.heading, lineHeight: lineHeight.heading, fontWeight: '600', color: colors.text },
  body: { fontSize: fontSize.body, lineHeight: lineHeight.body, color: colors.text },
  small: { fontSize: fontSize.small, lineHeight: lineHeight.small, color: colors.text },
  muted: { fontSize: fontSize.small, lineHeight: lineHeight.small, color: colors.textMuted },
  label: { fontSize: fontSize.small, lineHeight: lineHeight.small, color: colors.textMuted, fontWeight: '600' },
  center: { textAlign: 'center' },
  bold: { fontWeight: '700' },
});
