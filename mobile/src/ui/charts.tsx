import { useState } from 'react';
import { type GestureResponderEvent, StyleSheet, Text, View } from 'react-native';

import { Row } from './components';
import { colors, font, radius, space, type } from './theme';

/** A page's headline: a quiet label, one large value, and a line about it. */
export function Figure({ label, value, unit, detail }: { label: string; value: string; unit?: string; detail?: string }) {
  return (
    <View style={{ gap: 2 }} accessible accessibilityLiveRegion="polite">
      <Text style={styles.caption}>{label}</Text>
      <Text style={styles.figure}>
        {value}
        {unit ? <Text style={styles.unit}>{unit}</Text> : null}
      </Text>
      {detail ? <Text style={styles.caption}>{detail}</Text> : null}
    </View>
  );
}

/** Label, number and a thin bar. `sub` is a quieter line for what the number is compared with. */
export function BarRow({
  label,
  value,
  max,
  shown,
  sub,
  color = colors.primary,
  accessibilityLabel,
}: {
  label: string;
  value: number;
  max: number;
  shown: string;
  sub?: string;
  color?: string;
  accessibilityLabel?: string;
}) {
  return (
    <View accessible accessibilityLabel={accessibilityLabel ?? [label, shown, sub].filter(Boolean).join('. ')} style={{ gap: 6 }}>
      <Row style={{ justifyContent: 'space-between', alignItems: 'baseline' }}>
        <Text style={styles.barLabel}>{label}</Text>
        <Text style={styles.barValue}>{shown}</Text>
      </Row>
      <View style={styles.track}>
        <View style={{ width: `${max ? (value / max) * 100 : 0}%`, height: '100%', backgroundColor: color, borderRadius: radius.pill }} />
      </View>
      {sub ? <Text style={styles.small}>{sub}</Text> : null}
    </View>
  );
}

export type Column = { value: number | null; /** Under the column, when there's room for all of them. */ tick?: string };

const PLOT = 132;
const LEVELS = [1, 2, 3, 4, 5];
/** The primary colour at 30% on white. Solid, so the grid lines don't show through the bars. */
const QUIET = '#C6CDDC';

/**
 * Ratings from 1 to 5 over time. Touch or drag to read one column; VoiceOver steps through them.
 * A column with nothing logged is a small dot, so a gap never looks like a low rating.
 */
export function RatingChart({
  columns,
  selected,
  onSelect,
  start,
  end,
  accessibilityLabel,
  accessibilityValue,
}: {
  columns: Column[];
  selected: number | null;
  onSelect: (i: number | null) => void;
  start: string;
  end: string;
  accessibilityLabel: string;
  accessibilityValue: string;
}) {
  const [width, setWidth] = useState(0);
  const slot = width / columns.length;
  const at = (e: GestureResponderEvent) => Math.min(columns.length - 1, Math.max(0, Math.floor(e.nativeEvent.locationX / slot)));
  const step = (by: number) => onSelect(Math.min(columns.length - 1, Math.max(0, selected == null ? columns.length - 1 : selected + by)));

  return (
    <View
      accessible
      accessibilityRole="adjustable"
      accessibilityLabel={accessibilityLabel}
      accessibilityValue={{ text: accessibilityValue }}
      accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
      onAccessibilityAction={(e) => step(e.nativeEvent.actionName === 'increment' ? 1 : -1)}
      style={{ gap: space.sm }}
    >
      <View style={{ flexDirection: 'row' }}>
        <View
          style={{ flex: 1, height: PLOT }}
          onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
          onStartShouldSetResponder={() => true}
          onResponderGrant={(e) => onSelect(at(e) === selected ? null : at(e))}
          onResponderMove={(e) => at(e) !== selected && onSelect(at(e))}
        >
          {/* Children don't take touches, so locationX is always measured from this view. */}
          <View pointerEvents="none" style={StyleSheet.absoluteFill}>
            {LEVELS.map((n) => (
              <View key={n} style={[styles.grid, { bottom: (n / 5) * PLOT }]} />
            ))}
            <View style={styles.columns}>
              {columns.map((c, i) => (
                <View key={i} style={{ flex: 1, alignItems: 'center' }}>
                  {c.value == null ? (
                    <View style={styles.empty} />
                  ) : (
                    <View
                      style={{
                        width: '64%',
                        maxWidth: 20,
                        height: (c.value / 5) * PLOT,
                        backgroundColor: selected == null || selected === i ? colors.primary : QUIET,
                        borderTopLeftRadius: 4,
                        borderTopRightRadius: 4,
                      }}
                    />
                  )}
                </View>
              ))}
            </View>
          </View>
        </View>
        <View style={{ width: 20, height: PLOT }}>
          {[1, 3, 5].map((n) => (
            <Text key={n} style={[styles.small, styles.level, { bottom: (n / 5) * PLOT - 9 }]}>
              {n}
            </Text>
          ))}
        </View>
      </View>
      <View style={{ flexDirection: 'row', marginRight: 20 }}>
        {columns.every((c) => c.tick) ? (
          columns.map((c, i) => (
            <Text key={i} style={[styles.small, { flex: 1, textAlign: 'center' }]}>
              {c.tick}
            </Text>
          ))
        ) : (
          <>
            <Text style={[styles.small, { flex: 1 }]}>{start}</Text>
            <Text style={styles.small}>{end}</Text>
          </>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  caption: { fontFamily: font.medium, fontSize: type.small, color: colors.muted, lineHeight: type.small * 1.4 },
  figure: { fontFamily: font.bold, fontSize: type.huge, color: colors.text, letterSpacing: -0.8, fontVariant: ['tabular-nums'] },
  unit: { fontFamily: font.medium, fontSize: type.body, color: colors.muted, letterSpacing: 0 },
  barLabel: { fontFamily: font.semibold, fontSize: type.small, color: colors.text, flexShrink: 1 },
  barValue: { fontFamily: font.bold, fontSize: type.small, color: colors.text, fontVariant: ['tabular-nums'] },
  track: { height: 6, backgroundColor: colors.bgDeep, borderRadius: radius.pill, overflow: 'hidden' },
  small: { fontFamily: font.medium, fontSize: type.tiny, color: colors.muted },
  grid: { position: 'absolute', left: 0, right: 0, height: StyleSheet.hairlineWidth, backgroundColor: colors.border },
  columns: { flex: 1, flexDirection: 'row', alignItems: 'flex-end', borderBottomWidth: 1, borderColor: colors.border },
  empty: { width: 4, height: 4, borderRadius: 2, backgroundColor: colors.border, marginBottom: 6 },
  level: { position: 'absolute', right: 0, lineHeight: 18 },
});
