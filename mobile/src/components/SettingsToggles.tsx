/**
 * The patient's choices, shared by the setup screen and Settings. Server settings
 * (PATCH /me/settings) plus the phone-only rolling audio buffer.
 */
import { useState } from 'react';
import { View } from 'react-native';

import { useAudioCapture } from '../services/audio/AudioCaptureProvider';
import { useDevice } from '../state/device';
import { useSession } from '../state/session';
import { S } from '../strings';
import { space } from '../theme';
import { Notice } from './Banners';
import { ConfirmDialog } from './ConfirmDialog';
import { ToggleRow } from './ToggleRow';

export function SettingsToggles({ section }: { section: 'checkins' | 'privacy' | 'all' }) {
  const { settings, updateSettings } = useSession();
  const { prefs, setPrefs } = useDevice();
  const audio = useAudioCapture();
  const [error, setError] = useState<string | null>(null);
  const [askEarbuds, setAskEarbuds] = useState(false);
  if (!settings) return null;

  const set = (patch: Parameters<typeof updateSettings>[0]) => {
    setError(null);
    updateSettings(patch).catch(() => setError(S.settings.saveFailed));
  };

  const toggleRolling = async (on: boolean) => {
    setError(null);
    if (!on) return setPrefs({ rollingAudio: false });
    const ok = audio.permission === 'granted' || (await audio.requestPermission());
    if (ok) setPrefs({ rollingAudio: true });
    else setError(S.settings.rollingAudioNoMic);
  };

  const checkins = section === 'checkins' || section === 'all';
  const privacy = section === 'privacy' || section === 'all';

  return (
    <View style={{ gap: space.sm }}>
      {checkins ? (
        <>
          <ToggleRow
            testID="toggle-earbuds"
            label={S.settings.earbuds}
            help={S.settings.earbudsHelp}
            value={settings.earbud_audio}
            onChange={(on) => {
              set({ earbud_audio: on });
              if (on) setAskEarbuds(true);
              else setPrefs({ speakWhenRouteUnknown: false });
            }}
          />
          <ToggleRow testID="toggle-haptics" label={S.settings.haptics} help={S.settings.hapticsHelp} value={settings.haptics} onChange={(on) => set({ haptics: on })} />
          {audio.micSupported ? (
            <ToggleRow testID="toggle-rolling" label={S.settings.rollingAudio} help={S.settings.rollingAudioHelp} value={prefs.rollingAudio} onChange={(on) => void toggleRolling(on)} />
          ) : null}
        </>
      ) : null}
      {privacy ? (
        <>
          <ToggleRow
            testID="toggle-transcripts"
            label={S.settings.saveTranscripts}
            help={S.settings.saveTranscriptsHelp}
            value={settings.save_context_transcripts}
            onChange={(on) => set({ save_context_transcripts: on })}
          />
          <ToggleRow testID="toggle-analysis" label={S.settings.analysis} help={S.settings.analysisHelp} value={settings.analysis_enabled} onChange={(on) => set({ analysis_enabled: on })} />
        </>
      ) : null}
      {error ? <Notice text={error} tone="notSure" /> : null}
      <ConfirmDialog
        visible={askEarbuds}
        title={S.settings.earbudsConfirmTitle}
        body={S.settings.earbudsConfirmBody}
        onDismiss={() => setAskEarbuds(false)}
        actions={[
          {
            label: S.settings.earbudsOnlyDetected,
            variant: 'primary',
            testID: 'earbuds-only',
            onPress: () => {
              setPrefs({ speakWhenRouteUnknown: false });
              setAskEarbuds(false);
            },
          },
          {
            label: S.settings.earbudsAlways,
            testID: 'earbuds-always',
            onPress: () => {
              setPrefs({ speakWhenRouteUnknown: true });
              setAskEarbuds(false);
            },
          },
        ]}
      />
    </View>
  );
}
