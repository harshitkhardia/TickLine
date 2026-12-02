// The three seams the host implements (kb/ARCHITECTURE.md §2). Plus ChartOptions.

import type {
  Bar, Period, Unsubscribe, Json, SeriesSpec, SeriesResponse, SeriesPoint,
  Theme, SessionSpec, StudySchema, StudyRequest, StudyResult,
} from "./types";

// BARS — always delivers bars, never raw ticks. Tick→bar aggregation is the
// adapter's job (use BarBuilder if your source is a tick/trade stream).
export interface Datafeed {
  /** Bars in [from, to]. `countBack` (TradingView's periodParams.countBack) is set when the chart
   *  has a `history` budget: it wants the LAST `countBack` bars ending at `to`, and a feed that
   *  honours it may reach back past `from` (or stop short of it). Feeds that ignore it return
   *  [from, to] and TickLine keeps the newest `countBack`. */
  getBars(symbol: string, period: Period, from: number, to: number, countBack?: number): Promise<Bar[]>;
  subscribe(symbol: string, period: Period, onBar: (bar: Bar) => void): Unsubscribe;
  /** Optional: the [from,to] span the feed can serve. Historical/replay feeds implement
   *  it so the chart opens at the data's END (not `Date.now()`) and can page NEWER bars
   *  when scrolled right after a `jumpTo`. Live feeds omit it. */
  getRange?(symbol: string, period: Period): { from: number; to: number } | null;
  /** Optional (replay): the time the market is known up to (the end of the cursor's base bar), or null when not
   *  replaying. A study shape decided by a bar that hasn't closed by then stays hidden, even though the study was
   *  computed from that bar's complete data. */
  knownUntil?(): number | null;
}

// INDICATORS (Tier 2 only — MTF / parity / backtest-safe / custom). Standard
// indicators use in-library built-ins (addIndicator) and need no adapter (D-T4).
export interface SeriesSource {
  request(spec: SeriesSpec): Promise<SeriesResponse>;
  stream?(spec: SeriesSpec, onPoint: (p: SeriesPoint) => void): Unsubscribe;
}

// STUDIES — host-computed indicators that declare their own settings (StudySchema).
// TickLine asks for the catalog once, and computes an instance per chart, for that chart's
// symbol / period, whenever its inputs change or the chart reloads.
export interface StudyProvider {
  list(): Promise<StudySchema[]>;
  compute(req: StudyRequest): Promise<StudyResult>;
}

// PERSISTENCE (layout + drawings). TickLine serializes to JSON; host decides where.
export interface Storage {
  load(key: string): Promise<Json | null>;
  save(key: string, value: Json): Promise<void>;
}

/** How much history a chart loads, TradingView-style: the newest `bars(period)` bars on open,
 *  that many more per scroll back, and never more than `max` in all (its plan's bar limit). */
export interface HistoryLimits {
  bars: (period: Period) => number;
  max?: number;
}

export interface ChartOptions {
  datafeed: Datafeed;
  /** Bar-count paging (see HistoryLimits). Absent: time windows (≥7 days / ≥500 bars per page). */
  history?: HistoryLimits;
  series?: SeriesSource;
  studies?: StudyProvider;
  /** What a study is computed over: "feed" (default) = the whole bounded feed (getRange), so a
   *  replay cursor only clips it; "loaded" = the bars on the chart, re-computed as more page in.
   *  Use "loaded" for long feeds (years of 1m bars), where the whole feed is far too much. */
  studySpan?: "feed" | "loaded";
  storage?: Storage;
  theme?: Theme;
  timezone?: string;   // IANA name; DISPLAY only (bars stay UTC). Default "UTC" (D-T5).
  session?: SessionSpec; // absent => 24h-continuous (D-T5)
  precision?: number;
  locale?: string;
  autoResize?: boolean;
}
