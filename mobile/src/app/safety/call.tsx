import { router } from 'expo-router';
import { useCallback, useState } from 'react';
import { Platform } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { S } from '../../copy/strings';
import { call988 } from '../../safety/actions';
import { Body, Button, Title } from '../../ui/components';
import { CancelWindow } from '../../ui/CancelWindow';
import { colors, space } from '../../ui/theme';

export default function Call988() {
  const [state, setState] = useState<'countdown' | 'calling' | 'failed' | 'cancelled'>('countdown');

  const call = useCallback(async () => {
    setState('calling');
    const ok = await call988();
    if (!ok) setState('failed');
  }, []);

  if (state === 'countdown') {
    return (
      <CancelWindow
        title={S.safety.callTitle}
        line={S.safety.callCountdown}
        detail={`${S.safety.callDetail}${Platform.OS === 'ios' ? ` ${S.safety.callingIosNote}` : ''}`}
        onElapsed={call}
        onCancel={() => setState('cancelled')}
      />
    );
  }

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.bg, padding: space.lg, gap: space.lg, justifyContent: 'center' }}>
      <Title>{state === 'cancelled' ? S.safety.cancelled : state === 'failed' ? S.safety.callFailed : S.safety.callTitle}</Title>
      {state === 'calling' ? <Body>{S.safety.callDetail}</Body> : null}
      <Button variant="secondary" label={S.close} onPress={() => router.back()} />
    </SafeAreaView>
  );
}
