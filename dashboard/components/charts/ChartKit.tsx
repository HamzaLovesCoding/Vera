"use client";

// Shared pieces for every chart: a section card with a title, a plain-language summary that
// screen readers (and everyone else) can read, a legend for 2+ series, and a table view of
// every number, so no value is reachable only by hovering.

import type { ReactNode } from "react";
import { S } from "@/lib/strings";

export type SwatchKind = "rect" | "dot" | "line";

export interface LegendItem {
  label: string;
  fillClass: string;
  kind?: SwatchKind;
}

export function Legend({ items }: { items: LegendItem[] }) {
  return (
    <ul className="legend" aria-label={S.charts.legend}>
      {items.map((item) => (
        <li key={item.label}>
          <span
            className={`swatch ${item.fillClass} ${item.kind === "dot" ? "swatch--dot" : item.kind === "line" ? "swatch--line" : ""}`}
            aria-hidden="true"
          />
          {item.label}
        </li>
      ))}
    </ul>
  );
}

export interface TableSpec {
  caption: string;
  headers: string[];
  /** Which columns are numbers (right-aligned). */
  numeric?: boolean[];
  rows: (string | number)[][];
}

export function DataTable({ table }: { table: TableSpec }) {
  return (
    <div className="table-scroll" tabIndex={0} role="region" aria-label={table.caption}>
      <table>
        <caption>{table.caption}</caption>
        <thead>
          <tr>
            {table.headers.map((h, i) => (
              <th key={h} scope="col" className={table.numeric?.[i] ? "num" : undefined}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {table.rows.map((row, r) => (
            <tr key={r}>
              {row.map((cell, i) =>
                i === 0 ? (
                  <th key={i} scope="row">
                    {cell}
                  </th>
                ) : (
                  <td key={i} className={table.numeric?.[i] ? "num" : undefined}>
                    {cell}
                  </td>
                ),
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** A section card holding one chart, its summary and its table view. */
export function ChartSection({
  id,
  title,
  subtitle,
  legend,
  summary,
  table,
  children,
}: {
  id: string;
  title: string;
  subtitle?: string;
  legend?: LegendItem[];
  summary?: ReactNode;
  table?: TableSpec | null;
  children?: ReactNode;
}) {
  return (
    <section className="section-card" id={id} aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`}>{title}</h2>
      {subtitle && <p className="section-subtitle">{subtitle}</p>}
      {legend && legend.length > 1 && <Legend items={legend} />}
      {children}
      {summary && <div className="chart-summary">{summary}</div>}
      {table && table.rows.length > 0 && (
        <details className="chart-table">
          <summary>{S.charts.showTable}</summary>
          <DataTable table={table} />
        </details>
      )}
    </section>
  );
}

/** The chart drawing itself is decorative for assistive tech: the summary and table carry it. */
export function ChartArea({ height, children }: { height: number; children: ReactNode }) {
  return (
    <div className="chart-area" style={{ height }}>
      {children}
    </div>
  );
}

export interface TooltipRow {
  label: string;
  value: string;
  fillClass: string;
  kind?: SwatchKind;
}

/** Tooltip body: values lead (bold), series names follow; a short line key marks the series. */
export function TooltipCard({ title, rows }: { title: string; rows: TooltipRow[] }) {
  return (
    <div className="chart-tooltip">
      <div className="chart-tooltip__label">{title}</div>
      {rows.length === 0 && <div className="chart-tooltip__name">{S.charts.tooltipNoData}</div>}
      {rows.map((row) => (
        <div className="chart-tooltip__row" key={row.label}>
          <span className={`swatch swatch--line ${row.fillClass}`} aria-hidden="true" />
          <span className="chart-tooltip__value">{row.value}</span>
          <span className="chart-tooltip__name">{row.label}</span>
        </div>
      ))}
    </div>
  );
}

// Axis and grid styling shared by all charts: recessive hairlines, secondary-ink labels.
export const AXIS_TICK = { fill: "var(--text-2)", fontSize: 14 } as const;
export const AXIS_LINE = { stroke: "var(--axis)" } as const;
export const GRID_STROKE = "var(--grid)";
