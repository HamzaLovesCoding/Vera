/**
 * Apple Health sharing: explicit permission, read sleep / resting HR / HRV / steps,
 * one summary per day to POST /health/daily, and "stop sharing" (DELETE /health/daily,
 * which also turns sharing off on the server). Web and Android show why it is unavailable.
 */
import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import type { HealthDay } from '../../api/types';
import { AppText } from '../../components/AppText';
import { Notice, type NoticeTone } from '../../components/Banners';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { Screen } from '../../components/Screen';
import { healthSource } from '../../health/healthkit';
import { syncHealth } from '../../health/sync';
import { HEALTH_SYNC_DAYS } from '../../health/types';
import { useDevice } from '../../state/device';
import { useSession } from '../../state/session';
import { S } from '../../strings';
import { colors, space } from '../../theme';
import { daysAgo, formatDate, formatDateTime, localDay } from '../../util/format';

const UNAVAILABLE_TEXT = {
  web: S.health.unavailableWeb,
  android: S.health.unavailableAndroid,
  device: S.health.unavailableDevice,
} as const;

export default function Health() {
  const { api, settings, updateSettings, refreshUser } = useSession();
  const { prefs, setPrefs } = useDevice();
  const availability = healthSource.availability();
  const sharing = settings?.health_sharing_enabled ?? false;
  const [shared, setShared] = useState<HealthDay[] | null>(null);
  const [busy, setBusy] = useState<'connect' | 'sync' | 'stop' | null>(null);
  const [notice, setNotice] = useState<{ text: string; tone: NoticeTone } | null>(null);
  const [confirmStop, setConfirmStop] = useState(false);

  const loadShared = useCallback(async () => {
    try {
      const days = await api.health.list({ from: localDay(daysAgo(6)) });
      setShared(days.slice(-7).reverse());
    } catch {
      setShared(null);
    }
  }, [api]);

  useFocusEffect(
    useCallback(() => {
      void loadShared();
    }, [loadShared]),
  );

  const runSync = async () => {
    setNotice({ text: S.health.syncing, tone: 'info' });
    const result = await syncHealth(api, healthSource, HEALTH_SYNC_DAYS);
    if (result.kind === 'shared') {
      setPrefs({ healthLastSync: Date.now() });
      setNotice({ text: S.health.synced(result.days), tone: 'positive' });
    } else if (result.kind === 'nothing') {
      setNotice({ text: `${S.health.nothingToShare} ${S.health.permissionHelp}`, tone: 'notSure' });
    } else {
      await refreshUser().catch(() => undefined);
      setNotice({ text: S.health.sharingOffServer, tone: 'notSure' });
    }
    await loadShared();
  };

  const connect = async () => {
    setBusy('connect');
    try {
      await healthSource.requestAccess();
      await updateSettings({ health_sharing_enabled: true });
      await runSync();
    } catch {
      setNotice({ text: S.health.failed, tone: 'notSure' });
    } finally {
      setBusy(null);
    }
  };

  const syncNow = async () => {
    setBusy('sync');
    try {
      await runSync();
    } catch {
      setNotice({ text: S.health.failed, tone: 'notSure' });
    } finally {
      setBusy(null);
    }
  };

  const stop = async () => {
    setConfirmStop(false);
    setBusy('stop');
    setNotice({ text: S.health.stopping, tone: 'info' });
    try {
      await api.health.deleteAll();
      await refreshUser().catch(() => undefined);
      setPrefs({ healthLastSync: null });
      setShared([]);
      setNotice({ text: S.health.stopped, tone: 'positive' });
    } catch {
      setNotice({ text: S.common.errorNetwork, tone: 'notSure' });
    } finally {
      setBusy(null);
    }
  };

  return (
    <Screen title={S.health.title} back testID="health-screen">
      {notice ? <Notice text={notice.text} tone={notice.tone} testID="health-notice" /> : null}

      <Card>
        <AppText variant="body">{S.health.intro}</AppText>
        <View style={styles.list}>
          {S.health.readsList.map((item) => (
            <AppText key={item} variant="body">{`•  ${item}`}</AppText>
          ))}
        </View>
        <AppText variant="muted">{S.health.dailyOnly}</AppText>
        <AppText variant="muted">{S.health.whoSees}</AppText>
      </Card>

      <AppText variant="heading" testID="health-status">
        {sharing ? S.health.sharingOn : S.health.sharingOff}
      </AppText>
      {sharing && prefs.healthLastSync ? (
        <AppText variant="muted">{S.health.lastSynced(formatDateTime(new Date(prefs.healthLastSync)))}</AppText>
      ) : null}

      {availability !== 'available' ? (
        <Notice text={UNAVAILABLE_TEXT[availability]} tone="info" testID="health-unavailable" />
      ) : sharing ? (
        <Button
          testID="health-sync"
          label={S.health.syncNow}
          variant="primary"
          loading={busy === 'sync'}
          disabled={busy !== null}
          onPress={syncNow}
        />
      ) : (
        <>
          <AppText variant="muted">{S.health.connectHelp}</AppText>
          <Button
            testID="health-connect"
            label={S.health.connect}
            variant="primary"
            loading={busy === 'connect'}
            disabled={busy !== null}
            onPress={connect}
          />
        </>
      )}

      {sharing || (shared && shared.length > 0) ? (
        <Card title={S.health.sharedTitle} testID="health-shared">
          {shared && shared.length > 0 ? (
            shared.map((day) => <SharedDay key={day.date} day={day} />)
          ) : (
            <AppText variant="muted">{S.health.noneShared}</AppText>
          )}
        </Card>
      ) : null}

      {sharing || (shared && shared.length > 0) ? (
        <Button
          testID="health-stop"
          label={S.health.stop}
          variant="secondary"
          loading={busy === 'stop'}
          disabled={busy !== null}
          onPress={() => setConfirmStop(true)}
        />
      ) : null}

      <ConfirmDialog
        visible={confirmStop}
        title={S.health.stopTitle}
        body={S.health.stopBody}
        onDismiss={() => setConfirmStop(false)}
        actions={[
          { label: S.common.cancel, onPress: () => setConfirmStop(false), variant: 'secondary', testID: 'health-stop-cancel' },
          { label: S.health.stop, onPress: () => void stop(), variant: 'primary', testID: 'health-stop-confirm' },
        ]}
      />
    </Screen>
  );
}

function SharedDay({ day }: { day: HealthDay }) {
  const parts = [
    `${S.health.sleep}: ${day.sleep_minutes !== null ? S.health.sleepValue(day.sleep_minutes) : S.health.noValue}`,
    `${S.health.restingHr}: ${day.resting_hr !== null ? S.health.bpmValue(day.resting_hr) : S.health.noValue}`,
    `${S.health.hrv}: ${day.hrv_ms !== null ? S.health.msValue(day.hrv_ms) : S.health.noValue}`,
    `${S.health.steps}: ${day.steps !== null ? S.health.stepsValue(day.steps) : S.health.noValue}`,
  ];
  const label = formatDate(`${day.date}T12:00:00`);
  return (
    <View style={styles.day} accessible accessibilityLabel={`${label}. ${parts.join('. ')}`}>
      <AppText variant="label">{label}</AppText>
      {parts.map((p) => (
        <AppText key={p} variant="small">
          {p}
        </AppText>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  list: { gap: space.xs, marginVertical: space.sm },
  day: {
    paddingVertical: space.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
    gap: 2,
  },
});
