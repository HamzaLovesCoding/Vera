import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useState } from 'react';

import { AppText } from '../../../components/AppText';
import { Notice } from '../../../components/Banners';
import { Button } from '../../../components/Button';
import { Screen } from '../../../components/Screen';
import { TextField } from '../../../components/TextField';
import { requestLocationPermission } from '../../../services/location';
import { useSession } from '../../../state/session';
import { S } from '../../../strings';
import { normalizePhone } from '../../../util/phone';

export default function ContactSetup() {
  const router = useRouter();
  const { onboarding } = useLocalSearchParams<{ onboarding?: string }>();
  const isOnboarding = onboarding === '1';
  const { contact, saveContact } = useSession();
  const [name, setName] = useState(contact?.name ?? '');
  const [phone, setPhone] = useState(contact?.phone_e164 ?? '');
  const [message, setMessage] = useState(contact?.preset_message ?? S.setup.defaultPreset);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    if (contact) {
      setName(contact.name);
      setPhone(contact.phone_e164);
      setMessage(contact.preset_message);
    }
  }, [contact]);

  const next = () => (isOnboarding ? router.replace('/setup/preferences?onboarding=1') : router.back());

  const submit = async () => {
    if (!name.trim()) return setError(S.setup.errorContactName);
    const e164 = normalizePhone(phone);
    if (!e164) return setError(S.setup.errorPhone);
    if (!message.trim()) return setError(S.setup.errorMessage);
    setBusy(true);
    setError(null);
    try {
      await saveContact({ name: name.trim(), phone_e164: e164, preset_message: message.trim() });
      setSaved(true);
      // One system prompt, right where the screen explains why location is used.
      await requestLocationPermission();
      next();
    } catch {
      setError(S.common.errorGeneric);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen
      title={S.setup.contactTitle}
      back={!isOnboarding}
      testID="contact-screen"
      footer={
        <>
          <Button testID="contact-save" label={S.common.save} onPress={submit} loading={busy} large />
          {isOnboarding ? <Button label={S.setup.later} variant="quiet" onPress={next} disabled={busy} /> : null}
        </>
      }
    >
      <AppText variant="body">{S.setup.contactBody}</AppText>
      <TextField testID="contact-name" label={S.setup.contactName} value={name} onChangeText={setName} autoComplete="name" />
      <TextField
        testID="contact-phone"
        label={S.setup.contactPhone}
        hint={S.setup.contactPhoneHint}
        value={phone}
        onChangeText={setPhone}
        keyboardType="phone-pad"
        autoComplete="tel"
        textContentType="telephoneNumber"
      />
      <TextField testID="contact-message" label={S.setup.presetMessage} value={message} onChangeText={setMessage} multiline maxLength={300} />
      {error ? <Notice text={error} tone="notSure" /> : null}
      {saved ? <Notice text={S.setup.saved} tone="positive" /> : null}
    </Screen>
  );
}
