import { Stack } from 'expo-router';

import { useHealthAutoSync } from '../../health/useHealthAutoSync';
import { colors } from '../../theme';

export default function AppLayout() {
  useHealthAutoSync();
  return (
    <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.background } }}>
      <Stack.Screen name="index" />
      <Stack.Screen name="crisis" options={{ presentation: 'fullScreenModal', animation: 'fade' }} />
      <Stack.Screen name="safety/text" options={{ presentation: 'fullScreenModal', gestureEnabled: false, animation: 'fade' }} />
      <Stack.Screen name="safety/call" options={{ presentation: 'fullScreenModal', gestureEnabled: false, animation: 'fade' }} />
      <Stack.Screen name="checkin" options={{ gestureEnabled: false }} />
    </Stack>
  );
}
