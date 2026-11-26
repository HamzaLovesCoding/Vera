"use client";

import { useRouter } from "next/navigation";
import { useEffect, type ReactNode } from "react";
import { IDLE_TIMEOUT_MS } from "@/lib/config";
import { session } from "@/lib/session";
import { S } from "@/lib/strings";
import { useClinicianSession } from "./useSession";

const ACTIVITY_EVENTS = ["pointerdown", "keydown", "wheel", "touchstart", "scroll"] as const;

/**
 * Signs the clinician out after IDLE_TIMEOUT_MS without activity (automatic logoff, a HIPAA
 * technical safeguard), and when the page is put into the back/forward cache, so returning
 * with the Back button never shows patient data from memory.
 */
export function SessionGuards() {
  const router = useRouter();
  const { current } = useClinicianSession();
  const signedIn = current !== null;

  useEffect(() => {
    if (!signedIn) return;
    let timer = window.setTimeout(onIdle, IDLE_TIMEOUT_MS);
    function onIdle() {
      session.signOut("idle");
      router.replace("/login");
    }
    function onActivity() {
      window.clearTimeout(timer);
      timer = window.setTimeout(onIdle, IDLE_TIMEOUT_MS);
    }
    for (const name of ACTIVITY_EVENTS) window.addEventListener(name, onActivity, { passive: true });
    return () => {
      window.clearTimeout(timer);
      for (const name of ACTIVITY_EVENTS) window.removeEventListener(name, onActivity);
    };
  }, [signedIn, router]);

  useEffect(() => {
    function onPageHide(event: PageTransitionEvent) {
      if (event.persisted) session.signOut("expired");
    }
    function onPageShow(event: PageTransitionEvent) {
      if (event.persisted) window.location.replace("/login");
    }
    window.addEventListener("pagehide", onPageHide);
    window.addEventListener("pageshow", onPageShow);
    return () => {
      window.removeEventListener("pagehide", onPageHide);
      window.removeEventListener("pageshow", onPageShow);
    };
  }, []);

  return null;
}

/** Shows its children only to a signed-in clinician; everyone else goes to the sign-in page. */
export function RequireAuth({ children }: { children: ReactNode }) {
  const router = useRouter();
  const { current, hydrated } = useClinicianSession();

  useEffect(() => {
    if (hydrated && !current) router.replace("/login");
  }, [hydrated, current, router]);

  if (!current) {
    return (
      <p role="status" className="muted">
        {S.common.loading}
      </p>
    );
  }
  return <>{children}</>;
}
