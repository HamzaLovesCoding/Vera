"use client";
import { useMemo } from "react";
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

import { C } from "@/lib/copy";
import { patientTime } from "@/lib/format";
import type { Summary, SummaryCheckIn } from "@/lib/types";
import { axis, GRID, tooltip } from "./chartStyle";
import { Card } from "./ui";

// The same cut-offs as the patient's Trends page (mobile/src/journal/trends.ts), so the two screens agree at an appointment.
export const HARDER_FROM = 3;
const SHORT_NIGHT_HOURS = 6;
const partOf = (h: number) => (h < 5 || h >= 22 ? "night" : h < 12 ? "morning" : h < 17 ? "afternoon" : "evening");

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
const score = (v: number | null) => (v == null ? <span className="text-faint">–</span> : v.toFixed(1));

/** `weeks` comes from the page, so a week with nothing logged is a gap here and lines up with the other charts. */
export function DistressCard({ summary, weeks, half, cut }: { summary: Summary; weeks: { week: string; distress: number | null; n: number }[]; half: number; cut: number }) {
  const ratings = summary.entries.map((e) => e.distress);
  const recent = mean(summary.entries.filter((e) => new Date(e.at).getTime() >= cut).map((e) => e.distress));
  const earlier = mean(summary.entries.filter((e) => new Date(e.at).getTime() < cut).map((e) => e.distress));
  return (
    <Card title={C.distressOverTime} help={C.distressOverTimeHelp}>
      {ratings.length ? (
        <>
          <p className="text-sm font-semibold tabular-nums mb-2">{C.distressAverage(recent, earlier, half)}</p>
          <div className="h-56" role="img" aria-label={`${C.distressOverTime}. ${C.distressAverage(recent, earlier, half)}`}>
            <ResponsiveContainer>
              <LineChart data={weeks} margin={{ top: 8, right: 8, left: -24, bottom: 0 }}>
                <CartesianGrid stroke={GRID} vertical={false} />
                <XAxis dataKey="week" {...axis} allowDuplicatedCategory={false} />
                <YAxis domain={[1, 5]} ticks={[1, 2, 3, 4, 5]} {...axis} />
                {/* The count is there because one reflection can be a whole week's average. */}
                <Tooltip {...tooltip} cursor={{ stroke: GRID }} formatter={(v, name, item) => [C.distressPoint(Number(v), item.payload.n), name]} />
                <Line dataKey="distress" name={C.averageDistress} stroke="#41598a" strokeWidth={2} dot={{ r: 3 }} />
              </LineChart>
            </ResponsiveContainer>
          </div>
          <dl className="grid grid-cols-5 gap-2 border-t border-hairline mt-4 pt-4 text-center tabular-nums">
            {C.scale.map((name, i) => (
              <div key={name} className="flex flex-col-reverse min-w-0">
                <dt className="text-xs text-muted">{`${i + 1} · ${name}`}</dt>
                <dd className="text-lg font-semibold">{ratings.filter((r) => r === i + 1).length}</dd>
              </div>
            ))}
          </dl>
        </>
      ) : (
        <p className="text-muted">{C.noReflections}</p>
      )}
    </Card>
  );
}

export function TimeOfDayCard({ summary }: { summary: Summary }) {
  const known = !!summary.time_zone_known;
  const rows = useMemo(
    () =>
      (["morning", "afternoon", "evening", "night"] as const).map((part) => {
        const ds = summary.entries.filter((e) => partOf(patientTime(e.at, known).hour) === part).map((e) => e.distress);
        return { key: part, name: C.partOfDay[part], cells: [ds.length, ds.filter((d) => d >= HARDER_FROM).length, score(mean(ds))] };
      }),
    [summary, known],
  );
  return (
    <Card title={C.timeOfDay} help={known ? C.timeOfDayHelp : C.timeOfDayHelpUnknown}>
      {summary.entries.length ? (
        <Rows head={[C.timeCol, C.reflectionsCol, C.harderCol, C.averageDistress]} rows={rows} />
      ) : (
        <p className="text-muted">{C.noReflections}</p>
      )}
    </Card>
  );
}

/** Each day counts once, however much was logged on it. */
export function SleepDistressCard({ summary }: { summary: Summary }) {
  const rows = useMemo(() => {
    const byDay = new Map<string, number[]>();
    for (const e of summary.entries) {
      const { day } = patientTime(e.at, !!summary.time_zone_known);
      byDay.set(day, [...(byDay.get(day) ?? []), e.distress]);
    }
    const short: number[] = [];
    const other: number[] = [];
    for (const h of summary.health) {
      const day = mean(byDay.get(h.day) ?? []);
      if (day == null || h.sleep_hours == null) continue;
      (h.sleep_hours < SHORT_NIGHT_HOURS ? short : other).push(day);
    }
    if (!short.length && !other.length) return null;
    return [
      { key: "short", name: C.shortNights(SHORT_NIGHT_HOURS), cells: [short.length, score(mean(short))] },
      { key: "other", name: C.otherNights(SHORT_NIGHT_HOURS), cells: [other.length, score(mean(other))] },
    ];
  }, [summary]);
  return (
    <Card title={C.sleepDistress} help={C.sleepDistressHelp}>
      {rows ? <Rows head={[C.nightCol, C.daysCol, C.averageDistress]} rows={rows} /> : <p className="text-muted">{C.sleepDistressNone}</p>}
    </Card>
  );
}

const sourceOf = (c: SummaryCheckIn) =>
  c.speech_detected == null ? "unavailable" : !c.speech_detected ? "none" : c.source_label && c.source_label in C.sources ? c.source_label : "unknown";

export function SoundsCard({ checkins }: { checkins: SummaryCheckIn[] }) {
  const rows = (Object.keys(C.sources) as (keyof typeof C.sources)[])
    .map((key) => ({ key, name: C.sources[key], n: checkins.filter((c) => sourceOf(c) === key).length }))
    .filter((r) => r.n > 0)
    .sort((a, b) => b.n - a.n);
  return (
    <Card title={C.sounds} help={C.soundsHelp}>
      {rows.length ? (
        <Rows head={[C.sourceCol, C.checkinsCol]} rows={rows.map((r) => ({ key: r.key, name: r.name, cells: [r.n] }))} />
      ) : (
        <p className="text-muted">{C.noCheckinsYet}</p>
      )}
    </Card>
  );
}

function Rows({ head, rows }: { head: string[]; rows: { key: string; name: string; cells: React.ReactNode[] }[] }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm tabular-nums">
        <thead>
          <tr className="text-left text-faint border-b border-line align-bottom">
            {head.map((h, i) => (
              <th key={h} className={`font-medium py-2 ${i ? "pl-4 text-right" : ""}`}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key} className="border-b border-hairline last:border-b-0">
              <td className="py-3">{r.name}</td>
              {r.cells.map((c, i) => (
                <td key={i} className={`py-3 pl-4 text-right ${i === r.cells.length - 1 ? "font-semibold" : "text-muted"}`}>{c}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
