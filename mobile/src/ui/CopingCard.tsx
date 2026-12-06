import * as SMS from 'expo-sms';
import { useState } from 'react';
import { Alert } from 'react-native';

import { api } from '../api/client';
import type { CopingStrategy, SafetyContacts } from '../api/types';
import { S } from '../copy/strings';
import { Body, Button, Card } from './components';
import { font } from './theme';

/**
 * One strategy from the coping coach, with Try it / Not now.
 *
 * Breathing and grounding have their own steps, which the check-in screen opens via onTry. Reaching out is
 * marked "confirm before acting" in the toolkit, so it only opens the messages app with the trusted contacts
 * filled in and nothing written: the person writes and sends it themselves. The rest are things to do in
 * the moment; the next step keeps the idea on screen while they rate how they feel.
 */
export function CopingCard({
  strategy,
  onTry,
  onDismiss,
}: {
  strategy: CopingStrategy;
  onTry: () => void;
  onDismiss: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const text = S.coping.strategies[strategy];
  if (!text) return null;

  async function reachOut() {
    setBusy(true);
    try {
      const c = await api.get<SafetyContacts | null>('/safety/contacts');
      if (!c?.contacts.length) {
        Alert.alert(S.coping.noContact);
        return;
      }
      if (!(await SMS.isAvailableAsync())) {
        Alert.alert(S.safety.smsUnavailable);
        return;
      }
      await SMS.sendSMSAsync(c.contacts.map((x) => x.phone), '');
      onTry();
    } catch {
      Alert.alert(S.networkError);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card tone="lavender" icon="leaf-outline" title={S.coping.heading}>
      <Body style={{ fontFamily: font.semibold }}>{text.title}</Body>
      <Body>{text.body}</Body>
      {strategy === 'reach_out' ? <Body muted>{S.coping.writeToDetail}</Body> : null}
      <Button label={S.coping.tryIt} busy={busy} onPress={() => (strategy === 'reach_out' ? void reachOut() : onTry())} />
      <Button variant="secondary" label={S.coping.notNow} onPress={onDismiss} />
    </Card>
  );
}
