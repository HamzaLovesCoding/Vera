/**
 * Bluetooth LE link to a physical Vera badge. The GATT layout is defined in
 * docs/BADGE_BLE_SPEC.md; keep the UUIDs and byte layouts in sync with it.
 */
import { PermissionsAndroid, Platform } from 'react-native';
import { BleManager, Device, State, Subscription } from 'react-native-ble-plx';
import { create } from 'zustand';

import { b64Standard, b64StandardDecode } from '../crypto/e2e';
import { emitBadgeGesture, GESTURE_CODES } from './events';

export const VERA_SERVICE = '7e5a0001-6c1f-4d6b-9a2e-5b8f3c1d0e01';
export const BUTTON_EVENT_CHAR = '7e5a0002-6c1f-4d6b-9a2e-5b8f3c1d0e01';
export const HAPTIC_CMD_CHAR = '7e5a0003-6c1f-4d6b-9a2e-5b8f3c1d0e01';
export const STATUS_CHAR = '7e5a0004-6c1f-4d6b-9a2e-5b8f3c1d0e01';

type BleState = {
  status: 'idle' | 'scanning' | 'connecting' | 'connected' | 'unavailable';
  deviceName: string | null;
  found: { id: string; name: string }[];
};

export const useBadgeBle = create<BleState>(() => ({ status: 'idle', deviceName: null, found: [] }));

let manager: BleManager | null = null;
let device: Device | null = null;
let buttonSub: Subscription | null = null;
let lastSeq = -1;

function mgr(): BleManager {
  if (!manager) manager = new BleManager();
  return manager;
}

async function androidPermissions(): Promise<boolean> {
  if (Platform.OS !== 'android') return true;
  const res = await PermissionsAndroid.requestMultiple([
    PermissionsAndroid.PERMISSIONS.BLUETOOTH_SCAN,
    PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT,
  ]);
  return Object.values(res).every((r) => r === PermissionsAndroid.RESULTS.GRANTED);
}

export async function scanForBadges(): Promise<'ok' | 'off' | 'denied'> {
  if (!(await androidPermissions())) return 'denied';
  const state = await mgr().state();
  if (state !== State.PoweredOn) return 'off';
  useBadgeBle.setState({ status: 'scanning', found: [] });
  await mgr().startDeviceScan([VERA_SERVICE], null, (err, d) => {
    if (err || !d) return;
    const found = useBadgeBle.getState().found;
    if (!found.some((f) => f.id === d.id)) {
      useBadgeBle.setState({ found: [...found, { id: d.id, name: d.name || d.localName || 'Vera badge' }] });
    }
  });
  setTimeout(() => {
    void mgr().stopDeviceScan();
    if (useBadgeBle.getState().status === 'scanning') useBadgeBle.setState({ status: 'idle' });
  }, 12000);
  return 'ok';
}

/** Button Event payload: [version=1][event code][seq lo][seq hi][uptime ms u32 LE] */
export function parseButtonEvent(bytes: Uint8Array): { code: number; seq: number } | null {
  if (bytes.length < 4 || bytes[0] !== 1) return null;
  return { code: bytes[1], seq: bytes[2] | (bytes[3] << 8) };
}

export async function connectBadge(id: string, name: string) {
  await mgr().stopDeviceScan();
  useBadgeBle.setState({ status: 'connecting' });
  try {
    device = await mgr().connectToDevice(id, { autoConnect: false });
    await device.discoverAllServicesAndCharacteristics();
    lastSeq = -1;
    buttonSub = device.monitorCharacteristicForService(VERA_SERVICE, BUTTON_EVENT_CHAR, (err, ch) => {
      if (err || !ch?.value) return;
      const ev = parseButtonEvent(b64StandardDecode(ch.value));
      if (!ev || ev.seq === lastSeq) return; // badge may resend after a reconnect
      lastSeq = ev.seq;
      const g = GESTURE_CODES[ev.code];
      if (g) emitBadgeGesture(g, 'ble');
    });
    device.onDisconnected(() => {
      buttonSub?.remove();
      device = null;
      useBadgeBle.setState({ status: 'idle', deviceName: null });
    });
    useBadgeBle.setState({ status: 'connected', deviceName: name });
  } catch {
    device = null;
    useBadgeBle.setState({ status: 'idle', deviceName: null });
    throw new Error('connect_failed');
  }
}

export async function disconnectBadge() {
  if (device) await mgr().cancelDeviceConnection(device.id);
}

export async function sendBadgeHaptic(patternId: number) {
  if (!device) return;
  try {
    await device.writeCharacteristicWithoutResponseForService(
      VERA_SERVICE,
      HAPTIC_CMD_CHAR,
      b64Standard(new Uint8Array([patternId])),
    );
  } catch {
    // Haptics on the badge are a nice-to-have; the phone vibrates too.
  }
}
