/** Web preview: no camera. The check-in sends a generated demo picture instead (and says so). */
import { forwardRef, useImperativeHandle } from 'react';

import type { MediaFile } from '../api/client';
import { placeholderPng } from '../services/audio/placeholder';

export type CameraHandle = { capture: () => Promise<MediaFile | null> };

export type CameraAccess = { granted: boolean; canAskAgain: boolean; request: () => Promise<boolean> };

/**
 * The web preview never asks for the camera: it sends the demo picture instead. (expo-camera's
 * web permission check throws in browsers without navigator.permissions.)
 */
export function useCameraAccess(): CameraAccess {
  return { granted: false, canAskAgain: false, request: async () => false };
}

export const CheckinCamera = forwardRef<CameraHandle>(function CheckinCamera(_props, ref) {
  useImperativeHandle(ref, () => ({
    capture: async () => ({ data: placeholderPng(), filename: 'frame.png', contentType: 'image/png' }),
  }));
  return null;
});
