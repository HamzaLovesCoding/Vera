import { useEffect, useState } from 'react';

import { api } from '../../api/client';
import type { HealthDay, User } from '../../api/types';
import { S } from '../../copy/strings';
import { isHealthAvailable, requestHealthPermission, syncHealth } from '../../health/healthkit';
import { useSession } from '../../store/session';
import { Body, Button, ErrorText, ListGroup, ListRow, Screen, Section, ToggleRow } from '../../ui/components';
import { dayLabel } from '../../ui/dates';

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
      setStatus(n ? S.health.synced(n) : S.health.empty);
      setDays(await api.get<HealthDay[]>('/health/daily'));
    } catch (e) {
      setStatus(null);
      setError(e instanceof Error && e.message === 'health_unreadable' ? S.health.unreadable : S.networkError);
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
      <Body muted>{S.health.body}</Body>
      <Section footer={S.health.offDeletes}>
        <ListGroup>
          <ToggleRow grouped icon="heart-outline" label={S.health.toggle} value={enabled} onChange={toggle} disabled={busy} />
        </ListGroup>
      </Section>
      {error ? <ErrorText>{error}</ErrorText> : null}
      {status ? <Body muted>{status}</Body> : null}
      {enabled ? <Button variant="secondary" icon="sync-outline" label={S.health.sync} onPress={sync} busy={busy} /> : null}
      {enabled && days.length ? (
        <Section title={S.health.lastDays}>
          <ListGroup plain>
            {days.slice(0, 7).map((d) => (
              <ListRow
                key={d.day}
                // Noon, so the date can't slip a day in any time zone.
                title={dayLabel(new Date(`${d.day}T12:00:00`))}
                subtitle={[
                  d.sleep_hours != null ? S.health.sleep(d.sleep_hours.toFixed(1)) : null,
                  d.resting_hr != null ? S.health.rhr(d.resting_hr) : null,
                  d.hrv_ms != null ? S.health.hrv(d.hrv_ms) : null,
                  d.steps != null ? S.health.steps(d.steps.toLocaleString()) : null,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              />
            ))}
          </ListGroup>
        </Section>
      ) : null}
    </Screen>
  );
}
