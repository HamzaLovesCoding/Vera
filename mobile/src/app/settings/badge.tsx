import { Alert } from 'react-native';

import { checkBadgeMedia } from '../../badge/badgeMedia';
import { connectBadge, forgetBadge, scanForBadges, sendBadgeHaptic, useBadgeBle } from '../../badge/ble';
import { S } from '../../copy/strings';
import { BADGE_HAPTIC_IDS, type BadgeSignal, type HapticPattern, signalBadge, vibrate } from '../../feedback/haptics';
import { usePrefs } from '../../store/prefs';
import { Body, Button, ListGroup, ListRow, Screen, Section, Spinner, ToggleRow } from '../../ui/components';

const BUZZES = Object.keys(S.badge.buzzes) as (HapticPattern & keyof typeof S.badge.buzzes)[];
const SIGNALS = Object.keys(S.badge.signals) as BadgeSignal[];
const PHONE_BUZZES = Object.keys(S.badge.phoneBuzzes) as (HapticPattern & keyof typeof S.badge.phoneBuzzes)[];

export default function BadgeSettings() {
  const ble = useBadgeBle();
  const showSimulator = usePrefs((p) => p.showSimulator);
  const badgePhoto = usePrefs((p) => p.badgePhoto);
  const badgeHoldPhoto = usePrefs((p) => p.badgeHoldPhoto);
  const update = usePrefs((p) => p.update);
  const connected = ble.status === 'connected';
  const waiting = ble.status === 'waiting';

  async function scan() {
    const r = await scanForBadges();
    if (r === 'off') Alert.alert(S.badge.btOff);
  }

  return (
    <Screen>
      <Body muted>{S.badge.connectBody}</Body>

      {connected || waiting ? (
        <>
          <ListGroup>
            <ListRow
              icon="radio-button-on-outline"
              title={ble.deviceName ?? ble.saved?.name ?? S.badge.connectTitle}
              subtitle={connected ? S.badge.connected : `${S.badge.waiting}. ${S.badge.waitingDetail}`}
            />
            {connected && ble.media ? (
              <ListRow
                icon="wifi-outline"
                title={S.badge.media}
                subtitle={S.badge.mediaState[ble.media]}
                onPress={ble.media === 'ok' || ble.media === 'checking' ? undefined : () => void checkBadgeMedia()}
              />
            ) : null}
            {ble.info ? <ListRow icon="hardware-chip-outline" title={S.badge.firmware} subtitle={ble.info.firmware} /> : null}
          </ListGroup>
          <Button variant="secondary" label={S.badge.forget} onPress={() => void forgetBadge()} />
        </>
      ) : (
        <Button
          icon="bluetooth-outline"
          label={S.badge.scan}
          onPress={scan}
          busy={ble.status === 'scanning' || ble.status === 'connecting'}
        />
      )}

      {ble.status === 'scanning' ? <Spinner label={S.badge.scanning} /> : null}
      {!connected && !waiting && ble.found.length ? (
        <ListGroup>
          {ble.found.map((d) => (
            <ListRow
              key={d.id}
              icon="radio-button-on-outline"
              title={d.name}
              subtitle={S.badge.connect}
              onPress={() => connectBadge(d.id, d.name).catch(() => Alert.alert(S.badge.notFound))}
            />
          ))}
        </ListGroup>
      ) : null}

      <Section title={S.badge.camera} footer={S.badge.photoToggleDetail}>
        <ListGroup>
          <ToggleRow
            grouped
            icon="camera-outline"
            label={S.badge.photoToggle}
            value={badgePhoto}
            onChange={(v) => update({ badgePhoto: v })}
          />
          <ToggleRow
            grouped
            icon="camera-outline"
            label={S.badge.holdPhotoToggle}
            value={badgeHoldPhoto}
            onChange={(v) => update({ badgeHoldPhoto: v })}
          />
        </ListGroup>
      </Section>

      <Section title={S.badge.buzzTitle} footer={S.badge.buzzFooter}>
        <ListGroup>
          <ListRow
            icon="pulse-outline"
            title={S.badge.buzzPress.title}
            subtitle={S.badge.buzzPress.body}
            onPress={() => void sendBadgeHaptic(BADGE_HAPTIC_IDS.press)}
          />
          {BUZZES.map((p) => (
            <ListRow key={p} icon="pulse-outline" title={S.badge.buzzes[p].title} subtitle={S.badge.buzzes[p].body} onPress={() => void vibrate(p)} />
          ))}
          {SIGNALS.map((p) => (
            <ListRow key={p} icon="pulse-outline" title={S.badge.signals[p].title} subtitle={S.badge.signals[p].body} onPress={() => void signalBadge(p)} />
          ))}
          <ListRow icon="leaf-outline" title={S.badge.buzzBreathing.title} subtitle={S.badge.buzzBreathing.body} />
        </ListGroup>
      </Section>

      <Section title={S.badge.phoneBuzzTitle} footer={S.badge.phoneBuzzFooter}>
        <ListGroup>
          {PHONE_BUZZES.map((p) => (
            <ListRow
              key={p}
              icon="phone-portrait-outline"
              title={S.badge.phoneBuzzes[p].title}
              subtitle={S.badge.phoneBuzzes[p].body}
              onPress={() => void vibrate(p)}
            />
          ))}
        </ListGroup>
      </Section>

      <Section title={S.badge.simulatorTitle} footer={S.badge.demoFooter}>
        <ListGroup>
          <ToggleRow
            grouped
            icon="phone-portrait-outline"
            label={S.badge.showSimulator}
            value={showSimulator}
            onChange={(v) => update({ showSimulator: v })}
          />
        </ListGroup>
      </Section>
    </Screen>
  );
}
