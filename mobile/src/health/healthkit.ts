/**
 * Apple Health on Android and web: not available. (iOS uses healthkit.ios.ts.)
 * TODO: Android Health Connect could implement the same HealthSource interface.
 */
import { Platform } from 'react-native';
import type { HealthSource } from './types';

export const healthSource: HealthSource = {
  availability: () => (Platform.OS === 'web' ? 'web' : Platform.OS === 'android' ? 'android' : 'device'),
  requestAccess: async () => {},
  readDays: async () => [],
};
