import { Alert } from 'react-native';

import { connectBadge, disconnectBadge, scanForBadges, useBadgeBle } from '../../badge/ble';
import { S } from '../../copy/strings';
import { usePrefs } from '../../store/prefs';
import { Body, Button, Card, Screen, Spinner, ToggleRow } from '../../ui/components';
import { font } from '../../ui/theme';

const yesNo = (v: boolean) => (v ? S.badge.present : S.badge.absent);

export default function BadgeSettings() {
  const ble = useBadgeBle();
  const showSimulator = usePrefs((p) => p.showSimulator);
  const badgePhoto = usePrefs((p) => p.badgePhoto);
  const update = usePrefs((p) => p.update);

  async function scan() {
    const r = await scanForBadges();
    if (r === 'off') Alert.alert(S.badge.btOff);
  }

  return (
    <Screen>
      <Body>{S.badge.connectBody}</Body>
      {ble.status === 'connected' ? (
        <Card tone="sage">
          <Body style={{ fontFamily: font.bold }}>{ble.deviceName}</Body>
          {ble.info ? (
            <>
              {ble.info.firmware ? <Body muted>{`${S.badge.firmware}: ${ble.info.firmware}`}</Body> : null}
              {ble.info.battery != null ? (
                <Body muted>{`${S.badge.battery}: ${ble.info.battery}%${ble.info.charging ? ` · ${S.badge.charging}` : ''}`}</Body>
              ) : null}
              <Body muted>{`${S.badge.hasMic}: ${yesNo(ble.info.hasMic)} · ${S.badge.hasCamera}: ${yesNo(ble.info.hasCamera)}`}</Body>
            </>
          ) : null}
          <Button variant="secondary" label={S.badge.disconnect} onPress={() => void disconnectBadge()} />
        </Card>
      ) : (
        <Button label={S.badge.scan} onPress={scan} busy={ble.status === 'scanning' || ble.status === 'connecting'} />
      )}
      {ble.status === 'scanning' ? <Spinner label={S.badge.scanning} /> : null}
      {ble.status === 'idle' && ble.found.length === 0 ? null : null}
      {ble.status !== 'connected'
        ? ble.found.map((d) => (
            <Card key={d.id}>
              <Body>{d.name}</Body>
              <Button
                label={S.badge.connect}
                onPress={() => connectBadge(d.id, d.name).catch(() => Alert.alert(S.badge.notFound))}
              />
            </Card>
          ))
        : null}
      <Card>
        <ToggleRow
          icon="camera-outline"
          label={S.badge.photoToggle}
          detail={S.badge.photoToggleDetail}
          value={badgePhoto}
          onChange={(v) => update({ badgePhoto: v })}
        />
      </Card>
      <Card>
        <ToggleRow label={S.badge.showSimulator} value={showSimulator} onChange={(v) => update({ showSimulator: v })} />
      </Card>
    </Screen>
  );
}
