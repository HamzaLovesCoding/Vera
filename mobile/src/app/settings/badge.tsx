import { Alert } from 'react-native';

import { connectBadge, disconnectBadge, scanForBadges, useBadgeBle } from '../../badge/ble';
import { S } from '../../copy/strings';
import { usePrefs } from '../../store/prefs';
import { Body, Button, Card, Screen, Spinner, ToggleRow } from '../../ui/components';
import { font } from '../../ui/theme';

export default function BadgeSettings() {
  const ble = useBadgeBle();
  const showSimulator = usePrefs((p) => p.showSimulator);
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
        <ToggleRow label={S.badge.showSimulator} value={showSimulator} onChange={(v) => update({ showSimulator: v })} />
      </Card>
    </Screen>
  );
}
