/**
 * Language rule (docs/ARCHITECTURE.md): no user-facing text may say or imply that an experience
 * "isn't real". Every string in src/strings.ts is checked (functions are called with sample
 * arguments), plus the raw text of every source file, so a stray string elsewhere fails too.
 *
 * This file keeps its OWN copy of the banned list on purpose: editing src/language.ts cannot
 * weaken this test.
 */
import * as fs from 'node:fs';
import * as path from 'node:path';

import { bannedPhrasesIn, safeModelText } from '../src/language';
import S from '../src/strings';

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
];

function violations(text: string): string[] {
  const lower = text.toLowerCase().replace(/[‘’`]/g, "'");
  return BANNED.filter((phrase) => {
    const haystack = phrase === 'diagnos' ? lower.split('does not diagnose').join('') : lower;
    return haystack.includes(phrase);
  });
}

const SAMPLE_ARGS: unknown[][] = [[], [3], ['Sam'], [3, 3], ['Sam', 'Sam'], ['Sam', 3], [3, 'Sam'], [0], [1], [null], ['Sam', null]];

/** Every string reachable from `value`, with a readable path for failures. */
function collect(value: unknown, at: string, out: { at: string; text: string }[]): void {
  if (typeof value === 'string') out.push({ at, text: value });
  else if (typeof value === 'function') {
    for (const args of SAMPLE_ARGS) {
      try {
        collect((value as (...a: unknown[]) => unknown)(...args), `${at}(${args.map(String).join(', ')})`, out);
      } catch {
        // a sample argument of the wrong type; other samples cover it
      }
    }
  } else if (Array.isArray(value)) value.forEach((v, i) => collect(v, `${at}[${i}]`, out));
  else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) collect(v, `${at}.${k}`, out);
  }
}

const MOBILE_ROOT = path.join(__dirname, '..');

function sourceFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === 'node_modules' ? [] : sourceFiles(full);
    return /\.(tsx?|js)$/.test(entry.name) ? [full] : [];
  });
}

describe('language rule', () => {
  const all: { at: string; text: string }[] = [];
  collect(S, 'S', all);

  test('collects the whole strings file (sanity check)', () => {
    expect(all.length).toBeGreaterThan(300);
  });

  test('no banned phrase in any user-facing string', () => {
    const bad = all.filter((s) => violations(s.text).length > 0).map((s) => `${s.at}: ${s.text}`);
    expect(bad).toEqual([]);
  });

  test('no banned phrase anywhere in src/strings.ts, comments included', () => {
    const text = fs.readFileSync(path.join(MOBILE_ROOT, 'src', 'strings.ts'), 'utf8');
    expect(violations(text)).toEqual([]);
  });

  test('no banned phrase in any other app source file or the app config', () => {
    const files = [
      ...sourceFiles(path.join(MOBILE_ROOT, 'src')),
      ...sourceFiles(path.join(MOBILE_ROOT, 'modules')),
      path.join(MOBILE_ROOT, 'app.config.ts'),
    ].filter((f) => !f.endsWith(path.join('src', 'language.ts')));
    expect(files.length).toBeGreaterThan(40);
    const bad = files.flatMap((f) => violations(fs.readFileSync(f, 'utf8')).map((p) => `${path.relative(MOBILE_ROOT, f)}: ${p}`));
    expect(bad).toEqual([]);
  });

  test('"does not diagnose" is the only allowed use of that word', () => {
    expect(violations('Vera does not diagnose anything.')).toEqual([]);
    expect(violations('Vera can diagnose')).toEqual(['diagnos']);
  });

  test('the runtime guard knows every banned phrase', () => {
    for (const phrase of BANNED) {
      expect(bannedPhrasesIn(`Some text with ${phrase} in it`)).toContain(phrase);
      expect(safeModelText(`Model said: ${phrase.toUpperCase()}`)).toBeNull();
    }
    expect(bannedPhrasesIn('It wasn’t real')).toContain("wasn't real");
    expect(safeModelText('Said to someone else, about lunch.')).toBe('Said to someone else, about lunch.');
    expect(bannedPhrasesIn('This app does not diagnose.')).toEqual([]);
  });
});
