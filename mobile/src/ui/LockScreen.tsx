import { usePathname } from 'expo-router';
import { useEffect, useState } from 'react';
import { AppState, Keyboard, Platform, StyleSheet, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { FullWindowOverlay } from 'react-native-screens';

import { S } from '../copy/strings';
import { opensWithoutUnlock, useLock } from '../store/lock';
import { usePrefs } from '../store/prefs';
import { Body, Button, Title } from './components';
import { CrisisButton } from './CrisisButton';
import { VeraMark } from './Logo';
import { colors, space } from './theme';

/**
 * Covers every page while Vera is locked. The page underneath stays mounted, so a badge press still starts its
 * check and nothing half-written is lost. 988 and the trusted-contact text open without unlocking.
 */
export function LockScreen() {
  const helping = opensWithoutUnlock(usePathname());
  const { locked, covered, asked, onAppState, unlock } = useLock();
  const crisisSide = usePrefs((p) => p.crisisButtonSide);
  const [active, setActive] = useState(AppState.currentState === 'active');

  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => {
      onAppState(s);
      setActive(s === 'active');
    });
    return () => sub.remove();
  }, [onAppState]);

  const shown = (locked || covered) && !helping;
  useEffect(() => {
    // The keyboard has a window of its own, above this one.
    if (shown) Keyboard.dismiss();
  }, [shown]);
  useEffect(() => {
    if (shown && locked && active && !asked) void unlock();
  }, [shown, locked, active, asked, unlock]);

  if (!shown) return null;

  const page = (
    <SafeAreaProvider style={StyleSheet.absoluteFill}>
      <SafeAreaView style={styles.page}>
        <View style={{ alignItems: crisisSide === 'left' ? 'flex-start' : 'flex-end' }}>{locked ? <CrisisButton /> : null}</View>
        <View style={styles.middle}>
          <VeraMark size={132} />
          {locked ? (
            <>
              <Title center>{S.lock.title}</Title>
              <Body muted center>
                {S.lock.body}
              </Body>
            </>
          ) : null}
        </View>
        {locked ? <Button label={S.lock.unlock} icon="lock-open-outline" onPress={() => void unlock()} /> : null}
      </SafeAreaView>
    </SafeAreaProvider>
  );
  // On iOS a full-screen page is above everything else in the app, so the lock needs the window itself.
  return Platform.OS === 'ios' ? <FullWindowOverlay>{page}</FullWindowOverlay> : <View style={StyleSheet.absoluteFill}>{page}</View>;
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.bg, paddingHorizontal: space.lg, paddingVertical: space.md },
  middle: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: space.md },
});
