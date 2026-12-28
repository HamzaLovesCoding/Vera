"use client";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

import { api, ApiError } from "@/lib/api";
import { C } from "@/lib/copy";
import { decryptText, openEnvelope } from "@/lib/e2e";
import { fmtDateTime, weekStart } from "@/lib/format";
import { useSession } from "@/lib/session";
import type { Insights, Reflection, Summary } from "@/lib/types";
import { axis, GRID, legend, tooltip } from "./chartStyle";
import { ToolkitCard, WhatHelped } from "./CopingCards";
import { EarlySignsCard } from "./EarlySignsCard";
import { HealthCard } from "./HealthCard";
import { VeraMark } from "./Logo";
import { DistressCard, HARDER_FROM, SleepDistressCard, SoundsCard, TimeOfDayCard } from "./PatternCards";
import { Button, Card, Notice, SyntheticBadge } from "./ui";

// Voice leads in the accent; the other types are the logo's lighter tones and a
// neutral, so neighbours differ in lightness as well as hue (no red).
const TYPE_COLORS: Record<string, string> = { voice: "#41598a", vision: "#a99ddf", misreading: "#9cc4b6", other: "#cfd6dc" };

const label = (iso: string) => new Date(iso + "T00:00:00").toLocaleDateString(undefined, { month: "short", day: "numeric" });
const avg = (xs: number[]) => (xs.length ? Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 10) / 10 : null);

type InsightResponse = { enabled: boolean; insights: Insights | null; stale?: boolean };

export function PatientView() {
  const { id } = useParams<{ id: string }>();
  const identity = useSession((s) => s.identity);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [insights, setInsights] = useState<InsightResponse | null>(null);
  const [reflections, setReflections] = useState<{ r: Reflection; text: string | null }[] | null>(null);
  const [revoked, setRevoked] = useState(false);
  const onRevoked = useCallback(() => setRevoked(true), []);
  const [error, setError] = useState<string | null>(null);

  const guard = useCallback((e: unknown) => {
    if (e instanceof ApiError && e.status === 403) setRevoked(true);
    else setError(C.network);
  }, []);

  const loadSummary = useCallback(() => api.get<Summary>(`/clinician/patients/${id}/summary?days=60`).then(setSummary).catch(guard), [id, guard]);
  const [insightsFailed, setInsightsFailed] = useState(false);
  const insightRequest = useRef(0);
  const loadInsights = useCallback(
    (refresh = false) => {
      const request = ++insightRequest.current;
      return api
        .get<InsightResponse>(`/clinician/patients/${id}/insights${refresh ? "?refresh=true" : ""}`)
        .then((r) => {
          if (request !== insightRequest.current) return;
          setInsights(r);
          setInsightsFailed(false);
        })
        .catch((e) => {
          if (request !== insightRequest.current) return;
          if (e instanceof ApiError && e.status === 403) return setRevoked(true);
          setInsights(null);
          setInsightsFailed(true);
        });
    },
    [id],
  );

  useEffect(() => {
    void loadSummary();
    void loadInsights();
  }, [loadSummary, loadInsights]);

  // Notice a revoke quickly without re-reading data (which would add audit entries):
  // the envelope endpoint checks the grant but isn't logged as a view.
  useEffect(() => {
    const t = setInterval(() => void api.get(`/keys/envelopes?patient_id=${id}`).catch(guard), 20000);
    return () => clearInterval(t);
  }, [id, guard]);

  async function showReflections() {
    try {
      const [rows, envs] = await Promise.all([
        api.get<Reflection[]>(`/clinician/patients/${id}/reflections`),
        api.get<{ key_version: number; sealed_key: string }[]>(`/keys/envelopes?patient_id=${id}`),
      ]);
      const keys = new Map(envs.map((e) => [e.key_version, identity ? openEnvelope(e.sealed_key, identity) : null]));
      setReflections(
        rows.map((r) => {
          const k = keys.get(r.text.key_version);
          try {
            return { r, text: k ? decryptText(r.text, k, id, "entry") : null };
          } catch {
            return { r, text: null };
          }
        }),
      );
    } catch (e) {
      guard(e);
    }
  }

  const charts = useMemo(() => {
    if (!summary) return null;
    const end = new Date();
    const weeks: string[] = [];
    for (let d = new Date(end.getTime() - summary.window_days * 86400_000); d <= end; d = new Date(d.getTime() + 7 * 86400_000)) {
      const w = weekStart(d);
      if (!weeks.includes(w)) weeks.push(w);
    }
    if (!weeks.includes(weekStart(end))) weeks.push(weekStart(end));

    const sleepByWeek = new Map<string, number[]>();
    for (const h of summary.health) {
      if (h.sleep_hours == null) continue;
      const w = weekStart(new Date(h.day + "T12:00:00"));
      sleepByWeek.set(w, [...(sleepByWeek.get(w) ?? []), h.sleep_hours]);
    }
    const episodes = weeks.map((w) => {
      const es = summary.entries.filter((e) => weekStart(new Date(e.at)) === w);
      return {
        week: label(w),
        voice: es.filter((e) => e.type === "voice").length,
        misreading: es.filter((e) => e.type === "misreading").length,
        vision: es.filter((e) => e.type === "vision").length,
        other: es.filter((e) => e.type === "other").length,
        sleep: avg(sleepByWeek.get(w) ?? []),
        distress: avg(es.map((e) => e.distress)),
        n: es.length,
      };
    });

    const beforeAfter = weeks
      .map((w) => {
        const cs = summary.checkins.filter((c) => weekStart(new Date(c.at)) === w && c.distress_before && c.distress_after);
        return {
          week: label(w),
          before: avg(cs.map((c) => c.distress_before!)),
          after: avg(cs.map((c) => c.distress_after!)),
          n: cs.length,
        };
      })
      .filter((x) => x.n > 0);

    const trig = new Map<string, { count: number; harder: number }>();
    for (const e of summary.entries)
      for (const t of new Set(e.triggers)) {
        const c = trig.get(t) ?? { count: 0, harder: 0 };
        trig.set(t, { count: c.count + 1, harder: c.harder + (e.distress >= HARDER_FROM ? 1 : 0) });
      }
    const triggers = [...trig.entries()].map(([trigger, c]) => ({ trigger, ...c })).sort((a, b) => b.count - a.count);

    // Themes as a table: the window split in two halves, so a shift reads as a plain count.
    const half = Math.floor(summary.window_days / 2);
    const cut = end.getTime() - half * 86400_000;
    const themeCounts = new Map<string, { recent: number; earlier: number }>();
    for (const e of summary.entries) {
      const c = themeCounts.get(e.theme) ?? { recent: 0, earlier: 0 };
      if (new Date(e.at).getTime() >= cut) c.recent += 1;
      else c.earlier += 1;
      themeCounts.set(e.theme, c);
    }
    const themes = [...themeCounts.entries()]
      .map(([theme, c]) => ({ theme, ...c }))
      .sort((a, b) => b.recent + b.earlier - (a.recent + a.earlier));

    const rated = summary.checkins.filter((c) => c.distress_before && c.distress_after);
    const change = rated.length ? rated.reduce((a, c) => a + (c.distress_after! - c.distress_before!), 0) / rated.length : null;
    const by = (sign: number) => rated.filter((c) => Math.sign(c.distress_after! - c.distress_before!) === sign).length;
    const after = { lower: by(-1), same: by(0), higher: by(1) };
    return { episodes, beforeAfter, triggers, themes, half, cut, change, after, hasSleep: sleepByWeek.size > 0 };
  }, [summary]);

  if (revoked) {
    return (
      <div className="flex flex-col gap-4">
        <BackLink />
        <Card tone="sand"><p>{C.revoked}</p></Card>
      </div>
    );
  }
  if (error) return <p role="alert">{error}</p>;
  if (!summary || !charts) return <p className="text-muted">{C.loading}</p>;

  const maxTrigger = charts.triggers[0]?.count ?? 1;

  return (
    <div className="rise flex flex-col gap-6">
      <div className="flex flex-col gap-3">
        <BackLink />
        <header className="flex flex-col gap-2">
          <h1 className="text-4xl">{summary.patient.name}</h1>
          <div className="flex items-center gap-x-4 gap-y-1 flex-wrap">
            {summary.patient.is_synthetic ? <SyntheticBadge /> : null}
            <span className="text-sm text-muted tabular-nums">
              {C.windowLabel(summary.window_days)} · {C.entriesCount(summary.entries.length)} · {C.checkinsCount(summary.checkins.length)}
            </span>
          </div>
        </header>
      </div>
      <Notice />

      <Card title={C.flags} help={C.flagsHelp}>
        {insightsFailed ? (
          <>
            <p role="alert">{C.insightsUnavailable}</p>
            <Button variant="secondary" onClick={() => void loadInsights(true)}>{C.refresh}</Button>
          </>
        ) : !insights ? (
          <p className="text-muted">{C.loading}</p>
        ) : !insights.enabled ? (
          <p>{C.analysisOff}</p>
        ) : (
          <>
            {insights.stale ? <p role="alert">{C.insightsStale}</p> : null}
            {insights.insights?.baseline_flags.length ? (
              <ul className="flex flex-col border-t border-hairline">
                {insights.insights.baseline_flags.map((f) => (
                  <li key={f.title} className="flex gap-4 py-4 border-b border-hairline">
                    {/* The mark's two circles: what was logged, set against the patient's own baseline. */}
                    <VeraMark size={20} bare className="shrink-0 mt-0.5" />
                    <div className="flex flex-col gap-1">
                      <p className="font-semibold">{f.title}</p>
                      <p className="text-sm text-muted tabular-nums">{f.detail}</p>
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <p>{C.noFlags}</p>
            )}
            <div className="flex items-center justify-between gap-4 mt-4 flex-wrap">
              <span className="text-sm text-faint tabular-nums">
                {insights.insights ? C.generated(fmtDateTime(insights.insights.generated_at)) : null}
              </span>
              <Button variant="secondary" onClick={() => void loadInsights(true)}>{C.refresh}</Button>
            </div>
          </>
        )}
      </Card>

      {/* The flags card above already says so when analysis is off, loading or unavailable. */}
      {insights?.enabled && insights.insights ? <EarlySignsCard early={insights.insights.early_signs} /> : null}

      <div className="grid lg:grid-cols-2 gap-6">
        {insights?.enabled ? (
          <WhatHelped coping={insights.insights?.coping} />
        ) : (
          <Card title={C.helped} help={C.helpedHelp}>
            <p className="text-muted">{insightsFailed ? C.insightsUnavailable : insights ? C.analysisOff : C.loading}</p>
          </Card>
        )}
        <ToolkitCard patientId={id} onRevoked={onRevoked} />
      </div>

      <Card title={C.episodes} help={C.episodesHelp}>
        <div className="h-80" role="img" aria-label={C.episodes}>
          <ResponsiveContainer>
            <ComposedChart data={charts.episodes} margin={{ top: 8, right: 0, left: -16, bottom: 0 }}>
              <CartesianGrid stroke={GRID} vertical={false} />
              <XAxis dataKey="week" {...axis} allowDuplicatedCategory={false} />
              <YAxis yAxisId="n" allowDecimals={false} {...axis} />
              {charts.hasSleep ? <YAxis yAxisId="sleep" orientation="right" domain={[0, 10]} unit="h" {...axis} /> : null}
              <Tooltip {...tooltip} />
              <Legend {...legend} />
              {(["voice", "vision", "misreading", "other"] as const).map((t, i, all) => (
                <Bar
                  key={t}
                  yAxisId="n"
                  dataKey={t}
                  name={C.type[t]}
                  stackId="a"
                  fill={TYPE_COLORS[t]}
                  maxBarSize={36}
                  radius={i === all.length - 1 ? [4, 4, 0, 0] : 0}
                />
              ))}
              {charts.hasSleep ? (
                <Line yAxisId="sleep" dataKey="sleep" name={C.sleepLine} stroke="#2c6152" strokeWidth={2} dot={false} connectNulls />
              ) : null}
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      </Card>

      <div className="grid lg:grid-cols-[3fr_2fr] gap-6">
        <DistressCard summary={summary} weeks={charts.episodes} half={charts.half} cut={charts.cut} />
        <TimeOfDayCard summary={summary} />
      </div>

      <HealthCard days={summary.health} sharing={summary.patient.health_sharing_enabled} />

      <div className="grid lg:grid-cols-[3fr_2fr] gap-6">
        <Card title={C.beforeAfter} help={C.beforeAfterHelp}>
          <p className="text-sm font-semibold tabular-nums mb-2">{C.avgChange(charts.change)}</p>
          {charts.change == null ? null : (
            <p className="text-sm text-muted tabular-nums mb-2">{C.afterCounts(charts.after.lower, charts.after.same, charts.after.higher)}</p>
          )}
          {charts.beforeAfter.length ? (
            <div className="h-56" role="img" aria-label={C.beforeAfter}>
              <ResponsiveContainer>
                <LineChart data={charts.beforeAfter} margin={{ top: 8, right: 8, left: -24, bottom: 0 }}>
                  <CartesianGrid stroke={GRID} vertical={false} />
                  <XAxis dataKey="week" {...axis} allowDuplicatedCategory={false} />
                  <YAxis domain={[1, 5]} ticks={[1, 2, 3, 4, 5]} {...axis} />
                  <Tooltip {...tooltip} cursor={{ stroke: GRID }} />
                  <Legend {...legend} />
                  <Line dataKey="before" name={C.before} stroke="#a3adb8" strokeWidth={2} dot={{ r: 3 }} />
                  <Line dataKey="after" name={C.after} stroke="#41598a" strokeWidth={2} dot={{ r: 3 }} />
                </LineChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <p className="text-muted">{C.noCheckins}</p>
          )}
        </Card>

        <Card title={C.triggers} help={C.triggersHelp}>
          {charts.triggers.length ? (
            <ol className="flex flex-col gap-3">
              {charts.triggers.map((t) => (
                <li key={t.trigger} className="flex flex-col gap-1">
                  <div className="flex justify-between gap-4 text-sm">
                    <span>{t.trigger}</span>
                    <span className="text-muted tabular-nums whitespace-nowrap">{C.triggerCount(t.count, t.harder)}</span>
                  </div>
                  <div className="h-1.5 rounded-full bg-surface-alt overflow-hidden" aria-hidden>
                    <div className="h-full rounded-full bg-overlap" style={{ width: `${(t.count / maxTrigger) * 100}%` }} />
                  </div>
                </li>
              ))}
            </ol>
          ) : (
            <p className="text-muted">{C.noTriggers}</p>
          )}
        </Card>
      </div>

      <div className="grid lg:grid-cols-2 gap-6">
        <SoundsCard checkins={summary.checkins} />
        <SleepDistressCard summary={summary} />
      </div>

      <Card title={C.themes} help={C.themesHelp(charts.half)}>
        <div className="overflow-x-auto">
          <table className="w-full text-sm tabular-nums">
            <thead>
              <tr className="text-left text-faint border-b border-line">
                <th className="font-medium py-2 pr-4">{C.themeCol}</th>
                <th className="font-medium py-2 px-4 text-right">{C.recentCol(charts.half)}</th>
                <th className="font-medium py-2 px-4 text-right">{C.earlierCol(charts.half)}</th>
                <th className="font-medium py-2 pl-4 text-right">{C.changeCol}</th>
              </tr>
            </thead>
            <tbody>
              {charts.themes.map((t) => {
                const d = t.recent - t.earlier;
                return (
                  <tr key={t.theme} className="border-b border-hairline last:border-b-0">
                    <td className="py-3 pr-4">{t.theme}</td>
                    <td className="py-3 px-4 text-right font-semibold">{t.recent}</td>
                    <td className="py-3 px-4 text-right text-muted">{t.earlier}</td>
                    <td className="py-3 pl-4 text-right text-muted">{d === 0 ? C.noChange : d > 0 ? `+${d}` : `−${-d}`}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>

      <Card title={C.reflections} help={C.reflectionsHelp}>
        {!reflections ? (
          <Button variant="secondary" onClick={showReflections}>{C.showReflections}</Button>
        ) : (
          <ul className="flex flex-col max-h-[32rem] overflow-y-auto border-t border-hairline">
            {reflections.map(({ r, text }) => (
              <li key={r.id} className="flex flex-col gap-1 py-4 border-b border-hairline last:border-b-0">
                <p className="text-sm text-faint tabular-nums">
                  {fmtDateTime(r.at)} · {C.type[r.fields.type] ?? r.fields.type} · {r.fields.theme} · {C.distress(r.fields.distress)}
                  {r.fields.perceived_location ? ` · ${C.where[r.fields.perceived_location] ?? ""}` : ""}
                </p>
                <p>{text ?? <span className="text-muted">{C.cantDecrypt}</span>}</p>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}

function BackLink() {
  return (
    <Link href="/patients" className="text-sm text-muted hover:text-ink transition-colors duration-150 w-fit">
      {C.back}
    </Link>
  );
}
