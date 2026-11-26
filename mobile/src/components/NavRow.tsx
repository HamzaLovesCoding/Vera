import { Pressable, StyleSheet, View } from 'react-native';

import { colors, MIN_TOUCH, space } from '../theme';
import { AppText } from './AppText';

type Props = { label: string; value?: string; onPress: () => void; testID?: string };

/** A full-width row that opens another screen (label, current value, chevron). */
export function NavRow({ label, value, onPress, testID }: Props) {
  return (
    <Pressable
      testID={testID}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={value ? `${label}. ${value}` : label}
      style={({ pressed }) => [styles.row, pressed ? styles.pressed : null]}
    >
      <View style={styles.text}>
        <AppText variant="body" bold>
          {label}
        </AppText>
        {value ? <AppText variant="muted">{value}</AppText> : null}
      </View>
      <AppText variant="heading" color={colors.textMuted} accessibilityElementsHidden importantForAccessibility="no">
        ›
      </AppText>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    minHeight: MIN_TOUCH,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    paddingVertical: space.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  text: { flex: 1, gap: 2 },
  pressed: { opacity: 0.85 },
});
