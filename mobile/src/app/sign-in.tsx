import { useRouter } from 'expo-router';
import { useState } from 'react';

import { AppText } from '../components/AppText';
import { Notice } from '../components/Banners';
import { Button } from '../components/Button';
import { Screen } from '../components/Screen';
import { TextField } from '../components/TextField';
import { API_URL } from '../config';
import { useSession } from '../state/session';
import { AuthFailure } from '../state/sessionLogic';
import { S } from '../strings';

export default function SignIn() {
  const router = useRouter();
  const { login, notice } = useSession();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) {
      setError(S.auth.errorEmail);
      return;
    }
    if (!password) {
      setError(S.auth.errorInvalid);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await login(email, password);
    } catch (err) {
      setError(err instanceof AuthFailure ? err.message : S.common.errorGeneric);
      setBusy(false);
    }
  };

  return (
    <Screen
      title={S.auth.signInTitle}
      back
      testID="sign-in-screen"
      footer={
        <>
          <Button testID="sign-in-submit" label={busy ? S.auth.signingIn : S.auth.signIn} onPress={submit} loading={busy} large />
          <Button label={S.auth.switchToRegister} variant="quiet" onPress={() => router.replace('/register')} disabled={busy} />
        </>
      }
    >
      {notice && !error ? <Notice text={notice} /> : null}
      <TextField
        testID="sign-in-email"
        label={S.auth.emailLabel}
        value={email}
        onChangeText={setEmail}
        autoCapitalize="none"
        autoComplete="email"
        keyboardType="email-address"
        textContentType="username"
        editable={!busy}
      />
      <TextField
        testID="sign-in-password"
        label={S.auth.passwordLabel}
        value={password}
        onChangeText={setPassword}
        secureTextEntry
        autoComplete="password"
        textContentType="password"
        editable={!busy}
        onSubmitEditing={submit}
      />
      {error ? <Notice text={error} tone="notSure" testID="sign-in-error" /> : null}
      <AppText variant="muted">{S.auth.privacyNote}</AppText>
      <AppText variant="muted">{S.auth.serverLabel(API_URL)}</AppText>
    </Screen>
  );
}
