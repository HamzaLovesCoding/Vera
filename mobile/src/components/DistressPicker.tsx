import { Pressable, StyleSheet, View } from 'react-native';

import { S } from '../strings';
import { colors, MIN_TOUCH, radius, space } from '../theme';
import { AppText } from './AppText';
import { Button } from './Button';

type Props = {
  title: string;
  value: number | null;
  onChange: (value: number) => void;
  /** Shows "Skip this question" (the rating is always optional). */
  onSkip?: () => void;
  testID?: string;
};

/** Distress 1-5 with words under each number, big enough to hit without looking closely. */
export function DistressPicker({ title, value, onChange, onSkip, testID }: Props) {
  return (
    <View style={styles.wrap} testID={testID}>
      <AppText variant="heading">{title}</AppText>
      <View style={styles.row} accessibilityRole="radiogroup" accessibilityLabel={title}>
        {[1, 2, 3, 4, 5].map((n) => {
          const selected = value === n;
          return (
            <Pressable
              key={n}
              testID={testID ? `${testID}-${n}` : undefined}
              onPress={() => onChange(n)}
              accessibilityRole="radio"
              accessibilityLabel={S.distress.optionA11y(n)}
              accessibilityState={{ selected, checked: selected }}
              style={({ pressed }) => [styles.option, selected ? styles.selected : null, pressed ? styles.pressed : null]}
            >
              <AppText variant="title" color={selected ? colors.onPrimary : colors.text} center>
                {S.distress.option(n)}
              </AppText>
              <AppText variant="small" color={selected ? colors.onPrimary : colors.textMuted} center>
                {S.distress.labels[n - 1]}
              </AppText>
            </Pressable>
          );
        })}
      </View>
      {value !== null ? (
        <AppText variant="muted" accessibilityLiveRegion="polite">
          {S.distress.selected(value)}
        </AppText>
      ) : null}
      {onSkip ? <Button label={S.distress.skip} variant="quiet" onPress={onSkip} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: space.md },
  row: { flexDirection: 'row', gap: space.sm, flexWrap: 'wrap' },
  option: {
    flexGrow: 1,
    flexBasis: 56,
    minHeight: MIN_TOUCH + 28,
    borderRadius: radius.md,
    borderWidth: 2,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: space.sm,
    paddingHorizontal: 2,
  },
  selected: { backgroundColor: colors.primary, borderColor: colors.primary },
  pressed: { opacity: 0.85 },
});
