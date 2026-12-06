"use client";
import { useEffect, useState } from "react";

import { api, ApiError } from "@/lib/api";
import { C } from "@/lib/copy";
import type { CopingStat, Toolkit } from "@/lib/types";
import { Card } from "./ui";

const nameOf = (id: string) => C.strategies[id]?.name ?? id;

/** The patient's "Did that help?" answers per coping idea, from the insights service. */
export function WhatHelped({ coping }: { coping: CopingStat[] | undefined }) {
  const rows = (coping ?? []).filter((c) => c.suggested > 0).sort((a, b) => (b.help_rate ?? -1) - (a.help_rate ?? -1));
  return (
    <Card title={C.helped} help={C.helpedHelp}>
      {rows.length ? (
        <table className="w-full text-sm tabular-nums">
          <thead>
            <tr className="text-left text-faint border-b border-line">
              <th className="font-medium py-2 pr-4">{C.ideaCol}</th>
              <th className="font-medium py-2 px-2 text-right">{C.suggestedCol}</th>
              <th className="font-medium py-2 px-2 text-right">{C.ratedCol}</th>
              <th className="font-medium py-2 pl-4 w-2/5">{C.scoreCol}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((c) => (
              <tr key={c.strategy} className="border-b border-hairline last:border-b-0">
                <td className="py-3 pr-4">{nameOf(c.strategy)}</td>
                <td className="py-3 px-2 text-right text-muted">{c.suggested}</td>
                <td className="py-3 px-2 text-right text-muted">{c.rated}</td>
                <td className="py-3 pl-4">
                  {c.help_rate == null ? (
                    <span className="text-faint">{C.notRated}</span>
                  ) : (
                    <div className="flex items-center gap-3">
                      <div className="h-1.5 flex-1 rounded-full bg-surface-alt overflow-hidden" aria-hidden>
                        <div className="h-full rounded-full bg-overlap" style={{ width: `${c.help_rate * 100}%` }} />
                      </div>
                      <span className="font-semibold w-10 text-right">{Math.round(c.help_rate * 100)}%</span>
                    </div>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="text-muted">{C.noCoping}</p>
      )}
    </Card>
  );
}

/** Which ideas the coach may suggest to this patient. Saved on every change (audited for the patient). */
export function ToolkitCard({ patientId, onRevoked }: { patientId: string; onRevoked: () => void }) {
  const [toolkit, setToolkit] = useState<Toolkit | null>(null);
  const [status, setStatus] = useState<"idle" | "saving" | "saved" | "failed" | "unavailable">("idle");

  useEffect(() => {
    api
      .get<Toolkit>(`/clinician/patients/${patientId}/toolkit`)
      .then(setToolkit)
      .catch((e) => (e instanceof ApiError && e.status === 403 ? onRevoked() : setStatus("unavailable")));
  }, [patientId, onRevoked]);

  async function toggle(id: string) {
    if (!toolkit) return;
    const next = toolkit.strategies.map((s) => (s.id === id ? { ...s, approved: !s.approved } : s));
    const before = toolkit;
    setToolkit({ strategies: next });
    setStatus("saving");
    try {
      const saved = await api.put<Toolkit>(`/clinician/patients/${patientId}/toolkit`, {
        approved: next.filter((s) => s.approved).map((s) => s.id),
      });
      setToolkit(saved);
      setStatus("saved");
    } catch (e) {
      if (e instanceof ApiError && e.status === 403) return onRevoked();
      setToolkit(before);
      setStatus("failed");
    }
  }

  return (
    <Card
      title={C.toolkit}
      help={C.toolkitHelp}
      aside={
        status === "saved" || status === "failed" ? (
          <span role="status" className="text-sm text-muted">
            {status === "saved" ? C.toolkitSaved : C.toolkitFailed}
          </span>
        ) : null
      }
    >
      {status === "unavailable" ? (
        <p>{C.toolkitUnavailable}</p>
      ) : !toolkit ? (
        <p className="text-muted">{C.loading}</p>
      ) : (
        <ul className="flex flex-col border-t border-hairline">
          {toolkit.strategies.map((s) => (
            <li key={s.id} className="border-b border-hairline last:border-b-0">
              <label className="flex items-start gap-3 py-3 cursor-pointer">
                <input
                  type="checkbox"
                  className="mt-1 size-4 accent-[var(--color-primary)]"
                  checked={s.approved}
                  disabled={status === "saving"}
                  onChange={() => void toggle(s.id)}
                />
                <span className="flex flex-col gap-0.5">
                  <span className="font-semibold">{nameOf(s.id)}</span>
                  <span className="text-sm text-muted">{C.strategies[s.id]?.detail}</span>
                </span>
              </label>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
