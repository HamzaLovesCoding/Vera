"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";

import { api, ApiError } from "@/lib/api";
import { C } from "@/lib/copy";
import { fingerprint } from "@/lib/e2e";
import { fmtDate } from "@/lib/format";
import { useSession } from "@/lib/session";
import type { Grant, PatientRow } from "@/lib/types";
import { Button, Card, Field, Notice, SyntheticBadge } from "./ui";

export function PatientList() {
  const router = useRouter();
  const session = useSession();
  const [patients, setPatients] = useState<PatientRow[]>([]);
  const [pending, setPending] = useState<Grant[]>([]);
  const [code, setCode] = useState("");
  const [msg, setMsg] = useState<string | null>(null);

  const load = useCallback(
    () =>
      Promise.all([api.get<PatientRow[]>("/clinician/patients"), api.get<Grant[]>("/clinician/requests")])
        .then(([p, g]) => {
          setPatients(p);
          setPending(g.filter((x) => x.status === "pending"));
          setMsg((m) => (m === C.network ? null : m));
        })
        .catch(() => setMsg(C.network)),
    [],
  );

  useEffect(() => {
    void load();
    // Picks up approvals and revocations without a manual refresh.
    const t = setInterval(load, 15000);
    return () => clearInterval(t);
  }, [load]);

  async function request(e: React.FormEvent) {
    e.preventDefault();
    try {
      await api.post("/access/requests", { code });
      setCode("");
      setMsg(C.requested);
      void load();
    } catch (err) {
      setMsg(err instanceof ApiError ? err.detail : C.network);
    }
  }

  const code8 = session.user?.public_key ? fingerprint(session.user.public_key).split(" ") : null;

  return (
    <div className="rise flex flex-col gap-6">
      <header className="flex items-end justify-between gap-4 flex-wrap">
        <div className="flex items-baseline gap-3">
          <h1 className="text-4xl">{C.patients}</h1>
          {patients.length ? <span className="text-faint tabular-nums">{C.patientCount(patients.length)}</span> : null}
        </div>
        <Button
          variant="secondary"
          onClick={() => {
            session.clear();
            router.replace("/");
          }}
        >
          {C.signOut}
        </Button>
      </header>
      <Notice />

      <div className="grid lg:grid-cols-[3fr_2fr] gap-6">
        <Card title={C.enterCode}>
          <form onSubmit={request} className="flex gap-2 items-end mt-4">
            <div className="flex-1">
              <Field label="" placeholder="ABCD-EFGH" value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} className="font-mono tracking-wide" />
            </div>
            <Button type="submit" disabled={code.length < 8}>{C.requestAccess}</Button>
          </form>
          {msg ? <p className="mt-3 text-sm text-muted" role="status">{msg}</p> : null}
        </Card>
        {code8 ? (
          <Card title={C.securityCode} help={C.securityHelp}>
            {/* Two rows of four so the code never wraps mid-group. */}
            <p className="grid grid-cols-4 gap-x-4 gap-y-1 w-fit font-mono text-lg tabular-nums">
              {code8.map((g, i) => (
                <span key={i}>{g}</span>
              ))}
            </p>
          </Card>
        ) : null}
      </div>
      {pending.length ? (
        <Card title={C.pending}>
          <ul className="flex flex-col gap-2 mt-2">
            {pending.map((g) => (
              <li key={g.id} className="flex items-center gap-3">
                <span aria-hidden className="size-2 rounded-full bg-sand-mid" />
                {g.patient_name}
                <span className="text-sm text-faint tabular-nums">{fmtDate(g.created_at)}</span>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}

      <section className="bg-surface border border-line rounded-2xl p-2 shadow-[var(--shadow-soft)]">
        {!patients.length ? <p className="text-muted p-4">{C.noPatients}</p> : null}
        <ul className="flex flex-col">
          {patients.map((p) => (
            <li key={p.id} className="border-b border-hairline last:border-b-0">
              <Link
                href={`/patients/${p.id}`}
                className="group flex items-center gap-4 rounded-lg px-4 py-4 hover:bg-surface-alt transition-colors duration-150"
              >
                <span className="flex-1 min-w-0 flex flex-col gap-1">
                  <span className="text-lg font-semibold">{p.name}</span>
                  {p.is_synthetic ? <SyntheticBadge /> : null}
                </span>
                <span className="text-sm text-muted tabular-nums text-right">
                  <span className="text-faint">{C.lastEntry}</span> {p.last_entry_at ? fmtDate(p.last_entry_at) : C.never}
                </span>
                <span aria-hidden className="text-faint group-hover:text-primary transition-colors duration-150">→</span>
              </Link>
            </li>
          ))}
        </ul>
      </section>

    </div>
  );
}
