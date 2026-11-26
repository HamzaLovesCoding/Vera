"use client";

// Health overlay without a dual axis: the episode counts and each shared health metric get
// their own small chart, stacked on the same date axis, with synchronized hover. Lining the
// rows up by date is what lets patterns (like short sleep before busier days) show.

import { Bar, CartesianGrid, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { SHORT_SLEEP_MINUTES } from "@/lib/config";
import { formatCompact, formatDayLong, formatDayShort, formatDayWithWeekday, formatInteger, formatNumber } from "@/lib/format";
import { S } from "@/lib/strings";
import { hasHealthData, healthRows, metricStats, sleepEpisodeComparison, type HealthMetric, type HealthRow } from "@/lib/summary";
import type { EpisodesDay, HealthDay } from "@/lib/types";
import { Callout } from "../Callout";
import { AXIS_LINE, AXIS_TICK, ChartArea, ChartSection, GRID_STROKE, TooltipCard } from "./ChartKit";

const SYNC_ID = "health-overlay";
const Y_WIDTH = 52;
const MARGIN = { top: 8, right: 8, bottom: 0, left: 0 };

interface MetricSpec {
  key: HealthMetric;
  label: string;
  format: (value: number) => string;
  tick?: (value: number) => string;
}

const METRICS: MetricSpec[] = [
  { key: "sleepHours", label: S.health.metrics.sleep, format: (v) => formatNumber(v, 1) },
  { key: "restingHr", label: S.health.metrics.restingHr, format: (v) => formatInteger(v) },
  { key: "hrv", label: S.health.metrics.hrv, format: (v) => formatInteger(v) },
  { key: "steps", label: S.health.metrics.steps, format: (v) => formatInteger(v), tick: formatCompact },
];

function rowTooltip(title: string, label: string, value: number | null, format: (v: number) => string) {
  return (
    <TooltipCard
      title={title}
      rows={value === null ? [] : [{ label, value: format(value), fillClass: "fill-series-1" }]}
    />
  );
}

export function HealthOverlay({
  episodeDays,
  health,
  sharingEnabled,
}: {
  episodeDays: EpisodesDay[];
  health: HealthDay[];
  /** From the summary's patient settings; undefined if the backend didn't say. */
  sharingEnabled?: boolean;
}) {
  if (!hasHealthData(health)) {
    return (
      <ChartSection id="health" title={S.health.title}>
        <Callout tone="neutral">
          <p>{sharingEnabled ? S.health.noData : S.health.notShared}</p>
        </Callout>
      </ChartSection>
    );
  }

  const rows = healthRows(episodeDays, health);
  const withData = METRICS.map((m) => ({ ...m, stats: metricStats(rows, m.key) }));
  const charted = withData.filter((m) => m.stats !== null);
  const lastCharted = charted[charted.length - 1]?.key;
  const comparison = sleepEpisodeComparison(rows, SHORT_SLEEP_MINUTES);

  const summary = (
    <>
      {withData.map((m) => (
        <p key={m.key}>
          {m.stats
            ? S.health.metricSummary(m.label, m.format(m.stats.average), m.format(m.stats.min), m.format(m.stats.max), m.stats.days)
            : S.health.metricMissing(m.label)}
        </p>
      ))}
      {comparison && (
        <p>
          {S.health.sleepComparison(
            SHORT_SLEEP_MINUTES / 60,
            comparison.shortDays,
            formatNumber(comparison.shortAverage, 1),
            comparison.otherDays,
            formatNumber(comparison.otherAverage, 1),
          )}{" "}
          <span className="muted">{S.health.descriptiveNote}</span>
        </p>
      )}
    </>
  );

  const dateAxis = (show: boolean) => (
    <XAxis
      dataKey="date"
      scale="band"
      hide={!show}
      tickFormatter={formatDayShort}
      tick={AXIS_TICK}
      axisLine={AXIS_LINE}
      tickLine={false}
      minTickGap={28}
    />
  );

  return (
    <ChartSection
      id="health"
      title={S.health.title}
      subtitle={S.health.subtitle}
      summary={summary}
      table={{
        caption: S.health.title,
        headers: [S.charts.dateColumn, S.health.episodesRow, ...METRICS.map((m) => m.label)],
        numeric: [false, true, true, true, true, true],
        rows: rows
          .slice()
          .reverse()
          .map((r: HealthRow) => [
            formatDayLong(r.date),
            r.episodes,
            ...METRICS.map((m) => (r[m.key] === null ? S.common.noValue : m.format(r[m.key] as number))),
          ]),
      }}
    >
      <div className="health-row">
        <h3>{S.health.episodesRow}</h3>
        <ChartArea height={charted.length ? 110 : 140}>
          <ResponsiveContainer width="100%" height="100%" minWidth={0}>
            <ComposedChart data={rows} syncId={SYNC_ID} margin={MARGIN} barCategoryGap="20%">
              <CartesianGrid vertical={false} stroke={GRID_STROKE} />
              {dateAxis(charted.length === 0)}
              <YAxis allowDecimals={false} tickCount={3} width={Y_WIDTH} tick={AXIS_TICK} axisLine={false} tickLine={false} />
              <Tooltip
                cursor={{ fill: "var(--surface-2)" }}
                isAnimationActive={false}
                content={({ active, payload, label }) => {
                  const row = payload?.[0]?.payload as HealthRow | undefined;
                  if (!active || !row) return null;
                  return rowTooltip(formatDayWithWeekday(String(label ?? row.date)), S.health.episodesRow, row.episodes, (v) => String(v));
                }}
              />
              <Bar
                dataKey="episodes"
                name={S.health.episodesRow}
                fill="var(--series-1)"
                maxBarSize={24}
                radius={[4, 4, 0, 0]}
                isAnimationActive={false}
              />
            </ComposedChart>
          </ResponsiveContainer>
        </ChartArea>
      </div>

      {charted.map((m) => (
        <div className="health-row" key={m.key}>
          <h3>{m.label}</h3>
          <ChartArea height={m.key === lastCharted ? 140 : 110}>
            <ResponsiveContainer width="100%" height="100%" minWidth={0}>
              <ComposedChart data={rows} syncId={SYNC_ID} margin={MARGIN} accessibilityLayer={false}>
                <CartesianGrid vertical={false} stroke={GRID_STROKE} />
                {dateAxis(m.key === lastCharted)}
                <YAxis
                  domain={["auto", "auto"]}
                  tickCount={3}
                  width={Y_WIDTH}
                  tick={AXIS_TICK}
                  tickFormatter={m.tick ?? ((v: number) => m.format(v))}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip
                  cursor={{ stroke: "var(--axis)", strokeWidth: 1 }}
                  isAnimationActive={false}
                  content={({ active, payload, label }) => {
                    const row = payload?.[0]?.payload as HealthRow | undefined;
                    if (!active || !row) return null;
                    return rowTooltip(formatDayWithWeekday(String(label ?? row.date)), m.label, row[m.key], m.format);
                  }}
                />
                <Line
                  dataKey={m.key}
                  name={m.label}
                  stroke="var(--series-1)"
                  strokeWidth={2}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  dot={false}
                  activeDot={{ r: 5, fill: "var(--series-1)", stroke: "var(--surface)", strokeWidth: 2 }}
                  connectNulls={false}
                  isAnimationActive={false}
                />
              </ComposedChart>
            </ResponsiveContainer>
          </ChartArea>
        </div>
      ))}
    </ChartSection>
  );
}
