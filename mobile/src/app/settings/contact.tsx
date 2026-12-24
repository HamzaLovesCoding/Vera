
import { S } from '../../copy/strings';
import { Body, Screen } from '../../ui/components';
import { ContactForm } from '../../ui/ContactForm';
import { goBack } from '../../ui/nav';

export default function ContactSettings() {
  return (
    <Screen>
      <Body muted>{S.setupContact.body}</Body>
      <ContactForm allowRemoveAll onSaved={goBack} />
    </Screen>
  );
}
