/**
 * Small key-value store for secrets (session token, the identity secret key) and device settings.
 * iOS/Android: expo-secure-store (Keychain / Android Keystore), readable only after the phone is
 * unlocked and never synced to other devices. The web preview uses secureStore.web.ts instead.
 */
import * as SecureStore from 'expo-secure-store';

const OPTIONS: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
};

export async function getItem(key: string): Promise<string | null> {
  try {
    return await SecureStore.getItemAsync(key, OPTIONS);
  } catch {
    return null;
  }
}

export async function setItem(key: string, value: string): Promise<void> {
  await SecureStore.setItemAsync(key, value, OPTIONS);
}

export async function removeItem(key: string): Promise<void> {
  try {
    await SecureStore.deleteItemAsync(key, OPTIONS);
  } catch {
    // Already gone.
  }
}

export const storageKind = 'secure-store' as const;
