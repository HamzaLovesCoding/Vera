import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Alert, Text } from 'react-native';

import { api } from '../../api/client';
import type { Grant } from '../../api/types';
import { S } from '../../copy/strings';
import { fingerprint } from '../../crypto/e2e';
import { approveClinician, rotateJournalKey } from '../../crypto/keys';
import { Body, Button, Card, ErrorText, Heading, Row, Screen, Spinner } from '../../ui/components';
import { colors, font, type } from '../../ui/theme';

export default function Clinicians() {
  const [grants, setGrants] = useState<Grant[] | null>(null);
  const [code, setCode] = useState<{ code: string; expires_at: string } | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [rotateFailed, setRotateFailed] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    setStatus(null);
    api.get<Grant[]>('/access/grants').then(setGrants).catch(() => setStatus(S.networkError));
  }, []);
  useFocusEffect(load);

  async function rotate() {
    setStatus(S.clinicians.rotating);
    try {
      await rotateJournalKey();
      setRotateFailed(false);
      setStatus(S.clinicians.rotated);
    } catch {
      setRotateFailed(true);
      setStatus(null);
    }
  }

  function revoke(g: Grant) {
    Alert.alert(S.clinicians.revokeConfirm(g.clinician_name), '', [
      { text: S.cancel, style: 'cancel' },
      {
        text: S.clinicians.revoke,
        style: 'destructive',
        onPress: async () => {
          setBusy(true);
          try {
            await api.post(`/access/grants/${g.id}/revoke`);
            load();
            await rotate();
          } catch {
            setStatus(S.networkError);
          } finally {
            setBusy(false);
          }
        },
      },
    ]);
  }

  async function act(fn: () => Promise<unknown>) {
    setBusy(true);
    try {
      await fn();
      load();
    } catch {
      setStatus(S.networkError);
    } finally {
      setBusy(false);
    }
  }

  if (!grants) {
    return (
      <Screen>
        {status ? (
          <>
            <ErrorText>{status}</ErrorText>
            <Button label={S.retry} onPress={load} />
          </>
        ) : <Spinner />}
      </Screen>
    );
  }
  const pending = grants.filter((g) => g.status === 'pending');
  const active = grants.filter((g) => g.status === 'active');
  const past = grants.filter((g) => g.status === 'revoked' || g.status === 'denied');

  return (
    <Screen>
      <Body>{S.clinicians.intro}</Body>
      {status ? <Body muted>{status}</Body> : null}
      {rotateFailed ? (
        <>
          <ErrorText>{S.clinicians.rotateFailed}</ErrorText>
          <Button label={S.retry} onPress={rotate} />
        </>
      ) : null}

      {code ? (
        <Card tone="primarySoft">
          <Heading>{S.clinicians.codeTitle}</Heading>
          <Text selectable style={{ fontSize: type.huge, fontFamily: font.bold, letterSpacing: 4, color: colors.text }}>
            {code.code}
          </Text>
          <Body muted>{S.clinicians.codeBody(new Date(code.expires_at).toLocaleString())}</Body>
        </Card>
      ) : (
        <Button label={S.clinicians.newCode} onPress={() => act(async () => setCode(await api.post('/access/invites')))} busy={busy} />
      )}

      {pending.length ? <Heading>{S.clinicians.pending}</Heading> : null}
      {pending.map((g) => (
        <Card key={g.id} tone="sand">
          <Body style={{ fontFamily: font.bold }}>{g.clinician_name}</Body>
          <Body muted>{g.clinician_email}</Body>
          {g.clinician_public_key ? (
            <>
              <Body muted>{`${S.clinicians.fingerprint}: ${fingerprint(g.clinician_public_key)}`}</Body>
              <Body muted>{S.clinicians.fingerprintHelp}</Body>
            </>
          ) : null}
          <Row>
            <Button label={S.clinicians.approve} onPress={() => act(() => approveClinician(g))} busy={busy} />
            <Button variant="secondary" label={S.clinicians.deny} onPress={() => act(() => api.post(`/access/grants/${g.id}/deny`))} />
          </Row>
        </Card>
      ))}

      <Heading>{S.clinicians.active}</Heading>
      {!active.length ? <Body muted>{S.clinicians.none}</Body> : null}
      {active.map((g) => (
        <Card key={g.id}>
          <Body style={{ fontFamily: font.bold }}>{g.clinician_name}</Body>
          <Body muted>{g.clinician_email}</Body>
          <Button variant="secondary" label={S.clinicians.revoke} onPress={() => revoke(g)} busy={busy} />
        </Card>
      ))}

      {past.length ? <Heading>{S.clinicians.past}</Heading> : null}
      {past.map((g) => (
        <Body key={g.id} muted>{`${g.clinician_name} · ${new Date(g.ended_at ?? g.created_at).toLocaleDateString()}`}</Body>
      ))}
    </Screen>
  );
}
