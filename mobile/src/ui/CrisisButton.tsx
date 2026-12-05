import { usePathname } from 'expo-router';
import { StyleSheet, Text } from 'react-native';

import { handleGesture } from '../badge/actions';
import { S } from '../copy/strings';
import { Icon, Tappable } from './components';
import { colors, font, radius, type } from './theme';

/**
 * Small 988 button for the header of every screen. It does exactly what a
 * triple tap on the badge does: the 5-second cancel window, then the call.
 * That window (plus iOS's own confirm prompt) is what makes a button this
 * small safe to put in reach of a stray tap.
 * `inHeader` drops the pink fill: iOS already wraps header buttons in its own
 * glass capsule, and a pill inside that capsule reads as a double bubble.
 */
export function CrisisButton({ inHeader }: { inHeader?: boolean }) {
  const path = usePathname();
  return (
    <Tappable
      accessibilityLabel={`${S.home.crisis}. ${S.home.crisisSub}`}
      onPress={() => handleGesture('triple', path)}
      style={[styles.btn, inHeader ? styles.inHeader : {}]}
    >
      <Icon name="call" size={14} color={colors.crisis} />
      <Text style={styles.label}>{S.home.crisisShort}</Text>
    </Tappable>
  );
}

const styles = StyleSheet.create({
  btn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    height: 36,
    paddingHorizontal: 12,
    borderRadius: radius.pill,
    backgroundColor: colors.crisisSoft,
  },
  inHeader: { backgroundColor: 'transparent', paddingHorizontal: 8 },
  label: { fontFamily: font.bold, fontSize: type.small, color: colors.crisis, fontVariant: ['tabular-nums'] },
});
