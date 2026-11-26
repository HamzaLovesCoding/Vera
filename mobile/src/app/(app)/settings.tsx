/** Settings: check-in and privacy choices, health, trusted contact, badge, account, about. */
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';

import { useBadge } from '../../badge/BadgeProvider';
import { AppText } from '../../components/AppText';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { NavRow } from '../../components/NavRow';
import { Screen } from '../../components/Screen';
import { SettingsToggles } from '../../components/SettingsToggles';
import { API_URL, DEMO_SAFE_MODE } from '../../config';
import { maskPhone } from '../../safety/textContact';
import { useSession } from '../../state/session';
import { S } from '../../strings';
import { space } from '../../theme';

export default function Settings() {
  const router = useRouter();
  const { settings, contact, signOut } = useSession();
  const { status } = useBadge();
  const [signingOut, setSigningOut] = useState(false);

  const badgeValue =
    status.state === 'connected'
      ? S.badge.connected(status.name ?? S.badge.title)
      : status.state === 'reconnecting' || status.state === 'connecting'
        ? S.badge.reconnecting
        : S.badge.disconnected;

  return (
    <Screen title={S.settings.title} back testID="settings-screen">
      <Card title={S.settings.sectionCheckins}>
        <SettingsToggles section="checkins" />
      </Card>

      <Card title={S.settings.sectionPrivacy}>
        <SettingsToggles section="privacy" />
        <NavRow
          testID="settings-health"
          label={S.settings.health}
          value={`${settings?.health_sharing_enabled ? S.common.on : S.common.off}. ${S.settings.healthHelp}`}
          onPress={() => router.push('/health')}
        />
        <NavRow testID="settings-sharing" label={S.settings.sharing} onPress={() => router.push('/sharing')} />
      </Card>

      <Card title={S.settings.sectionSafety}>
        <NavRow
          testID="settings-contact"
          label={S.settings.trustedContact}
          value={contact ? `${contact.name}, ${maskPhone(contact.phone_e164)}` : S.settings.trustedContactNone}
          onPress={() => router.push('/setup/contact')}
        />
      </Card>

      <Card title={S.settings.sectionBadge}>
        <NavRow testID="settings-badge" label={S.settings.badge} value={badgeValue} onPress={() => router.push('/badge')} />
      </Card>

      <Card title={S.settings.sectionAccount}>
        <View style={{ gap: space.sm }}>
          <Button
            testID="settings-sign-out"
            label={S.settings.signOut}
            variant="secondary"
            loading={signingOut}
            onPress={async () => {
              setSigningOut(true);
              await signOut();
            }}
          />
          <Button
            testID="settings-delete"
            label={S.settings.deleteAll}
            variant="quiet"
            onPress={() => router.push('/delete-account')}
          />
        </View>
      </Card>

      <Card title={S.settings.sectionAbout} tone="soft">
        <AppText variant="muted" testID="settings-safe-mode">
          {DEMO_SAFE_MODE ? S.settings.safeModeOn : S.settings.safeModeOff}
        </AppText>
        <AppText variant="muted" selectable>
          {S.settings.server(API_URL)}
        </AppText>
      </Card>
    </Screen>
  );
}
