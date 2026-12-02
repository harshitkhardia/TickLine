// ReplayController — TradingView "Bar Replay" over ANY Datafeed (historical lake, backtest
// window, even a live feed). Hand it to ChartManager as the datafeed; every chart in the layout
// then shares one replay cursor.
//
//   • No cursor (default): a pass-through — getBars / getRange / subscribe go to the inner feed.
//   • With a cursor: only base (1m) bars at or before the cursor exist. getBars / getRange are
//     clipped to it, and a higher timeframe's last, still-forming bar is rebuilt from its own 1m
//     bars up to the cursor, so it never shows a future high / low / close.
//   • step / play reveal the next bars of the CLOCK (a symbol + period, usually the active
//     chart's): each step completes one bar of that period. The newly revealed 1m bars of every
//     subscribed symbol are pushed through subscribe() — the path a live feed uses — and
//     ChartManager's SharedDatafeed folds them into each chart's timeframe.
//   • seek / start / stop move the cursor in one jump, which a live update can't express: they
//     fire onSeek and the host refreshes its charts (attachReplayToManager does that).
//
// Unlike ReplayDatafeed (one fixed in-memory series) this needs no bars up front: it reads the
// inner feed in `chunkMs` windows as the replay moves forward.

import type { Datafeed } from "./adapters";
import type { ChartManager } from "./ChartManager";
import type { Bar, Period, SessionSpec, Unsubscribe } from "./types";
import { SessionClock, periodToMs } from "./session";
import { lowerBound } from "./StaticDatafeed";

export interface ReplayControllerOptions {
  /** Per-symbol trading session: a step completes one session-anchored bar (NSE 1h = 09:15, 10:15…). */
  session?: (symbol: string) => SessionSpec | undefined;
  /** Base period revealed bar by bar. Default "1m" (what SharedDatafeed subscribes). */
  base?: Period;
  /** How much base history the clock reads ahead per request, ms. Default 3 days. */
  chunkMs?: number;
  /** Bars (of the clock period) per second while playing. Default 5. */
  speed?: number;
}

export interface ReplayControllerState {
  /** In replay (a cursor is set). */
  active: boolean;
  /** Timestamp of the newest revealed base bar; null outside replay. */
  cursor: number | null;
  playing: boolean;
  /** A step is fetching bars. */
  loading: boolean;
  speed: number;
  /** What a step advances by. */
  clock: { symbol: string; period: Period } | null;
  /** The inner feed's span for the clock symbol (a scrubber's bounds), if it has one. */
  range: { from: number; to: number } | null;
  /** The cursor reached the end of the data. */
  ended: boolean;
}

const DAY = 86_400_000;
const FRAME_MS = 100;
const EMPTY_LIMIT = 30;   // consecutive empty chunks before an unbounded feed counts as ended

type Cache = { symbol: string; bars: Bar[]; hi: number; done: boolean };

export class ReplayController implements Datafeed {
  readonly inner: Datafeed;
  private opts: Required<Omit<ReplayControllerOptions, "session">> & Pick<ReplayControllerOptions, "session">;
  private cursor: number | null = null;
  private clock: { symbol: string; period: Period } | null = null;
  private speed: number;
  private timer: ReturnType<typeof setInterval> | null = null;
  private carry = 0;
  private busy = false;
  private ended = false;
  private cache: Cache | null = null;           // the clock symbol's base bars from the cursor on
  private gen = 0;                               // bumped by every jump: an older step must not write
  private listeners = new Map<string, Set<(b: Bar) => void>>();   // symbol → base-period subscribers
  private stateCbs = new Set<(s: ReplayControllerState) => void>();
  private seekCbs = new Set<() => void>();
  private clocks = new Map<string, SessionClock>();

  constructor(inner: Datafeed, opts: ReplayControllerOptions = {}) {
    this.inner = inner;
    this.opts = { base: opts.base ?? "1m", chunkMs: opts.chunkMs ?? 3 * DAY, speed: opts.speed ?? 5, session: opts.session };
    this.speed = this.opts.speed;
  }

  // ---------------------------------------------------------------- Datafeed
  async getBars(symbol: string, period: Period, from: number, to: number, countBack?: number): Promise<Bar[]> {
    const cur = this.cursor;
    if (cur == null) return this.inner.getBars(symbol, period, from, to, countBack);
    const end = Math.min(to, cur);
    if (end < from && !countBack) return [];
    const bars = (await this.inner.getBars(symbol, period, from, end, countBack)).filter((b) => b.ts <= cur);
    if (period !== this.opts.base && bars.length) await this.trimForming(symbol, period, bars, cur);
    return bars;
  }

  knownUntil(): number | null {
    return this.cursor == null ? null : this.cursor + periodToMs(this.opts.base);
  }

  getRange(symbol: string, period: Period): { from: number; to: number } | null {
    const r = this.inner.getRange?.(symbol, period) ?? null;
    if (this.cursor == null) return r;
    return { from: r?.from ?? 0, to: r ? Math.min(this.cursor, r.to) : this.cursor };
  }

  subscribe(symbol: string, period: Period, onBar: (bar: Bar) => void): Unsubscribe {
    // live bars from the inner feed pass only outside replay; replay bars come from advance()
    const innerOff = this.inner.subscribe(symbol, period, (b) => { if (this.cursor == null) onBar(b); });
    if (period !== this.opts.base) return innerOff;
    let set = this.listeners.get(symbol);
    if (!set) { set = new Set(); this.listeners.set(symbol, set); }
    set.add(onBar);
    return () => { innerOff(); set!.delete(onBar); };
  }

  // ---------------------------------------------------------------- state
  get state(): ReplayControllerState {
    const c = this.clock;
    return {
      active: this.cursor != null, cursor: this.cursor, playing: this.timer != null, loading: this.busy,
      speed: this.speed, clock: c, range: c ? this.inner.getRange?.(c.symbol, this.opts.base) ?? null : null, ended: this.ended,
    };
  }
  onState(cb: (s: ReplayControllerState) => void): Unsubscribe { this.stateCbs.add(cb); return () => { this.stateCbs.delete(cb); }; }
  /** Fires after every jump of the cursor (start, seek, stop): refresh the charts. */
  onSeek(cb: () => void): Unsubscribe { this.seekCbs.add(cb); return () => { this.seekCbs.delete(cb); }; }
  private emit(): void { const s = this.state; for (const cb of this.stateCbs) cb(s); }

  // ---------------------------------------------------------------- controls
  /** What a step advances by (usually the active chart's symbol and period). */
  setClock(symbol: string, period: Period): void {
    if (this.clock?.symbol === symbol && this.clock.period === period) return;
    if (this.cache && this.cache.symbol !== symbol) this.cache = null;
    this.clock = { symbol, period };
    this.emit();
  }
  setSpeed(barsPerSecond: number): void { this.speed = Math.max(0.1, barsPerSecond); this.emit(); }

  /** Enter replay with `ts` as the newest visible moment (or jump there if already in replay). */
  start(ts: number): void { this.seek(ts); }

  /** Move the cursor to `ts` in one jump (clamped to the clock's range). */
  seek(ts: number): void {
    const r = this.state.range;
    const t = r ? Math.max(r.from, Math.min(ts, r.to)) : ts;
    this.jump(t);
  }

  /** Leave replay: the charts show everything again. */
  stop(): void {
    this.pause();
    if (this.cursor == null) return;
    this.jump(null);
  }

  play(): void {
    if (this.timer || this.cursor == null) return;
    if (this.ended) return;
    this.carry = 0;
    this.timer = setInterval(() => {
      this.carry += (this.speed * FRAME_MS) / 1000;
      const n = Math.floor(this.carry);
      if (n > 0 && !this.busy) { this.carry -= n; void this.step(n); }
    }, FRAME_MS);
    this.emit();
  }
  pause(): void {
    if (!this.timer) return;
    clearInterval(this.timer);
    this.timer = null;
    this.emit();
  }
  toggle(): void { if (this.timer) this.pause(); else this.play(); }

  /** Reveal the next `n` bars of the clock period. Auto-pauses at the end of the data. */
  async step(n = 1): Promise<void> {
    if (this.cursor == null || !this.clock || this.busy) return;
    const gen = this.gen;
    this.busy = true;
    this.emit();
    try {
      const target = await this.nextCursor(Math.max(1, Math.floor(n)));
      if (gen !== this.gen) return;
      if (target == null) { this.ended = true; this.pause(); return; }
      await this.advance(target, gen);
    } finally {
      this.busy = false;
      if (gen === this.gen) this.emit();
    }
  }

  dispose(): void {
    this.pause();
    this.gen++;
    this.listeners.clear();
    this.stateCbs.clear();
    this.seekCbs.clear();
  }

  // ---------------------------------------------------------------- internals
  private jump(ts: number | null): void {
    this.gen++;
    this.cursor = ts;
    this.ended = false;
    this.busy = false;
    if (ts == null || (this.cache && ts < (this.cache.bars[0]?.ts ?? Infinity))) this.cache = null;
    for (const cb of this.seekCbs) cb();
    this.emit();
  }

  private sessionClock(symbol: string): SessionClock {
    let c = this.clocks.get(symbol);
    if (!c) { c = new SessionClock(this.opts.session?.(symbol)); this.clocks.set(symbol, c); }
    return c;
  }

  /** Bucket of `ts` at `pMs`: session-anchored intraday, one bucket per session for daily+. */
  private bucket(symbol: string, ts: number, pMs: number): number {
    return this.sessionClock(symbol).bucketOf(ts, pMs);
  }

  /** Base bars of the clock symbol after the cursor, read ahead in chunks; false = no more data. */
  private async more(): Promise<boolean> {
    const c = this.cache!;
    if (c.done) return false;
    const end = this.inner.getRange?.(c.symbol, this.opts.base)?.to;
    for (let empty = 0; empty < EMPTY_LIMIT; empty++) {
      if (end != null && c.hi >= end) { c.done = true; return false; }
      const from = c.hi + 1, to = c.hi + this.opts.chunkMs;
      const got = await this.inner.getBars(c.symbol, this.opts.base, from, to);
      c.hi = to;
      const last = c.bars[c.bars.length - 1]?.ts ?? -Infinity;
      const fresh = got.filter((b) => b.ts > last && b.ts >= from && b.ts <= to);
      if (fresh.length) { c.bars.push(...fresh); return true; }
    }
    c.done = true;
    return false;
  }

  /** The cursor after `n` more bars of the clock period: the last base bar of the n-th bar to
   *  complete (a partly revealed bar counts as the first). null = nothing left. */
  private async nextCursor(n: number): Promise<number | null> {
    const { symbol, period } = this.clock!;
    const cur = this.cursor!;
    if (!this.cache || this.cache.symbol !== symbol) this.cache = { symbol, bars: [], hi: cur, done: false };
    const c = this.cache;
    // drop what's behind the cursor (kept small while playing for hours)
    const behind = lowerBound(c.bars, cur + 1);
    if (behind > 0) c.bars.splice(0, behind);
    if (!c.bars.length && !(await this.more())) return null;
    const pMs = periodToMs(period);
    let k = -1, done = 0;
    for (;;) {
      if (k + 1 >= c.bars.length && !(await this.more())) return k >= 0 ? c.bars[k].ts : null;
      k++;
      if (k + 1 >= c.bars.length) await this.more();
      const next = c.bars[k + 1];
      if (!next || this.bucket(symbol, next.ts, pMs) !== this.bucket(symbol, c.bars[k].ts, pMs)) {
        if (++done >= n) return c.bars[k].ts;
      }
    }
  }

  /** Move the cursor forward to `ts`, pushing every newly revealed base bar to subscribers. */
  private async advance(ts: number, gen: number): Promise<void> {
    const prev = this.cursor!;
    if (ts <= prev) return;
    // read first, then reveal: a slow fetch must not leave the charts clipped mid-way
    const batches: [Set<(b: Bar) => void>, Bar[]][] = [];
    for (const [symbol, set] of this.listeners) {
      if (!set.size) continue;
      const bars = this.cache?.symbol === symbol
        ? this.cache.bars.filter((b) => b.ts > prev && b.ts <= ts)
        : (await this.inner.getBars(symbol, this.opts.base, prev + 1, ts)).filter((b) => b.ts > prev && b.ts <= ts);
      batches.push([set, bars]);
    }
    if (gen !== this.gen) return;
    this.cursor = ts;
    for (const [set, bars] of batches) for (const b of bars) for (const cb of [...set]) cb(b);
  }

  /** In replay, the page's last bar may still be forming at the cursor: rebuild it from its own
   *  base bars up to the cursor, or drop it if none of it has happened yet. */
  private async trimForming(symbol: string, period: Period, bars: Bar[], cur: number): Promise<void> {
    const last = bars[bars.length - 1];
    const pMs = periodToMs(period), baseMs = periodToMs(this.opts.base);
    // daily+ bars may be stamped before the session open (e.g. 00:00 UTC): their span is the period
    const end = pMs >= DAY ? last.ts + pMs : this.sessionClock(symbol).closeOf(last.ts, pMs);
    if (cur + baseMs >= end) return;   // complete: nothing to hide
    const mins = (await this.inner.getBars(symbol, this.opts.base, last.ts, cur)).filter((b) => b.ts >= last.ts && b.ts <= cur);
    if (!mins.length) { bars.pop(); return; }
    let high = -Infinity, low = Infinity, volume = 0;
    for (const b of mins) { high = Math.max(high, b.high); low = Math.min(low, b.low); volume += b.volume ?? 0; }
    bars[bars.length - 1] = { ts: last.ts, open: mins[0].open, high, low, close: mins[mins.length - 1].close, volume };
  }
}

/** Refresh every chart of a manager after each replay jump and, unless `followActive` is false
 *  (a host with a fixed clock calls setClock itself), keep the clock on the active chart: a step
 *  completes one bar of what you're looking at. */
export function attachReplayToManager(replay: ReplayController, manager: ChartManager, { followActive = true } = {}): Unsubscribe {
  // the cells, not the chart: "change" fires before the chart itself switches symbol / period
  const clock = () => { const s = manager.getState(); const c = s.cells[s.active]; if (c?.symbol) replay.setClock(c.symbol, c.period); };
  const offs = [replay.onSeek(() => { for (const c of manager.getCharts()) void c.refresh(); })];
  if (followActive) { clock(); offs.push(manager.on("change", clock)); }
  return () => offs.forEach((o) => o());
}
