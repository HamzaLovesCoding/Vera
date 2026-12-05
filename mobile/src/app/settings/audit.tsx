import { useEffect, useState } from 'react';

import { api } from '../../api/client';
import type { AuditEvent } from '../../api/types';
import { S } from '../../copy/strings';
import { Body, Card, ErrorText, Screen, Spinner } from '../../ui/components';

export default function Audit() {
  const [events, setEvents] = useState<AuditEvent[] | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    api.get<AuditEvent[]>('/audit').then(setEvents).catch(() => setError(true));
  }, []);

  if (error) return <Screen><ErrorText>{S.networkError}</ErrorText></Screen>;
  if (!events) return <Screen><Spinner /></Screen>;
  return (
    <Screen>
      {!events.length ? <Body muted>{S.audit.empty}</Body> : null}
      {events.map((e) => (
        <Card key={e.id}>
          <Body>
            {`${e.clinician_name} ${S.audit.actions[e.action] ?? e.action} ${S.audit.resources[e.resource] ?? e.resource}`.trim()}
          </Body>
          <Body muted>{new Date(e.at).toLocaleString()}</Body>
        </Card>
      ))}
    </Screen>
  );
}
