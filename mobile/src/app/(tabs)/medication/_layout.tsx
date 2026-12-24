import { Stack } from 'expo-router';

import { S } from '../../../copy/strings';
import { useHeaderOptions } from '../../../ui/header';

/** Native tabs have no header of their own, so this tab gets one from a stack. */
export default function MedicationTab() {
  return (
    <Stack screenOptions={useHeaderOptions({ inTab: true })}>
      <Stack.Screen name="index" options={{ title: S.meds.title }} />
    </Stack>
  );
}
