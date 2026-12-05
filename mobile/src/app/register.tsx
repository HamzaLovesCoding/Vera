import { router } from 'expo-router';
import { useState } from 'react';

import { api, ApiError } from '../api/client';
import type { AuthOut } from '../api/types';
import { S } from '../copy/strings';
import { newIdentity, newJournalKey, sealKey, wrapIdentity } from '../crypto/e2e';
import { useSession } from '../store/session';
import { Body, Button, ErrorText, Field, Screen, Mark, Title } from '../ui/components';

export default function Register() {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const signIn = useSession((s) => s.signIn);

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      // Keys are made on this phone. The server only ever gets the public key,
      // the password-wrapped private key, and the journal key sealed to ourselves.
      const identity = newIdentity();
      const keys = wrapIdentity(identity, password);
      const journalKey = newJournalKey();
      const res = await api.post<AuthOut>(
        '/auth/register',
        {
          email,
          password,
          role: 'patient',
          display_name: name,
          keys,
          self_envelope: sealKey(journalKey, identity.publicKey),
        },
        { auth: false },
      );
      await signIn(res.token, res.user, res.keys, password, identity);
      router.replace('/setup-contact');
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) setError(S.auth.emailTaken);
      else if (e instanceof ApiError && e.status === 422) setError(e.detail);
      else setError(S.networkError);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen>
      <Mark size={56} />
      <Title center>{S.auth.registerTitle}</Title>
      <Body muted center>
        {S.auth.registerSub}
      </Body>
      <Field label={S.auth.name} value={name} onChangeText={setName} autoComplete="given-name" />
      <Field label={S.auth.email} value={email} onChangeText={setEmail} autoCapitalize="none" keyboardType="email-address" autoComplete="email" />
      <Field
        label={S.auth.password}
        hint={S.auth.passwordHint}
        value={password}
        onChangeText={setPassword}
        secureTextEntry
        autoComplete="new-password"
      />
      {error ? <ErrorText>{error}</ErrorText> : null}
      <Button
        label={S.auth.createAccount}
        onPress={submit}
        busy={busy}
        disabled={!name || !email || password.length < 10}
      />
    </Screen>
  );
}
