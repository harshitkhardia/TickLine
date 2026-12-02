// ChartController — the imperative API the host drives (kb/API.md §4).
// Native v9 calls are wired; build-on-primitive methods compose from v9
// primitives (see kb/KLINECHART_MAPPING.md). Adapted for the QuantPrime
// integration: bars always enter as {ts:number(ms epoch), ohlcv}.

import { init, dispose, utils, LoadDataType, ActionType, FormatDateType } from "klinecharts";
import type { Chart, KLineData } from "klinecharts";
import type { ChartOptions } from "./adapters";
import { BarBuilder } from "./BarBuilder";
import { periodToMs } from "./session";
import { resolveTheme } from "./theme";
import { TradeLayer, barIndexAtOrBefore, type AnnotationKind } from "./tradeLayer";
import {
  toolDef, overlayName, canonCount, resolveStyle, mergeStyle, loadTemplate, saveTemplate, visibleOnPeriod,
  completePoints, type DrawingStyle, type V9Pt,
} from "./drawings";
import type {
  Bar, Period, BuiltinIndicator, PaneId, PaneOptions, PaneInfo, IndicatorId, PriceScale,
  SeriesId, SeriesPoint, SeriesMeta, DrawTool, DrawingId, Point, DrawStyle,
  Marker, PriceLineStyle, LoadingState, LayoutSnapshot, SyncConfig, Unsubscribe,
  TickLineEvents, TickLineError, DrawingSnapshot, TradePosition, LevelLine, Theme, Shape,
  SeriesSpec, SeriesSpecEntry, ChartObject, ChartValues, ObjectSettings, StudyInputValue,
  StudyStyleValue, StudyInstanceId, IndicatorEntry, StudyEntry, ValueRow,
} from "./types";
import { allocSeries, applyPoints, bindSeries, releaseSeries, seriesInstance, type SeriesRec } from "./series";
import { freeName, builtinSchema, builtinLineStyles, builtinValues, type LiveIndicator } from "./indicators";
import {
  studyCatalog, resolveInputs, styledShapes, effectiveStyle, studyValues, studyTitle, mergeStyles, type StudyRec,
} from "./studies";

// v9 internals the keyboard actions mirror (index.esm.js: DEFAULT_BAR_SPACE, OVERLAY_DRAW_STEP_FINISHED).
const DEFAULT_BAR_SPACE = 8;
const OVERLAY_DONE = -1;
const AXIS_WHEEL_STEP = 1.1; // price-range scale per wheel notch on a price axis
const AXIS_TOUCH_PX = 160;   // a finger drag of this many px on an axis scales it by e (~2.7x)

// v9's real candle pane id (the default main pane KLineChart creates).
// TickLine exposes this publicly as "main" (kb/API.md); resolvePane translates.
const MAIN_PANE = "candle_pane";

const DEFAULT_TIMEZONE = "UTC"; // consumer-neutral (D-T1/D-T5); QuantPrime passes "Asia/Kolkata"

// The crosshair's time label on the x-axis leads with the weekday ("Fri 2026-05-15 11:49"), as
// TradingView does; the axis ticks and tooltip keep KLineChart's own format.
const weekdayFmt = new Map<string, Intl.DateTimeFormat>();
function formatChartDate(dtf: Intl.DateTimeFormat, ts: number, format: string, type: FormatDateType): string {
  const text = utils.formatDate(dtf, ts, format);
  if (type !== FormatDateType.Crosshair) return text;
  const tz = dtf.resolvedOptions().timeZone;
  let wd = weekdayFmt.get(tz);
  if (!wd) { wd = new Intl.DateTimeFormat("en-US", { timeZone: tz, weekday: "short" }); weekdayFmt.set(tz, wd); }
  return `${wd.format(new Date(ts))} ${text}`;
}
const DAY = 86_400_000;
// Initial lookback AND per-scroll page size (backfill / forward paging), scaled per period:
// >=7 calendar days so intraday TFs span weekends/holidays, >=TARGET_BARS periods so D/W
// charts aren't near-empty, <=MAX_BARS periods so second-level TFs don't request ~600k bars.
const MIN_WINDOW = 7 * DAY;
const TARGET_BARS = 500;
const MAX_BARS = 20_000;
/** The newest `n` bars (a feed may ignore countBack and send its whole window). */
const lastN = (bars: Bar[], n: number | undefined): Bar[] => (n != null && bars.length > n ? bars.slice(bars.length - n) : bars);

// Reserved overlay ids for the synced "linked cursor" (v9 has no public
// setCrosshair; SyncController drives these via setCrosshair/clearCrosshair).
const XHAIR_V = "__tickline_xhair_v";
const XHAIR_H = "__tickline_xhair_h";
const CLICK_SLOP_PX = 4;      // a press that moves further is a pan, not a click
const CLICK_MAX_MS = 500;     // a press held longer is not a click

// The subset of ChartController that SyncController drives. Declared structurally
// so ChartController can hold a binder without importing SyncController (no cycle).
export interface SyncBinder {
  add(chart: ChartController, groupId: string): void;
  remove(chart: ChartController): void;
  setConfig(chart: ChartController, cfg: SyncConfig): void;
}

/** v9 drops a second click that lands within 500 ms of the first but 5px or more away (it is
 *  waiting for a double-click that never comes), so fast point-by-point drawing — a zig zag —
 *  lost every other point. Such a click now counts as a fresh first click; a real double-click
 *  (both clicks close together) is unchanged. Patched once, on v9's event class. */
function patchFastClicks(chart: Chart): void {
  const ev = (chart as unknown as { _chartEvent?: { _event?: object } })._chartEvent?._event;
  const proto = ev ? Object.getPrototypeOf(ev) : null;
  if (!proto?._mouseUpHandler || proto.__tlFastClicks) return;
  const orig = proto._mouseUpHandler as (e: MouseEvent) => void;
  proto._mouseUpHandler = function (this: any, e: MouseEvent) {
    if (e.button === 0 && this._clickTimeoutId != null && this._clickCount >= 1 && this._clickCoordinate) {
      const c = this._getCoordinate(e);
      if (Math.abs(c.x - this._clickCoordinate.x) + Math.abs(c.y - this._clickCoordinate.y) >= 5) this._resetClickTimeout();
    }
    return orig.call(this, e);
  };
  proto.__tlFastClicks = true;
}

function toKLine(b: Bar): KLineData {
  return { timestamp: b.ts, open: b.open, high: b.high, low: b.low, close: b.close, volume: b.volume };
}

type Handler<K extends keyof TickLineEvents> = (e: TickLineEvents[K]) => void;

interface OverlayRec { id: DrawingId; tool: DrawTool; paneId: PaneId; points: Point[]; style: DrawingStyle; visible?: boolean; }
/** What v9 hands an overlay event callback. */
type OverlayEv = { figureKey?: string; overlay?: { id?: string; points?: Array<{ timestamp?: number; value?: number; dataIndex?: number }> } };
interface PaneRec { height?: number; sticky?: boolean; live: boolean; }
/** A built-in instance. `v9` is the name it runs under on its pane ("EMA" or an alias "EMA~2"). */
interface IndicatorRec {
  name: string; v9: string; paneId: PaneId; params: number[]; defaults: number[]; visible: boolean;
  shift: number;   // palette rotation: the n-th instance of a name on this chart starts n colours on
  styles: Record<string, StudyStyleValue>;
}

/** Which parts of a snapshot restore() applies (all by default). */
export interface RestoreOptions { drawings?: boolean; view?: boolean; series?: boolean; }

/** Settings changes for applySettings(): inputs re-compute, styles only redraw. A style key set
 *  to `null` drops the user's override (back to the study's own default). */
export interface SettingsPatch {
  inputs?: Record<string, StudyInputValue>;
  styles?: Record<string, StudyStyleValue | null>;
}

/** A drawing's name: its own (set in the settings dialog) or its tool's. */
const drawingName = (r: OverlayRec): string => r.style.name || toolDef(r.tool)?.name || r.tool;

export class ChartController {
  private chart: Chart;
  private opts: ChartOptions;
  private el: HTMLElement;
  private hintEl: HTMLDivElement | null = null;   // synced cursor outside the view (edgeHint)
  private handlers = new Map<keyof TickLineEvents, Set<Function>>();
  private subscribed = new Set<keyof TickLineEvents>(); // v9 action subscriptions (ref by type)
  private indicators = new Map<IndicatorId, IndicatorRec>();
  private studies = new Map<StudyInstanceId, StudyRec>();
  private objSeq = 0;           // ids for indicators / studies
  private order: string[] = []; // indicators / studies / series in the order they were added
  private changePending = false; // objectsChange is coalesced per microtask
  private barsPending = false;   // barsChange too
  private studyTimer: ReturnType<typeof setTimeout> | null = null; // pushed bars → re-run studies (debounced)
  private overlays = new Map<DrawingId, OverlayRec>();
  private panes = new Map<PaneId, PaneRec>(); // incl. MAIN_PANE once materialized
  private series = new Map<SeriesId, SeriesRec>(); // Tier-2 host-computed series
  private loadingEl: HTMLDivElement | null = null;
  private _loadingState: LoadingState = "ready";
  private resizeObs: ResizeObserver | null = null;
  private datafeedUnsub: Unsubscribe | null = null;
  private symbol = "";
  private period: Period = "1m";
  private disposed = false;
  private syncBinder?: SyncBinder;
  private syncGroup: string | null = null;
  private xhairIds = new Set<string>();
  private trade: TradeLayer;
  private selected: DrawingId | null = null; // the drawing the user last clicked
  private drawingsHidden = false;            // "hide all drawings" (each keeps its own visible flag)
  private swapping = new Set<DrawingId>();   // overlays being replaced (finished zig zag): no drawingRemoved
  private brushOff: (() => void) | null = null; // brush mode is on until the stroke ends (or Esc)
  private lightUi = false;                   // light theme: white drawing handles
  private scale: PriceScale = { log: false, percent: false, invert: false };
  private loadSeq = 0; // guards against a slow reload overwriting a newer one (rapid replay seeks)
  private holdNewer = false; // decline Backward (newer-bar) loads while we position the view
  private rightClicked: { id: string; at: number } | null = null; // see takeRightClickedDrawing

  constructor(el: HTMLElement, opts: ChartOptions) {
    const theme = resolveTheme(opts.theme);
    const c = init(el, {
      timezone: opts.timezone ?? DEFAULT_TIMEZONE,
      locale: opts.locale,
      styles: theme.styles as never,
      customApi: { formatDate: formatChartDate },
    });
    if (!c) throw new Error("TickLine: KLineChart init() returned null");
    this.chart = c;
    patchFastClicks(c);
    this.opts = opts;
    this.el = el;
    if (theme.background) el.style.background = theme.background;
    this.lightUi = opts.theme === "light";
    this.trade = new TradeLayer(c, () => this.periodMs(), () => this.opts.datafeed?.knownUntil?.() ?? null);
    this.panes.set(MAIN_PANE, { live: true, sticky: true });

    // Load-more callback. KLineChart v9 direction semantics (verified in
    // index.esm.js):  Forward = PREPEND older bars (fires scrolling to the
    // oldest bar, from===0);  Backward = APPEND newer bars (fires at the
    // newest bar, to===totalBarCount, e.g. on init when right-pinned).
    // TickLine pushes LIVE bars via Datafeed.subscribe, so for live feeds the
    // Backward direction is answered empty; history backfill (Forward) hits the
    // datafeed. (NOTE: this is the opposite of the names' intuition.)
    // Bounded feeds (Datafeed.getRange — historical/replay) also page NEWER bars
    // on Backward, so a chart opened mid-history via jumpTo() can scroll right.
    this.chart.setLoadDataCallback((params) => {
      const df = opts.datafeed;
      const range = this.feedRange();
      if (params.type === LoadDataType.Forward) {
        // older bars than the current oldest -> prepend (history backfill)
        const before = params.data?.timestamp ?? Date.now();
        this.emit("needHistory", { symbol: this.symbol, period: this.period, before });
        const seq = this.loadSeq;
        const page = this.historyPage(this.chart.getDataList?.().length ?? 0);
        if (df && this.symbol && (!range || before > range.from) && page !== 0) {
          df.getBars(this.symbol, this.period, before - this.windowMs(), before - 1, page).then((bars) => {
            if (seq !== this.loadSeq || this.disposed) { params.callback([], false); return; } // superseded by a reload
            bars = lastN(bars, page);
            const more = bars.length > 0 && (!range || bars[0].ts > range.from) && this.historyPage((this.chart.getDataList?.().length ?? 0) + bars.length) !== 0;
            params.callback(bars.map(toKLine), more);
            this.trade.sync();
            if (bars.length) this.barsChanged();
            if (bars.length) void this.refreshSpecSeries(bars[0].ts, bars[bars.length - 1].ts);
            if (bars.length && this.studiesFollowLoaded()) this.computeStudies(); // studies cover the loaded bars
          }).catch((err) => {
            params.callback([], false);
            if (seq !== this.loadSeq || this.disposed) return; // a superseded page failing is not an error
            this.emitError({ kind: "datafeed", op: "getBars(backfill)", message: String(err?.message ?? err), cause: err, retryable: true });
          });
        } else {
          params.callback([], false);
        }
      } else if (params.type === LoadDataType.Backward) {
        // Re-entrant fire while we place the view (jumpTo init, or the append
        // below): decline but keep `more`, so it fires again when the user
        // actually scrolls to the newest bar.
        if (this.holdNewer) { params.callback([], true); return; }
        const after = params.data?.timestamp;
        const seq = this.loadSeq;
        if (df && this.symbol && range && after != null && after < range.to) {
          df.getBars(this.symbol, this.period, after + 1, after + this.windowMs()).then((bars) => {
            if (seq !== this.loadSeq || this.disposed) { params.callback([], false); return; } // superseded by a reload
            // live bars pushed while this page was in flight are already on the chart: v9 appends
            // Backward pages without de-duplicating, so keep only bars newer than the chart's last
            const list = this.chart.getDataList?.() ?? [];
            const lastTs = list.length ? list[list.length - 1].timestamp : -Infinity;
            bars = bars.filter((b) => b.ts > lastTs);
            const more = bars.length > 0 && bars[bars.length - 1].ts < range.to;
            // v9 keeps the view's offset from the RIGHT edge, so appending N bars
            // would jump the view to the new end (and cascade-load to the feed's
            // end). Scroll back by N bars to keep what the user was looking at —
            // unless the chart is already live (replay: the cursor moved while the
            // reload was in flight): those bars are catch-up and the view stays pinned
            // to the newest bar with its right gap, as TradingView does.
            const live = this.datafeedUnsub != null;
            this.holdNewer = true;
            try {
              params.callback(bars.map(toKLine), more);
              if (bars.length && !live) this.chart.scrollByDistance(bars.length * this.chart.getBarSpace());
            } finally { this.holdNewer = false; }
            this.trade.sync();
            if (bars.length) this.barsChanged();
            // Paged back up to the feed's newest bar (after a jumpTo): resume live updates.
            if (bars.length) void this.refreshSpecSeries(bars[0].ts, bars[bars.length - 1].ts);
            if (bars.length && this.studiesFollowLoaded()) this.computeStudies();
            if (!more) this.armLive();
          }).catch((err) => {
            params.callback([], false);
            if (seq !== this.loadSeq || this.disposed) return; // a superseded page failing is not an error
            this.emitError({ kind: "datafeed", op: "getBars(forward)", message: String(err?.message ?? err), cause: err, retryable: true });
          });
        } else {
          // live feed: newer bars arrive via subscribe. Answer empty so
          // `_loading`/`_backwardMore` reset and the callback doesn't refire.
          params.callback([], false);
          if (range && after != null && after >= range.to) this.armLive();
        }
      }
    });

    // autoResize via ResizeObserver (the robust pattern; opts.autoResize opt-in).
    if (opts.autoResize && typeof ResizeObserver !== "undefined") {
      this.resizeObs = new ResizeObserver(() => { if (!this.disposed) this.chart.resize(); });
      this.resizeObs.observe(el);
    }
    // Wheel over a price axis scales that pane's prices (TradingView). v9 only drag-scales the
    // axis; capture runs before its own wheel handler, which would zoom time instead.
    el.addEventListener("wheel", this.onAxisWheel, { passive: false, capture: true });
    // v9 scales the axes on a MOUSE drag only: on touch its axis handlers have no scale code.
    // The chart owns every gesture on it (pan, pinch, axis drag): without touch-action none the
    // browser takes a vertical drag as a page scroll and cancels the pointer after one move.
    el.style.touchAction = "none";
    el.addEventListener("pointerdown", this.onAxisTouchDown, { capture: true });
    el.addEventListener("pointermove", this.onAxisTouchMove, { capture: true });
    el.addEventListener("pointerup", this.onAxisTouchEnd, { capture: true });
    el.addEventListener("pointercancel", this.onAxisTouchEnd, { capture: true });
    // Precision: v9 sets price AND volume precision together (E14). When the
    // consumer supplies `precision`, apply it to both; otherwise leave v9 defaults.
    if (opts.precision != null) this.chart.setPriceVolumePrecision(opts.precision, opts.precision);
  }

  // ---- internal: pane resolution
  /** Translate the public "main" id (or undefined) to v9's candle pane. */
  private resolvePane(paneId?: PaneId): PaneId {
    if (paneId === undefined || paneId === "main") return MAIN_PANE;
    return paneId;
  }

  /** Wheel down widens the price range (candles shrink), up narrows it, about the axis centre —
   *  the same range maths as v9's own axis drag. Double-click the axis to return to auto. */
  private onAxisWheel = (e: WheelEvent): void => {
    if (this.disposed || !e.deltaY) return;
    const hit = this.priceAxisAt(e.clientX, e.clientY);
    if (!hit) return;
    e.preventDefault();
    e.stopPropagation();
    this.scalePriceAxis(hit.axis, hit.range, e.deltaY > 0 ? AXIS_WHEEL_STEP : 1 / AXIS_WHEEL_STEP);
  };

  /** One finger on an axis, TradingView mobile: drag down on the price axis compresses the candles,
   *  up stretches them (about the axis centre); drag along the time axis zooms time. */
  private axisTouch: { pointer: number; kind: "price" | "time"; x: number; y: number; axis?: any; range?: any } | null = null;
  private onAxisTouchDown = (e: PointerEvent): void => {
    if (this.disposed || e.pointerType !== "touch" || this.axisTouch) return;
    const price = this.priceAxisAt(e.clientX, e.clientY);
    if (price) { this.axisTouch = { pointer: e.pointerId, kind: "price", x: e.clientX, y: e.clientY, ...price }; return; }
    if (this.onTimeAxis(e.clientX, e.clientY)) this.axisTouch = { pointer: e.pointerId, kind: "time", x: e.clientX, y: e.clientY };
  };
  private onAxisTouchMove = (e: PointerEvent): void => {
    const t = this.axisTouch;
    if (!t || e.pointerId !== t.pointer || this.disposed) return;
    e.preventDefault();
    if (t.kind === "price") {
      this.scalePriceAxis(t.axis, t.range, Math.exp((e.clientY - t.y) / AXIS_TOUCH_PX));   // from the range at touch-down
    } else {
      this.chart.zoomAtCoordinate(Math.exp((t.x - e.clientX) / AXIS_TOUCH_PX));           // incremental
      t.x = e.clientX;
    }
  };
  private onAxisTouchEnd = (e: PointerEvent): void => {
    if (this.axisTouch && e.pointerId === this.axisTouch.pointer) this.axisTouch = null;
  };

  /** The price axis under a client point (with its current range), if it can be scaled. */
  private priceAxisAt(clientX: number, clientY: number): { axis: any; range: any } | null {
    const box = this.el.getBoundingClientRect();
    const x = clientX - box.left, y = clientY - box.top;
    for (const id of this.panes.keys()) {
      const b = this.chart.getSize(id, "yAxis" as never); // v9 DomPosition.YAxis
      if (!b || x < b.left || x > b.left + b.width || y < b.top || y > b.top + b.height) continue;
      const axis = (this.chart as any).getDrawPaneById?.(id)?.getAxisComponent?.();
      const range = axis?.getRange?.();
      return range && axis.getScrollZoomEnabled() ? { axis, range: { ...range } } : null;
    }
    return null;
  }
  private onTimeAxis(clientX: number, clientY: number): boolean {
    const box = this.el.getBoundingClientRect();
    const b = this.chart.getSize("x_axis_pane" as never, "main" as never) ?? this.chart.getSize("x_axis_pane" as never);
    const x = clientX - box.left, y = clientY - box.top;
    return !!b && x >= b.left && x <= b.left + b.width && y >= b.top && y <= b.top + b.height;
  }
  /** Scale a price axis to `factor` × `base.range` about its centre (the same maths as v9's own drag). */
  private scalePriceAxis(axis: any, base: { from: number; range: number }, factor: number): void {
    const range = base.range * factor;
    const from = base.from - (range - base.range) / 2, to = from + range;
    const realFrom = axis.convertToRealValue(from), realTo = axis.convertToRealValue(to);
    axis.setRange({ from, to, range, realFrom, realTo, realRange: realTo - realFrom });
    (this.chart as any).adjustPaneViewport?.(false, true, true, true);
  }

  /** The bar time and price under a client point on the price pane (null on an axis / off the data). */
  private pointAt(clientX: number, clientY: number): { ts: number; value: number } | null {
    const box = this.el.getBoundingClientRect();
    const main = this.chart.getSize(MAIN_PANE, "main" as never);
    if (!main) return null;
    const x = clientX - box.left - main.left, y = clientY - box.top - main.top;
    if (x < 0 || y < 0 || x > main.width || y > main.height) return null;
    const [p] = (this.chart.convertFromPixel([{ x, y }], { paneId: MAIN_PANE }) as Array<{ timestamp?: number; value?: number }>) ?? [];
    return p?.timestamp && Number.isFinite(p.timestamp) ? { ts: p.timestamp, value: p.value ?? 0 } : null;
  }

  // ---- internal: event bus + error channel
  private emit<K extends keyof TickLineEvents>(type: K, payload: TickLineEvents[K]): void {
    const set = this.handlers.get(type);
    if (!set) return;
    for (const h of set) try { (h as Handler<K>)(payload); } catch { /* listener fault is isolated */ }
  }

  private emitError(err: TickLineError): void {
    this.setLoading("error");
    this.emit("error", err);
  }

  /** Signal that the loaded bars changed; a burst (a replay step's catch-up) fires once. */
  private barsChanged(): void {
    if (this.barsPending || this.disposed) return;
    this.barsPending = true;
    queueMicrotask(() => {
      this.barsPending = false;
      if (!this.disposed) this.emit("barsChange", {});
    });
  }

  /** Signal that getObjects() changed; bursts (restore, a study finishing) fire once. */
  private changed(): void {
    if (this.changePending || this.disposed) return;
    this.changePending = true;
    queueMicrotask(() => {
      this.changePending = false;
      if (!this.disposed) this.emit("objectsChange", {});
    });
  }

  /** Ensure v9 subscribeAction is wired exactly once per event type. */
  private ensureAction(type: keyof TickLineEvents): void {
    if (this.subscribed.has(type)) return;
    this.subscribed.add(type);
    if (type === "crosshairMove") {
      this.chart.subscribeAction(ActionType.OnCrosshairChange, (d) => {
        const data: any = d;
        const ts = data?.kLineData?.timestamp ?? data?.timestamp ?? 0;
        const value = data?.kLineData?.close ?? data?.value ?? 0;
        this.emit("crosshairMove", { ts, value });
      });
    } else if (type === "visibleRangeChange") {
      this.chart.subscribeAction(ActionType.OnVisibleRangeChange, () => {
        const r = this.getVisibleRange();
        // v9's index range is end-exclusive: to === length means the newest bar is in view
        const atEnd = this.chart.getVisibleRange().to >= (this.chart.getDataList?.() ?? []).length;
        if (r.from || r.to) this.emit("visibleRangeChange", { ...r, atEnd }); // skip the empty-chart range
      });
    } else if (type === "click") {
      // A press anywhere on the price pane, as TradingView does: v9's OnCandleBarClick only fires
      // on a candle body, so a click between or above candles synced nothing. A drag (pan) or a
      // long press is not a click.
      let down: { x: number; y: number; t: number } | null = null;
      this.el.addEventListener("pointerdown", (e) => { down = { x: e.clientX, y: e.clientY, t: e.timeStamp }; });
      this.el.addEventListener("pointerup", (e) => {
        const d = down; down = null;
        if (!d || this.disposed || Math.hypot(e.clientX - d.x, e.clientY - d.y) > CLICK_SLOP_PX || e.timeStamp - d.t > CLICK_MAX_MS) return;
        const at = this.pointAt(e.clientX, e.clientY);
        if (at) this.emit("click", at);
      });
    }
  }

  // ---- Lifecycle
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.studyTimer != null) clearTimeout(this.studyTimer);
    this.syncBinder?.remove(this);
    this.datafeedUnsub?.();
    this.datafeedUnsub = null;
    this.resizeObs?.disconnect();
    this.resizeObs = null;
    this.el.removeEventListener("wheel", this.onAxisWheel, { capture: true });
    this.el.removeEventListener("pointerdown", this.onAxisTouchDown, { capture: true });
    this.el.removeEventListener("pointermove", this.onAxisTouchMove, { capture: true });
    this.el.removeEventListener("pointerup", this.onAxisTouchEnd, { capture: true });
    this.el.removeEventListener("pointercancel", this.onAxisTouchEnd, { capture: true });
    this.handlers.clear();
    for (const rec of this.series.values()) releaseSeries(rec);
    this.series.clear();
    this.studies.clear();
    dispose(this.chart);
    this.loadingEl?.remove();
    this.loadingEl = null;
  }
  resize(): void { this.chart.resize(); }
  setLoading(state: LoadingState): void {
    if (this.disposed) return; // a late async step must not leave an overlay on a reused element
    this._loadingState = state;
    if (state === "ready") { this.loadingEl?.remove(); this.loadingEl = null; return; }
    if (!this.loadingEl) {
      const div = document.createElement("div");
      div.style.cssText = "position:absolute;inset:0;display:flex;align-items:center;justify-content:center;pointer-events:none;font:12px ui-monospace,monospace;color:#a1a1aa;background:rgba(0,0,0,0.35);z-index:10;";
      this.loadingEl = div;
      const positioned = this.el.style.position === "static" || !this.el.style.position;
      if (positioned) this.el.style.position = "relative";
      this.el.appendChild(div);
    }
    const labels: Record<LoadingState, string> = {
      loading: "Loading…", empty: "No data", error: "Error — see console", ready: "",
    };
    this.loadingEl.textContent = labels[state];
  }

  // ---- Data
  setData(bars: Bar[]): void { this.chart.applyNewData(bars.map(toKLine)); this.trade.sync(); this.barsChanged(); }
  updateData(bar: Bar): void {
    const list = this.chart.getDataList?.() ?? [];
    const opened = !list.length || bar.ts > list[list.length - 1].timestamp;   // a new candle, not an update of the last
    this.chart.updateData(toKLine(bar)); this.trade.sync(); this.barsChanged();
    if (opened && (this.studiesFollowLoaded() || this.known() != null)) this.scheduleStudies();
  }
  /** Pushed bars (live, replay steps) never page, so nothing else re-runs the studies over the loaded bars.
   *  Throttled: at most one run per 250 ms, and never while a run is still in flight (a newer request would drop the
   *  older result as stale, so with slow requests nothing would ever land during play): it waits and runs once after. */
  private scheduleStudies(): void {
    if (this.studyTimer != null || this.disposed || !this.studies.size) return;
    this.studyTimer = setTimeout(() => {
      this.studyTimer = null;
      if (this.disposed) return;
      if ([...this.studies.values()].some((r) => r.status === "loading")) { this.scheduleStudies(); return; }
      this.computeStudies();
    }, 250);
  }
  prependData(bars: Bar[]): void { for (const b of bars) this.chart.updateData(toKLine(b)); this.trade.sync(); this.barsChanged(); } // older bars: upsert by timestamp
  clearData(): void { this.chart.clearData(); this.trade.sync(); this.barsChanged(); }

  async setSymbol(symbol: string): Promise<void> {
    this.symbol = symbol;
    await this.reload();
  }
  async setPeriod(period: Period): Promise<void> {
    this.period = period;
    this.applyDrawingVisibility();
    await this.reload();
  }
  /** Re-fetch the current symbol/period from the datafeed (e.g. after a replay seek). */
  async refresh(): Promise<void> { await this.reload(); }

  /** Bring `ts` into view. If it is outside the loaded bars, reload a window centred on it
   *  (bounded feeds then page older AND newer bars on scroll). */
  async jumpTo(ts: number): Promise<void> {
    const list = this.chart.getDataList?.() ?? [];
    const inside = list.length > 0 && ts >= list[0].timestamp && ts <= list[list.length - 1].timestamp;
    if (!inside) {
      // applyNewData opens right-pinned, which fires a Backward load at once —
      // hold it until the view sits on `ts`.
      this.holdNewer = true;
      try { await this.reload(ts); } finally { this.holdNewer = false; }
    }
    this.centerOn(ts);
  }

  /** Scroll so `ts` sits mid-screen (v9's scrollToTimestamp puts it at the right edge). */
  private centerOn(ts: number): void {
    const list = this.chart.getDataList?.() ?? [];
    if (!list.length) { this.chart.scrollToTimestamp(ts); return; }
    let lo = 0, hi = list.length - 1;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (list[mid].timestamp < ts) lo = mid + 1; else hi = mid; }
    const space = this.chart.getBarSpace?.() || 8;
    const half = Math.floor((this.el.clientWidth || 800) / space / 2);
    this.chart.scrollToDataIndex(Math.min(list.length - 1, lo + half));
  }

  private feedRange(): { from: number; to: number } | null {
    if (!this.symbol) return null;
    return this.opts.datafeed?.getRange?.(this.symbol, this.period) ?? null;
  }

  /** Swap the datafeed subscription + refetch bars for the current symbol/period.
   *  `anchor` (jumpTo) loads a window centred on it instead of ending at the newest bar. */
  private async reload(anchor?: number): Promise<void> {
    const df = this.opts.datafeed;
    if (!df || !this.symbol || this.disposed) return;
    const seq = ++this.loadSeq;
    this.setLoading("loading");
    try {
      this.datafeedUnsub?.();
      this.datafeedUnsub = null;
      const range = this.feedRange();
      let from: number, to: number;
      const win = this.windowMs();
      const liveEdge = range?.to ?? Date.now(); // bounded feeds open at their END, live feeds at "now"
      if (anchor != null) {
        from = anchor - win / 2;
        to = Math.min(anchor + win / 2, liveEdge);
      } else {
        to = liveEdge;
        from = to - win;
      }
      this.resetSpecSeries(); // old symbol/period values must not survive, even if the re-request fails
      this.resetStudies();
      // with a history budget the first page is the newest N bars (jumpTo keeps its time window)
      const page = anchor == null ? this.historyPage(0) : undefined;
      const bars = lastN(await df.getBars(this.symbol, this.period, from, to, page), page);
      if (seq !== this.loadSeq || this.disposed) return; // superseded by a newer reload
      const olderMore = bars.length > 0 && (!range || bars[0].ts > range.from) && this.historyPage(bars.length) !== 0;
      this.chart.applyNewData(bars.map(toKLine), olderMore);
      this.trade.sync();
      this.barsChanged();
      if (bars.length) void this.refreshSpecSeries(bars[0].ts, bars[bars.length - 1].ts);
      this.computeStudies();
      // Live path (subscribe) only when the window reaches the feed's newest bar —
      // appending live bars to a mid-history window would leave a gap.
      if (to >= liveEdge) this.armLive();
      this.setLoading(bars.length === 0 ? "empty" : "ready");
    } catch (err) {
      if (seq !== this.loadSeq) return;
      this.emitError({ kind: "datafeed", op: "setSymbol/setPeriod", message: String((err as Error)?.message ?? err), cause: err, retryable: true });
    }
  }

  /** Subscribe to live bars for the current symbol/period, unless already subscribed. */
  private armLive(): void {
    const df = this.opts.datafeed;
    if (!df || !this.symbol || this.datafeedUnsub || this.disposed) return;
    this.datafeedUnsub = df.subscribe(this.symbol, this.period, (bar) => this.updateData(bar));
  }

  // ---- Panes (v9 has no standalone createPane — panes are indicator side-effects)
  createPane(opts?: PaneOptions): PaneId {
    const id = opts?.id ?? `pane_${Math.random().toString(36).slice(2, 9)}`;
    this.panes.set(id, { height: opts?.height, sticky: opts?.sticky, live: false });
    return id;
  }
  removePane(paneId: PaneId): void {
    if (paneId === "main" || paneId === MAIN_PANE) return; // main pane protected
    // remove all indicators in this pane
    for (const [indId, ref] of [...this.indicators]) {
      if (ref.paneId === paneId) { this.chart.removeIndicator(paneId, ref.v9); this.indicators.delete(indId); this.unorder(indId); }
    }
    for (const [sid, rec] of [...this.series]) {
      if (rec.paneId === paneId) { this.chart.removeIndicator(paneId, rec.name); this.series.delete(sid); releaseSeries(rec); this.unorder(sid); }
    }
    for (const rec of this.studies.values()) {
      if (rec.paneId === paneId) { rec.paneId = MAIN_PANE; rec.seriesIds = []; }
    }
    this.panes.delete(paneId);
    this.changed();
  }
  resizePane(paneId: PaneId, height: number): void {
    const pane = this.resolvePane(paneId);
    const rec = this.panes.get(pane);
    if (rec) rec.height = height;
    if (this.panes.get(pane)?.live) this.chart.setPaneOptions({ id: pane, height });
  }
  /** Move a Tier-2 series to another pane (re-created there with the same id, values and meta). */
  movePaneSeries(seriesId: SeriesId, paneId: PaneId): void {
    const rec = this.series.get(seriesId);
    if (!rec) { this.seriesError("movePaneSeries", `unknown series ${seriesId}`); return; }
    const target = this.resolvePane(paneId);
    if (target === rec.paneId) return;
    const from = rec.paneId;
    this.chart.removeIndicator(from, rec.name);
    rec.paneId = this.mountSeries(rec, target);
    this.dropPaneIfUnused(from);
  }
  getPanes(): PaneInfo[] {
    return [...this.panes.entries()].filter(([, r]) => r.live).map(([id, r]) => ({ id, height: r.height ?? 0 }));
  }

  // ---- Indicators (Tier 1 — native built-ins)
  /** Add a built-in. Several of the same kind may share a pane (EMA 20 + EMA 50). Returns ""
   *  when the indicator isn't registered. */
  addIndicator(name: BuiltinIndicator, paneId?: PaneId, params?: number[], opts?: { visible?: boolean }): IndicatorId {
    const pane = this.resolvePane(paneId);
    // isStack rule: the candle pane and an already-live sub-pane stack (v9 would otherwise
    // REPLACE the pane's instances); a new sub-pane is created standalone. kb/API.md §4.3.
    const isStack = pane === MAIN_PANE || !!this.panes.get(pane)?.live;
    const v9 = freeName(this.chart, name, pane, this.v9NamesOn(pane));
    const visible = opts?.visible ?? true;
    const created = v9 ? this.chart.createIndicator({ name: v9, calcParams: params, visible } as never, isStack, { id: pane }) : null;
    if (!v9 || !created) {
      this.emit("error", { kind: "internal", op: "addIndicator", retryable: false, message: `TickLine: addIndicator: "${name}" is not a registered indicator` });
      return "";
    }
    // materialize pane registry + apply recorded height
    const pr = this.panes.get(created);
    if (pr) { pr.live = true; if (pr.height != null) this.chart.setPaneOptions({ id: created, height: pr.height }); }
    else this.panes.set(created, { live: true, sticky: false });
    const inst = this.liveIndicator(created, v9);
    const id = `ind_${++this.objSeq}`;
    const p = params ?? ((inst?.calcParams ?? []) as number[]);
    const shift = [...this.indicators.values()].filter((r) => r.name === name).length;
    const rec: IndicatorRec = { name, v9, paneId: created, params: [...p], defaults: [...p], visible, styles: {}, shift };
    this.indicators.set(id, rec);
    this.order.push(id);
    if (shift && inst) this.chart.overrideIndicator({ name: v9, styles: { lines: builtinLineStyles(this.chart, inst, {}, shift) } } as never, created);
    this.changed();
    return id;
  }
  removeIndicator(id: IndicatorId): void {
    const ref = this.indicators.get(id);
    if (!ref) return;
    this.chart.removeIndicator(ref.paneId, ref.v9);
    this.indicators.delete(id);
    this.unorder(id);
    this.dropPaneIfUnused(ref.paneId);
    this.changed();
  }
  /** Auto-remove a non-sticky sub-pane that holds no built-in indicator and no series. */
  private dropPaneIfUnused(pane: PaneId): void {
    if (pane === MAIN_PANE) return;
    const stillUsed = [...this.indicators.values()].some((r) => r.paneId === pane)
      || [...this.series.values()].some((r) => r.paneId === pane);
    const rec = this.panes.get(pane);
    if (!stillUsed && rec && !rec.sticky) this.removePane(pane);
  }
  listIndicators(): { id: IndicatorId; name: string; paneId: PaneId; params: number[]; visible: boolean }[] {
    return [...this.indicators].map(([id, r]) => ({ id, name: r.name, paneId: r.paneId, params: [...r.params], visible: r.visible }));
  }
  private unorder(id: string): void {
    const i = this.order.indexOf(id);
    if (i >= 0) this.order.splice(i, 1);
  }
  /** v9 indicator names in use on a pane (built-ins and series). */
  private v9NamesOn(pane: PaneId): Set<string> {
    const s = new Set<string>();
    for (const r of this.indicators.values()) if (r.paneId === pane) s.add(r.v9);
    for (const r of this.series.values()) if (r.paneId === pane) s.add(r.name);
    return s;
  }
  private liveIndicator(pane: PaneId, v9: string): LiveIndicator | null {
    try { return (this.chart.getIndicatorByPaneId(pane, v9) as unknown as LiveIndicator) ?? null; } catch { return null; }
  }

  // ---- Studies (host-computed via StudyProvider, settings declared by the study)
  /** Add a study from the StudyProvider's catalog to this chart. It is computed for this
   *  chart's symbol / period now and after every reload. Unknown inputs take the defaults. */
  addStudy(studyId: string, opts: { inputs?: Record<string, StudyInputValue>; styles?: Record<string, StudyStyleValue>; visible?: boolean } = {}): StudyInstanceId {
    const provider = this.opts.studies;
    if (!provider) { this.studyError(null, "addStudy", "no StudyProvider was given (ChartOptions.studies)"); return ""; }
    const id = `study_${++this.objSeq}`;
    const rec: StudyRec = {
      id, studyId, schema: null, inputs: { ...opts.inputs }, styles: { ...opts.styles }, visible: opts.visible ?? true,
      status: "loading", result: null, seq: 0, paneId: MAIN_PANE, seriesIds: [],
    };
    this.studies.set(id, rec);
    this.order.push(id);
    this.changed();
    studyCatalog(provider).then((cat) => {
      if (this.disposed || this.studies.get(id) !== rec) return;
      const schema = cat.get(studyId);
      if (!schema) { this.studyError(rec, "addStudy", `unknown study "${studyId}"`); return; }
      rec.schema = schema;
      rec.inputs = resolveInputs(schema, rec.inputs);
      this.changed();
      void this.computeStudy(rec);
    }).catch((err) => this.studyError(rec, "list", String((err as Error)?.message ?? err)));
    return id;
  }
  removeStudy(id: StudyInstanceId): void {
    const rec = this.studies.get(id);
    if (!rec) return;
    this.studies.delete(id);
    this.unorder(id);
    rec.seq++;                       // drop any compute in flight
    this.trade.clearShapes(`study:${id}`);
    for (const sid of rec.seriesIds) this.removeSeries(sid);
    if (rec.paneId !== MAIN_PANE) this.removePane(rec.paneId);
    this.changed();
  }
  /** Re-run a study (e.g. after the host's data changed). */
  recomputeStudy(id: StudyInstanceId): void {
    const rec = this.studies.get(id);
    if (rec) void this.computeStudy(rec, true);
  }

  /** The span a study is computed over: the whole feed when it's bounded, else the loaded bars. */
  private studyRange(): { from: number; to: number } | null {
    const r = this.studiesFollowLoaded() ? null : this.feedRange();
    if (r) return r;
    const list = this.chart.getDataList?.() ?? [];
    return list.length ? { from: list[0].timestamp, to: list[list.length - 1].timestamp + this.periodMs() } : null;
  }
  /** Live feeds, and charts with studySpan "loaded": studies cover the loaded bars, not the feed. */
  private studiesFollowLoaded(): boolean { return this.opts.studySpan === "loaded" || !this.feedRange(); }
  /** Replay: the instant the market is known up to (null outside replay). */
  private known(): number | null { return this.opts.datafeed?.knownUntil?.() ?? null; }
  private computeStudies(): void { for (const rec of this.studies.values()) void this.computeStudy(rec); }
  /** A study's result belongs to one symbol/period: a reload onto another drops it right away. */
  private resetStudies(): void {
    const target = `${this.symbol}|${this.period}`;
    for (const rec of this.studies.values()) {
      if (!rec.target || rec.target === target) continue;
      rec.result = null; rec.key = undefined; rec.span = undefined; rec.target = undefined; rec.seq++;
      rec.status = "loading";
      this.renderStudy(rec);
      this.changed();
    }
  }
  private async computeStudy(rec: StudyRec, force = false): Promise<void> {
    const provider = this.opts.studies;
    const range = this.studyRange();
    if (!provider || !rec.schema || !this.symbol || !range) return; // runs again after the next load
    const known = this.known();
    const req = { id: rec.studyId, symbol: this.symbol, period: this.period, from: range.from, to: range.to, inputs: { ...rec.inputs }, ...(known != null ? { known } : {}) };
    // Replay recomputes at each cursor: `born` alone can't hide what a later bar changed in an older shape (its end,
    // its style, the newest-N choice). Outside replay a result over a span that covers this range still applies.
    const key = JSON.stringify([req.symbol, req.period, req.inputs, known]);
    if (known != null && rec.result && (rec.known == null || rec.known > known)) {   // it knows bars after the cursor
      rec.result = null;
      this.renderStudy(rec);
    }
    const covered = rec.span && rec.span.from <= req.from && rec.span.to >= req.to;
    if (!force && rec.key === key && covered && rec.status !== "error") return;
    rec.key = key;
    rec.span = { from: req.from, to: req.to };
    rec.target = `${req.symbol}|${req.period}`;
    const seq = ++rec.seq;
    rec.status = "loading"; rec.error = undefined;
    this.changed();
    try {
      const res = await provider.compute(req);
      if (this.disposed || this.studies.get(rec.id) !== rec || seq !== rec.seq) return;
      rec.result = res;
      rec.known = known ?? undefined;
      rec.status = "ready";
      this.renderStudy(rec);
      this.changed();
    } catch (err) {
      if (this.disposed || this.studies.get(rec.id) !== rec || seq !== rec.seq) return;
      rec.key = undefined; rec.span = undefined;   // let the next load retry
      this.studyError(rec, "compute", String((err as Error)?.message ?? err));
    }
  }
  /** Draw a study's result with its styles (or clear it when hidden / not computed). */
  private renderStudy(rec: StudyRec): void {
    const set = `study:${rec.id}`;
    for (const sid of rec.seriesIds) this.removeSeries(sid);
    rec.seriesIds = [];
    if (!rec.visible || !rec.result) { this.trade.clearShapes(set); return; }
    this.trade.setShapes(styledShapes(rec.schema, rec.styles, rec.result.shapes ?? []), set);
    for (const s of rec.result.series ?? []) {
      const st = effectiveStyle(rec.schema, rec.styles, s.key);
      if (st?.visible === false) continue;
      let pane: PaneId = MAIN_PANE;
      if (rec.schema && !rec.schema.overlay) {
        if (rec.paneId === MAIN_PANE) rec.paneId = this.createPane({ height: 100, sticky: true });
        pane = rec.paneId;
      }
      const meta: SeriesMeta = { label: s.label ?? st?.label ?? s.key, color: st?.color, precision: rec.schema?.values?.find((v) => v.key === s.key)?.precision ?? 2 };
      const sid = this.addSeries(pane, s.points, meta, undefined, rec.id);
      if (sid) rec.seriesIds.push(sid);
    }
  }
  /** A study failure: reported on the error channel, but it doesn't blank the chart. */
  private studyError(rec: StudyRec | null, op: string, message: string): void {
    if (rec) { rec.status = "error"; rec.error = message; this.changed(); }
    this.emit("error", { kind: "study", op, retryable: op !== "addStudy", message: `TickLine: study ${op}: ${message}` });
  }

  // ---- Objects (legend / object tree / settings dialog speak this one API)
  /** Everything on this chart the user can see, hide, remove or configure, in draw order. */
  getObjects(): ChartObject[] {
    const pub = (p: PaneId) => (p === MAIN_PANE ? "main" : p);
    const out: ChartObject[] = [];
    for (const id of this.order) {     // indicators, studies and series in the order they were added
      const ind = this.indicators.get(id), st = this.studies.get(id), se = this.series.get(id);
      if (ind) out.push({ kind: "indicator", id, name: ind.name, paneId: pub(ind.paneId), params: [...ind.params], visible: ind.visible });
      else if (st) {
        out.push({
          kind: "study", id, studyId: st.studyId, name: st.schema?.name ?? st.studyId, short: st.schema?.short ?? st.schema?.name ?? st.studyId,
          paneId: pub(st.paneId), inputs: { ...st.inputs }, visible: st.visible, status: st.status, ...(st.error ? { error: st.error } : {}),
        });
      } else if (se && !se.owner) out.push({ kind: "series", id, name: se.meta.label, paneId: pub(se.paneId), visible: se.visible !== false });
    }
    for (const [id, r] of this.overlays) out.push({ kind: "drawing", id, name: drawingName(r), tool: r.tool, visible: r.visible !== false });
    const n = this.trade.counts;
    const group = (id: AnnotationKind, name: string, count: number) => {
      if (count) out.push({ kind: "annotations", id, name, count, visible: !this.trade.isHidden(id) });
    };
    group("positions", "Trades", n.positions);
    group("markers", "Markers", n.markers);
    group("levels", "Levels", n.levels);
    return out;
  }
  /** The legend / object-tree title of an indicator or study: name + its input values. */
  objectTitle(id: string): string {
    const ind = this.indicators.get(id);
    if (ind) return [ind.name, ...ind.params].join(" ");
    const st = this.studies.get(id);
    if (st) return studyTitle(st.schema, st.studyId, st.inputs);
    return this.series.get(id)?.meta.label ?? (this.overlays.has(id) ? drawingName(this.overlays.get(id)!) : "");
  }
  /** Hide / show an indicator, study, series or drawing (it keeps its settings). */
  setObjectVisible(id: string, visible: boolean): void {
    const ind = this.indicators.get(id);
    if (ind) {
      ind.visible = visible;
      this.chart.overrideIndicator({ name: ind.v9, visible } as never, ind.paneId);
    } else if (this.studies.has(id)) {
      const rec = this.studies.get(id)!;
      rec.visible = visible;
      this.renderStudy(rec);
    } else if (this.series.has(id)) {
      const rec = this.series.get(id)!;
      rec.visible = visible;
      this.chart.overrideIndicator({ name: rec.name, visible } as never, rec.paneId);
    } else if (this.overlays.has(id)) {
      const r = this.overlays.get(id)!;
      r.visible = visible;
      this.chart.overrideOverlay({ id, visible: this.shown(r) } as never);
    } else if (id === "markers" || id === "positions" || id === "levels") {
      this.trade.setHidden(id, !visible);
    } else return;
    this.changed();
  }
  /** Remove an indicator, study, series or drawing. */
  removeObject(id: string): void {
    if (this.indicators.has(id)) this.removeIndicator(id);
    else if (this.studies.has(id)) this.removeStudy(id);
    else if (this.series.has(id)) this.removeSeries(id);
    else if (this.overlays.has(id)) this.removeDrawing(id);
  }
  /** An indicator's or study's settings in schema form; null for other objects (or a study
   *  whose catalog hasn't arrived yet). */
  getSettings(id: string): ObjectSettings | null {
    const ind = this.indicators.get(id);
    if (ind) {
      const inst = this.liveIndicator(ind.paneId, ind.v9);
      if (!inst) return null;
      const schema = builtinSchema(this.chart, inst, ind.paneId === MAIN_PANE, ind.defaults, ind.shift);
      const inputs: Record<string, StudyInputValue> = {};
      schema.inputs.forEach((inp, i) => { inputs[inp.key] = ind.params[i] ?? (inp.default as number); });
      return { schema, inputs, styles: { ...ind.styles } };
    }
    const st = this.studies.get(id);
    if (st?.schema) return { schema: st.schema, inputs: { ...st.inputs }, styles: { ...st.styles } };
    return null;
  }
  /** Apply settings from the dialog: inputs re-compute (or re-calc a built-in), styles redraw. */
  applySettings(id: string, patch: SettingsPatch): void {
    const ind = this.indicators.get(id);
    if (ind) {
      const inst = this.liveIndicator(ind.paneId, ind.v9);
      const over: Record<string, unknown> = { name: ind.v9 };
      if (patch.inputs) {
        const n = Math.max(ind.params.length, Object.keys(patch.inputs).length);
        const next: number[] = [];
        for (let i = 0; i < n; i++) next.push(Number(patch.inputs[`p${i}`] ?? ind.params[i]));
        ind.params = next.filter((v) => Number.isFinite(v));
        over.calcParams = ind.params;
      }
      if (patch.styles) {
        ind.styles = mergeStyles(ind.styles, patch.styles);
        if (inst) over.styles = { lines: builtinLineStyles(this.chart, inst, ind.styles, ind.shift) };
      }
      this.chart.overrideIndicator(over as never, ind.paneId);
      this.changed();
      return;
    }
    const st = this.studies.get(id);
    if (!st) return;
    if (patch.styles) st.styles = mergeStyles(st.styles, patch.styles);
    if (patch.inputs) {
      st.inputs = st.schema ? resolveInputs(st.schema, { ...st.inputs, ...patch.inputs }) : { ...st.inputs, ...patch.inputs };
      void this.computeStudy(st);   // a new key re-computes; the old shapes stay until it lands
    }
    if (patch.styles) this.renderStudy(st);
    this.changed();
  }

  /** OHLCV and every visible-or-hidden object's values at the bar at or before `ts`
   *  (the newest bar when `ts` is omitted / null). Drives the Data window and legend values. */
  valuesAt(ts?: number | null): ChartValues {
    const list = this.chart.getDataList?.() ?? [];
    const i = ts == null ? list.length - 1 : barIndexAtOrBefore(list, ts);
    if (i < 0 || !list.length) return { ts: null, bar: null, objects: [] };
    const k = list[i];
    const bar: Bar = { ts: k.timestamp, open: k.open, high: k.high, low: k.low, close: k.close, volume: k.volume ?? 0 };
    const objects: ChartValues["objects"] = [];
    for (const id of this.order) {
      const ind = this.indicators.get(id), st = this.studies.get(id), se = this.series.get(id);
      if (ind) {
        const inst = this.liveIndicator(ind.paneId, ind.v9);
        objects.push({ id, name: this.objectTitle(id), rows: inst ? builtinValues(this.chart, inst, i, ind.styles, ind.shift) : [] });
      } else if (st) {
        objects.push({ id, name: this.objectTitle(id), rows: this.studyRows(st, k.timestamp) });
      } else if (se && !se.owner) {
        const v = se.values.get(k.timestamp);
        objects.push({ id, name: se.meta.label, rows: [{ label: se.meta.label, value: v ?? null, color: se.meta.color, precision: se.meta.precision ?? 2 }] });
      }
    }
    return { ts: k.timestamp, bar, objects };
  }
  /** A study's rows: its declared values, then its plotted lines. */
  private studyRows(rec: StudyRec, t: number): ValueRow[] {
    const rows = studyValues(rec, t);
    for (const sid of rec.seriesIds) {
      const s = this.series.get(sid);
      if (s) rows.push({ label: s.meta.label, value: s.values.get(t) ?? null, color: s.meta.color, precision: s.meta.precision ?? 2 });
    }
    return rows;
  }

  // ---- Series (Tier 2 — host-computed; one pooled v9 indicator per series, see series.ts)
  /** Draw a host-computed series. Values are matched to bars by timestamp; a bar without a
   *  point is a gap. `"main"` overlays the candles; any other pane id gets its own pane.
   *  Pass `spec` when the points came from the SeriesSource: the series is then re-requested
   *  on reload / scroll-back and saved in `serialize()`. */
  plotSeries(paneId: PaneId, points: SeriesPoint[], meta: SeriesMeta, spec?: SeriesSpec): SeriesId {
    return this.addSeries(paneId, points, meta, spec);
  }
  /** `owner` = the study whose line this is (not listed on its own, not serialized). */
  private addSeries(paneId: PaneId, points: SeriesPoint[], meta: SeriesMeta, spec?: SeriesSpec, owner?: StudyInstanceId): SeriesId {
    if (!meta?.label) { this.seriesError("plotSeries", "meta.label is required"); return ""; }
    const { id, name } = allocSeries();
    const rec: SeriesRec = { id, name, paneId: "", meta, spec, values: new Map(), version: 0, owner };
    applyPoints(rec.values, points ?? []);
    bindSeries(rec);
    rec.paneId = this.mountSeries(rec, this.resolvePane(paneId));
    this.series.set(id, rec);
    if (!owner) { this.order.push(id); this.changed(); }
    return id;
  }
  /** Idempotent upsert by timestamp (one point or many); a non-finite value clears that bar. */
  updateSeries(id: SeriesId, point: SeriesPoint | SeriesPoint[]): void {
    const rec = this.series.get(id);
    if (!rec) { this.seriesError("updateSeries", `unknown series ${id}`); return; }
    applyPoints(rec.values, Array.isArray(point) ? point : [point]);
    this.recalcSeries(rec);
  }
  removeSeries(id: SeriesId): void {
    const rec = this.series.get(id);
    if (!rec) return;
    this.chart.removeIndicator(rec.paneId, rec.name);
    this.series.delete(id);
    releaseSeries(rec);
    this.unorder(id);
    this.dropPaneIfUnused(rec.paneId);
    if (!rec.owner) this.changed();
  }
  listSeries(): { id: SeriesId; label: string; paneId: PaneId }[] {
    return [...this.series.values()].filter((r) => !r.owner).map((r) => ({ id: r.id, label: r.meta.label, paneId: r.paneId }));
  }

  private mountSeries(rec: SeriesRec, pane: PaneId): PaneId {
    const isStack = pane === MAIN_PANE || !!this.panes.get(pane)?.live; // same rule as addIndicator
    const created = this.chart.createIndicator(seriesInstance(rec) as never, isStack, { id: pane });
    const used = created ?? pane;
    const p = this.panes.get(used);
    if (p) { p.live = true; if (p.height != null) this.chart.setPaneOptions({ id: used, height: p.height }); }
    else this.panes.set(used, { live: true, sticky: false });
    return used;
  }
  private recalcSeries(rec: SeriesRec): void {
    rec.version += 1;
    this.chart.overrideIndicator({ name: rec.name, calcParams: [rec.version] } as never, rec.paneId);
  }
  private seriesError(op: string, message: string): void {
    this.emitError({ kind: "series", op, retryable: false, message: `TickLine: ${op}: ${message}` });
  }
  /** On reload: SeriesSource-backed series follow the chart's CURRENT symbol and drop their old
   *  values right away (old timestamps no longer apply); refreshSpecSeries refills them. */
  private resetSpecSeries(): void {
    for (const rec of this.series.values()) {
      if (!rec.spec) continue;
      rec.spec = { ...rec.spec, symbol: this.symbol };
      if (rec.values.size) { rec.values.clear(); this.recalcSeries(rec); }
    }
  }
  /** Re-request every SeriesSource-backed series over [from, to] and merge the points in.
   *  An answer that lands after a newer reload is dropped. */
  private async refreshSpecSeries(from: number, to: number): Promise<void> {
    const src = this.opts.series;
    if (!src) return;
    const seq = this.loadSeq;
    for (const rec of this.series.values()) {
      if (!rec.spec) continue;
      try {
        const res = await src.request({ ...rec.spec, from, to });
        if (this.disposed || !this.series.has(rec.id) || seq !== this.loadSeq) continue;
        applyPoints(rec.values, res.points);
        this.recalcSeries(rec);
      } catch (err) {
        this.emitError({ kind: "series", op: "request", message: String((err as Error)?.message ?? err), cause: err, retryable: true });
      }
    }
  }

  // ---- Drawings
  // Points cross the boundary as TickLine {ts, value}; v9 wants {timestamp, value}. Every tool
  // is a tlDraw_* overlay (drawings.ts) whose full style rides in extendData.
  private toV9Points(points?: Point[]): Array<{ timestamp: number; value: number }> | undefined {
    return points?.map((p) => ({ timestamp: p.ts, value: p.value }));
  }
  private fromV9Points(overlay: { points?: Array<{ timestamp?: number; value?: number }> }, tool?: DrawTool): Point[] {
    const pts = (overlay.points ?? []).map((p) => ({ ts: p.timestamp ?? 0, value: p.value ?? 0 }));
    return tool ? pts.slice(0, canonCount(tool, pts.length)) : pts;
  }
  /** Handle look (TradingView: blue ring on the chart background). */
  private handleStyle(): Record<string, unknown> {
    const fill = this.lightUi ? "#ffffff" : "#131722";
    return { point: { color: fill, borderColor: "#2962ff", borderSize: 1.5, radius: 5, activeColor: fill, activeBorderColor: "#2962ff", activeBorderSize: 2, activeRadius: 6 } };
  }
  private ext(rec: OverlayRec): { style: DrawingStyle; selected: boolean } {
    return { style: rec.style, selected: this.selected === rec.id };
  }
  private shown(rec: OverlayRec): boolean {
    return !this.drawingsHidden && rec.visible !== false && visibleOnPeriod(rec.style, this.period);
  }

  /** v9 overlay lifecycle callbacks -> TickLine events (drawingCreated/Modified/Removed, …). */
  private makeOverlayHandlers(tool: DrawTool): Record<string, (e: OverlayEv) => boolean> {
    return {
      // interactive draw completed -> drawingCreated (after the tool's own point fix-ups)
      onDrawEnd: (e) => {
        const id = e.overlay?.id; if (!id) return false;
        const rec = this.overlays.get(id);
        const raw = (e.overlay?.points ?? []) as V9Pt[];
        const fixed = completePoints(tool, raw, { span: this.visibleSpan(), barMs: this.periodMs() });
        if (toolDef(tool)?.clicks === 0) {
          // open-ended (zig zag): re-create as the finished variant, once v9 is done with this event
          setTimeout(() => this.finishOpen(id, (fixed ?? []).map((p) => ({ ts: p.timestamp!, value: p.value! }))), 0);
          return false;
        }
        if (fixed) this.chart.overrideOverlay({ id, points: fixed } as never);
        const pts = fixed ? fixed.map((p) => ({ ts: p.timestamp ?? 0, value: p.value ?? 0 })) : this.fromV9Points(e.overlay ?? {}, tool);
        if (rec) rec.points = pts;
        else this.overlays.set(id, { id, tool, paneId: MAIN_PANE, points: pts, style: resolveStyle(tool) });
        this.emit("drawingCreated", { id, tool, points: pts, ...(rec ? { style: rec.style } : {}) });
        this.changed();
        if (tool === "text") this.emit("drawingEditRequest", { id, tab: "text" });
        return false;
      },
      // drag-to-modify ended -> drawingModified
      onPressedMoveEnd: (e) => {
        const id = e.overlay?.id; if (!id) return false;
        const rec = this.overlays.get(id);
        const t = rec?.tool ?? tool;
        const pts = this.fromV9Points(e.overlay ?? {}, t);
        if (rec) rec.points = pts;
        this.emit("drawingModified", { id, tool: t, points: pts });
        return false;
      },
      // clicked / clicked away -> the drawing Delete, the arrow keys and the mini toolbar act on
      onSelected: (e) => {
        const id = e.overlay?.id; if (!id) return false;
        this.selected = id;
        const rec = this.overlays.get(id);
        if (!rec) return false;
        this.chart.overrideOverlay({ id, extendData: this.ext(rec) } as never);
        this.emit("drawingSelected", { id, tool: rec.tool });
        return false;
      },
      onDeselected: (e) => {
        const id = e.overlay?.id; if (!id) return false;
        if (id === this.selected) this.selected = null;
        const rec = this.overlays.get(id);
        if (rec) this.chart.overrideOverlay({ id, extendData: this.ext(rec) } as never);
        this.emit("drawingDeselected", { id });
        return false;
      },
      onClick: (e) => {
        if (e.figureKey === "addText" && e.overlay?.id) this.emit("drawingEditRequest", { id: e.overlay.id, tab: "text" });
        return false;
      },
      onDoubleClick: (e) => {
        if (e.overlay?.id && this.overlays.has(e.overlay.id)) this.emit("drawingEditRequest", { id: e.overlay.id });
        return false;
      },
      // v9 REMOVES an overlay on right-click unless this returns true. Remember which drawing it
      // was instead: the context menu (ui/ContextMenu) opens for it on the contextmenu event.
      onRightClick: (e) => {
        const id = e.overlay?.id;
        if (id && this.overlays.has(id)) this.rightClicked = { id, at: Date.now() };
        return true;
      },
      // removed (programmatic or user) -> drawingRemoved
      onRemoved: (e) => {
        const id = e.overlay?.id; if (!id) return false;
        if (this.swapping.has(id)) return false;
        if (id === this.selected) { this.selected = null; this.emit("drawingDeselected", { id }); }
        this.overlays.delete(id);
        this.emit("drawingRemoved", { id });
        this.changed();
        return false;
      },
    };
  }

  /** Create an overlay with lifecycle handlers wired; track in the registry. Used by draw() and restore().
   *  No style = the tool's remembered style (what the user last picked for it). */
  private createTracked(tool: DrawTool, points?: Point[], style?: DrawStyle, done = false): DrawingId {
    if (this.drawingsHidden) this.setDrawingsHidden(false); // drawing while hidden shows them again (as TradingView)
    const def = toolDef(tool);
    const full = resolveStyle(tool, style, style ? null : loadTemplate(tool));
    const name = def ? overlayName(tool, done || !!points?.length) : tool;
    const id = this.chart.createOverlay({
      name, points: this.toV9Points(points), ...this.makeOverlayHandlers(tool),
      extendData: { style: full, selected: false }, styles: this.handleStyle(), lock: full.locked,
      visible: visibleOnPeriod(full, this.period),
    } as never);
    const did = (Array.isArray(id) ? id[0] : id) ?? "";
    if (did) { this.overlays.set(did, { id: did, tool, paneId: MAIN_PANE, points: points ?? [], style: full }); this.changed(); }
    return did;
  }

  /** Start drawing `tool` (click on the chart to place it), or draw it at `points` now. */
  draw(tool: DrawTool, points?: Point[], style?: DrawStyle): DrawingId {
    if (tool === "brush" && !points?.length) { this.startBrush(); return ""; }
    if (!points?.length) this.stopBrush();
    const did = this.createTracked(tool, points, style);
    // Programmatic draws (points given) get drawingCreated immediately; interactive
    // draws (no points) fire it via onDrawEnd when the user finishes.
    if (did && points && points.length) this.emit("drawingCreated", { id: did, tool, points, style: this.overlays.get(did)!.style });
    return did;
  }
  updateDrawing(id: DrawingId, points: Point[]): void {
    this.chart.overrideOverlay({ id, points: this.toV9Points(points) } as never);
    const rec = this.overlays.get(id);
    if (rec) rec.points = points;
    this.emit("drawingModified", { id, tool: rec?.tool ?? "trendline", points });
  }
  /** A drawing's tool, stored points and full style (what the settings dialog edits). */
  getDrawing(id: DrawingId): { id: DrawingId; tool: DrawTool; points: Point[]; style: DrawingStyle; visible: boolean } | null {
    const r = this.overlays.get(id);
    return r ? { id, tool: r.tool, points: r.points.map((p) => ({ ...p })), style: structuredClone(r.style), visible: r.visible !== false } : null;
  }
  /** Change part of a drawing's style (live). `remember` also makes it the tool's style for new drawings. */
  setDrawingStyle(id: DrawingId, patch: DrawStyle, opts: { remember?: boolean } = {}): void {
    const rec = this.overlays.get(id);
    if (!rec) return;
    rec.style = mergeStyle(rec.style, patch);
    this.chart.overrideOverlay({ id, extendData: this.ext(rec), lock: rec.style.locked, visible: this.shown(rec) } as never);
    if (opts.remember) saveTemplate(rec.tool, rec.style);
    this.emit("drawingModified", { id, tool: rec.tool, points: rec.points, style: patch });
    this.changed();
  }
  /** A copy of a drawing a few bars to the right (a horizontal line: a little lower), same style; its id. */
  cloneDrawing(id: DrawingId): DrawingId {
    const rec = this.overlays.get(id);
    if (!rec) return "";
    const pts = toolDef(rec.tool)?.coords?.[0] === "price"
      ? rec.points.map((p) => ({ ...p, value: p.value - this.visibleSpan() * 0.03 }))
      : rec.points.map((p) => ({ ts: this.tsAtBarIndex(this.barIndexOf(p.ts) + 5) || p.ts, value: p.value }));
    return this.draw(rec.tool, pts, structuredClone(rec.style));
  }
  /** Bar number of `ts` on the loaded bars (past the last bar it counts on in whole bars). */
  barIndexOf(ts: number): number {
    const list = this.chart.getDataList();
    if (!list.length) return 0;
    const last = list[list.length - 1].timestamp;
    if (ts > last) return list.length - 1 + Math.round((ts - last) / this.periodMs());
    return barIndexAtOrBefore(list, ts);
  }
  /** The time of bar number `i` (beyond the loaded bars: projected by the period). */
  tsAtBarIndex(i: number): number {
    const list = this.chart.getDataList();
    if (!list.length) return 0;
    const n = Math.round(i);
    if (n < 0) return list[0].timestamp + n * this.periodMs();
    if (n < list.length) return list[n].timestamp;
    return list[list.length - 1].timestamp + (n - list.length + 1) * this.periodMs();
  }
  /** The high–low span of the bars in view (sizes default positions and clone offsets). */
  private visibleSpan(): number {
    const list = this.chart.getDataList();
    if (!list.length) return 0;
    const r = (this.chart.getVisibleRange?.() ?? {}) as { from?: number; to?: number };
    const from = Math.max(0, Math.floor(r.from ?? 0)), to = Math.min(list.length, Math.ceil(r.to ?? list.length));
    let hi = -Infinity, lo = Infinity;
    for (let i = from; i < to; i++) { hi = Math.max(hi, list[i].high); lo = Math.min(lo, list[i].low); }
    return Number.isFinite(hi - lo) ? hi - lo : 0;
  }
  /** Replace an open-ended drawing still being placed with its finished variant. */
  private finishOpen(id: DrawingId, pts: Point[]): void {
    const rec = this.overlays.get(id);
    if (!rec) return;
    this.swapping.add(id);
    this.chart.removeOverlay(id);
    this.swapping.delete(id);
    this.overlays.delete(id);
    if (id === this.selected) this.selected = null;
    if (pts.length < 2) { this.emit("drawingRemoved", { id }); this.changed(); return; }
    const nid = this.createTracked(rec.tool, pts, rec.style, true);
    if (nid) this.emit("drawingCreated", { id: nid, tool: rec.tool, points: pts, style: rec.style });
  }

  // brush: a free-hand stroke, captured before the chart sees the pointer (no panning meanwhile)
  private stopBrush(): boolean {
    if (!this.brushOff) return false;
    this.brushOff();
    this.brushOff = null;
    return true;
  }
  private startBrush(): void {
    this.stopBrush();
    const el = this.el;
    let id = "", pts: Point[] = [], last: { x: number; y: number } | null = null;
    const block = (e: Event) => { e.stopPropagation(); if (e.cancelable && e.type.startsWith("touch")) e.preventDefault(); };
    const down = (e: PointerEvent) => {
      block(e);
      if (e.button !== 0) return;
      const p = this.pointAt(e.clientX, e.clientY);
      if (!p) return;
      pts = [p]; last = { x: e.clientX, y: e.clientY };
      id = this.createTracked("brush", [p, p]);
      try { el.setPointerCapture(e.pointerId); } catch { /* synthetic pointer */ }
    };
    const move = (e: PointerEvent) => {
      if (!id) return;
      block(e);
      if (last && Math.hypot(e.clientX - last.x, e.clientY - last.y) < 3) return;
      const p = this.pointAt(e.clientX, e.clientY);
      if (!p) return;
      pts.push(p); last = { x: e.clientX, y: e.clientY };
      this.chart.overrideOverlay({ id, points: this.toV9Points(pts) } as never);
    };
    const up = (e: PointerEvent) => {
      if (!id) return;
      block(e);
      const rec = this.overlays.get(id);
      if (rec) rec.points = pts;
      if (pts.length > 1 && rec) this.emit("drawingCreated", { id, tool: "brush", points: pts, style: rec.style });
      else this.removeDrawing(id);
      id = "";
      this.stopBrush();
    };
    const types = ["mousedown", "mousemove", "mouseup", "touchstart", "touchmove", "touchend", "click", "dblclick"];
    el.addEventListener("pointerdown", down, true);
    el.addEventListener("pointermove", move, true);
    el.addEventListener("pointerup", up, true);
    for (const t of types) el.addEventListener(t, block, true);
    const cursor = el.style.cursor;
    el.style.cursor = "crosshair";
    this.brushOff = () => {
      el.removeEventListener("pointerdown", down, true);
      el.removeEventListener("pointermove", move, true);
      el.removeEventListener("pointerup", up, true);
      for (const t of types) el.removeEventListener(t, block, true);
      el.style.cursor = cursor;
    };
  }
  /** Re-apply each drawing's per-timeframe visibility (after a period change). */
  private applyDrawingVisibility(): void {
    for (const [id, r] of this.overlays) this.chart.overrideOverlay({ id, visible: this.shown(r) } as never);
  }

  removeDrawing(id: DrawingId): void {
    // removeOverlay fires the overlay's onRemoved -> drawingRemoved + registry delete.
    this.chart.removeOverlay(id);
    // Safety net in case the engine doesn't fire onRemoved for this id.
    if (this.overlays.has(id)) { this.overlays.delete(id); this.emit("drawingRemoved", { id }); this.changed(); }
  }
  clearDrawings(): void {
    const ids = [...this.overlays.keys()];
    this.chart.removeOverlay(); // remove all (incl. the synced-cursor + trade overlays)
    this.overlays.clear();
    this.selected = null;
    this.xhairIds.clear();      // cursors were removed too; forget them so setCrosshair recreates
    this.trade.invalidate();    // trade annotations aren't drawings — bring them back
    for (const id of ids) this.emit("drawingRemoved", { id });
    if (ids.length) this.changed();
  }
  serialize(): LayoutSnapshot {
    // a drawing still being placed has no points yet: not saved (it would restore as a stray tool)
    const drawings: DrawingSnapshot[] = [...this.overlays.entries()].filter(([, r]) => r.points.length > 0).map(([id, r]) => ({
      id, tool: r.tool, points: r.points, ...(r.style ? { style: r.style } : {}),
    }));
    const r = this.getVisibleRange();
    return {
      version: 1,
      drawings,
      panes: this.getPanes(),
      // specs only (data is re-requested on restore); host-plotted series without a spec aren't saved
      seriesSpecs: [...this.series.values()].filter((r) => r.spec)
        .map((r): SeriesSpecEntry => ({ id: r.id, spec: r.spec!, paneId: r.paneId, meta: r.meta })),
      viewRange: { from: r.from, to: r.to },
      indicators: [...this.indicators].map(([id, i]): IndicatorEntry => ({
        name: i.name, paneId: i.paneId === MAIN_PANE ? "main" : i.paneId, params: [...i.params], visible: i.visible,
        ...(Object.keys(i.styles).length ? { styles: i.styles } : {}), pos: this.order.indexOf(id),
      })),
      studies: [...this.studies].map(([id, s]): StudyEntry => ({
        studyId: s.studyId, inputs: { ...s.inputs }, visible: s.visible,
        ...(Object.keys(s.styles).length ? { styles: s.styles } : {}), pos: this.order.indexOf(id),
      })),
    };
  }
  /** Rehydrate a snapshot. `opts` restores only some parts — e.g. `{ drawings: false }` when
   *  the host keeps drawings elsewhere (they are then left untouched). */
  restore(json: LayoutSnapshot, opts: RestoreOptions = {}): void {
    if (opts.drawings !== false) {
      this.clearDrawings();
      // Re-create silently (no drawingCreated burst) — restore is a bulk rehydrate.
      for (const d of json.drawings ?? []) if (d.points?.length) this.createTracked(d.tool, d.points, d.style);
    }
    // Indicators and studies replace the current ones (older snapshots have none: leave them),
    // re-added in the order they were in (`pos`), so legends and the object tree read the same.
    if (json.indicators) for (const id of [...this.indicators.keys()]) this.removeIndicator(id);
    if (json.studies) for (const id of [...this.studies.keys()]) this.removeStudy(id);
    const entries = [
      ...(json.indicators ?? []).map((e) => ({ pos: e.pos ?? Infinity, add: () => this.restoreIndicator(e, json.panes ?? []) })),
      ...(json.studies ?? []).map((e) => ({ pos: e.pos ?? Infinity, add: () => { this.addStudy(e.studyId, { inputs: e.inputs, styles: e.styles, visible: e.visible }); } })),
    ];
    entries.sort((a, b) => a.pos - b.pos).forEach((e) => e.add());
    for (const p of json.panes ?? []) if (p.height != null) this.resizePane(p.id, p.height);
    if (json.viewRange && opts.view !== false) this.setVisibleRange(json.viewRange.from, json.viewRange.to);
    if (opts.series !== false) void this.restoreSeries(json.seriesSpecs ?? [], json.panes ?? []);
  }
  private restoreIndicator(e: IndicatorEntry, panes: PaneInfo[]): void {
    const h = panes.find((p) => p.id === e.paneId)?.height;
    const pane = e.paneId === "main" || this.panes.get(e.paneId)?.live ? e.paneId : this.createPane({ id: e.paneId, height: h });
    const id = this.addIndicator(e.name, pane, e.params, { visible: e.visible });
    if (id && e.styles) this.applySettings(id, { styles: e.styles });
  }
  /** Re-request saved series specs (data is never stored) and plot them again. */
  private async restoreSeries(entries: SeriesSpecEntry[], panes: PaneInfo[]): Promise<void> {
    const src = this.opts.series;
    if (!entries.length) return;
    if (!src) { this.seriesError("restore", "layout has series specs but no SeriesSource was given"); return; }
    const list = this.chart.getDataList?.() ?? [];
    const range = list.length ? { from: list[0].timestamp, to: list[list.length - 1].timestamp } : {};
    for (const e of entries) {
      try {
        // follow what the chart shows now: its symbol and the bars it has loaded
        const spec = { ...e.spec, symbol: this.symbol || e.spec.symbol };
        const res = await src.request({ ...spec, ...range });
        if (this.disposed) return;
        this.plotSeries(e.paneId, res.points, { ...res.meta, ...e.meta }, spec);
        const h = panes.find((p) => p.id === e.paneId)?.height;
        if (h != null) this.resizePane(e.paneId, h);   // the pane only exists now that the series made it
      } catch (err) {
        this.emitError({ kind: "series", op: "request", message: String((err as Error)?.message ?? err), cause: err, retryable: true });
      }
    }
  }

  // ---- Trade primitives
  // `priceLine` uses v9's NATIVE priceLine overlay (verified registered:
  // getSupportedOverlays() includes "priceLine"). Upsert-by-id; the native
  // overlay auto-renders the price as the y-axis label. A custom text label
  // ("Entry"/"SL") needs a custom overlay template (v1.5).
  priceLine(id: string, price: number, style?: PriceLineStyle): void {
    this.chart.removeOverlay(id); // upsert: clear any existing overlay with this id
    this.chart.createOverlay({
      name: "priceLine",
      id,
      points: [{ value: price }],
      styles: style?.color ? { line: { color: style.color, size: style.width ?? 1 } } : undefined,
    } as never);
  }
  removePriceLine(id: string): void { this.chart.removeOverlay(id); }

  // Trade annotations (TradeLayer): replace-all setters, non-interactive, not
  // serialized. Each is shown only while its bar is loaded — so in replay they
  // appear as the replay reaches them.
  /** Buy/sell arrows, circles, squares on bars (custom `tlMarker` overlay). */
  setMarkers(marks: Marker[]): void { this.trade.setMarkers(marks); this.changed(); }
  /** TradingView-style Long/Short Position boxes (custom `tlPosition` overlay). */
  setPositions(positions: TradePosition[]): void { this.trade.setPositions(positions); this.changed(); }
  /** Horizontal levels over a time span, e.g. PDH/PDL per day (custom `tlLevel` overlay). */
  setLevels(levels: LevelLine[]): void { this.trade.setLevels(levels); this.changed(); }
  /** Remove all markers, positions, levels and shapes. */
  clearTradeAnnotations(): void {
    this.trade.clear();
    for (const rec of this.studies.values()) if (rec.result) this.renderStudy(rec); // clear() took their shapes too
    this.changed();
  }
  /** Data-driven segments / boxes / labels (studies, host-computed structure), in a named set:
   *  replacing one set leaves the others alone. Drawn only while their bars are loaded. */
  setShapes(shapes: Shape[], setId = "default"): void { this.trade.setShapes(shapes, setId); }
  /** Remove one shape set, or all of them. */
  clearShapes(setId?: string): void { this.trade.clearShapes(setId); }

  /** Switch theme at runtime ("dark" | "light" | raw v9 styles object). */
  setTheme(theme: Theme): void {
    const t = resolveTheme(theme);
    if (t.styles) this.chart.setStyles(t.styles as never);
    this.el.style.background = t.background ?? "";
    this.lightUi = theme === "light";
    for (const id of this.overlays.keys()) this.chart.overrideOverlay({ id, styles: this.handleStyle() } as never);
  }

  // ---- View & sync
  setVisibleRange(from: number, to: number, atEnd = false): void {
    // No native window setter: fit [from,to] by spacing, then pin `to` to the right
    // edge (v9's scrollToDataIndex/scrollToTimestamp place the target at the RIGHT edge).
    const list = this.chart.getDataList?.() ?? [];
    const width = this.el.clientWidth || 800;
    const toIdx = barIndexAtOrBefore(list, to);
    if (atEnd && list.length && from >= list[0].timestamp) {
      // The source follows its newest bar (live / replay): match its zoom but follow OUR
      // newest bar with the usual right gap. Pinning `to` to the edge would erase the gap
      // and, across timeframes (a 1h `to` is an hour-bucket start), hide the newest bars.
      const fromIdx = Math.max(0, barIndexAtOrBefore(list, from));
      const room = Math.max(1, width - this.chart.getOffsetRightDistance());
      this.chart.setBarSpace(Math.max(1, room / Math.max(1, list.length - fromIdx)));
      this.chart.scrollToRealTime();
    } else if (toIdx >= 0 && from >= list[0].timestamp) {
      // Count LOADED bars in the window: session gaps (nights, weekends) hold no bars,
      // so wall-clock span / period would overcount ~4x on NSE.
      const fromIdx = Math.max(0, barIndexAtOrBefore(list, from));
      this.chart.setBarSpace(Math.max(1, width / Math.max(1, toIdx - fromIdx + 1)));
      this.chart.scrollToDataIndex(toIdx);
    } else {
      // Window not (fully) loaded: approximate from the wall-clock span.
      const bars = Math.ceil(Math.max(1, to - from) / this.periodMs());
      this.chart.setBarSpace(Math.max(1, width / Math.max(1, bars)));
      this.chart.scrollToTimestamp(to);
    }
  }
  private periodMs(): number {
    try { return periodToMs(this.period); } catch { return 300_000; }
  }
  /** Bars to ask for next with `loaded` on the chart: the period's page, clipped to the cap
   *  (0 = at the cap, stop loading); undefined without a history budget (time windows). */
  private historyPage(loaded: number): number | undefined {
    const h = this.opts.history;
    if (!h) return undefined;
    const page = Math.max(1, Math.floor(h.bars(this.period)));
    return h.max == null ? page : Math.max(0, Math.min(page, h.max - loaded));
  }
  private windowMs(): number {
    const p = this.periodMs();
    return Math.min(Math.max(MIN_WINDOW, p * TARGET_BARS), p * MAX_BARS);
  }
  scrollTo(ts: number): void { this.chart.scrollToTimestamp(ts); }
  /** Zoom around a timestamp. `factor` is the KLineChart bar-space scale (px per bar);
   *  omit it to just center on `ts` without changing zoom (no-op zoom was the old bug). */
  zoomTo(ts: number, factor?: number): void {
    if (factor == null) this.chart.scrollToTimestamp(ts);
    else this.chart.zoomAtTimestamp(factor, ts);
  }
  /** Position a synced "linked cursor" at `ts` (+ optional price line at `value`).
   *  v9 has no public crosshair setter, so this is an overlay-based emulation used
   *  by multi-chart Time/Crosshair sync (kb/CHARTMANAGER.md §5). Cheap upsert (override). */
  setCrosshair(ts: number, value?: number): void {
    if (!ts) { this.clearCrosshair(); return; }
    this.upsertCursor(XHAIR_V, "verticalStraightLine", [{ timestamp: ts }]);
    if (value != null) this.upsertCursor(XHAIR_H, "horizontalStraightLine", [{ value }]);
    else if (this.xhairIds.has(XHAIR_H)) { this.chart.removeOverlay(XHAIR_H); this.xhairIds.delete(XHAIR_H); } // time-only cursor
    this.edgeHint(ts);
  }
  clearCrosshair(): void {
    for (const id of this.xhairIds) this.chart.removeOverlay(id);
    this.xhairIds.clear();
    this.edgeHint(null);
  }
  /** A synced time this chart isn't showing gets a pill on the side it lies ("◀ 13 May 09:40"),
   *  so the cursor never just vanishes; a click on the source chart scrolls it into view. */
  private edgeHint(ts: number | null): void {
    const list = this.chart.getDataList?.() ?? [];
    const r = this.chart.getVisibleRange();
    const first = list[Math.max(0, r.from)]?.timestamp, last = list[Math.min(list.length, r.to) - 1]?.timestamp;
    const side = ts == null || first == null || last == null ? null : ts < first ? "left" : ts > last + this.periodMs() ? "right" : null;
    if (!side) { if (this.hintEl) this.hintEl.style.display = "none"; return; }
    if (!this.hintEl) {
      const div = document.createElement("div");
      div.style.cssText = "position:absolute;top:44px;z-index:9;pointer-events:none;padding:2px 7px;border-radius:6px;font:11px ui-monospace,monospace;white-space:nowrap;background:rgba(167,139,250,0.92);color:#0b0b12;";
      if (!this.el.style.position || this.el.style.position === "static") this.el.style.position = "relative";
      this.el.appendChild(div);
      this.hintEl = div;
    }
    const when = new Intl.DateTimeFormat("en-GB", { timeZone: this.opts.timezone ?? "UTC", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(ts!));
    const main = this.chart.getSize(MAIN_PANE, "main" as never);
    this.hintEl.textContent = side === "left" ? `◀ ${when}` : `${when} ▶`;
    this.hintEl.style.left = side === "left" ? `${(main?.left ?? 0) + 8}px` : "";
    this.hintEl.style.right = side === "right" ? `${(this.el.clientWidth - (main ? main.left + main.width : this.el.clientWidth)) + 8}px` : "";
    this.hintEl.style.display = "";
  }
  private upsertCursor(id: string, name: string, points: Array<{ timestamp?: number; value?: number }>): void {
    if (this.xhairIds.has(id)) {
      this.chart.overrideOverlay({ id, points } as never);
    } else {
      this.chart.createOverlay({
        id, name, points, lock: true,
        styles: { line: { color: "#a78bfa", style: "dashed", size: 1 } },
      } as never);
      this.xhairIds.add(id);
    }
  }
  /** Visible window as timestamps (ms). v9's getVisibleRange() returns bar INDICES
   *  ([from, to) into the data list); translate so the public API speaks time. */
  getVisibleRange(): { from: number; to: number } {
    const r = this.chart.getVisibleRange();
    const list = this.chart.getDataList?.() ?? [];
    if (!list.length) return { from: 0, to: 0 };
    const at = (i: number) => list[Math.min(list.length - 1, Math.max(0, i))].timestamp;
    return { from: at(r.from), to: at(r.to - 1) };
  }
  setTimezone(tz: string): void { this.chart.setTimezone(tz); } // v1, native (D-T5)

  // ---- Keyboard-sized view actions (shortcuts.ts binds the TradingView keys to these)
  /** Scroll by `bars` bars: positive shows older bars (TradingView ←), negative newer. */
  scrollBars(bars: number): void { this.chart.scrollByDistance(bars * this.chart.getBarSpace()); }
  /** Zoom the time axis by `scale` (>1 in, <1 out) around the crosshair, else the centre. */
  zoom(scale: number): void { this.chart.zoomAtCoordinate(scale); }
  /** TradingView "Reset chart": default bar spacing, newest bar in view, price axis back to auto. */
  resetView(): void {
    this.chart.setBarSpace(DEFAULT_BAR_SPACE);
    this.chart.scrollToRealTime();
    this.applyPriceScale(); // setStyles with a yAxis type turns auto-scaling back on (v9)
  }
  getPriceScale(): PriceScale { return { ...this.scale }; }
  setPriceScale(patch: Partial<PriceScale>): void {
    const s = { ...this.scale, ...patch };
    if (patch.log) s.percent = false;
    if (patch.percent) s.log = false;
    this.scale = s;
    this.applyPriceScale();
  }
  private applyPriceScale(): void {
    const { log, percent, invert } = this.scale;
    this.chart.setStyles({ yAxis: { type: log ? "log" : percent ? "percentage" : "normal", reverse: invert } } as never);
  }

  /** Hide every drawing at once, or show them again (each keeps its own visible flag). */
  setDrawingsHidden(hidden: boolean): void {
    this.drawingsHidden = hidden;
    for (const [id, r] of this.overlays) this.chart.overrideOverlay({ id, visible: this.shown(r) } as never);
  }
  get drawingsAreHidden(): boolean { return this.drawingsHidden; }
  /** The drawing the user last clicked, or null. */
  get selectedDrawing(): DrawingId | null { return this.selected && this.overlays.has(this.selected) ? this.selected : null; }
  /** The drawing right-clicked just now (within `withinMs`), once: the context menu's target. */
  takeRightClickedDrawing(withinMs = 1000): DrawingId | null {
    const r = this.rightClicked;
    this.rightClicked = null;
    return r && Date.now() - r.at <= withinMs && this.overlays.has(r.id) ? r.id : null;
  }
  /** The price at a point of the chart element (px from its top-left), on the main pane's scale. */
  priceAt(x: number, y: number): number | null {
    const p = this.chart.convertFromPixel([{ x, y }], { paneId: "candle_pane", absolute: true } as never) as { value?: number } | { value?: number }[];
    const v = Array.isArray(p) ? p[0]?.value : p.value;
    return typeof v === "number" && Number.isFinite(v) ? v : null;
  }
  /** Esc: abandon any drawing still being placed (a zig zag with 2+ points is finished instead)
   *  or leave brush mode. True when there was one. */
  cancelDrawing(): boolean {
    const brush = this.stopBrush();
    const open = [...this.overlays.keys()].filter((id) => {
      const o = this.chart.getOverlayById(id);
      return o != null && o.currentStep !== OVERLAY_DONE;
    });
    for (const id of open) {
      const rec = this.overlays.get(id)!;
      const o = this.chart.getOverlayById(id) as { points?: V9Pt[] } | null;
      // the last point follows the pointer; the ones before it were placed
      const placed = completePoints(rec.tool, (o?.points ?? []).slice(0, -1), { span: 0, barMs: 0 }) ?? [];
      if (toolDef(rec.tool)?.clicks === 0 && placed.length >= 2) this.finishOpen(id, placed.map((p) => ({ ts: p.timestamp!, value: p.value! })));
      else this.removeDrawing(id);
    }
    return brush || open.length > 0;
  }
  /** Move the selected drawing by whole bars / a price step (arrow keys). */
  nudgeDrawing(id: DrawingId, bars: number, value: number): void {
    const rec = this.overlays.get(id);
    if (!rec?.points.length) return;
    const list = this.chart.getDataList();
    const pts = rec.points.map((p) => {
      if (!bars || !list.length) return { ts: p.ts, value: p.value + value };
      const i = Math.max(0, Math.min(list.length - 1, barIndexAtOrBefore(list, p.ts) + bars));
      return { ts: list[i].timestamp, value: p.value + value };
    });
    this.updateDrawing(id, pts);
  }
  /** The chart as a PNG data URL (drawings included). */
  snapshot(): string {
    const bg = getComputedStyle(this.el).backgroundColor;
    return this.chart.getConvertPictureUrl(true, "png", bg && bg !== "rgba(0, 0, 0, 0)" ? bg : "#0b0b0e");
  }

  // ---- Groups (SyncController wires these; ChartManager injects the binder)
  /** @internal — ChartManager wires a SyncController in so linkGroup/syncConfig work. */
  attachSync(binder: SyncBinder): void { this.syncBinder = binder; }
  linkGroup(groupId: string | null): void {
    this.syncGroup = groupId;
    if (!this.syncBinder) return;
    this.syncBinder.remove(this);
    if (groupId) this.syncBinder.add(this, groupId);
  }
  syncConfig(cfg: SyncConfig): void { this.syncBinder?.setConfig(this, cfg); }

  /** Current symbol / period (read-only; SyncController partitions crosshair+drawings by symbol). */
  get symbolId(): string { return this.symbol; }
  get periodId(): Period { return this.period; }
  get group(): string | null { return this.syncGroup; }

  // ---- Events
  on<K extends keyof TickLineEvents>(type: K, handler: Handler<K>): Unsubscribe {
    let set = this.handlers.get(type) as Set<Handler<K>> | undefined;
    if (!set) { set = new Set(); this.handlers.set(type, set as Set<Function>); }
    set.add(handler);
    // Lazy-wire the v9 action subscription for the typed events.
    if (type === "crosshairMove" || type === "visibleRangeChange" || type === "click") {
      this.ensureAction(type);
    }
    return () => { set!.delete(handler); };
  }

  /** The adapters/config this chart was created with (datafeed, series, storage, …). */
  get options(): Readonly<ChartOptions> { return this.opts; }

  /** Current loading/error overlay state (kb/ARCHITECTURE.md §10). */
  get loadingState(): LoadingState { return this._loadingState; }

  /** The element the chart is mounted in (overlay UI such as the legend attaches here). */
  get element(): HTMLElement { return this.el; }
  /** A pane's box inside the chart element (px); "main" = the candle pane. */
  paneBounds(paneId: PaneId): { top: number; height: number; width: number } | null {
    try {
      const b = this.chart.getSize(this.resolvePane(paneId));
      return b ? { top: b.top, height: b.height, width: b.width } : null;
    } catch { return null; }
  }

  /** Escape hatch for the build phase / advanced hosts. */
  get raw(): Chart { return this.chart; }
}

/** Build a live-updating chart from a Datafeed. The primary factory (kb/API.md §1). */
export function createChart(el: HTMLElement, opts: ChartOptions): ChartController {
  return new ChartController(el, opts);
}

// Re-export so consumers can reach BarBuilder without a second import.
export { BarBuilder };
