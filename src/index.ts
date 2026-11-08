// TickLine — public entry (framework-neutral core).
// React wrapper is a separate entry: `tickline/react`.

import { registerBuiltinOverlays } from "./overlays";
// Register custom overlay tools (rect, ...) that v9 lacks. Side-effect at import.
registerBuiltinOverlays();

export { createChart, ChartController } from "./ChartController";
export { BarBuilder } from "./BarBuilder";
export { SyncController } from "./SyncController";
export { SessionClock, periodToMs } from "./session";
export { MultiPeriodAggregator } from "./aggregation";
export { createSharedDatafeed } from "./SharedDatafeed";
export { ChartManager } from "./ChartManager";
export { LAYOUTS, layoutGridStyle, layoutCellArea } from "./layouts";
export { StaticDatafeed, barsFromColumns } from "./StaticDatafeed";
export { ReplayDatafeed, attachReplay } from "./ReplayDatafeed";
export { ReplayController, attachReplayToManager } from "./ReplayController";
export { BacktestView } from "./BacktestView";
export { THEMES } from "./theme";
export { attachLegend } from "./ui/Legend";
export { openSettings } from "./ui/SettingsDialog";
export { openDrawingSettings } from "./ui/DrawingSettings";
export { attachDrawingToolbar } from "./ui/DrawingToolbar";
export { TOOL_DEFS, TOOL_GROUPS, toolDef, resolveStyle, FIB_LEVELS } from "./drawings";
export { mountObjectTree, mountDataWindow, mountSidePanel } from "./ui/Panels";
export { openGoToDate } from "./ui/GoToDate";
export { attachContextMenu, openMenu, objectMenuItems, chartMenuItems } from "./ui/ContextMenu";
export { attachShortcuts, TRADINGVIEW_SHORTCUTS, comboOf, formatKeys, parseInterval } from "./shortcuts";

export type { SyncBinder, SettingsPatch, RestoreOptions } from "./ChartController";
export type { BarColumns } from "./StaticDatafeed";
export type { ReplayOptions } from "./ReplayDatafeed";
export type { ReplayControllerOptions, ReplayControllerState } from "./ReplayController";
export type { BacktestViewOptions, BacktestAnnotations } from "./BacktestView";
export type { Datafeed, SeriesSource, StudyProvider, Storage, ChartOptions, HistoryLimits } from "./adapters";
export type { Tick, BarBuilderOptions } from "./BarBuilder";
export type { SharedDatafeedOptions } from "./SharedDatafeed";
export type { ChartManagerOptions, LayoutState, ChartManagerEvents } from "./ChartManager";
export type { LayoutTemplate } from "./layouts";
export type { LegendOptions, LegendHandle } from "./ui/Legend";
export type { SettingsDialogOptions, SettingsDialogHandle } from "./ui/SettingsDialog";
export type { DrawingSettingsOptions, DrawingSettingsHandle, DrawingTab } from "./ui/DrawingSettings";
export type { DrawingToolbarOptions, DrawingToolbarHandle } from "./ui/DrawingToolbar";
export type { DrawingStyle, ToolDef, ToolGroup, LineDef, TextDef, FibLevel, LineStyleName } from "./drawings";
export type { PanelOptions, PanelHandle } from "./ui/Panels";
export type { GoToDateOptions } from "./ui/GoToDate";
export type { MenuItem, ContextMenuOptions } from "./ui/ContextMenu";
export type { ShortcutAction, ShortcutDef, ShortcutOptions, ShortcutHandle } from "./shortcuts";
export type * from "./types";
