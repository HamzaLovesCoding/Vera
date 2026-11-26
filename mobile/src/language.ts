/**
 * Runtime guard for the language rule (docs/ARCHITECTURE.md). Text that Vera itself shows in its
 * own voice and that comes from a model (the neutral context reading, the camera description,
 * an extracted theme) is checked before it is displayed. The exact words the mic picked up are
 * shown as a quote and are never changed.
 *
 * __tests__/strings.test.ts holds its own copy of this list so the two can't drift silently.
 */
const BANNED = [
  'not real',
  "isn't real",
  "wasn't real",
  "aren't real",
  'imagin',
  'hallucinat',
  'delusion',
  'psychotic',
  'crazy',
  'nothing there',
  'no one said',
  'nobody said',
  "you're fine",
  'calm down',
  'diagnos',
] as const;

const ALLOWED_PHRASE = 'does not diagnose';

function normalize(text: string): string {
  return text.toLowerCase().replace(/[’‘`]/g, "'");
}

/** Banned phrases found in `text` ("diagnos" is fine inside "does not diagnose"). */
export function bannedPhrasesIn(text: string): string[] {
  const lower = normalize(text);
  const found: string[] = [];
  for (const phrase of BANNED) {
    if (phrase === 'diagnos') {
      const stripped = lower.split(ALLOWED_PHRASE).join('');
      if (stripped.includes(phrase)) found.push(phrase);
    } else if (lower.includes(phrase)) {
      found.push(phrase);
    }
  }
  return found;
}

export function followsLanguageRule(text: string | null | undefined): boolean {
  return !text || bannedPhrasesIn(text).length === 0;
}

/** Returns the text when it follows the rule, otherwise null (the screen shows a neutral note). */
export function safeModelText(text: string | null | undefined): string | null {
  if (!text) return null;
  return followsLanguageRule(text) ? text : null;
}
