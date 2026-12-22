import { router } from 'expo-router';
import { useState } from 'react';
import { Alert } from 'react-native';

import { api } from '../../api/client';
import type { User } from '../../api/types';
import { S } from '../../copy/strings';
import { usePrefs } from '../../store/prefs';
import { useSession } from '../../store/session';
import { Body, Button, Card, ListGroup, ListRow, Screen, SectionLabel, ToggleRow } from '../../ui/components';
import { space } from '../../ui/theme';

export default function Settings() {
  const user = useSession((s) => s.user);
  const setUser = useSession((s) => s.setUser);
  const signOut = useSession((s) => s.signOut);
  const prefs = usePrefs();
  const [updatingAnalysis, setUpdatingAnalysis] = useState(false);

  if (!user) return null;

  async function setAnalysis(v: boolean) {
    setUpdatingAnalysis(true);
    try {
      const u = await api.patch<User>('/me/settings', { analysis_enabled: v });
      await setUser(u);
    } catch {
      Alert.alert(S.networkError);
    } finally {
      setUpdatingAnalysis(false);
    }
  }

  function confirmDelete() {
    Alert.alert(S.settings.deleteConfirm1, S.settings.deleteAllDetail, [
      { text: S.cancel, style: 'cancel' },
      {
        text: S.next,
        style: 'destructive',
        onPress: () =>
          Alert.alert(S.settings.deleteConfirm2, '', [
            { text: S.cancel, style: 'cancel' },
            {
              text: S.settings.deleteYes,
              style: 'destructive',
              onPress: async () => {
                try {
                  await api.del('/me');
                } catch {
                  Alert.alert(S.networkError);
                  return;
                }
                await signOut(); // wipes token, keys and journal key from the Keychain
                Alert.alert(S.settings.deleted);
                router.replace('/welcome');
              },
            },
          ]),
      },
    ]);
  }

  return (
    <Screen>
      <SectionLabel>{S.settings.people}</SectionLabel>
      <ListGroup>
        <ListRow icon="people-outline" tone="sand" title={S.settings.contact} onPress={() => router.push('/settings/contact')} />
        <ListRow icon="medkit-outline" tone="sage" title={S.settings.clinicians} onPress={() => router.push('/settings/clinicians')} />
        <ListRow icon="eye-outline" tone="lavender" title={S.settings.audit} onPress={() => router.push('/settings/audit')} />
      </ListGroup>

      <SectionLabel>{S.settings.devices}</SectionLabel>
      <ListGroup>
        <ListRow icon="heart-outline" title={S.settings.health} onPress={() => router.push('/settings/health')} />
        <ListRow icon="radio-button-on-outline" title={S.settings.badge} onPress={() => router.push('/settings/badge')} />
        <ListRow icon="mic-outline" title={S.settings.voice} onPress={() => router.push('/settings/voice')} />
        <ListRow
          icon="phone-portrait-outline"
          title={S.settings.transcription}
          onPress={() => router.push('/settings/transcription')}
        />
      </ListGroup>

      <SectionLabel>{S.settings.privacy}</SectionLabel>
      <Card>
        <ToggleRow
          icon="analytics-outline"
          label={S.settings.analysis}
          detail={S.settings.analysisDetail}
          value={user.analysis_enabled}
          onChange={setAnalysis}
          disabled={updatingAnalysis}
        />
      </Card>
      <Card>
        <ToggleRow
          icon="headset-outline"
          label={S.settings.earbuds}
          detail={S.settings.earbudsDetail}
          value={prefs.earbuds}
          onChange={(v) => prefs.update({ earbuds: v })}
        />
      </Card>

      <Card tone="primarySoft" icon="pulse-outline" title={S.settings.vibration}>
        {S.settings.vibrationGuide.map((l) => (
          <Body key={l}>{`•  ${l}`}</Body>
        ))}
      </Card>

      <SectionLabel>{S.settings.account}</SectionLabel>
      <ListGroup>
        <ListRow icon="person-circle-outline" title={user.email} />
        <ListRow icon="construct-outline" title={S.settings.demo} onPress={() => router.push('/settings/demo')} />
        <ListRow
          icon="log-out-outline"
          title={S.settings.signOut}
          onPress={async () => {
            await signOut();
            router.replace('/welcome');
          }}
        />
      </ListGroup>

      <Card tone="sand">
        <Body>{S.settings.deleteAllDetail}</Body>
        <Button variant="secondary" icon="trash-outline" label={S.settings.deleteAll} onPress={confirmDelete} />
      </Card>
      <Body muted center style={{ marginTop: space.sm }}>
        {S.settings.privacyNote}
      </Body>
    </Screen>
  );
}
