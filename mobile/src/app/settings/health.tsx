import { useEffect, useState } from 'react';

import { api } from '../../api/client';
import type { HealthDay, User } from '../../api/types';
import { S } from '../../copy/strings';
import { isHealthAvailable, requestHealthPermission, syncHealth } from '../../health/healthkit';
import { useSession } from '../../store/session';
import { Body, Button, Card, ErrorText, Heading, Screen, ToggleRow } from '../../ui/components';
import { font } from '../../ui/theme';

export default function Health() {
  const user = useSession((s) => s.user);
  const setUser = useSession((s) => s.setUser);
  const [days, setDays] = useState<HealthDay[]>([]);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const enabled = !!user?.health_sharing_enabled;

  useEffect(() => {
    if (!enabled) return;
    let current = true;
    api.get<HealthDay[]>('/health/daily').then((data) => {
      if (current) setDays(data);
    }).catch(() => {
      if (current) setError(S.networkError);
    });
    return () => { current = false; };
  }, [enabled]);

  async function sync() {
    setBusy(true);
    setError(null);
    setStatus(S.health.syncing);
    try {
      const n = await syncHealth(30);
      setStatus(S.health.synced(n));
      setDays(await api.get<HealthDay[]>('/health/daily'));
    } catch {
      setStatus(null);
      setError(S.networkError);
    } finally {
      setBusy(false);
    }
  }

  async function toggle(v: boolean) {
    setError(null);
    const token = useSession.getState().token;
    if (v) {
      if (!isHealthAvailable()) return setError(S.health.notAvailable);
      try {
        await requestHealthPermission();
      } catch {
        return setError(S.health.denied);
      }
    }
    if (!token || token !== useSession.getState().token) return;
    // Turning it off deletes everything synced (server side, in the same call).
    setBusy(true);
    setStatus(null);
    try {
      const u = await api.patch<User>('/me/settings', { health_sharing_enabled: v });
      await setUser(u);
      if (token !== useSession.getState().token) return;
      if (v) await sync();
      else setDays([]);
    } catch {
      setError(S.networkError);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen>
      <Body>{S.health.body}</Body>
      <Card>
        <ToggleRow label={S.health.toggle} detail={S.health.offDeletes} value={enabled} onChange={toggle} disabled={busy} />
      </Card>
      {error ? <ErrorText>{error}</ErrorText> : null}
      {status ? <Body muted>{status}</Body> : null}
      {enabled ? <Button label={S.health.sync} onPress={sync} busy={busy} /> : null}
      {enabled && days.length ? <Heading>{S.health.lastDays}</Heading> : null}
      {(enabled ? days : []).slice(0, 7).map((d) => (
        <Card key={d.day}>
          <Body style={{ fontFamily: font.semibold }}>{d.day}</Body>
          <Body muted>
            {[
              d.sleep_hours != null ? `${S.health.sleep} ${d.sleep_hours.toFixed(1)}h` : null,
              d.resting_hr != null ? `${S.health.rhr} ${d.resting_hr}` : null,
              d.hrv_ms != null ? `${S.health.hrv} ${d.hrv_ms}ms` : null,
              d.steps != null ? `${S.health.steps} ${d.steps}` : null,
            ]
              .filter(Boolean)
              .join(' · ')}
          </Body>
        </Card>
      ))}
    </Screen>
  );
}
