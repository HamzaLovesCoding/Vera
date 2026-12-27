import type { VisionResult } from '../api/types';
import { S } from '../copy/strings';
import { Body, Card, Pill, Spinner } from './components';
import { LOW_CONFIDENCE } from './SoundResult';

export type VisionState = { kind: 'none' } | { kind: 'checking' } | { kind: 'done'; vision: VisionResult | null };

export function VisionResults({ state, detail }: { state: VisionState; detail?: string }) {
  if (state.kind === 'none') return null;
  if (state.kind === 'checking')
    return (
      <Card icon="eye-outline" title={S.checkin.visionHeading}>
        <Spinner label={S.checkin.checking} />
      </Card>
    );
  const v = state.vision;
  if (!v)
    return (
      <Card tone="sand" icon="eye-outline" title={S.checkin.visionHeading}>
        <Body>{S.checkin.visionUnavailable}</Body>
      </Card>
    );
  const unsure = v.confidence < LOW_CONFIDENCE || !v.models_agree;
  return (
    <Card tone={unsure ? 'sand' : 'surface'} icon="eye-outline" title={S.checkin.visionHeading}>
      {unsure ? (
        <>
          <Pill label={S.checkin.visionUnsure} />
          <Body muted>{S.checkin.visionUnsureDetail}</Body>
        </>
      ) : null}
      <Body>{v.description}</Body>
      {v.objects.length ? (
        <Body muted>{`${S.checkin.visionSeen}: ${v.objects.map((o) => o.label).join(', ')}`}</Body>
      ) : null}
      {detail ? <Body muted>{detail}</Body> : null}
    </Card>
  );
}
