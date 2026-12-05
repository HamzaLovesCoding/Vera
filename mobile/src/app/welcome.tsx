import { router, useFocusEffect } from 'expo-router';
import { setStatusBarStyle } from 'expo-status-bar';
import { useCallback } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { S } from '../copy/strings';
import { Body, Button, FadeIn, Icon } from '../ui/components';
import { VeraMark } from '../ui/Logo';
import { colors, font, radius, space, type } from '../ui/theme';

export default function Welcome() {
  // The only dark screen. Set the status bar on focus rather than with
  // <StatusBar>, which would stay light on the screens pushed on top of it.
  useFocusEffect(
    useCallback(() => {
      setStatusBarStyle('light');
      return () => setStatusBarStyle('dark');
    }, []),
  );

  return (
    <View style={styles.root}>
      <SafeAreaView style={styles.safe}>
        <View style={styles.hero}>
          <VeraMark size={236} variant="dark" animated />
        </View>
        <FadeIn delay={120} style={styles.copy}>
          <Text style={styles.brand} accessibilityRole="header" accessibilityLabel={S.auth.welcomeTitle}>
            {S.appName}
          </Text>
          <Body center style={{ color: colors.onNight }}>
            {S.auth.welcomeBody}
          </Body>
          <View style={styles.privacy}>
            <Icon name="lock-closed-outline" size={18} color={colors.sageMid} />
            <Text style={styles.privacyText}>{S.auth.welcomePrivacy}</Text>
          </View>
        </FadeIn>
        <FadeIn delay={220} style={{ gap: space.xs }}>
          <Button label={S.auth.getStarted} variant="bright" trailingIcon="arrow-forward" onPress={() => router.push('/register')} />
          <Button label={S.auth.haveAccount} variant="quietNight" onPress={() => router.push('/login')} />
        </FadeIn>
      </SafeAreaView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.night },
  safe: { flex: 1, paddingHorizontal: space.lg, paddingBottom: space.md, justifyContent: 'space-between' },
  hero: { flex: 1, minHeight: 250, alignItems: 'center', justifyContent: 'center' },
  copy: { alignItems: 'center', gap: space.sm, marginBottom: space.lg },
  brand: { fontFamily: font.display, fontSize: 56, color: colors.onNight, letterSpacing: -1, lineHeight: 64 },
  privacy: {
    flexDirection: 'row',
    gap: space.sm,
    backgroundColor: colors.nightRaised,
    borderColor: colors.nightLine,
    borderWidth: 1,
    borderRadius: radius.md,
    padding: space.md,
    marginTop: space.sm,
    alignItems: 'flex-start',
  },
  privacyText: { flex: 1, fontFamily: font.medium, fontSize: type.small, color: colors.onNightMuted, lineHeight: type.small * 1.4 },
});
