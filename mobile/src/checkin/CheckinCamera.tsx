/**
 * One camera frame for the check-in. expo-camera always writes the photo to the app's private
 * cache folder (there is no in-memory capture API), so the file is read and deleted straight
 * away, before anything is uploaded; only the in-memory bytes go to the server. See
 * docs/DECISIONS.md ("## Mobile").
 */
import { CameraView, useCameraPermissions } from 'expo-camera';
import { File as FsFile } from 'expo-file-system';
import { forwardRef, useImperativeHandle, useRef } from 'react';
import { StyleSheet } from 'react-native';

import type { MediaFile } from '../api/client';
import { S } from '../strings';
import { radius } from '../theme';
import { base64ToBytes } from '../util/base64';

export type CameraHandle = { capture: () => Promise<MediaFile | null> };

export type CameraAccess = { granted: boolean; canAskAgain: boolean; request: () => Promise<boolean> };

/** Camera permission for the check-in (the web file returns "no camera" without asking). */
export function useCameraAccess(): CameraAccess {
  const [permission, requestPermission] = useCameraPermissions();
  return {
    granted: permission?.granted ?? false,
    canAskAgain: permission?.canAskAgain !== false,
    request: async () => (await requestPermission()).granted,
  };
}

function deleteTempFile(uri: string | undefined): void {
  if (!uri || !uri.startsWith('file:')) return;
  try {
    const file = new FsFile(uri);
    if (file.exists) file.delete();
  } catch {
    // The OS clears the cache folder too; nothing else can be done here.
  }
}

export const CheckinCamera = forwardRef<CameraHandle>(function CheckinCamera(_props, ref) {
  const camera = useRef<CameraView>(null);
  const ready = useRef(false);
  const waiters = useRef<(() => void)[]>([]);

  const whenReady = (timeoutMs: number) =>
    new Promise<boolean>((resolve) => {
      if (ready.current) return resolve(true);
      const timer = setTimeout(() => resolve(false), timeoutMs);
      waiters.current.push(() => {
        clearTimeout(timer);
        resolve(true);
      });
    });

  useImperativeHandle(ref, () => ({
    capture: async () => {
      if (!(await whenReady(5000)) || !camera.current) return null;
      let uri: string | undefined;
      try {
        const pic = await camera.current.takePictureAsync({ base64: true, quality: 0.5, exif: false, shutterSound: false });
        uri = pic?.uri;
        if (!pic?.base64) return null;
        return { data: base64ToBytes(pic.base64), filename: 'frame.jpg', contentType: 'image/jpeg' };
      } catch {
        return null;
      } finally {
        deleteTempFile(uri);
      }
    },
  }));

  return (
    <CameraView
      ref={camera}
      style={styles.preview}
      facing="back"
      animateShutter={false}
      mute
      accessibilityLabel={S.checkin.cameraPreviewA11y}
      onCameraReady={() => {
        ready.current = true;
        for (const w of waiters.current.splice(0)) w();
      }}
    />
  );
});

const styles = StyleSheet.create({
  preview: { height: 180, borderRadius: radius.md, overflow: 'hidden' },
});
