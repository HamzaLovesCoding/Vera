import { StyleSheet, View } from 'react-native';

import { S } from '../strings';
import { colors, radius, space } from '../theme';
import { oneDecimal } from '../util/format';
import { AppText } from './AppText';
import { Card } from './Card';

export type DistressPoint = { label: string; before: number; after: number };

const BAR_HEIGHT = 120;

/** Before/after distress for recent check-ins as simple paired bars (no chart library needed). */
export function DistressChart({ points }: { points: DistressPoint[] }) {
  if (points.length === 0) {
    return (
      <Card title={S.journal.chartTitle} tone="soft">
        <AppText variant="muted">{S.journal.chartEmpty}</AppText>
      </Card>
    );
  }
  const avgBefore = points.reduce((sum, p) => sum + p.before, 0) / points.length;
  const avgAfter = points.reduce((sum, p) => sum + p.after, 0) / points.length;
  return (
    <Card title={S.journal.chartTitle} tone="soft" testID="distress-chart">
      <AppText variant="body">{S.journal.chartAverage(oneDecimal(avgBefore), oneDecimal(avgAfter))}</AppText>
      <View style={styles.legend} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <View style={[styles.swatch, styles.before]} />
        <AppText variant="small">{S.journal.before}</AppText>
        <View style={[styles.swatch, styles.after]} />
        <AppText variant="small">{S.journal.after}</AppText>
      </View>
      <View style={styles.chart}>
        {points.map((p, i) => (
          <View key={`${p.label}-${i}`} style={styles.group} accessible accessibilityLabel={S.journal.chartBarA11y(p.label, p.before, p.after)}>
            <View style={styles.bars}>
              <View style={[styles.bar, styles.before, { height: (p.before / 5) * BAR_HEIGHT }]} />
              <View style={[styles.bar, styles.after, { height: (p.after / 5) * BAR_HEIGHT }]} />
            </View>
            <AppText variant="small" color={colors.textMuted} numberOfLines={1} style={styles.label}>
              {p.label}
            </AppText>
          </View>
        ))}
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  legend: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  swatch: { width: 16, height: 16, borderRadius: 4 },
  chart: { flexDirection: 'row', alignItems: 'flex-end', gap: space.sm, minHeight: BAR_HEIGHT + 28, flexWrap: 'nowrap' },
  group: { flex: 1, alignItems: 'center', minWidth: 22 },
  bars: { flexDirection: 'row', alignItems: 'flex-end', gap: 2, height: BAR_HEIGHT },
  bar: { width: 9, borderTopLeftRadius: radius.sm / 2, borderTopRightRadius: radius.sm / 2, minHeight: 4 },
  before: { backgroundColor: colors.secondary },
  after: { backgroundColor: colors.primary },
  label: { marginTop: 4, fontSize: 12 },
});
