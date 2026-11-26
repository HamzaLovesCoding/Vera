import { formatNumber, formatSigned } from "@/lib/format";
import { S } from "@/lib/strings";
import { distressAverages, episodeStats } from "@/lib/summary";
import type { Summary } from "@/lib/types";

/** Headline numbers for the selected range, as plain stat tiles. */
export function KpiRow({ summary, episodeDays }: { summary: Summary; episodeDays: Summary["episodes_by_day"] }) {
  const stats = episodeStats(episodeDays);
  const averages = distressAverages(summary.distress?.avg_before, summary.distress?.avg_after, summary.distress?.pairs ?? []);
  const tiles = [
    {
      label: S.kpi.episodes,
      value: String(stats.total),
      detail: S.kpi.episodesDetail(stats.checkins, stats.reflections),
    },
    {
      label: S.kpi.avgBefore,
      value: averages.before === null ? S.kpi.noRatings : formatNumber(averages.before, 1),
      detail: S.kpi.scaleDetail,
    },
    {
      label: S.kpi.avgAfter,
      value: averages.after === null ? S.kpi.noRatings : formatNumber(averages.after, 1),
      detail: S.kpi.scaleDetail,
    },
    {
      label: S.kpi.change,
      value: averages.change === null ? S.kpi.noRatings : S.kpi.points(formatSigned(averages.change, 1)),
      detail: S.kpi.changeDetail,
    },
  ];
  return (
    <ul className="kpi-row" aria-label={S.kpi.groupLabel}>
      {tiles.map((tile) => (
        <li className="stat-tile" key={tile.label}>
          <span className="stat-tile__label">{tile.label}</span>
          <span className="stat-tile__value">{tile.value}</span>
          <span className="stat-tile__detail">{tile.detail}</span>
        </li>
      ))}
    </ul>
  );
}
