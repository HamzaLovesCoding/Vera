/**
 * Discreet spoken output. Vera never uses the loudspeaker by default: it speaks only when the
 * current audio route is private (earbuds/headphones), or when the route can't be detected and
 * the person explicitly chose "Read aloud anyway", or when they press "Read aloud" themselves.
 */
import * as Speech from 'expo-speech';

import { currentOutputRoute, type OutputRoute } from './audioRoute';

export type SpeechDecision = 'speak' | 'quiet-no-earbuds' | 'quiet-disabled';

export type SpeechInput = {
  /** The patient's `earbud_audio` setting. */
  earbudSetting: boolean;
  /** Current route; null = unknown. */
  route: Pick<OutputRoute, 'isPrivate'> | null;
  /** Device preference, only set after the explicit confirmation dialog. */
  speakWhenRouteUnknown: boolean;
  /** The person pressed "Read aloud" for this result. */
  explicitRequest?: boolean;
};

export function decideSpeech({ earbudSetting, route, speakWhenRouteUnknown, explicitRequest }: SpeechInput): SpeechDecision {
  const wanted = earbudSetting || explicitRequest === true;
  if (!wanted) return 'quiet-disabled';
  if (route) return route.isPrivate ? 'speak' : 'quiet-no-earbuds';
  if (explicitRequest || speakWhenRouteUnknown) return 'speak';
  return 'quiet-no-earbuds';
}

/** Speaks `text` if the rules above allow it. Returns what was decided. */
export function speakIfAllowed(text: string, input: Omit<SpeechInput, 'route'>): SpeechDecision {
  const decision = decideSpeech({ ...input, route: currentOutputRoute() });
  if (decision === 'speak' && text.trim()) {
    try {
      stopQuietly();
      Speech.speak(text, { language: 'en-US', rate: 0.92, pitch: 1.0 });
    } catch {
      return 'quiet-no-earbuds';
    }
  }
  return decision;
}

export function stopSpeaking(): void {
  stopQuietly();
}

/** Speech.stop() returns a promise that rejects where there is no speech engine (some browsers). */
function stopQuietly(): void {
  try {
    const pending = Speech.stop() as Promise<void> | undefined;
    pending?.catch?.(() => undefined);
  } catch {
    // nothing to stop
  }
}
