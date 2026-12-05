import { router } from 'expo-router';
import { useState } from 'react';

import { api, ApiError } from '../api/client';
import type { AuthOut } from '../api/types';
import { S } from '../copy/strings';
import { useSession } from '../store/session';
import { Body, Button, ErrorText, Field, Screen, Mark, Title } from '../ui/components';

export default function Login() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const signIn = useSession((s) => s.signIn);

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      const res = await api.post<AuthOut>('/auth/login', { email, password }, { auth: false });
      if (res.user.role !== 'patient') throw new ApiError(403, 'clinician');
      await signIn(res.token, res.user, res.keys, password);
      router.replace('/home');
    } catch (e) {
      setError(e instanceof ApiError && e.status === 0 ? S.networkError : S.auth.badLogin);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen>
      <Mark size={56} />
      <Title center>{S.auth.loginTitle}</Title>
      <Body muted center>
        {S.auth.loginSub}
      </Body>
      <Field label={S.auth.email} value={email} onChangeText={setEmail} autoCapitalize="none" keyboardType="email-address" autoComplete="email" />
      <Field label={S.auth.password} value={password} onChangeText={setPassword} secureTextEntry autoComplete="password" />
      {error ? <ErrorText>{error}</ErrorText> : null}
      <Button label={busy ? S.auth.signingIn : S.auth.signIn} onPress={submit} busy={busy} disabled={!email || !password} />
    </Screen>
  );
}
