import { router, type Stack } from 'expo-router';
import type { ComponentProps } from 'react';
import { View } from 'react-native';

import { S } from '../copy/strings';
import { usePrefs } from '../store/prefs';
import { Icon, Tappable } from './components';
import { CrisisButton } from './CrisisButton';
import { colors, font, space, type } from './theme';

type Options = Exclude<ComponentProps<typeof Stack>['screenOptions'], ((...a: never[]) => unknown) | undefined>;

/** Stands in for the back button on a screen that was opened with nothing behind it. */
function HeaderHome() {
  return (
    <Tappable accessibilityLabel={S.nav.home} onPress={() => router.replace('/')} style={{ padding: space.sm }}>
      <Icon name="home-outline" size={20} color={colors.text} />
    </Tappable>
  );
}

/** One header for every screen. `inTab`: the tab bar is on screen, so no Home button is needed. */
export function useHeaderOptions({ inTab = false } = {}): Options {
  const crisisSide = usePrefs((p) => p.crisisButtonSide);
  return {
    headerStyle: { backgroundColor: colors.bg },
    headerTintColor: colors.text,
    headerTitleStyle: { fontSize: type.body + 1, color: colors.text, fontFamily: font.bold },
    headerBackButtonDisplayMode: 'minimal',
    headerShadowVisible: false,
    contentStyle: { backgroundColor: colors.bg },
    headerBackTitle: S.back,
    // 988 is in the header of every screen that has one. On the left it
    // sits after the back button rather than replacing it.
    ...(crisisSide === 'left'
      ? {
          headerLeft: ({ canGoBack }) => (
            <View style={{ flexDirection: 'row', alignItems: 'center' }}>
              {canGoBack || inTab ? null : <HeaderHome />}
              <CrisisButton inHeader />
            </View>
          ),
          headerBackVisible: true,
        }
      : {
          headerRight: () => <CrisisButton inHeader />,
          // null leaves iOS's own back button in place.
          headerLeft: ({ canGoBack }) => (canGoBack || inTab ? null : <HeaderHome />),
        }),
  };
}
