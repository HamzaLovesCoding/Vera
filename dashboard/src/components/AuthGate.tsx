"use client";
import { useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";

import { C } from "@/lib/copy";
import { ready } from "@/lib/e2e";
import { useSession } from "@/lib/session";

/** Loads libsodium and the session in the browser; sends signed-out users to the login page. */
export function AuthGate({ children, requireAuth = true }: { children: ReactNode; requireAuth?: boolean }) {
  const router = useRouter();
  const [cryptoReady, setCryptoReady] = useState(false);
  const { ready: sessionReady, token, load } = useSession();

  useEffect(() => {
    void ready().then(() => {
      load();
      setCryptoReady(true);
    });
  }, [load]);

  useEffect(() => {
    if (cryptoReady && sessionReady && requireAuth && !token) router.replace("/");
  }, [cryptoReady, sessionReady, requireAuth, token, router]);

  if (!cryptoReady || !sessionReady || (requireAuth && !token)) {
    return <p className="text-muted">{C.loading}</p>;
  }
  return <>{children}</>;
}
