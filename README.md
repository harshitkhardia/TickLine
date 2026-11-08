<div align="center">

# TickLine

**A TypeScript charting library for trading apps and backtests, built on [KLineChart](https://github.com/klinecharts/KLineChart).**

Plug in your data through adapters, drive the chart from code, and review backtests with bar replay
in the browser, in React or in Jupyter.

[![Live demo](https://img.shields.io/badge/demo-live-8b5cf6?style=for-the-badge)](https://harshitkhardia.github.io/TickLine/)
[![Tests](https://img.shields.io/badge/tests-195%20passing-26a69a?style=for-the-badge)](kb/PROGRESS.md)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue?style=for-the-badge)](LICENSE)
[![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178c6?style=for-the-badge&logo=typescript&logoColor=white)](tsconfig.json)

**[▶ Try the live demo](https://harshitkhardia.github.io/TickLine/)** ·
[Backtest replay](https://harshitkhardia.github.io/TickLine/backtest.html?trade=6) ·
[Multi-chart grid](https://harshitkhardia.github.io/TickLine/grid.html) ·
[API docs](kb/API.md)

<a href="https://harshitkhardia.github.io/TickLine/"><img src="docs/images/index.png" alt="TickLine single chart with EMA 20/50 and a volume pane" width="100%"></a>

</div>

## Live demo

The demo runs fully in your browser on generated market data. There's no backend and nothing to sign up for.

| | |
|---|---|
| **[Single chart](https://harshitkhardia.github.io/TickLine/)**<br>Switch symbols and timeframes, toggle EMA and volume, draw trend lines and rectangles. Drawings are saved in your browser. | **[Backtest replay](https://harshitkhardia.github.io/TickLine/backtest.html?trade=6)**<br>Trade markers, position boxes with SL/TP and R-multiple, PDH/PDL levels. Press **Replay** and ▶ to play bars forward, and use ◀ trade ▶ to jump between trades. |
| <a href="https://harshitkhardia.github.io/TickLine/backtest.html?trade=6"><img src="docs/images/backtest.png" alt="Backtest viewer showing a long trade with stop, target and exit"></a> | <a href="https://harshitkhardia.github.io/TickLine/grid.html"><img src="docs/images/grid.png" alt="2x2 multi-chart grid with synced crosshair"></a> |
| | **[Multi-chart grid](https://harshitkhardia.github.io/TickLine/grid.html)**<br>Up to 9 charts in one layout, each with its own symbol and timeframe. Choose what they share (symbol, interval, crosshair, drawings, indicators, time, date range), then save and load the layout. |

> [!TIP]
> Add `?trade=N` to the backtest link to open on a specific trade, for example
> [`backtest.html?trade=12`](https://harshitkhardia.github.io/TickLine/backtest.html?trade=12).

## Features

- **Bring your own data.** Implement a small `Datafeed` (history plus optional live ticks) and TickLine handles
  paging, scroll-back loading and tick-to-bar building (`BarBuilder`).
- **Indicators.** KLineChart built-ins (EMA, MA, VOL, RSI, MACD and more) need no backend. Your own computed
  series can also be plotted.
- **Drawings.** Trend lines, horizontal and vertical lines, rectangles and more, with save and restore.
- **Backtest toolkit.** Buy/sell markers, TradingView-style long/short position boxes, level lines, and bar
  replay with speed control and trade-by-trade navigation.
- **Multi-chart grids.** `ChartManager` with 13 TradingView-style layouts (1 to 9 charts) and 8 independent sync options. See [below](#multi-chart-grid-multi-timeframe-and-sync).
- **Multi-timeframe.** Each symbol is streamed once at 1m and every higher timeframe is built from it,
  including odd ones like `3m`, `10m` or `17m`.
- **Runs in many places.** Plain TypeScript, a React component, a standalone `<script>` build, and a Jupyter widget.
- **Themes and time zones.** Dark and light themes. Bars stay in UTC and are displayed in any time zone.

## Multi-chart grid, multi-timeframe and sync

This works like TradingView's chart layouts. You put several charts in one window, give each its own symbol
and timeframe, and choose what they share. A typical setup is NIFTY 1m, NIFTY 5m, BANKNIFTY 1m and BANKNIFTY 5m
in a 2×2 grid.

<a href="https://harshitkhardia.github.io/TickLine/grid.html"><img src="docs/images/grid.png" alt="2x2 grid: NIFTY and BANKNIFTY on 1m and 5m" width="100%"></a>

### Layouts

There are 13 built-in templates (`LAYOUTS`), the same arrangements as TradingView's layout picker. You can
also pass your own.

| Charts | Layouts |
|---|---|
| 1 | `1` single |
| 2 | `2h` side by side · `2v` stacked |
| 3 | `3h` three columns · `1L2R` one left, two right · `1T2B` one top, two below |
| 4 | `2x2` · `4h` four columns · `1T3B` one top, three below |
| 6 | `3x2` · `2x3` |
| 8 | `4x2` |
| 9 | `3x3` |

Any chart can be maximized to fill the grid and restored again. The whole grid (layout, active chart, sync
settings, and each chart's drawings and indicators) saves to a `GridSnapshot` and restores from it.

### Multi-timeframe from one stream

- **One subscription per symbol.** The grid asks your datafeed for 1m bars once per symbol and builds 5m, 15m,
  1h and so on in the browser. The 2×2 above opens 2 live subscriptions, not 4.
- **Any whole-minute timeframe.** `1m`, `3m`, `10m`, `17m`, `75m` and so on. Type it into a chart's interval box.
- **Bars line up with the market open.** Give a `SessionSpec` (for example NSE 09:15–15:30 IST) and every
  timeframe starts its bars at 09:15, with the last bar cut short at the close. A 15m chart shows 09:15, 09:30, …
  and never a bar that straddles the open. Without a session, bars use plain UTC boundaries, which suits 24h
  markets like crypto.
- **Fast live candles that end up correct.** The forming candle moves with every tick. When it closes, it is
  rebuilt from the closed 1m bars, so its volume and OHLC match what your broker reports.

### Sync options

Each option can be switched on or off independently, at any time, with `manager.setSync({...})`.

| Option | What it does | Applies to | Default |
|---|---|---|---|
| `symbol` | Change the symbol on one chart and all charts follow. | whole grid | off |
| `interval` | Change the timeframe on one chart and all charts follow. | whole grid | off |
| `crosshair` | Move the mouse on one chart and the same time and price show as a linked crosshair on the others. | charts with the **same symbol** | on |
| `timeCursor` | Show a time-only line on the charts that aren't following the crosshair (other symbols). | whole grid | off |
| `drawings` | A trend line drawn on NIFTY 1m also appears on NIFTY 5m. Moving or deleting it updates every copy. | charts with the **same symbol** | on |
| `indicators` | Adding EMA 20 on one chart adds it to the others. Each chart computes it on its own timeframe. | charts with the **same symbol** | on |
| `time` | Click a time on one chart and every other chart scrolls to that moment. | whole grid | on |
| `dateRange` | All charts show the same time window. A 1m and a 5m chart cover the same hours at different bar widths. | whole grid | on |

Crosshair, drawings and indicators only sync between charts of the same symbol, because NIFTY's price levels
mean nothing on a BANKNIFTY chart. Charts with different symbols can still be linked by time and date range.
If a synced time is off-screen on another chart, that chart shows a small pill (for example `◀ 13 May 09:40`),
and clicking it brings that time into view.

```ts
import { ChartManager, LAYOUTS, layoutGridStyle } from "tickline";

const manager = new ChartManager({
  datafeed: myDatafeed,
  layout: "2x2",
  timezone: "Asia/Kolkata",
  session: () => ({ tz: "Asia/Kolkata", sessions: [{ start: "09:15", end: "15:30" }] }),
  sync: { crosshair: true, drawings: true, indicators: true, time: true, dateRange: true },
});

// You own the DOM: tile your container with CSS grid from the template.
Object.assign(gridEl.style, { display: "grid", ...layoutGridStyle(LAYOUTS.find((t) => t.id === "2x2")!) });

manager.addChart(cellA, { symbol: "NIFTY", period: "1m" });
manager.addChart(cellB, { symbol: "NIFTY", period: "5m" });
manager.addChart(cellC, { symbol: "BANKNIFTY", period: "1m" });
manager.addChart(cellD, { symbol: "BANKNIFTY", period: "5m" });

manager.setSync({ interval: true });              // now every chart follows one timeframe
const saved = manager.serializeLayout();          // store it anywhere, restore later
```

Bar replay works across the grid too. `attachReplayToManager` steps every chart together, one bar of the
active chart at a time. The full design is in [kb/CHARTMANAGER.md](kb/CHARTMANAGER.md).

## Install

```bash
npm install tickline klinecharts@9.8.12
```

## Quick start

```ts
import { createChart } from "tickline";

const chart = createChart(document.getElementById("chart")!, {
  timezone: "Asia/Kolkata",   // display only; bars stay UTC (default "UTC")
  datafeed: myDatafeed,        // required
  theme: "dark",
});

await chart.setSymbol("NIFTY");
await chart.setPeriod("5m");
chart.addIndicator("EMA", "main", [20, 50]); // Tier-1 built-in, no backend
```

<details>
<summary><b>Write a datafeed</b> (the only thing you have to provide)</summary>

```ts
import type { Datafeed } from "tickline";

const myDatafeed: Datafeed = {
  async getBars(symbol, period, from, to) {
    const res = await fetch(`/api/bars?symbol=${symbol}&period=${period}&from=${from}&to=${to}`);
    return res.json(); // [{ ts, open, high, low, close, volume }] with ts in UTC ms
  },
  subscribe(symbol, period, onBar) {
    const ws = new WebSocket(`/ws/${symbol}/${period}`);
    ws.onmessage = (e) => onBar(JSON.parse(e.data));
    return () => ws.close(); // unsubscribe
  },
};
```

See [kb/API.md](kb/API.md) for the full interface and [demo/src/adapters/MockDatafeed.ts](demo/src/adapters/MockDatafeed.ts) for a working example.

</details>

**Backtest viewer with bar replay**

```ts
import { BacktestView } from "tickline";

new BacktestView(el, { bars, markers, positions, levels, title: "NIFTY 1m", timezone: "Asia/Kolkata" });
```

**Jupyter**

```python
from tickline_widget import TickLineChart
TickLineChart(bars_df, trades=stats["_trades"], timezone="Asia/Kolkata").replay()
```

See [python/README.md](python/README.md).

**React**

```tsx
import { TickLineChart } from "tickline/react";

<TickLineChart datafeed={myDatafeed} timezone="Asia/Kolkata" onReady={(c) => c.setSymbol("NIFTY")} />
```

**Plain `<script>` tag**

```html
<script src="dist/standalone/tickline.global.js"></script> <!-- klinecharts is bundled in -->
<script>
  const chart = TickLine.createChart(document.getElementById("chart"), { datafeed: myDatafeed });
</script>
```

## Run the demo locally

```bash
git clone https://github.com/harshitkhardia/TickLine.git
cd TickLine && npm install
cd demo && npm install
npm run demo:mock       # single chart  → http://localhost:5173
npm run demo:grid       # multi-chart grid
npm run demo:backtest   # backtest viewer with replay
```

The demo uses the library source directly, so edits in `src/` reload instantly. See [demo/README.md](demo/README.md).

## Docs

> [!TIP]
> **New here?** Read [OVERVIEW](kb/OVERVIEW.md) and then the [glossary](kb/glossary.md). Those two cover enough to explain TickLine to someone else.

| Doc | Read it to… |
|---|---|
| [OVERVIEW](kb/OVERVIEW.md) | Get TickLine in one page: the parts, one chart from start to finish, the rules. |
| [glossary](kb/glossary.md) | Look up a name, especially the different datafeeds and bar builders. |
| [ARCHITECTURE](kb/ARCHITECTURE.md) | See the full design: adapters, indicator tiers, drawings, sync, how errors are handled. |
| [API](kb/API.md) | Look up a method or type, with copy-paste examples. |
| [CHARTMANAGER](kb/CHARTMANAGER.md) | Work on multi-chart grids and sync. |
| [KLINECHART_MAPPING](kb/KLINECHART_MAPPING.md) | See how each method maps to KLineChart v9. |
| [DECISIONS](kb/DECISIONS.md) | Find the design rule that applies and the open questions. |
| [PROGRESS](kb/PROGRESS.md) | See the commands, what's done and what's next. |
| [bugs](kb/bugs.md) | See known bugs. |
| [integrations/quantprime](kb/integrations/quantprime.md) | Plug TickLine into QuantPrime. |

Old research (the original multi-language spike and library comparisons) is in [kb/archive/](kb/archive/).

## Build and test

```bash
npm install
npm run build      # dist/ (ESM+CJS+d.ts), dist/standalone/ (IIFE, klinecharts inlined),
                   # python/tickline_widget/static/widget.js (Jupyter front-end)
npm run typecheck
npm test
```

## License

MIT ([LICENSE](LICENSE)). KLineChart is a peer dependency (Apache-2.0). See [NOTICE](NOTICE).
