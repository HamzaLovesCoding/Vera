import { useEffect, useState } from 'react';
import { Alert } from 'react-native';

import { api, ApiError } from '../api/client';
import type { AlertContact, AutoSend, SafetyContacts } from '../api/types';
import { S } from '../copy/strings';
import { askLocationPermission } from '../safety/actions';
import { Body, Button, Card, ErrorText, Field, ListGroup, Section, ToggleRow } from './components';

const MAX_PEOPLE = 3;
const blank = (): AlertContact => ({ name: '', phone: '' });

/** The 1-3 people a double tap texts, their message, whether location is added, and who sends it. */
export function ContactForm({ onSaved, allowRemoveAll }: { onSaved: () => void; allowRemoveAll?: boolean }) {
  const [people, setPeople] = useState<AlertContact[]>([blank()]);
  const [message, setMessage] = useState<string>(S.setupContact.defaultMessage);
  const [includeLocation, setIncludeLocation] = useState(true);
  // On for new contacts. Contacts saved before this existed stay off until the person turns it on here.
  const [autoSend, setAutoSend] = useState(true);
  const [server, setServer] = useState<AutoSend>({ available: false, practice: false });
  const [existing, setExisting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.get<AutoSend>('/safety/auto-send').then(setServer).catch(() => {});
    api
      .get<SafetyContacts | null>('/safety/contacts')
      .then((c) => {
        if (!c) return;
        setPeople(c.contacts.length ? c.contacts : [blank()]);
        setMessage(c.message);
        setIncludeLocation(c.include_location);
        setAutoSend(!!c.auto_send);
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
      await api.put('/safety/contacts', {
        contacts: filled,
        message,
        include_location: includeLocation,
        // Without a number to text from, the switch wasn't shown, so nobody agreed to anything new.
        auto_send: server.available ? autoSend : existing && autoSend,
      });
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
        <Section key={i} title={S.setupContact.personHeading(i + 1)}>
          <Card>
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
        </Section>
      ))}
      {people.length < MAX_PEOPLE ? (
        <Button variant="secondary" label={S.setupContact.addPerson} onPress={() => setPeople((ps) => [...ps, blank()])} />
      ) : (
        <Body muted>{S.setupContact.maxPeople}</Body>
      )}

      <Field label={S.setupContact.messageLabel} value={message} onChangeText={setMessage} multiline />
      {server.available ? (
        <Section
          footer={`${autoSend ? S.setupContact.autoSendOn : S.setupContact.autoSendOff}${server.practice ? ` ${S.setupContact.practiceMode}` : ''}`}
        >
          <ListGroup>
            <ToggleRow grouped icon="paper-plane-outline" label={S.setupContact.autoSend} value={autoSend} onChange={setAutoSend} />
          </ListGroup>
        </Section>
      ) : null}
      <Section footer={S.setupContact.includeLocationDetail(server.available && autoSend)}>
        <ListGroup>
          <ToggleRow
            grouped
            icon="location-outline"
            label={S.setupContact.includeLocation}
            value={includeLocation}
            onChange={setIncludeLocation}
          />
        </ListGroup>
      </Section>
      {error ? <ErrorText>{error}</ErrorText> : null}
      <Button label={S.save} onPress={save} busy={busy} disabled={!message.trim()} />
      {allowRemoveAll && existing ? <Button variant="quiet" label={S.setupContact.removeAll} onPress={removeAll} /> : null}
    </>
  );
}
