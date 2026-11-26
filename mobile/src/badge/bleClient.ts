/**
 * Real badge over Bluetooth LE (react-native-ble-plx), implementing docs/BLE_SPEC.md.
 * The web preview uses bleClient.web.ts, which reports "unsupported".
 *
 * Phone side of the protocol:
 * - Scans only for the Vera service UUID.
 * - After connecting: discovers services, reads Badge Info (to learn the badge clock), subscribes
 *   to Button Event notifications and to Battery Level.
 * - De-duplicates events by sequence number and measures how old each event is.
 * - Reconnects with backoff (1, 2, 5, 10, then every 30 s) while the app is open.
 */
import { PermissionsAndroid, Platform } from 'react-native';
import { BleManager, type Device, type Subscription } from 'react-native-ble-plx';

import { base64ToBytes, bytesToBase64 } from '../util/base64';
import {
  BADGE_INFO_CHAR_UUID,
  BATTERY_LEVEL_CHAR_UUID,
  BATTERY_SERVICE_UUID,
  BUTTON_EVENT_CHAR_UUID,
  EventDeduper,
  HAPTIC_COMMAND_CHAR_UUID,
  VERA_SERVICE_UUID,
  encodeHapticCommand,
  eventAgeMs,
  parseBadgeInfo,
  parseButtonEvent,
  type ButtonEventPayload,
  type HapticPatternName,
} from './protocol';

export type BadgeConnectionState =
  | 'unsupported'
  | 'unauthorized'
  | 'poweredOff'
  | 'idle'
  | 'scanning'
  | 'connecting'
  | 'connected'
  | 'reconnecting';

export type BadgeStatus = {
  state: BadgeConnectionState;
  deviceId: string | null;
  name: string | null;
  battery: number | null;
};

export type FoundBadge = { id: string; name: string; rssi: number | null };

export type ReceivedButtonEvent = ButtonEventPayload & { receivedAt: number; ageMs: number | null };

export interface BadgeClient {
  readonly supported: boolean;
  getStatus(): BadgeStatus;
  subscribeStatus(listener: (status: BadgeStatus) => void): () => void;
  onButtonEvent(listener: (event: ReceivedButtonEvent) => void): () => void;
  startScan(onFound: (badge: FoundBadge) => void): Promise<void>;
  stopScan(): void;
  connect(deviceId: string, name?: string | null): Promise<void>;
  disconnect(): Promise<void>;
  sendHaptic(pattern: HapticPatternName): Promise<void>;
  destroy(): void;
}

const RECONNECT_DELAYS_MS = [1000, 2000, 5000, 10000, 30000];
const INFO_REFRESH_MS = 5 * 60 * 1000;

async function ensureAndroidPermissions(): Promise<boolean> {
  if (Platform.OS !== 'android') return true;
  const api = typeof Platform.Version === 'number' ? Platform.Version : parseInt(String(Platform.Version), 10);
  const wanted =
    api >= 31
      ? [PermissionsAndroid.PERMISSIONS.BLUETOOTH_SCAN, PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT]
      : [PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION];
  const result = await PermissionsAndroid.requestMultiple(wanted);
  return wanted.every((p) => result[p] === PermissionsAndroid.RESULTS.GRANTED);
}

class NativeBadgeClient implements BadgeClient {
  readonly supported = true;
  private manager: BleManager | null = null;
  private status: BadgeStatus = { state: 'idle', deviceId: null, name: null, battery: null };
  private statusListeners = new Set<(s: BadgeStatus) => void>();
  private eventListeners = new Set<(e: ReceivedButtonEvent) => void>();
  private subs: Subscription[] = [];
  private stateSub: Subscription | null = null;
  private deduper = new EventDeduper();
  private clockOffsetMs: number | null = null;
  private wantConnected = false;
  private reconnectAttempt = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private infoTimer: ReturnType<typeof setInterval> | null = null;

  private getManager(): BleManager {
    if (!this.manager) {
      this.manager = new BleManager();
      this.stateSub = this.manager.onStateChange((state) => {
        if (state === 'PoweredOff') this.setStatus({ state: 'poweredOff' });
        else if (state === 'Unauthorized') this.setStatus({ state: 'unauthorized' });
        else if (state === 'Unsupported') this.setStatus({ state: 'unsupported' });
        else if (state === 'PoweredOn' && ['poweredOff', 'unauthorized'].includes(this.status.state)) {
          this.setStatus({ state: 'idle' });
          if (this.wantConnected && this.status.deviceId) this.scheduleReconnect(0);
        }
      }, true);
    }
    return this.manager;
  }

  getStatus(): BadgeStatus {
    return this.status;
  }

  subscribeStatus(listener: (s: BadgeStatus) => void): () => void {
    this.statusListeners.add(listener);
    listener(this.status);
    return () => this.statusListeners.delete(listener);
  }

  onButtonEvent(listener: (e: ReceivedButtonEvent) => void): () => void {
    this.eventListeners.add(listener);
    return () => this.eventListeners.delete(listener);
  }

  private setStatus(patch: Partial<BadgeStatus>): void {
    this.status = { ...this.status, ...patch };
    for (const l of this.statusListeners) l(this.status);
  }

  async startScan(onFound: (badge: FoundBadge) => void): Promise<void> {
    if (!(await ensureAndroidPermissions())) {
      this.setStatus({ state: 'unauthorized' });
      return;
    }
    const manager = this.getManager();
    this.setStatus({ state: 'scanning' });
    const seen = new Set<string>();
    await manager.startDeviceScan([VERA_SERVICE_UUID], { allowDuplicates: false }, (error, device) => {
      if (error) {
        this.setStatus({ state: this.status.deviceId ? 'reconnecting' : 'idle' });
        return;
      }
      if (!device || seen.has(device.id)) return;
      seen.add(device.id);
      onFound({ id: device.id, name: device.localName ?? device.name ?? 'Vera Badge', rssi: device.rssi ?? null });
    });
  }

  stopScan(): void {
    void this.manager?.stopDeviceScan();
    if (this.status.state === 'scanning') this.setStatus({ state: 'idle' });
  }

  async connect(deviceId: string, name: string | null = null): Promise<void> {
    if (!(await ensureAndroidPermissions())) {
      this.setStatus({ state: 'unauthorized' });
      return;
    }
    this.stopScan();
    this.wantConnected = true;
    this.setStatus({ state: 'connecting', deviceId, name: name ?? this.status.name });
    await this.openConnection(deviceId);
  }

  private async openConnection(deviceId: string): Promise<void> {
    const manager = this.getManager();
    this.clearSubs();
    try {
      // Pairing/bonding: the badge's characteristics need an encrypted link, so the first
      // connection shows the system pairing prompt (docs/BLE_SPEC.md, "Pairing and bonding").
      const device: Device = await manager.connectToDevice(deviceId, { timeout: 10000 });
      await device.discoverAllServicesAndCharacteristics();
      this.deduper.reset();
      await this.readInfo(deviceId);

      this.subs.push(
        manager.onDeviceDisconnected(deviceId, () => {
          this.clearSubs();
          if (this.wantConnected) {
            this.setStatus({ state: 'reconnecting' });
            this.scheduleReconnect();
          } else {
            this.setStatus({ state: 'idle' });
          }
        }),
      );
      this.subs.push(
        manager.monitorCharacteristicForDevice(deviceId, VERA_SERVICE_UUID, BUTTON_EVENT_CHAR_UUID, (error, ch) => {
          if (error || !ch?.value) return;
          this.handleNotification(base64ToBytes(ch.value));
        }),
      );
      try {
        const battery = await manager.readCharacteristicForDevice(deviceId, BATTERY_SERVICE_UUID, BATTERY_LEVEL_CHAR_UUID);
        if (battery.value) this.setStatus({ battery: base64ToBytes(battery.value)[0] ?? null });
        this.subs.push(
          manager.monitorCharacteristicForDevice(deviceId, BATTERY_SERVICE_UUID, BATTERY_LEVEL_CHAR_UUID, (error, ch) => {
            if (!error && ch?.value) this.setStatus({ battery: base64ToBytes(ch.value)[0] ?? null });
          }),
        );
      } catch {
        // Battery Service is recommended, not required.
      }
      this.infoTimer = setInterval(() => void this.readInfo(deviceId), INFO_REFRESH_MS);
      this.reconnectAttempt = 0;
      this.setStatus({ state: 'connected', deviceId, name: device.localName ?? device.name ?? this.status.name });
    } catch {
      if (this.wantConnected) {
        this.setStatus({ state: 'reconnecting' });
        this.scheduleReconnect();
      } else {
        this.setStatus({ state: 'idle' });
      }
    }
  }

  private async readInfo(deviceId: string): Promise<void> {
    try {
      const before = Date.now();
      const ch = await this.getManager().readCharacteristicForDevice(deviceId, VERA_SERVICE_UUID, BADGE_INFO_CHAR_UUID);
      const after = Date.now();
      if (!ch.value) return;
      const parsed = parseBadgeInfo(base64ToBytes(ch.value));
      if (parsed.ok) {
        // The badge read its clock somewhere between `before` and `after`.
        this.clockOffsetMs = Math.round((before + after) / 2) - parsed.value.uptimeMs;
      }
    } catch {
      this.clockOffsetMs = null;
    }
  }

  private handleNotification(bytes: Uint8Array): void {
    const parsed = parseButtonEvent(bytes);
    if (!parsed.ok) return;
    if (!this.deduper.accept(parsed.value.seq)) return;
    const receivedAt = Date.now();
    const event: ReceivedButtonEvent = {
      ...parsed.value,
      receivedAt,
      ageMs: eventAgeMs(receivedAt, this.clockOffsetMs, parsed.value.uptimeMs),
    };
    for (const l of this.eventListeners) l(event);
  }

  private scheduleReconnect(delayOverride?: number): void {
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    const deviceId = this.status.deviceId;
    if (!deviceId) return;
    const delay =
      delayOverride ?? RECONNECT_DELAYS_MS[Math.min(this.reconnectAttempt, RECONNECT_DELAYS_MS.length - 1)];
    this.reconnectAttempt += 1;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (this.wantConnected) void this.openConnection(deviceId);
    }, delay);
  }

  async disconnect(): Promise<void> {
    this.wantConnected = false;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    const id = this.status.deviceId;
    this.clearSubs();
    if (id) {
      try {
        await this.getManager().cancelDeviceConnection(id);
      } catch {
        // Not connected.
      }
    }
    this.setStatus({ state: 'idle', battery: null });
  }

  async sendHaptic(pattern: HapticPatternName): Promise<void> {
    const id = this.status.deviceId;
    if (!id || this.status.state !== 'connected') return;
    try {
      await this.getManager().writeCharacteristicWithResponseForDevice(
        id,
        VERA_SERVICE_UUID,
        HAPTIC_COMMAND_CHAR_UUID,
        bytesToBase64(encodeHapticCommand(pattern)),
      );
    } catch {
      // A missed vibration is not worth interrupting the user for.
    }
  }

  private clearSubs(): void {
    for (const s of this.subs) s.remove();
    this.subs = [];
    if (this.infoTimer) clearInterval(this.infoTimer);
    this.infoTimer = null;
  }

  destroy(): void {
    this.wantConnected = false;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.clearSubs();
    this.stateSub?.remove();
    void this.manager?.destroy();
    this.manager = null;
  }
}

export function createBadgeClient(): BadgeClient {
  return new NativeBadgeClient();
}
