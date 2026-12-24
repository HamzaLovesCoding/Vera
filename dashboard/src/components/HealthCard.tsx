"use client";
import { useMemo } from "react";
import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

import { C } from "@/lib/copy";
import { dayDate, fmtDate } from "@/lib/format";
import type { HealthDay } from "@/lib/types";
import { Card } from "./ui";

type Metric = keyof typeof C.healthMetrics;
const METRICS = Object.keys(C.healthMetrics) as Metric[];
// Sleep and steps start at zero because zero means something. Heart numbers don't, so their axis fits the data.
const FROM_ZERO: Metric[] = ["sleep_hours", "steps"];

const show = (m: Metric, v: number) => {
  const { unit } = C.healthMetrics[m];
  const n = m === "sleep_hours" ? v.toFixed(1) : Math.round(v).toLocaleString();
  return unit ? `${n} ${unit}` : n;
};
const shortDay = (day: string) => dayDate(day).toLocaleDateString(undefined, { month: "short", day: "numeric" });
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

/** Every day from the first to the last received, so a missing day is a gap in the line instead of a straight join. */
function fill(days: HealthDay[]): HealthDay[] {
  const byDay = new Map(days.map((d) => [d.day, d]));
  const sorted = [...byDay.keys()].sort();
  const out: HealthDay[] = [];
  for (const d = dayDate(sorted[0]), end = dayDate(sorted[sorted.length - 1]); d <= end; d.setDate(d.getDate() + 1)) {
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    out.push(byDay.get(key) ?? { day: key });
  }
  return out;
}

export function HealthCard({ days, sharing }: { days: HealthDay[]; sharing: boolean }) {
  const filled = useMemo(() => (days.length ? fill(days) : []), [days]);
  if (!sharing || !filled.length)
    return (
      <Card title={C.health}>
        <p className="text-muted">{sharing ? C.healthNone : C.healthOff}</p>
      </Card>
    );
  return (
    <Card title={C.health} help={C.healthHelp}>
      <p className="text-sm text-faint tabular-nums mb-4">{C.healthReceived(days.length, fmtDate(`${filled[filled.length - 1].day}T12:00:00`))}</p>
      <div className="grid md:grid-cols-2 gap-x-8 gap-y-8">
        {METRICS.map((m) => (
          <MetricChart key={m} metric={m} days={filled} />
        ))}
      </div>
      <details className="mt-6 border-t border-hairline pt-4">
        <summary className="text-sm font-semibold text-primary cursor-pointer w-fit">{C.healthDaily}</summary>
        <div className="mt-3 max-h-96 overflow-auto">
          <table className="w-full text-sm tabular-nums">
            <thead className="sticky top-0 bg-surface">
              <tr className="text-left text-faint">
                <th className="font-medium py-2 pr-4">{C.healthDay}</th>
                {METRICS.map((m) => (
                  <th key={m} className="font-medium py-2 pl-3 text-right">{C.healthMetrics[m].short}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {[...filled].reverse().map((d) => (
                <tr key={d.day} className="border-t border-hairline">
                  <td className="py-2 pr-4 whitespace-nowrap">{shortDay(d.day)}</td>
                  {METRICS.map((m) => (
                    <td key={m} className="py-2 pl-3 text-right whitespace-nowrap">{d[m] == null ? <span className="text-faint">–</span> : show(m, d[m])}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </Card>
  );
}

function MetricChart({ metric, days }: { metric: Metric; days: HealthDay[] }) {
  const { name } = C.healthMetrics[metric];
  const values = (ds: HealthDay[]) => ds.map((d) => d[metric]).filter((v): v is number => v != null);
  const recent = mean(values(days.slice(-7)));
  const all = mean(values(days));
  return (
    <div className="flex flex-col gap-1 min-w-0">
      <h3 className="text-sm font-semibold text-muted">{name}</h3>
      <div className="flex items-baseline justify-between gap-4 tabular-nums">
        {recent == null ? (
          <p className="text-muted">{C.healthMissing}</p>
        ) : (
          <p className="text-2xl font-semibold">
            {show(metric, recent)} <span className="text-sm font-medium text-muted">{C.healthRecent}</span>
          </p>
        )}
        {all == null ? null : <p className="text-sm text-muted whitespace-nowrap">{C.healthAverage(show(metric, all))}</p>}
      </div>
      {all == null ? null : (
        <div className="h-36" role="img" aria-label={`${name}. ${C.healthAverage(show(metric, all))}`}>
          <ResponsiveContainer>
            <LineChart data={days} margin={{ top: 8, right: 4, left: -8, bottom: 0 }}>
              <CartesianGrid stroke="rgb(31 42 58 / 0.07)" vertical={false} />
              <XAxis dataKey="day" tickFormatter={shortDay} tick={{ fill: "#6b7684", fontSize: 12 }} axisLine={false} tickLine={false} minTickGap={48} />
              <YAxis
                domain={FROM_ZERO.includes(metric) ? [0, "auto"] : ["auto", "auto"]}
                tickCount={4}
                tickFormatter={(v: number) => v.toLocaleString()}
                tick={{ fill: "#6b7684", fontSize: 12 }}
                axisLine={false}
                tickLine={false}
                width={52}
              />
              <Tooltip
                contentStyle={{ borderRadius: 10, border: "1px solid rgb(31 42 58 / 0.12)", boxShadow: "0 1px 2px rgb(27 36 53 / 0.05)", fontSize: 13 }}
                itemStyle={{ color: "#1f2a3a" }}
                cursor={{ stroke: "rgb(31 42 58 / 0.2)" }}
                labelFormatter={(day) => fmtDate(`${String(day)}T12:00:00`)}
                formatter={(v) => [show(metric, Number(v)), name]}
              />
              <ReferenceLine y={all} stroke="#556273" strokeWidth={1.5} strokeDasharray="6 4" />
              {/* A day on its own between two gaps has no line to belong to, so it needs a dot to be seen at all. */}
              <Line
                dataKey={metric}
                stroke="#41598a"
                strokeWidth={2}
                activeDot={{ r: 4 }}
                isAnimationActive={false}
                dot={({ cx, cy, index }: { cx?: number; cy?: number; index?: number }) => {
                  const i = index ?? 0;
                  const alone = days[i]?.[metric] != null && days[i - 1]?.[metric] == null && days[i + 1]?.[metric] == null;
                  return alone ? <circle key={i} cx={cx} cy={cy} r={4} fill="#41598a" /> : <g key={i} />;
                }}
              />
            </LineChart>
          </ResponsiveContainer>
        </div>
      )}
    </div>
  );
}
