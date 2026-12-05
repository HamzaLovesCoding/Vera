import { router } from 'expo-router';

import { S } from '../copy/strings';
import { Body, Button, Screen, Mark } from '../ui/components';
import { ContactForm } from '../ui/ContactForm';

export default function SetupContact() {
  return (
    <Screen>
      <Mark />
      <Body center>{S.setupContact.body}</Body>
      <ContactForm onSaved={() => router.replace('/home')} />
      <Button label={S.setupContact.later} variant="quiet" onPress={() => router.replace('/home')} />
    </Screen>
  );
}
