"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { signIn } from "@/lib/auth";
import { IDLE_TIMEOUT_MS } from "@/lib/config";
import { authErrorMessage } from "@/lib/errors";
import { session } from "@/lib/session";
import { S } from "@/lib/strings";
import { Callout } from "./Callout";
import { PageHeading } from "./PageHeading";
import { useClinicianSession } from "./useSession";

function signOutNotice(): string | null {
  switch (session.lastSignOut) {
    case "idle":
      return S.auth.notices.signedOutIdle(Math.round(IDLE_TIMEOUT_MS / 60000));
    case "expired":
      return S.auth.notices.signedOutExpired;
    case "user":
      return S.auth.notices.signedOutUser;
    default:
      return null;
  }
}

export function LoginForm() {
  const router = useRouter();
  const { current } = useClinicianSession();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [missing, setMissing] = useState(false);
  const [notice] = useState<string | null>(() => signOutNotice());

  useEffect(() => {
    session.clearLastSignOut();
  }, []);

  useEffect(() => {
    if (current && !working) router.replace("/patients");
  }, [current, working, router]);

  useEffect(() => {
    if (error) document.getElementById("login-error")?.focus();
  }, [error]);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (working) return;
    if (!email.trim() || !password) {
      setMissing(true);
      setError(S.auth.errors.missingFields);
      return;
    }
    setMissing(false);
    setError(null);
    setWorking(true);
    try {
      await signIn(email, password);
      setPassword("");
      router.replace("/patients");
    } catch (e) {
      setError(authErrorMessage(e));
      setWorking(false);
    }
  }

  return (
    <div className="card card--narrow">
      <PageHeading>{S.auth.login.title}</PageHeading>
      <p className="page-intro">{S.auth.login.intro}</p>

      {notice && !error && (
        <div className="spaced">
          <Callout tone="calm" role="status">
            <p>{notice}</p>
          </Callout>
        </div>
      )}

      {error && (
        <div className="spaced">
          <Callout tone="amber" role="alert" id="login-error" tabIndex={-1}>
            <p>{error}</p>
          </Callout>
        </div>
      )}

      <form className="form" onSubmit={onSubmit} noValidate aria-describedby={error ? "login-error" : undefined}>
        <div className="field">
          <label htmlFor="email">{S.auth.login.emailLabel}</label>
          <input
            id="email"
            className="input"
            type="email"
            name="email"
            autoComplete="username"
            inputMode="email"
            spellCheck={false}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            aria-invalid={missing && !email.trim() ? true : undefined}
            required
          />
        </div>
        <div className="field">
          <label htmlFor="password">{S.auth.login.passwordLabel}</label>
          <input
            id="password"
            className="input"
            type={showPassword ? "text" : "password"}
            name="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            aria-invalid={missing && !password ? true : undefined}
            aria-describedby="password-note"
            required
          />
          <label className="checkbox">
            <input type="checkbox" checked={showPassword} onChange={(e) => setShowPassword(e.target.checked)} />
            {S.auth.login.showPassword}
          </label>
          <p id="password-note" className="hint">
            {S.auth.login.privacyNote}
          </p>
        </div>
        <div className="form-actions">
          <button type="submit" className="button" disabled={working} aria-describedby={working ? "login-working" : undefined}>
            {S.auth.login.submit}
          </button>
          <span id="login-working" role="status" className="muted">
            {working ? S.auth.login.working : ""}
          </span>
        </div>
      </form>

      <hr className="divider" />
      <p>
        {S.auth.login.noAccount} <Link href="/register">{S.auth.login.registerLink}</Link>
      </p>
      <p className="muted small">{S.auth.notices.memoryOnly}</p>
      <p className="muted small">{S.auth.login.demoHint}</p>
    </div>
  );
}
