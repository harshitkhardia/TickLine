// ChartLegend — the TradingView-style legend on a chart: one row per indicator / study /
// series at the top of its pane, "<name> <inputs>  <values at the crosshair>", and on hover
// eye (hide / show), gear (settings) and trash (remove). A hidden object keeps its row,
// dimmed, so it can be shown again. Replaces v9's own indicator tooltips on this chart.

import type { ChartController } from "../ChartController";
import type { ChartObject, ChartValues, Unsubscribe } from "../types";
import { injectUiCss, h, iconBtn, ICONS, fmtValue } from "./dom";
import { openSettings } from "./SettingsDialog";
import { objectMenuItems, openMenu } from "./ContextMenu";

export interface LegendOptions {
  /** Called by the gear / a click on the name. Default: TickLine's settings dialog. */
  onSettings?: (id: string) => void;
  /** First row "SYMBOL · period  O H L C ±chg" (TradingView). Default true; it replaces v9's
   *  candle tooltip. Turn it off when the host shows OHLC itself. */
  ohlc?: boolean;
  /** Gap above the first main-pane row, px. Default 4. */
  top?: number;
  /** "light" switches the fallback palette; colours otherwise follow the --tl-* variables. */
  theme?: "dark" | "light";
  /** Value under the crosshair when the pointer is off the chart (e.g. a replay cursor). */
  fallbackTs?: () => number | null;
}

export interface LegendHandle {
  /** Re-read objects / values (e.g. after the host changed a fallback time). */
  refresh(): void;
  dispose(): void;
}

type Row = { el: HTMLDivElement; vals: HTMLSpanElement; id: string };

export function attachLegend(chart: ChartController, opts: LegendOptions = {}): LegendHandle {
  injectUiCss();
  const host = chart.element;
  if (getComputedStyle(host).position === "static") host.style.position = "relative";
  const root = h("div", { class: `tl-ui tl-legend${opts.theme === "light" ? " tl-light" : ""}` });
  host.append(root);
  const ohlc = opts.ohlc ?? true;
  // v9's own tooltips would duplicate the rows; remember the host's rules to put back on dispose
  const st = chart.raw.getStyles() as { indicator?: { tooltip?: { showRule?: string } }; candle?: { tooltip?: { showRule?: string } } };
  const before = { indicator: st.indicator?.tooltip?.showRule ?? "always", candle: st.candle?.tooltip?.showRule ?? "always" };
  chart.raw.setStyles({ indicator: { tooltip: { showRule: "none" } }, ...(ohlc ? { candle: { tooltip: { showRule: "none" } } } : {}) } as never);
  const ohlcRow = h("div", { class: "tl-lg-row tl-lg-ohlc" });

  let rows: Row[] = [];
  let collapsed = false;
  let hoverTs: number | null = null;
  let raf = 0;
  const settings = opts.onSettings ?? ((id: string) => openSettings(chart, id, { theme: opts.theme }));

  const legendObjects = (): ChartObject[] =>
    chart.getObjects().filter((o) => o.kind === "indicator" || o.kind === "study" || o.kind === "series");

  function build(): void {
    root.textContent = "";
    rows = [];
    const panes = new Map<string, ChartObject[]>();
    for (const o of legendObjects()) {
      const p = (o as { paneId: string }).paneId;
      (panes.get(p) ?? panes.set(p, []).get(p)!).push(o);
    }
    if (!panes.has("main") && (panes.size || ohlc)) panes.set("main", []);
    const order = ["main", ...[...panes.keys()].filter((p) => p !== "main")];
    for (const paneId of order) {
      const list = panes.get(paneId) ?? [];
      const box = h("div", { class: "tl-lg-pane" });
      box.dataset.pane = paneId;
      const shown = paneId === "main" && collapsed ? [] : list;
      if (paneId === "main" && ohlc) box.append(ohlcRow);
      for (const o of shown) box.append(row(o));
      if (paneId === "main" && list.length) {
        const t = iconBtn(collapsed ? ICONS.chevDown : ICONS.chevUp, collapsed ? "Show indicators" : "Hide indicator legend",
          () => { collapsed = !collapsed; build(); }, "tl-lg-toggle");
        box.append(t);
      }
      root.append(box);
    }
    place();
    values();
  }

  function row(o: ChartObject): HTMLDivElement {
    const visible = "visible" in o ? o.visible : true;
    const el = h("div", { class: `tl-lg-row${visible ? "" : " tl-off"}` });
    const name = h("span", { class: "tl-lg-name", title: "Settings" }, chart.objectTitle(o.id));
    const configurable = o.kind !== "series";
    if (configurable) name.addEventListener("click", () => settings(o.id));
    name.addEventListener("pointerdown", (e) => e.stopPropagation());
    const vals = h("span", { class: "tl-lg-vals" });
    el.append(name);
    if (o.kind === "study" && o.status !== "ready") {
      el.append(h("span", { class: `tl-lg-status${o.status === "error" ? " tl-err" : ""}`, title: o.error ?? "" },
        o.status === "error" ? "⚠ error" : "…"));
    }
    el.append(vals);
    const btns = h("span", { class: "tl-lg-btns" });
    btns.append(iconBtn(visible ? ICONS.eye : ICONS.eyeOff, visible ? "Hide" : "Show",
      () => chart.setObjectVisible(o.id, !visible), "tl-eye"));
    if (configurable) btns.append(iconBtn(ICONS.gear, "Settings", () => settings(o.id)));
    btns.append(iconBtn(ICONS.trash, "Remove", () => chart.removeObject(o.id), "tl-danger"));
    el.append(btns);
    // right-click: the object's menu (settings, hide, remove), as on TradingView's legend
    el.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      e.stopPropagation();
      openMenu(objectMenuItems(chart, o.id, { theme: opts.theme, onSettings: (_c, id) => settings(id) }), e.clientX, e.clientY, { theme: opts.theme });
    });
    rows.push({ el, vals, id: o.id });
    return el;
  }

  /** Put each pane's rows at the top of that pane. */
  function place(): void {
    for (const box of root.children) {
      const el = box as HTMLElement;
      const b = chart.paneBounds(el.dataset.pane ?? "main");
      el.style.top = `${(b?.top ?? 0) + (el.dataset.pane === "main" ? opts.top ?? 4 : 2)}px`;
    }
  }

  function values(): void {
    const v: ChartValues = chart.valuesAt(hoverTs ?? opts.fallbackTs?.() ?? null);
    if (ohlc) paintOhlc(v);
    for (const r of rows) {
      const obj = v.objects.find((o) => o.id === r.id);
      r.vals.textContent = "";
      for (const x of obj?.rows ?? []) {
        if (x.value == null) continue;
        const s = h("span", {}, fmtValue(x.value, x.precision));
        if (x.color) s.style.color = x.color;
        r.vals.append(s);
      }
    }
  }
  function paintOhlc(v: ChartValues): void {
    ohlcRow.textContent = "";
    ohlcRow.append(h("span", { class: "tl-lg-name tl-lg-sym" }, `${chart.symbolId} · ${chart.periodId}`));
    const b = v.bar;
    if (!b) return;
    const p = chart.options.precision ?? 2;
    const bar = (chart.raw.getStyles() as { candle?: { bar?: { upColor?: string; downColor?: string } } }).candle?.bar;
    const color = b.close >= b.open ? bar?.upColor ?? "#26a69a" : bar?.downColor ?? "#ef5350";
    const vals = h("span", { class: "tl-lg-vals" });
    for (const [k, x] of [["O", b.open], ["H", b.high], ["L", b.low], ["C", b.close]] as const) {
      const s = h("span", {}, h("span", { class: "tl-muted" }, k), fmtValue(x, p));
      s.style.color = color;   // the O/H/L/C letters keep their muted colour
      vals.append(s);
    }
    const chg = b.close - b.open;
    const c = h("span", {}, `${chg >= 0 ? "+" : ""}${fmtValue(chg, p)} (${b.open ? ((chg / b.open) * 100).toFixed(2) : "0.00"}%)`);
    c.style.color = color;
    vals.append(c);
    ohlcRow.append(vals);
  }
  const schedule = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(() => { place(); values(); }); };

  const offs: Unsubscribe[] = [
    chart.on("objectsChange", build),
    chart.on("crosshairMove", (e) => { hoverTs = e.ts || null; schedule(); }),
    chart.on("barsChange", schedule),   // load / symbol change / live or replay bar: values off the crosshair move
  ];
  const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(schedule) : null;
  ro?.observe(host);
  build();

  return {
    refresh: () => { build(); },
    dispose: () => {
      cancelAnimationFrame(raf);
      offs.forEach((o) => o());
      ro?.disconnect();
      root.remove();
      try {
        chart.raw.setStyles({ indicator: { tooltip: { showRule: before.indicator } }, ...(ohlc ? { candle: { tooltip: { showRule: before.candle } } } : {}) } as never);
      } catch { /* disposed */ }
    },
  };
}
