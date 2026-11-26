// Invite codes are 8 characters, shown as ABCD-EFGH (docs/ARCHITECTURE.md, Sharing).
// People type them with spaces, dashes or lowercase letters, so normalize before sending.

/** Returns "ABCD-EFGH", or null if the input isn't 8 letters/digits once cleaned up. */
export function normalizeInviteCode(input: string): string | null {
  const cleaned = input.toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (cleaned.length !== 8) return null;
  return `${cleaned.slice(0, 4)}-${cleaned.slice(4)}`;
}
