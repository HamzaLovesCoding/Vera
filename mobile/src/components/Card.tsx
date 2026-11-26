import { StyleSheet, View, type StyleProp, type ViewProps, type ViewStyle } from 'react-native';

import { colors, radius, space } from '../theme';
import { AppText } from './AppText';

type Props = ViewProps & { title?: string; tone?: 'default' | 'soft' | 'notSure' | 'info' | 'positive'; style?: StyleProp<ViewStyle> };

const TONES = {
  default: { bg: colors.surface, border: colors.border },
  soft: { bg: colors.surfaceAlt, border: colors.border },
  notSure: { bg: colors.notSureBg, border: colors.notSureBorder },
  info: { bg: colors.infoBg, border: colors.border },
  positive: { bg: colors.positiveBg, border: colors.border },
} as const;

export function Card({ title, tone = 'default', style, children, ...rest }: Props) {
  const t = TONES[tone];
  return (
    <View style={[styles.card, { backgroundColor: t.bg, borderColor: t.border }, style]} {...rest}>
      {title ? (
        <AppText variant="heading" style={styles.title}>
          {title}
        </AppText>
      ) : null}
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: radius.lg, borderWidth: 1, padding: space.md + 4, gap: space.sm },
  title: { marginBottom: 2 },
});
