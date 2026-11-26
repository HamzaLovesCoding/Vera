/** The calm results card stack: Sound, Context check, Camera. Reports what the sensors detected. */
import { StyleSheet, View } from 'react-native';

import type { AnalyzeResponse } from '../api/types';
import { AppText } from '../components/AppText';
import { NotSureBadge } from '../components/Banners';
import { Card } from '../components/Card';
import { safeModelText } from '../language';
import { S } from '../strings';
import { colors, radius, space } from '../theme';
import { percent } from '../util/format';
import { isNotSure } from './presentation';

type Props = {
  analysis: AnalyzeResponse;
  /** No camera access (or no frame came back) for this check-in. */
  cameraSkipped: boolean;
};

export function ResultsView({ analysis, cameraSkipped }: Props) {
  const { audio } = analysis;
  const audioUnsure = isNotSure(audio.confidence);

  return (
    <View style={styles.stack}>
      <Card title={S.checkin.soundHeading} tone={audioUnsure ? 'notSure' : 'default'} testID="result-sound">
        {audioUnsure ? <NotSureBadge reason={S.checkin.notSureAudio} /> : null}
        {!audio.speech_detected ? (
          <AppText variant="body">{S.checkin.speechNo}</AppText>
        ) : (
          <>
            <AppText variant="body">{S.checkin.speechYes}</AppText>
            {audio.transcript ? (
              <View style={styles.quote} accessible accessibilityLabel={`${S.checkin.exactWords}: ${audio.transcript}`}>
                <AppText variant="label">{S.checkin.exactWords}</AppText>
                <AppText variant="heading" testID="result-transcript">
                  {S.checkin.quote(audio.transcript)}
                </AppText>
              </View>
            ) : (
              <AppText variant="body">{S.checkin.wordsUnclear}</AppText>
            )}
            <AppText variant="label">{S.checkin.sourceHeading}</AppText>
            <AppText variant="body">{S.checkin.sources[audio.source_label ?? 'unknown'] ?? S.checkin.sources.unknown}</AppText>
            <AppText variant="body">
              {audio.own_voice === true ? S.checkin.ownVoiceYes : audio.own_voice === false ? S.checkin.ownVoiceNo : S.checkin.ownVoiceUnknown}
            </AppText>
          </>
        )}
        <AppText variant="muted">{S.checkin.confidence(percent(audio.confidence))}</AppText>
      </Card>

      {audio.speech_detected ? <ContextCard analysis={analysis} /> : null}

      <VisionCard analysis={analysis} cameraSkipped={cameraSkipped} />
    </View>
  );
}

function ContextCard({ analysis }: { analysis: AnalyzeResponse }) {
  const { audio, context } = analysis;
  if (!context) {
    return (
      <Card title={S.checkin.contextHeading} tone="soft" testID="result-context">
        <AppText variant="body">{audio.own_voice ? S.checkin.contextOwnVoice : S.checkin.contextMissing}</AppText>
      </Card>
    );
  }
  const unsure = isNotSure(context.confidence);
  const reading = safeModelText(context.neutral_reading);
  const threatText =
    context.threat === 'none' ? S.checkin.threatNone : context.threat === 'unclear' ? S.checkin.threatUnclear : S.checkin.threatPossible;
  return (
    <Card title={S.checkin.contextHeading} tone={unsure || context.threat === 'unclear' ? 'notSure' : 'default'} testID="result-context">
      {unsure ? <NotSureBadge reason={S.checkin.notSureContext} /> : null}
      <AppText variant="body">{reading ?? S.checkin.hiddenText}</AppText>
      <AppText variant="body">
        {context.directed_at_user === true
          ? S.checkin.directedYes
          : context.directed_at_user === false
            ? S.checkin.directedNo
            : S.checkin.directedUnknown}
      </AppText>
      <AppText variant="body" bold testID="result-threat">
        {threatText}
      </AppText>
      <AppText variant="muted">{S.checkin.confidence(percent(context.confidence))}</AppText>
    </Card>
  );
}

function VisionCard({ analysis, cameraSkipped }: { analysis: AnalyzeResponse; cameraSkipped: boolean }) {
  const { vision } = analysis;
  if (!vision) {
    return (
      <Card title={S.checkin.visionHeading} tone="soft" testID="result-vision">
        <AppText variant="body">{cameraSkipped ? S.checkin.visionSkipped : S.checkin.visionMissing}</AppText>
      </Card>
    );
  }
  const unsure = isNotSure(vision.confidence, vision.models_agree);
  const description = safeModelText(vision.description);
  const reason = !vision.models_agree ? S.checkin.modelsDisagree : S.checkin.notSureVision;
  return (
    <Card title={S.checkin.visionHeading} tone={unsure ? 'notSure' : 'default'} testID="result-vision">
      {unsure ? <NotSureBadge reason={reason} /> : null}
      <AppText variant="body">{description ?? S.checkin.hiddenText}</AppText>
      <AppText variant="label">{S.checkin.visionObjects}</AppText>
      {vision.objects.length === 0 ? (
        <AppText variant="body">{S.checkin.visionNoObjects}</AppText>
      ) : (
        <View style={styles.chips}>
          {vision.objects.map((o, i) => (
            <View key={`${o}-${i}`} style={styles.chip}>
              <AppText variant="small">{o}</AppText>
            </View>
          ))}
        </View>
      )}
      <AppText variant="muted">{S.checkin.confidence(percent(vision.confidence))}</AppText>
    </Card>
  );
}

const styles = StyleSheet.create({
  stack: { gap: space.md },
  quote: {
    borderLeftWidth: 4,
    borderLeftColor: colors.primary,
    backgroundColor: colors.surfaceAlt,
    borderRadius: radius.sm,
    padding: space.md,
    gap: space.xs,
  },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  chip: { backgroundColor: colors.surfaceAlt, borderRadius: radius.pill, paddingHorizontal: space.md, paddingVertical: 6, borderWidth: 1, borderColor: colors.border },
});
