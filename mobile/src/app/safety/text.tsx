import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { SafeAreaView } from 'react-native-safe-area-context';

import { api } from '../../api/client';
import type { AlertContact, SafetyContacts } from '../../api/types';
import { S } from '../../copy/strings';
import { signalBadge } from '../../feedback/haptics';
import { currentLocation, joinNames, type LatLng, openDialer988, openMessages, sendFromVera } from '../../safety/actions';
import { cancelOnPress } from '../../safety/countdown';
import { whenVisible } from '../../safety/whenVisible';
import { Button, IconCircle, Spinner, Title } from '../../ui/components';
import { CancelWindow } from '../../ui/CancelWindow';
import { goBack } from '../../ui/nav';
import { colors, space } from '../../ui/theme';

type State =
  | 'loading'
  | 'no_contact'
  | 'countdown'
  | 'sending'
  | 'sent'
  | 'sent_by_vera'
  | 'practice'
  | 'needs_phone'
  | 'handed_off'
  | 'unavailable'
  | 'cancelled'
  | 'error';

/** Double tap: 5-second cancel window, then text every trusted contact. Also runs with the phone locked. */
export default function TextContact() {
  const [settings, setSettings] = useState<SafetyContacts | null>(null);
  const [state, setState] = useState<State>('loading');
  /** Who still needs the text from this phone. */
  const [rest, setRest] = useState<AlertContact[]>([]);
  // Set the moment it's cancelled or sending starts, so the two can never both happen.
  const decided = useRef(false);
  const closed = useRef(false);
  const stopWaiting = useRef(() => {});
  const location = useRef<Promise<LatLng | null>>(Promise.resolve(null));

  useEffect(() => {
    closed.current = false;
    api
      .get<SafetyContacts | null>('/safety/contacts', {
        timeoutMs: 8000,
        beforeSignOut: () => signalBadge('needsPhone'),
      })
      .then((c) => {
        if (decided.current || closed.current) return;
        if (!c?.contacts.length) {
          void signalBadge('needsPhone');
          setState('no_contact');
          return;
        }
        // Looked up during the countdown so it doesn't hold up the text. It stays on the phone if they cancel.
        if (c.include_location) location.current = currentLocation();
        setSettings(c);
        setState('countdown');
      })
      .catch(() => {
        if (decided.current || closed.current) return;
        void signalBadge('needsPhone');
        setState('error');
      });
    return () => {
      closed.current = true;
      stopWaiting.current();
    };
  }, []);

  const cancel = useCallback(() => {
    if (decided.current) return;
    decided.current = true;
    void signalBadge('cancelled');
    setState('cancelled');
  }, []);

  // From the double tap until the text is on its way, a tap on the badge belongs to this alert.
  const running = state === 'loading' || state === 'countdown' || state === 'sending';
  useFocusEffect(useCallback(() => (running ? cancelOnPress(cancel) : undefined), [running, cancel]));

  const fromPhone = useCallback(async (s: SafetyContacts, to: AlertContact[]) => {
    setState('sending');
    try {
      const result = await openMessages(s, to, await location.current);
      // "Nothing was sent" would be wrong if Vera already texted someone, or may have.
      setState(result === 'cancelled' && s.auto_send ? 'needs_phone' : result);
    } catch {
      setState('error');
    }
  }, []);

  const send = useCallback(async () => {
    if (!settings || decided.current) return;
    decided.current = true;
    setState('sending');
    let to = settings.contacts;
    if (settings.auto_send) {
      const { unsent, practice } = await sendFromVera(settings, await location.current);
      if (!unsent.length) {
        void signalBadge('sent');
        setState(practice ? 'practice' : 'sent_by_vera');
        return;
      }
      to = unsent;
    }
    if (closed.current) return;
    void signalBadge('needsPhone');
    setRest(to);
    setState('needs_phone');
    stopWaiting.current = whenVisible(() => void fromPhone(settings, to));
  }, [settings, fromPhone]);

  const names = settings ? joinNames(settings.contacts) : '';

  if (state === 'countdown' && settings) {
    return (
      <CancelWindow
        title={S.safety.textTitle}
        line={(s) => S.safety.textCountdown(names, s)}
        detail={S.safety.textDetail(settings.include_location, !!settings.auto_send)}
        onElapsed={send}
        onCancel={cancel}
      />
    );
  }

  const message =
    state === 'sent' ? S.safety.sent(names) :
    state === 'sent_by_vera' ? S.safety.sentByVera(names) :
    state === 'practice' ? S.safety.practice(names) :
    state === 'needs_phone' ? S.safety.textNeedsPhone(joinNames(rest)) :
    state === 'handed_off' ? S.safety.handedOff :
    state === 'unavailable' ? S.safety.smsUnavailable :
    state === 'cancelled' ? S.safety.cancelled :
    state === 'no_contact' ? S.safety.noContact :
    state === 'error' ? S.networkError : null;
  const sent = state === 'sent' || state === 'sent_by_vera';

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.bg, padding: space.lg, gap: space.lg, justifyContent: 'center' }}>
      {state === 'loading' || state === 'sending' ? <Spinner label={state === 'sending' ? S.safety.sending : S.loading} /> : null}
      {message ? (
        <IconCircle
          size={64}
          tone={sent ? 'sage' : state === 'cancelled' ? 'primarySoft' : 'sand'}
          name={sent ? 'checkmark' : state === 'cancelled' ? 'close' : 'chatbubbles-outline'}
        />
      ) : null}
      {message ? <Title>{message}</Title> : null}
      {state === 'no_contact' ? (
        <Button label={S.safety.addContact} onPress={() => router.replace('/settings/contact')} />
      ) : null}
      {state === 'needs_phone' && settings ? (
        <Button label={S.safety.openMessages} onPress={() => void fromPhone(settings, rest)} />
      ) : null}
      {state === 'error' && settings ? <Button label={S.retry} onPress={() => void fromPhone(settings, rest)} /> : null}
      {state !== 'loading' && state !== 'sending' ? (
        <Button variant="secondary" label={S.close} onPress={goBack} />
      ) : null}
      {state === 'error' || state === 'unavailable' ? (
        <Button variant="crisis" icon="call" label={S.support.call988} sub={S.support.lifeline} onPress={() => void openDialer988()} />
      ) : null}
    </SafeAreaView>
  );
}
