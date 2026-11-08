// TradingView's chart keyboard shortcuts, bound to a ChartController (kb/API.md §Shortcuts).
// Source of the keys: TradingView's own list (charting-library-docs, "Keyboard shortcuts") plus
// its Bar Replay keys. One keydown listener (capture phase) acts on whichever chart the host
// says is active; keys typed into inputs are left alone.
//
//   attachShortcuts({ chart: () => manager.activeChart, scope: gridEl, actions: { replayToggle } })
//
// Chart actions are built in. Host actions (replay, indicators, symbol search…) only bind when
// the host passes a handler; an unbound key is never swallowed. "Mod" = Ctrl, or ⌘ on a Mac.

import type { ChartController } from "./ChartController";
import type { DrawTool } from "./types";
import { openGoToDate } from "./ui/GoToDate";
import { injectUiCss, h } from "./ui/dom";

export type ShortcutAction =
  // chart
  | "changeInterval"
  | "scrollLeft" | "scrollRight" | "scrollFarLeft" | "scrollFarRight" | "zoomIn" | "zoomOut"
  | "resetView" | "goToDate" | "snapshot" | "logScale" | "percentScale" | "invertScale"
  // drawings
  | "drawTrendline" | "drawHline" | "drawVline" | "drawFib" | "drawRect"
  | "hideDrawings" | "deleteDrawing" | "cancelDrawing"
  | "nudgeLeft" | "nudgeRight" | "nudgeUp" | "nudgeDown"
  // host-provided
  | "replayToggle" | "replayStep" | "openIndicators" | "showShortcuts";

export interface ShortcutDef { action: ShortcutAction; keys: string[]; label: string; group: "Chart" | "Drawings" | "Replay" | "General"; }

/** TradingView's bindings. A host can pass its own list (same shape) to remap. */
export const TRADINGVIEW_SHORTCUTS: ShortcutDef[] = [
  // typed, not a single combo: a digit (or ",") opens the box; see parseInterval
  { group: "Chart", action: "changeInterval", keys: ["1…9", ","], label: "Change interval: type 5, 15m, 1h, 30s, 1d… (unit applies, Enter = minutes)" },
  { group: "Chart", action: "scrollLeft", keys: ["Left"], label: "Move chart 1 bar to the left" },
  { group: "Chart", action: "scrollRight", keys: ["Right"], label: "Move chart 1 bar to the right" },
  { group: "Chart", action: "scrollFarLeft", keys: ["Mod+Left"], label: "Move further to the left" },
  { group: "Chart", action: "scrollFarRight", keys: ["Mod+Right"], label: "Move further to the right" },
  { group: "Chart", action: "zoomIn", keys: ["Mod+Up"], label: "Zoom in" },
  { group: "Chart", action: "zoomOut", keys: ["Mod+Down"], label: "Zoom out" },
  { group: "Chart", action: "resetView", keys: ["Alt+R"], label: "Reset chart" },
  { group: "Chart", action: "goToDate", keys: ["Alt+G"], label: "Go to date" },
  { group: "Chart", action: "snapshot", keys: ["Alt+S"], label: "Save chart image" },
  { group: "Chart", action: "logScale", keys: ["Alt+L"], label: "Logarithmic scale on / off" },
  { group: "Chart", action: "percentScale", keys: ["Alt+P"], label: "Percent scale on / off" },
  { group: "Chart", action: "invertScale", keys: ["Alt+I"], label: "Invert scale" },
  { group: "Drawings", action: "drawTrendline", keys: ["Alt+T"], label: "Trend line" },
  { group: "Drawings", action: "drawHline", keys: ["Alt+H"], label: "Horizontal line" },
  { group: "Drawings", action: "drawVline", keys: ["Alt+V"], label: "Vertical line" },
  { group: "Drawings", action: "drawFib", keys: ["Alt+F"], label: "Fib retracement" },
  { group: "Drawings", action: "drawRect", keys: ["Alt+Shift+R"], label: "Rectangle" },
  { group: "Drawings", action: "hideDrawings", keys: ["Mod+Alt+H"], label: "Hide / show all drawings" },
  { group: "Drawings", action: "deleteDrawing", keys: ["Delete", "Backspace"], label: "Remove selected drawing" },
  { group: "Drawings", action: "cancelDrawing", keys: ["Escape"], label: "Cancel drawing" },
  { group: "Drawings", action: "nudgeLeft", keys: ["Left"], label: "Move selected drawing left" },
  { group: "Drawings", action: "nudgeRight", keys: ["Right"], label: "Move selected drawing right" },
  { group: "Drawings", action: "nudgeUp", keys: ["Up"], label: "Move selected drawing up" },
  { group: "Drawings", action: "nudgeDown", keys: ["Down"], label: "Move selected drawing down" },
  { group: "Replay", action: "replayToggle", keys: ["Shift+Down"], label: "Play / pause" },
  { group: "Replay", action: "replayStep", keys: ["Shift+Right"], label: "Step forward" },
  { group: "General", action: "openIndicators", keys: ["/"], label: "Indicators" },
  { group: "General", action: "showShortcuts", keys: ["Shift+/"], label: "Keyboard shortcuts" },
];

const DRAW: Partial<Record<ShortcutAction, DrawTool>> = {
  drawTrendline: "trendline", drawHline: "hline", drawVline: "vline", drawFib: "fib", drawRect: "rect",
};
const FAR_BARS = 20;     // Mod+←/→
const ZOOM_STEP = 1.25;  // Mod+↑/↓

/** The combo a key event spells, e.g. "Mod+Alt+H", "Shift+Right", "/". Letters and digits come
 *  from `code`, so Alt/Option (which changes `key` on a Mac) still reads as the letter. */
export function comboOf(e: KeyboardEvent): string {
  const c = e.code;
  let k: string;
  if (/^Key[A-Z]$/.test(c)) k = c.slice(3);
  else if (/^Digit\d$/.test(c)) k = c.slice(5);
  else if (c.startsWith("Arrow")) k = c.slice(5);
  else if (c === "Slash" || c === "NumpadDivide") k = "/";
  else k = e.key;
  const mods = [e.ctrlKey || e.metaKey ? "Mod" : "", e.altKey ? "Alt" : "", e.shiftKey ? "Shift" : ""].filter(Boolean);
  return [...mods, k].join("+");
}

/** "Mod+Alt+H" → "Ctrl + Alt + H" (or "⌘ + ⌥ + H" on a Mac), for help screens. */
export function formatKeys(keys: string, mac = isMac()): string {
  const name: Record<string, string> = mac
    ? { Mod: "⌘", Alt: "⌥", Shift: "⇧", Left: "←", Right: "→", Up: "↑", Down: "↓", Escape: "Esc" }
    : { Mod: "Ctrl", Left: "←", Right: "→", Up: "↑", Down: "↓", Escape: "Esc" };
  return keys.split("+").map((p) => name[p] ?? p).join(" + ");
}
function isMac(): boolean { return typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform); }

/** What was typed in the interval box → a TickLine period: "5" → "5m", "60m" → "1h", "1H" → "1h",
 *  "30s", "1d", "1w". Null when it isn't one (empty, zero, a unit with no number). */
export function parseInterval(text: string): string | null {
  const m = /^(\d+)([smhdw]?)$/i.exec(text.trim());
  if (!m) return null;
  let n = Number(m[1]);
  let unit = (m[2] || "m").toLowerCase();
  if (!(n > 0)) return null;
  if (unit === "s" && n % 60 === 0) { n /= 60; unit = "m"; }
  if (unit === "m" && n % 60 === 0) { n /= 60; unit = "h"; }
  return `${n}${unit}`;
}

function editable(t: EventTarget | null): boolean {
  const el = t as HTMLElement | null;
  if (!el?.tagName) return false;
  return el.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName);
}

export interface ShortcutOptions {
  /** The chart the keys act on (e.g. () => manager.activeChart). */
  chart: () => ChartController | null | undefined;
  /** Only act while the pointer is over this element or the last click landed inside it
   *  (so arrow keys still scroll the page elsewhere). Default: always. */
  scope?: HTMLElement;
  /** Host actions, and overrides of the built-in ones. Return false to leave the key alone. */
  actions?: Partial<Record<ShortcutAction, () => boolean | void>>;
  /** Replace the bindings (default TRADINGVIEW_SHORTCUTS). */
  keymap?: ShortcutDef[];
  /** Theme of the built-in dialogs (go to date, interval box). */
  theme?: "dark" | "light";
  /** Apply a typed interval (default: chart.setPeriod). Hosts with a ChartManager pass
   *  `(p, c) => mgr.setPeriod(c, p)` so interval sync applies. Return false to refuse it
   *  (e.g. a chart locked to its timeframe); the box then says so. */
  onInterval?: (period: string, chart: ChartController) => boolean | void | Promise<unknown>;
  /** Intervals the screen offers; anything else typed is refused. Default: any. */
  intervals?: string[];
}
export interface ShortcutHandle { dispose(): void; }

/** Listen for the keymap on `window` and run each key's action on the active chart. */
export function attachShortcuts(opts: ShortcutOptions): ShortcutHandle {
  const keymap = opts.keymap ?? TRADINGVIEW_SHORTCUTS;
  let hovering = false;
  let clickedIn = !opts.scope;
  const onDown = (e: PointerEvent) => { closeIvl(); if (opts.scope) clickedIn = opts.scope.contains(e.target as Node); };

  // ---- interval typing (TradingView): a digit or "," opens a box on the chart; a unit letter
  // (s m h d w) applies at once, Enter applies a bare number as minutes, Esc / a click drops it
  const typing = keymap.some((d) => d.action === "changeInterval");
  let ivl: { text: string; chart: ChartController; el: HTMLElement; timer: number } | null = null;
  function closeIvl(): void {
    if (!ivl) return;
    clearTimeout(ivl.timer);
    ivl.el.remove();
    ivl = null;
  }
  const showIvl = (chart: ChartController, text: string, err?: string) => {
    injectUiCss();
    if (!ivl || ivl.chart !== chart) {
      closeIvl();
      const el = h("div", { class: `tl-ui tl-ivl${opts.theme === "light" ? " tl-light" : ""}`, role: "status", "aria-label": "Change interval" });
      chart.element.append(el);
      ivl = { text, chart, el, timer: 0 };
    }
    ivl.text = text;
    ivl.el.classList.toggle("tl-err", !!err);
    ivl.el.replaceChildren(h("div", { class: "tl-ivl-val" }, text || "…"), h("div", { class: "tl-ivl-hint" }, err ?? "s · m · h · d · w, or Enter for minutes"));
    clearTimeout(ivl.timer);
    ivl.timer = window.setTimeout(closeIvl, err ? 1500 : 4000); // a forgotten box goes away
  };
  const applyIvl = (chart: ChartController, text: string) => {
    const p = parseInterval(text);
    if (!p) { showIvl(chart, text, "not an interval"); return; }
    if (opts.intervals && !opts.intervals.includes(p)) { showIvl(chart, p, `${p} isn't offered here`); return; }
    const r = opts.onInterval ? opts.onInterval(p, chart) : void chart.setPeriod(p);
    if (r === false) { showIvl(chart, p, `${p} can't be set on this chart`); return; }
    closeIvl();
  };
  /** A key for the interval box (or a digit / "," that opens it). True when it used the key. */
  const intervalKey = (e: KeyboardEvent, chart: ChartController): boolean => {
    if (!typing || e.ctrlKey || e.metaKey || e.altKey) return false;
    const k = e.key;
    if (!ivl) {
      if (/^[1-9]$/.test(k)) { showIvl(chart, k); return true; }
      if (k === ",") { showIvl(chart, ""); return true; }
      return false;
    }
    const box = ivl;
    if (/^\d$/.test(k)) { if (box.text.length < 4) showIvl(box.chart, box.text + k); return true; }
    if (/^[smhdw]$/i.test(k) && box.text) { applyIvl(box.chart, box.text + k); return true; }
    if (k === "Enter") { applyIvl(box.chart, box.text); return true; }
    if (k === "Backspace") { if (box.text.length > 1) showIvl(box.chart, box.text.slice(0, -1)); else closeIvl(); return true; }
    if (k === "Escape") { closeIvl(); return true; }
    closeIvl();   // any other key drops the box, then works as usual
    return false;
  };
  const onEnter = () => { hovering = true; };
  const onLeave = () => { hovering = false; };

  /** Built-in actions; each returns whether it did something (else the key passes through). */
  const builtin = (a: ShortcutAction, c: ChartController): boolean => {
    const sel = c.selectedDrawing;
    const tool = DRAW[a];
    if (tool) { c.cancelDrawing(); c.draw(tool); return true; }
    switch (a) {
      case "scrollLeft": c.scrollBars(1); return true;
      case "scrollRight": c.scrollBars(-1); return true;
      case "scrollFarLeft": c.scrollBars(FAR_BARS); return true;
      case "scrollFarRight": c.scrollBars(-FAR_BARS); return true;
      case "zoomIn": c.zoom(ZOOM_STEP); return true;
      case "zoomOut": c.zoom(1 / ZOOM_STEP); return true;
      case "resetView": c.resetView(); return true;
      case "goToDate": openGoToDate(c, { theme: opts.theme }); return true;
      case "snapshot": saveImage(c); return true;
      case "logScale": c.setPriceScale({ log: !c.getPriceScale().log }); return true;
      case "percentScale": c.setPriceScale({ percent: !c.getPriceScale().percent }); return true;
      case "invertScale": c.setPriceScale({ invert: !c.getPriceScale().invert }); return true;
      case "hideDrawings": c.setDrawingsHidden(!c.drawingsAreHidden); return true;
      case "deleteDrawing": if (!sel) return false; c.removeDrawing(sel); return true;
      case "cancelDrawing": return c.cancelDrawing();
      case "nudgeLeft": if (!sel) return false; c.nudgeDrawing(sel, -1, 0); return true;
      case "nudgeRight": if (!sel) return false; c.nudgeDrawing(sel, 1, 0); return true;
      case "nudgeUp": case "nudgeDown": {
        if (!sel) return false;
        const step = priceStep(c);
        c.nudgeDrawing(sel, 0, a === "nudgeUp" ? step : -step);
        return true;
      }
      default: return false;
    }
  };

  const onKey = (e: KeyboardEvent) => {
    if (e.defaultPrevented || editable(e.target) || !(hovering || clickedIn)) return;
    if (e.repeat && !e.code.startsWith("Arrow")) return; // held arrows keep scrolling; nothing else repeats
    if (document.querySelector(".tl-modal")) return; // a TickLine dialog owns the keys
    const chart = opts.chart();
    if (!chart) return;
    if (intervalKey(e, chart)) { e.preventDefault(); e.stopPropagation(); return; }
    const combo = comboOf(e);
    // several actions can share a key (← scrolls, or moves the selected drawing): the first
    // that acts wins, and selection-bound ones are listed so they're tried first
    const hits = keymap.filter((d) => d.keys.includes(combo)).sort((a, b) => Number(b.action.startsWith("nudge")) - Number(a.action.startsWith("nudge")));
    for (const d of hits) {
      const host = opts.actions?.[d.action];
      const done = host ? host() !== false : builtin(d.action, chart);
      if (done) { e.preventDefault(); e.stopPropagation(); return; } // stop KLineChart's own Shift+arrow keys too
    }
  };

  window.addEventListener("keydown", onKey, true);
  window.addEventListener("pointerdown", onDown, true);
  opts.scope?.addEventListener("pointerenter", onEnter);
  opts.scope?.addEventListener("pointerleave", onLeave);
  return {
    dispose() {
      closeIvl();
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("pointerdown", onDown, true);
      opts.scope?.removeEventListener("pointerenter", onEnter);
      opts.scope?.removeEventListener("pointerleave", onLeave);
    },
  };
}

/** One tick of the visible price range, so ↑/↓ nudges stay a small, even step. */
function priceStep(c: ChartController): number {
  const list = c.raw.getDataList();
  const r = c.raw.getVisibleRange();
  let hi = -Infinity, lo = Infinity;
  for (let i = Math.max(0, r.from); i < Math.min(list.length, r.to); i++) { hi = Math.max(hi, list[i].high); lo = Math.min(lo, list[i].low); }
  return Number.isFinite(hi - lo) && hi > lo ? (hi - lo) / 100 : 1;
}

function saveImage(c: ChartController): void {
  const a = document.createElement("a");
  a.href = c.snapshot();
  a.download = `${c.symbolId || "chart"}_${c.periodId}_${new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")}.png`;
  a.click();
}
