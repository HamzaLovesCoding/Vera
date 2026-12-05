import { router } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { SafeAreaView } from 'react-native-safe-area-context';

import { api } from '../../api/client';
import type { SafetyContacts } from '../../api/types';
import { S } from '../../copy/strings';
import { joinNames, openDialer988, sendTrustedAlert } from '../../safety/actions';
import { usePrefs } from '../../store/prefs';
import { Button, IconCircle, Spinner, Title } from '../../ui/components';
import { CancelWindow } from '../../ui/CancelWindow';
import { colors, space } from '../../ui/theme';

type State =
  | 'loading'
  | 'no_contact'
  | 'countdown'
  | 'sending'
  | 'sent'
  | 'handed_off'
  | 'unavailable'
  | 'cancelled'
  | 'error';

/** Double tap: 5-second cancel window, then text every trusted contact. */
export default function TextContact() {
  const [settings, setSettings] = useState<SafetyContacts | null>(null);
  const [state, setState] = useState<State>('loading');
  const viaServer = usePrefs((p) => p.alertViaServer);

  useEffect(() => {
    api
      .get<SafetyContacts | null>('/safety/contacts')
      .then((c) => {
        setSettings(c);
        setState(c && c.contacts.length ? 'countdown' : 'no_contact');
      })
      .catch(() => setState('error'));
  }, []);

  const send = useCallback(async () => {
    if (!settings) return;
    setState('sending');
    try {
      const r = await sendTrustedAlert(settings);
      setState(r.kind);
    } catch {
      setState('error');
    }
  }, [settings]);

  const names = settings ? joinNames(settings.contacts) : '';

  if (state === 'countdown' && settings) {
    return (
      <CancelWindow
        title={S.safety.textTitle}
        line={(s) => S.safety.textCountdown(names, s)}
        detail={S.safety.textDetail(settings.include_location, viaServer)}
        onElapsed={send}
        onCancel={() => setState('cancelled')}
      />
    );
  }

  const message =
    state === 'sent' ? S.safety.sent(names) :
    state === 'handed_off' ? S.safety.handedOff :
    state === 'unavailable' ? S.safety.smsUnavailable :
    state === 'cancelled' ? S.safety.cancelled :
    state === 'no_contact' ? S.safety.noContact :
    state === 'error' ? S.networkError : null;

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.bg, padding: space.lg, gap: space.lg, justifyContent: 'center' }}>
      {state === 'loading' || state === 'sending' ? <Spinner label={state === 'sending' ? S.safety.sending : S.loading} /> : null}
      {message ? (
        <IconCircle
          size={64}
          tone={state === 'sent' ? 'sage' : state === 'cancelled' ? 'primarySoft' : 'sand'}
          name={state === 'sent' ? 'checkmark' : state === 'cancelled' ? 'close' : 'chatbubbles-outline'}
        />
      ) : null}
      {message ? <Title>{message}</Title> : null}
      {state === 'no_contact' ? (
        <Button label={S.safety.addContact} onPress={() => router.replace('/settings/contact')} />
      ) : null}
      {state === 'error' && settings ? <Button label={S.retry} onPress={send} /> : null}
      {state !== 'loading' && state !== 'sending' ? (
        <Button variant="secondary" label={S.close} onPress={() => router.back()} />
      ) : null}
      {state === 'error' || state === 'unavailable' ? (
        <Button variant="crisis" icon="call" label={S.support.call988} sub={S.support.lifeline} onPress={() => void openDialer988()} />
      ) : null}
    </SafeAreaView>
  );
}
