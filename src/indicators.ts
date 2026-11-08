// Tier-1 built-ins (KLineChart v9's registered indicators): several instances per pane, their
// settings in StudySchema form, and their values at a bar.
//
// v9 keys indicator instances by NAME within a pane (a second "EMA" on the candle pane is
// rejected as "Duplicate indicators", silently). To let the user stack EMA 20 + EMA 50 the
// TradingView way, a second instance runs under an alias ("EMA~2") registered from the live
// first instance: the same calc / figures / tooltip, a different name. Aliases are global
// (registerIndicator can't be undone) and reused by every chart.

import { registerIndicator } from "klinecharts";
import type { Chart } from "klinecharts";
import type { StudySchema, StudyInput, StudyStyleDef, StudyStyleValue, ValueRow } from "./types";

const ALIAS_SEP = "~";
const aliases = new Set<string>();

/** The built-in a v9 name runs: "EMA~2" → "EMA". */
export function baseName(v9name: string): string {
  const i = v9name.indexOf(ALIAS_SEP);
  return i < 0 ? v9name : v9name.slice(0, i);
}

/** A v9 name for `base` that's free on a pane (`taken` = names already there), registering
 *  an alias when `base` itself is taken. null when no alias can be made. */
export function freeName(chart: Chart, base: string, paneId: string, taken: Set<string>): string | null {
  if (!taken.has(base)) return base;
  for (let n = 2; n < 100; n++) {
    const alias = `${base}${ALIAS_SEP}${n}`;
    if (taken.has(alias)) continue;
    if (aliases.has(alias)) return alias;
    const inst = chart.getIndicatorByPaneId(paneId, base) as unknown as LiveIndicator | null;
    if (!inst || typeof inst.calc !== "function") return null;
    // the class's calc (it calls the template's, never `this`): closing over `inst` itself would
    // keep that chart's instance — and its whole result array — alive for as long as the alias
    const calc = (Object.getPrototypeOf(inst).calc ?? inst.calc) as LiveIndicator["calc"];
    registerIndicator({
      name: alias,
      shortName: base,
      series: inst.series,
      calcParams: [...(inst.calcParams ?? [])],
      figures: inst.figures,
      precision: inst.precision,
      shouldOhlc: inst.shouldOhlc,
      shouldFormatBigNumber: inst.shouldFormatBigNumber,
      minValue: inst.minValue,
      maxValue: inst.maxValue,
      regenerateFigures: inst.regenerateFigures ?? undefined,
      createTooltipDataSource: inst.createTooltipDataSource ?? undefined,
      draw: inst.draw ?? undefined,
      calc: (list: unknown, ind: unknown) => calc.call(ind, list, ind),
    } as never);
    aliases.add(alias);
    return alias;
  }
  return null;
}

/** The parts of a live v9 indicator instance TickLine reads. */
export interface LiveIndicator {
  name: string;
  shortName: string;
  series: unknown;
  precision: number;
  calcParams: unknown[];
  figures: Array<{ key: string; title?: string; type?: string }>;
  shouldOhlc: boolean;
  shouldFormatBigNumber: boolean;
  minValue: number | null;
  maxValue: number | null;
  styles: { lines?: Array<{ color?: string; size?: number; style?: string }> } | null;
  result: Array<Record<string, number | undefined>>;
  regenerateFigures: unknown;
  createTooltipDataSource: unknown;
  draw: unknown;
  calc: (list: unknown, ind: unknown) => unknown;
}

// Labels for the params of common built-ins (v9 calcParams order); others get "Length n".
const PARAM_LABELS: Record<string, string[]> = {
  BOLL: ["Length", "StdDev"],
  MACD: ["Fast", "Slow", "Signal"],
  KDJ: ["Length", "K smoothing", "D smoothing"],
  SAR: ["Start", "Step", "Max"],
  DMI: ["Length", "ADX smoothing"],
  AO: ["Fast", "Slow"],
  SMA: ["Length", "Weight"],
};
const FLOAT_PARAMS: Record<string, number[]> = { BOLL: [1], SAR: [0, 1, 2] }; // param indices that take decimals

/** Default line colours (the chart's indicator palette), rotated by `shift` so a second
 *  instance of the same indicator doesn't draw in the first one's colours. */
function palette(chart: Chart, shift = 0): string[] {
  try {
    const lines = (chart.getStyles() as { indicator?: { lines?: Array<{ color?: string }> } }).indicator?.lines ?? [];
    const cols = lines.map((l) => l.color ?? "#a78bfa");
    const k = cols.length ? shift % cols.length : 0;
    return [...cols.slice(k), ...cols.slice(0, k)];
  } catch { return []; }
}

function lineFigures(inst: LiveIndicator) {
  return inst.figures.filter((f) => (f.type ?? "line") === "line");
}
function figureLabel(f: { key: string; title?: string }): string {
  const t = (f.title ?? "").replace(/[:\s]+$/, "");
  return t || f.key.toUpperCase();
}

// A built-in's look comes from TickLine's record of the user's overrides on top of the chart
// palette — never read back from the v9 instance, whose line colour is transparent while hidden.
function lineColor(pal: string[], styles: Record<string, StudyStyleValue>, i: number): string {
  return styles[`line${i}`]?.color ?? pal[i % Math.max(1, pal.length)] ?? "#a78bfa";
}

/** A built-in instance's settings as a schema: its params as inputs (defaults = the params it
 *  was added with), its lines as styles (defaults = the chart palette). */
export function builtinSchema(chart: Chart, inst: LiveIndicator, paneOverlay: boolean, defaults: number[], shift = 0): StudySchema {
  const base = baseName(inst.name);
  const labels = PARAM_LABELS[base];
  const floats = FLOAT_PARAMS[base] ?? [];
  const params = (inst.calcParams ?? []) as number[];
  const inputs: StudyInput[] = params.map((p, i) => ({
    kind: floats.includes(i) ? "float" : "int",
    key: `p${i}`,
    label: labels?.[i] ?? (params.length > 1 ? `Length ${i + 1}` : "Length"),
    default: defaults[i] ?? p,
    min: floats.includes(i) ? 0 : 1,
    step: floats.includes(i) ? 0.1 : 1,
  }));
  const pal = palette(chart, shift);
  const styles: StudyStyleDef[] = lineFigures(inst).map((f, i) => ({
    key: `line${i}`, label: figureLabel(f), kind: "line", color: lineColor(pal, {}, i), width: 1,
  }));
  return { id: base, name: base, short: base, overlay: paneOverlay, inputs, styles };
}

/** Style overrides (by style key) → the v9 `styles.lines` array for overrideIndicator. */
export function builtinLineStyles(chart: Chart, inst: LiveIndicator, styles: Record<string, StudyStyleValue>, shift = 0) {
  const pal = palette(chart, shift);
  return lineFigures(inst).map((_, i) => {
    const o = styles[`line${i}`] ?? {};
    return {
      color: o.visible === false ? "rgba(0,0,0,0)" : lineColor(pal, styles, i),   // v9 lines can't hide on their own
      size: o.width ?? 1,
      style: o.dash ? "dashed" : "solid",
      smooth: false,
      dashedValue: [4, 3],
    };
  });
}

/** One built-in's values at data index `i`, one row per figure. */
export function builtinValues(chart: Chart, inst: LiveIndicator, i: number, styles: Record<string, StudyStyleValue> = {}, shift = 0): ValueRow[] {
  const row = inst.result?.[i] ?? {};
  const pal = palette(chart, shift);
  let line = 0;
  return inst.figures.map((f) => {
    const isLine = (f.type ?? "line") === "line";
    const color = isLine ? lineColor(pal, styles, line) : undefined;
    if (isLine) line++;
    const v = row[f.key];
    return { label: figureLabel(f), value: v == null || !Number.isFinite(v) ? null : v, color, precision: inst.precision };
  });
}
