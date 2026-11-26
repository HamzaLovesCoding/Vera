/** Guided 5-4-3-2-1 grounding, one sense at a time, built from what the camera noticed. */
import { useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import type { VisionResult } from '../api/types';
import { AppText } from '../components/AppText';
import { Button } from '../components/Button';
import { Card } from '../components/Card';
import { S } from '../strings';
import { colors, radius, space } from '../theme';
import { buildGroundingSteps } from './presentation';

type Props = { vision: VisionResult | null; onFinish: (completed: boolean) => void };

export function GroundingView({ vision, onFinish }: Props) {
  const steps = useMemo(() => buildGroundingSteps(vision), [vision]);
  const [index, setIndex] = useState(0);
  const step = steps[index];
  const last = index === steps.length - 1;
  const cameraPrompts = step.prompts.filter((p) => p.fromCamera);
  const otherPrompts = step.prompts.filter((p) => !p.fromCamera);

  return (
    <View style={styles.wrap} testID="grounding">
      <AppText variant="muted">{S.grounding.progress(index + 1, steps.length)}</AppText>
      <AppText variant="title" testID="grounding-step-title">
        {step.title}
      </AppText>
      {index === 0 ? <AppText variant="body">{S.grounding.intro}</AppText> : null}
      <Card tone="soft">
        {cameraPrompts.length > 0 ? (
          <>
            <AppText variant="label">{step.cameraUnsure ? S.grounding.cameraMaybe : S.grounding.cameraNoticed}</AppText>
            {cameraPrompts.map((p) => (
              <Prompt key={p.text} text={p.text} />
            ))}
          </>
        ) : null}
        {otherPrompts.map((p) => (
          <Prompt key={p.text} text={p.text} />
        ))}
      </Card>
      <Button
        testID="grounding-next"
        label={last ? S.grounding.finishExercise : S.grounding.nextStep}
        onPress={() => (last ? onFinish(true) : setIndex(index + 1))}
        large
      />
      <Button label={S.grounding.stop} variant="quiet" onPress={() => onFinish(false)} />
    </View>
  );
}

function Prompt({ text }: { text: string }) {
  return (
    <View style={styles.prompt}>
      <View style={styles.dot} />
      <AppText variant="body" style={styles.promptText}>
        {text}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: space.md },
  prompt: { flexDirection: 'row', alignItems: 'flex-start', gap: space.sm, paddingVertical: 4 },
  dot: { width: 12, height: 12, borderRadius: radius.pill, backgroundColor: colors.primary, marginTop: 8 },
  promptText: { flex: 1 },
});
