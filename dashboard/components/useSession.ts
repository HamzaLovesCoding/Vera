"use client";

import { useSyncExternalStore } from "react";
import { session, type ClinicianSession } from "@/lib/session";

const subscribe = (onChange: () => void) => session.subscribe(() => onChange());
const getSnapshot = () => session.version;
// During server rendering and hydration there is never a session.
const getServerSnapshot = () => -1;

/** Re-renders whenever the session changes. Returns -1 until the page has hydrated. */
export function useSessionVersion(): number {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}

/** The signed-in clinician, or null. `hydrated` is false during the first (server) render. */
export function useClinicianSession(): { current: ClinicianSession | null; hydrated: boolean } {
  const version = useSessionVersion();
  return { current: version === -1 ? null : session.current, hydrated: version !== -1 };
}
