/**
 * Double tap: text the trusted contact. Called only after the 5-second cancel window ran out.
 *
 * 1. POST /safety/text-contact (with location when the phone has it).
 *    - "sent": the server texted them (only when Twilio is configured and dry run is off).
 *    - "dry_run": the server sent nothing and returns the text it would have sent.
 *    - "not_configured": open the phone's own SMS compose sheet, prefilled.
 * 2. If the server can't be reached (or refuses to send), fall back to the compose sheet with the
 *    contact cached on this phone.
 * In safe mode the compose sheet is replaced by a screen that shows what would have been sent.
 */
import { ApiError } from '../api/client';
import type { TextContactResponse, TrustedContact } from '../api/types';
import type { Coords } from '../services/location';
import { S } from '../strings';

export type TextContactOutcome =
  | { kind: 'sent' | 'dry-run'; to: string; preview: string; withLocation: boolean }
  | {
      kind: 'composer-safe' | 'composer-opened' | 'composer-unavailable';
      to: string;
      preview: string;
      withLocation: boolean;
      /** True when the server couldn't be reached and the phone built the text itself. */
      offline: boolean;
    }
  | { kind: 'no-contact' }
  | { kind: 'error'; message: string };

export type TextContactDeps = {
  safeMode: boolean;
  textContact: (coords: Coords) => Promise<TextContactResponse>;
  /** Fetches the full contact (the server response only has a masked number). */
  getContact: () => Promise<TrustedContact | null>;
  cachedContact: TrustedContact | null;
  openComposer: (to: string, body: string) => Promise<'opened' | 'unavailable'>;
};

/** Same text the server builds (backend/app/services/sms.py), for the offline fallback. */
export function buildContactMessage(preset: string, coords: Coords): string {
  let message = preset.trim();
  if (coords.lat !== null && coords.lon !== null) {
    const link = `https://maps.google.com/?q=${coords.lat.toFixed(5)},${coords.lon.toFixed(5)}`;
    message += `\n${S.safety.locationLine(link, coords.accuracy_m === null ? null : Math.round(coords.accuracy_m))}`;
  }
  return message;
}

export function maskPhone(phone: string): string {
  if (phone.length <= 6) return '•'.repeat(phone.length);
  return phone.slice(0, 2) + '•'.repeat(phone.length - 6) + phone.slice(-4);
}

function label(contact: TrustedContact | null, masked: string): string {
  return contact ? S.safety.contactLabel(contact.name, masked) : masked;
}

async function viaComposer(
  deps: TextContactDeps,
  contact: TrustedContact,
  body: string,
  withLocation: boolean,
  offline: boolean,
): Promise<TextContactOutcome> {
  const to = label(contact, maskPhone(contact.phone_e164));
  if (deps.safeMode) return { kind: 'composer-safe', to, preview: body, withLocation, offline };
  const result = await deps.openComposer(contact.phone_e164, body);
  return { kind: result === 'opened' ? 'composer-opened' : 'composer-unavailable', to, preview: body, withLocation, offline };
}

export async function textTrustedContact(deps: TextContactDeps, coords: Coords): Promise<TextContactOutcome> {
  const withLocation = coords.lat !== null && coords.lon !== null;
  let res: TextContactResponse;
  try {
    res = await deps.textContact(coords);
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) return { kind: 'no-contact' };
    const fallbackAllowed = !(err instanceof ApiError) || err.status === 429 || err.status >= 500;
    if (fallbackAllowed && deps.cachedContact) {
      return viaComposer(deps, deps.cachedContact, buildContactMessage(deps.cachedContact.preset_message, coords), withLocation, true);
    }
    return { kind: 'error', message: err instanceof ApiError && err.detail ? err.detail : S.common.errorNetwork };
  }

  if (res.mode === 'sent' || res.mode === 'dry_run') {
    return {
      kind: res.mode === 'sent' ? 'sent' : 'dry-run',
      to: label(deps.cachedContact, res.to_masked),
      preview: res.message_preview,
      withLocation,
    };
  }

  let contact: TrustedContact | null = null;
  try {
    contact = await deps.getContact();
  } catch {
    contact = null;
  }
  contact = contact ?? deps.cachedContact;
  if (!contact) return { kind: 'no-contact' };
  return viaComposer(deps, contact, res.message_preview, withLocation, false);
}
