/**
 * Journal extraction on this phone: type, theme, triggers, distress and the risk flag from a reflection.
 *
 * A TypeScript copy of extract_journal in the ML repo (reality_check/vera_contract.py). Running it here means
 * the reflection's text never has to leave the phone unencrypted. Keep the two in step: the labels are the
 * ones the dashboard counts over time, so the same words must get the same label on both sides.
 *
 * Rules, not a model: they miss unusual phrasing, which is why the 988 button stays on every screen rather
 * than appearing only after a flag.
 */
import type { Extraction, JournalType } from '../api/types';

const RISK =
  /better off without me|end it( all)?\b|kill myself|killing myself|don'?t want to (be here|live|wake up)|hurt myself|hurting myself|cut myself|can'?t (keep doing this|go on)|no reason to live|no point (in )?living|want to die|wish i was dead|end my life|take my (own )?life|overdose|suicid|hurt (someone|somebody|them)|voices? (are|is|were|was) telling me to (hurt|kill|die)/;

const TRIGGERS: [RegExp, string][] = [
  [/didn'?t sleep|no sleep|slept badly|couldn'?t sleep|tired|exhausted|awake all night/, 'poor sleep'],
  [/\bbus\b|\btrain\b|crowd|busy|\bshop|\bmall\b|store/, 'crowded place'],
  [/\bwork\b|boss|meeting|printer|office|shift/, 'work stress'],
  [/loud|noise|music next door|siren/, 'loud noise'],
  [/argu|fight|yell|shout/, 'conflict'],
  [/\balone\b|by myself|lonely/, 'being alone'],
  [/coffee|energy drink|caffeine/, 'caffeine'],
  // The Python rule skips "last night" with a lookbehind; nightText() drops that phrase instead.
  [/\bnight\b|evening|\bdark\b|hallway/, 'night time'],
  [/laugh|looking at me|about me|staring/, 'feeling watched'],
  [/missed (my )?(meds|medication|dose|pill)|forgot (my )?(meds|medication|pill)/, 'missed medication'],
];

const THEMES: [RegExp, string][] = [
  [/about me|looking at me|watch|staring|laugh/, 'feeling watched or talked about'],
  [/my name|calling me/, 'hearing my name'],
  [/telling me to|told me to|ordering me|commanding|orders me/, 'commanding voice'],
  [/comment|criticis|telling me/, 'commenting voice'],
  [/\bwork\b|office|boss/, 'work'],
  [/sister|brother|\bmum\b|\bmom\b|\bdad\b|family/, 'family'],
  [/\bcalm\b|good day|okay day|nothing much/, 'calm day'],
  [/\bsaw\b|standing|shadow|figure/, 'seeing something unexpected'],
];

const NUMBER_WORDS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5 };

export function extractOnDevice(text: string): Extraction {
  const t = (text || '').toLowerCase();
  let type: JournalType;
  if (/thought (they|it was|that)|sure it was about me|about me|misread|took it the wrong way/.test(t)) type = 'misreading';
  else if (/\bsaw\b|\bseeing\b|standing|shadow|figure/.test(t)) type = 'vision';
  else if (/voice|heard|hearing|said my name|whisper/.test(t)) type = 'voice';
  else type = 'other';

  const theme = THEMES.find(([re]) => re.test(t))?.[1] ?? 'general reflection';
  const withoutLastNight = t.replace(/last night/g, '');
  const triggers = [
    ...new Set(TRIGGERS.filter(([re, name]) => re.test(name === 'night time' ? withoutLastNight : t)).map(([, n]) => n)),
  ].sort();
  const risk = RISK.test(t);

  let distress: number;
  const m = /\b([1-5]) out of (?:5|five)\b|\b(one|two|three|four|five) out of (?:5|five)\b/.exec(t);
  if (m) distress = m[1] ? Number(m[1]) : NUMBER_WORDS[m[2]];
  else if (risk) distress = 5;
  else if (/really bad|terrified|panick|scared|shaky|tense|awful|overwhelm/.test(t)) distress = 4;
  else if (/\bcalm\b|good day|\bokay\b|\bfine\b|nothing much/.test(t)) distress = t.includes('calm') ? 1 : 2;
  else distress = 3;

  return { type, theme, distress, triggers, risk_flag: risk };
}
