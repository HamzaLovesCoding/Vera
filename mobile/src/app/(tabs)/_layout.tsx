import { NativeTabs } from 'expo-router/native-tabs';

import { S } from '../../copy/strings';
import { colors } from '../../ui/theme';

const scene = { backgroundColor: colors.bg };

/**
 * The places people come back to, in Apple's own tab bar (Liquid Glass on iOS 26 and later). Icons only, and
 * it tucks away while someone reads down a page. VoiceOver still reads each name. Settings is behind the gear on Home.
 */
export default function TabsLayout() {
  return (
    <NativeTabs
      minimizeBehavior="onScrollDown"
      tintColor={colors.primary}
      iconColor={{ default: colors.text, selected: colors.primary }}
    >
      <NativeTabs.Trigger name="home" contentStyle={scene} accessibilityLabel={S.nav.home}>
        <NativeTabs.Trigger.Label hidden />
        <NativeTabs.Trigger.Icon sf={{ default: 'house', selected: 'house.fill' }} md="home" />
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="journal" contentStyle={scene} accessibilityLabel={S.journal.title}>
        <NativeTabs.Trigger.Label hidden />
        <NativeTabs.Trigger.Icon sf={{ default: 'book', selected: 'book.fill' }} md="menu_book" />
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="trends" contentStyle={scene} accessibilityLabel={S.trends.title}>
        <NativeTabs.Trigger.Label hidden />
        <NativeTabs.Trigger.Icon sf={{ default: 'chart.bar', selected: 'chart.bar.fill' }} md="bar_chart" />
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="medication" contentStyle={scene} accessibilityLabel={S.meds.title}>
        <NativeTabs.Trigger.Label hidden />
        <NativeTabs.Trigger.Icon sf={{ default: 'pills', selected: 'pills.fill' }} md="medication" />
      </NativeTabs.Trigger>
    </NativeTabs>
  );
}
