/**
 * Crisis screen: the only place in the app that uses red. 988 call and text, the trusted
 * contact, and 911 for immediate danger. Calm wording; it never labels what the person feels.
 */
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Platform, StyleSheet, View } from 'react-native';

import { AppText } from '../../components/AppText';
import { Notice, SafeModeBanner } from '../../components/Banners';
import { Button } from '../../components/Button';
import { Screen } from '../../components/Screen';
import { CRISIS_NUMBER } from '../../config';
import { callOutcomeText } from '../../safety/callText';
import { callNumber, defaultPhoneDeps, textNumber } from '../../services/phone';
import { useSession } from '../../state/session';
import { S } from '../../strings';
import { colors, space } from '../../theme';

export default function Crisis() {
  const router = useRouter();
  const { contact } = useSession();
  const [message, setMessage] = useState<string | null>(null);

  const call = async () => {
    const outcome = await callNumber(defaultPhoneDeps(), CRISIS_NUMBER);
    setMessage(callOutcomeText(outcome, Platform.OS));
  };

  const text = async () => {
    const outcome = await textNumber(defaultPhoneDeps(), CRISIS_NUMBER);
    setMessage(outcome === 'safe-mode' ? S.crisis.text988Safe : outcome === 'opened' ? S.crisis.text988Opened : S.safety.composerUnavailable);
  };

  const close = () => (router.canGoBack() ? router.back() : router.replace('/'));

  return (
    <Screen
      background={colors.crisisBg}
      testID="crisis-screen"
      footer={<Button testID="crisis-back" label={S.crisis.back} variant="secondary" onPress={close} />}
    >
      <SafeModeBanner />
      <AppText variant="display" color={colors.crisis}>
        {S.crisis.title}
      </AppText>
      <AppText variant="body">{S.crisis.body}</AppText>
      <AppText variant="body" bold>
        {S.crisis.lifeline}
      </AppText>
      <View style={styles.actions}>
        <Button testID="crisis-call" label={S.crisis.call988} accessibilityLabel={S.crisis.call988A11y} variant="crisis" large onPress={() => void call()} />
        <Button testID="crisis-text" label={S.crisis.text988} accessibilityLabel={S.crisis.text988A11y} variant="crisisOutline" large onPress={() => void text()} />
        <Button
          testID="crisis-contact"
          label={contact ? S.crisis.textContact(contact.name) : S.crisis.textContactGeneric}
          variant="crisisOutline"
          onPress={() => router.push(contact ? '/safety/text?immediate=1' : '/setup/contact')}
        />
      </View>
      {message ? <Notice text={message} testID="crisis-message" /> : null}
      <AppText variant="heading" color={colors.crisis}>
        {S.crisis.emergency}
      </AppText>
    </Screen>
  );
}

const styles = StyleSheet.create({
  actions: { gap: space.md },
});
