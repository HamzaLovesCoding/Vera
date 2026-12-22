import { router } from 'expo-router';

import { snapshotRolling, useAudio } from '../capture/audioBuffer';
import { vibrate } from '../feedback/haptics';
import { usePrefs } from '../store/prefs';
import { badgeMediaAvailable, type BadgeMedia, fetchBadgeMedia } from './badgeMedia';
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

/**
 * When a badge is connected, its own 15 s of sound (and, if the user turned it on, one photo) are
 * requested at the instant of the press too. The phone's snapshot stays as the fallback.
 */
let pressBadge: Promise<BadgeMedia | null> | null = null;

export function takePressBadgeMedia(): Promise<BadgeMedia | null> | null {
  const p = pressBadge;
  pressBadge = null;
  return p;
}

export function clearPressMedia() {
  pressSnapshot = null;
  pressBadge = null;
}

export function handleGesture(g: BadgeGesture, currentPath: string) {
  switch (g) {
    case 'single':
      if (currentPath === '/checkin' || useAudio.getState().captureActive) return;
      pressSnapshot = snapshotRolling();
      pressBadge = badgeMediaAvailable() ? fetchBadgeMedia(usePrefs.getState().badgePhoto) : null;
      void vibrate('press');
      router.push('/checkin');
      return;
    case 'long':
      if (currentPath === '/quicklog' || useAudio.getState().captureActive) return;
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
