/** Check-in results: "not sure" rule, what is saved, what may be spoken, 5-4-3-2-1 grounding. */
import type { AnalyzeResponse, VisionResult } from '../src/api/types';
import {
  anyNotSure,
  buildCheckinBody,
  buildGroundingSteps,
  groundingObjects,
  isNotSure,
  parseSource,
  spokenSummary,
} from '../src/checkin/presentation';
import { decideSpeech } from '../src/services/speech';

const vision = (objects: string[], confidence = 0.9, models_agree = true): VisionResult => ({
  description: 'A desk by a window.',
  objects,
  confidence,
  models_agree,
});

const tvResult: AnalyzeResponse = {
  audio: { speech_detected: true, transcript: 'And now the weather.', source_label: 'tv', own_voice: false, confidence: 0.91 },
  context: { neutral_reading: 'A weather report, said to a general audience.', directed_at_user: false, threat: 'none', confidence: 0.88 },
  vision: vision(['television', 'sofa', 'lamp']),
};

describe('"not sure" state', () => {
  test('below 0.6 or models disagree', () => {
    expect(isNotSure(0.59)).toBe(true);
    expect(isNotSure(0.6)).toBe(false);
    expect(isNotSure(0.95, false)).toBe(true);
    expect(isNotSure(0.95, true)).toBe(false);
    expect(isNotSure(null)).toBe(true);
  });

  test('anyNotSure looks at all three readings', () => {
    expect(anyNotSure(tvResult)).toBe(false);
    expect(anyNotSure({ ...tvResult, vision: vision(['lamp'], 0.4) })).toBe(true);
    expect(anyNotSure({ ...tvResult, vision: vision(['lamp'], 0.9, false) })).toBe(true);
    expect(anyNotSure({ ...tvResult, context: { ...tvResult.context!, threat: 'unclear', confidence: 0.3 } })).toBe(true);
  });
});

describe('saved check-in body', () => {
  test('structured fields only; no transcript unless encrypted', () => {
    const body = buildCheckinBody(tvResult, { startedAt: new Date('2026-11-20T10:00:00Z'), source: 'badge', distressBefore: 4 });
    expect(body).toMatchObject({
      started_at: '2026-11-20T10:00:00.000Z',
      source: 'badge',
      distress_before: 4,
      distress_after: null,
      speech_detected: true,
      source_label: 'tv',
      threat: 'none',
      vision_models_agree: true,
      transcript_ciphertext: null,
      key_version: null,
    });
    expect(JSON.stringify(body)).not.toContain('weather');
  });

  test('with an encrypted transcript the key version goes along', () => {
    const body = buildCheckinBody(tvResult, {
      startedAt: new Date(),
      source: 'app',
      distressBefore: null,
      transcriptCiphertext: 'v1:abc',
      keyVersion: 2,
    });
    expect(body.transcript_ciphertext).toBe('v1:abc');
    expect(body.key_version).toBe(2);
  });

  test('no speech: no source label or own-voice guess is stored', () => {
    const quiet: AnalyzeResponse = { audio: { speech_detected: false, transcript: null, source_label: 'tv', own_voice: true, confidence: 0.9 }, context: null, vision: null };
    const body = buildCheckinBody(quiet, { startedAt: new Date(), source: 'simulator', distressBefore: null });
    expect(body).toMatchObject({ source_label: null, own_voice: null, threat: null, vision_confidence: null });
  });

  test('unknown sources count as "app"', () => {
    expect(parseSource('badge')).toBe('badge');
    expect(parseSource('simulator')).toBe('simulator');
    expect(parseSource('anything')).toBe('app');
    expect(parseSource(undefined)).toBe('app');
  });
});

describe('earbuds', () => {
  test('the spoken summary never reads out the words that were heard', () => {
    expect(spokenSummary(tvResult)).not.toContain('weather');
  });

  test('speaks only on a private route, or after an explicit choice', () => {
    const base = { earbudSetting: true, speakWhenRouteUnknown: false };
    expect(decideSpeech({ ...base, route: { isPrivate: true } })).toBe('speak');
    expect(decideSpeech({ ...base, route: { isPrivate: false } })).toBe('quiet-no-earbuds');
    expect(decideSpeech({ ...base, route: null })).toBe('quiet-no-earbuds');
    expect(decideSpeech({ ...base, route: null, speakWhenRouteUnknown: true })).toBe('speak');
    expect(decideSpeech({ earbudSetting: false, speakWhenRouteUnknown: true, route: { isPrivate: true } })).toBe('quiet-disabled');
    // pressing "Read aloud" still never uses the loudspeaker when the route is known to be public
    expect(decideSpeech({ earbudSetting: false, speakWhenRouteUnknown: false, route: { isPrivate: false }, explicitRequest: true })).toBe('quiet-no-earbuds');
    expect(decideSpeech({ earbudSetting: false, speakWhenRouteUnknown: false, route: null, explicitRequest: true })).toBe('speak');
  });
});

describe('5-4-3-2-1 grounding', () => {
  test('uses camera objects first, skips people and repeats', () => {
    expect(groundingObjects(vision(['Lamp', 'lamp', 'person', 'two people', 'mug', ' ', 'window']))).toEqual(['lamp', 'mug', 'window']);
  });

  test('always 5, 4, 3, 2, 1 prompts, filled with gentle generic prompts', () => {
    const steps = buildGroundingSteps(vision(['lamp', 'mug']));
    expect(steps.map((s) => s.count)).toEqual([5, 4, 3, 2, 1]);
    expect(steps.map((s) => s.prompts.length)).toEqual([5, 4, 3, 2, 1]);
    expect(steps.map((s) => s.sense)).toEqual(['see', 'touch', 'hear', 'smell', 'taste']);
    expect(steps[0].prompts.filter((p) => p.fromCamera).map((p) => p.text)).toEqual([
      expect.stringContaining('lamp'),
      expect.stringContaining('mug'),
    ]);
    expect(steps[1].prompts.every((p) => !p.fromCamera)).toBe(true);
  });

  test('objects 6-9 become things to touch', () => {
    const steps = buildGroundingSteps(vision(['a', 'b', 'c', 'd', 'e', 'cushion', 'blanket']));
    expect(steps[1].prompts.filter((p) => p.fromCamera)).toHaveLength(2);
    expect(steps[1].prompts[0].text).toContain('cushion');
  });

  test('no camera: generic prompts only; a "not sure" camera is marked', () => {
    expect(buildGroundingSteps(null).every((s) => s.prompts.every((p) => !p.fromCamera))).toBe(true);
    expect(buildGroundingSteps(vision(['lamp'], 0.3))[0].cameraUnsure).toBe(true);
    expect(buildGroundingSteps(vision(['lamp'], 0.9))[0].cameraUnsure).toBe(false);
  });
});
