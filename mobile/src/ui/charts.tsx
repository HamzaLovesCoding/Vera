import { useState } from 'react';
import { type GestureResponderEvent, StyleSheet, Text, View } from 'react-native';

import { styles as ui } from './components';
import { colors, font, space, type } from './theme';

/** What a chart says, in one large word or two, between a label and a line about it. */
export function Figure({ label, value, detail }: { label: string; value: string; detail: string }) {
  return (
    <View style={{ gap: 2 }} accessible accessibilityLiveRegion="polite">
      <Text style={ui.hint}>{label}</Text>
      <Text style={styles.figure}>{value}</Text>
      <Text style={ui.hint}>{detail}</Text>
    </View>
  );
}

/** A smaller number that goes with the chart. Two sit side by side. */
export function Stat({ value, label }: { value: string; label: string }) {
  return (
    <View style={{ flex: 1, gap: 2 }} accessible>
      <Text style={styles.stat}>{value}</Text>
      <Text style={ui.hint}>{label}</Text>
    </View>
  );
}

export type Column = { value: number | null; /** Under the column, when there's room for all of them. */ tick?: string };

const PLOT = 140;
/** Room for the longest word on the 1-5 scale. */
const LEVELS_WIDTH = 104;
/** The primary colour at 30% on white. Solid, so the grid lines don't show through the bars. */
const QUIET = '#C6CDDC';

/**
 * Ratings from 1 to 5 over time. Touch or drag to read one column; VoiceOver steps through them.
 * A column with nothing logged is a small dot, so a gap never looks like a low rating.
 */
export function RatingChart({
  columns,
  levels,
  selected,
  onSelect,
  start,
  end,
  accessibilityLabel,
  accessibilityValue,
}: {
  columns: Column[];
  /** What to call the ratings that get a line. Words, so the chart needs no key. */
  levels: { at: number; label: string }[];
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
            {levels.map((l) => (
              <View key={l.at} style={[styles.grid, { bottom: (l.at / 5) * PLOT }]} />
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
                        maxWidth: 40,
                        height: (c.value / 5) * PLOT,
                        backgroundColor: selected == null || selected === i ? colors.primary : QUIET,
                        borderTopLeftRadius: 6,
                        borderTopRightRadius: 6,
                      }}
                    />
                  )}
                </View>
              ))}
            </View>
          </View>
        </View>
        <View style={{ width: LEVELS_WIDTH, height: PLOT }}>
          {levels.map((l) => (
            <Text key={l.at} numberOfLines={1} adjustsFontSizeToFit style={[styles.small, styles.level, { bottom: (l.at / 5) * PLOT - 9 }]}>
              {l.label}
            </Text>
          ))}
        </View>
      </View>
      <View style={{ flexDirection: 'row', marginRight: LEVELS_WIDTH }}>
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
  figure: { fontFamily: font.bold, fontSize: type.title, color: colors.text, letterSpacing: -0.6, lineHeight: type.title * 1.2 },
  stat: { fontFamily: font.bold, fontSize: type.large, color: colors.text, letterSpacing: -0.2, fontVariant: ['tabular-nums'] },
  small: { fontFamily: font.medium, fontSize: type.tiny, color: colors.muted },
  grid: { position: 'absolute', left: 0, right: 0, height: StyleSheet.hairlineWidth, backgroundColor: colors.border },
  columns: { flex: 1, flexDirection: 'row', alignItems: 'flex-end', borderBottomWidth: 1, borderColor: colors.border },
  empty: { width: 4, height: 4, borderRadius: 2, backgroundColor: colors.border, marginBottom: 6 },
  level: { position: 'absolute', left: space.sm + 2, right: 0, lineHeight: 18 },
});
