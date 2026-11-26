/**
 * Sharing (patient side): invite codes, pending clinician requests (with the key fingerprint to
 * compare out loud), approving (seal every journal key version to the clinician), denying,
 * revoking (then rotating to a new journal key version) and the access history.
 */
import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import type { AccessRequest, ActiveClinician, Invite } from '../../../api/types';
import { AppText } from '../../../components/AppText';
import { Notice } from '../../../components/Banners';
import { Button } from '../../../components/Button';
import { Card } from '../../../components/Card';
import { ConfirmDialog } from '../../../components/ConfirmDialog';
import { Screen } from '../../../components/Screen';
import { fingerprint } from '../../../crypto/vera';
import { formatInviteCode } from '../../../sharing/format';
import { useDevice } from '../../../state/device';
import { useSession } from '../../../state/session';
import { S, spellOut } from '../../../strings';
import { colors, radius, space } from '../../../theme';
import { formatDateTime, groupHex } from '../../../util/format';

export default function Sharing() {
  const router = useRouter();
  const { api, user, sealJournalKeysFor, rotateKey } = useSession();
  const { prefs, setPrefs } = useDevice();
  const [invite, setInvite] = useState<Invite | null>(null);
  const [requests, setRequests] = useState<AccessRequest[] | null>(null);
  const [clinicians, setClinicians] = useState<ActiveClinician[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ text: string; tone: 'positive' | 'notSure' | 'info' } | null>(null);
  const [revoking, setRevoking] = useState<ActiveClinician | null>(null);

  const load = useCallback(async () => {
    try {
      const [r, c] = await Promise.all([api.sharing.requests(), api.sharing.clinicians()]);
      setRequests(r);
      setClinicians(c);
    } catch {
      setNotice({ text: S.common.errorNetwork, tone: 'notSure' });
    }
  }, [api]);

  const rotateIfPending = useCallback(async () => {
    if (!user || !prefs.pendingRotation.includes(user.id)) return;
    try {
      await rotateKey();
      setPrefs({ pendingRotation: prefs.pendingRotation.filter((id) => id !== user.id) });
    } catch {
      // try again next time
    }
  }, [user, prefs.pendingRotation, rotateKey, setPrefs]);

  useFocusEffect(
    useCallback(() => {
      void load();
      void rotateIfPending();
    }, [load, rotateIfPending]),
  );

  const createInvite = async () => {
    setBusy('invite');
    try {
      setInvite(await api.sharing.createInvite());
    } catch {
      setNotice({ text: S.common.errorGeneric, tone: 'notSure' });
    } finally {
      setBusy(null);
    }
  };

  const approve = async (req: AccessRequest) => {
    setBusy(req.id);
    setNotice({ text: S.sharing.approving, tone: 'info' });
    try {
      const grants = await sealJournalKeysFor(req.clinician.public_key);
      await api.sharing.approve(req.id, grants);
      setNotice({ text: S.sharing.approved(req.clinician.display_name), tone: 'positive' });
      await load();
    } catch {
      setNotice({ text: S.common.errorGeneric, tone: 'notSure' });
    } finally {
      setBusy(null);
    }
  };

  const deny = async (req: AccessRequest) => {
    setBusy(req.id);
    try {
      await api.sharing.deny(req.id);
      setNotice({ text: S.sharing.denied, tone: 'info' });
      await load();
    } catch {
      setNotice({ text: S.common.errorGeneric, tone: 'notSure' });
    } finally {
      setBusy(null);
    }
  };

  const revoke = async (link: ActiveClinician) => {
    setRevoking(null);
    setBusy(link.clinician.user_id);
    try {
      await api.sharing.revoke(link.clinician.user_id);
    } catch {
      setNotice({ text: S.common.errorGeneric, tone: 'notSure' });
      setBusy(null);
      return;
    }
    setNotice({ text: S.sharing.rotating, tone: 'info' });
    try {
      await rotateKey();
      setNotice({ text: S.sharing.revoked(link.clinician.display_name), tone: 'positive' });
    } catch {
      if (user) setPrefs({ pendingRotation: [...new Set([...prefs.pendingRotation, user.id])] });
      setNotice({ text: S.sharing.rotateFailed, tone: 'notSure' });
    }
    await load();
    setBusy(null);
  };

  const code = invite ? formatInviteCode(invite.code) : null;

  return (
    <Screen title={S.sharing.title} back testID="sharing-screen">
      <AppText variant="body">{S.sharing.intro}</AppText>
      {notice ? <Notice text={notice.text} tone={notice.tone} testID="sharing-notice" /> : null}

      <Card>
        {code && invite ? (
          <>
            <AppText variant="label">{S.sharing.inviteTitle}</AppText>
            <AppText variant="display" accessibilityLabel={S.sharing.inviteA11y(spellOut(code))} testID="invite-code" style={styles.code}>
              {code}
            </AppText>
            <AppText variant="body">{S.sharing.inviteExpires(formatDateTime(invite.expires_at))}</AppText>
            <AppText variant="muted">{S.sharing.inviteHelp}</AppText>
          </>
        ) : (
          <AppText variant="muted">{S.sharing.inviteHelp}</AppText>
        )}
        <Button testID="create-invite" label={S.sharing.invite} variant={code ? 'secondary' : 'primary'} onPress={() => void createInvite()} loading={busy === 'invite'} />
      </Card>

      <AppText variant="heading">{S.sharing.requestsTitle}</AppText>
      {requests && requests.length === 0 ? <AppText variant="muted">{S.sharing.requestsEmpty}</AppText> : null}
      {requests?.map((req) => {
        const local = fingerprint(req.clinician.public_key);
        const mismatch = req.clinician.fingerprint && req.clinician.fingerprint.toLowerCase() !== local;
        return (
          <Card key={req.id} testID="sharing-request">
            <AppText variant="heading">{req.clinician.display_name}</AppText>
            <AppText variant="body">{req.clinician.email}</AppText>
            <AppText variant="muted">{S.sharing.requestedAt(formatDateTime(req.requested_at))}</AppText>
            <AppText variant="label">{S.sharing.fingerprint}</AppText>
            <View style={styles.fingerprint} accessible accessibilityLabel={S.sharing.fingerprintA11y(spellOut(local))}>
              <AppText variant="heading" testID="request-fingerprint">
                {groupHex(local)}
              </AppText>
            </View>
            <AppText variant="muted">{S.sharing.fingerprintHelp}</AppText>
            {mismatch ? <Notice text={S.sharing.fingerprintMismatch} tone="notSure" /> : null}
            <View style={styles.row}>
              <Button
                testID="approve-request"
                label={S.sharing.approve}
                accessibilityLabel={S.sharing.approveA11y(req.clinician.display_name)}
                onPress={() => void approve(req)}
                loading={busy === req.id}
                disabled={!!mismatch || (busy !== null && busy !== req.id)}
                style={styles.flex}
              />
              <Button
                testID="deny-request"
                label={S.sharing.deny}
                accessibilityLabel={S.sharing.denyA11y(req.clinician.display_name)}
                variant="secondary"
                onPress={() => void deny(req)}
                disabled={busy !== null}
                style={styles.flex}
              />
            </View>
          </Card>
        );
      })}

      <AppText variant="heading">{S.sharing.cliniciansTitle}</AppText>
      {clinicians && clinicians.length === 0 ? <AppText variant="muted">{S.sharing.cliniciansEmpty}</AppText> : null}
      {clinicians?.map((link) => (
        <Card key={link.clinician.user_id} testID="sharing-clinician">
          <AppText variant="heading">{link.clinician.display_name}</AppText>
          <AppText variant="body">{link.clinician.email}</AppText>
          <AppText variant="muted">{S.sharing.since(formatDateTime(link.approved_at))}</AppText>
          <AppText variant="muted">{`${S.sharing.fingerprint}: ${groupHex(fingerprint(link.clinician.public_key))}`}</AppText>
          <Button
            testID="revoke-clinician"
            label={S.sharing.revoke}
            accessibilityLabel={S.sharing.revokeA11y(link.clinician.display_name)}
            variant="secondary"
            onPress={() => setRevoking(link)}
            loading={busy === link.clinician.user_id}
            disabled={busy !== null}
          />
        </Card>
      ))}

      <Button testID="open-audit" label={S.sharing.auditOpen} variant="secondary" onPress={() => router.push('/sharing/audit')} />

      <ConfirmDialog
        visible={revoking !== null}
        title={revoking ? S.sharing.revokeTitle(revoking.clinician.display_name) : ''}
        body={S.sharing.revokeBody}
        onDismiss={() => setRevoking(null)}
        actions={[
          { label: S.sharing.revoke, variant: 'primary', testID: 'confirm-revoke', onPress: () => revoking && void revoke(revoking) },
          { label: S.common.cancel, onPress: () => setRevoking(null) },
        ]}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  code: { letterSpacing: 2, color: colors.primary },
  fingerprint: { backgroundColor: colors.surfaceAlt, borderRadius: radius.sm, padding: space.md },
  row: { flexDirection: 'row', gap: space.sm, flexWrap: 'wrap' },
  flex: { flexGrow: 1, flexBasis: 120 },
});
