"use client";
import type { ReactNode } from "react";

import { C } from "@/lib/copy";

export function Card({ title, help, aside, children, tone = "surface" }: { title?: string; help?: string; aside?: ReactNode; children: ReactNode; tone?: "surface" | "sand" }) {
  const bg = tone === "sand" ? "bg-sand border-sand-mid/40" : "bg-surface border-line shadow-[var(--shadow-soft)]";
  return (
    <section className={`${bg} border rounded-2xl p-6`}>
      {title ? (
        <div className="flex items-baseline justify-between gap-4 mb-1">
          <h2 className="text-lg font-semibold">{title}</h2>
          {aside}
        </div>
      ) : null}
      {help ? <p className="text-sm text-muted mb-4 max-w-prose">{help}</p> : null}
      {children}
    </section>
  );
}

export function Button({ children, onClick, variant = "primary", disabled, type = "button" }: { children: ReactNode; onClick?: () => void; variant?: "primary" | "secondary" | "quiet"; disabled?: boolean; type?: "button" | "submit" }) {
  const cls = {
    primary: "bg-primary text-white border-primary hover:bg-primary-strong hover:border-primary-strong",
    secondary: "bg-surface text-ink border-line hover:bg-surface-alt",
    quiet: "bg-transparent text-primary border-transparent hover:underline underline-offset-4",
  }[variant];
  return (
    <button
      type={type}
      onClick={onClick}
      disabled={disabled}
      className={`${cls} border rounded-[10px] px-4 h-11 font-semibold transition-[background-color,border-color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.98] disabled:opacity-50 disabled:active:scale-100`}
    >
      {children}
    </button>
  );
}

export function SyntheticBadge() {
  return (
    <span className="inline-flex items-center gap-2 text-sm text-faint">
      <span aria-hidden className="size-2 rounded-full bg-lavender-strong" />
      {C.synthetic}
    </span>
  );
}

export function Notice() {
  return (
    <p role="note" className="bg-surface-alt border border-hairline text-muted rounded-xl px-4 py-3 text-sm">
      {C.notEmergency}
    </p>
  );
}

export function Field({ label, hint, className = "", ...rest }: { label: string; hint?: string } & React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <label className="flex flex-col gap-2">
      {label ? <span className="text-sm font-semibold text-muted">{label}</span> : null}
      <input
        {...rest}
        className={`border border-line rounded-[10px] px-4 h-11 bg-surface font-medium placeholder:text-faint focus:border-primary transition-colors duration-150 ${className}`}
      />
      {hint ? <span className="text-sm text-muted">{hint}</span> : null}
    </label>
  );
}
