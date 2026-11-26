import { S } from '../strings';

/** "ABCDEFGH" -> "ABCD-EFGH" (the server may send it with or without the dash). */
export function formatInviteCode(code: string): string {
  const raw = code.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  return raw.length === 8 ? `${raw.slice(0, 4)}-${raw.slice(4)}` : code.toUpperCase();
}

/** The server's audit action names (e.g. viewed_reflections) in plain words. */
export function auditActionLabel(action: string): string {
  return S.sharing.auditActions[action] ?? action.replace(/_/g, ' ');
}
