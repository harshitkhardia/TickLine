// Studies — host-computed indicators that declare their settings (StudySchema), drawn as
// shapes / series on one chart. Pure helpers here; ChartController owns the instances.
//
//   inputs  → StudyProvider.compute() (a change re-computes)
//   styles  → applied here on top of the result's shapes (a change only redraws)
//   values  → the Data window / legend, looked up by bar time

import type {
  Shape, StudySchema, StudyInputValue, StudyStyleDef, StudyStyleValue, StudyResult, ValueRow,
  StudyInstanceId, StudyStatus, PaneId, SeriesId,
} from "./types";
import type { StudyProvider } from "./adapters";

export interface StudyRec {
  id: StudyInstanceId;
  studyId: string;
  schema: StudySchema | null;           // null until the provider's catalog arrives
  inputs: Record<string, StudyInputValue>;
  styles: Record<string, StudyStyleValue>;
  visible: boolean;
  status: StudyStatus;
  error?: string;
  result: StudyResult | null;
  seq: number;                          // guards against an older compute landing last
  key?: string;                         // symbol / period / inputs of the result held or in flight
  known?: number;   // the result was computed in replay, up to this instant (undefined: from everything)
  span?: { from: number; to: number };  // the range that result covers (a narrower one reuses it)
  target?: string;                      // "symbol|period" that request was for
  paneId: PaneId;                       // where its series go ("candle_pane" for overlays)
  seriesIds: SeriesId[];                // the series currently plotted for it
}

/** Catalog per provider, fetched once. */
const catalogs = new WeakMap<StudyProvider, Promise<Map<string, StudySchema>>>();
export function studyCatalog(p: StudyProvider): Promise<Map<string, StudySchema>> {
  let c = catalogs.get(p);
  if (!c) {
    c = p.list().then((l) => new Map(l.map((s) => [s.id, s])));
    c.catch(() => catalogs.delete(p));   // a failed fetch may be retried
    catalogs.set(p, c);
  }
  return c;
}

/** The schema's defaults, overlaid with the given inputs (unknown keys are dropped). */
export function resolveInputs(schema: StudySchema, given: Record<string, StudyInputValue> = {}): Record<string, StudyInputValue> {
  const out: Record<string, StudyInputValue> = {};
  for (const i of schema.inputs) out[i.key] = given[i.key] ?? i.default;
  return out;
}

/** Style overrides with a patch merged in per key; a `null` key drops that override. */
export function mergeStyles(cur: Record<string, StudyStyleValue>, patch: Record<string, StudyStyleValue | null>): Record<string, StudyStyleValue> {
  const out = { ...cur };
  for (const [k, v] of Object.entries(patch)) {
    if (v == null) delete out[k];
    else out[k] = v;
  }
  return out;
}

/** A style key's effective style: the schema's default + the user's override. */
export function effectiveStyle(schema: StudySchema | null, styles: Record<string, StudyStyleValue>, key: string): StudyStyleDef | null {
  const def = schema?.styles?.find((s) => s.key === key);
  if (!def) return null;
  return { ...def, ...styles[key] };
}

/** The result's shapes with the user's styles applied; shapes of a hidden style are dropped. */
export function styledShapes(schema: StudySchema | null, styles: Record<string, StudyStyleValue>, shapes: Shape[]): Shape[] {
  const out: Shape[] = [];
  const cache = new Map<string, StudyStyleDef | null>();
  const get = (k: string) => { if (!cache.has(k)) cache.set(k, effectiveStyle(schema, styles, k)); return cache.get(k)!; };
  for (const s of shapes) {
    const st = s.style ? get(s.style) : null;
    if (!st) { out.push(s); continue; }
    if (st.visible === false) continue;
    // a segment under a box style (a zone's edge line) takes the box's border colour
    if (s.kind === "segment") out.push({ ...s, color: st.color ?? st.border ?? s.color, width: st.width ?? s.width, dash: st.dash ?? s.dash });
    else if (s.kind === "box") {
      out.push({
        ...s, fill: st.fill ?? s.fill, border: st.border ?? s.border,
        // the style's text settings win (an empty text hides the label)
        label: st.text != null ? st.text || undefined : s.label, labelColor: st.textColor ?? s.labelColor,
        labelV: st.textV ?? s.labelV, labelH: st.textH ?? s.labelH,
      });
    }
    else out.push({ ...s, color: st.color ?? s.color });
  }
  return out;
}

/** Index of the last entry with ts <= t (-1 if none). */
function atOrBefore(ts: number[], t: number): number {
  let lo = 0, hi = ts.length - 1, ans = -1;
  while (lo <= hi) { const mid = (lo + hi) >> 1; if (ts[mid] <= t) { ans = mid; lo = mid + 1; } else hi = mid - 1; }
  return ans;
}

/** The study's declared values at bar time `t` (the latest known at or before it). */
export function studyValues(rec: StudyRec, t: number): ValueRow[] {
  const defs = rec.schema?.values ?? [];
  const res = rec.result?.values ?? [];
  return defs.map((d) => {
    const col = res.find((c) => c.key === d.key);
    const i = col ? atOrBefore(col.ts, t) : -1;
    return { label: d.label, value: i >= 0 ? col!.v[i] ?? null : null, precision: d.precision };
  });
}

/** "CPrice 1m 5" — the legend / object-tree name: short name + input values. */
export function studyTitle(schema: StudySchema | null, studyId: string, inputs: Record<string, StudyInputValue>): string {
  if (!schema) return studyId;
  // an input with legend: false (an indicator's Show toggles) stays out of the title
  const vals = schema.inputs.filter((i) => !(i.kind === "bool" && i.legend === false)).map((i) => {
    const v = inputs[i.key];
    return typeof v === "boolean" ? (v ? "on" : "off") : String(v);
  });
  return [schema.short ?? schema.name, ...vals].join(" ");
}
