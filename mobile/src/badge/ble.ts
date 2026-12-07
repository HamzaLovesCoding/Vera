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
/** Where the badge serves its camera frame and last 15 s of sound over Wi-Fi ("http://<ip>:8001"). */
export const MEDIA_URL_CHAR = '7e5a0007-6c1f-4d6b-9a2e-5b8f3c1d0e01';
/** The token those requests need (X-Badge-Token). Encrypted read: only a bonded phone gets it. */
export const MEDIA_TOKEN_CHAR = '7e5a0008-6c1f-4d6b-9a2e-5b8f3c1d0e01';
/** 32 bytes that decrypt the media. Encrypted read, and never sent over Wi-Fi, so the token alone reveals nothing. */
export const MEDIA_KEY_CHAR = '7e5a0009-6c1f-4d6b-9a2e-5b8f3c1d0e01';
const BATTERY_SERVICE = '0000180f-0000-1000-8000-00805f9b34fb';
const BATTERY_LEVEL_CHAR = '00002a19-0000-1000-8000-00805f9b34fb';

/** Haptic Command forms beyond the six presets (see docs/BADGE_BLE_SPEC.md). */
const HAPTIC_STOP = 0x00;
const HAPTIC_BREATHE = 0xfe;

export type BadgeInfo = {
  firmware: string;
  hasMic: boolean;
  hasCamera: boolean;
  charging: boolean;
  battery: number | null;
};

type BleState = {
  status: 'idle' | 'scanning' | 'connecting' | 'connected' | 'unavailable';
  deviceName: string | null;
  found: { id: string; name: string }[];
  info: BadgeInfo | null;
};

export const useBadgeBle = create<BleState>(() => ({ status: 'idle', deviceName: null, found: [], info: null }));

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

/** Status payload: [version=1][firmware major][firmware minor][flags: bit0 mic, bit1 camera, bit2 charging] */
export function parseStatus(bytes: Uint8Array): Omit<BadgeInfo, 'battery'> | null {
  if (bytes.length < 4 || bytes[0] !== 1) return null;
  return {
    firmware: `${bytes[1]}.${bytes[2]}`,
    hasMic: (bytes[3] & 1) !== 0,
    hasCamera: (bytes[3] & 2) !== 0,
    charging: (bytes[3] & 4) !== 0,
  };
}

/** The URL and token are plain ASCII. */
function ascii(bytes: Uint8Array): string {
  let out = '';
  for (const b of bytes) out += String.fromCharCode(b);
  return out;
}

async function readChar(service: string, char: string): Promise<Uint8Array | null> {
  if (!device) return null;
  try {
    const ch = await device.readCharacteristicForService(service, char);
    return ch.value ? b64StandardDecode(ch.value) : null;
  } catch {
    return null; // an older badge without this characteristic
  }
}

async function readInfo(): Promise<BadgeInfo | null> {
  const status = await readChar(VERA_SERVICE, STATUS_CHAR);
  const parsed = status ? parseStatus(status) : null;
  if (!parsed) return null;
  const battery = await readChar(BATTERY_SERVICE, BATTERY_LEVEL_CHAR);
  return { ...parsed, battery: battery && battery.length ? battery[0] : null };
}

/** Where to fetch the badge's camera frame and sound, or null if this badge has none. */
export async function readBadgeMedia(): Promise<{ url: string; token: string; key: Uint8Array | null } | null> {
  const url = await readChar(VERA_SERVICE, MEDIA_URL_CHAR);
  const href = url ? ascii(url) : '';
  if (!/^http:\/\/[\w.-]+(:\d+)?$/.test(href)) return null; // only a LAN address the badge itself reports
  const token = await readChar(VERA_SERVICE, MEDIA_TOKEN_CHAR);
  const key = await readChar(VERA_SERVICE, MEDIA_KEY_CHAR);
  return { url: href, token: token ? ascii(token) : '', key: key && key.length === 32 ? key : null };
}

export function badgeConnected(): boolean {
  return device !== null;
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
      useBadgeBle.setState({ status: 'idle', deviceName: null, info: null });
    });
    useBadgeBle.setState({ status: 'connected', deviceName: name, info: await readInfo() });
  } catch {
    device = null;
    useBadgeBle.setState({ status: 'idle', deviceName: null, info: null });
    throw new Error('connect_failed');
  }
}

export async function disconnectBadge() {
  if (device) await mgr().cancelDeviceConnection(device.id);
}

async function writeHaptic(bytes: number[]) {
  if (!device) return;
  try {
    await device.writeCharacteristicWithoutResponseForService(VERA_SERVICE, HAPTIC_CMD_CHAR, b64Standard(new Uint8Array(bytes)));
  } catch {
    // Haptics on the badge are a nice-to-have; the phone vibrates too.
  }
}

export async function sendBadgeHaptic(patternId: number) {
  await writeHaptic([patternId]);
}

/** Breathing guide on the badge motor: pulses while breathing in, still while breathing out. */
export async function sendBadgeBreathing(inhaleMs: number, exhaleMs: number, cycles: number) {
  const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, Math.round(v)));
  await writeHaptic([HAPTIC_BREATHE, clamp(inhaleMs / 100, 20, 80), clamp(exhaleMs / 100, 20, 100), clamp(cycles, 1, 12)]);
}

export async function stopBadgeHaptic() {
  await writeHaptic([HAPTIC_STOP]);
}
