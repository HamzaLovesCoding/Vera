import { StyleSheet, View } from 'react-native';

import { DEMO_SAFE_MODE } from '../config';
import { useSession } from '../state/session';
import { S } from '../strings';
import { colors, radius, space } from '../theme';
import { AppText } from './AppText';

/** Shown on every screen while a seeded demo account is signed in. */
export function SyntheticBanner() {
  const { isSynthetic } = useSession();
  if (!isSynthetic) return null;
  return (
    <View style={[styles.banner, styles.synthetic]} accessibilityRole="summary" accessibilityLabel={`${S.banners.synthetic}. ${S.banners.syntheticDetail}`}>
      <AppText variant="small" color={colors.synthetic} bold>
        {S.banners.synthetic}
      </AppText>
      <AppText variant="small" color={colors.synthetic}>
        {S.banners.syntheticDetail}
      </AppText>
    </View>
  );
}

export function SafeModeBanner({ always = false }: { always?: boolean }) {
  if (!DEMO_SAFE_MODE && !always) return null;
  return (
    <View style={[styles.banner, styles.info]} accessibilityRole="summary">
      <AppText variant="small" color={colors.infoText}>
        {DEMO_SAFE_MODE ? S.banners.safeMode : S.settings.safeModeOff}
      </AppText>
    </View>
  );
}

export type NoticeTone = 'info' | 'positive' | 'notSure';

export function Notice({ text, tone = 'info', testID }: { text: string; tone?: NoticeTone; testID?: string }) {
  const style = tone === 'positive' ? styles.positive : tone === 'notSure' ? styles.notSure : styles.info;
  const color = tone === 'positive' ? colors.positiveText : tone === 'notSure' ? colors.notSureText : colors.infoText;
  return (
    <View testID={testID} style={[styles.banner, style]} accessibilityLiveRegion="polite" accessible>
      <AppText variant="body" color={color}>
        {text}
      </AppText>
    </View>
  );
}

/** The visible "Not sure" marker for low-confidence readings (confidence < 0.6 or models disagree). */
export function NotSureBadge({ reason }: { reason?: string }) {
  return (
    <View style={styles.notSureRow} accessible accessibilityLabel={reason ? `${S.checkin.notSure}. ${reason}` : S.checkin.notSure}>
      <View style={styles.pill}>
        <AppText variant="small" color={colors.notSureText} bold>
          {S.checkin.notSure}
        </AppText>
      </View>
      {reason ? (
        <AppText variant="small" color={colors.notSureText} style={styles.reason}>
          {reason}
        </AppText>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  banner: { borderRadius: radius.md, paddingVertical: space.sm, paddingHorizontal: space.md, borderWidth: 1 },
  synthetic: { backgroundColor: colors.syntheticBg, borderColor: colors.synthetic },
  info: { backgroundColor: colors.infoBg, borderColor: colors.border },
  positive: { backgroundColor: colors.positiveBg, borderColor: colors.border },
  notSure: { backgroundColor: colors.notSureBg, borderColor: colors.notSureBorder },
  notSureRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: space.sm },
  pill: {
    backgroundColor: colors.notSureBg,
    borderColor: colors.notSureBorder,
    borderWidth: 2,
    borderRadius: radius.pill,
    paddingHorizontal: space.md,
    paddingVertical: 4,
  },
  reason: { flexShrink: 1 },
});
