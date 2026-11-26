import { useRouter } from 'expo-router';
import { ActivityIndicator, StyleSheet, View } from 'react-native';

import { AppText } from '../components/AppText';
import { Notice } from '../components/Banners';
import { Button } from '../components/Button';
import { Screen } from '../components/Screen';
import { API_URL } from '../config';
import { useSession } from '../state/session';
import { S } from '../strings';
import { colors, space } from '../theme';

export default function Welcome() {
  const router = useRouter();
  const { status, notice } = useSession();

  if (status === 'loading') {
    return (
      <View style={styles.loading} accessibilityLabel={S.common.loading}>
        <ActivityIndicator size="large" color={colors.primary} />
      </View>
    );
  }

  return (
    <Screen
      testID="welcome-screen"
      footer={
        <>
          <Button testID="go-register" label={S.auth.createAccount} onPress={() => router.push('/register')} large />
          <Button testID="go-sign-in" label={S.auth.signIn} variant="secondary" onPress={() => router.push('/sign-in')} />
        </>
      }
    >
      <View style={styles.hero}>
        <AppText variant="display">{S.auth.welcomeTitle}</AppText>
        <AppText variant="body">{S.auth.welcomeBody}</AppText>
      </View>
      {notice ? <Notice text={notice} /> : null}
      <AppText variant="muted">{S.auth.serverLabel(API_URL)}</AppText>
    </Screen>
  );
}

const styles = StyleSheet.create({
  loading: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.background },
  hero: { gap: space.md, paddingTop: space.xl },
});
