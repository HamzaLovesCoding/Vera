import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Platform } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { S } from '../../copy/strings';
import { signalBadge } from '../../feedback/haptics';
import { call988, openDialer988 } from '../../safety/actions';
import { cancelOnPress } from '../../safety/countdown';
import { whenVisible } from '../../safety/whenVisible';
import { Body, Button, Title } from '../../ui/components';
import { CancelWindow } from '../../ui/CancelWindow';
import { goBack } from '../../ui/nav';
import { colors, space } from '../../ui/theme';

export default function Call988() {
  const [state, setState] = useState<'countdown' | 'needs_phone' | 'calling' | 'failed' | 'cancelled'>('countdown');
  // Set the moment it's cancelled or the call starts, so the two can never both happen.
  const decided = useRef(false);
  const stopWaiting = useRef(() => {});
  useEffect(() => () => stopWaiting.current(), []);

  const cancel = useCallback(() => {
    if (decided.current) return;
    decided.current = true;
    void signalBadge('cancelled');
    setState('cancelled');
  }, []);
  useFocusEffect(useCallback(() => (state === 'countdown' ? cancelOnPress(cancel) : undefined), [state, cancel]));

  const call = useCallback(() => {
    if (decided.current) return;
    decided.current = true;
    setState('needs_phone');
    let opened = false;
    // Neither iOS nor Android lets an app start a call from a locked phone, so this waits for it to be unlocked.
    stopWaiting.current = whenVisible(async () => {
      opened = true;
      setState('calling');
      if (!(await call988())) setState('failed');
    });
    // iOS asks to confirm the call even when Vera is open.
    if (!opened || Platform.OS === 'ios') void signalBadge('needsPhone');
  }, []);

  if (state === 'countdown') {
    return (
      <CancelWindow
        title={S.safety.callTitle}
        line={S.safety.callCountdown}
        detail={`${S.safety.callDetail}${Platform.OS === 'ios' ? ` ${S.safety.callingIosNote}` : ''}`}
        onElapsed={call}
        onCancel={cancel}
      />
    );
  }

  const title =
    state === 'cancelled' ? S.safety.callCancelled :
    state === 'failed' ? S.safety.callFailed :
    state === 'needs_phone' ? S.safety.callNeedsPhone : S.safety.callTitle;

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.bg, padding: space.lg, gap: space.lg, justifyContent: 'center' }}>
      <Title>{title}</Title>
      {state === 'calling' ? <Body>{S.safety.callDetail}</Body> : null}
      {state === 'needs_phone' ? (
        <Button variant="crisis" icon="call" label={S.support.call988} sub={S.support.lifeline} onPress={() => void openDialer988()} />
      ) : null}
      <Button variant="secondary" label={S.close} onPress={goBack} />
    </SafeAreaView>
  );
}
