import { router } from 'expo-router';

import { stayAwake } from '../../modules/vera-background';
import { snapshotRolling, useAudio } from '../capture/audioBuffer';
import { vibrate } from '../feedback/haptics';
import { alertRunning, pressDuringAlert } from '../safety/countdown';
import { whenVisible } from '../safety/whenVisible';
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

let cancelLater = () => {};

/** These need the screen, so a press with the phone locked opens them once it's unlocked. */
function openWhenVisible(path: '/checkin' | '/source', again = false) {
  cancelLater();
  cancelLater = whenVisible(() => (again ? router.replace(path) : router.push(path)), clearPressMedia);
}

function openAlert(path: '/safety/text' | '/safety/call', currentPath: string) {
  cancelLater();
  stayAwake();
  // A finished alert can still be on screen when the phone is in a pocket. Replacing it starts a new one.
  if (currentPath.startsWith('/safety')) router.replace(path);
  else router.push(path);
}

export function handleGesture(g: BadgeGesture, currentPath: string) {
  // During a countdown one tap cancels, but a triple tap always means 988.
  if (g !== 'triple' && pressDuringAlert()) return;
  switch (g) {
    case 'single':
      if (currentPath === '/checkin' || useAudio.getState().captureActive) return;
      pressSnapshot = snapshotRolling();
      pressBadge = badgeMediaAvailable() ? fetchBadgeMedia(usePrefs.getState().badgePhoto) : null;
      void vibrate('press');
      openWhenVisible('/checkin');
      return;
    case 'long':
      if (useAudio.getState().captureActive) return;
      pressSnapshot = snapshotRolling();
      // Sound only: this answers where a sound came from, so it doesn't wait for a photo.
      pressBadge = badgeMediaAvailable() ? fetchBadgeMedia(false) : null;
      void vibrate('press');
      // Holding again on that screen checks again, with the newest 15 seconds.
      openWhenVisible('/source', currentPath === '/source');
      return;
    case 'double':
      void vibrate('confirmDouble');
      openAlert('/safety/text', currentPath);
      return;
    case 'triple':
      if (currentPath === '/safety/call' && alertRunning()) return;
      void vibrate('confirmTriple');
      openAlert('/safety/call', currentPath);
      return;
  }
}
