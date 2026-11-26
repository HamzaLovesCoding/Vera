"use client";

// Ranked horizontal bars, one hue, largest first, value at the bar tip.

import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { joinList } from "@/lib/format";
import { S } from "@/lib/strings";
import { AXIS_LINE, AXIS_TICK, ChartArea, ChartSection, GRID_STROKE, TooltipCard } from "./ChartKit";

const MAX_TRIGGERS = 8;
const MAX_LABEL = 22;

function TriggerTick(props: { x?: number; y?: number; payload?: { value?: string } }) {
  const { x = 0, y = 0, payload } = props;
  const full = String(payload?.value ?? "");
  const shown = full.length > MAX_LABEL ? `${full.slice(0, MAX_LABEL - 1)}…` : full;
  return (
    <text x={x} y={y} dy={5} textAnchor="end" fill="var(--text-2)" fontSize={14}>
      <title>{full}</title>
      {shown}
    </text>
  );
}

export function TriggersChart({ triggers }: { triggers: { trigger: string; count: number }[] }) {
  const data = triggers
    .filter((t) => t.trigger && t.count > 0)
    .sort((a, b) => b.count - a.count || a.trigger.localeCompare(b.trigger))
    .slice(0, MAX_TRIGGERS);

  const summary =
    data.length === 0 ? (
      <p>{S.triggers.none}</p>
    ) : (
      <p>{S.triggers.summary(joinList(data.slice(0, 3).map((t) => `${t.trigger} (${S.triggers.mentions(t.count)})`)))}</p>
    );

  return (
    <ChartSection
      id="triggers"
      title={S.triggers.title}
      subtitle={S.triggers.subtitle}
      summary={summary}
      table={{
        caption: S.triggers.title,
        headers: [S.triggers.triggerColumn, S.triggers.countColumn],
        numeric: [false, true],
        rows: data.map((t) => [t.trigger, t.count]),
      }}
    >
      {data.length > 0 && (
        <ChartArea height={data.length * 40 + 40}>
          <ResponsiveContainer width="100%" height="100%" minWidth={0}>
            <BarChart layout="vertical" data={data} margin={{ top: 4, right: 48, bottom: 4, left: 8 }} barCategoryGap="25%">
              <CartesianGrid horizontal={false} stroke={GRID_STROKE} />
              <XAxis type="number" allowDecimals={false} tick={AXIS_TICK} axisLine={false} tickLine={false} />
              <YAxis
                type="category"
                dataKey="trigger"
                width={190}
                tick={<TriggerTick />}
                axisLine={AXIS_LINE}
                tickLine={false}
                interval={0}
              />
              <Tooltip
                cursor={{ fill: "var(--surface-2)" }}
                isAnimationActive={false}
                content={({ active, payload }) => {
                  const row = payload?.[0]?.payload as { trigger: string; count: number } | undefined;
                  if (!active || !row) return null;
                  return (
                    <TooltipCard
                      title={row.trigger}
                      rows={[{ label: S.triggers.countColumn, value: String(row.count), fillClass: "fill-series-1" }]}
                    />
                  );
                }}
              />
              <Bar
                dataKey="count"
                name={S.triggers.countColumn}
                fill="var(--series-1)"
                barSize={20}
                radius={[0, 4, 4, 0]}
                isAnimationActive={false}
                label={{ position: "right", fill: "var(--text)", fontSize: 14 }}
              />
            </BarChart>
          </ResponsiveContainer>
        </ChartArea>
      )}
    </ChartSection>
  );
}
