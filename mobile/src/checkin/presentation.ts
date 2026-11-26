/**
 * Pure helpers for the check-in screens: the "not sure" rule, the body saved with
 * POST /checkins, what may be spoken in earbuds, and the 5-4-3-2-1 grounding steps.
 */
import type { AnalyzeResponse, CheckInBody, CheckInSource, VisionResult } from '../api/types';
import { CONFIDENCE_NOT_SURE } from '../config';
import { followsLanguageRule } from '../language';
import { S } from '../strings';

/** docs/ARCHITECTURE.md: UIs show a visible "not sure" state below 0.6 (and when models disagree). */
export function isNotSure(confidence: number | null | undefined, modelsAgree?: boolean | null): boolean {
  if (modelsAgree === false) return true;
  return typeof confidence !== 'number' || confidence < CONFIDENCE_NOT_SURE;
}

export function anyNotSure(a: AnalyzeResponse): boolean {
  return (
    isNotSure(a.audio.confidence) ||
    (a.context !== null && isNotSure(a.context.confidence)) ||
    (a.vision !== null && isNotSure(a.vision.confidence, a.vision.models_agree))
  );
}

export function buildCheckinBody(
  a: AnalyzeResponse,
  opts: {
    startedAt: Date;
    source: CheckInSource;
    distressBefore: number | null;
    transcriptCiphertext?: string | null;
    keyVersion?: number | null;
  },
): CheckInBody {
  const speech = a.audio.speech_detected;
  return {
    started_at: opts.startedAt.toISOString(),
    source: opts.source,
    distress_before: opts.distressBefore,
    distress_after: null,
    speech_detected: speech,
    source_label: speech ? a.audio.source_label : null,
    own_voice: speech ? a.audio.own_voice : null,
    threat: a.context?.threat ?? null,
    directed_at_user: a.context?.directed_at_user ?? null,
    audio_confidence: a.audio.confidence,
    vision_confidence: a.vision?.confidence ?? null,
    vision_models_agree: a.vision?.models_agree ?? null,
    grounding_completed: false,
    transcript_ciphertext: opts.transcriptCiphertext ?? null,
    key_version: opts.transcriptCiphertext ? (opts.keyVersion ?? null) : null,
  };
}

/** A short, calm summary for the earbuds. It never reads out the words that were heard. */
export function spokenSummary(a: AnalyzeResponse): string {
  const parts: string[] = [a.audio.speech_detected ? S.checkin.spoken.speechYes : S.checkin.spoken.speechNo];
  if (anyNotSure(a)) parts.push(S.checkin.spoken.notSure);
  parts.push(S.checkin.spoken.grounding);
  return parts.join(' ');
}

export function parseSource(value: unknown): CheckInSource {
  return value === 'badge' || value === 'simulator' ? value : 'app';
}

// ---- grounding --------------------------------------------------------------------------------

export type GroundingSense = 'see' | 'touch' | 'hear' | 'smell' | 'taste';

export type GroundingPrompt = { text: string; fromCamera: boolean };

export type GroundingStep = {
  sense: GroundingSense;
  title: string;
  /** How many things to notice (5, 4, 3, 2, 1). */
  count: number;
  prompts: GroundingPrompt[];
  /** The camera reading was "not sure", so its objects are offered as "may have noticed". */
  cameraUnsure: boolean;
};

/** Objects that are not grounding anchors (people) or that read badly in a prompt. */
const SKIP_OBJECTS = /\b(people|person|persons|man|men|woman|women|child|children|kid|kids|crowd|someone|face|faces|baby)\b/i;

export function groundingObjects(vision: VisionResult | null): string[] {
  if (!vision) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of vision.objects) {
    const thing = raw.trim().toLowerCase();
    if (!thing || thing.length > 40 || SKIP_OBJECTS.test(thing) || !followsLanguageRule(thing) || seen.has(thing)) continue;
    seen.add(thing);
    out.push(thing);
  }
  return out;
}

function fill(fromCamera: string[], generic: readonly string[], count: number): GroundingPrompt[] {
  const out: GroundingPrompt[] = fromCamera.slice(0, count).map((text) => ({ text, fromCamera: true }));
  for (const text of generic) {
    if (out.length >= count) break;
    out.push({ text, fromCamera: false });
  }
  return out;
}

/** 5 things to see, 4 to feel, 3 to hear, 2 to smell, 1 to taste; camera objects first. */
export function buildGroundingSteps(vision: VisionResult | null): GroundingStep[] {
  const objects = groundingObjects(vision);
  const unsure = vision ? isNotSure(vision.confidence, vision.models_agree) : false;
  const seeObjects = objects.slice(0, 5).map((o) => S.grounding.seeObject(o));
  const touchObjects = objects.slice(5, 9).map((o) => S.grounding.touchObject(o));
  const generic = (sense: GroundingSense, title: string, count: number, prompts: readonly string[]): GroundingStep => ({
    sense,
    title,
    count,
    prompts: fill([], prompts, count),
    cameraUnsure: false,
  });
  return [
    { sense: 'see', title: S.grounding.stepSee, count: 5, prompts: fill(seeObjects, S.grounding.genericSee, 5), cameraUnsure: unsure },
    { sense: 'touch', title: S.grounding.stepTouch, count: 4, prompts: fill(touchObjects, S.grounding.genericTouch, 4), cameraUnsure: unsure },
    generic('hear', S.grounding.stepHear, 3, S.grounding.genericHear),
    generic('smell', S.grounding.stepSmell, 2, S.grounding.genericSmell),
    generic('taste', S.grounding.stepTaste, 1, S.grounding.genericTaste),
  ];
}
