import { requireOptionalNativeModule } from 'expo';

// Null on Android, and on an iPhone build made before this module existed.
const native = requireOptionalNativeModule<{ stayAwake(): Promise<void> }>('VeraBackground');

/**
 * A badge press wakes a locked iPhone for only about 10 seconds. This asks iOS for longer (it usually allows
 * about 30), so the countdown and the text can finish. Harmless while Vera is on screen.
 */
export function stayAwake() {
  void native?.stayAwake().catch(() => {});
}
