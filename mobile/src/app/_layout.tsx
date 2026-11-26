import { Stack } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { BadgeProvider } from '../badge/BadgeProvider';
import { AudioCaptureProvider } from '../services/audio/AudioCaptureProvider';
import { DeviceProvider, useDevice } from '../state/device';
import { SessionProvider, useSession } from '../state/session';
import { colors } from '../theme';

void SplashScreen.preventAutoHideAsync().catch(() => undefined);

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <DeviceProvider>
        <SessionProvider>
          <AudioCaptureProvider>
            <BadgeProvider>
              <RootStack />
            </BadgeProvider>
          </AudioCaptureProvider>
        </SessionProvider>
      </DeviceProvider>
    </SafeAreaProvider>
  );
}

function RootStack() {
  const { status } = useSession();
  const { loaded } = useDevice();
  const ready = status !== 'loading' && loaded;
  const signedIn = status === 'signedIn';

  useEffect(() => {
    if (ready) void SplashScreen.hideAsync().catch(() => undefined);
  }, [ready]);

  return (
    <>
      <StatusBar style="dark" />
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.background } }}>
        {/* Explicit redirects: by default expo-router would open sign-in (not welcome) when signed out. */}
        <Stack.Protected guard={!signedIn} redirectTo="/">
          <Stack.Screen name="welcome" />
          <Stack.Screen name="sign-in" />
          <Stack.Screen name="register" />
        </Stack.Protected>
        <Stack.Protected guard={signedIn} redirectTo="/welcome">
          <Stack.Screen name="(app)" />
        </Stack.Protected>
      </Stack>
    </>
  );
}
