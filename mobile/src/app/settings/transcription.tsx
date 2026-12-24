import { useEffect } from 'react';
import { Alert } from 'react-native';

import { S } from '../../copy/strings';
import { deleteModel, downloadModel, refreshModelStatus, useTranscriber } from '../../journal/transcriber';
import { Body, Button, Card, Screen, Spinner } from '../../ui/components';

/** Speech to text on this phone: download or remove the Whisper model Quick log uses (see journal/transcriber.ts). */
export default function TranscriptionSettings() {
  const { status, progress } = useTranscriber();

  useEffect(refreshModelStatus, []);

  function remove() {
    Alert.alert(S.transcription.removeConfirm, '', [
      { text: S.cancel, style: 'cancel' },
      { text: S.transcription.remove, style: 'destructive', onPress: () => void deleteModel() },
    ]);
  }

  return (
    <Screen>
      <Body muted>{S.transcription.body}</Body>
      <Card>
        {status === 'checking' ? <Spinner /> : null}
        {status === 'downloading' ? <Spinner label={S.transcription.downloading(Math.round(progress * 100))} /> : null}
        {status === 'ready' ? <Body>{S.transcription.ready}</Body> : null}
        {status === 'missing' ? <Body>{S.transcription.missing}</Body> : null}
        {status === 'failed' ? <Body>{S.transcription.failed}</Body> : null}
      </Card>
      {status === 'missing' || status === 'failed' ? (
        <>
          <Body muted>{S.transcription.size}</Body>
          <Button icon="download-outline" label={S.transcription.download} onPress={() => void downloadModel()} />
        </>
      ) : null}
      {status === 'ready' ? <Button variant="secondary" label={S.transcription.remove} onPress={remove} /> : null}
    </Screen>
  );
}
