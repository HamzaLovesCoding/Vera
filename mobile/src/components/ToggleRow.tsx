import { Pressable, StyleSheet, Switch, View } from 'react-native';

import { colors, MIN_TOUCH, space } from '../theme';
import { AppText } from './AppText';

type Props = {
  label: string;
  help?: string;
  value: boolean;
  onChange: (value: boolean) => void;
  disabled?: boolean;
  testID?: string;
};

/** A whole-row switch: the label, help text and switch are one big touch target. */
export function ToggleRow({ label, help, value, onChange, disabled, testID }: Props) {
  return (
    <Pressable
      testID={testID}
      onPress={() => !disabled && onChange(!value)}
      accessibilityRole="switch"
      accessibilityLabel={label}
      accessibilityHint={help}
      accessibilityState={{ checked: value, disabled: !!disabled }}
      style={({ pressed }) => [styles.row, pressed ? styles.pressed : null, disabled ? styles.disabled : null]}
    >
      <View style={styles.text}>
        <AppText variant="body" bold>
          {label}
        </AppText>
        {help ? <AppText variant="muted">{help}</AppText> : null}
      </View>
      <Switch
        value={value}
        onValueChange={onChange}
        disabled={disabled}
        trackColor={{ false: colors.border, true: colors.primary }}
        thumbColor={colors.surface}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { minHeight: MIN_TOUCH, flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: space.sm },
  text: { flex: 1, gap: 2 },
  pressed: { opacity: 0.85 },
  disabled: { opacity: 0.5 },
});
