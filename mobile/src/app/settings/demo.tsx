import { useState } from 'react';

import { S } from '../../copy/strings';
import { usePrefs } from '../../store/prefs';
import { Body, Card, Choice, Field, Heading, Screen, ToggleRow } from '../../ui/components';

// Scenario names must match backend/ml_mocks.py.
const AUDIO = ['no_speech', 'tv', 'person_lunch', 'person_to_user', 'phone_speaker', 'next_room', 'own_voice', 'unclear', 'raised_voice'];
const VISION = ['living_room', 'kitchen', 'cafe_person', 'bedroom_dark', 'disagree'];
const REFLECTION = ['voice_outside', 'voice_inside', 'misreading', 'vision', 'calm', 'risk'];

const opts = (xs: string[]) => [{ value: '', label: S.demo.random }, ...xs.map((x) => ({ value: x, label: x }))];

export default function Demo() {
  const p = usePrefs();
  // Saved when editing ends, not per keystroke (each save is a Keychain write).
  const [badgeUrl, setBadgeUrl] = useState(p.pretendBadgeUrl ?? '');
  const [badgeToken, setBadgeToken] = useState(p.pretendBadgeToken);
  const [badgeKey, setBadgeKey] = useState(p.pretendBadgeKey);
  return (
    <Screen>
      <Body muted>{S.demo.body}</Body>
      <Heading>{S.demo.crisisSide}</Heading>
      <Choice
        value={p.crisisButtonSide}
        onChange={(v) => p.update({ crisisButtonSide: v as 'left' | 'right' })}
        options={[
          { value: 'left', label: S.demo.left },
          { value: 'right', label: S.demo.right },
        ]}
      />
      <Heading>{S.demo.audio}</Heading>
      <Choice value={p.mockAudio ?? ''} onChange={(v) => p.update({ mockAudio: v || null })} options={opts(AUDIO)} />
      <Heading>{S.demo.vision}</Heading>
      <Choice value={p.mockVision ?? ''} onChange={(v) => p.update({ mockVision: v || null })} options={opts(VISION)} />
      <Heading>{S.demo.reflection}</Heading>
      <Choice value={p.mockReflection ?? ''} onChange={(v) => p.update({ mockReflection: v || null })} options={opts(REFLECTION)} />
      <Card>
        <ToggleRow label={S.demo.shortCapture} value={p.shortCapture} onChange={(v) => p.update({ shortCapture: v })} />
        <ToggleRow label={S.demo.simulatedPhoto} value={p.simulatedPhoto} onChange={(v) => p.update({ simulatedPhoto: v })} />
      </Card>
      <Heading>{S.demo.pretendBadge}</Heading>
      <Body muted>{S.demo.pretendBadgeHint}</Body>
      <Field
        label={S.demo.pretendBadgeUrl}
        value={badgeUrl}
        onChangeText={setBadgeUrl}
        onEndEditing={() => p.update({ pretendBadgeUrl: badgeUrl.trim() || null })}
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="url"
      />
      <Field
        label={S.demo.pretendBadgeToken}
        value={badgeToken}
        onChangeText={setBadgeToken}
        onEndEditing={() => p.update({ pretendBadgeToken: badgeToken.trim() })}
        autoCapitalize="none"
        autoCorrect={false}
        secureTextEntry
        textContentType="oneTimeCode" // or iOS covers the field with a "Use Strong Password?" sheet
      />
      <Field
        label={S.demo.pretendBadgeKey}
        value={badgeKey}
        onChangeText={setBadgeKey}
        onEndEditing={() => p.update({ pretendBadgeKey: badgeKey.trim() })}
        autoCapitalize="none"
        autoCorrect={false}
        secureTextEntry
        textContentType="oneTimeCode" // or iOS covers the field with a "Use Strong Password?" sheet
      />
    </Screen>
  );
}
