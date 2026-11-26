"use client";

// Before -> after per day is a dumbbell: a light dot (before), a dark dot (after) and a thin
// gray connector, one per day. One hue in two shades (validated as an ordinal ramp).

import { Bar, CartesianGrid, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { formatDayLong, formatDayShort, formatDayWithWeekday, formatNumber } from "@/lib/format";
import { S } from "@/lib/strings";
import { dailyDistress, distressAverages, distressDirections, validPairs, type DailyDistress } from "@/lib/summary";
import type { DistressPair } from "@/lib/types";
import { AXIS_LINE, AXIS_TICK, ChartArea, ChartSection, GRID_STROKE, TooltipCard } from "./ChartKit";

const DOT = { r: 5, strokeWidth: 2, stroke: "var(--surface)" };

export function DistressChart({
  pairs,
  avgBefore,
  avgAfter,
}: {
  pairs: DistressPair[];
  avgBefore: number | null;
  avgAfter: number | null;
}) {
  const rows = dailyDistress(pairs);
  const count = validPairs(pairs).length;
  const averages = distressAverages(avgBefore, avgAfter, pairs);
  const directions = distressDirections(pairs);

  const summary =
    count === 0 ? (
      <p>{S.distress.noPairs}</p>
    ) : (
      <>
        <p>{S.distress.summary(count, formatNumber(averages.before, 1), formatNumber(averages.after, 1))}</p>
        <p>{S.distress.direction(directions.lower, directions.same, directions.higher)}</p>
      </>
    );

  return (
    <ChartSection
      id="distress"
      title={S.distress.title}
      subtitle={S.distress.subtitle}
      legend={[
        { label: S.distress.before, fillClass: "fill-before", kind: "dot" },
        { label: S.distress.after, fillClass: "fill-after", kind: "dot" },
      ]}
      summary={summary}
      table={{
        caption: S.distress.title,
        headers: [S.charts.dateColumn, S.distress.tableBefore, S.distress.tableAfter, S.distress.tableCount],
        numeric: [false, true, true, true],
        rows: rows
          .slice()
          .reverse()
          .map((r) => [formatDayLong(r.date), formatNumber(r.before, 1), formatNumber(r.after, 1), r.count]),
      }}
    >
      {rows.length > 0 && (
        <ChartArea height={280}>
          <ResponsiveContainer width="100%" height="100%" minWidth={0}>
            <ComposedChart data={rows} margin={{ top: 12, right: 8, bottom: 0, left: 0 }} barCategoryGap="20%">
              <CartesianGrid vertical={false} stroke={GRID_STROKE} />
              <XAxis
                dataKey="date"
                tickFormatter={formatDayShort}
                tick={AXIS_TICK}
                axisLine={AXIS_LINE}
                tickLine={false}
                minTickGap={28}
              />
              <YAxis
                domain={[1, 5]}
                ticks={[1, 2, 3, 4, 5]}
                allowDecimals={false}
                tick={AXIS_TICK}
                axisLine={false}
                tickLine={false}
                width={36}
              />
              <Tooltip
                cursor={{ stroke: "var(--axis)", strokeWidth: 1 }}
                isAnimationActive={false}
                content={({ active, payload, label }) => {
                  const row = payload?.[0]?.payload as DailyDistress | undefined;
                  if (!active || !row) return null;
                  return (
                    <TooltipCard
                      title={formatDayWithWeekday(String(label ?? row.date))}
                      rows={[
                        { label: S.distress.before, value: formatNumber(row.before, 1), fillClass: "fill-before" },
                        { label: S.distress.after, value: formatNumber(row.after, 1), fillClass: "fill-after" },
                      ]}
                    />
                  );
                }}
              />
              <Bar dataKey="range" fill="var(--connector)" barSize={2} isAnimationActive={false} />
              <Line
                dataKey="before"
                name={S.distress.before}
                stroke="none"
                isAnimationActive={false}
                dot={{ ...DOT, fill: "var(--before)" }}
                activeDot={{ ...DOT, r: 7, fill: "var(--before)" }}
              />
              <Line
                dataKey="after"
                name={S.distress.after}
                stroke="none"
                isAnimationActive={false}
                dot={{ ...DOT, fill: "var(--after)" }}
                activeDot={{ ...DOT, r: 7, fill: "var(--after)" }}
              />
            </ComposedChart>
          </ResponsiveContainer>
        </ChartArea>
      )}
    </ChartSection>
  );
}
