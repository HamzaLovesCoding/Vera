import { router } from 'expo-router';

import { S } from '../../copy/strings';
import { Body, Screen, Mark } from '../../ui/components';
import { ContactForm } from '../../ui/ContactForm';

export default function ContactSettings() {
  return (
    <Screen>
      <Mark />
      <Body center>{S.setupContact.body}</Body>
      <ContactForm allowRemoveAll onSaved={() => router.back()} />
    </Screen>
  );
}
