import { useEffect, useRef, useState } from 'react';

import { SAFETY_CANCEL_SECONDS } from '../config';
import { CancelWindow, type CancelWindowStatus } from './cancelWindow';

/** Starts a CancelWindow when `enabled` turns true; disposes it when the screen closes. */
export function useCancelWindow(enabled: boolean, onFire: () => void) {
  const fireRef = useRef(onFire);
  fireRef.current = onFire;
  const windowRef = useRef<CancelWindow | null>(null);
  const [remaining, setRemaining] = useState(SAFETY_CANCEL_SECONDS);
  const [status, setStatus] = useState<CancelWindowStatus>('idle');

  useEffect(() => {
    if (!enabled || windowRef.current) return;
    const w = new CancelWindow(
      () => {
        setStatus('fired');
        fireRef.current();
      },
      (left) => setRemaining(left),
    );
    windowRef.current = w;
    w.start();
    setStatus('counting');
  }, [enabled]);

  useEffect(() => () => windowRef.current?.dispose(), []);

  const cancel = () => {
    const stopped = windowRef.current?.cancel() ?? false;
    if (stopped) setStatus('cancelled');
    return stopped;
  };

  return { remaining, status, cancel };
}
