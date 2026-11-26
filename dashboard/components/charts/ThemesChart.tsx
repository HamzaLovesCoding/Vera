"use client";

// Small multiples: one mini column chart per theme, all on the same scale, so each theme's
// trend reads on its own without a crowd of colors. Themes past the top few fold into "Other".

import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { MAX_THEME_CHARTS } from "@/lib/config";
import { formatDayLong, formatDayShort } from "@/lib/format";
import { S } from "@/lib/strings";
import { themeTrends } from "@/lib/summary";
import { AXIS_LINE, ChartArea, ChartSection, GRID_STROKE, TooltipCard } from "./ChartKit";

const SMALL_TICK = { fill: "var(--text-2)", fontSize: 13 } as const;

export function ThemesChart({ rows }: { rows: { week_start: string; theme: string; count: number }[] }) {
  const trends = themeTrends(rows, MAX_THEME_CHARTS, S.themes.other);
  const all = [...trends.series, ...(trends.other ? [trends.other] : [])];
  const max = Math.max(1, ...all.flatMap((s) => s.counts));
  const lastWeek = trends.weeks[trends.weeks.length - 1];

  const summary =
    all.length === 0 ? (
      <p>{S.themes.none}</p>
    ) : (
      <>
        <p>{S.themes.summary(trends.series.length + (trends.other ? 1 : 0), trends.series[0].theme, trends.series[0].total)}</p>
        {lastWeek && (
          <ul className="small">
            {all.map((s) => (
              <li key={s.theme}>
                {S.themes.perTheme(s.theme, s.total, formatDayLong(lastWeek), s.counts[s.counts.length - 1])}
              </li>
            ))}
          </ul>
        )}
      </>
    );

  return (
    <ChartSection
      id="themes"
      title={S.themes.title}
      subtitle={S.themes.subtitle}
      summary={summary}
      table={{
        caption: S.themes.title,
        headers: [S.charts.weekColumn, ...all.map((s) => s.theme)],
        numeric: [false, ...all.map(() => true)],
        rows: trends.weeks
          .map((week, i) => [formatDayLong(week), ...all.map((s) => s.counts[i])])
          .reverse(),
      }}
    >
      {all.length > 0 && (
        <div className="small-multiples">
          {all.map((series) => {
            const isOther = trends.other !== null && series === trends.other;
            const data = trends.weeks.map((week, i) => ({ week, count: series.counts[i] }));
            return (
              <div className="small-multiple" key={series.theme}>
                <h3>{series.theme}</h3>
                <p className="muted small">{S.themes.total(series.total)}</p>
                <ChartArea height={120}>
                  <ResponsiveContainer width="100%" height="100%" minWidth={0}>
                    <BarChart
                      data={data}
                      margin={{ top: 6, right: 6, bottom: 0, left: 0 }}
                      barCategoryGap="20%"
                      accessibilityLayer={false}
                    >
                      <CartesianGrid vertical={false} stroke={GRID_STROKE} />
                      <XAxis
                        dataKey="week"
                        tickFormatter={formatDayShort}
                        tick={SMALL_TICK}
                        axisLine={AXIS_LINE}
                        tickLine={false}
                        interval="preserveStartEnd"
                        minTickGap={48}
                      />
                      <YAxis
                        domain={[0, max]}
                        allowDecimals={false}
                        tickCount={3}
                        width={28}
                        tick={SMALL_TICK}
                        axisLine={false}
                        tickLine={false}
                      />
                      <Tooltip
                        cursor={{ fill: "var(--surface-2)" }}
                        isAnimationActive={false}
                        content={({ active, payload }) => {
                          const row = payload?.[0]?.payload as { week: string; count: number } | undefined;
                          if (!active || !row) return null;
                          return (
                            <TooltipCard
                              title={`${S.charts.weekColumn} ${formatDayLong(row.week)}`}
                              rows={[
                                {
                                  label: series.theme,
                                  value: String(row.count),
                                  fillClass: isOther ? "fill-other" : "fill-series-1",
                                },
                              ]}
                            />
                          );
                        }}
                      />
                      <Bar
                        dataKey="count"
                        name={series.theme}
                        fill={isOther ? "var(--other)" : "var(--series-1)"}
                        maxBarSize={24}
                        radius={[4, 4, 0, 0]}
                        isAnimationActive={false}
                      />
                    </BarChart>
                  </ResponsiveContainer>
                </ChartArea>
              </div>
            );
          })}
        </div>
      )}
    </ChartSection>
  );
}
