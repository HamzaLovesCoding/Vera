import { Redirect, useRouter } from 'expo-router';
import { Pressable, StyleSheet, View } from 'react-native';

import { useBadge } from '../../badge/BadgeProvider';
import { BadgeSimulator } from '../../badge/BadgeSimulator';
import { AppText } from '../../components/AppText';
import { Notice } from '../../components/Banners';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { Screen } from '../../components/Screen';
import { useDevice } from '../../state/device';
import { useSession } from '../../state/session';
import { S } from '../../strings';
import { colors, space } from '../../theme';

export default function Home() {
  const router = useRouter();
  const { user, contact, contactLoaded } = useSession();
  const { prefs } = useDevice();
  const { status, notice, clearNotice } = useBadge();

  if (prefs.onboardingPending) return <Redirect href="/setup/contact?onboarding=1" />;

  const badgeLine =
    status.state === 'connected'
      ? S.home.badgeConnected(status.name ?? S.badge.title)
      : status.state === 'reconnecting' || status.state === 'connecting'
        ? S.home.badgeReconnecting
        : S.home.badgeNone;

  return (
    <Screen testID="home-screen" showSafeMode>
      <AppText variant="display">{S.home.greeting(user?.display_name ?? '')}</AppText>
      <AppText variant="body">{S.home.intro}</AppText>

      <Button
        testID="home-crisis"
        label={S.home.crisis}
        accessibilityLabel={S.home.crisisA11y}
        variant="calmStrong"
        onPress={() => router.push('/crisis')}
      />

      {notice ? (
        <Pressable onPress={clearNotice} accessibilityRole="button" accessibilityLabel={`${notice}. ${S.common.close}`}>
          <Notice text={notice} tone="notSure" />
        </Pressable>
      ) : null}

      {contactLoaded && !contact ? (
        <Card tone="info">
          <AppText variant="body">{S.home.contactMissing}</AppText>
          <Button label={S.home.contactMissingAction} variant="secondary" onPress={() => router.push('/setup/contact')} />
        </Card>
      ) : null}

      <Button testID="home-checkin" label={S.home.checkIn} help={S.home.checkInHelp} large onPress={() => router.push({ pathname: '/checkin', params: { source: 'app' } })} />
      <Button testID="home-quicklog" label={S.home.quickLog} help={S.home.quickLogHelp} variant="secondary" large onPress={() => router.push({ pathname: '/quicklog', params: { source: 'app' } })} />

      <View style={styles.row}>
        <Button testID="home-journal" label={S.home.journal} variant="secondary" onPress={() => router.push('/journal')} style={styles.rowItem} />
        <Button testID="home-sharing" label={S.home.sharing} variant="secondary" onPress={() => router.push('/sharing')} style={styles.rowItem} />
        <Button testID="home-settings" label={S.home.settings} variant="secondary" onPress={() => router.push('/settings')} style={styles.rowItem} />
      </View>

      <View style={styles.badgeLine}>
        <AppText variant="muted" style={styles.flex}>
          {badgeLine}
        </AppText>
        {status.state !== 'connected' ? (
          <Button label={S.home.connectBadge} variant="quiet" onPress={() => router.push('/badge')} />
        ) : null}
      </View>

      <BadgeSimulator />
    </Screen>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  rowItem: { flexGrow: 1, flexBasis: 140 },
  badgeLine: { flexDirection: 'row', alignItems: 'center', gap: space.sm, flexWrap: 'wrap', borderTopWidth: 1, borderTopColor: colors.border, paddingTop: space.sm },
  flex: { flex: 1, minWidth: 180 },
});
