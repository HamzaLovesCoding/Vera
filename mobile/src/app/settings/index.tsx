import { router } from 'expo-router';
import { useState } from 'react';
import { Alert } from 'react-native';

import { api } from '../../api/client';
import type { User } from '../../api/types';
import { BadgeRow } from '../../badge/BadgeRow';
import { forgetBadge } from '../../badge/ble';
import { S } from '../../copy/strings';
import { forgetLock, useLock } from '../../store/lock';
import { usePrefs } from '../../store/prefs';
import { forgetMeds, pauseReminders, useMeds } from '../../store/meds';
import { useSession } from '../../store/session';
import { Body, ListGroup, ListRow, Screen, Section, ToggleRow } from '../../ui/components';
import { type } from '../../ui/theme';

export default function Settings() {
  const user = useSession((s) => s.user);
  const setUser = useSession((s) => s.setUser);
  const signOut = useSession((s) => s.signOut);
  const prefs = usePrefs();
  const lockOn = useLock((l) => l.on);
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

  async function setLock(v: boolean) {
    const result = await useLock.getState().setOn(v).catch(() => 'failed' as const);
    if (result === 'no_passcode') Alert.alert(S.lock.noPasscodeTitle, S.lock.noPasscode);
    if (result === 'failed') Alert.alert(S.lock.failed);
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
                await Promise.all([forgetBadge(), forgetMeds(user!.id).catch(() => {}), forgetLock(user!.id).catch(() => {})]);
                await signOut(); // wipes token, keys and journal key from the Keychain
                Alert.alert(S.settings.deleted);
                router.replace('/welcome');
              },
            },
          ]),
      },
    ]);
  }

  async function leave() {
    await signOut();
    router.replace('/welcome');
  }

  /** Reminders stop here on purpose, and people should know. When a sign-in simply runs out, they carry on. */
  function confirmSignOut() {
    const { meds, permission } = useMeds.getState();
    if (permission !== 'granted' || !meds.some((m) => m.remind)) return void leave();
    Alert.alert(S.meds.signOutTitle, S.meds.signOutBody, [
      { text: S.cancel, style: 'cancel' },
      { text: S.settings.signOut, onPress: () => void pauseReminders().catch(() => {}).then(leave) },
    ]);
  }

  return (
    <Screen>
      <Section title={S.settings.people}>
        <ListGroup>
          <ListRow
            icon="people-outline"
            title={S.settings.contact}
            subtitle={S.settings.contactSub}
            onPress={() => router.push('/settings/contact')}
          />
          <ListRow
            icon="medkit-outline"
            title={S.settings.clinicians}
            subtitle={S.settings.cliniciansSub}
            onPress={() => router.push('/settings/clinicians')}
          />
          <ListRow icon="eye-outline" title={S.settings.audit} subtitle={S.settings.auditSub} onPress={() => router.push('/settings/audit')} />
        </ListGroup>
      </Section>

      <Section title={S.settings.devices}>
        <ListGroup>
          <BadgeRow />
          <ListRow icon="mic-outline" title={S.settings.voice} subtitle={S.settings.voiceSub} onPress={() => router.push('/settings/voice')} />
          <ListRow
            icon="document-text-outline"
            title={S.settings.transcription}
            subtitle={S.settings.transcriptionSub}
            onPress={() => router.push('/settings/transcription')}
          />
          <ToggleRow
            grouped
            icon="headset-outline"
            label={S.settings.earbuds}
            detail={S.settings.earbudsDetail}
            value={prefs.earbuds}
            onChange={(v) => prefs.update({ earbuds: v })}
          />
        </ListGroup>
      </Section>

      <Section title={S.settings.patterns} footer={S.settings.analysisDetail}>
        <ListGroup>
          <ListRow icon="heart-outline" title={S.settings.health} subtitle={S.settings.healthSub} onPress={() => router.push('/settings/health')} />
          <ToggleRow
            grouped
            icon="analytics-outline"
            label={S.settings.analysis}
            detail={S.settings.analysisSub}
            value={user.analysis_enabled}
            onChange={setAnalysis}
            disabled={updatingAnalysis}
          />
        </ListGroup>
      </Section>

      <Section title={S.settings.privacy}>
        <ListGroup>
          <ToggleRow grouped icon="lock-closed-outline" label={S.settings.lock} detail={S.settings.lockDetail} value={lockOn} onChange={setLock} />
        </ListGroup>
      </Section>

      <Section title={S.settings.account}>
        <ListGroup>
          <ListRow icon="person-circle-outline" title={user.display_name} subtitle={user.email} />
          <ListRow icon="construct-outline" title={S.settings.demo} onPress={() => router.push('/settings/demo')} />
          <ListRow
            icon="log-out-outline"
            title={S.settings.signOut}
            onPress={confirmSignOut}
          />
          <ListRow icon="trash-outline" title={S.settings.deleteAll} subtitle={S.settings.deleteAllSub} onPress={confirmDelete} />
        </ListGroup>
      </Section>

      <Body muted center style={{ fontSize: type.tiny }}>
        {S.settings.privacyNote}
      </Body>
    </Screen>
  );
}
