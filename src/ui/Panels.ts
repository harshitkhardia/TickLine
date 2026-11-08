// Object tree and Data window — the TradingView side panels. The panel is shared by the
// layout; its CONTENT is the active chart's (ChartManager.activeChart), so clicking another
// chart in a 2×2 grid switches what both panels show.
//
//   Object tree  — the chart's series, indicators / studies, drawings and trade groups, each
//                  with eye / settings / remove.
//   Data window  — the bar under the crosshair (or the newest / fallback bar): OHLCV, then
//                  every object's values at that bar.

import type { ChartManager } from "../ChartManager";
import type { ChartController } from "../ChartController";
import type { ChartObject, Unsubscribe } from "../types";
import { injectUiCss, h, iconBtn, ICONS, fmtValue } from "./dom";
import { openSettings } from "./SettingsDialog";
import { openDrawingSettings } from "./DrawingSettings";
import { objectMenuItems, openMenu } from "./ContextMenu";
import { periodToMs } from "../session";

export interface PanelOptions {
  theme?: "dark" | "light";
  /** Gear action (default: TickLine's settings dialog). */
  onSettings?: (chart: ChartController, id: string) => void;
  /** Data window bar when the pointer is off the chart (e.g. a replay cursor). */
  fallbackTs?: () => number | null;
}
export interface PanelHandle { refresh(): void; dispose(): void; }

let cssDone = false;
function panelCss(): void {
  injectUiCss();
  if (cssDone) return;
  cssDone = true;
  const s = document.createElement("style");
  s.textContent = `
.tl-panel{display:flex;flex-direction:column;min-height:0;height:100%;background:var(--tl-panel-bg,transparent)}
.tl-panel-tabs{display:flex;gap:4px;padding:6px;border-bottom:1px solid var(--_bd)}
.tl-ui .tl-panel-tab{flex:1;padding:5px 8px;border-radius:6px;color:var(--_mut)}
.tl-ui .tl-panel-tab[aria-selected=true]{background:var(--_hov);color:var(--_fg);font-weight:600}
.tl-panel-body{flex:1;min-height:0;overflow:auto}
.tl-tree-head,.tl-dw-head{padding:8px 10px;color:var(--_mut);font-size:11px;border-bottom:1px solid var(--_bd)}
.tl-tree-row{display:flex;align-items:center;gap:8px;padding:5px 10px;cursor:default}
.tl-tree-row:hover{background:var(--_hov)}
.tl-tree-row .tl-ico{display:inline-flex;color:var(--_mut)}.tl-tree-row .tl-ico svg{width:15px;height:15px}
.tl-tree-name{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.tl-tree-row.tl-off .tl-tree-name{opacity:.45}
.tl-tree-btns{display:inline-flex;gap:1px;visibility:hidden}
.tl-tree-row:hover .tl-tree-btns,.tl-tree-row.tl-off .tl-tree-btns{visibility:visible}
.tl-tree-main .tl-tree-name{font-weight:600}
.tl-tree-cnt{color:var(--_mut);font-size:11px}
.tl-empty{padding:16px 10px;color:var(--_mut)}
.tl-dw-sec{padding:6px 10px;border-bottom:1px solid var(--_bd)}
.tl-dw-title{font-weight:600;margin-bottom:3px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.tl-dw-row{display:flex;justify-content:space-between;gap:12px;padding:1px 0;font-variant-numeric:tabular-nums}
.tl-dw-row span:first-child{color:var(--_mut)}
.tl-dw-off{opacity:.45}
`;
  document.head.appendChild(s);
}

const KIND_ICON: Record<ChartObject["kind"], string> = {
  indicator: ICONS.lines, study: ICONS.lines, series: ICONS.lines, drawing: ICONS.drawing, annotations: ICONS.trades,
};

/** Follow the manager's active chart: `render` runs now, on activeChange and on every
 *  given event of the active chart (coalesced per animation frame). */
function followActive(manager: ChartManager, events: ("objectsChange" | "crosshairMove" | "barsChange")[], render: () => void, onCross?: (ts: number) => void): Unsubscribe {
  let raf = 0;
  const schedule = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(render); };
  const offs: Unsubscribe[] = [manager.on("activeChange", schedule), manager.on("change", schedule)];
  for (const ev of events) {
    offs.push(ev === "crosshairMove"
      ? manager.onActive("crosshairMove", (e) => { onCross?.(e.ts); schedule(); })
      : manager.onActive(ev, schedule));
  }
  render();
  return () => { cancelAnimationFrame(raf); offs.forEach((o) => o()); };
}

/** The active chart's objects, each with eye / settings / remove. */
export function mountObjectTree(el: HTMLElement, manager: ChartManager, opts: PanelOptions = {}): PanelHandle {
  panelCss();
  const root = h("div", { class: `tl-ui tl-panel${opts.theme === "light" ? " tl-light" : ""}` });
  const body = h("div", { class: "tl-panel-body", role: "tree" });
  root.append(body);
  el.append(root);
  const settings = (c: ChartController, id: string) => (opts.onSettings ?? ((ch, i) =>
    ch.getDrawing(i) ? openDrawingSettings(ch, i, { theme: opts.theme }) : openSettings(ch, i, { theme: opts.theme })))(c, id);

  function render(): void {
    body.textContent = "";
    const chart = manager.activeChart;
    if (!chart) { body.append(h("div", { class: "tl-empty" }, "No chart selected.")); return; }
    const main = h("div", { class: "tl-tree-row tl-tree-main", role: "treeitem" },
      icon(ICONS.candles), h("span", { class: "tl-tree-name" }, `${chart.symbolId} · ${chart.periodId}`));
    body.append(main);
    for (const o of chart.getObjects()) body.append(row(chart, o));
  }
  function icon(svg: string): HTMLElement { const s = h("span", { class: "tl-ico", "aria-hidden": "true" }); s.innerHTML = svg; return s; }
  function row(chart: ChartController, o: ChartObject): HTMLElement {
    const visible = o.visible;
    const name = o.kind === "indicator" || o.kind === "study" ? chart.objectTitle(o.id) : o.name;
    const r = h("div", { class: `tl-tree-row${visible ? "" : " tl-off"}`, role: "treeitem", title: name },
      icon(KIND_ICON[o.kind]), h("span", { class: "tl-tree-name" }, name));
    if (o.kind === "annotations") r.append(h("span", { class: "tl-tree-cnt" }, String(o.count)));
    if (o.kind === "study" && o.status !== "ready") r.append(h("span", { class: "tl-tree-cnt", title: o.error ?? "" }, o.status === "error" ? "⚠" : "…"));
    const btns = h("span", { class: "tl-tree-btns" });
    btns.append(iconBtn(visible ? ICONS.eye : ICONS.eyeOff, visible ? "Hide" : "Show", () => chart.setObjectVisible(o.id, !visible)));
    if (o.kind === "indicator" || o.kind === "study" || o.kind === "drawing") btns.append(iconBtn(ICONS.gear, "Settings", () => settings(chart, o.id)));
    if (o.kind !== "annotations") btns.append(iconBtn(ICONS.trash, "Remove", () => chart.removeObject(o.id), "tl-danger"));
    r.append(btns);
    if (o.kind === "indicator" || o.kind === "study" || o.kind === "drawing") r.addEventListener("dblclick", () => settings(chart, o.id));
    r.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      openMenu(objectMenuItems(chart, o.id, { theme: opts.theme, onSettings: settings }), e.clientX, e.clientY, { theme: opts.theme });
    });
    return r;
  }

  const off = followActive(manager, ["objectsChange"], render);
  return { refresh: render, dispose: () => { off(); root.remove(); } };
}

/** OHLCV and every object's values at the bar under the active chart's crosshair. */
export function mountDataWindow(el: HTMLElement, manager: ChartManager, opts: PanelOptions = {}): PanelHandle {
  panelCss();
  const root = h("div", { class: `tl-ui tl-panel${opts.theme === "light" ? " tl-light" : ""}` });
  const body = h("div", { class: "tl-panel-body" });
  root.append(body);
  el.append(root);
  let hover: number | null = null;
  // TradingView's rows: Date "Fri 15 May 2026", Time "11:49" (intraday only)
  let fmtFor: { tz: string; date: Intl.DateTimeFormat; time: Intl.DateTimeFormat } | null = null;
  const fmts = (chart: ChartController) => {
    const tz = chart.options.timezone ?? "UTC";
    if (fmtFor?.tz !== tz) fmtFor = {
      tz,
      date: new Intl.DateTimeFormat("en-GB", { timeZone: tz, weekday: "short", day: "2-digit", month: "short", year: "numeric" }),
      time: new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit", hour12: false }),
    };
    return fmtFor;
  };
  const intraday = (period: string) => { try { return periodToMs(period) < 86_400_000; } catch { return true; } };
  const num = (v: number, p: number) => v.toLocaleString("en-IN", { minimumFractionDigits: p, maximumFractionDigits: p });

  function render(): void {
    body.textContent = "";
    const chart = manager.activeChart;
    if (!chart) { body.append(h("div", { class: "tl-empty" }, "No chart selected.")); return; }
    const v = chart.valuesAt(hover ?? opts.fallbackTs?.() ?? null);
    body.append(h("div", { class: "tl-dw-head" }, `${chart.symbolId} · ${chart.periodId}`));
    if (!v.bar) { body.append(h("div", { class: "tl-empty" }, "No data.")); return; }
    const p = chart.options.precision ?? 2;
    const b = v.bar;
    const chg = b.close - b.open;
    // values in the candle's own colour, as TradingView does
    const bar = (chart.raw.getStyles() as { candle?: { bar?: { upColor?: string; downColor?: string } } }).candle?.bar;
    const tone = chg >= 0 ? bar?.upColor ?? "#22ab94" : bar?.downColor ?? "#f23645";
    const f = fmts(chart);
    const rows: (string | undefined)[][] = [["Date", f.date.format(b.ts)]];
    if (intraday(chart.periodId)) rows.push(["Time", f.time.format(b.ts)]);
    rows.push(
      ["Open", num(b.open, p), tone], ["High", num(b.high, p), tone], ["Low", num(b.low, p), tone], ["Close", num(b.close, p), tone],
      ["Change", `${chg >= 0 ? "+" : "−"}${num(Math.abs(chg), p)} (${chg >= 0 ? "+" : "−"}${b.open ? Math.abs((chg / b.open) * 100).toFixed(2) : "0.00"}%)`, tone],
      ["Vol", b.volume ? b.volume.toLocaleString("en-IN") : "∅"],
    );
    body.append(section(chart.symbolId, rows));
    const vis = new Map(chart.getObjects().map((o) => [o.id, o.visible]));
    for (const o of v.objects) {
      const sec = section(o.name, o.rows.map((r) => [r.label, fmtValue(r.value, r.precision), r.color]));
      if (vis.get(o.id) === false) sec.classList.add("tl-dw-off");
      body.append(sec);
    }
  }
  function section(title: string, rows: (string | undefined)[][]): HTMLElement {
    const s = h("div", { class: "tl-dw-sec" }, h("div", { class: "tl-dw-title", title }, title));
    for (const [k, val, color] of rows) {
      const vEl = h("span", {}, val ?? "");
      if (color) vEl.style.color = color;
      s.append(h("div", { class: "tl-dw-row" }, h("span", {}, k ?? ""), vEl));
    }
    return s;
  }

  const off = followActive(manager, ["objectsChange", "crosshairMove", "barsChange"], render, (ts) => { hover = ts || null; });
  const offActive = manager.on("activeChange", () => { hover = null; });
  return { refresh: render, dispose: () => { off(); offActive(); root.remove(); } };
}

/** Object tree + Data window behind two tabs (the TradingView right panel). */
export function mountSidePanel(el: HTMLElement, manager: ChartManager, opts: PanelOptions & { tab?: "objects" | "data" } = {}): PanelHandle & { setTab(t: "objects" | "data"): void } {
  panelCss();
  const root = h("div", { class: `tl-ui tl-panel${opts.theme === "light" ? " tl-light" : ""}` });
  const tabs = h("div", { class: "tl-panel-tabs", role: "tablist" });
  const host = h("div", { class: "tl-panel-body" });
  root.append(tabs, host);
  el.append(root);
  let tab = opts.tab ?? "objects";
  let inner: PanelHandle | null = null;
  const btns = (["objects", "data"] as const).map((t) => {
    const b = h("button", { type: "button", class: "tl-panel-tab", role: "tab" }, t === "objects" ? "Object tree" : "Data window");
    b.onclick = () => setTab(t);
    tabs.append(b);
    return [t, b] as const;
  });
  function setTab(t: "objects" | "data"): void {
    tab = t;
    for (const [k, b] of btns) b.setAttribute("aria-selected", String(k === t));
    inner?.dispose();
    host.textContent = "";
    inner = t === "objects" ? mountObjectTree(host, manager, opts) : mountDataWindow(host, manager, opts);
  }
  setTab(tab);
  return {
    setTab,
    refresh: () => inner?.refresh(),
    dispose: () => { inner?.dispose(); root.remove(); },
  };
}
