import { useEffect, useState } from 'react';
import { Alert, View } from 'react-native';

import { api, ApiError } from '../api/client';
import type { AlertContact, SafetyContacts } from '../api/types';
import { S } from '../copy/strings';
import { askLocationPermission } from '../safety/actions';
import { usePrefs } from '../store/prefs';
import { Body, Button, Card, ErrorText, Field, Heading, ToggleRow } from './components';
import { space } from './theme';

const MAX_PEOPLE = 3;
const blank = (): AlertContact => ({ name: '', phone: '' });

/** The 1-3 people a double tap texts, their message, and whether location is added. */
export function ContactForm({ onSaved, allowRemoveAll }: { onSaved: () => void; allowRemoveAll?: boolean }) {
  const [people, setPeople] = useState<AlertContact[]>([blank()]);
  const [message, setMessage] = useState<string>(S.setupContact.defaultMessage);
  const [includeLocation, setIncludeLocation] = useState(true);
  const [existing, setExisting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const viaServer = usePrefs((p) => p.alertViaServer);
  const updatePrefs = usePrefs((p) => p.update);

  useEffect(() => {
    api
      .get<SafetyContacts | null>('/safety/contacts')
      .then((c) => {
        if (!c) return;
        setPeople(c.contacts.length ? c.contacts : [blank()]);
        setMessage(c.message);
        setIncludeLocation(c.include_location);
        setExisting(true);
      })
      .catch(() => {});
  }, []);

  const edit = (i: number, patch: Partial<AlertContact>) =>
    setPeople((ps) => ps.map((p, j) => (j === i ? { ...p, ...patch } : p)));

  async function save() {
    setError(null);
    // A completely empty extra row is ignored rather than treated as an error.
    const filled = people.filter((p, i) => i === 0 || p.name.trim() || p.phone.trim());
    if (filled.some((p) => !p.name.trim() || !p.phone.trim())) {
      setError(S.setupContact.needNameAndNumber);
      return;
    }
    setBusy(true);
    try {
      await api.put('/safety/contacts', { contacts: filled, message, include_location: includeLocation });
      if (includeLocation && !(await askLocationPermission())) {
        Alert.alert(S.setupContact.includeLocation, S.setupContact.locationDenied);
      }
      onSaved();
    } catch (e) {
      setError(e instanceof ApiError && e.status === 422 ? e.detail : S.networkError);
    } finally {
      setBusy(false);
    }
  }

  function removeAll() {
    Alert.alert(S.setupContact.removeAll, S.setupContact.removeAllConfirm, [
      { text: S.cancel, style: 'cancel' },
      {
        text: S.setupContact.remove,
        style: 'destructive',
        onPress: async () => {
          try {
            await api.del('/safety/contacts');
            onSaved();
          } catch {
            setError(S.networkError);
          }
        },
      },
    ]);
  }

  return (
    <>
      {people.map((p, i) => (
        <Card key={i}>
          <Heading>{S.setupContact.personHeading(i + 1)}</Heading>
          <Field label={S.setupContact.nameLabel} value={p.name} onChangeText={(name) => edit(i, { name })} />
          <Field
            label={S.setupContact.phoneLabel}
            hint={i === 0 ? S.setupContact.phoneHint : undefined}
            placeholder={S.setupContact.phonePlaceholder}
            value={p.phone}
            onChangeText={(phone) => edit(i, { phone })}
            keyboardType="phone-pad"
            textContentType="telephoneNumber"
          />
          {people.length > 1 ? (
            <Button
              variant="quiet"
              label={S.setupContact.removePerson}
              onPress={() => setPeople((ps) => ps.filter((_, j) => j !== i))}
            />
          ) : null}
        </Card>
      ))}
      {people.length < MAX_PEOPLE ? (
        <Button variant="secondary" label={S.setupContact.addPerson} onPress={() => setPeople((ps) => [...ps, blank()])} />
      ) : (
        <Body muted>{S.setupContact.maxPeople}</Body>
      )}

      <Field label={S.setupContact.messageLabel} value={message} onChangeText={setMessage} multiline />
      <Card>
        <View style={{ gap: space.md }}>
          <ToggleRow
            label={S.setupContact.includeLocation}
            detail={S.setupContact.includeLocationDetail}
            value={includeLocation}
            onChange={setIncludeLocation}
          />
          <ToggleRow
            label={S.setupContact.viaServer}
            detail={S.setupContact.viaServerDetail}
            value={viaServer}
            onChange={(v) => updatePrefs({ alertViaServer: v })}
          />
        </View>
      </Card>
      {error ? <ErrorText>{error}</ErrorText> : null}
      <Button label={S.save} onPress={save} busy={busy} disabled={!message.trim()} />
      {allowRemoveAll && existing ? <Button variant="quiet" label={S.setupContact.removeAll} onPress={removeAll} /> : null}
    </>
  );
}
