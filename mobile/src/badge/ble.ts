/**
 * Bluetooth LE link to a physical Vera badge. The GATT layout is defined in
 * docs/BADGE_BLE_SPEC.md; keep the UUIDs and byte layouts in sync with it.
 */
import * as SecureStore from 'expo-secure-store';
import { PermissionsAndroid, Platform } from 'react-native';
import { BleManager, type Device, State, type Subscription } from 'react-native-ble-plx';
import { create } from 'zustand';

import { b64Standard, b64StandardDecode } from '../crypto/e2e';
import { BadgeEventTracker, emitBadgeGesture } from './events';

export { parseButtonEvent } from './events';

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

/** Haptic Command forms beyond the six presets (see docs/BADGE_BLE_SPEC.md). */
const HAPTIC_STOP = 0x00;
/** Custom form: 5 pulses, 200 ms on and 200 ms off, so one write covers 2 s of an in-breath. */
const HAPTIC_INHALE = [0xff, 0x05, 0x14, 0x14];

export type BadgeInfo = {
  firmware: string;
  hasMic: boolean;
  hasCamera: boolean;
};

type BleState = {
  /** `waiting`: this person has a badge but it's out of range or off. Vera reconnects by itself. */
  status: 'idle' | 'scanning' | 'connecting' | 'waiting' | 'connected';
  deviceName: string | null;
  found: { id: string; name: string }[];
  info: BadgeInfo | null;
  saved: { id: string; name: string } | null;
  /** Whether the phone can fetch the badge's sound and photo (see badgeMedia.ts). */
  media: 'checking' | 'ok' | 'not_paired' | 'unreachable' | null;
};

export const useBadgeBle = create<BleState>(() => ({
  status: 'idle',
  deviceName: null,
  found: [],
  info: null,
  saved: null,
  media: null,
}));

/** Which badge belongs to whom. Kept through sign-out (sign-ins last 12 hours) but only used for the same person. */
const SAVED_KEY = 'vera.badge';
const RETRY_MS = 5000;

let manager: BleManager | null = null;
let device: Device | null = null;
let buttonSub: Subscription | null = null;
let disconnectSub: Subscription | null = null;
let connecting: string | null = null;
let generation = 0;
let owner: string | null = null;
let retry: ReturnType<typeof setTimeout> | null = null;
let powerSub: Subscription | null = null;
const events = new BadgeEventTracker();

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
  if (connecting || device) return 'ok';
  const scan = ++generation;
  if (!(await androidPermissions())) return 'denied';
  const state = await mgr().state();
  if (scan !== generation) return 'ok';
  if (state !== State.PoweredOn) return 'off';
  useBadgeBle.setState({ status: 'scanning', found: [] });
  await mgr().startDeviceScan([VERA_SERVICE], null, (err, d) => {
    if (scan !== generation || err || !d) return;
    const found = useBadgeBle.getState().found;
    if (!found.some((f) => f.id === d.id)) {
      useBadgeBle.setState({ found: [...found, { id: d.id, name: d.name || d.localName || 'Vera badge' }] });
    }
  });
  setTimeout(() => {
    if (scan !== generation) return;
    void mgr().stopDeviceScan().catch(() => {});
    if (useBadgeBle.getState().status === 'scanning') useBadgeBle.setState({ status: 'idle' });
  }, 12000);
  return 'ok';
}

/** Status payload: [version=1][firmware major][firmware minor][flags: bit0 mic, bit1 camera] */
export function parseStatus(bytes: Uint8Array): BadgeInfo | null {
  if (bytes.length !== 4 || bytes[0] !== 1) return null;
  return {
    firmware: `${bytes[1]}.${bytes[2]}`,
    hasMic: (bytes[3] & 1) !== 0,
    hasCamera: (bytes[3] & 2) !== 0,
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
  // The badge has no battery and can't measure its power bank, so its Battery Level is a fixed number. Not shown.
  const status = await readChar(VERA_SERVICE, STATUS_CHAR);
  return status ? parseStatus(status) : null;
}

/** Where to fetch the badge's camera frame and sound, or null if this badge has none. */
export async function readBadgeMedia(): Promise<{ url: string; token: string; key: Uint8Array | null } | null> {
  const link = generation;
  const url = await readChar(VERA_SERVICE, MEDIA_URL_CHAR);
  const href = url ? ascii(url) : '';
  if (!/^http:\/\/[\w.-]+(:\d+)?$/.test(href)) return null; // only a LAN address the badge itself reports
  const token = await readChar(VERA_SERVICE, MEDIA_TOKEN_CHAR);
  const key = await readChar(VERA_SERVICE, MEDIA_KEY_CHAR);
  if (generation !== link || !device) return null;
  return { url: href, token: token ? ascii(token) : '', key: key && key.length === 32 ? key : null };
}

export function badgeConnected(): boolean {
  return device !== null;
}

function linkInUse(id: string) {
  return connecting === id || device?.id === id;
}

export async function connectBadge(id: string, name: string) {
  if (connecting || device) return;
  const attempt = ++generation;
  connecting = id;
  useBadgeBle.setState((s) => ({ status: s.saved?.id === id ? 'waiting' : 'connecting' }));
  try {
    await mgr().stopDeviceScan();
    if (attempt !== generation) return;
    const connected = await mgr().connectToDevice(id, { autoConnect: false });
    if (attempt !== generation) {
      if (!linkInUse(id)) await mgr().cancelDeviceConnection(id);
      return;
    }
    connecting = null;
    device = connected;
    await connected.discoverAllServicesAndCharacteristics();
    if (device !== connected) return;
    buttonSub = connected.monitorCharacteristicForService(VERA_SERVICE, BUTTON_EVENT_CHAR, (err, ch) => {
      if (device !== connected || err || !ch?.value) return;
      const g = events.accept(id, b64StandardDecode(ch.value));
      if (g) emitBadgeGesture(g, 'ble');
    });
    disconnectSub = connected.onDisconnected(() => {
      if (device !== connected) return;
      clearLink();
      reconnectIn(1000);
    });
    const info = await readInfo();
    if (device !== connected) return;
    useBadgeBle.setState({ status: 'connected', deviceName: name, info, saved: { id, name } });
    watchPower();
    if (owner) await SecureStore.setItemAsync(SAVED_KEY, JSON.stringify({ owner, id, name })).catch(() => {});
  } catch {
    if (attempt !== generation) return;
    await dropLink();
    throw new Error('connect_failed');
  }
}

/** Call once someone is signed in. Reconnects to their badge, now and whenever it comes back into range. */
export async function resumeBadge(userId: string) {
  owner = userId;
  const raw = await SecureStore.getItemAsync(SAVED_KEY).catch(() => null);
  if (!raw || owner !== userId || useBadgeBle.getState().saved) return;
  const s = JSON.parse(raw) as { owner: string; id: string; name: string };
  if (s.owner !== userId) return;
  useBadgeBle.setState({ saved: { id: s.id, name: s.name }, status: 'waiting' });
  watchPower();
}

function watchPower() {
  powerSub ??= mgr().onStateChange((s) => {
    if (s === State.PoweredOn) void reconnect();
  }, true);
}

async function reconnect() {
  const { saved } = useBadgeBle.getState();
  if (!saved || connecting || device) return;
  try {
    // With no timeout, iOS keeps this request open until the badge is back in range.
    await connectBadge(saved.id, saved.name);
  } catch {
    reconnectIn(RETRY_MS);
  }
}

function reconnectIn(ms: number) {
  if (retry) clearTimeout(retry);
  retry = setTimeout(() => void reconnect(), ms);
}

function clearLink() {
  generation++;
  connecting = null;
  device = null;
  buttonSub?.remove();
  disconnectSub?.remove();
  buttonSub = disconnectSub = null;
  const { saved } = useBadgeBle.getState();
  useBadgeBle.setState({ ...useBadgeBle.getInitialState(), saved, status: saved ? 'waiting' : 'idle' });
}

/** Sign-out: let go of the badge and stop reconnecting. The same person gets it back at their next sign-in. */
export async function disconnectBadge() {
  owner = null;
  if (retry) clearTimeout(retry);
  retry = null;
  powerSub?.remove();
  powerSub = null;
  useBadgeBle.setState({ saved: null });
  await dropLink();
}

/** The person chose Disconnect, or deleted their account: don't come back to this badge by itself. */
export async function forgetBadge() {
  const who = owner;
  await disconnectBadge();
  owner = who;
  await SecureStore.deleteItemAsync(SAVED_KEY).catch(() => {});
}

async function dropLink() {
  const id = device?.id ?? connecting;
  const scanning = useBadgeBle.getState().status === 'scanning';
  clearLink();
  if (scanning) await mgr().stopDeviceScan().catch(() => {});
  if (id) await mgr().cancelDeviceConnection(id).catch(() => {});
}

export async function writeHaptic(bytes: number[]) {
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

/** 2 s of buzzing on the badge. The breathing screen sends it twice per in-breath and never on the out-breath. */
export async function sendBadgeInhale() {
  await writeHaptic(HAPTIC_INHALE);
}

export async function stopBadgeHaptic() {
  await writeHaptic([HAPTIC_STOP]);
}
