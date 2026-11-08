# Graph Report - TickLine  (2026-10-31)

## Corpus Check
- 91 files · ~108,932 words
- Verdict: corpus is large enough that graph structure adds value.
- Unclassified: 7 file(s) not represented in the graph (top: (none) 4, .css 2, .lock 1)

## Summary
- 1585 nodes · 4084 edges · 70 communities (57 shown, 13 thin omitted)
- Extraction: 95% EXTRACTED · 5% INFERRED · 0% AMBIGUOUS · INFERRED: 219 edges (avg confidence: 0.82)
- Token cost: 0 input · 0 output

## Graph Freshness
- Built from commit: `72f0de9f`
- Run `git rev-parse HEAD` and compare to check if the graph is stale.
- Run `graphify update .` after code changes (no API cost).

## Community Hubs (Navigation)
- __init__.py
- widget.js
- registerBuiltinOverlays
- session.ts
- il
- package.json
- BacktestView
- get
- backtest.ts
- PaneId
- grid.ts
- ChartController
- ReplayDatafeed
- react.tsx
- demo/package.json
- main.ts
- Bugs
- DECISIONS
- SyncConfig
- TradeLayer
- n
- constructor
- ARCHITECTURE (v1)
- ReplayController
- .renderStudy
- compilerOptions
- compilerOptions
- drawings.ts
- sync
- Bar
- .changed
- SyncController
- v9 engine facts
- grid.html (multi-chart grid page)
- restore
- Three adapter seams
- tradeLayer.test.ts
- tickline-widget
- addIndicator
- Glossary
- index.ts
- ContextMenu.ts
- .ensureAction
- changed
- an
- ChartController.ts
- Seven inviolable rules
- ChartController
- SharedDatafeed
- tickline-widget
- Adapters (Datafeed, SeriesSource, Storage)
- Datafeed interface
- bugfixes.test.ts
- ChartManager
- BacktestView
- tickline-widget (Jupyter)
- overlays.ts
- .restore
- SettingsDialog.ts
- h
- Period
- Panels.ts
- theme.ts
- .addChart
- LegendHandle
- ChartManager.ts

## God Nodes (most connected - your core abstractions)
1. `ChartController` - 203 edges
2. `Period` - 50 edges
3. `Bar` - 50 edges
4. `h()` - 46 edges
5. `ChartManager` - 43 edges
6. `openDrawingSettings()` - 32 edges
7. `BacktestView` - 31 edges
8. `ReplayController` - 31 edges
9. `Unsubscribe` - 30 edges
10. `constructor()` - 29 edges

## Surprising Connections (you probably didn't know these)
- `Option C — backtest viewer (no backend)` --references--> `BacktestView`  [INFERRED]
  demo/README.md → src/BacktestView.ts
- `What the demo exercises` --references--> `createChart()`  [INFERRED]
  demo/README.md → src/ChartController.ts
- `grid.html (multi-chart grid page)` --references--> `ChartManager`  [INFERRED]
  demo/grid.html → src/ChartManager.ts
- `backtest.html (BacktestView demo page)` --references--> `BacktestView`  [EXTRACTED]
  demo/backtest.html → src/BacktestView.ts
- `TickLine — Demo` --references--> `BarBuilder`  [INFERRED]
  demo/README.md → src/BarBuilder.ts

## Import Cycles
- None detected.

## Hyperedges (group relationships)
- **Adapter seams feeding a ChartController** — kb_architecture_datafeed, kb_architecture_seriessource, kb_architecture_storage, kb_api_chartcontroller [EXTRACTED 1.00]
- **Grid live-data derivation pipeline** — kb_chartmanager_shareddatafeed, kb_chartmanager_multiperiodaggregator, kb_chartmanager_sessionclock, kb_chartmanager_hybrid_forming_bar, kb_chartmanager_chartmanager [EXTRACTED 1.00]
- **TickLine demo pages (single chart, grid, backtest)** — demo_index, demo_grid, demo_backtest, demo_readme_tickline_demo [EXTRACTED 1.00]
- **Backtest toolkit components** — kb_api_backtestview, kb_api_staticdatafeed, kb_api_replaydatafeed, kb_api_trade_annotations, kb_api_jupyter_widget [INFERRED 0.85]

## Communities (70 total, 13 thin omitted)

### Community 0 - "__init__.py"
Cohesion: 0.07
Nodes (21): bars(), decode(), test_bars_to_bytes_column_major_sorted_and_volume_default(), test_bars_to_bytes_ts_column_and_missing_ohlc(), test_prev_day_levels_split_in_ist(), test_to_ms_naive_aware_and_epoch(), test_trades_backtesting_py_shape(), test_trades_generic_shape() (+13 more)

### Community 1 - "widget.js"
Cohesion: 0.03
Nodes (44): ao(), applyDrawingVisibility(), applyPriceScale(), Be(), br(), bs(), centerOn(), Ci() (+36 more)

### Community 2 - "registerBuiltinOverlays"
Cohesion: 0.38
Nodes (10): boxFigures(), labelFigures(), levelFigures(), markerFigures(), positionFigures(), registerBuiltinOverlays(), segmentFigures(), text() (+2 more)

### Community 3 - "session.ts"
Cohesion: 0.11
Nodes (19): Cache, ReplayControllerOptions, DEFAULT_DAYS, fmtCache, formatter(), Interval, MS, parseHm() (+11 more)

### Community 4 - "il"
Cohesion: 0.08
Nodes (35): Ai(), Bn(), buildReplay(), clockText(), defaultReplayStart(), dispose(), emitState(), fa() (+27 more)

### Community 5 - "package.json"
Cohesion: 0.04
Nodes (45): description, devDependencies, jsdom, klinecharts, tsup, @types/react, typescript, vitest (+37 more)

### Community 6 - "BacktestView"
Cohesion: 0.22
Nodes (3): BacktestView, Model, render()

### Community 7 - "get"
Cohesion: 0.14
Nodes (20): As(), bi(), Ds(), Es(), fromV9Points(), ft(), get(), Ji() (+12 more)

### Community 8 - "backtest.ts"
Cohesion: 0.17
Nodes (10): data, view, BacktestAnnotations, LevelRec, MarkerRec, PositionRec, LevelLine, Marker (+2 more)

### Community 9 - "PaneId"
Cohesion: 0.15
Nodes (14): allocSeries(), applyPoints(), bindSeries(), fmt(), free, live, registerTemplate(), seriesInstance() (+6 more)

### Community 10 - "grid.ts"
Cohesion: 0.08
Nodes (29): addSel, applyLayout(), buildCell(), cells, DARK, DEFAULT_TF, defaultsFor(), el() (+21 more)

### Community 11 - "ChartController"
Cohesion: 0.13
Nodes (14): ChartController, ChartManager, KLineChart v9.8.12, LayoutSnapshot / serialize-restore, Panes, tickline/react wrapper, Standalone IIFE bundle, SyncConfig (+6 more)

### Community 13 - "react.tsx"
Cohesion: 0.08
Nodes (26): react, createChart(), noop(), TickLineChart(), useActiveChart(), useChartObjects(), useChartValues(), useLayoutState() (+18 more)

### Community 14 - "demo/package.json"
Cohesion: 0.08
Nodes (21): dependencies, klinecharts, devDependencies, cross-env, typescript, vite, klinecharts, typescript (+13 more)

### Community 15 - "main.ts"
Cohesion: 0.05
Nodes (35): createDemoStudies(), SWINGS, barAt(), createMockDatafeed(), genBars(), PERIOD_MS, priceAt(), symbolSeed() (+27 more)

### Community 16 - "Bugs"
Cohesion: 0.15
Nodes (15): Bugs audit 2026-10-04, BUG-02 fixed 7-day window, BUG-03 dead live stream after jumpTo, BUG-06 indicator remove not synced, BUG-07 60ms echo timer, BUG-10 Loading overlay after dispose, Bugs, ChartManager (+7 more)

### Community 17 - "DECISIONS"
Cohesion: 0.16
Nodes (13): Other analysis (LWC wrappers survey), Lightweight Charts wrappers survey (React, Streamlit, Python), Original spike (superseded), TradingView Lightweight Charts internals notes, D-CM1 Derive higher TFs from 1m, D-CM2 Forming bar provisional then rebuilt from 1m, D-CM5 One SharedDatafeed per manager, DECISIONS (+5 more)

### Community 18 - "SyncConfig"
Cohesion: 0.25
Nodes (3): SyncBinder, LayoutState, SyncConfig

### Community 20 - "n"
Cohesion: 0.08
Nodes (42): aa(), ae(), dt(), _e(), ea(), getObjects(), gr(), i() (+34 more)

### Community 21 - "constructor"
Cohesion: 0.09
Nodes (32): armLive(), barsChanged(), clear(), clearData(), constructor(), emitError(), fe(), feedRange() (+24 more)

### Community 22 - "ARCHITECTURE (v1)"
Cohesion: 0.26
Nodes (15): API Reference & Usage Guide, ARCHITECTURE (v1), Drawing/overlay framework, Open risks (custom tools, frozen v9, volume profile perf), Chart Library Analysis, KLineChart Pro (single-chart shell, Datafeed pattern), Progress 2026-10-04 (archived), KB Archive index (+7 more)

### Community 23 - "ReplayController"
Cohesion: 0.17
Nodes (3): attachReplayToManager(), ReplayController, lowerBound()

### Community 24 - ".renderStudy"
Cohesion: 0.33
Nodes (3): effectiveStyle(), styledShapes(), PaneOptions

### Community 25 - "compilerOptions"
Cohesion: 0.12
Nodes (16): compilerOptions, declaration, esModuleInterop, forceConsistentCasingInFileNames, jsx, lib, module, moduleResolution (+8 more)

### Community 26 - "compilerOptions"
Cohesion: 0.12
Nodes (15): compilerOptions, baseUrl, esModuleInterop, forceConsistentCasingInFileNames, lib, module, moduleResolution, noEmit (+7 more)

### Community 27 - "drawings.ts"
Cohesion: 0.10
Nodes (41): addText(), applyHandle(), arrowHead(), BASE, boxText(), buildFigures(), canonCount(), chip() (+33 more)

### Community 28 - "sync"
Cohesion: 0.17
Nodes (16): clearShapes(), create(), invalidate(), Ls(), precision(), removeAll(), setHidden(), setLevels() (+8 more)

### Community 29 - "Bar"
Cohesion: 0.19
Nodes (5): MultiPeriodAggregator, SessionClock, CloseEvt, collect(), Bar

### Community 30 - ".changed"
Cohesion: 0.11
Nodes (9): OverlayRec, completePoints(), DrawingStyle, Dim, LogicalDrawing, DrawingId, DrawStyle, DrawTool (+1 more)

### Community 31 - "SyncController"
Cohesion: 0.12
Nodes (5): SyncController, ALL_ON, FakeChart, pts, setup()

### Community 32 - "v9 engine facts"
Cohesion: 0.15
Nodes (13): BUG-01 setVisibleRange window miscalculation, BUG-08 forming-bar marker anchor, tlMarker, tlPosition, tlLevel, rect overlays, DrawTool to v9 overlay mapping, v9 engine facts, KLineChart v9.8.12 engine, Pane lifecycle build-compose, prependData limitation (+5 more)

### Community 33 - "grid.html (multi-chart grid page)"
Cohesion: 0.33
Nodes (6): backtest.html (BacktestView demo page), grid.html (multi-chart grid page), Grid sync-in-layout controls and active chart, Interval combobox (arbitrary timeframes e.g. 17m), index.html (single-chart demo page), generate()

### Community 35 - "restore"
Cohesion: 0.15
Nodes (23): addSeries(), dropPaneIfUnused(), gn(), Ke(), mn(), mountSeries(), movePaneSeries(), paneBounds() (+15 more)

### Community 36 - "Three adapter seams"
Cohesion: 0.18
Nodes (10): Backtest toolkit, BarBuilder, Bars, not ticks rule, Datafeed, Storage, Three adapter seams, TradeLayer, BUG-05 BarBuilder NSE bucket misalignment (+2 more)

### Community 39 - "tickline-widget"
Cohesion: 0.40
Nodes (5): Inputs, Install (from the TickLine repo), Test, tickline-widget, Use

### Community 42 - "addIndicator"
Cohesion: 0.16
Nodes (14): addIndicator(), Ar(), Cn(), Dr(), getSettings(), liveIndicator(), Ns(), objectTitle() (+6 more)

### Community 43 - "Glossary"
Cohesion: 0.16
Nodes (13): Idempotent upsert-by-timestamp desync rule, Two-tier indicator model, MTF contract (forward-fill, confirmed), plotSeries Tier-2 implementation (src/series.ts), SeriesSource, Bounded feed (getRange), Confirmed vs provisional, Glossary (+5 more)

### Community 44 - "index.ts"
Cohesion: 0.08
Nodes (29): RestoreOptions, FIB_LEVELS, FibLevel, TextDef, TOOL_GROUPS, ToolGroup, attachShortcuts(), comboOf() (+21 more)

### Community 45 - "ContextMenu.ts"
Cohesion: 0.14
Nodes (25): ChartObject, attachContextMenu(), chartMenuItems(), ContextMenuOptions, isIndicator(), MENU_ICONS, menuCss(), MenuItem (+17 more)

### Community 46 - ".ensureAction"
Cohesion: 0.25
Nodes (3): LayoutSnapshot, PaneInfo, TickLineEvents

### Community 47 - "changed"
Cohesion: 0.09
Nodes (42): addStudy(), applySettings(), barIndexOf(), cancelDrawing(), changed(), clearDrawings(), clearTradeAnnotations(), cloneDrawing() (+34 more)

### Community 48 - "an"
Cohesion: 0.31
Nodes (10): an(), ce(), Cs(), Ct(), Ge(), Is(), Pe(), Qi() (+2 more)

### Community 49 - "ChartController.ts"
Cohesion: 0.08
Nodes (45): drawingName(), Handler, IndicatorRec, OverlayEv, PaneRec, SettingsPatch, weekdayFmt, aliases (+37 more)

### Community 50 - "Seven inviolable rules"
Cohesion: 0.17
Nodes (11): Display timezone (UTC bars), Error contract (locked v1), BUG-09 sync throw on Tier-2 stubs, Date range sync (window not zoom), Session-anchored bucketing (D-CM3), Sync dimensions (D-CM4), Time sync (click to scroll into frame), D-CM3 Integer-minute periods anchored at session open (+3 more)

### Community 52 - "ChartController"
Cohesion: 0.06
Nodes (9): ChartController, formatChartDate(), lastN(), patchFastClicks(), toKLine(), visibleOnPeriod(), barIndexAtOrBefore(), LoadingState (+1 more)

### Community 53 - "SharedDatafeed"
Cohesion: 0.29
Nodes (8): BUG-04 SharedDatafeed seed truncation, 1m spine, Derive-from-base data topology (D-CM1), Hybrid forming bar (D-CM2), MultiPeriodAggregator, SessionClock, SharedDatafeed, One WebSocket per symbol; multiplexing not built

### Community 58 - "Adapters (Datafeed, SeriesSource, Storage)"
Cohesion: 0.33
Nodes (6): Adapters (Datafeed, SeriesSource, Storage), Drawings, MTF forward-filled confirmed series, SeriesSource interface, Storage interface, Tier-2 host-computed series (plotSeries)

### Community 60 - "Datafeed interface"
Cohesion: 0.17
Nodes (16): BacktestView, BarBuilder (tick to bar), Datafeed interface, tickline-widget Jupyter widget, MultiPeriodAggregator, ReplayDatafeed, SessionClock, SharedDatafeed (createSharedDatafeed) (+8 more)

### Community 61 - "bugfixes.test.ts"
Cohesion: 0.07
Nodes (26): Files, Option A — against the QuantPrime backend (real integration path), Option B — standalone (no backend), Option C — backtest viewer (no backend), Run, TickLine — Demo, What the demo exercises, vitest (+18 more)

### Community 63 - "ChartManager"
Cohesion: 0.21
Nodes (3): ChartManager, LayoutTemplate, GridSnapshot

### Community 66 - "overlays.ts"
Cohesion: 0.14
Nodes (19): LOSS, LOSS_FILL, PROFIT, PROFIT_FILL, overlayName(), BoxExt, Coord, DrawFigParams (+11 more)

### Community 68 - "SettingsDialog.ts"
Cohesion: 0.10
Nodes (17): SETTINGS, ICONS, LegendOptions, Row, openSettings(), cancel(), close(), colorField() (+9 more)

### Community 69 - "h"
Cohesion: 0.11
Nodes (38): clearTemplate(), DeepPartial, LineDef, LineStyleName, loadTemplate(), TF_UNITS, TfUnit, toolDef (+30 more)

### Community 70 - "Period"
Cohesion: 0.11
Nodes (15): Datafeed, BacktestViewOptions, h(), injectCss(), SPEEDS, attachReplay(), ReplayOptions, BarColumns (+7 more)

### Community 71 - "Panels.ts"
Cohesion: 0.24
Nodes (10): followActive(), KIND_ICON, mountDataWindow(), render(), section(), mountSidePanel(), setTab(), panelCss() (+2 more)

### Community 73 - "theme.ts"
Cohesion: 0.22
Nodes (5): DARK, LIGHT, Palette, resolveTheme(), THEMES

### Community 80 - "ChartManager.ts"
Cohesion: 0.13
Nodes (17): ChartOptions, HistoryLimits, SeriesSource, Storage, StudyProvider, Cell, ChartManagerEvents, ChartManagerOptions (+9 more)

## Knowledge Gaps
- **234 isolated node(s):** `name`, `private`, `version`, `type`, `demo` (+229 more)
  These have ≤1 connection - possible missing edges or undocumented components. (Counts symbols only; 396 node(s) total have ≤1 connection when file, concept and rationale nodes are included.)
- **13 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `ChartController` connect `ChartController` to `BacktestView`, `PaneId`, `grid.ts`, `react.tsx`, `main.ts`, `SyncConfig`, `TradeLayer`, `ReplayController`, `.renderStudy`, `.changed`, `SyncController`, `index.ts`, `ContextMenu.ts`, `.ensureAction`, `ChartController.ts`, `ChartManager`, `overlays.ts`, `.restore`, `SettingsDialog.ts`, `h`, `Period`, `Panels.ts`, `theme.ts`, `.addChart`, `LegendHandle`, `ChartManager.ts`?**
  _High betweenness centrality (0.129) - this node is a cross-community bridge._
- **Why does `ARCHITECTURE (v1)` connect `ARCHITECTURE (v1)` to `Three adapter seams`, `Glossary`, `ChartController`, `DECISIONS`, `Seven inviolable rules`, `bugfixes.test.ts`?**
  _High betweenness centrality (0.122) - this node is a cross-community bridge._
- **What connects `name`, `private`, `version` to the rest of the system?**
  _234 weakly-connected nodes found - possible documentation gaps or missing edges._
- **Should `__init__.py` be split into smaller, more focused modules?**
  _Cohesion score 0.06883116883116883 - nodes in this community are weakly interconnected._
- **Should `widget.js` be split into smaller, more focused modules?**
  _Cohesion score 0.029166666666666667 - nodes in this community are weakly interconnected._
- **Should `session.ts` be split into smaller, more focused modules?**
  _Cohesion score 0.11076923076923077 - nodes in this community are weakly interconnected._
- **Should `il` be split into smaller, more focused modules?**
  _Cohesion score 0.08067226890756303 - nodes in this community are weakly interconnected._