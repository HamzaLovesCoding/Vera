import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';

import { api } from '../../api/client';
import type { AuditEvent } from '../../api/types';
import { S } from '../../copy/strings';
import { Body, Button, ErrorText, ListGroup, ListRow, Screen, Section, Spinner } from '../../ui/components';
import { dayLabel, timeLabel } from '../../ui/dates';

type Line = { id: string; title: string; access: boolean; count: number; last: Date };

/** One line per thing seen per day: opening a patient's page logs several events, often many times over. */
function byDay(events: AuditEvent[]) {
  const days = new Map<string, Map<string, Line>>();
  for (const e of events) {
    const at = new Date(e.at);
    const day = dayLabel(at);
    const lines = days.get(day) ?? new Map<string, Line>();
    days.set(day, lines);
    const title = `${e.clinician_name} ${S.audit.actions[e.action] ?? e.action} ${S.audit.resources[e.resource] ?? e.resource}`.trim();
    const line = lines.get(title);
    if (!line) lines.set(title, { id: e.id, title, access: e.action.startsWith('access_'), count: 1, last: at });
    else {
      line.count++;
      if (at > line.last) line.last = at;
    }
  }
  return [...days].map(([day, lines]) => ({ day, lines: [...lines.values()] }));
}

export default function Audit() {
  const [events, setEvents] = useState<AuditEvent[] | null>(null);
  const [error, setError] = useState(false);

  const load = useCallback(() => {
    setError(false);
    api.get<AuditEvent[]>('/audit').then(setEvents).catch(() => setError(true));
  }, []);
  useFocusEffect(load);

  if (error)
    return (
      <Screen>
        <ErrorText>{S.networkError}</ErrorText>
        <Button label={S.retry} onPress={load} />
      </Screen>
    );
  if (!events) return <Screen><Spinner /></Screen>;
  return (
    <Screen>
      <Body muted>{S.audit.intro}</Body>
      {!events.length ? <Body>{S.audit.empty}</Body> : null}
      {byDay(events).map(({ day, lines }) => (
        <Section key={day} title={day}>
          <ListGroup>
            {lines.map((l) => (
              <ListRow
                key={l.id}
                icon={l.access ? 'key-outline' : 'eye-outline'}
                title={l.title}
                subtitle={l.count > 1 ? S.audit.times(l.count, timeLabel(l.last)) : timeLabel(l.last)}
              />
            ))}
          </ListGroup>
        </Section>
      ))}
    </Screen>
  );
}
