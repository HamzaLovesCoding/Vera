/**
 * "Delete all my data": DELETE /me (the server removes everything about this patient), then
 * this phone forgets the session, keys, trusted contact, badge pairing and phone settings.
 * The user types DELETE first so it cannot happen by accident.
 */
import { useState } from 'react';

import { useBadge } from '../../badge/BadgeProvider';
import { AppText } from '../../components/AppText';
import { Notice } from '../../components/Banners';
import { Button } from '../../components/Button';
import { Card } from '../../components/Card';
import { Screen } from '../../components/Screen';
import { TextField } from '../../components/TextField';
import { useDevice } from '../../state/device';
import { useSession } from '../../state/session';
import { S } from '../../strings';

export default function DeleteAccount() {
  const { deleteAccount } = useSession();
  const { resetPrefs } = useDevice();
  const { client } = useBadge();
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ready = typed.trim().toUpperCase() === S.deleteAccount.confirmWord;

  const run = async () => {
    if (!ready || busy) return;
    setBusy(true);
    setError(null);
    try {
      await client.disconnect().catch(() => undefined);
      // On success the session switches to signed-out and this screen closes.
      await deleteAccount();
      resetPrefs();
    } catch {
      setBusy(false);
      setError(S.common.errorNetwork);
    }
  };

  return (
    <Screen title={S.deleteAccount.title} back testID="delete-screen">
      <Card tone="notSure">
        <AppText variant="body">{S.deleteAccount.body}</AppText>
      </Card>
      {error ? <Notice text={error} tone="notSure" testID="delete-error" /> : null}
      <TextField
        testID="delete-confirm-input"
        label={S.deleteAccount.typeToConfirm}
        value={typed}
        onChangeText={setTyped}
        autoCapitalize="characters"
        autoCorrect={false}
        accessibilityLabel={S.deleteAccount.typeToConfirm}
      />
      <Button
        testID="delete-confirm"
        label={busy ? S.deleteAccount.deleting : S.deleteAccount.confirm}
        variant="primary"
        disabled={!ready || busy}
        loading={busy}
        onPress={run}
      />
    </Screen>
  );
}
