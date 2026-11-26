/** The native SMS compose sheet (the person presses Send themselves). */
import * as SMS from 'expo-sms';

export type ComposerResult = 'opened' | 'unavailable';

export async function smsAvailable(): Promise<boolean> {
  try {
    return await SMS.isAvailableAsync();
  } catch {
    return false;
  }
}

export async function openSmsComposer(to: string, body: string): Promise<ComposerResult> {
  if (!(await smsAvailable())) return 'unavailable';
  try {
    await SMS.sendSMSAsync([to], body);
    return 'opened';
  } catch {
    return 'unavailable';
  }
}
