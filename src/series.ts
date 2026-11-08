// Tier-2 host-computed series (kb/ARCHITECTURE.md §4, D-T4).
//
// Each series is drawn by its own KLineChart indicator (v9 keys indicators by name within a
// pane, so two series can't share one). v9 has no way to UNregister a template, so names come
// from a pool: a template is registered once per pooled name, and its calc looks the series up
// in `live` by that name. Releasing a series drops its record (and all its points) and returns
// the name to the pool, so a long session of opening and closing charts doesn't grow forever.
//
// calc reads values by bar TIMESTAMP, so:
//   • any loaded bar gets its value, whatever paging / scroll-back has happened;
//   • a bar with no point shows a gap (never interpolated);
//   • updateSeries = upsert into the map + bump calcParams[0], which makes v9 recalc.

import { registerIndicator } from "klinecharts";
import type { SeriesMeta, SeriesPoint, SeriesSpec, PaneId } from "./types";

export interface SeriesRec {
  id: string;
  name: string;          // the pooled v9 indicator name drawing this series
  paneId: PaneId;        // resolved v9 pane id
  meta: SeriesMeta;
  spec?: SeriesSpec;     // set when the series came from a SeriesSource (re-requested on reload)
  values: Map<number, number>;
  version: number;       // calcParams[0]; bumped to force a recalc
  visible?: boolean;     // default true
  owner?: string;        // the study this line belongs to (not listed / saved on its own)
}

const DEFAULT_COLOR = "#a78bfa";
const live = new Map<string, SeriesRec>();   // pooled name → the series it currently draws
const free: string[] = [];
let counter = 0;
let pooled = 0;

/** A new series id and a pooled indicator name for it. */
export function allocSeries(): { id: string; name: string } {
  const id = `series_${++counter}`;
  let name = free.pop();
  if (!name) {
    name = `TL_SERIES_${++pooled}`;
    registerTemplate(name);
  }
  return { id, name };
}
export function bindSeries(rec: SeriesRec): void { live.set(rec.name, rec); }
/** Forget a series: its points are dropped and its name goes back to the pool. */
export function releaseSeries(rec: SeriesRec): void {
  if (live.get(rec.name) === rec) { live.delete(rec.name); free.push(rec.name); }
}

/** Upsert points (by timestamp). Non-finite values remove the point (a gap). */
export function applyPoints(values: Map<number, number>, points: SeriesPoint[]): void {
  for (const p of points) {
    if (p.value == null || !Number.isFinite(p.value)) values.delete(p.ts);
    else values.set(p.ts, p.value);
  }
}

function fmt(v: number | undefined, precision: number): string {
  return v == null || !Number.isFinite(v) ? "n/a" : v.toFixed(precision);
}

function registerTemplate(name: string): void {
  registerIndicator<{ v?: number }>({
    name,
    calcParams: [0],
    shouldFormatBigNumber: false,
    figures: [{ key: "v", title: "", type: "line" }],
    calc: (list) => {
      const rec = live.get(name);
      return list.map((k) => ({ v: rec?.values.get(k.timestamp) }));
    },
    // Legend: "<label> <value at the cursor>", without v9's "(calcParams)" suffix.
    createTooltipDataSource: ({ indicator, crosshair }) => {
      const rec = live.get(name);
      const res = indicator.result as Array<{ v?: number }>;
      const i = crosshair.dataIndex ?? res.length - 1;
      return {
        name: rec?.meta.label ?? "", calcParamsText: "", icons: [],
        values: [{ title: "", value: { text: fmt(res[i]?.v, rec?.meta.precision ?? 2), color: rec?.meta.color ?? DEFAULT_COLOR } }],
      };
    },
  });
}

/** The per-instance part passed to createIndicator: label, precision, figure type and colour. */
export function seriesInstance(rec: SeriesRec): Record<string, unknown> {
  const color = rec.meta.color ?? DEFAULT_COLOR;
  const bar = rec.meta.type === "histogram";
  return {
    name: rec.name,
    shortName: rec.meta.label,
    precision: rec.meta.precision ?? 2,
    visible: rec.visible !== false,
    calcParams: [rec.version],
    figures: [bar
      ? { key: "v", title: "", type: "bar", baseValue: 0, styles: () => ({ color }) }
      : { key: "v", title: "", type: "line" }],
    styles: { lines: [{ color, size: 1.4, style: "solid", smooth: false, dashedValue: [2, 2] }] },
  };
}
