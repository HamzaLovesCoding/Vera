/**
 * Pair and manage the Bluetooth badge (docs/BLE_SPEC.md): scan for the Vera service,
 * connect (the first connection shows the system pairing prompt), battery, a test
 * vibration, disconnect and forget. The web preview explains that only the on-screen
 * badge works there.
 */
import { useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { Platform, StyleSheet, View } from 'react-native';

import { useBadge } from '../../badge/BadgeProvider';
import type { FoundBadge } from '../../badge/bleClient';
import { AppText } from '../../components/AppText';
import { Notice } from '../../components/Banners';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { Screen } from '../../components/Screen';
import { useDevice } from '../../state/device';
import { S } from '../../strings';
import { space } from '../../theme';
import { formatTime } from '../../util/format';

const SCAN_SECONDS = 20;

export default function BadgeScreen() {
  const { client, status, lastEvent } = useBadge();
  const { prefs, setPrefs } = useDevice();
  const [found, setFound] = useState<FoundBadge[]>([]);
  const [scanned, setScanned] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const scanTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const stopScan = useCallback(() => {
    if (scanTimer.current) clearTimeout(scanTimer.current);
    scanTimer.current = null;
    client.stopScan();
  }, [client]);

  // Stop scanning when leaving the screen.
  useFocusEffect(useCallback(() => () => stopScan(), [stopScan]));

  const scan = async () => {
    setError(null);
    setFound([]);
    setScanned(true);
    try {
      await client.startScan((badge) => setFound((list) => (list.some((b) => b.id === badge.id) ? list : [...list, badge])));
      scanTimer.current = setTimeout(stopScan, SCAN_SECONDS * 1000);
    } catch {
      setError(S.badge.connectFailed);
    }
  };

  const connect = async (badge: FoundBadge) => {
    stopScan();
    setError(null);
    setPrefs({ badgeDeviceId: badge.id, badgeName: badge.name });
    try {
      await client.connect(badge.id, badge.name);
    } catch {
      setError(S.badge.connectFailed);
    }
  };

  const disconnect = async () => {
    await client.disconnect().catch(() => undefined);
  };

  const forget = async () => {
    await client.disconnect().catch(() => undefined);
    setPrefs({ badgeDeviceId: null, badgeName: null });
    setFound([]);
  };

  if (!client.supported) {
    return (
      <Screen title={S.badge.title} back testID="badge-screen">
        <Notice text={Platform.OS === 'web' ? S.badge.webUnsupported : S.badge.unsupported} tone="info" testID="badge-unsupported" />
      </Screen>
    );
  }

  const stateNotice =
    status.state === 'poweredOff'
      ? S.badge.bluetoothOff
      : status.state === 'unauthorized'
        ? S.badge.unauthorized
        : status.state === 'unsupported'
          ? S.badge.unsupported
          : null;
  const connected = status.state === 'connected';
  const busy = status.state === 'connecting' || status.state === 'reconnecting';
  const statusLine = connected
    ? S.badge.connected(status.name ?? prefs.badgeName ?? S.badge.title)
    : status.state === 'connecting'
      ? S.badge.connecting
      : status.state === 'reconnecting'
        ? S.badge.reconnecting
        : status.state === 'scanning'
          ? S.badge.scanning
          : S.badge.disconnected;

  return (
    <Screen title={S.badge.title} back testID="badge-screen">
      <AppText variant="body">{S.badge.intro}</AppText>
      {stateNotice ? <Notice text={stateNotice} tone="notSure" testID="badge-state-notice" /> : null}
      {error ? <Notice text={error} tone="notSure" /> : null}

      <Card>
        <AppText variant="heading" testID="badge-status" accessibilityLiveRegion="polite">
          {statusLine}
        </AppText>
        {connected && status.battery !== null ? <AppText variant="body">{S.badge.battery(status.battery)}</AppText> : null}
        {lastEvent && lastEvent.source === 'badge' ? (
          <AppText variant="muted">
            {S.badge.lastEvent(S.simulator.gesture[lastEvent.gesture], formatTime(new Date(lastEvent.receivedAt)))}
          </AppText>
        ) : null}
        {connected ? (
          <View style={styles.actions}>
            <Button
              testID="badge-test-vibration"
              label={S.badge.testVibration}
              variant="secondary"
              onPress={() => void client.sendHaptic('confirm').catch(() => setError(S.badge.connectFailed))}
            />
            <Button testID="badge-disconnect" label={S.badge.disconnect} variant="quiet" onPress={disconnect} />
          </View>
        ) : null}
        {busy ? <Button label={S.badge.disconnect} variant="quiet" onPress={disconnect} /> : null}
        {prefs.badgeDeviceId ? (
          <Button testID="badge-forget" label={S.badge.forget} variant="quiet" onPress={forget} />
        ) : null}
      </Card>

      {!connected ? (
        status.state === 'scanning' ? (
          <Button testID="badge-stop-scan" label={S.badge.stopScan} variant="secondary" onPress={stopScan} />
        ) : (
          <Button testID="badge-scan" label={S.badge.scan} variant="primary" disabled={busy || !!stateNotice} onPress={scan} />
        )
      ) : null}

      {!connected && found.length > 0 ? (
        <View style={styles.actions}>
          {found.map((badge) => (
            <Button
              key={badge.id}
              testID="badge-found"
              label={S.badge.connect(badge.name)}
              variant="secondary"
              disabled={busy}
              onPress={() => void connect(badge)}
            />
          ))}
        </View>
      ) : null}
      {!connected && scanned && found.length === 0 && status.state !== 'scanning' ? (
        <AppText variant="muted">{S.badge.noneFound}</AppText>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  actions: { gap: space.sm, marginTop: space.sm },
});
