import { Fraunces_600SemiBold, Fraunces_700Bold } from '@expo-google-fonts/fraunces';
import {
  Urbanist_400Regular,
  Urbanist_500Medium,
  Urbanist_600SemiBold,
  Urbanist_700Bold,
  Urbanist_800ExtraBold,
  useFonts,
} from '@expo-google-fonts/urbanist';
import { router, Stack, usePathname } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useRef, useState } from 'react';
import { AppState, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { onReminderOpened } from '../../modules/vera-reminders';
import { handleGesture } from '../badge/actions';
import { checkBadgeMedia } from '../badge/badgeMedia';
import { resumeBadge, useBadgeBle } from '../badge/ble';
import { onBadgeGesture } from '../badge/events';
import { ListeningProvider } from '../capture/ListeningProvider';
import { S } from '../copy/strings';
import { ready } from '../crypto/e2e';
import { syncHealthIfStale } from '../health/healthkit';
import { refreshModelStatus } from '../journal/transcriber';
import { useLock } from '../store/lock';
import { useMeds } from '../store/meds';
import { usePrefs } from '../store/prefs';
import { useSession } from '../store/session';
import { Body, Screen } from '../ui/components';
import { useHeaderOptions } from '../ui/header';
import { LockScreen } from '../ui/LockScreen';
import { VeraMark } from '../ui/Logo';
import { space } from '../ui/theme';

function BadgeRouter() {
  const path = usePathname();
  const pathRef = useRef(path);
  useEffect(() => {
    pathRef.current = path;
  }, [path]);
  useEffect(() => onBadgeGesture((g) => handleGesture(g, pathRef.current)), []);
  useEffect(refreshModelStatus, []);
  const userId = useSession((s) => s.user?.id);
  useEffect(() => {
    if (userId) void resumeBadge(userId);
  }, [userId]);
  const connected = useBadgeBle((b) => b.status === 'connected');
  useEffect(() => {
    if (connected) void checkBadgeMedia();
  }, [connected]);
  return null;
}

/** Keeps shared Apple Health data current without anyone pressing Sync. */
function HealthSync() {
  const sharing = useSession((s) => !!s.token && !!s.user?.health_sharing_enabled);
  useEffect(() => {
    if (!sharing) return;
    void syncHealthIfStale();
    const sub = AppState.addEventListener('change', (st) => st === 'active' && void syncHealthIfStale());
    return () => sub.remove();
  }, [sharing]);
  return null;
}

/** Loads this account's medication, keeps its reminders scheduled, and opens the page when one is tapped. */
function Reminders() {
  const userId = useSession((s) => s.user?.id);
  const path = usePathname();
  const [taps, setTaps] = useState(0);
  const handled = useRef(0);
  useEffect(() => {
    if (!userId) return;
    void useMeds.getState().load(userId).catch(() => {});
    return () => useMeds.getState().close();
  }, [userId]);
  useEffect(() => onReminderOpened(() => setTaps((n) => n + 1)), []);
  useEffect(() => {
    // When the tap started the app, "/" is still about to redirect to Home and would win.
    if (taps === handled.current || path === '/') return;
    handled.current = taps;
    router.navigate('/medication');
  }, [taps, path]);
  return null;
}

export default function RootLayout() {
  const [booted, setBooted] = useState(false);
  const hydrate = useSession((s) => s.hydrate);
  const loadPrefs = usePrefs((p) => p.load);
  const signedIn = useSession((s) => !!s.token && !!s.user);
  const headerOptions = useHeaderOptions();
  // If the fonts fail to load we carry on with the system font rather than block.
  const [fontsLoaded, fontError] = useFonts({
    Urbanist_400Regular,
    Urbanist_500Medium,
    Urbanist_600SemiBold,
    Urbanist_700Bold,
    Urbanist_800ExtraBold,
    Fraunces_600SemiBold,
    Fraunces_700Bold,
  });
  const fontsReady = fontsLoaded || !!fontError;

  useEffect(() => {
    void (async () => {
      try {
        await ready();
        await hydrate();
        // Before the first page shows, so a locked journal never flashes past.
        const userId = useSession.getState().user?.id;
        if (userId) await useLock.getState().load(userId);
        await loadPrefs();
      } catch {
        // If the Keychain can't be read, start signed out rather than hang on the
        // loading screen; the crisis line must stay reachable.
        useSession.setState({ hydrated: true });
        usePrefs.setState({ loaded: true });
      } finally {
        setBooted(true);
      }
    })();
  }, [hydrate, loadPrefs]);

  return (
    <SafeAreaProvider>
      <StatusBar style="dark" />
      {!booted || !fontsReady ? (
        <Screen scroll={false} style={{ justifyContent: 'center', alignItems: 'center', gap: space.lg }}>
          <View accessible accessibilityRole="progressbar" accessibilityLabel={S.loading}>
            <VeraMark size={132} animated />
          </View>
          <Body muted center>
            {S.loading}
          </Body>
        </Screen>
      ) : (
        <>
          {signedIn ? (
            <>
              <ListeningProvider />
              <BadgeRouter />
              <HealthSync />
              <Reminders />
            </>
          ) : null}
          <Stack screenOptions={headerOptions}>
            <Stack.Screen name="index" options={{ headerShown: false }} />
            <Stack.Screen name="welcome" options={{ headerShown: false }} />
            <Stack.Screen name="login" options={{ title: S.auth.signIn }} />
            <Stack.Screen name="register" options={{ title: S.auth.createAccount }} />
            <Stack.Screen name="safety/call" options={{ title: S.safety.callTitle, presentation: 'fullScreenModal', headerShown: false }} />
            <Stack.Screen name="support" options={{ presentation: 'fullScreenModal', headerShown: false }} />
            <Stack.Protected guard={signedIn}>
              {/* No swipe back: what's behind the tabs is the signed-out welcome screen. */}
              <Stack.Screen name="(tabs)" options={{ headerShown: false, gestureEnabled: false }} />
              <Stack.Screen name="setup-contact" options={{ title: S.setupContact.title }} />
              <Stack.Screen name="checkin" options={{ title: S.checkin.title, gestureEnabled: false }} />
              <Stack.Screen name="source" options={{ title: S.source.title }} />
              <Stack.Screen name="quicklog" options={{ title: S.quicklog.title }} />
              <Stack.Screen name="journal/[id]" options={{ title: S.journal.editTitle }} />
              <Stack.Screen name="medication/[id]" options={{ title: S.meds.edit }} />
              <Stack.Screen name="safety/text" options={{ title: S.safety.textTitle, presentation: 'fullScreenModal', headerShown: false }} />
              <Stack.Screen name="settings/index" options={{ title: S.settings.title }} />
              <Stack.Screen name="settings/contact" options={{ title: S.settings.contact }} />
              <Stack.Screen name="settings/clinicians" options={{ title: S.clinicians.title }} />
              <Stack.Screen name="settings/audit" options={{ title: S.audit.title }} />
              <Stack.Screen name="settings/health" options={{ title: S.health.title }} />
              <Stack.Screen name="settings/badge" options={{ title: S.badge.connectTitle }} />
              <Stack.Screen name="settings/voice" options={{ title: S.voice.title }} />
              <Stack.Screen name="settings/transcription" options={{ title: S.transcription.title }} />
              <Stack.Screen name="settings/demo" options={{ title: S.demo.title }} />
            </Stack.Protected>
          </Stack>
          {signedIn ? <LockScreen /> : null}
        </>
      )}
    </SafeAreaProvider>
  );
}
