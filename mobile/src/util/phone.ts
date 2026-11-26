/** "+1 (202) 555-0123" -> "+12025550123"; null when it isn't a plausible E.164 number. */
export function normalizePhone(input: string): string | null {
  const compact = input.replace(/[\s().-]/g, '');
  return /^\+[1-9]\d{6,14}$/.test(compact) ? compact : null;
}
