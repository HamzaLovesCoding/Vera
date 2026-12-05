import { router } from 'expo-router';

import { snapshotRolling } from '../capture/audioBuffer';
import { vibrate } from '../feedback/haptics';
import type { BadgeGesture } from './events';

/**
 * Audio from the rolling buffer is grabbed at the instant of the press, so a
 * check-in reports on the 15 seconds *before* the user pressed, not after.
 */
let pressSnapshot: Uint8Array | null = null;

export function takePressSnapshot(): Uint8Array | null {
  const s = pressSnapshot;
  pressSnapshot = null;
  return s;
}

export function handleGesture(g: BadgeGesture, currentPath: string) {
  switch (g) {
    case 'single':
      if (currentPath === '/checkin') return;
      pressSnapshot = snapshotRolling();
      void vibrate('press');
      router.push('/checkin');
      return;
    case 'long':
      if (currentPath === '/quicklog') return;
      void vibrate('press');
      router.push('/quicklog');
      return;
    case 'double':
      if (currentPath.startsWith('/safety')) return;
      void vibrate('confirmDouble');
      router.push('/safety/text');
      return;
    case 'triple':
      if (currentPath === '/safety/call') return;
      void vibrate('confirmTriple');
      router.push('/safety/call');
      return;
  }
}
