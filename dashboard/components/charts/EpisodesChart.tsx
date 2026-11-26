"use client";

import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { formatDayLong, formatDayShort, formatDayWithWeekday, formatNumber } from "@/lib/format";
import { S } from "@/lib/strings";
import { episodeStats } from "@/lib/summary";
import type { EpisodesDay } from "@/lib/types";
import { AXIS_LINE, AXIS_TICK, ChartArea, ChartSection, GRID_STROKE, TooltipCard } from "./ChartKit";

interface SegmentProps {
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  fill?: string;
  payload?: EpisodesDay;
}

/** Column path with 4px rounded top corners (square at the baseline). */
function columnPath(x: number, y: number, w: number, h: number, r: number): string {
  const rr = Math.max(0, Math.min(r, w / 2, h));
  return `M${x},${y + h} L${x},${y + rr} Q${x},${y} ${x + rr},${y} L${x + w - rr},${y} Q${x + w},${y} ${x + w},${y + rr} L${x + w},${y + h} Z`;
}

/**
 * Stacked segment: the top-most visible segment gets the rounded end, and a 2px gap in the
 * surface color separates it from the segment below.
 */
function makeSegment(position: "bottom" | "top") {
  return function Segment(props: SegmentProps) {
    const { x = 0, y = 0, width = 0, fill, payload } = props;
    let { height = 0 } = props;
    if (!payload || height <= 0 || width <= 0) return <g />;
    const isTop = position === "top" || payload.reflections === 0;
    const gapBelow = position === "top" && payload.checkins > 0;
    if (gapBelow) height = Math.max(0, height - 2);
    if (height <= 0) return <g />;
    return <path d={columnPath(x, y, width, height, isTop ? 4 : 0)} fill={fill} />;
  };
}

const BottomSegment = makeSegment("bottom");
const TopSegment = makeSegment("top");

export function EpisodesChart({ days }: { days: EpisodesDay[] }) {
  const stats = episodeStats(days);
  const summary = (
    <>
      <p>{S.episodes.summary(stats.total, stats.days, formatNumber(stats.perDay, 1))}</p>
      {stats.busiest && <p>{S.episodes.busiest(formatDayLong(stats.busiest.date), stats.busiest.count)}</p>}
      {stats.recentPerDay !== null && stats.earlierPerDay !== null && (
        <p>{S.episodes.recent(formatNumber(stats.recentPerDay, 1), formatNumber(stats.earlierPerDay, 1))}</p>
      )}
    </>
  );

  return (
    <ChartSection
      id="episodes"
      title={S.episodes.title}
      subtitle={S.episodes.subtitle}
      legend={[
        { label: S.episodes.checkins, fillClass: "fill-series-1" },
        { label: S.episodes.reflections, fillClass: "fill-series-2" },
      ]}
      summary={summary}
      table={{
        caption: S.episodes.title,
        headers: [S.charts.dateColumn, S.episodes.checkins, S.episodes.reflections, S.episodes.total],
        numeric: [false, true, true, true],
        rows: days
          .slice()
          .reverse()
          .map((d) => [formatDayLong(d.date), d.checkins, d.reflections, d.checkins + d.reflections]),
      }}
    >
      {stats.total === 0 ? (
        <p className="muted">{S.charts.noData}</p>
      ) : (
        <ChartArea height={280}>
          <ResponsiveContainer width="100%" height="100%" minWidth={0}>
            <BarChart data={days} margin={{ top: 8, right: 8, bottom: 0, left: 0 }} barCategoryGap="20%">
              <CartesianGrid vertical={false} stroke={GRID_STROKE} />
              <XAxis
                dataKey="date"
                tickFormatter={formatDayShort}
                tick={AXIS_TICK}
                axisLine={AXIS_LINE}
                tickLine={false}
                minTickGap={28}
              />
              <YAxis allowDecimals={false} tick={AXIS_TICK} axisLine={false} tickLine={false} width={36} />
              <Tooltip
                cursor={{ fill: "var(--surface-2)" }}
                isAnimationActive={false}
                content={({ active, payload, label }) => {
                  const row = payload?.[0]?.payload as EpisodesDay | undefined;
                  if (!active || !row) return null;
                  return (
                    <TooltipCard
                      title={formatDayWithWeekday(String(label ?? row.date))}
                      rows={[
                        { label: S.episodes.checkins, value: String(row.checkins), fillClass: "fill-series-1" },
                        { label: S.episodes.reflections, value: String(row.reflections), fillClass: "fill-series-2" },
                      ]}
                    />
                  );
                }}
              />
              <Bar
                dataKey="checkins"
                name={S.episodes.checkins}
                stackId="episodes"
                fill="var(--series-1)"
                maxBarSize={24}
                isAnimationActive={false}
                shape={BottomSegment}
              />
              <Bar
                dataKey="reflections"
                name={S.episodes.reflections}
                stackId="episodes"
                fill="var(--series-2)"
                maxBarSize={24}
                isAnimationActive={false}
                shape={TopSegment}
              />
            </BarChart>
          </ResponsiveContainer>
        </ChartArea>
      )}
    </ChartSection>
  );
}
