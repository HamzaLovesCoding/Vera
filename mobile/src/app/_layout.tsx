import { Fraunces_600SemiBold, Fraunces_700Bold } from '@expo-google-fonts/fraunces';
import {
  Urbanist_400Regular,
  Urbanist_500Medium,
  Urbanist_600SemiBold,
  Urbanist_700Bold,
  Urbanist_800ExtraBold,
  useFonts,
} from '@expo-google-fonts/urbanist';
import { Stack, usePathname } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { handleGesture } from '../badge/actions';
import { onBadgeGesture } from '../badge/events';
import { ListeningProvider } from '../capture/ListeningProvider';
import { S } from '../copy/strings';
import { ready } from '../crypto/e2e';
import { refreshModelStatus } from '../journal/transcriber';
import { usePrefs } from '../store/prefs';
import { useSession } from '../store/session';
import { Body, Screen } from '../ui/components';
import { CrisisButton } from '../ui/CrisisButton';
import { VeraMark } from '../ui/Logo';
import { colors, font, space, type } from '../ui/theme';

function BadgeRouter() {
  const path = usePathname();
  const pathRef = useRef(path);
  useEffect(() => {
    pathRef.current = path;
  }, [path]);
  useEffect(() => onBadgeGesture((g) => handleGesture(g, pathRef.current)), []);
  useEffect(refreshModelStatus, []);
  return null;
}

export default function RootLayout() {
  const [booted, setBooted] = useState(false);
  const hydrate = useSession((s) => s.hydrate);
  const loadPrefs = usePrefs((p) => p.load);
  const signedIn = useSession((s) => !!s.token && !!s.user);
  const crisisSide = usePrefs((p) => p.crisisButtonSide);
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
        await Promise.all([hydrate(), loadPrefs()]);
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
            </>
          ) : null}
          <Stack
            screenOptions={{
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
                ? { headerLeft: () => <CrisisButton inHeader />, headerBackVisible: true }
                : { headerRight: () => <CrisisButton inHeader /> }),
            }}
          >
            <Stack.Screen name="index" options={{ headerShown: false }} />
            <Stack.Screen name="welcome" options={{ headerShown: false }} />
            <Stack.Screen name="login" options={{ title: S.auth.signIn }} />
            <Stack.Screen name="register" options={{ title: S.auth.createAccount }} />
            <Stack.Screen name="safety/call" options={{ title: S.safety.callTitle, presentation: 'fullScreenModal', headerShown: false }} />
            <Stack.Screen name="support" options={{ presentation: 'fullScreenModal', headerShown: false }} />
            <Stack.Protected guard={signedIn}>
              <Stack.Screen name="home" options={{ headerShown: false }} />
              <Stack.Screen name="setup-contact" options={{ title: S.setupContact.title }} />
              <Stack.Screen name="checkin" options={{ title: S.checkin.title, gestureEnabled: false }} />
              <Stack.Screen name="quicklog" options={{ title: S.quicklog.title }} />
              <Stack.Screen name="journal/index" options={{ title: S.journal.title }} />
              <Stack.Screen name="journal/[id]" options={{ title: S.journal.editTitle }} />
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
        </>
      )}
    </SafeAreaProvider>
  );
}
