/** The results screen shows exact words, says "unclear" when the model is unclear, and marks "not sure". */
import { render, screen } from '@testing-library/react-native';

import type { AnalyzeResponse } from '../src/api/types';
import { ResultsView } from '../src/checkin/ResultsView';
import S from '../src/strings';

const unclear: AnalyzeResponse = {
  audio: { speech_detected: true, transcript: 'Did you see that?', source_label: 'person_nearby', own_voice: false, confidence: 0.55 },
  context: { neutral_reading: 'The words could fit more than one meaning.', directed_at_user: null, threat: 'unclear', confidence: 0.4 },
  vision: { description: 'A dim room.', objects: ['chair'], confidence: 0.35, models_agree: false },
};

test('unclear stays unclear, exact words are quoted, and low confidence shows "not sure"', async () => {
  await render(<ResultsView analysis={unclear} cameraSkipped={false} />);
  expect(screen.getByTestId('result-transcript')).toHaveTextContent(S.checkin.quote('Did you see that?'));
  expect(screen.getByText(S.checkin.threatUnclear)).toBeTruthy();
  expect(screen.queryByText(S.checkin.threatNone)).toBeNull();
  expect(screen.getAllByText(S.checkin.notSure).length).toBeGreaterThanOrEqual(3);
  expect(screen.getByText(S.checkin.directedUnknown)).toBeTruthy();
});

test('no speech: says the mic did not pick up speech, and shows no context card', async () => {
  const quiet: AnalyzeResponse = {
    audio: { speech_detected: false, transcript: null, source_label: null, own_voice: null, confidence: 0.93 },
    context: null,
    vision: { description: 'A kitchen table.', objects: ['mug'], confidence: 0.9, models_agree: true },
  };
  await render(<ResultsView analysis={quiet} cameraSkipped={false} />);
  expect(screen.getByText(S.checkin.speechNo)).toBeTruthy();
  expect(screen.queryByTestId('result-context')).toBeNull();
  expect(screen.queryByText(S.checkin.notSure)).toBeNull();
});
