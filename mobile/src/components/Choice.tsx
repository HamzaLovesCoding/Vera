import { Pressable, StyleSheet, View } from 'react-native';

import { colors, MIN_TOUCH, radius, space } from '../theme';
import { AppText } from './AppText';

export type ChoiceOption<T extends string> = { value: T; label: string; accessibilityLabel?: string };

type Props<T extends string> = {
  options: ChoiceOption<T>[];
  value: T | null;
  onChange: (value: T) => void;
  /** Read before the options by screen readers. */
  label?: string;
  vertical?: boolean;
  testID?: string;
};

/** A row (or column) of large, single-select buttons. */
export function Choice<T extends string>({ options, value, onChange, label, vertical, testID }: Props<T>) {
  return (
    <View testID={testID} accessibilityRole="radiogroup" accessibilityLabel={label} style={[styles.wrap, vertical ? styles.vertical : null]}>
      {options.map((opt) => {
        const selected = opt.value === value;
        return (
          <Pressable
            key={opt.value}
            onPress={() => onChange(opt.value)}
            accessibilityRole="radio"
            accessibilityLabel={opt.accessibilityLabel ?? opt.label}
            accessibilityState={{ selected, checked: selected }}
            hitSlop={4}
            style={({ pressed }) => [
              styles.option,
              vertical ? styles.optionVertical : null,
              selected ? styles.selected : null,
              pressed ? styles.pressed : null,
            ]}
          >
            <AppText variant="body" bold={selected} color={selected ? colors.onPrimary : colors.text} center={!vertical}>
              {opt.label}
            </AppText>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  vertical: { flexDirection: 'column' },
  option: {
    minHeight: MIN_TOUCH,
    minWidth: MIN_TOUCH,
    paddingHorizontal: space.md,
    borderRadius: radius.md,
    borderWidth: 2,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    justifyContent: 'center',
    alignItems: 'center',
  },
  optionVertical: { alignItems: 'flex-start' },
  selected: { backgroundColor: colors.primary, borderColor: colors.primary },
  pressed: { opacity: 0.85 },
});
