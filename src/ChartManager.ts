// ChartManager — drives a grid of charts (kb/CHARTMANAGER.md §6). One instance owns
// N ChartControllers, a SharedDatafeed (dedup + derive-from-base), and a
// SyncController (crosshair/drawings/time/dateRange). It adds the COMMAND-fan-out
// sync dimensions on top: symbol, interval, indicators.
//
// The host owns the DOM grid (which element each chart mounts in); ChartManager
// owns the charts, their data feed, their synchronization, AND the layout state the
// shared UI (toolbars, object tree, data window) follows: which layout template, which
// chart is active (a pointer-down in a chart's element selects it), whether it is
// maximized. Panels listen to `change` / `activeChange`, or use onActive() to follow
// whichever chart is active.

import { createChart, ChartController } from "./ChartController";
import { SyncController } from "./SyncController";
import { createSharedDatafeed } from "./SharedDatafeed";
import type { Datafeed, HistoryLimits, SeriesSource, StudyProvider, Storage } from "./adapters";
import type {
  Period, SyncConfig, Theme, SessionSpec, BuiltinIndicator, PaneId, IndicatorId,
  GridSnapshot, TickLineEvents, Unsubscribe, StudyInputValue, StudyStyleValue, StudyInstanceId,
} from "./types";
import { LAYOUTS, type LayoutTemplate } from "./layouts";

const GROUP = "grid";
const MAIN_PANE = "candle_pane"; // v9's candle pane id, as reported by listIndicators()
const DEFAULT_SYNC: SyncConfig = {
  symbol: false, interval: false,
  crosshair: true, timeCursor: false, drawings: true, indicators: true, time: true, dateRange: true,
};

export interface ChartManagerOptions {
  datafeed: Datafeed;
  series?: SeriesSource;
  studies?: StudyProvider;
  /** Forwarded to every chart (ChartOptions.studySpan / history). */
  studySpan?: "feed" | "loaded";
  history?: HistoryLimits;
  storage?: Storage;
  timezone?: string;
  theme?: Theme;
  sync?: SyncConfig;
  /** Per-instrument session, forwarded to SharedDatafeed for session-anchored derivation. */
  session?: (symbol: string) => SessionSpec | undefined;
  /** Layout templates on offer (default: LAYOUTS) and the one to start with (default: the first). */
  layouts?: LayoutTemplate[];
  layout?: string;
}

/** What the shared UI renders from (immutable snapshot; a new object after every change). */
export interface LayoutState {
  layout: string;                 // template id
  active: number;                 // index of the active chart (-1: none)
  maximized: boolean;             // only the active chart is shown
  sync: SyncConfig;
  cells: { symbol: string; period: Period }[];
}
export interface ChartManagerEvents {
  change: LayoutState;
  activeChange: { chart: ChartController | null; index: number };
}

interface Cell { chart: ChartController; el: HTMLElement; symbol: string; period: Period; offPointer: () => void; }

export class ChartManager {
  private readonly sync = new SyncController();
  private readonly shared: Datafeed;
  private cells: Cell[] = [];
  private cfg: SyncConfig;
  private readonly opts: ChartManagerOptions;
  private readonly templates: LayoutTemplate[];
  private layoutId: string;
  private activeChartRef: ChartController | null = null;
  private maximizedFlag = false;
  private snap: LayoutState | null = null;
  private handlers = new Map<keyof ChartManagerEvents, Set<(e: never) => void>>();

  constructor(opts: ChartManagerOptions) {
    this.opts = opts;
    this.shared = createSharedDatafeed(opts.datafeed, { session: opts.session });
    this.cfg = { ...DEFAULT_SYNC, ...(opts.sync ?? {}) };
    this.templates = opts.layouts?.length ? opts.layouts : LAYOUTS;
    this.layoutId = opts.layout && this.templates.some((t) => t.id === opts.layout) ? opts.layout : this.templates[0].id;
  }

  // ---- events ---------------------------------------------------------------
  on<K extends keyof ChartManagerEvents>(type: K, handler: (e: ChartManagerEvents[K]) => void): Unsubscribe {
    let set = this.handlers.get(type);
    if (!set) { set = new Set(); this.handlers.set(type, set); }
    set.add(handler as (e: never) => void);
    return () => { set!.delete(handler as (e: never) => void); };
  }
  private emit<K extends keyof ChartManagerEvents>(type: K, e: ChartManagerEvents[K]): void {
    for (const h of this.handlers.get(type) ?? []) try { (h as (e: ChartManagerEvents[K]) => void)(e); } catch { /* isolated */ }
  }
  private changed(): void {
    this.snap = null;
    this.emit("change", this.getState());
  }
  /** Listen to an event of whichever chart is active; follows the active chart as it changes. */
  onActive<K extends keyof TickLineEvents>(type: K, handler: (e: TickLineEvents[K]) => void): Unsubscribe {
    let off = this.activeChartRef?.on(type, handler);
    const offActive = this.on("activeChange", ({ chart }) => { off?.(); off = chart?.on(type, handler); });
    return () => { off?.(); offActive(); };
  }

  // ---- layout state ---------------------------------------------------------
  getState(): LayoutState {
    if (!this.snap) {
      this.snap = {
        layout: this.layoutId,
        active: this.activeChartRef ? this.cells.findIndex((c) => c.chart === this.activeChartRef) : -1,
        maximized: this.maximizedFlag,
        sync: { ...this.cfg },
        cells: this.cells.map((c) => ({ symbol: c.symbol, period: c.period })),
      };
    }
    return this.snap;
  }
  getTemplates(): LayoutTemplate[] { return this.templates; }
  get template(): LayoutTemplate { return this.templates.find((t) => t.id === this.layoutId) ?? this.templates[0]; }
  /** Choose a layout template (the host re-tiles its grid and adds / removes charts to match). */
  setLayout(id: string): void {
    if (id === this.layoutId || !this.templates.some((t) => t.id === id)) return;
    this.layoutId = id;
    this.changed();
  }
  get activeChart(): ChartController | null { return this.activeChartRef; }
  /** Make a chart (or the chart at an index) the one the shared UI acts on. */
  setActive(target: ChartController | number): void {
    const chart = typeof target === "number" ? this.cells[target]?.chart : target;
    if (!chart || chart === this.activeChartRef || !this.cellOf(chart)) return;
    this.activeChartRef = chart;
    this.emit("activeChange", { chart, index: this.cells.findIndex((c) => c.chart === chart) });
    this.changed();
  }
  get maximized(): boolean { return this.maximizedFlag; }
  /** Show only the active chart (the others stay alive, so un-maximizing is instant). */
  setMaximized(on: boolean): void {
    if (on === this.maximizedFlag) return;
    this.maximizedFlag = on;
    this.changed();
  }

  /** Create a chart in `el`, wire it into the group, and load its symbol/period. */
  addChart(el: HTMLElement, spec: { symbol: string; period: Period }): ChartController {
    const chart = createChart(el, {
      datafeed: this.shared,
      series: this.opts.series,
      studies: this.opts.studies,
      studySpan: this.opts.studySpan,
      history: this.opts.history,
      storage: this.opts.storage,
      timezone: this.opts.timezone,
      theme: this.opts.theme,
      autoResize: true,
    });
    chart.attachSync(this.sync);
    chart.linkGroup(GROUP);
    chart.syncConfig(this.cfg);
    // any press inside the chart selects it (capture: before the chart's own handlers)
    const onPointer = () => this.setActive(chart);
    el.addEventListener("pointerdown", onPointer, true);
    const cell: Cell = { chart, el, symbol: spec.symbol, period: spec.period, offPointer: () => el.removeEventListener("pointerdown", onPointer, true) };
    this.cells.push(cell);
    void this.loadCell(cell);
    if (!this.activeChartRef) this.setActive(chart);
    else this.changed();
    return chart;
  }

  removeChart(chart: ChartController): void {
    const i = this.cells.findIndex((c) => c.chart === chart);
    if (i < 0) return;
    const [cell] = this.cells.splice(i, 1);
    cell.offPointer();
    this.sync.remove(cell.chart);
    cell.chart.dispose();
    if (this.activeChartRef === chart) {
      this.activeChartRef = null;
      const next = this.cells[Math.min(i, this.cells.length - 1)]?.chart ?? null;
      if (next) this.setActive(next);
      else this.emit("activeChange", { chart: null, index: -1 });
    }
    this.changed();
  }

  getCharts(): ChartController[] { return this.cells.map((c) => c.chart); }

  // ---- symbol / interval (COMMAND fan-out, whole layout) --------------------
  /** Change one chart's symbol; if symbol-sync is on, changes the whole layout. */
  async setSymbol(chart: ChartController, symbol: string): Promise<void> {
    const cell = this.cellOf(chart);
    if (!cell) return;
    if (this.cfg.symbol) await this.setSymbolAll(symbol);
    else { cell.symbol = symbol; this.changed(); await chart.setSymbol(symbol); }
  }
  async setPeriod(chart: ChartController, period: Period): Promise<void> {
    const cell = this.cellOf(chart);
    if (!cell) return;
    if (this.cfg.interval) await this.setPeriodAll(period);
    else { cell.period = period; this.changed(); await chart.setPeriod(period); }
  }
  async setSymbolAll(symbol: string): Promise<void> {
    for (const c of this.cells) c.symbol = symbol;
    this.changed();
    await Promise.all(this.cells.map((c) => c.chart.setSymbol(symbol)));
  }
  async setPeriodAll(period: Period): Promise<void> {
    for (const c of this.cells) c.period = period;
    this.changed();
    await Promise.all(this.cells.map((c) => c.chart.setPeriod(period)));
  }

  // ---- indicators (COMMAND fan-out, symbol-scoped) --------------------------
  /** Add an indicator to `chart`; if indicators-sync is on, add it to same-symbol siblings too. */
  addIndicator(chart: ChartController, name: BuiltinIndicator, paneId?: PaneId, params?: number[]): IndicatorId {
    const id = chart.addIndicator(name, paneId, params);
    if (this.cfg.indicators) {
      const sym = this.cellOf(chart)?.symbol;
      for (const c of this.cells) if (c.chart !== chart && c.symbol === sym) c.chart.addIndicator(name, paneId, params);
    }
    return id;
  }
  /** Remove an indicator from `chart`; if indicators-sync is on, remove the matching one
   *  (same name, same main-vs-sub-pane placement) from same-symbol siblings too. */
  removeIndicator(chart: ChartController, id: IndicatorId): void {
    const ref = chart.listIndicators().find((i) => i.id === id);
    chart.removeIndicator(id);
    if (!ref || !this.cfg.indicators) return;
    const onMain = (paneId: PaneId) => paneId === MAIN_PANE;
    const sym = this.cellOf(chart)?.symbol;
    for (const c of this.cells) {
      if (c.chart === chart || c.symbol !== sym) continue;
      // same name, placement AND params: with EMA 20 + EMA 50 on a sibling, take the matching one
      const same = (i: { name: string; paneId: PaneId; params: number[] }) => i.name === ref.name && onMain(i.paneId) === onMain(ref.paneId);
      const peers = c.chart.listIndicators().filter(same);
      const peer = peers.find((i) => i.params.join() === ref.params.join()) ?? peers[0];
      if (peer) c.chart.removeIndicator(peer.id);
    }
  }

  /** Add a study to `chart`; if indicators-sync is on, to same-symbol siblings too. */
  addStudy(chart: ChartController, studyId: string, opts?: { inputs?: Record<string, StudyInputValue>; styles?: Record<string, StudyStyleValue> }): StudyInstanceId {
    const id = chart.addStudy(studyId, opts);
    if (this.cfg.indicators) {
      const sym = this.cellOf(chart)?.symbol;
      for (const c of this.cells) if (c.chart !== chart && c.symbol === sym) c.chart.addStudy(studyId, opts);
    }
    return id;
  }

  // ---- sync config ----------------------------------------------------------
  setSync(cfg: Partial<SyncConfig>): void {
    this.cfg = { ...this.cfg, ...cfg };
    for (const c of this.cells) c.chart.syncConfig(this.cfg);
    this.changed();
  }
  getSync(): SyncConfig { return { ...this.cfg }; }

  // ---- persistence ----------------------------------------------------------
  /** The whole workspace: layout, active chart, sync, and each chart's symbol / period /
   *  indicators / studies / drawings. */
  serializeLayout(): GridSnapshot {
    const s = this.getState();
    return {
      version: 2,
      layout: s.layout, active: s.active, maximized: s.maximized, sync: { ...s.sync },
      cells: this.cells.map((c) => ({ symbol: c.symbol, period: c.period, layout: c.chart.serialize() })),
    };
  }
  /** Apply a snapshot onto the current cells, by index (cells must already exist: create
   *  `snap.cells.length` charts in the template `snap.layout` first). */
  async restoreLayout(snap: GridSnapshot): Promise<void> {
    if (snap.sync) this.setSync(snap.sync);
    if (snap.layout) this.setLayout(snap.layout);
    if (snap.maximized != null) this.setMaximized(snap.maximized);
    if (snap.active != null && snap.active >= 0) this.setActive(snap.active);
    for (let i = 0; i < this.cells.length && i < snap.cells.length; i++) {
      const cell = this.cells[i];
      const saved = snap.cells[i];
      cell.symbol = saved.symbol; cell.period = saved.period;
      await cell.chart.setPeriod(saved.period);
      await cell.chart.setSymbol(saved.symbol);
      cell.chart.restore(saved.layout);
    }
    this.changed();
  }

  disposeAll(): void {
    for (const c of this.cells) { c.offPointer(); this.sync.remove(c.chart); c.chart.dispose(); }
    this.cells = [];
    if (this.activeChartRef) { this.activeChartRef = null; this.emit("activeChange", { chart: null, index: -1 }); }
    this.changed();
  }

  private cellOf(chart: ChartController): Cell | undefined { return this.cells.find((c) => c.chart === chart); }
  private async loadCell(cell: Cell): Promise<void> {
    await cell.chart.setPeriod(cell.period);
    await cell.chart.setSymbol(cell.symbol);
  }
}
