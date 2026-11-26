import { useRouter } from 'expo-router';

import { AppText } from '../../../components/AppText';
import { Button } from '../../../components/Button';
import { Card } from '../../../components/Card';
import { Screen } from '../../../components/Screen';
import { SettingsToggles } from '../../../components/SettingsToggles';
import { useDevice } from '../../../state/device';
import { S } from '../../../strings';

export default function PreferencesSetup() {
  const router = useRouter();
  const { setPrefs } = useDevice();
  const finish = () => {
    setPrefs({ onboardingPending: false });
    router.replace('/');
  };
  return (
    <Screen title={S.setup.prefsTitle} testID="prefs-screen" footer={<Button testID="prefs-finish" label={S.setup.finish} onPress={finish} large />}>
      <AppText variant="body">{S.setup.prefsBody}</AppText>
      <Card title={S.settings.sectionCheckins}>
        <SettingsToggles section="checkins" />
      </Card>
      <Card title={S.settings.sectionPrivacy}>
        <SettingsToggles section="privacy" />
      </Card>
    </Screen>
  );
}
