"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { registerClinician } from "@/lib/auth";
import { authErrorMessage } from "@/lib/errors";
import { session } from "@/lib/session";
import { MIN_PASSWORD_LENGTH, S } from "@/lib/strings";
import { Callout } from "./Callout";
import { PageHeading } from "./PageHeading";

type Field = "displayName" | "email" | "password" | "confirm";

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function RegisterForm() {
  const router = useRouter();
  const [displayName, setDisplayName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [invalid, setInvalid] = useState<Field[]>([]);

  useEffect(() => {
    if (error) document.getElementById("register-error")?.focus();
  }, [error]);

  function validate(): { message: string; fields: Field[] } | null {
    const empty: Field[] = [];
    if (!displayName.trim()) empty.push("displayName");
    if (!email.trim()) empty.push("email");
    if (!password) empty.push("password");
    if (!confirm) empty.push("confirm");
    if (empty.length) return { message: S.auth.errors.missingRegisterFields, fields: empty };
    if (!EMAIL_PATTERN.test(email.trim())) return { message: S.auth.errors.invalidEmail, fields: ["email"] };
    if (password.length < MIN_PASSWORD_LENGTH) return { message: S.auth.errors.passwordTooShort, fields: ["password"] };
    if (password !== confirm) return { message: S.auth.errors.passwordMismatch, fields: ["confirm"] };
    return null;
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (working) return;
    const problem = validate();
    if (problem) {
      setInvalid(problem.fields);
      setError(problem.message);
      return;
    }
    setInvalid([]);
    setError(null);
    setWorking(true);
    try {
      await registerClinician({ displayName, email, password });
      setPassword("");
      setConfirm("");
      session.setNotice(S.auth.register.welcome);
      router.replace("/account");
    } catch (e) {
      setError(authErrorMessage(e));
      setWorking(false);
    }
  }

  const isInvalid = (field: Field) => (invalid.includes(field) ? true : undefined);

  return (
    <div className="card card--narrow">
      <PageHeading>{S.auth.register.title}</PageHeading>
      <p className="page-intro">{S.auth.register.intro}</p>

      {error && (
        <div className="spaced">
          <Callout tone="amber" role="alert" id="register-error" tabIndex={-1}>
            <p>{error}</p>
          </Callout>
        </div>
      )}

      <form className="form" onSubmit={onSubmit} noValidate>
        <div className="field">
          <label htmlFor="display-name">{S.auth.register.displayNameLabel}</label>
          <p id="display-name-hint" className="hint">
            {S.auth.register.displayNameHint}
          </p>
          <input
            id="display-name"
            className="input"
            name="name"
            autoComplete="name"
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            aria-describedby="display-name-hint"
            aria-invalid={isInvalid("displayName")}
            required
          />
        </div>
        <div className="field">
          <label htmlFor="reg-email">{S.auth.register.emailLabel}</label>
          <input
            id="reg-email"
            className="input"
            type="email"
            name="email"
            autoComplete="username"
            inputMode="email"
            spellCheck={false}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            aria-invalid={isInvalid("email")}
            required
          />
        </div>
        <div className="field">
          <label htmlFor="reg-password">{S.auth.register.passwordLabel}</label>
          <p id="reg-password-hint" className="hint">
            {S.auth.register.passwordHint}
          </p>
          <input
            id="reg-password"
            className="input"
            type={showPassword ? "text" : "password"}
            name="new-password"
            autoComplete="new-password"
            minLength={MIN_PASSWORD_LENGTH}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            aria-describedby="reg-password-hint"
            aria-invalid={isInvalid("password")}
            required
          />
        </div>
        <div className="field">
          <label htmlFor="reg-confirm">{S.auth.register.confirmLabel}</label>
          <input
            id="reg-confirm"
            className="input"
            type={showPassword ? "text" : "password"}
            name="confirm-password"
            autoComplete="new-password"
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
            aria-invalid={isInvalid("confirm")}
            required
          />
          <label className="checkbox">
            <input type="checkbox" checked={showPassword} onChange={(e) => setShowPassword(e.target.checked)} />
            {S.auth.register.showPassword}
          </label>
        </div>
        <div className="form-actions">
          <button type="submit" className="button" disabled={working}>
            {S.auth.register.submit}
          </button>
          <span role="status" className="muted">
            {working ? S.auth.register.working : ""}
          </span>
        </div>
      </form>

      <hr className="divider" />
      <p>
        {S.auth.register.haveAccount} <Link href="/login">{S.auth.register.loginLink}</Link>
      </p>
      <p className="muted small">{S.auth.notices.memoryOnly}</p>
    </div>
  );
}
