import { type NativeModule, requireNativeView, requireOptionalNativeModule } from 'expo';
import type { ComponentType } from 'react';
import type { ViewProps } from 'react-native';

export type Reminder = {
  id: string;
  title: string;
  body: string;
  hour: number;
  minute: number;
  /** 1 = Sunday. Leave out for every day. */
  weekday?: number;
};
export type Permission = 'granted' | 'denied' | 'undetermined';

declare class Native extends NativeModule<{ onOpen: () => void }> {
  getPermission(): Promise<Permission>;
  requestPermission(): Promise<boolean>;
  replaceAll(reminders: Reminder[]): Promise<number>;
  takeOpened(): boolean;
}

// Null on Android, and on an iPhone build made before this module existed, so the app can say so plainly.
const native = requireOptionalNativeModule<Native>('VeraReminders');

export const remindersAvailable = !!native;
export const getPermission = async (): Promise<Permission> => (native ? native.getPermission() : 'denied');
export const requestPermission = async () => (native ? native.requestPermission() : false);
/** Swaps every scheduled reminder for this list. */
export const replaceAll = async (reminders: Reminder[]) => {
  await native?.replaceAll(reminders);
};

/** Calls back when a reminder is tapped, including the tap that opened the app. */
export function onReminderOpened(fn: () => void): () => void {
  if (!native) return () => {};
  const check = () => {
    if (native.takeOpened()) fn();
  };
  const sub = native.addListener('onOpen', check);
  check();
  return () => sub.remove();
}

type PickerProps = ViewProps & {
  /** Minutes after midnight. */
  minutes: number;
  label: string;
  tint: string;
  onPick: (e: { nativeEvent: { minutes: number } }) => void;
};
/** Apple's compact time picker. Null wherever remindersAvailable is false. */
export const TimePicker: ComponentType<PickerProps> | null = native ? requireNativeView<PickerProps>('VeraReminders') : null;
