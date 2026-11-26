/**
 * Double tap: text the trusted contact. Vibrates (confirm), then a full-screen 5-second cancel
 * window with a big Cancel button (a badge press also cancels). Only then: POST
 * /safety/text-contact with the location, falling back to the phone's SMS sheet. In safe mode
 * nothing is sent from the phone; the screen shows what would have happened.
 */
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { useBadge, useBadgeInterceptor } from '../../../badge/BadgeProvider';
import { AppText } from '../../../components/AppText';
import { Notice } from '../../../components/Banners';
import { Button } from '../../../components/Button';
import { Card } from '../../../components/Card';
import { Screen } from '../../../components/Screen';
import { DEMO_SAFE_MODE } from '../../../config';
import { textTrustedContact, type TextContactOutcome } from '../../../safety/textContact';
import { useCancelWindow } from '../../../safety/useCancelWindow';
import { getCoordsQuietly, NO_COORDS, type Coords } from '../../../services/location';
import { openSmsComposer } from '../../../services/sms';
import { useSession } from '../../../state/session';
import { S } from '../../../strings';
import { colors, space } from '../../../theme';

type Phase = 'counting' | 'sending' | 'cancelled' | 'done';

export default function TextContact() {
  const router = useRouter();
  const { immediate } = useLocalSearchParams<{ immediate?: string }>();
  const { api, contact, contactLoaded, reloadContact } = useSession();
  const { feedback } = useBadge();
  const [phase, setPhase] = useState<Phase>('counting');
  const [outcome, setOutcome] = useState<TextContactOutcome | null>(null);
  const coords = useRef<Promise<Coords> | null>(null);
  const hasContact = !contactLoaded || contact !== null;

  // Start looking up the location quietly during the countdown (never prompts; dropped on cancel).
  useEffect(() => {
    if (hasContact && !coords.current) coords.current = getCoordsQuietly(4500);
  }, [hasContact]);

  const send = async () => {
    setPhase('sending');
    const position = (await coords.current?.catch(() => NO_COORDS)) ?? NO_COORDS;
    const result = await textTrustedContact(
      {
        safeMode: DEMO_SAFE_MODE,
        textContact: (c) => api.safety.textContact(c),
        getContact: () => reloadContact(),
        cachedContact: contact,
        openComposer: openSmsComposer,
      },
      position,
    );
    setOutcome(result);
    if (result.kind === 'sent' || result.kind === 'dry-run' || result.kind === 'composer-opened' || result.kind === 'composer-safe') {
      feedback('sent');
    }
    setPhase('done');
  };

  const skipCountdown = immediate === '1';
  const { remaining, status, cancel } = useCancelWindow(hasContact && !skipCountdown && phase === 'counting', () => void send());
  useEffect(() => {
    if (skipCountdown && hasContact && phase === 'counting') void send();
  }, [skipCountdown, hasContact]); // eslint-disable-line react-hooks/exhaustive-deps

  const doCancel = () => {
    if (cancel()) {
      feedback('cancel');
      setPhase('cancelled');
    }
  };

  // The contact finished loading and there is none: stop the countdown quietly.
  useEffect(() => {
    if (contactLoaded && !contact) cancel();
  }, [contactLoaded, contact]); // eslint-disable-line react-hooks/exhaustive-deps

  // During the countdown any badge press means Cancel.
  useBadgeInterceptor(() => {
    if (status === 'counting') doCancel();
    return true;
  }, phase === 'counting' || phase === 'sending');

  const goHome = () => (router.canGoBack() ? router.back() : router.replace('/'));
  const name = contact?.name ?? S.crisis.textContactGeneric;

  if (contactLoaded && !contact && phase === 'counting') {
    return (
      <Screen title={S.safety.textTitle} showSafeMode testID="text-no-contact" footer={<Button label={S.safety.backHome} variant="secondary" onPress={goHome} />}>
        <Notice text={S.safety.noContact} tone="notSure" />
        <Button label={S.safety.setUpContact} onPress={() => router.replace('/setup/contact')} large />
        <Button label={S.safety.openCrisis} variant="calmStrong" onPress={() => router.push('/crisis')} />
      </Screen>
    );
  }

  if (phase === 'counting' && !skipCountdown) {
    return (
      <Screen title={S.safety.textTitle} showSafeMode testID="text-countdown" scroll={false}>
        <View style={styles.countdown}>
          <AppText variant="display" center accessibilityLiveRegion="assertive" testID="text-countdown-label">
            {S.safety.countdownText(name, remaining)}
          </AppText>
          <AppText variant="body" center>
            {S.safety.countdownHelp}
          </AppText>
          <Button testID="text-cancel" label={S.safety.cancel} accessibilityLabel={S.safety.cancelTextA11y} onPress={doCancel} large style={styles.cancel} />
        </View>
      </Screen>
    );
  }

  if (phase === 'cancelled') {
    return (
      <Screen title={S.safety.textTitle} testID="text-cancelled" footer={<Button testID="safety-home" label={S.safety.backHome} onPress={goHome} large />}>
        <Notice text={S.safety.cancelledText} tone="positive" />
      </Screen>
    );
  }

  if (phase === 'sending' || !outcome) {
    return (
      <Screen title={S.safety.textTitle} showSafeMode testID="text-sending">
        <AppText variant="heading" accessibilityLiveRegion="polite">
          {S.safety.sending}
        </AppText>
        <AppText variant="muted">{S.safety.locating}</AppText>
      </Screen>
    );
  }

  return (
    <Screen
      title={S.safety.textTitle}
      showSafeMode
      testID="text-result"
      footer={
        <>
          <Button label={S.safety.openCrisis} variant="calmStrong" onPress={() => router.push('/crisis')} />
          <Button testID="safety-home" label={S.safety.backHome} variant="secondary" onPress={goHome} />
        </>
      }
    >
      <OutcomeView outcome={outcome} onSetUp={() => router.replace('/setup/contact')} />
    </Screen>
  );
}

function OutcomeView({ outcome, onSetUp }: { outcome: TextContactOutcome; onSetUp: () => void }) {
  if (outcome.kind === 'no-contact') {
    return (
      <>
        <Notice text={S.safety.noContact} tone="notSure" />
        <Button label={S.safety.setUpContact} onPress={onSetUp} />
      </>
    );
  }
  if (outcome.kind === 'error') return <Notice text={outcome.message} tone="notSure" testID="text-error" />;

  const headline =
    outcome.kind === 'sent'
      ? S.safety.sent(outcome.to)
      : outcome.kind === 'dry-run'
        ? S.safety.dryRun(outcome.to)
        : outcome.kind === 'composer-safe'
          ? S.safety.composerSafe(outcome.to)
          : outcome.kind === 'composer-opened'
            ? S.safety.composerOpened
            : S.safety.composerUnavailable;
  const offline = 'offline' in outcome && outcome.offline;
  return (
    <>
      {offline ? <Notice text={S.safety.serverUnreachable} /> : null}
      <Notice text={headline} tone={outcome.kind === 'composer-unavailable' ? 'notSure' : 'positive'} testID="text-outcome" />
      {outcome.kind !== 'composer-unavailable' ? (
        <Card tone="soft" title={S.safety.previewLabel}>
          <AppText variant="body" testID="text-preview">
            {outcome.preview}
          </AppText>
        </Card>
      ) : null}
      <AppText variant="muted">{outcome.withLocation ? S.safety.withLocation : S.safety.withoutLocation}</AppText>
    </>
  );
}

const styles = StyleSheet.create({
  countdown: { flex: 1, justifyContent: 'center', gap: space.lg, paddingVertical: space.xl },
  cancel: { minHeight: 120, backgroundColor: colors.primary },
});
