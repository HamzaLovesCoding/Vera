/**
 * Triple tap: call 988. Vibrates (confirm), then a full-screen 5-second cancel window. Android
 * places the call directly (CALL_PHONE); iOS opens the dialer with 988 ready. In safe mode
 * nothing is dialled: the screen says exactly what would have happened.
 */
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Platform, StyleSheet, View } from 'react-native';

import { useBadge, useBadgeInterceptor } from '../../../badge/BadgeProvider';
import { AppText } from '../../../components/AppText';
import { Notice } from '../../../components/Banners';
import { Button } from '../../../components/Button';
import { Screen } from '../../../components/Screen';
import { callOutcomeText } from '../../../safety/callText';
import { useCancelWindow } from '../../../safety/useCancelWindow';
import { callNumber, defaultPhoneDeps, type CallOutcome } from '../../../services/phone';
import { S } from '../../../strings';
import { colors, space } from '../../../theme';

type Phase = 'counting' | 'calling' | 'cancelled' | 'done';

export default function Call988() {
  const router = useRouter();
  const { feedback } = useBadge();
  const [phase, setPhase] = useState<Phase>('counting');
  const [outcome, setOutcome] = useState<CallOutcome | null>(null);

  const place = async () => {
    setPhase('calling');
    const result = await callNumber(defaultPhoneDeps());
    setOutcome(result);
    if (result !== 'unavailable') feedback('sent');
    setPhase('done');
  };

  const { remaining, status, cancel } = useCancelWindow(phase === 'counting', () => void place());

  const doCancel = () => {
    if (cancel()) {
      feedback('cancel');
      setPhase('cancelled');
    }
  };

  useBadgeInterceptor(() => {
    if (status === 'counting') doCancel();
    return true;
  }, phase === 'counting');

  const goHome = () => (router.canGoBack() ? router.back() : router.replace('/'));

  if (phase === 'counting') {
    return (
      <Screen title={S.safety.callTitle} showSafeMode testID="call-countdown" scroll={false}>
        <View style={styles.countdown}>
          <AppText variant="display" center accessibilityLiveRegion="assertive" testID="call-countdown-label">
            {S.safety.countdownCall(remaining)}
          </AppText>
          <AppText variant="body" center>
            {S.safety.countdownHelp}
          </AppText>
          <Button testID="call-cancel" label={S.safety.cancel} accessibilityLabel={S.safety.cancelCallA11y} onPress={doCancel} large style={styles.cancel} />
        </View>
      </Screen>
    );
  }

  if (phase === 'cancelled') {
    return (
      <Screen title={S.safety.callTitle} testID="call-cancelled" footer={<Button testID="safety-home" label={S.safety.backHome} onPress={goHome} large />}>
        <Notice text={S.safety.cancelledCall} tone="positive" />
      </Screen>
    );
  }

  return (
    <Screen
      title={S.safety.callTitle}
      showSafeMode
      testID="call-result"
      footer={
        <>
          <Button label={S.safety.openCrisis} variant="calmStrong" onPress={() => router.push('/crisis')} />
          <Button testID="safety-home" label={S.safety.backHome} variant="secondary" onPress={goHome} />
        </>
      }
    >
      {outcome ? <Notice text={callOutcomeText(outcome, Platform.OS)} tone={outcome === 'unavailable' ? 'notSure' : 'info'} testID="call-outcome" /> : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  countdown: { flex: 1, justifyContent: 'center', gap: space.lg, paddingVertical: space.xl },
  cancel: { minHeight: 120, backgroundColor: colors.primary },
});
