// Public types — mirrors kb/API.md §5. Framework-neutral; no KLineChart types leak here.
import type { DeepPartial, DrawingStyle } from "./drawings";

export type Period =
  | "1m" | "3m" | "5m" | "15m" | "30m" | "1h" | "4h" | "1d" | "1w"
  | (string & {});
export type Unsubscribe = () => void;
export type Json = Record<string, unknown> | unknown[];

export interface Bar {
  ts: number; // ms epoch (UTC)
  open: number; high: number; low: number; close: number; volume: number;
}

export interface SeriesPoint {
  ts: number;
  value: number;
  confirmed: boolean; // false => provisional (still-forming bar)
}

export interface SeriesMeta {
  label: string; // legend + crosshair tooltip, e.g. "EMA 15m 20"
  color?: string;
  precision?: number;
  type?: "line" | "histogram" | "area" | "baseline";
  group?: string; // e.g. MACD's 3 series share a group
}

export interface SeriesSpec {
  symbol: string;
  indicator: string;
  params: number[];
  timeframe: Period; // may differ from the chart's base (MTF)
  from?: number;
  to?: number;
}
export interface SeriesResponse { meta: SeriesMeta; points: SeriesPoint[]; }

export type PaneId = string;
export type SeriesId = string;
export type IndicatorId = string;
export type DrawingId = string;

export interface PaneOptions {
  height?: number;
  position?: "below" | "above";
  sticky?: boolean;
  id?: string;
}
export interface PaneInfo { id: PaneId; height: number; }

// Tier-1 built-ins (KLineChart's registered set — computed in-library, no backend).
export type BuiltinIndicator =
  | "EMA" | "MA" | "SMA" | "MACD" | "RSI" | "VOL" | "BOLL" | "KDJ" | "SAR" | "WR"
  | (string & {});

export type DrawTool =
  | "trendline" | "ray" | "extended" | "arrow" | "hline" | "hray" | "vline" | "crossline"
  | "channel" | "fib" | "rect" | "zigzag" | "brush" | "text" | "long" | "short" | "measure"
  | (string & {}); // see drawings.ts TOOL_DEFS

/** The candle pane's price scale. `log` and `percent` exclude each other. */
export interface PriceScale { log: boolean; percent: boolean; invert: boolean; }

export interface Point { ts: number; value: number; }
/** A drawing's style: any part of DrawingStyle (drawings.ts); the short { color, width, dash,
 *  fillColor } form older saves used still reads. */
export type DrawStyle = DeepPartial<DrawingStyle> & { color?: string; width?: number; dash?: number[]; fillColor?: string };

export interface Marker {
  ts: number;
  position: "aboveBar" | "belowBar" | "inBar";
  shape: "arrowUp" | "arrowDown" | "circle" | "square";
  color?: string;
  text?: string;
  /** Anchor price. Omitted => the bar's high (aboveBar) / low (belowBar) / close (inBar). */
  price?: number;
}

// TradingView-style Long/Short Position box: entry->target (profit zone) and
// entry->stop (loss zone), plus the realised exit when the trade has closed.
export interface TradePosition {
  id?: string;
  side: "long" | "short";
  entryTs: number;
  entryPrice: number;
  stopPrice?: number;
  targetPrice?: number;
  exitTs?: number;   // omitted => still open (box extends to the newest loaded bar)
  exitPrice?: number;
  qty?: number;
  label?: string;    // e.g. "PDL sweep · engulfing"
}

// Horizontal level over a time span (PDH/PDL, VWAP bands, …). Not a drawing:
// not user-editable, not serialized.
export interface LevelLine {
  id?: string;
  fromTs: number;
  toTs: number;
  price: number;
  color?: string;
  width?: number;
  dash?: boolean;
  label?: string;
}

// Data-driven drawings (studies, host-computed structure): not user-editable, not serialized.
// Grouped in named sets (setShapes(shapes, setId)) so e.g. a study's shapes and trade
// annotations never replace each other. Times are UTC ms; a shape is drawn while any part
// of its time span is inside the loaded bars.
//
// `born` (optional) = when the shape becomes known: the OPEN time of the bar that confirms it.
// It stays hidden until that bar is loaded, so replay reveals it at the right moment.
// `style` (optional) = a style key of the study that produced it (StudySchema.styles): the
// user's colours / visibility for that key are applied on top of the shape's own.
export type Shape =
  | { kind: "segment"; t1: number; p1: number; t2: number; p2: number;
      color?: string; width?: number; dash?: boolean; label?: string; born?: number; style?: string }
  | { kind: "box"; t1: number; t2: number; top: number; bottom: number;
      fill?: string; border?: string; label?: string; labelColor?: string; born?: number; style?: string;
      /** Where the label sits: above / inside / below the box, and left / center / right. */
      labelV?: "top" | "middle" | "bottom"; labelH?: "left" | "center" | "right" }
  | { kind: "label"; ts: number; price: number; text: string;
      color?: string; position?: "above" | "below" | "center"; bg?: string; born?: number; style?: string;
      /** Pixels between the price and an above / below label (default 4). */
      offset?: number };

// ---- Studies (host-computed indicators with declared settings; see StudyProvider) ----------
// A study declares its settings as data (like Pine's input.*): TickLine renders the settings
// dialog and the legend from this schema, and never needs to know what the study computes.
// `when`: keys of bool inputs; the input is listed only while one of them is on.
export type StudyInput =
  | { kind: "int" | "float"; key: string; label: string; group?: string; when?: string[]; default: number; min?: number; max?: number; step?: number }
  | { kind: "bool"; key: string; label: string; group?: string; when?: string[]; default: boolean; legend?: boolean }
  | { kind: "choice"; key: string; label: string; group?: string; when?: string[]; default: string; options: string[] }
  | { kind: "timeframe" | "string"; key: string; label: string; group?: string; when?: string[]; default: string };
export type StudyInputValue = number | string | boolean;

/** A styleable output: shapes / series tagged with this `key` take its colours. */
export interface StudyStyleDef {
  key: string;
  label: string;
  kind: "line" | "box" | "label";
  color?: string;      // line / label colour
  width?: number;
  dash?: boolean;
  fill?: string;       // box fill
  border?: string;     // box border
  text?: string;       // box label (a box style with `text` gets text settings in the dialog)
  textColor?: string;
  textV?: "top" | "middle" | "bottom";   // above / inside / below the box
  textH?: "left" | "center" | "right";
  visible?: boolean;   // default true
}
export type StudyStyleValue = Partial<Pick<StudyStyleDef, "color" | "width" | "dash" | "fill" | "border" | "visible" | "text" | "textColor" | "textV" | "textH">>;

/** A per-bar value the study reports for the Data window (and the legend). */
export interface StudyValueDef { key: string; label: string; precision?: number; }

export interface StudySchema {
  id: string;            // stable id, e.g. "cprice"
  name: string;          // "CPrice Action 7.0"
  short?: string;        // legend name, e.g. "CPrice"
  description?: string;
  overlay: boolean;      // true = on the candles; false = its own pane (series only)
  inputs: StudyInput[];  // changing one re-runs compute()
  styles?: StudyStyleDef[]; // changing one only redraws
  values?: StudyValueDef[];
}

export interface StudyRequest {
  id: string;
  symbol: string;
  period: Period;
  from: number;
  to: number;
  inputs: Record<string, StudyInputValue>;
  /** Replay only: compute from bars that have closed by this instant, whatever `to` says. */
  known?: number;
}
export interface StudyResult {
  shapes?: Shape[];
  /** Plot lines; `key` = a style key (colour) and the series label. */
  series?: { key: string; label?: string; points: SeriesPoint[] }[];
  /** Per-bar values for the Data window; `v[i]` belongs to the bar at `ts[i]`. */
  values?: { key: string; ts: number[]; v: (number | string | null)[] }[];
}

export type StudyInstanceId = string;
export type StudyStatus = "loading" | "ready" | "error";

// ---- Objects on a chart (object tree, legend) ---------------------------------------------
export type ChartObject =
  | { kind: "indicator"; id: IndicatorId; name: string; paneId: PaneId; params: number[]; visible: boolean }
  | { kind: "study"; id: StudyInstanceId; studyId: string; name: string; short: string; paneId: PaneId;
      inputs: Record<string, StudyInputValue>; visible: boolean; status: StudyStatus; error?: string }
  | { kind: "series"; id: SeriesId; name: string; paneId: PaneId; visible: boolean }
  | { kind: "drawing"; id: DrawingId; name: string; tool: DrawTool; visible: boolean }
  | { kind: "annotations"; id: "markers" | "positions" | "levels"; name: string; count: number; visible: boolean };

/** The settings of one indicator or study, in schema form (drives the settings dialog). */
export interface ObjectSettings {
  schema: StudySchema;
  inputs: Record<string, StudyInputValue>;
  styles: Record<string, StudyStyleValue>;
}

/** Values at one bar (Data window / legend). Numbers come raw; `precision` says how to show them. */
export interface ValueRow { label: string; value: number | string | null; color?: string; precision?: number; }
export interface ChartValues {
  ts: number | null;
  bar: Bar | null;
  objects: { id: string; name: string; rows: ValueRow[] }[];
}

export interface ReplayState {
  index: number;    // index of the newest revealed bar
  total: number;
  ts: number;       // timestamp of the newest revealed bar
  playing: boolean;
  speed: number;    // bars per second
}
export interface PriceLineStyle {
  color?: string; width?: number; dash?: number[]; label?: string; axisLabel?: boolean;
}

export type Theme = "dark" | "light" | Record<string, unknown>;

// Trading-hours descriptor — host-supplied, SEPARATE from display timezone (D-T5).
export interface SessionSpec {
  tz: string; // IANA zone the session times are expressed in, e.g. "Asia/Kolkata"
  days?: number[]; // trading weekdays (0=Sun … 6=Sat); default Mon–Fri
  sessions: { start: string; end: string }[]; // "HH:mm" ranges
}

// Multi-chart sync dimensions (kb/CHARTMANAGER.md §5, D-CM4). Independent flags;
// crosshair/drawings/indicators are partitioned by symbol.
export interface SyncConfig {
  symbol?: boolean;      // whole layout shares one symbol (ChartManager fan-out)
  interval?: boolean;    // whole layout shares one period (ChartManager fan-out)
  crosshair?: boolean;   // linked cursor, symbol-scoped (SyncController)
  timeCursor?: boolean;  // time-only line on every chart not following the crosshair (other symbols, or crosshair off)
  drawings?: boolean;    // replicate drawings, symbol-scoped (SyncController)
  indicators?: boolean;  // replicate indicator definitions, symbol-scoped (ChartManager fan-out)
  time?: boolean;        // click → scroll-into-frame, whole layout (SyncController)
  dateRange?: boolean;   // identical visible window, whole layout (SyncController)
}

export interface LayoutSnapshot {
  version: number; // schema version for future migrations (v1 = 1)
  drawings: DrawingSnapshot[];
  panes: PaneInfo[];
  seriesSpecs: SeriesSpecEntry[]; // specs only — DATA is re-fetched on restore
  viewRange: { from: number; to: number };
  indicators?: IndicatorEntry[];  // built-ins with their params / styles / visibility
  studies?: StudyEntry[];         // study settings only — results are re-computed on restore
}
// `pos` = place among the chart's indicators / studies / series (restore keeps the order)
export interface IndicatorEntry {
  name: string; paneId: PaneId; params?: number[]; visible?: boolean; styles?: Record<string, StudyStyleValue>; pos?: number;
}
export interface StudyEntry {
  studyId: string; inputs?: Record<string, StudyInputValue>; styles?: Record<string, StudyStyleValue>; visible?: boolean; pos?: number;
}
export interface SeriesSpecEntry {
  id: SeriesId;
  spec: SeriesSpec;
  paneId: PaneId;
  meta: SeriesMeta;
}
export interface DrawingSnapshot { id: DrawingId; tool: DrawTool; points: Point[]; style?: DrawStyle; }

// Whole-grid snapshot for ChartManager (kb/CHARTMANAGER.md §6.4).
export interface GridSnapshot {
  version: number;          // 1 = cells only; 2 adds the layout state below
  layout?: string;          // layout template id
  active?: number;          // index of the active chart
  maximized?: boolean;
  sync?: SyncConfig;
  cells: { symbol: string; period: Period; layout: LayoutSnapshot }[];
}

export interface TickLineError {
  kind: "datafeed" | "series" | "study" | "storage" | "internal";
  op: string;
  message: string;
  cause?: unknown;
  retryable: boolean;
}

export type LoadingState = "loading" | "empty" | "error" | "ready";

// Event map (chart.on(type, cb)). See kb/KLINECHART_MAPPING.md for the v9 wiring.
export interface TickLineEvents {
  needHistory: { symbol: string; period: Period; before: number };
  crosshairMove: { ts: number; value: number };
  visibleRangeChange: { from: number; to: number; atEnd?: boolean }; // atEnd: the newest bar is in view (follow the live edge)
  click: { ts: number; value: number };
  drawingCreated: { id: DrawingId; tool: DrawTool; points: Point[]; style?: DrawStyle };
  drawingModified: { id: DrawingId; tool: DrawTool; points: Point[]; style?: DrawStyle };
  drawingRemoved: { id: DrawingId };
  drawingSelected: { id: DrawingId; tool: DrawTool };
  drawingDeselected: { id: DrawingId };
  /** Open the drawing's settings (double-click, "+ Add text", a new Text drawing). */
  drawingEditRequest: { id: DrawingId; tab?: "style" | "text" | "coordinates" | "visibility" };
  /** Something in getObjects() changed (added, removed, hidden, settings, study status). */
  objectsChange: Record<string, never>;
  /** The loaded bars changed (load, reload, paging, a live / replay bar); coalesced per microtask.
   *  Values shown off the crosshair (legend, Data window) re-read on it. */
  barsChange: Record<string, never>;
  error: TickLineError;
}
