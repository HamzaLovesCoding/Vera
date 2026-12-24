import { router } from 'expo-router';
import { StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { BadgeRow } from '../../badge/BadgeRow';
import { BadgeSimulator } from '../../badge/BadgeSimulator';
import { handleGesture } from '../../badge/actions';
import { useBadgeBle } from '../../badge/ble';
import { S } from '../../copy/strings';
import { usePrefs } from '../../store/prefs';
import { useSession } from '../../store/session';
import { Icon, type IconName, ListGroup, ListRow, Screen, Section, SyntheticNote, Tappable, ToggleRow } from '../../ui/components';
import { CrisisButton } from '../../ui/CrisisButton';
import { VeraMark, Wordmark } from '../../ui/Logo';
import { colors, font, radius, space, type } from '../../ui/theme';

export default function Home() {
  const user = useSession((s) => s.user);
  const listening = usePrefs((p) => p.listeningEnabled);
  const showSimulator = usePrefs((p) => p.showSimulator);
  const crisisSide = usePrefs((p) => p.crisisButtonSide);
  const update = usePrefs((p) => p.update);
  const badgeConnected = useBadgeBle((b) => b.status === 'connected');

  if (!user) return null;
  const firstName = user.display_name.split(' ')[0];
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.bg }} edges={['top']}>
      <Screen inTab style={{ paddingTop: space.sm, gap: space.lg }}>
        {/* 988 lives in the top bar on every screen; which side is set in Demo tools while we compare. */}
        {crisisSide === 'left' ? (
          <View style={styles.topBar}>
            <View style={styles.topSide}>
              <CrisisButton />
            </View>
            <Wordmark size={28} />
            <View style={[styles.topSide, { alignItems: 'flex-end' }]}>
              <SettingsButton />
            </View>
          </View>
        ) : (
          <View style={styles.topBar}>
            <Wordmark size={28} />
            <View style={styles.topRight}>
              <CrisisButton />
              <SettingsButton />
            </View>
          </View>
        )}

        <View style={{ gap: space.sm }}>
          <Text style={styles.greeting} accessibilityRole="header">
            {`${S.home.timeOfDay(new Date().getHours())},\n`}
            <Text style={styles.name}>{firstName}</Text>
          </Text>
          <Text style={styles.subtitle}>{S.home.subtitle}</Text>
        </View>

        <CheckInCard />

        <ListGroup>
          <ListRow icon="ear-outline" title={S.home.source} subtitle={S.home.sourceSub} onPress={() => handleGesture('long', '/home')} />
        </ListGroup>

        <View style={styles.tiles}>
          <Tile
            icon="mic-outline"
            bg={colors.lavender}
            title={S.home.quickLog}
            sub={S.home.quickLogSub}
            onPress={() => router.push('/quicklog')}
          />
          <Tile
            icon="book-outline"
            bg={colors.sage}
            title={S.home.journal}
            sub={S.home.journalSub}
            onPress={() => router.push('/journal')}
          />
        </View>

        <Section title={S.home.ready}>
          <ListGroup>
            <BadgeRow />
            <ToggleRow
              grouped
              icon={listening ? 'radio-outline' : 'mic-off-outline'}
              label={S.home.listeningToggle}
              detail={listening ? S.home.listeningOnDetail : S.home.listeningOffDetail}
              value={listening}
              onChange={(v) => update({ listeningEnabled: v })}
            />
          </ListGroup>
        </Section>

        {showSimulator && !badgeConnected ? (
          <Section title={S.badge.simulatorTitle}>
            <BadgeSimulator />
          </Section>
        ) : null}

        {user.is_synthetic ? <SyntheticNote /> : null}
      </Screen>
    </SafeAreaView>
  );
}

function SettingsButton() {
  return (
    <Tappable accessibilityLabel={S.home.settings} onPress={() => router.push('/settings')} style={styles.iconBtn}>
      <Icon name="settings-outline" size={20} color={colors.text} />
    </Tappable>
  );
}

/** The one bold surface on the screen: the main action and nothing else. */
function CheckInCard() {
  return (
    <Tappable
      accessibilityLabel={`${S.home.checkIn}. ${S.home.checkInSub}`}
      onPress={() => handleGesture('single', '/home')}
      style={styles.hero}
    >
      <View style={styles.heroTop}>
        <VeraMark size={56} variant="dark" />
        <View style={styles.heroGo}>
          <Icon name="arrow-forward" size={22} color={colors.ink} />
        </View>
      </View>
      <View style={{ gap: space.sm }}>
        <Text style={styles.heroTitle}>{S.home.checkIn}</Text>
        <Text style={styles.heroSub}>{S.home.checkInSub}</Text>
      </View>
    </Tappable>
  );
}

function Tile({ icon, bg, title, sub, onPress }: { icon: IconName; bg: string; title: string; sub: string; onPress: () => void }) {
  return (
    <Tappable
      accessibilityLabel={`${title}. ${sub}`}
      onPress={onPress}
      containerStyle={{ flex: 1 }}
      style={[styles.tile, { backgroundColor: bg }]}
    >
      <View style={styles.tileIcon}>
        <Icon name={icon} size={20} color={colors.text} />
      </View>
      <View style={{ gap: space.xs }}>
        <Text style={styles.tileTitle}>{title}</Text>
        <Text style={styles.tileSub}>{sub}</Text>
      </View>
    </Tappable>
  );
}

const styles = StyleSheet.create({
  topBar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 44 },
  // Equal-width sides keep the wordmark centred in the left variant.
  topSide: { flex: 1, alignItems: 'flex-start' },
  topRight: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  iconBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  greeting: { fontFamily: font.regular, fontSize: type.huge, color: colors.text, lineHeight: type.huge * 1.18, letterSpacing: -0.8 },
  name: { fontFamily: font.extrabold },
  subtitle: { fontFamily: font.medium, fontSize: type.body, color: colors.muted, lineHeight: type.body * 1.45 },
  hero: { backgroundColor: colors.night, borderRadius: radius.xl, padding: space.lg, gap: space.xl },
  heroTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  heroTitle: { fontFamily: font.extrabold, fontSize: type.title, color: colors.onNight, letterSpacing: -0.6 },
  heroSub: { fontFamily: font.medium, fontSize: type.body, color: colors.onNightMuted, lineHeight: type.body * 1.4 },
  heroGo: {
    width: 52,
    height: 52,
    borderRadius: 26,
    backgroundColor: colors.onNight,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tiles: { flexDirection: 'row', gap: space.sm + 4 },
  // Content sits at the top so both titles share one line, whatever the subtitle length.
  tile: { minHeight: 156, borderRadius: radius.lg, padding: space.md + 4, gap: space.lg },
  tileIcon: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tileTitle: { fontFamily: font.bold, fontSize: type.large - 2, color: colors.text, letterSpacing: -0.2 },
  tileSub: { fontFamily: font.medium, fontSize: type.tiny + 1, color: colors.muted, lineHeight: (type.tiny + 1) * 1.35 },
});
