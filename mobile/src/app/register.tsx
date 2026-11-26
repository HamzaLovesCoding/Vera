import { useRouter } from 'expo-router';
import { useState } from 'react';

import { AppText } from '../components/AppText';
import { Notice } from '../components/Banners';
import { Button } from '../components/Button';
import { Screen } from '../components/Screen';
import { TextField } from '../components/TextField';
import { useDevice } from '../state/device';
import { useSession } from '../state/session';
import { AuthFailure } from '../state/sessionLogic';
import { S } from '../strings';

const MIN_PASSWORD = 10;

export default function Register() {
  const router = useRouter();
  const { register } = useSession();
  const { setPrefs } = useDevice();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    if (!name.trim()) return setError(S.auth.errorName);
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) return setError(S.auth.errorEmail);
    if (password.length < MIN_PASSWORD) return setError(S.auth.errorPasswordShort);
    if (password !== confirm) return setError(S.auth.errorPasswordMismatch);
    setBusy(true);
    setError(null);
    setPrefs({ onboardingPending: true });
    try {
      await register(email, password, name);
    } catch (err) {
      setPrefs({ onboardingPending: false });
      setError(err instanceof AuthFailure ? err.message : S.common.errorGeneric);
      setBusy(false);
    }
  };

  return (
    <Screen
      title={S.auth.registerTitle}
      back
      testID="register-screen"
      footer={
        <>
          <Button testID="register-submit" label={busy ? S.auth.working : S.auth.createAccount} onPress={submit} loading={busy} large />
          <Button label={S.auth.switchToSignIn} variant="quiet" onPress={() => router.replace('/sign-in')} disabled={busy} />
        </>
      }
    >
      <TextField testID="register-name" label={S.auth.displayNameLabel} value={name} onChangeText={setName} autoComplete="given-name" editable={!busy} />
      <TextField
        testID="register-email"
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
        testID="register-password"
        label={S.auth.passwordLabel}
        hint={S.auth.passwordHint}
        value={password}
        onChangeText={setPassword}
        secureTextEntry
        autoComplete="new-password"
        textContentType="newPassword"
        editable={!busy}
      />
      <TextField
        testID="register-confirm"
        label={S.auth.passwordConfirmLabel}
        value={confirm}
        onChangeText={setConfirm}
        secureTextEntry
        autoComplete="new-password"
        textContentType="newPassword"
        editable={!busy}
      />
      {error ? <Notice text={error} tone="notSure" /> : null}
      <AppText variant="muted">{S.auth.privacyNote}</AppText>
    </Screen>
  );
}
