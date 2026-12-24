/** What the sound check found, shown the same way in a check-in and on the sound source screen. */
import { Text } from 'react-native';

import type { AudioResult, ContextResult } from '../api/types';
import { S } from '../copy/strings';
import type { HapticPattern } from '../feedback/haptics';
import { Body, Card, Spinner, styles } from './components';
import { font } from './theme';

export const LOW_CONFIDENCE = 0.5;

export type AudioState =
  | { kind: 'listening'; secondsLeft: number }
  | { kind: 'checking' }
  | { kind: 'done'; audio: AudioResult | null; context: ContextResult | null; unavailable: string[]; noisy: boolean | null }
  | { kind: 'no_mic' };

export function AudioResults({ state, fromBadge }: { state: AudioState; fromBadge: boolean }) {
  if (state.kind === 'listening' || state.kind === 'checking') {
    return (
      <Card icon="ear-outline" title={S.checkin.audioHeading}>
        {state.kind === 'listening' ? <Body>{S.checkin.listeningNow(state.secondsLeft)}</Body> : <Spinner label={S.checkin.checking} />}
      </Card>
    );
  }
  if (state.kind === 'no_mic') {
    return (
      <Card tone="sand" icon="ear-outline" title={S.checkin.audioHeading}>
        <Body>{S.checkin.micUnavailable}</Body>
      </Card>
    );
  }
  const { audio, context, unavailable } = state;
  if (!audio) {
    return (
      <Card tone="sand" icon="ear-outline" title={S.checkin.audioHeading}>
        <Body>{S.checkin.audioUnavailable}</Body>
      </Card>
    );
  }
  if (!audio.speech_detected) {
    return (
      <Card tone="sage" icon="ear-outline" title={S.checkin.audioHeading}>
        <Body>{S.checkin.noSpeech}</Body>
        {fromBadge ? <Body muted>{S.badge.soundFromBadge}</Body> : null}
      </Card>
    );
  }
  const unsure = audio.confidence < LOW_CONFIDENCE || audio.source_label === 'unknown';
  return (
    <>
      <Card tone={unsure ? 'sand' : 'surface'} icon="ear-outline" title={S.checkin.audioHeading}>
        <Body>{audio.own_voice ? S.checkin.ownVoice : S.checkin.speech}</Body>
        {!audio.own_voice ? (
          <Body>
            <Text style={{ fontFamily: font.bold }}>{S.checkin.likelySource}: </Text>
            {S.sources[audio.source_label] ?? S.sources.unknown}
          </Body>
        ) : null}
        {unsure ? <Body muted>{S.checkin.audioUnsure}</Body> : null}
        <Body muted>{S.checkin.exactWords}</Body>
        <Text style={styles.quote} accessibilityLabel={`${S.checkin.exactWords}: ${audio.transcript}`}>
          “{audio.transcript}”
        </Text>
        {fromBadge ? <Body muted>{S.badge.soundFromBadge}</Body> : null}
      </Card>
      {!audio.own_voice ? <ContextResults context={context} unavailable={unavailable.includes('context')} /> : null}
    </>
  );
}

function ContextResults({ context, unavailable }: { context: ContextResult | null; unavailable: boolean }) {
  if (!context) {
    return unavailable ? (
      <Card tone="sand">
        <Body>{S.checkin.contextUnavailable}</Body>
      </Card>
    ) : null;
  }
  const threatLine =
    context.threat === 'none' ? S.checkin.threatNone : context.threat === 'unclear' ? S.checkin.threatUnclear : S.checkin.threatPossible;
  // When it's unclear who the words were for, the neutral reading already says so.
  const directed =
    context.directed_at_user === 'yes' ? S.checkin.directedYes : context.directed_at_user === 'no' ? S.checkin.directedNo : null;
  return (
    <Card tone={context.threat === 'none' ? 'sage' : 'sand'} icon="chatbubble-ellipses-outline" title={S.checkin.contextHeading}>
      <Body>{context.neutral_reading}</Body>
      {directed ? <Body muted>{directed}</Body> : null}
      <Body style={{ fontFamily: font.semibold }}>{threatLine}</Body>
      {context.threat === 'possible' ? <Body muted>{S.checkin.possibleSupport}</Body> : null}
    </Card>
  );
}

export function hapticFor(a: AudioResult | null, c: ContextResult | null): HapticPattern {
  if (!a) return 'unclear';
  if (!a.speech_detected) return 'quiet';
  if (a.confidence < LOW_CONFIDENCE || a.source_label === 'unknown' || c?.threat === 'unclear') return 'unclear';
  return 'identified';
}

export function spokenSummary(a: AudioResult | null, c: ContextResult | null): string {
  if (!a) return S.checkin.audioUnavailable;
  if (!a.speech_detected) return S.checkin.noSpeech;
  if (a.own_voice) return S.checkin.ownVoice;
  const src = S.sources[a.source_label] ?? S.sources.unknown;
  return `${S.checkin.speech} ${S.checkin.likelySource}: ${src}. ${c?.neutral_reading ?? ''}`;
}
