import { formatDateTime, formatSigned, joinList } from "@/lib/format";
import { S } from "@/lib/strings";
import type { InsightsResponse } from "@/lib/types";
import { Callout } from "./Callout";

/** "Flags to discuss at next appointment", from the patient's /insights (ML interface). */
export function FlagsPanel({ insights, error }: { insights: InsightsResponse | null; error: boolean }) {
  return (
    <section className="section-card" id="flags" aria-labelledby="flags-title">
      <h2 id="flags-title">{S.flags.title}</h2>
      {error || !insights ? (
        <Callout tone="neutral">
          <p>{S.flags.unavailable}</p>
        </Callout>
      ) : "disabled" in insights && insights.disabled ? (
        <Callout tone="neutral" title={S.flags.disabledTitle}>
          <p>{S.flags.disabledBody}</p>
        </Callout>
      ) : (
        <FlagsBody insights={insights as Exclude<InsightsResponse, { disabled: true }>} />
      )}
    </section>
  );
}

function FlagsBody({ insights }: { insights: Exclude<InsightsResponse, { disabled: true }> }) {
  const flags = (insights.baseline_flags ?? []).filter(Boolean);
  const triggers = (insights.top_triggers ?? []).filter(Boolean);
  const change = typeof insights.distress_change === "number" ? insights.distress_change : null;
  return (
    <>
      <p className="section-subtitle">{S.flags.intro}</p>
      {flags.length === 0 ? (
        <p>{S.flags.empty}</p>
      ) : (
        <ul className="flag-list" aria-label={S.flags.listLabel}>
          {flags.map((flag, i) => (
            <li key={i}>{flag}</li>
          ))}
        </ul>
      )}
      <dl className="facts">
        {triggers.length > 0 && (
          <>
            <dt>{S.flags.triggersLabel}</dt>
            <dd>{joinList(triggers)}</dd>
          </>
        )}
        {change !== null && (
          <>
            <dt>{S.flags.distressChangeLabel}</dt>
            <dd>{S.kpi.points(formatSigned(change, 1))}</dd>
          </>
        )}
      </dl>
      {insights.generated_at && <p className="muted small">{S.flags.generatedAt(formatDateTime(insights.generated_at))}</p>}
    </>
  );
}
