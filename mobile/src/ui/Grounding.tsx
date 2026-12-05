import { useState } from 'react';
import { Text, View } from 'react-native';

import { S } from '../copy/strings';
import { Body, Button, Card, Heading } from './components';
import { colors, font, space, type } from './theme';

/**
 * 5-4-3-2-1 grounding, seeded with objects the camera picked up (when it was
 * confident about them) so the prompts point at real things in the room.
 */
export function Grounding({ objects, onDone }: { objects: string[]; onDone: () => void }) {
  const [step, setStep] = useState(-1);
  const steps = S.grounding.steps;
  const seen = objects.slice(0, 5);

  const hint = (i: number): string => {
    switch (i) {
      case 0:
        return seen.length ? S.grounding.suggestions(seen) : S.grounding.genericSee;
      case 1:
        return seen.length ? S.grounding.touchSuggestion(seen[seen.length > 1 ? 1 : 0]) : S.grounding.genericTouch;
      case 2:
        return S.grounding.genericHear;
      case 3:
        return S.grounding.genericSmell;
      default:
        return S.grounding.genericTaste;
    }
  };

  if (step === -1) {
    return (
      <Card tone="sage">
        <Heading>{S.grounding.title}</Heading>
        <Body>{S.grounding.intro}</Body>
        <Button label={S.next} onPress={() => setStep(0)} />
      </Card>
    );
  }
  if (step >= steps.length) {
    return (
      <Card tone="sage">
        <Body>{S.grounding.finished}</Body>
        <Button label={S.next} onPress={onDone} />
      </Card>
    );
  }
  const s = steps[step];
  return (
    <Card tone="sage" style={{ alignItems: 'stretch' }}>
      <View style={{ alignItems: 'center' }} accessible accessibilityLabel={`${s.n}`}>
        <Text style={{ fontSize: 80, fontFamily: font.display, color: colors.sageText }}>{s.n}</Text>
      </View>
      <Text style={{ fontSize: type.large, fontFamily: font.semibold, color: colors.text, textAlign: 'center' }}>{s.prompt}</Text>
      <Body muted style={{ textAlign: 'center', marginBottom: space.sm }}>
        {hint(step)}
      </Body>
      <Button label={S.next} onPress={() => setStep(step + 1)} />
    </Card>
  );
}
