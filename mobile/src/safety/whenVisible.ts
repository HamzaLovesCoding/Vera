import { AppState } from 'react-native';

const STALE_MS = 2 * 60_000;

/**
 * Runs now if Vera is on screen, otherwise as soon as it's opened. After two minutes the moment has passed,
 * so `onStale` runs instead. Returns a function that calls it off.
 */
export function whenVisible(run: () => void, onStale?: () => void): () => void {
  if (AppState.currentState === 'active') {
    run();
    return () => {};
  }
  const asked = Date.now();
  const sub = AppState.addEventListener('change', (s) => {
    if (s !== 'active') return;
    sub.remove();
    if (Date.now() - asked < STALE_MS) run();
    else onStale?.();
  });
  return () => sub.remove();
}
