# TickLine — API Reference & Usage Guide

A standalone, framework-neutral charting library on **KLineChart v9**. You give it data through
**adapters** and drive it through a **`ChartController`**. This doc is the consumer-facing reference:
every public method, its types, and copy-paste examples.

> Design rationale is in [ARCHITECTURE.md](ARCHITECTURE.md) and the decisions in [DECISIONS.md](DECISIONS.md).
> Methods marked **`(v1.5)`** are on the roadmap and do not exist yet. Methods marked **`🔲 not yet
> implemented`** exist on the class, but calling one emits a `series` error (`retryable: false`) and does
> nothing (none today). Everything else is built and tested.
> Status: [PROGRESS.md](PROGRESS.md).

---

## 1. Install & quick start

```bash
npm install tickline klinecharts@9.8.12
```

The **core is framework-neutral** (works with vanilla JS, React, Vue, Svelte). A thin React wrapper
ships as `tickline/react`.

```ts
import { createChart } from "tickline";

const chart = createChart(document.getElementById("chart")!, {
  theme: "dark",
  timezone: "Asia/Kolkata",
  datafeed: myDatafeed,        // required — see §3
  series: mySeriesSource,      // optional — Tier-2 indicators (re-requested on reload / scroll-back / restore)
  storage: myStorage,          // optional — handed back via chart.options; you call serialize()/save
  autoResize: true,            // optional — ResizeObserver on the container
});

await chart.setSymbol("NIFTY");
await chart.setPeriod("5m");   // triggers datafeed.getBars(...) + subscribe(...)
```

That's a live candlestick chart. Everything below adds indicators, drawings, trade lines, and
multi-chart sync on top.

---

## 2. Concepts in one minute

| Concept | What it is |
|---|---|
| **`ChartController`** | The object you drive. One instance = one chart. |
| **Adapters** | You implement `Datafeed` (bars, required), `SeriesSource` (**custom/MTF** indicators, optional), `Storage` (persistence, optional). TickLine calls them; it never talks to your backend directly. |
| **Panes** | Horizontal regions. The **main pane** (`"main"`) holds candles + overlay indicators; **sub-panes** hold RSI/MACD/volume. You create/remove them explicitly. |
| **Built-in indicators** (Tier 1) | Standard indicators (EMA/MA/MACD/RSI/VOL/BOLL/KDJ…) computed **in-library** by KLineChart. `addIndicator("EMA")` — **no backend/adapter needed**. The common case. |
| **Series** (Tier 2) | A host-computed line/histogram — `{ts, value, confirmed}[]` you supply via `SeriesSource`. For what built-ins can't do: **MTF, strategy-parity, backtest-safe, or custom**. |
| **Drawings** | Overlay tools (trendline, fib, rect, …). Users draw them; you persist them. |
| **`ChartManager`** | Drives a grid of charts: one shared feed per symbol, and sync of symbol / interval / crosshair / drawings / indicators / time / date range (§7). |
| **Trade annotations** | Markers, position boxes and level lines for showing trades (§4.6). |

---

## 3. The three adapters

TickLine is data-source-agnostic. Implement these against your backend.

### 3.1 `Datafeed` — bars (required)

**Always delivers bars, never raw ticks.** If your source is a tick/trade stream, use the bundled
`BarBuilder` helper (§8.5) to aggregate.

```ts
interface Datafeed {
  // Historical backfill + scroll-back. Returns bars in [from, to] (ms epoch). With a `history`
  // budget (ChartOptions) TickLine also passes `countBack` (TradingView's periodParams.countBack):
  // the newest N bars ending at `to`, reaching past `from` if needed. Feeds may ignore it; TickLine
  // keeps the newest N. Budget: `history: { bars: (period) => N, max }` — N on open, N more per
  // scroll back, loading stops at `max` bars (TradingView's plan bar limit).
  getBars(symbol: string, period: Period, from: number, to: number, countBack?: number): Promise<Bar[]>;

  // Live path. Push each updating/closed bar to onBar. Return an unsubscribe fn.
  subscribe(symbol: string, period: Period, onBar: (bar: Bar) => void): Unsubscribe;

  // OPTIONAL — bounded feeds (historical / backtest / replay). When present the chart
  // opens at `to` (not Date.now()) and can page NEWER bars on scroll-right after jumpTo().
  getRange?(symbol: string, period: Period): { from: number; to: number } | null;
}
```

**Built-in feeds** (no backend):

| Feed | Use |
|---|---|
| `new StaticDatafeed().set(symbol, period, bars \| columns)` | In-memory bars (backtests, notebooks, fixtures). Serves whatever window the chart asks for by binary search, so ~150k 1m bars stay responsive. `barsFromColumns({ts, open, high, low, close, volume?})` converts columnar data. |
| `new ReplayDatafeed(bars, { start?, speed? })` | Bar replay. Only bars up to the cursor exist. `play() / pause() / toggle() / step(n) / seek(indexOrTs) / setSpeed(barsPerSec)`, `state`, `onState(cb)`. Wire seeks to a chart with `attachReplay(chart, replay)`. |
| `new ReplayController(feed, { session?, base?, chunkMs?, speed? })` | Bar replay over **any** Datafeed, for a whole `ChartManager` layout (pass it as the manager's `datafeed`). A pass-through until `start(ts)`; then only base (1m) bars ≤ the cursor exist, a higher timeframe's last bar is rebuilt from 1m up to the cursor, and `step(n)` / `play()` complete `n` bars of the **clock** (`setClock(symbol, period)`) and push the revealed 1m bars of every subscribed symbol through `subscribe`. Reads the inner feed ahead in `chunkMs` windows (default 3 days), so it needs no bars up front. `seek(ts) / stop() / pause() / toggle() / setSpeed(barsPerSec)`, `state` (`active, cursor, playing, loading, speed, clock, range, ended`), `onState(cb)`, `onSeek(cb)`. `attachReplayToManager(replay, manager, { followActive? })` refreshes every chart on a jump and (default) keeps the clock on the active chart. React: `useReplayState(replay)` from `tickline/react`. |

Example (REST backfill plus a WebSocket of ticks; QuantPrime's real adapter is described in [integrations/quantprime.md](integrations/quantprime.md)):

```ts
const myDatafeed: Datafeed = {
  async getBars(symbol, period, from, to) {
    const days = Math.ceil((to - from) / 86_400_000);
    const { bars } = await api.history(tokenOf(symbol), period, days);
    // NOTE: many backends (incl. QuantPrime) ship `ts` as a NAIVE-UTC ISO string
    // ("2026-07-04T12:34:56.789000", no "Z"). Append "Z" before parsing so JS
    // reads it as UTC; otherwise every bar shifts by the host's local offset.
    return bars.map((b) => ({ ...b, ts: Date.parse(b.ts + "Z") }));   // -> Bar {ts: ms epoch}
  },
  subscribe(symbol, period, onBar) {
    const builder = new BarBuilder(period);    // ticks -> bars (see §8.5)
    const unsub = ws.subscribeTicks(tokenOf(symbol), (tick) => {
      const bar = builder.push(tick);          // returns the current (updating) bar
      onBar(bar);
    });
    return unsub;
  },
};
```

### 3.2 `SeriesSource` — custom/MTF indicators (optional, Tier 2)

**You only need this for the Tier-2 cases** (D-T4): multi-timeframe, strategy-parity, backtest-safe, or
genuinely custom indicators. **Standard indicators (EMA/MACD/RSI/VOL/…) need no `SeriesSource`** — use
the in-library built-ins (`addIndicator`, §4.4). Tier-2 series are **computed on your side** (e.g. a
Python engine); see the **MTF contract** ([ARCHITECTURE.md §4](ARCHITECTURE.md)) — values must be
**forward-filled dense** and flagged `confirmed`.

```ts
interface SeriesSource {
  // One-shot compute for the current range.
  request(spec: SeriesSpec): Promise<SeriesResponse>;

  // Optional live updates as bars form.
  stream?(spec: SeriesSpec, onPoint: (p: SeriesPoint) => void): Unsubscribe;
}
```

### 3.3 `Storage` — persistence (optional)

Key/value JSON. TickLine serializes drawings + layout; you decide where it lives (SQLite, file,
localStorage, …).

```ts
interface Storage {
  load(key: string): Promise<Json | null>;
  save(key: string, value: Json): Promise<void>;
}
```

### 3.4 `StudyProvider` — indicators that declare their own settings (optional)

A **study** is an indicator computed by the host (e.g. a Python backend) that *declares* its settings
as data, like Pine's `input.*`: **inputs** (re-run the study), **styles** (colour / width / visibility
of each kind of drawing — redraw only) and **values** (what the Data window shows). TickLine builds the
settings dialog, legend, object tree and Data window from that schema; it never knows what the study
computes. Each chart computes its own instance for its own symbol / period.

```ts
interface StudyProvider {
  list(): Promise<StudySchema[]>;                    // the catalog, fetched once per provider
  compute(req: StudyRequest): Promise<StudyResult>;  // { id, symbol, period, from, to, inputs }
}
interface StudyResult {
  shapes?: Shape[];          // tagged with a style key (`style`) and the bar they become known at (`born`)
  series?: { key: string; label?: string; points: SeriesPoint[] }[];
  values?: { key: string; ts: number[]; v: (number | string | null)[] }[];
}
```

`from`/`to` is the whole feed range when the feed is bounded (`getRange`), else the loaded bars. A
result is reused while its span covers the range — a replay cursor clipping the range doesn't
re-compute; `born` hides what isn't known yet. `ChartOptions.studySpan: "loaded"` (also on
`ChartManagerOptions`) makes a bounded feed use the loaded bars too, re-computing as pages load —
for long feeds such as years of 1m bars, where the whole range is far too much. QuantPrime's provider
is `GET /backtest/studies` + `GET /backtest/study/{id}` over `support/indicators/*.py` (`META` +
`chart()`, see its `schema.py`); its Chart page sets `studySpan: "loaded"`, the Backtester keeps
the default (the run window).

---

## 4. `ChartController` API

Grouped by concern. `create*` returns the controller; all async operations return `Promise`.

### 4.1 Lifecycle

| Method | Signature | Notes |
|---|---|---|
| `createChart` | `(el: HTMLElement, opts: ChartOptions) => ChartController` | Factory. |
| `dispose` | `() => void` | Tears down listeners, subscriptions, KLineChart instance. |
| `resize` | `() => void` | Call on container resize (or pass `autoResize: true` in opts). |
| `setLoading` | `(state: "loading" \| "empty" \| "error" \| "ready") => void` | Overlay state. |

### 4.2 Data

| Method | Signature | Notes |
|---|---|---|
| `setSymbol` | `(symbol: string) => Promise<void>` | Switches instrument: unsubscribes, fetches the initial window ending at `getRange().to` (or now, for live feeds), then re-subscribes. The window is 7 days or 500 bars, whichever is longer, capped at 20 000 bars, so daily charts aren't empty and second-level charts don't request ~600k bars. No-op until a symbol is set. |
| `setPeriod` | `(period: Period) => Promise<void>` | Switches timeframe, same reload as `setSymbol`. Any integer period parses (`"17m"`, `"2h"`). |
| `setData` | `(bars: Bar[]) => void` | Replace all bars (rarely needed; usually the datafeed drives). |
| `updateData` | `(bar: Bar) => void` | **Manual escape hatch.** Upserts the newest bar (same `ts` replaces, newer `ts` appends). Live updates normally arrive via `Datafeed.subscribe`. |
| `prependData` | `(bars: Bar[]) => void` | ⚠ **Known limitation:** implemented as per-bar `updateData`, and v9 ignores bars **older** than the newest, so this does not actually prepend history. Scroll-back backfill does **not** use it (it goes through the load callback), so normal use is unaffected. |
| `clearData` | `() => void` | Empties the chart. |
| `refresh` | `() => Promise<void>` | Re-fetch the current symbol/period from the datafeed (used after a replay seek). |
| `jumpTo` | `(ts: number) => Promise<void>` | Centre `ts` on screen. If it is outside the loaded bars, reloads a window around it. Bounded feeds then page older **and** newer bars on scroll. |

Scroll-back is **automatic**. When the user scrolls to the oldest loaded bar, TickLine requests the
previous window from `Datafeed.getBars` and prepends them. **`needHistory`** fires at the same moment; it is
informational (logging, prefetch), and you don't need to answer it.

### 4.3 Panes

The **main pane** (`"main"`) always exists. Create sub-panes for RSI/MACD/volume.

| Method | Signature | Notes |
|---|---|---|
| `createPane` | `(opts?: PaneOptions) => PaneId` | Returns the new pane id. |
| `removePane` | `(paneId: PaneId) => void` | Removes the pane + its series. Main pane can't be removed. |
| `resizePane` | `(paneId: PaneId, height: number) => void` | Height in px. |
| `movePaneSeries` | `(seriesId: string, paneId: PaneId) => void` | Move a Tier-2 series to another pane (re-created there with the same id, values and meta). An unknown id reports a `series` error. |
| `getPanes` | `() => PaneInfo[]` | Panes that currently hold something (from TickLine's registry). `height` is the last height set via `createPane`/`resizePane`, or `0` if never set. |

> **Panes appear lazily.** v9 has no standalone pane API, so `createPane()` only reserves an id; the pane
> appears when the first indicator is added to it.
>
> **Auto-remove rule:** removing the last indicator from a sub-pane auto-removes the pane unless it was
> created with `sticky: true`. The main pane is never removed.

### 4.4 Indicators & series

**Tier 1 — built-in indicators** (KLineChart-computed, no backend):

| Method | Signature | Notes |
|---|---|---|
| `addIndicator` | `(name, paneId?, params?, opts?: { visible? }) => IndicatorId` | e.g. `addIndicator("EMA", "main", [20])`. Omit `paneId` → main pane. **Several of the same kind may share a pane** (EMA 20 + EMA 50): a second one runs under a registered alias (`EMA~2`) and starts on the next palette colour. Adding to a live sub-pane stacks. Returns `""` (and an `error` event) for an unregistered name. |
| `removeIndicator` | `(id: IndicatorId) => void` | Remove one built-in. |
| `listIndicators` | `() => { id, name, paneId, params, visible }[]` | Current built-ins. |

Hide / settings / values for built-ins go through the object API (§4.11).

`BuiltinIndicator` names TickLine types explicitly: EMA, MA, SMA, MACD, RSI, VOL, BOLL, KDJ, SAR, WR. Any
other v9 built-in passes as a string. Verified registered in `9.8.12`: AVP, AO, BIAS, BOLL, BRAR, BBI,
CCI, CR, DMA, DMI, EMV, EMA, MTM, MA, MACD, OBV, PVT, PSY, ROC, RSI, SMA, KDJ, SAR, TRIX, VOL, VR, WR.

**Tier 2 — host-computed series** (via `SeriesSource`; for MTF / parity / backtest-safe / custom).
Each series is its own KLineChart indicator (unique name), matched to bars **by timestamp**: any loaded bar gets its value, a bar without a point is a gap, never interpolated. `"main"` overlays the candles; any other pane id gets a separate pane (removing its last series removes a non-sticky pane). Bad input (no `meta.label`, unknown id) reports a `series` error instead of throwing.

| Method | Signature | Notes |
|---|---|---|
| `plotSeries` | `(paneId: PaneId, points: SeriesPoint[], meta: SeriesMeta, spec?: SeriesSpec) => SeriesId` | Draw a host-computed series. Pass `spec` when the points came from your `SeriesSource`: the series is then re-requested on reload and scroll-back and saved in `serialize()`. `meta.type: "histogram"` draws bars from zero; other types draw a line. |
| `updateSeries` | `(id: SeriesId, point: SeriesPoint \| SeriesPoint[]) => void` | **Idempotent upsert by timestamp** (§8.2), one point or many. A non-finite value clears that bar. |
| `removeSeries` | `(id: SeriesId) => void` | Remove one series. |
| `listSeries` | `() => { id, label, paneId }[]` | Current series. |

### 4.5 Drawings

| Method | Signature | Notes |
|---|---|---|
| `draw` | `(tool: DrawTool, points?: Point[], style?: DrawStyle) => DrawingId` | Omit `points` to start **interactive** draw mode (user clicks to place). **Working v1 tools:** `trendline`, `ray`, `hline`, `vline`, `rect`, `fib`, `text`. Any registered v9 overlay name also works (`"priceChannelLine"`, `"parallelStraightLine"`, …). The other `DrawTool` names (`fibTime`, `channel`, `pitchfork`, `gann`, `position`) are v1.5 and draw nothing yet. `style` is recorded for `serialize()` but not yet applied to the overlay. |
| `updateDrawing` | `(id: DrawingId, points: Point[]) => void` | Move/edit a drawing programmatically. Emits `drawingModified`. |
| `removeDrawing` | `(id: DrawingId) => void` | Remove one. Emits `drawingRemoved`. |
| `clearDrawings` | `() => void` | Remove all drawings (and the synced cursor). Trade annotations are re-drawn. |
| `setDrawingsHidden` / `drawingsAreHidden` | `(hidden: boolean) => void` / `boolean` | Hide or show every drawing at once; each keeps its own visible flag. Starting a new drawing shows them again (as TradingView). |
| `selectedDrawing` | `DrawingId \| null` | The drawing the user last clicked. |
| `cancelDrawing` | `() => boolean` | Remove any drawing still being placed (Esc). True when there was one. |
| `nudgeDrawing` | `(id, bars: number, value: number) => void` | Move a drawing by whole bars and/or a price amount (arrow keys). Emits `drawingModified`. |
| `serialize` | `() => LayoutSnapshot` | Drawings + panes + view range + the specs of SeriesSource-backed series (R-T2). Host-plotted series without a spec aren't saved. |
| `restore` | `(json: LayoutSnapshot) => void` | Clears drawings, re-creates the saved ones **silently** (no `drawingCreated`), re-applies pane heights and the view range. |

Emits **`drawingCreated` / `drawingModified` / `drawingRemoved`** with `{ id, tool, points }` — persist
these to `Storage`.

### 4.6 Trade primitives (wrapper over the overlay engine)

| Method | Signature | Notes |
|---|---|---|
| `priceLine` | `(id: string, price: number, style?: PriceLineStyle) => void` | Entry/SL/TP line + axis label. Upserts by `id`. |
| `removePriceLine` | `(id: string) => void` | |
| `setMarkers` | `(marks: Marker[]) => void` | Buy/sell arrows, circles, squares on bars. Replaces the set. Anchored at the bar high/low/close unless `price` is given. |
| `setPositions` | `(p: TradePosition[]) => void` | TradingView-style Long/Short Position boxes: TP zone (green), SL zone (red), entry line, dashed entry→exit line and an R-multiple result chip once closed. Replaces the set. |
| `setLevels` | `(l: LevelLine[]) => void` | Horizontal levels over a time span (PDH/PDL, …) with a right-end label. Replaces the set. |
| `clearTradeAnnotations` | `() => void` | Removes all markers, positions and levels. |

Markers, positions and levels are **annotations, not drawings**: they aren't user-editable, aren't
serialized, and survive `clearDrawings()`. Each one is drawn only while its bar is loaded. So with chunked
loading they appear as you scroll, and in **replay** they appear when the replay reaches them (an open
position's box grows bar by bar until its exit).

### 4.7 View & sync

| Method | Signature | Notes |
|---|---|---|
| `setVisibleRange` | `(from: number, to: number, atEnd?: boolean) => void` | Timestamps (ms). Sync the **window**, not zoom. Fits the bars **loaded** in `[from, to]` across the container width and pins `to` at the right edge. With `atEnd` (the source shows its newest bar) it matches the zoom but follows this chart's newest bar with the normal right gap (BUG-12). Counting loaded bars means nights and weekends don't squash the candles. If the window isn't loaded, it falls back to a wall-clock estimate. |
| `scrollTo` | `(ts: number) => void` | Brings the bar **to the right edge** (v9 `scrollToTimestamp`). Use `jumpTo` to centre it, or to reach a time outside the loaded bars. |
| `zoomTo` | `(ts: number, factor?: number) => void` | Omit `factor` to scroll only. |
| `setCrosshair` | `(ts: number, value?: number) => void` | Linked cursor: a dashed vertical line at `ts` (+ horizontal at `value`). Overlay-based (v9 has no crosshair setter). Used by sync. `ts = 0` clears it. |
| `clearCrosshair` | `() => void` | Remove the linked cursor. |
| `getVisibleRange` | `() => { from: number; to: number }` | Timestamps (ms). v9 itself reports bar indices; TickLine converts them. |
| `setTimezone` | `(tz: string) => void` | **v1.** IANA name (e.g. `"Asia/Kolkata"`). Display only — bars stay UTC (D-T5). Native v9. |
| `setTheme` | `(theme: Theme) => void` | Runtime theme swap. `"dark"`/`"light"` apply TickLine's full palettes **and** paint the container background (v9's own `"dark"` only recolours grid/axes over a transparent canvas). An object passes through as raw v9 styles. |
| `scrollBars` | `(bars: number) => void` | Scroll by whole bars: positive shows older bars (TradingView ←). |
| `zoom` | `(scale: number) => void` | Time-axis zoom around the crosshair (else the centre): `>1` in, `<1` out. |
| `resetView` | `() => void` | TradingView "Reset chart": default bar spacing, newest bar in view, price axis back to auto. |
| `getPriceScale` / `setPriceScale` | `() => PriceScale` / `(patch: Partial<PriceScale>) => void` | `{ log, percent, invert }` on the candle pane. `log` and `percent` exclude each other. Not in `serialize()`. |
| `snapshot` | `() => string` | PNG data URL of the chart, drawings included. |
| `setPrecision` | `(p: number) => void` | **(v1.5)** |

### 4.8 Groups (multi-chart sync)

| Method | Signature | Notes |
|---|---|---|
| `linkGroup` | `(groupId: string \| null) => void` | Join/leave a sync group. `null` = unlinked. |
| `syncConfig` | `(cfg: SyncConfig) => void` | Which dimensions this chart syncs (see §7). |

> These only work on a chart that has a `SyncController` attached, and `ChartManager.addChart` does that for
> you. On a bare `createChart` chart, `linkGroup`/`syncConfig` record state and do nothing else. Use
> `ChartManager` for multi-chart layouts (§7).

### 4.9 Accessors

| Getter | Type | Notes |
|---|---|---|
| `symbolId` / `periodId` | `string` / `Period` | Current symbol and period. |
| `group` | `string \| null` | Current link group. |
| `loadingState` | `LoadingState` | `"loading" \| "empty" \| "error" \| "ready"`. |
| `options` | `Readonly<ChartOptions>` | The options the chart was created with. |
| `raw` | KLineChart `Chart` | Escape hatch to the v9 instance. |
| `element` | `HTMLElement` | The element the chart is mounted in (overlay UI attaches here). |
| `paneBounds(paneId)` | `{ top, height, width } \| null` | A pane's box inside the element, px. |

### 4.11 Objects, settings & values (legend / object tree / Data window)

One API over everything on a chart. Ids are the ones `addIndicator` / `addStudy` / `plotSeries` /
`draw` returned, plus `"positions" | "markers" | "levels"` for the trade-annotation groups.

| Method | Notes |
|---|---|
| `getObjects()` | `ChartObject[]`: indicators, studies and series **in the order added**, then drawings, then annotation groups. Each has `visible`; studies have `status` (`loading \| ready \| error`). Fires `objectsChange` (coalesced per microtask) when it changes. |
| `objectTitle(id)` | Legend title: name + input values, e.g. `"CPrice 1m 5 history"`, `"EMA 20"`. |
| `setObjectVisible(id, visible)` | Hide / show; settings are kept. Works for every kind (a built-in line hidden in its Style tab draws transparent). |
| `removeObject(id)` | Remove an indicator, study, series or drawing. |
| `getSettings(id)` | `{ schema, inputs, styles }` of an indicator or study (`null` otherwise, or while a study's catalog loads). Built-ins get a schema made from their params (defaults = the params they were added with) and lines. |
| `applySettings(id, { inputs?, styles? })` | Inputs re-compute (a built-in re-calcs), styles only redraw. Styles merge per key; a key set to `null` drops that override (back to the default). |
| `valuesAt(ts?)` | `ChartValues`: the bar at or before `ts` (newest when omitted) and every object's rows `{ label, value, color?, precision? }` there. |

### 4.12 Studies

| Method | Notes |
|---|---|
| `addStudy(studyId, { inputs?, styles?, visible? })` | Add a study from the `StudyProvider` catalog; missing inputs take the schema defaults. Computed now and after every reload onto another symbol / period; a failure sets `status: "error"` and emits a `study` error without blanking the chart. |
| `removeStudy(id)` / `recomputeStudy(id)` | Remove it / run it again (e.g. after the host's data changed). |

Shapes tagged `style: "<key>"` take that style's colours, and are dropped while it's hidden; a segment
under a `box` style takes the box's border colour. A shape with `born` stays hidden until that bar
is loaded.

### 4.10 Events

```ts
chart.on("needHistory",     (e: { symbol, period, before: number }) => {...});   // informational
chart.on("crosshairMove",   (e: { ts: number, value: number }) => {...});
chart.on("visibleRangeChange", (e: { from: number, to: number, atEnd?: boolean }) => {...}); // atEnd: newest bar in view
chart.on("click",           (e: { ts: number, value: number }) => {...});
chart.on("drawingCreated",  (e: { id, tool, points }) => {...});
chart.on("drawingModified", (e: { id, tool, points }) => {...});
chart.on("drawingRemoved",  (e: { id }) => {...});
chart.on("objectsChange",   () => {...});                   // getObjects() changed (§4.11)
chart.on("barsChange",      () => {...});                   // loaded bars changed: load, page, live / replay bar (coalesced)
chart.on("error",           (e: TickLineError) => {...});   // §8.3 / ARCHITECTURE.md §10
const off = chart.on(...);  // returns an unsubscribe fn
```

---

## 5. Types

```ts
type Period = "1m" | "3m" | "5m" | "15m" | "30m" | "1h" | "4h" | "1d" | "1w" | string;
type Unsubscribe = () => void;
type Json = Record<string, unknown> | unknown[];

interface Bar { ts: number; open: number; high: number; low: number; close: number; volume: number; }
                                          // ts = ms epoch (UTC)

interface SeriesPoint { ts: number; value: number; confirmed: boolean; }
                                          // confirmed=false => provisional (still-forming bar)

interface SeriesMeta {                    // per-series, NOT per-point
  label: string;                          // legend + crosshair tooltip, e.g. "EMA 15m 20"
  color?: string;
  precision?: number;
  type?: "line" | "histogram" | "area" | "baseline";
  group?: string;                         // e.g. MACD's 3 series share a group
}

interface SeriesSpec {                    // request input — carries the indicator's OWN timeframe
  symbol: string; indicator: string; params: number[];
  timeframe: Period;                      // may differ from the chart's base (MTF)
  from?: number; to?: number;
}
// meta is per-series, so a request returns { meta, points } (R-T1, ARCHITECTURE.md §9).
interface SeriesResponse { meta: SeriesMeta; points: SeriesPoint[]; }

interface PaneOptions { height?: number; position?: "below" | "above"; sticky?: boolean; id?: string; }
type PaneId = string;
type IndicatorId = string;

// Tier-1 built-ins (KLineChart's registered set — computed in-library, no backend).
type BuiltinIndicator =
  | "EMA" | "MA" | "SMA" | "MACD" | "RSI" | "VOL" | "BOLL" | "KDJ" | "SAR" | "WR" | string;

type DrawTool =
  | "trendline" | "ray" | "hline" | "vline" | "rect" | "text"
  | "fib" | "fibTime" | "channel" | "pitchfork" | "gann" | "position" /* …v1.5 tools */;
interface Point { ts: number; value: number; }
interface DrawStyle { color?: string; width?: number; dash?: number[]; fillColor?: string; }

interface Marker { ts: number; position: "aboveBar" | "belowBar" | "inBar";
                   shape: "arrowUp" | "arrowDown" | "circle" | "square"; color?: string; text?: string;
                   price?: number; /* anchor; default bar high/low/close */ }
interface TradePosition { id?: string; side: "long" | "short"; entryTs: number; entryPrice: number;
                          stopPrice?: number; targetPrice?: number;
                          exitTs?: number; exitPrice?: number; /* omitted => open */
                          qty?: number; label?: string; }
interface LevelLine { id?: string; fromTs: number; toTs: number; price: number;
                      color?: string; width?: number; dash?: boolean; label?: string; }
interface ReplayState { index: number; total: number; ts: number; playing: boolean; speed: number; }
interface PriceLineStyle { color?: string; width?: number; dash?: number[]; label?: string; axisLabel?: boolean; }

interface ChartOptions {
  datafeed: Datafeed; series?: SeriesSource; storage?: Storage;
  theme?: "dark" | "light" | Theme;
  timezone?: string;          // IANA name; DISPLAY only (bars stay UTC). Default "UTC" (D-T5).
  session?: SessionSpec;      // trading hours; absent => 24h-continuous (D-T5)
  precision?: number;         // applied to BOTH price and volume (v9 sets them together)
  locale?: string; autoResize?: boolean;
}
// NOTE: a single chart does not use `session` yet (its bars come from the feed as-is).
// Session-anchored bucketing lives in SessionClock / ChartManager's per-symbol `session` (§7, §8.6).
// Trading-hours descriptor — host-supplied, separate from display timezone (D-T5).
interface SessionSpec {
  tz: string;                 // IANA zone the session times are expressed in, e.g. "Asia/Kolkata"
  days?: number[];            // trading weekdays (0=Sun … 6=Sat); default Mon–Fri
  sessions: { start: string; end: string }[];   // "HH:mm" ranges, e.g. [{start:"09:15", end:"15:30"}]
}
// Multi-chart sync dimensions (D-CM4). Independent flags; crosshair/drawings/indicators are
// partitioned BY SYMBOL. symbol/interval/indicators are ChartManager command fan-outs.
interface SyncConfig {
  symbol?: boolean; interval?: boolean;                       // whole layout
  crosshair?: boolean; drawings?: boolean; indicators?: boolean; // same-symbol charts only
  timeCursor?: boolean;                // time-only line on charts not following the crosshair (default off)
  time?: boolean; dateRange?: boolean;                        // whole layout
}

// Layout snapshot returned by serialize() and consumed by restore() — R-T2, ARCHITECTURE.md §9.
interface LayoutSnapshot {
  version: number;                      // schema version for future migrations (v1 = 1)
  drawings: DrawingSnapshot[];          // from TickLine's own overlay registry (v9 has no bulk export)
  panes: PaneInfo[];                    // arrangement + heights
  seriesSpecs: SeriesSpecEntry[];       // specs only (DATA is never stored); restore() re-requests them
  viewRange: { from: number; to: number };
}
interface DrawingSnapshot { id: DrawingId; tool: DrawTool; points: Point[]; style?: DrawStyle; }
interface SeriesSpecEntry { id: SeriesId; spec: SeriesSpec; paneId: PaneId; meta: SeriesMeta; }
interface GridSnapshot { version: number; cells: { symbol: string; period: Period; layout: LayoutSnapshot }[]; }
type LoadingState = "loading" | "empty" | "error" | "ready";
interface TickLineError {               // ARCHITECTURE.md §10
  kind: "datafeed" | "series" | "storage" | "internal";
  op: string; message: string; cause?: unknown; retryable: boolean;
}
```

---

## 6. Guides

### 6.1 An indicator on the main pane (EMA overlay)

**Tier 1 — built-in, the common case (no backend):**
```ts
const emaId = chart.addIndicator("EMA", "main", [20, 50]);   // KLineChart computes + overlays
```

Tier 2 — only if you need a *host-computed* EMA (e.g. to match a strategy's `ta.ema`):
```ts
const spec = { symbol: "NIFTY", indicator: "EMA", params: [20], timeframe: "5m" };
const { meta, points } = await mySeriesSource.request(spec);
const emaId = chart.plotSeries("main", points, meta, spec);   // spec: re-requested on reload / restore
```

### 6.2 A sub-pane indicator (RSI)

**Tier 1 — built-in into its own pane:**
```ts
const rsiPane = chart.createPane({ height: 120 });
chart.addIndicator("RSI", rsiPane, [14]);
// removing the RSI indicator later auto-removes the pane (unless created sticky)
```

### 6.3 Multi-timeframe indicator (15m EMA on a 1m chart) — Tier 2

The **SeriesSource returns forward-filled dense** points — one value per **1m** bar, holding the last
closed 15m value, each flagged `confirmed`:

```ts
// chart base = 1m; indicator timeframe = 15m
const { meta, points } = await mySeriesSource.request(
  { symbol: "NIFTY", indicator: "EMA", params: [20], timeframe: "15m" });
// points: [{ts: 09:00, value: 21340, confirmed:true}, {ts: 09:01, value: 21340, confirmed:true}, ...]
//         the value only *changes* at each 15m close; provisional=false unless you opted into live
chart.plotSeries("main", points, { ...meta, label: "EMA 15m 20" });
```

> Backtests must use `confirmed`-only values to avoid look-ahead. See ARCHITECTURE.md §4.

### 6.4 Drawing tools + persistence

```ts
// interactive: user clicks two points to place a trendline
chart.draw("trendline");

// persist on every change
chart.on("drawingCreated",  () => myStorage.save(layoutKey, chart.serialize()));
chart.on("drawingModified", () => myStorage.save(layoutKey, chart.serialize()));
chart.on("drawingRemoved",  () => myStorage.save(layoutKey, chart.serialize()));

// restore on load
const saved = await myStorage.load(layoutKey);
if (saved) chart.restore(saved);
```

### 6.5 Trade lines & signal markers

```ts
// priceLine: v9's native overlay, axis label = the price. Only `color`/`width` are applied today;
// `label`/`dash`/`axisLabel` are accepted but ignored (a text label needs a custom overlay, v1.5).
chart.priceLine("entry", 21500, { color: "#a78bfa" });
chart.priceLine("sl",    21350, { color: "#ef4444" });
chart.priceLine("tp",    21800, { color: "#34d399" });

chart.setMarkers([
  { ts: 1719800000000, position: "belowBar", shape: "arrowUp",   color: "#34d399", text: "BUY" },
  { ts: 1719803600000, position: "aboveBar", shape: "arrowDown", color: "#ef4444", text: "SELL" },
]);

chart.setPositions([{
  side: "long", entryTs: 1719800000000, entryPrice: 21500, stopPrice: 21350, targetPrice: 21800,
  exitTs: 1719803600000, exitPrice: 21800, label: "PDL sweep",
}]);                                                    // box + "+2.00R (+300.00)" chip
chart.setLevels([{ fromTs: dayOpen, toTs: dayClose, price: pdh, label: "PDH", color: "#f59e0b" }]);
```

### 6.6 Backtest viewer & bar replay

`BacktestView` is a ready-made component: one chart over in-memory bars plus a toolbar with
**Chart | Replay** mode, ⏮ ▶/⏸ ▸| and speed controls, a scrubber, and ◀ trade ▶ navigation. Space and →
work as shortcuts when it has focus. The Jupyter widget mounts this same component.

```ts
import { BacktestView } from "tickline";

const view = new BacktestView(el, {
  bars,                        // Bar[] or columnar { ts, open, high, low, close, volume? }
  markers, positions, levels,  // optional annotations
  symbol: "NIFTY", period: "1m", title: "NIFTY 1m · PDL sweep",
  timezone: "Asia/Kolkata", theme: "dark", height: 560,
  mode: "chart",               // or "replay"
  speed: 10,                   // replay bars/sec
});
await view.gotoTrade(3);       // centre trade #4 (Replay mode: seek ~60 bars before its entry)
await view.setMode("replay");
view.replayFeed?.play();
```

Without a bundler, `dist/standalone/tickline.global.js` (klinecharts inlined) exposes everything as the
global `TickLine`, e.g. `new TickLine.BacktestView(el, …)`.

### 6.7 Jupyter (Python)

`python/` contains the `tickline-widget` package (anywidget). See [python/README.md](../python/README.md).

```python
from tickline_widget import TickLineChart, prev_day_levels
w = TickLineChart(bars_df, trades=stats["_trades"], levels=prev_day_levels(bars_df),
                  title="NIFTY 1m", timezone="Asia/Kolkata")
w.replay(speed=20)
```

---

## 7. Multi-chart layouts & sync (`ChartManager`)

`ChartManager` owns the charts of a grid, one `SharedDatafeed` and one `SyncController`. You own the DOM:
which element each chart mounts in, and the grid CSS. Full spec: [CHARTMANAGER.md](CHARTMANAGER.md).

```ts
import { ChartManager } from "tickline";

const mgr = new ChartManager({
  datafeed,                                   // wrapped in a SharedDatafeed internally
  timezone: "Asia/Kolkata", theme: "dark",
  session: (sym) => NSE_SESSION,              // optional per-symbol SessionSpec (session-anchored derivation)
  sync: { symbol: false, interval: false },   // merged over the defaults below
});
const a = mgr.addChart(elA, { symbol: "NIFTY",     period: "1m" });
const b = mgr.addChart(elB, { symbol: "NIFTY",     period: "5m" });
const c = mgr.addChart(elC, { symbol: "BANKNIFTY", period: "1m" });

await mgr.setSymbol(c, "FINNIFTY");          // one chart, or every chart if `symbol` sync is on
await mgr.setPeriod(a, "17m");               // one chart, or every chart if `interval` sync is on
mgr.addIndicator(a, "EMA", "main", [20]);    // copied to same-symbol charts if `indicators` sync is on
mgr.setSync({ dateRange: false });           // toggle dimensions at runtime
```

| Method | Notes |
|---|---|
| `addChart(el, { symbol, period })` | Creates, links and loads a chart. Returns its `ChartController`. |
| `removeChart(chart)` / `disposeAll()` | Dispose one chart, or all of them. |
| `getCharts()` | Charts in insertion order. |
| `setSymbol(chart, s)` / `setPeriod(chart, p)` | Respect the `symbol` / `interval` sync flags. |
| `setSymbolAll(s)` / `setPeriodAll(p)` | Always apply to every chart. |
| `addIndicator(chart, name, paneId?, params?)` | Fans out to same-symbol charts when `indicators` is on. |
| `removeIndicator(chart, id)` | Removes it, and the same indicator (by name and main/sub-pane placement) from same-symbol charts when `indicators` is on. |
| `setSync(partial)` / `getSync()` | Change or read the live `SyncConfig`. |
| `addStudy(chart, studyId, opts?)` | Like `addIndicator`: fans out to same-symbol charts when `indicators` is on. |
| `serializeLayout()` / `restoreLayout(snap)` | `GridSnapshot` v2 = layout template, active index, maximized, sync, and per-cell symbol, period and `LayoutSnapshot`, restored by index onto existing cells (create `snap.cells.length` charts in `snap.layout` first). |

**Layout state (the TradingView model).** The shared UI — toolbars, "+ Indicator", draw tools, Object
tree, Data window — is one per layout, and acts on the **active chart**. The manager owns that state;
the host only renders it.

| Member | Notes |
|---|---|
| `activeChart` / `setActive(chart \| index)` | A pointer-down anywhere in a chart's element selects it; the first chart starts active; removing the active chart activates its neighbour. |
| `getTemplates()` / `template` / `setLayout(id)` | Layout templates (`LAYOUTS`, or `options.layouts`) — pure CSS-grid data; render with `layoutGridStyle(t)` / `layoutCellArea(t, i)`. Unknown ids are ignored. |
| `maximized` / `setMaximized(on)` | Only the active chart shown (the others stay alive). |
| `getState()` | `LayoutState` `{ layout, active, maximized, sync, cells }` — a new object after each change, the same one until then (`useSyncExternalStore`-safe). |
| `on("change" \| "activeChange", cb)` | Layout state / active chart changed. |
| `onActive(event, cb)` | Listen to a chart event of **whichever chart is active**, re-targeted as it changes. |

React: `tickline/react` has `useLayoutState(manager)`, `useActiveChart(manager)`,
`useChartObjects(chart)` and `useChartValues(chart, fallbackTs?)`.

### 7.1 Built-in UI (legend, settings dialog, Object tree, Data window)

Plain DOM, styled through CSS variables, so any host (React or not) can use it:

| Function | Notes |
|---|---|
| `attachLegend(chart, { ohlc?, top?, onSettings?, fallbackTs?, theme? })` | A row per indicator / study / series at the top of its pane: title, values at the crosshair, and on hover eye / gear / trash. `ohlc` (default on) adds a "SYMBOL · period O H L C" first row and replaces v9's candle tooltip; v9's indicator tooltips are turned off. |
| `openSettings(chart, id, opts?)` | The settings dialog, built from the schema: Inputs and Style tabs, live preview, **Cancel reverts**, **Defaults** resets. |
| `mountObjectTree(el, manager)` / `mountDataWindow(el, manager)` / `mountSidePanel(el, manager)` | The right panel (or each tab alone), following the manager's active chart. |

| `openGoToDate(chart, opts?)` | "Go to": a date/time in the chart's timezone (typed, or from the built-in calendar, themed by `--tl-*`), then `jumpTo`. |

Theming: set `--tl-fg --tl-mut --tl-bg --tl-bd --tl-acc --tl-hov --tl-neg --tl-font` on any ancestor
(QuantPrime maps them to its tokens in `index.css`); `theme: "light"` switches the fallbacks.

### 7.2 Keyboard shortcuts (TradingView keymap)

```ts
import { attachShortcuts, TRADINGVIEW_SHORTCUTS, formatKeys } from "tickline";
const keys = attachShortcuts({
  chart: () => mgr.activeChart,          // the chart the keys act on
  scope: gridEl,                         // optional: only while the pointer is over / last click was inside
  actions: { replayToggle: () => replay.toggle(), replayStep: () => replay.step(1) },
});
keys.dispose();
```

`TRADINGVIEW_SHORTCUTS` is TradingView's own list (its charting-library "Keyboard shortcuts" page, plus
the Bar Replay keys). Each entry is `{ action, keys, label, group }`, so a host can render a help sheet
(`formatKeys("Mod+Alt+H")` → `Ctrl + Alt + H`, or `⌘ + ⌥ + H` on a Mac) or pass its own `keymap`.

| Keys | Action | Built in? |
|---|---|---|
| 1…9 or `,`, then a number + unit | **Change interval.** A box opens on the chart. A unit letter `s m h d w` applies at once (`1h`, `30s`, `15m`); Enter applies a bare number as minutes (`15` → `15m`, `60` → `1h`). Backspace edits; Esc or a click drops it. | yes (`chart.setPeriod`; see `onInterval`) |
| ← / → | 1 bar left / right (moves the **selected drawing** instead, when there is one) | yes |
| Mod+← / Mod+→ | 20 bars left / right | yes |
| Mod+↑ / Mod+↓ | Zoom in / out | yes |
| Alt+R · Alt+G · Alt+S | Reset chart · Go to date · Save chart image (PNG download) | yes |
| Alt+L · Alt+P · Alt+I | Log · percent · inverted price scale (toggles) | yes |
| Alt+T · Alt+H · Alt+V · Alt+F · Alt+Shift+R | Trend line · horizontal · vertical · Fib retracement · rectangle | yes |
| Mod+Alt+H | Hide / show all drawings | yes |
| Delete / Backspace · Esc | Remove selected drawing · cancel the drawing being placed | yes |
| ↑ / ↓ | Move the selected drawing (1 % of the visible price range) | yes |
| Shift+↓ · Shift+→ | Replay play/pause · step | host (`replayToggle`, `replayStep`) |
| / · Shift+/ | Indicators · shortcut help | host (`openIndicators`, `showShortcuts`) |

Interval options: `onInterval(period, chart)` replaces `chart.setPeriod`. A `ChartManager` host passes
`(p, c) => mgr.setPeriod(c, p)` so interval sync applies; return `false` to refuse (e.g. a chart locked
to its timeframe). `intervals: ["1m", "5m", …]` refuses anything else. A refusal shows in the box.
`parseInterval("60")` → `"1h"` is exported for hosts' own inputs.

Rules: one capture-phase `keydown` listener on `window`. Keys typed into inputs, selects and textareas
are ignored, and so is everything while a TickLine dialog is open. A key is **swallowed only when an
action acted**: Delete with no selection, Esc with nothing being drawn, or a host action with no handler
all pass through (a host's own Esc still works). A handled key also stops KLineChart's built-in
Shift+arrow handling. "Mod" is Ctrl, or ⌘ on a Mac; letters are read from `KeyboardEvent.code`, so
Option+letter works on a Mac. Not in v1: Undo/Redo (TickLine keeps no history), Alt+C cross line (no
such tool), typing a symbol to switch, month intervals.

**Sync dimensions** (`SyncConfig`, D-CM4). Defaults: `symbol: false, interval: false`, everything else `true`.

| Flag | Effect | Scope |
|---|---|---|
| `symbol` / `interval` | Changing one chart's symbol/period changes all | whole layout |
| `crosshair` | Linked cursor follows the pointer | same-symbol charts |
| `drawings` | Drawings are replicated (create/move/remove) | same-symbol charts |
| `indicators` | `mgr.addIndicator` definitions are replicated (each recomputes on its own TF) | same-symbol charts |
| `time` | **Click** a bar → other charts `scrollTo` that time and show the cursor there | whole layout |
| `dateRange` | Scrolling/zooming one chart applies the same `[from,to]` window to the others | whole layout |

Rules baked in (ARCHITECTURE.md §6): **timestamp-keyed** (1m and 15m charts sync correctly), **window, not
zoom**, **echo-suppressed**, and all in the browser (nothing round-trips to a backend). Data is
deduplicated: N charts on one symbol open **one** upstream `subscribe(symbol, "1m")`, and every period is
derived from it.

Known gap: date-range sync is reactive only. It doesn't align charts on load or when the flag is switched
on.

---

## 8. Notes & helpers

### 8.1 Live vs manual updates
`Datafeed.subscribe` is the **live path** — TickLine applies each bar. `updateData()` is only for
imperative/replay pushes without a subscription.

### 8.2 Series desync is handled for you (Tier 2)
The live bar and live series streams are independent, but `updateSeries` is an **idempotent
upsert-by-timestamp**: a late/dropped indicator frame self-heals on the next update, and a closed
bar's `confirmed` value overwrites the earlier provisional. TickLine never blocks bar rendering.

### 8.3 Errors
Adapter rejections and internal failures surface via `setLoading("error")` **and** an `on("error")`
event. Full contract in [ARCHITECTURE.md §10](ARCHITECTURE.md):

```ts
chart.on("error", (e: TickLineError) => log(e));
interface TickLineError {
  kind: "datafeed" | "series" | "storage" | "internal";
  op: string;                         // e.g. "setSymbol/setPeriod", "getBars(backfill)", "plotSeries"
  message: string;
  cause?: unknown;                    // original adapter error
  retryable: boolean;                 // transient (network) vs fatal (bad symbol/contract)
}
```

**Adapters must not throw synchronously.** Return a rejected `Promise` from `getBars`. TickLine **never
retries**; `retryable` tells you whether to bother. Today two kinds are emitted: `datafeed` (always
`retryable: true`) and `series`: bad series input (`retryable: false`) or a failed `SeriesSource.request` (`retryable: true`). A `getBars` failure during scroll-back keeps the existing bars (the error overlay is
semi-transparent). The next successful `setSymbol`/`setPeriod` resets the state to `"ready"`.
**Stream drops are the adapter's job:** TickLine cannot see a dead `subscribe` stream, so detect it in the
adapter, then resubscribe or surface it yourself.

### 8.4 `serialize()` scope
Returns a `LayoutSnapshot` = `{ version, drawings, panes, seriesSpecs, viewRange, indicators, studies }`
(R-T2, ARCHITECTURE.md §9). **Series and study data are never stored**, only specs / settings;
`restore()` re-fetches each saved spec via `SeriesSource.request`, re-adds built-ins with their params,
styles and visibility, and re-computes studies — in the order they were added (`pos`). Trade
annotations are **not** in the snapshot. `restore(snap, { drawings: false, view: false, series: false })`
applies only some parts (QuantPrime keeps drawings per instrument on its backend). Key it per `(symbol, period)`
in your `Storage` if you want per-instrument layouts. TickLine never calls `Storage` itself: you
`save(key, chart.serialize())` on the drawing events and `restore()` on load (§6.4). The `version` field
enables future snapshot migrations.

### 8.5 `BarBuilder` (tick → bar)
```ts
// Single period. Any integer period parses ("17m"). The `timezone` option is accepted but unused.
// Without `session`: 24h-continuous, UTC-floored buckets (D-T5).
// With `session`: buckets anchor at the session open (NSE 1h bars at 09:15, 10:15, …).
// For many periods off one stream, use MultiPeriodAggregator (§8.6).
const b = new BarBuilder("5m", { session: NSE_SESSION });
const bar = b.push({ ts, price, volume });   // returns the current (updating) bar; rolls at boundary
b.peek();                                    // the bar being built, or null
```

### 8.6 Time & aggregation helpers

| Export | Use |
|---|---|
| `periodToMs(p)` | `"<int><s\|m\|h\|d\|w>"` → ms (`"17m"` → 1 020 000). Throws on anything else. |
| `new SessionClock(spec?)` | Session-anchored bucketing: `bucketOf(ts, periodMs)`, `closeOf(bucketStart, periodMs)` (last bucket truncated at the session close), `isOpen(ts)`. No spec → UTC floor. DST-safe, Intl only. |
| `new MultiPeriodAggregator(periods, clock?)` | One 1m stream → many periods. `seed1m(bars)`, `pushTick(tick)` / `pushForming1m(bar)` → forming bars per period, `push1mClose(bar)` to reconcile from authoritative 1m, `onClose(cb)` for confirmed bars, `addPeriod(p)`. |
| `createSharedDatafeed(base, { session?, seedMs? })` | Wraps a `Datafeed` so N charts on one symbol share one upstream 1m `subscribe`, with every period derived from it. `getBars` and `getRange` pass through. Used by `ChartManager`. |

---

## 9. Compatibility

- **KLineChart**: peer dependency, pinned `9.8.12` (v1). Install it next to the npm build. Only the
  standalone bundle and the Jupyter widget bundle it.
- **Frameworks**: neutral core + `tickline/react` wrapper. Vue/Svelte wrappers are community/roadmap.
- **Module**: ESM + CJS. TypeScript types shipped. Plus `tickline/standalone`, an IIFE bundle with
  klinecharts inlined (global `TickLine`).
- **License**: see `LICENSE`. KLineChart is Apache-2.0; attribution is in `NOTICE` (it matters for the
  standalone and widget bundles, which include it).

### Context menus (`ui/ContextMenu.ts`)

`attachContextMenu(chart, { theme?, onSettings?, onObjectTree?, extraItems? })` gives a chart TradingView's right-click menus: on a drawing (caught via the overlay's `onRightClick`, which also stops v9's default of **removing** the overlay) → `objectMenuItems` (Settings… · Clone · Lock · Hide · Remove); elsewhere → `chartMenuItems` (Reset chart view · Copy price at the pointer · Lock / Hide / Remove all drawings · Remove all indicators · Object tree… · host extras). Legend rows and Object tree rows open `objectMenuItems` too. `openMenu(items, x, y)` shows any `MenuItem[]` (Esc / outside press / scroll closes; arrow keys move). Helpers on `ChartController`: `takeRightClickedDrawing()`, `priceAt(x, y)`. The crosshair's x-axis time label leads with the weekday (`customApi.formatDate`).
