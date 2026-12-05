"use client";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

import { api, ApiError } from "@/lib/api";
import { C } from "@/lib/copy";
import { KeyBackup, newIdentity, unwrapIdentity, wrapIdentity } from "@/lib/e2e";
import { Clinician, useSession } from "@/lib/session";
import { VeraMark } from "./Logo";
import { Button, Card, Field } from "./ui";

type AuthOut = { token: string; user: Clinician; keys: KeyBackup };

export function LoginForm() {
  const router = useRouter();
  const session = useSession();
  const [mode, setMode] = useState<"login" | "register">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (session.token) router.replace("/patients");
  }, [session.token, router]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (mode === "register") {
        // Keypair made here in the browser; the server gets the public key and a password-wrapped private key.
        const identity = newIdentity();
        const res = await api.post<AuthOut>("/auth/register", {
          email,
          password,
          role: "clinician",
          display_name: name,
          keys: wrapIdentity(identity, password),
        });
        session.set(res.token, res.user, identity);
      } else {
        const res = await api.post<AuthOut>("/auth/login", { email, password });
        if (res.user.role !== "clinician") throw new ApiError(403, "not clinician");
        session.set(res.token, res.user, unwrapIdentity(res.keys, password));
      }
      router.replace("/patients");
    } catch (err) {
      if (err instanceof ApiError && err.status === 0) setError(C.network);
      else if (err instanceof ApiError && (err.status === 409 || err.status === 422)) setError(err.detail);
      else setError(C.badLogin);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="rise grid lg:grid-cols-[1.1fr_1fr] gap-8 items-center">
      <section className="rounded-[20px] bg-night text-on-night p-6 sm:p-12 flex flex-col justify-between gap-6 lg:gap-12 lg:min-h-[26rem]">
        <VeraMark size={152} variant="dark" className="size-20 lg:size-[152px]" />
        <div className="flex flex-col gap-2 lg:gap-4">
          <h1 className="text-[32px] sm:text-[44px] leading-[1.08] max-w-md">{C.loginTitle}</h1>
          <p className="text-on-night-muted lg:text-lg leading-relaxed max-w-md">{C.tagline}</p>
        </div>
      </section>
      <div className="flex flex-col gap-2 w-full max-w-md mx-auto">
        <Card title={mode === "login" ? C.signIn : C.createAccount}>
          <form onSubmit={submit} className="flex flex-col gap-4 mt-4">
            {mode === "register" ? <Field label={C.name} value={name} onChange={(e) => setName(e.target.value)} required /> : null}
            <Field label={C.email} type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
            <Field
              label={C.password}
              hint={mode === "register" ? C.passwordHint : undefined}
              type="password"
              autoComplete={mode === "register" ? "new-password" : "current-password"}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              minLength={mode === "register" ? 10 : undefined}
              required
            />
            {error ? <p role="alert" className="text-sand-ink bg-sand rounded-[10px] px-4 py-3 text-sm">{error}</p> : null}
            <Button type="submit" disabled={busy}>{mode === "login" ? C.signIn : C.createAccount}</Button>
          </form>
        </Card>
        <Button variant="quiet" onClick={() => setMode(mode === "login" ? "register" : "login")}>
          {mode === "login" ? C.createAccount : C.signIn}
        </Button>
      </div>
    </div>
  );
}
