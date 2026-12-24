// One date format across the dashboard: "Nov 26, 2026" and "Nov 26, 2026, 1:13 PM".
export const fmtDate = (iso: string) => new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
export const fmtDateTime = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });

// Keep the calendar date local. UTC midnight conversion can move Monday to Sunday.
export function weekStart(d: Date): string {
  const x = new Date(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() + 6) % 7));
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${x.getFullYear()}-${pad(x.getMonth() + 1)}-${pad(x.getDate())}`;
}

/** "2026-12-19" as a local date. Parsing it directly means UTC midnight, which is the day before in the US. */
export const dayDate = (day: string) => new Date(`${day}T12:00:00`);
