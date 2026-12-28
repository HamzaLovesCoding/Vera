"use client";
import { C } from "@/lib/copy";
import type { EarlySigns } from "@/lib/types";
import { VeraMark } from "./Logo";
import { Card } from "./ui";

/** The last two weeks next to this patient's own usual, from the insights service (docs/DECISIONS.md D56). */
export function EarlySignsCard({ early }: { early: EarlySigns | null | undefined }) {
  if (!early) {
    return (
      <Card title={C.early}>
        <p className="text-muted">{C.earlyMissing}</p>
      </Card>
    );
  }
  const areas = new Set(early.signals.filter((s) => s.changed).map((s) => s.area)).size;
  const enough = early.status !== "not_enough_data";
  return (
    <Card title={C.early} help={C.earlyHelp(early.recent_days)}>
      <p className="font-semibold">{C.earlyStatus[early.status]?.(areas)}</p>
      {enough ? (
        <div className="overflow-x-auto mt-3">
          <table className="w-full text-sm tabular-nums">
            <thead>
              <tr className="text-left text-faint border-b border-line align-bottom">
                <th className="font-medium py-2">{C.earlyCol}</th>
                <th className="font-medium py-2 pl-4 text-right">{C.earlyUsualCol}</th>
                <th className="font-medium py-2 pl-4 text-right">{C.earlyRecentCol(early.recent_days)}</th>
                <th className="font-medium py-2 pl-6 w-36">{C.changeCol}</th>
              </tr>
            </thead>
            <tbody>
              {early.signals.map((s) => {
                const { name, value } = C.earlySignals[s.key] ?? { name: s.key, value: String };
                return (
                  <tr key={s.key} className="border-b border-hairline last:border-b-0">
                    <td className={`py-3 ${s.changed ? "font-semibold" : ""}`}>{s.label ? `${name} “${s.label}”` : name}</td>
                    <td className="py-3 pl-4 text-right text-muted whitespace-nowrap">{value(s.usual, s.n_usual)}</td>
                    <td className={`py-3 pl-4 text-right whitespace-nowrap ${s.changed ? "font-semibold" : "text-muted"}`}>{value(s.recent, s.n_recent)}</td>
                    <td className="py-3 pl-6 whitespace-nowrap">
                      {s.changed ? (
                        <span className="inline-flex items-center gap-2 font-semibold">
                          <VeraMark size={16} bare />
                          {C.earlyChanged}
                        </span>
                      ) : (
                        <span className="text-faint">{C.earlySame}</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="text-sm text-muted mt-1">{C.earlyNeeds}</p>
      )}
      <p className="text-sm text-muted mt-4 max-w-prose">{C.earlyLimits}</p>
    </Card>
  );
}
