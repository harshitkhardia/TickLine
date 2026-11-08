// Drawing tools — the TradingView-style set behind ChartController.draw(): one registry entry
// per tool (name, group, clicks, which settings it has, defaults), the full style every drawing
// carries, the figures each tool renders from that style, and the extra drag handles.
//
// Every user tool is a custom v9 overlay (`tlDraw_<tool>`) that reads its style from
// `extendData`, so colour / width / line style / extend / fill / middle line / text / Fib levels
// behave the same on every tool and change live (overrideOverlay({ extendData })).
//
// Handles: a tool stores `canon` points (what the user placed; what is saved). Tools with more
// handles than that (the rectangle's 8, the channel's 6) DERIVE the rest; v9 sees them as real
// points so each can be dragged, and performEventPressedMove maps a dragged handle back onto the
// stored points and re-derives the others.
//
// Open-ended tools (zig zag) draw with a large totalStep and finish on double-click or Esc;
// a finished one is re-created as `tlDraw_<tool>_done` (totalStep 2), since v9 would otherwise
// put a restored k-point path back into drawing mode.

import type { DrawStyle } from "./types";

// ---------------------------------------------------------------- style model
export type LineStyleName = "solid" | "dashed" | "dotted";
export interface LineDef { color: string; width: number; style: LineStyleName; }
export interface TextDef {
  value: string; color: string; size: number; bold: boolean; italic: boolean;
  valign: "top" | "middle" | "bottom"; halign: "left" | "center" | "right";
  bg: boolean; bgColor: string; border: boolean; borderColor: string;
}
export interface FibLevel { value: number; color: string; show: boolean; }
export type TfUnit = "seconds" | "minutes" | "hours" | "days" | "weeks" | "months";
export interface TfRule { on: boolean; min: number; max: number; }
/** Everything a drawing can be set to (the settings dialog edits this). */
export interface DrawingStyle {
  name: string;                       // shown in the object tree; "" = the tool's name
  line: LineDef;                      // the line / border
  extendLeft: boolean; extendRight: boolean;
  fill: { show: boolean; color: string };
  middle: { show: boolean; color: string; style: LineStyleName };
  text: TextDef;
  arrowStart: boolean; arrowEnd: boolean;
  levels: FibLevel[]; reverse: boolean; levelLabels: "left" | "right" | "none"; showPrices: boolean;
  pointLabels: "none" | "price" | "change";
  profitColor: string; lossColor: string;
  visibility: Record<TfUnit, TfRule>;
  locked: boolean;
}
export type DeepPartial<T> = { [K in keyof T]?: T[K] extends (infer U)[] ? U[] : T[K] extends object ? DeepPartial<T[K]> : T[K] };

export const TF_UNITS: [TfUnit, string, number][] = [
  ["seconds", "Seconds", 59], ["minutes", "Minutes", 59], ["hours", "Hours", 24],
  ["days", "Days", 366], ["weeks", "Weeks", 52], ["months", "Months", 12],
];

// TradingView's Fib retracement levels and colours
export const FIB_LEVELS: FibLevel[] = [
  { value: 0, color: "#787b86", show: true }, { value: 0.236, color: "#f23645", show: true },
  { value: 0.382, color: "#ff9800", show: true }, { value: 0.5, color: "#4caf50", show: true },
  { value: 0.618, color: "#089981", show: true }, { value: 0.786, color: "#00bcd4", show: true },
  { value: 1, color: "#787b86", show: true }, { value: 1.618, color: "#2962ff", show: true },
  { value: 2.618, color: "#f23645", show: true }, { value: 3.618, color: "#9c27b0", show: false },
  { value: 4.236, color: "#e91e63", show: false },
];

const BASE: DrawingStyle = {
  name: "",
  line: { color: "#2962ff", width: 2, style: "solid" },
  extendLeft: false, extendRight: false,
  fill: { show: false, color: "rgba(41,98,255,0.2)" },
  middle: { show: false, color: "#2962ff", style: "dashed" },
  text: {
    value: "", color: "#2962ff", size: 14, bold: false, italic: false, valign: "top", halign: "center",
    bg: false, bgColor: "rgba(41,98,255,0.15)", border: false, borderColor: "#2962ff",
  },
  arrowStart: false, arrowEnd: false,
  levels: FIB_LEVELS, reverse: false, levelLabels: "left", showPrices: true,
  pointLabels: "none",
  profitColor: "rgba(8,153,129,0.25)", lossColor: "rgba(242,54,69,0.25)",
  visibility: Object.fromEntries(TF_UNITS.map(([u, , max]) => [u, { on: true, min: 1, max }])) as Record<TfUnit, TfRule>,
  locked: false,
};

// ---------------------------------------------------------------- tool registry
export type ToolGroup = "lines" | "fib" | "shapes" | "annotation" | "measure";
/** Style-tab sections a tool shows. */
export type StyleSection = "line" | "extend" | "arrows" | "middle" | "fill" | "levels" | "position" | "pointLabels" | "textBox";
export type CoordKind = "both" | "price" | "bar";
export interface ToolDef {
  tool: string; name: string; group: ToolGroup;
  clicks: number;          // clicks to place it; 0 = open-ended (double-click / Esc finishes)
  canon: number;           // points stored; 0 = as many as were placed
  sections: StyleSection[];
  lineLabel?: string;      // "Line" by default ("Border" on the rectangle)
  text: "line" | "hline" | "vline" | "box" | "point" | null;   // where its text goes (null = no Text tab)
  coords?: CoordKind[];    // per stored point (default "both")
  pointNames?: string[];
  defaults: DeepPartial<DrawingStyle>;
}

export const TOOL_DEFS: ToolDef[] = [
  { tool: "trendline", name: "Trend line", group: "lines", clicks: 2, canon: 2, sections: ["line", "extend", "arrows"], text: "line", defaults: {} },
  { tool: "ray", name: "Ray", group: "lines", clicks: 2, canon: 2, sections: ["line", "extend", "arrows"], text: "line", defaults: { extendRight: true } },
  { tool: "extended", name: "Extended line", group: "lines", clicks: 2, canon: 2, sections: ["line", "extend", "arrows"], text: "line", defaults: { extendLeft: true, extendRight: true } },
  { tool: "arrow", name: "Arrow", group: "lines", clicks: 2, canon: 2, sections: ["line", "extend", "arrows"], text: "line", defaults: { arrowEnd: true } },
  { tool: "hline", name: "Horizontal line", group: "lines", clicks: 1, canon: 1, sections: ["line"], text: "hline", coords: ["price"],
    defaults: { line: { width: 1 }, text: { halign: "right" } } },
  { tool: "hray", name: "Horizontal ray", group: "lines", clicks: 1, canon: 1, sections: ["line"], text: "hline", defaults: { line: { width: 1 }, text: { halign: "left" } } },
  { tool: "vline", name: "Vertical line", group: "lines", clicks: 1, canon: 1, sections: ["line"], text: "vline", coords: ["bar"], defaults: { line: { width: 1 } } },
  { tool: "crossline", name: "Cross line", group: "lines", clicks: 1, canon: 1, sections: ["line"], text: null, defaults: { line: { width: 1 } } },
  { tool: "channel", name: "Parallel channel", group: "fib", clicks: 3, canon: 3, sections: ["line", "extend", "middle", "fill"], text: "box",
    coords: ["both", "both", "price"], pointNames: ["#1", "#2", "Width"],
    defaults: { middle: { show: true }, fill: { show: true }, text: { valign: "middle" } } },
  { tool: "fib", name: "Fib retracement", group: "fib", clicks: 2, canon: 2, sections: ["levels", "extend", "line"], lineLabel: "Trend line", text: null,
    defaults: { line: { color: "#787b86", width: 1, style: "dashed" }, fill: { show: true } } },
  { tool: "rect", name: "Rectangle", group: "shapes", clicks: 2, canon: 2, sections: ["line", "extend", "middle", "fill"], lineLabel: "Border", text: "box",
    defaults: { line: { color: "#9c27b0", width: 1 }, middle: { color: "#9c27b0" }, fill: { show: true, color: "rgba(156,39,176,0.2)" },
      text: { color: "#9c27b0", valign: "middle" } } },
  { tool: "zigzag", name: "Zig zag", group: "shapes", clicks: 0, canon: 0, sections: ["line", "arrows", "pointLabels"], text: null, defaults: {} },
  { tool: "brush", name: "Brush", group: "shapes", clicks: 0, canon: 0, sections: ["line"], text: null, defaults: { line: { width: 2 } } },
  { tool: "text", name: "Text", group: "annotation", clicks: 1, canon: 1, sections: ["textBox"], text: "point",
    defaults: { text: { value: "Text", valign: "middle" } } },
  { tool: "long", name: "Long position", group: "measure", clicks: 1, canon: 3, sections: ["position"], text: null,
    coords: ["both", "both", "price"], pointNames: ["Entry", "Target", "Stop"], defaults: { line: { color: "#787b86", width: 1 } } },
  { tool: "short", name: "Short position", group: "measure", clicks: 1, canon: 3, sections: ["position"], text: null,
    coords: ["both", "both", "price"], pointNames: ["Entry", "Target", "Stop"], defaults: { line: { color: "#787b86", width: 1 } } },
  { tool: "measure", name: "Date & price range", group: "measure", clicks: 2, canon: 2, sections: [], text: null, defaults: {} },
];
const DEFS = new Map(TOOL_DEFS.map((d) => [d.tool, d]));
export function toolDef(tool: string): ToolDef | undefined { return DEFS.get(tool); }
export const TOOL_GROUPS: [ToolGroup, string][] = [
  ["lines", "Lines"], ["fib", "Channels & Fibonacci"], ["shapes", "Shapes"], ["annotation", "Text"], ["measure", "Projection & measure"],
];

/** The v9 overlay a tool draws with (open-ended tools have a finished variant). */
export function overlayName(tool: string, done = false): string {
  const d = DEFS.get(tool);
  return d && d.clicks === 0 && done && tool !== "brush" ? `tlDraw_${tool}_done` : `tlDraw_${tool}`;
}
/** How many of an overlay's points are the stored ones (the rest are derived handles). */
export function canonCount(tool: string, len: number): number {
  const n = DEFS.get(tool)?.canon ?? 0;
  return n > 0 ? Math.min(n, len) : len;
}

// ---------------------------------------------------------------- style resolution
const isObj = (v: unknown): v is Record<string, unknown> => v != null && typeof v === "object" && !Array.isArray(v);
/** Deep merge (arrays and scalars replace). Never mutates its inputs. */
export function mergeStyle<T>(base: T, patch: unknown): T {
  if (!isObj(patch)) return base;
  const out: Record<string, unknown> = { ...(base as Record<string, unknown>) };
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined) continue;
    out[k] = isObj(v) && isObj(out[k]) ? mergeStyle(out[k], v) : Array.isArray(v) ? v.map((x) => (isObj(x) ? { ...x } : x)) : v;
  }
  return out as T;
}
/** Older saves wrote { color, width, dash, fillColor }. */
function fromLegacy(s: DrawStyle): DeepPartial<DrawingStyle> {
  const out: DeepPartial<DrawingStyle> = {};
  const line: DeepPartial<LineDef> = {};
  if (s.color) line.color = s.color;
  if (s.width) line.width = s.width;
  if (s.dash?.length) line.style = "dashed";
  if (Object.keys(line).length) out.line = line;
  if (s.fillColor) out.fill = { show: true, color: s.fillColor };
  return out;
}
/** The full style of a `tool` drawing: base ← tool defaults ← remembered style ← its own. */
export function resolveStyle(tool: string, style?: DrawStyle | null, template?: DeepPartial<DrawingStyle> | null): DrawingStyle {
  let s = mergeStyle(BASE, DEFS.get(tool)?.defaults);
  if (template) s = mergeStyle(s, template);
  if (style) s = mergeStyle(mergeStyle(s, fromLegacy(style)), style);
  return s;
}
export function factoryStyle(tool: string): DrawingStyle { return resolveStyle(tool); }

// ---- remembered style per tool (what new drawings start with)
const TEMPLATE_KEY = "tickline.drawing.template.";
/** The parts of a style that carry over to the next drawing (not its text, name, lock, visibility). */
export function templateOf(s: DrawingStyle): DeepPartial<DrawingStyle> {
  const { name: _n, text, visibility: _v, locked: _l, ...rest } = s;
  const { value: _t, ...textRest } = text;
  return { ...rest, text: textRest };
}
export function loadTemplate(tool: string): DeepPartial<DrawingStyle> | null {
  try { const v = localStorage.getItem(TEMPLATE_KEY + tool); return v ? JSON.parse(v) : null; } catch { return null; }
}
export function saveTemplate(tool: string, s: DrawingStyle): void {
  try { localStorage.setItem(TEMPLATE_KEY + tool, JSON.stringify(templateOf(s))); } catch { /* private mode */ }
}
export function clearTemplate(tool: string): void {
  try { localStorage.removeItem(TEMPLATE_KEY + tool); } catch { /* private mode */ }
}

// ---- visibility per timeframe
const UNIT_OF: Record<string, TfUnit> = { s: "seconds", m: "minutes", h: "hours", d: "days", D: "days", w: "weeks", W: "weeks", M: "months" };
/** Whether a drawing shows on `period` ("5m", "1h", "1d", …; unknown periods always show). */
export function visibleOnPeriod(s: DrawingStyle, period: string): boolean {
  const m = /^(\d+)?\s*([smhdDwWM])$/.exec(period.trim());
  if (!m) return true;
  const rule = s.visibility[UNIT_OF[m[2]]];
  if (!rule) return true;
  const n = m[1] ? Number(m[1]) : 1;
  return rule.on && n >= rule.min && n <= rule.max;
}

// ---------------------------------------------------------------- handles
/** A v9 point (timestamp wins over dataIndex when it renders). */
export interface V9Pt { timestamp?: number; dataIndex?: number; value?: number; }
const pt = (timestamp: number | undefined, value: number | undefined): V9Pt => ({ timestamp, value });
const midT = (a: V9Pt, b: V9Pt) => (a.timestamp != null && b.timestamp != null ? Math.round((a.timestamp + b.timestamp) / 2) : a.timestamp);
const midV = (a: V9Pt, b: V9Pt) => ((a.value ?? 0) + (b.value ?? 0)) / 2;

/** Extra handles derived from the stored points. */
export function deriveHandles(tool: string, c: V9Pt[]): V9Pt[] {
  if (tool === "rect" && c.length >= 2) {
    const [a, b] = c;
    const mv = midV(a, b), mt = midT(a, b);
    // 2 = (a.t, b.v)  3 = (b.t, a.v)  4 = left mid  5 = right mid  6 = mid on a's edge  7 = mid on b's edge
    return [pt(a.timestamp, b.value), pt(b.timestamp, a.value), pt(a.timestamp, mv), pt(b.timestamp, mv), pt(mt, a.value), pt(mt, b.value)];
  }
  if (tool === "channel" && c.length >= 3) {
    const [a, b, w] = c;
    const off = (w.value ?? 0) - (a.value ?? 0);
    // 3 = b on the parallel  4 = middle of the first line  5 = middle of the parallel
    return [pt(b.timestamp, (b.value ?? 0) + off), pt(midT(a, b), midV(a, b)), pt(midT(a, b), midV(a, b) + off)];
  }
  return [];
}

/** Map a dragged handle `i` (now at `p`) back onto the stored points. */
export function applyHandle(tool: string, c: V9Pt[], i: number, p: V9Pt): V9Pt[] {
  const out = c.map((x) => ({ ...x }));
  const t = p.timestamp, v = p.value;
  if (tool === "rect") {
    const [a, b] = out;
    if (i === 2) { if (t != null) a.timestamp = t; b.value = v; }
    else if (i === 3) { if (t != null) b.timestamp = t; a.value = v; }
    else if (i === 4) { if (t != null) a.timestamp = t; }
    else if (i === 5) { if (t != null) b.timestamp = t; }
    else if (i === 6) a.value = v;
    else if (i === 7) b.value = v;
    else if (i < 2) out[i] = { timestamp: t ?? out[i].timestamp, value: v };
    for (const x of out) delete x.dataIndex;
    return out;
  }
  if (tool === "channel") {
    const [a, b, w] = out;
    const off = (w.value ?? 0) - (a.value ?? 0);
    let newOff = off;
    if (i === 0) { a.timestamp = t ?? a.timestamp; a.value = v; }
    else if (i === 1) { b.timestamp = t ?? b.timestamp; b.value = v; }
    else if (i === 2) newOff = (v ?? 0) - (a.value ?? 0);
    else if (i === 3) newOff = (v ?? 0) - (b.value ?? 0);
    else if (i === 4) { const dv = (v ?? 0) - midV(a, b); a.value = (a.value ?? 0) + dv; b.value = (b.value ?? 0) + dv; newOff = off - dv; }
    else if (i === 5) newOff = (v ?? 0) - midV(a, b);
    out[2] = { timestamp: a.timestamp, value: (a.value ?? 0) + newOff };
    for (const x of out) delete x.dataIndex;
    return out;
  }
  if (tool === "long" || tool === "short") {
    const [e, tg, st] = out;
    if (i === 0) { e.timestamp = t ?? e.timestamp; e.value = v; }
    else if (i === 1) { tg.timestamp = t ?? tg.timestamp; tg.value = v; st.timestamp = tg.timestamp; }
    else if (i === 2) { st.timestamp = t ?? st.timestamp; st.value = v; tg.timestamp = st.timestamp; }
    for (const x of out) delete x.dataIndex;
    return out;
  }
  if (i < out.length) out[i] = { ...out[i], ...p };
  return out;
}

/** performEventPressedMove: keep the stored points and derived handles consistent (in place). */
export function syncHandles(tool: string, points: V9Pt[], index: number): void {
  const n = DEFS.get(tool)?.canon ?? 0;
  if (!n || points.length < n || !(tool === "rect" || tool === "channel" || tool === "long" || tool === "short")) return;
  const canon = applyHandle(tool, points.slice(0, n), index, points[index] ?? {});
  points.length = 0;
  points.push(...canon, ...deriveHandles(tool, canon));
}

/** The stored points of a just-placed drawing (null = keep what v9 has). `span` is the visible
 *  price range, `barMs` one bar; v9 points from interactive drawing carry dataIndex. */
export function completePoints(tool: string, pts: V9Pt[], ctx: { span: number; barMs: number }): V9Pt[] | null {
  if (tool === "rect" && pts.length >= 2) return pts.slice(0, 2).map((p) => pt(p.timestamp, p.value));
  if (tool === "channel" && pts.length >= 3) {
    const [a, b, w] = pts;
    const ia = a.dataIndex ?? 0, ib = b.dataIndex ?? 0, iw = w.dataIndex ?? ia;
    const k = ib !== ia ? (iw - ia) / (ib - ia) : 0;
    const lineV = (a.value ?? 0) + ((b.value ?? 0) - (a.value ?? 0)) * k;
    const off = (w.value ?? 0) - lineV;
    return [pt(a.timestamp, a.value), pt(b.timestamp, b.value), pt(a.timestamp, (a.value ?? 0) + off)];
  }
  if ((tool === "long" || tool === "short") && pts.length >= 1) {
    const e = pts[0];
    const ev = e.value ?? 0;
    const risk = ctx.span > 0 ? ctx.span * 0.06 : Math.abs(ev) * 0.005 || 1;
    const dir = tool === "long" ? 1 : -1;
    const end = (e.timestamp ?? 0) + ctx.barMs * 24;
    return [pt(e.timestamp, ev), pt(end, ev + dir * risk * 2), pt(end, ev - dir * risk)];
  }
  if (DEFS.get(tool)?.clicks === 0) {
    // drop the duplicate points a double-click leaves behind
    const out: V9Pt[] = [];
    for (const p of pts) {
      const last = out[out.length - 1];
      if (p.value == null || p.timestamp == null) continue;
      if (last && last.timestamp === p.timestamp && Math.abs((last.value ?? 0) - p.value) < 1e-9) continue;
      out.push(pt(p.timestamp, p.value));
    }
    return out;
  }
  return null;
}

// ---------------------------------------------------------------- figures
export type Coord = { x: number; y: number };
export type Fig = { key?: string; type: string; attrs: unknown; styles?: Record<string, unknown>; ignoreEvent?: boolean };
export interface FigCtx {
  coords: Coord[];
  points: V9Pt[];
  style: DrawingStyle;
  bounding: { width: number; height: number };
  yToPx: (v: number) => number;
  xToIndex: (x: number) => number;
  precision: number;
  selected: boolean;
}

const FONT = "'Segoe UI', system-ui, -apple-system, sans-serif";
/** v9 line style for a LineDef. */
export function lineStyles(l: Pick<LineDef, "color" | "style"> & { width?: number }): Record<string, unknown> {
  const w = l.width ?? 1;
  return {
    style: l.style === "solid" ? "solid" : "dashed", color: l.color, size: w,
    dashedValue: l.style === "dotted" ? [Math.max(1, w), Math.max(2, w * 2)] : [Math.max(4, w * 3), Math.max(3, w * 2)],
  };
}
const line = (a: Coord, b: Coord, s: Record<string, unknown>, key?: string): Fig => ({ key, type: "line", attrs: { coordinates: [a, b] }, styles: s });

/** Extend segment a→b to the pane edges: "left" past a, "right" past b. */
export function extendSegment(a: Coord, b: Coord, left: boolean, right: boolean, bd: { width: number; height: number }): [Coord, Coord] {
  if (!left && !right) return [a, b];
  const dx = b.x - a.x, dy = b.y - a.y;
  if (Math.abs(dx) < 1e-9) {
    if (Math.abs(dy) < 1e-9) return [a, b];
    const up = dy < 0;
    return [left ? { x: a.x, y: up ? bd.height : 0 } : a, right ? { x: b.x, y: up ? 0 : bd.height } : b];
  }
  const k = dy / dx;
  const at = (x: number): Coord => ({ x, y: a.y + k * (x - a.x) });
  return [left ? at(dx > 0 ? 0 : bd.width) : a, right ? at(dx > 0 ? bd.width : 0) : b];
}

function arrowHead(from: Coord, to: Coord, l: LineDef): Fig | null {
  const dx = to.x - from.x, dy = to.y - from.y;
  const len = Math.hypot(dx, dy);
  if (len < 1) return null;
  const ux = dx / len, uy = dy / len, size = 7 + l.width * 2, half = size * 0.5;
  const base = { x: to.x - ux * size, y: to.y - uy * size };
  return {
    type: "polygon",
    attrs: { coordinates: [to, { x: base.x - uy * half, y: base.y + ux * half }, { x: base.x + uy * half, y: base.y - ux * half }] },
    styles: { style: "fill", color: l.color },
  };
}

/** One or more lines of text; `baseline` is where the block sits relative to y. */
export function textBlock(x: number, y: number, t: Pick<TextDef, "value" | "color" | "size" | "bold" | "italic"> & Partial<TextDef>,
  align: CanvasTextAlign, baseline: "top" | "middle" | "bottom", key?: string): Fig[] {
  const lines = t.value.split("\n");
  const lh = Math.round(t.size * 1.3);
  const y0 = baseline === "top" ? y : baseline === "bottom" ? y - (lines.length - 1) * lh : y - ((lines.length - 1) * lh) / 2;
  const chip = !!t.bg || !!t.border;
  return lines.map((s, i) => ({
    key, type: "text",
    attrs: { x, y: y0 + i * lh, text: s || " ", align, baseline },
    styles: {
      style: "fill", color: t.color, size: t.size, family: FONT,
      weight: `${t.italic ? "italic " : ""}${t.bold ? "bold" : "normal"}`,
      backgroundColor: t.bg ? t.bgColor : "transparent",
      borderSize: t.border ? 1 : 0, borderColor: t.borderColor ?? "transparent", borderStyle: "solid", borderRadius: 3,
      paddingLeft: chip ? 6 : 0, paddingRight: chip ? 6 : 0, paddingTop: chip ? 3 : 0, paddingBottom: chip ? 3 : 0,
    },
  }));
}
/** A small filled label (positions, measure). */
function chip(x: number, y: number, s: string, bg: string, align: CanvasTextAlign = "center", baseline: "top" | "middle" | "bottom" = "middle"): Fig[] {
  return textBlock(x, y, { value: s, color: "#ffffff", size: 12, bold: false, italic: false, bg: true, bgColor: bg }, align, baseline).map((f) => ({ ...f, ignoreEvent: true }));
}
/** The "+ Add text" placeholder on a selected drawing without text. */
function addText(x: number, y: number, st: DrawingStyle, baseline: "top" | "middle" | "bottom" = "middle"): Fig[] {
  return textBlock(x, y, { value: "+ Add text", color: st.text.color, size: 13, bold: false, italic: false }, "center", baseline, "addText");
}

const fmt = (v: number, p: number) => v.toFixed(p);
const pctOf = (d: number, base: number) => (base ? (d / base) * 100 : 0);
const signed = (v: number, p: number) => `${v >= 0 ? "+" : ""}${v.toFixed(p)}`;
function fmtSpan(ms: number): string {
  const m = Math.round(Math.abs(ms) / 60_000);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60), d = Math.floor(h / 24);
  if (d >= 1) return `${d}d${h % 24 ? ` ${h % 24}h` : ""}`;
  return `${h}h${m % 60 ? ` ${m % 60}m` : ""}`;
}

/** Text placed along a segment a→b (lines, rays, arrows). */
function segmentText(a: Coord, b: Coord, st: DrawingStyle, selected: boolean): Fig[] {
  const [l, r] = a.x <= b.x ? [a, b] : [b, a];
  const t = st.text;
  const p = t.halign === "left" ? l : t.halign === "right" ? r : { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  const align: CanvasTextAlign = t.halign === "left" ? "left" : t.halign === "right" ? "right" : "center";
  const gap = 6;
  const [y, base] = t.valign === "top" ? [p.y - gap, "bottom" as const] : t.valign === "bottom" ? [p.y + gap, "top" as const] : [p.y, "middle" as const];
  if (t.value) return textBlock(p.x, y, t, align, base);
  return selected ? addText((a.x + b.x) / 2, (a.y + b.y) / 2 - gap, st, "bottom") : [];
}
/** Text inside / above / below a box spanning x0..x1, y0..y1 (y0 < y1). */
function boxText(x0: number, x1: number, y0: number, y1: number, st: DrawingStyle, selected: boolean): Fig[] {
  const t = st.text, pad = 6;
  const x = t.halign === "left" ? x0 + pad : t.halign === "right" ? x1 - pad : (x0 + x1) / 2;
  const align: CanvasTextAlign = t.halign === "left" ? "left" : t.halign === "right" ? "right" : "center";
  if (!t.value) return selected ? addText((x0 + x1) / 2, (y0 + y1) / 2, st) : [];
  if (t.valign === "top") return textBlock(x, y0 - pad, t, align, "bottom");
  if (t.valign === "bottom") return textBlock(x, y1 + pad, t, align, "top");
  return textBlock(x, (y0 + y1) / 2, t, align, "middle");
}

/** Figures for one drawing (pure; unit-tested). */
export function buildFigures(tool: string, c: FigCtx): Fig[] {
  const { coords, style: st, bounding: bd, selected } = c;
  const ls = lineStyles(st.line);
  const figs: Fig[] = [];
  const [a, b] = coords;
  if (!a) return figs;

  switch (tool) {
    case "trendline": case "ray": case "extended": case "arrow": {
      if (!b) return figs;
      const [s, e] = extendSegment(a, b, st.extendLeft, st.extendRight, bd);
      figs.push(line(s, e, ls));
      if (st.arrowEnd && !st.extendRight) { const h = arrowHead(a, b, st.line); if (h) figs.push(h); }
      if (st.arrowStart && !st.extendLeft) { const h = arrowHead(b, a, st.line); if (h) figs.push(h); }
      figs.push(...segmentText(a, b, st, selected));
      return figs;
    }
    case "hline": case "hray": {
      const x0 = tool === "hray" ? a.x : 0;
      figs.push(line({ x: x0, y: a.y }, { x: bd.width, y: a.y }, ls));
      const t = st.text, pad = 6;
      const x = t.halign === "left" ? x0 + pad : t.halign === "right" ? bd.width - pad : (x0 + bd.width) / 2;
      const align: CanvasTextAlign = t.halign === "left" ? "left" : t.halign === "right" ? "right" : "center";
      if (t.value) figs.push(...textBlock(x, t.valign === "top" ? a.y - 4 : t.valign === "bottom" ? a.y + 4 : a.y, t, align, t.valign === "top" ? "bottom" : t.valign === "bottom" ? "top" : "middle"));
      else if (selected) figs.push(...addText((x0 + bd.width) / 2, a.y - 4, st, "bottom"));
      return figs;
    }
    case "vline": {
      figs.push(line({ x: a.x, y: 0 }, { x: a.x, y: bd.height }, ls));
      const t = st.text;
      const y = t.valign === "top" ? 8 : t.valign === "bottom" ? bd.height - 8 : bd.height / 2;
      const base = t.valign === "top" ? "top" : t.valign === "bottom" ? "bottom" : "middle";
      const [x, align]: [number, CanvasTextAlign] = t.halign === "left" ? [a.x - 6, "right"] : t.halign === "right" ? [a.x + 6, "left"] : [a.x, "center"];
      if (t.value) figs.push(...textBlock(x, y, t, align, base));
      else if (selected) figs.push(...addText(a.x + 6, bd.height / 2, st).map((f) => ({ ...f, attrs: { ...(f.attrs as object), align: "left" } })));
      return figs;
    }
    case "crossline":
      figs.push(line({ x: 0, y: a.y }, { x: bd.width, y: a.y }, ls), line({ x: a.x, y: 0 }, { x: a.x, y: bd.height }, ls));
      return figs;

    case "rect": {
      if (!b) return figs;
      let x0 = Math.min(a.x, b.x), x1 = Math.max(a.x, b.x);
      const y0 = Math.min(a.y, b.y), y1 = Math.max(a.y, b.y);
      if (st.extendLeft) x0 = 0;
      if (st.extendRight) x1 = bd.width;
      figs.push({
        type: "rect", attrs: { x: x0, y: y0, width: Math.max(1, x1 - x0), height: Math.max(1, y1 - y0) },
        styles: {
          style: st.fill.show ? "stroke_fill" : "stroke", color: st.fill.show ? st.fill.color : "transparent",
          borderColor: st.line.color, borderSize: st.line.width, borderStyle: ls.style, borderDashedValue: ls.dashedValue, borderRadius: 0,
        },
      });
      if (st.middle.show) figs.push(line({ x: x0, y: (y0 + y1) / 2 }, { x: x1, y: (y0 + y1) / 2 }, lineStyles({ color: st.middle.color, style: st.middle.style, width: 1 })));
      figs.push(...boxText(x0, x1, y0, y1, st, selected));
      return figs;
    }

    case "channel": {
      if (!b) return [line(a, a, ls)];
      const w = coords[2];
      // the parallel's offset (px) from where the third point sits relative to the first line
      let off = 0;
      if (w) {
        const k = Math.abs(b.x - a.x) > 1e-9 ? (w.x - a.x) / (b.x - a.x) : 0;
        off = w.y - (a.y + (b.y - a.y) * k);
      }
      const [s1, e1] = extendSegment(a, b, st.extendLeft, st.extendRight, bd);
      const a2 = { x: a.x, y: a.y + off }, b2 = { x: b.x, y: b.y + off };
      const [s2, e2] = extendSegment(a2, b2, st.extendLeft, st.extendRight, bd);
      if (w && st.fill.show) figs.push({ type: "polygon", attrs: { coordinates: [s1, e1, e2, s2] }, styles: { style: "fill", color: st.fill.color } });
      figs.push(line(s1, e1, ls));
      if (w) {
        figs.push(line(s2, e2, ls));
        if (st.middle.show) {
          const [sm, em] = extendSegment({ x: a.x, y: a.y + off / 2 }, { x: b.x, y: b.y + off / 2 }, st.extendLeft, st.extendRight, bd);
          figs.push(line(sm, em, lineStyles({ color: st.middle.color, style: st.middle.style, width: 1 })));
        }
        const ys = [a.y, b.y, a2.y, b2.y];
        figs.push(...boxText(Math.min(a.x, b.x), Math.max(a.x, b.x), Math.min(...ys), Math.max(...ys), st, selected));
      }
      return figs;
    }

    case "fib": {
      if (!b) return figs;
      const [p1, p2] = c.points;
      const v1 = p1?.value ?? 0, v2 = p2?.value ?? 0;
      let x0 = Math.min(a.x, b.x), x1 = Math.max(a.x, b.x);
      if (st.extendLeft) x0 = 0;
      if (st.extendRight) x1 = bd.width;
      const shown = st.levels.filter((l) => l.show).sort((l, r) => l.value - r.value);
      const lv = shown.map((l) => {
        const price = st.reverse ? v1 + (v2 - v1) * l.value : v2 + (v1 - v2) * l.value;
        return { l, price, y: c.yToPx(price) };
      });
      if (st.fill.show) {
        for (let i = 0; i + 1 < lv.length; i++) {
          const [u, d] = [lv[i], lv[i + 1]];
          figs.push({ type: "rect", attrs: { x: x0, y: Math.min(u.y, d.y), width: x1 - x0, height: Math.abs(d.y - u.y) }, styles: { style: "fill", color: withAlpha(d.l.color, 0.12) }, ignoreEvent: true });
        }
      }
      if (st.line.width > 0) figs.push(line(a, b, ls));
      for (const { l, price, y } of lv) {
        figs.push(line({ x: x0, y }, { x: x1, y }, { style: "solid", color: l.color, size: 1, dashedValue: [2, 2] }));
        if (st.levelLabels === "none") continue;
        const label = `${l.value}${st.showPrices ? ` (${fmt(price, c.precision)})` : ""}`;
        const [x, align]: [number, CanvasTextAlign] = st.levelLabels === "left"
          ? (st.extendLeft ? [x0 + 4, "left"] : [x0 - 4, "right"])
          : (st.extendRight ? [x1 - 4, "right"] : [x1 + 4, "left"]);
        figs.push({ ...textBlock(x, y, { value: label, color: l.color, size: 11, bold: false, italic: false }, align, "middle")[0], ignoreEvent: true });
      }
      return figs;
    }

    case "zigzag": case "brush": {
      if (coords.length < 2) return figs;
      figs.push({ type: "line", attrs: { coordinates: coords }, styles: { ...ls, smooth: tool === "brush" } });
      if (tool === "zigzag") {
        const n = coords.length;
        if (st.arrowEnd) { const h = arrowHead(coords[n - 2], coords[n - 1], st.line); if (h) figs.push(h); }
        if (st.arrowStart) { const h = arrowHead(coords[1], coords[0], st.line); if (h) figs.push(h); }
        if (st.pointLabels !== "none") {
          coords.forEach((p, i) => {
            const v = c.points[i]?.value;
            if (v == null) return;
            const prevV = c.points[i - 1]?.value;
            if (st.pointLabels === "change" && prevV == null) return;
            const nb = [coords[i - 1], coords[i + 1]].filter(Boolean) as Coord[];
            const high = nb.every((q) => p.y <= q.y);
            const s = st.pointLabels === "price" ? fmt(v, c.precision) : `${signed(v - prevV!, c.precision)} (${signed(pctOf(v - prevV!, prevV!), 2)}%)`;
            figs.push(...textBlock(p.x, high ? p.y - 8 : p.y + 8, { value: s, color: st.line.color, size: 11, bold: false, italic: false }, "center", high ? "bottom" : "top").map((f) => ({ ...f, ignoreEvent: true })));
          });
        }
      }
      return figs;
    }

    case "text": {
      const t = st.text;
      const align: CanvasTextAlign = t.halign === "left" ? "left" : t.halign === "right" ? "right" : "center";
      figs.push(...textBlock(a.x, a.y, { ...t, value: t.value || "Text" }, align, t.valign === "top" ? "bottom" : t.valign === "bottom" ? "top" : "middle"));
      return figs;
    }

    case "long": case "short": {
      const [e, tg, sp] = coords;
      if (!tg || !sp) {
        figs.push(line({ x: e.x, y: e.y }, { x: e.x + 60, y: e.y }, ls));
        return figs;
      }
      const [ev, tv, sv] = c.points.map((p) => p.value ?? 0);
      const x0 = e.x, x1 = Math.max(tg.x, x0 + 12), w = x1 - x0, xc = (x0 + x1) / 2;
      figs.push({ type: "rect", attrs: { x: x0, y: Math.min(e.y, tg.y), width: w, height: Math.abs(tg.y - e.y) }, styles: { style: "fill", color: st.profitColor } });
      figs.push({ type: "rect", attrs: { x: x0, y: Math.min(e.y, sp.y), width: w, height: Math.abs(sp.y - e.y) }, styles: { style: "fill", color: st.lossColor } });
      figs.push(line({ x: x0, y: e.y }, { x: x1, y: e.y }, ls));
      const p = c.precision;
      const tgUp = tg.y < e.y;
      figs.push(...chip(xc, tg.y + (tgUp ? -4 : 4), `Target: ${fmt(tv, p)} (${signed(pctOf(tv - ev, ev), 2)}%) ${signed(tv - ev, p)}`, "#089981", "center", tgUp ? "bottom" : "top"));
      figs.push(...chip(xc, sp.y + (tgUp ? 4 : -4), `Stop: ${fmt(sv, p)} (${signed(pctOf(sv - ev, ev), 2)}%) ${signed(sv - ev, p)}`, "#f23645", "center", tgUp ? "top" : "bottom"));
      const risk = Math.abs(ev - sv);
      figs.push(...chip(xc, e.y, `${tool === "long" ? "Long" : "Short"} ${fmt(ev, p)}  ·  R:R ${risk > 0 ? (Math.abs(tv - ev) / risk).toFixed(2) : "–"}`, "#787b86"));
      return figs;
    }

    case "measure": {
      if (!b) return figs;
      const [p1, p2] = c.points;
      const dv = (p2?.value ?? 0) - (p1?.value ?? 0);
      const up = dv >= 0;
      const col = up ? "#2962ff" : "#f23645";
      const x0 = Math.min(a.x, b.x), y0 = Math.min(a.y, b.y);
      figs.push({ type: "rect", attrs: { x: x0, y: y0, width: Math.abs(b.x - a.x), height: Math.abs(b.y - a.y) }, styles: { style: "fill", color: withAlpha(col, 0.15) } });
      const xm = (a.x + b.x) / 2, ym = (a.y + b.y) / 2;
      const al = { color: col, width: 1, style: "solid" as const };
      figs.push(line({ x: xm, y: a.y }, { x: xm, y: b.y }, lineStyles(al)), line({ x: a.x, y: ym }, { x: b.x, y: ym }, lineStyles(al)));
      for (const h of [arrowHead({ x: xm, y: a.y }, { x: xm, y: b.y }, al), arrowHead({ x: a.x, y: ym }, { x: b.x, y: ym }, al)]) if (h) figs.push(h);
      const bars = Math.round(c.xToIndex(b.x) - c.xToIndex(a.x));
      const span = p1?.timestamp != null && p2?.timestamp != null ? `, ${fmtSpan(p2.timestamp - p1.timestamp)}` : "";
      const label = `${signed(dv, c.precision)} (${signed(pctOf(dv, p1?.value ?? 0), 2)}%)\n${bars} bars${span}`;
      figs.push(...chip(xm, up ? y0 - 6 : y0 + Math.abs(b.y - a.y) + 6, label, col, "center", up ? "bottom" : "top"));
      return figs;
    }
  }
  return figs;
}

/** A colour with its opacity replaced (hex or rgb[a]). */
export function withAlpha(color: string, alpha: number): string {
  const s = color.trim();
  let m = /^#([0-9a-f]{6})/i.exec(s);
  if (m) { const n = parseInt(m[1], 16); return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${alpha})`; }
  m = /^#([0-9a-f]{3})/i.exec(s);
  if (m) { const [r, g, b] = m[1].split("").map((x) => parseInt(x + x, 16)); return `rgba(${r},${g},${b},${alpha})`; }
  m = /^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/i.exec(s);
  if (m) return `rgba(${m[1]},${m[2]},${m[3]},${alpha})`;
  return s;
}
