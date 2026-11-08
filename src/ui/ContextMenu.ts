// Context menus — TradingView's right-click menus.
//
//   attachContextMenu(chart)  right-click on the chart: on a drawing → that drawing's menu;
//                             anywhere else → the chart menu (reset view, copy price, lock / hide /
//                             remove all drawings, remove all indicators, object tree…).
//   objectMenuItems(chart,id) one object's menu (settings, clone, lock, hide, remove) — also used
//                             by the legend rows and the Object tree rows.
//   openMenu(items, x, y)     the menu itself (viewport px), closed by a pick, a press outside,
//                             Esc, scroll or resize. Arrow keys move, Enter picks.

import type { ChartController } from "../ChartController";
import type { ChartObject, Unsubscribe } from "../types";
import { injectUiCss, h, ICONS, fmtValue } from "./dom";
import { openSettings } from "./SettingsDialog";
import { openDrawingSettings } from "./DrawingSettings";

export type MenuItem =
  | { label: string; icon?: string; hint?: string; danger?: boolean; disabled?: boolean; onSelect: () => void }
  | "separator";

export interface ContextMenuOptions {
  theme?: "dark" | "light";
  /** Gear / "Settings…" action (default: TickLine's settings dialogs). */
  onSettings?: (chart: ChartController, id: string) => void;
  /** Adds "Object tree…" to the chart menu (the host opens its panel). */
  onObjectTree?: () => void;
  /** Extra items at the end of the chart menu (e.g. the host's "Add alert…"). */
  extraItems?: (chart: ChartController, price: number | null) => MenuItem[];
}

const svg = (d: string) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
const MENU_ICONS = {
  reset: svg('<path d="M3 12a9 9 0 1 0 3-6.7"/><path d="M3 4v5h5"/>'),
  copy: svg('<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3"/>'),
  lock: svg('<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>'),
  unlock: svg('<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 7.5-2"/>'),
  clone: svg('<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M4 16V5a1 1 0 0 1 1-1h11"/>'),
  tree: svg('<path d="M4 5h6M4 12h6M4 19h6M14 5h6M14 12h6M14 19h6"/>'),
};

let cssDone = false;
function menuCss(): void {
  injectUiCss();
  if (cssDone) return;
  cssDone = true;
  const s = document.createElement("style");
  s.textContent = `
.tl-menu{position:fixed;z-index:1100;min-width:220px;max-width:320px;padding:4px;border-radius:8px;border:1px solid var(--_bd);background:var(--_bg);box-shadow:0 12px 32px rgba(0,0,0,.4);user-select:none}
.tl-ui .tl-mi{display:flex;align-items:center;gap:10px;width:100%;padding:6px 10px;border-radius:5px;text-align:left;color:var(--_fg);white-space:nowrap}
.tl-ui .tl-mi:hover:not(:disabled),.tl-ui .tl-mi:focus-visible{background:var(--_hov);outline:none}
.tl-ui .tl-mi:disabled{opacity:.4;cursor:default}
.tl-ui .tl-mi.tl-danger{color:var(--_neg)}
.tl-mi-ico{display:inline-flex;width:16px;height:16px;flex:none;color:var(--_mut)}.tl-mi-ico svg{width:16px;height:16px}
.tl-mi.tl-danger .tl-mi-ico{color:inherit}
.tl-mi-label{flex:1;overflow:hidden;text-overflow:ellipsis}
.tl-mi-hint{color:var(--_mut);font-size:11px}
.tl-msep{height:1px;margin:4px 6px;background:var(--_bd)}
`;
  document.head.appendChild(s);
}

let current: { close: () => void } | null = null;

/** Show a menu at viewport point (x, y), kept on screen. Returns a close function. */
export function openMenu(items: MenuItem[], x: number, y: number, opts: { theme?: "dark" | "light" } = {}): () => void {
  menuCss();
  current?.close();
  const menu = h("div", { class: `tl-ui tl-menu${opts.theme === "light" ? " tl-light" : ""}`, role: "menu" });
  const buttons: HTMLButtonElement[] = [];
  for (const it of items) {
    if (it === "separator") { menu.append(h("div", { class: "tl-msep", role: "separator" })); continue; }
    const ico = h("span", { class: "tl-mi-ico", "aria-hidden": "true" });
    if (it.icon) ico.innerHTML = it.icon;
    const b = h("button", { type: "button", role: "menuitem", class: `tl-mi${it.danger ? " tl-danger" : ""}` },
      ico, h("span", { class: "tl-mi-label" }, it.label), it.hint ? h("span", { class: "tl-mi-hint" }, it.hint) : null);
    b.disabled = !!it.disabled;
    b.addEventListener("click", () => { close(); it.onSelect(); });
    buttons.push(b);
    menu.append(b);
  }
  // drop separators at either end / doubled (items that were filtered out leave them behind)
  const kids = [...menu.children];
  kids.forEach((k, i) => { if (k.classList.contains("tl-msep") && (i === 0 || i === kids.length - 1 || kids[i - 1].classList.contains("tl-msep"))) k.remove(); });
  document.body.append(menu);
  const r = menu.getBoundingClientRect();
  menu.style.left = `${Math.max(4, Math.min(x, window.innerWidth - r.width - 4))}px`;
  menu.style.top = `${Math.max(4, y + r.height > window.innerHeight - 4 ? y - r.height : y)}px`;

  const away = (e: Event) => { if (!menu.contains(e.target as Node)) close(); };
  const key = (e: KeyboardEvent) => {
    const live = buttons.filter((b) => !b.disabled);
    const at = live.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); }
    else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault(); e.stopPropagation();
      const n = live.length, down = e.key === "ArrowDown";
      if (n) live[at < 0 ? (down ? 0 : n - 1) : (at + (down ? 1 : n - 1)) % n].focus();
    }
  };
  const gone = () => close();
  // a tick later: the right-click that opened it must not close it
  const t = setTimeout(() => {
    window.addEventListener("pointerdown", away, true);
    window.addEventListener("contextmenu", away, true);
  }, 0);
  window.addEventListener("keydown", key, true);
  window.addEventListener("resize", gone);
  window.addEventListener("wheel", gone, { passive: true });
  window.addEventListener("blur", gone);
  let closed = false;
  function close(): void {
    if (closed) return;
    closed = true;
    clearTimeout(t);
    window.removeEventListener("pointerdown", away, true);
    window.removeEventListener("contextmenu", away, true);
    window.removeEventListener("keydown", key, true);
    window.removeEventListener("resize", gone);
    window.removeEventListener("wheel", gone);
    window.removeEventListener("blur", gone);
    menu.remove();
    if (current?.close === close) current = null;
  }
  current = { close };
  return close;
}

const settingsOf = (opts: ContextMenuOptions) => opts.onSettings ?? ((ch: ChartController, id: string) =>
  ch.getDrawing(id) ? openDrawingSettings(ch, id, { theme: opts.theme }) : openSettings(ch, id, { theme: opts.theme }));

/** One object's menu: Settings… · Clone · Lock (drawings) · Hide · Remove. */
export function objectMenuItems(chart: ChartController, id: string, opts: ContextMenuOptions = {}): MenuItem[] {
  const o = chart.getObjects().find((x) => x.id === id);
  if (!o) return [];
  const drawing = o.kind === "drawing" ? chart.getDrawing(id) : null;
  const configurable = o.kind === "indicator" || o.kind === "study" || o.kind === "drawing";
  const locked = !!drawing?.style.locked;
  const items: MenuItem[] = [];
  if (configurable) items.push({ label: "Settings…", icon: ICONS.gear, onSelect: () => settingsOf(opts)(chart, id) });
  if (drawing) {
    items.push({ label: "Clone", icon: MENU_ICONS.clone, onSelect: () => { chart.cloneDrawing(id); } });
    items.push({ label: locked ? "Unlock" : "Lock", icon: locked ? MENU_ICONS.unlock : MENU_ICONS.lock, onSelect: () => chart.setDrawingStyle(id, { locked: !locked }) });
  }
  items.push({ label: o.visible ? "Hide" : "Show", icon: o.visible ? ICONS.eyeOff : ICONS.eye, onSelect: () => chart.setObjectVisible(id, !o.visible) });
  if (o.kind !== "annotations") {
    items.push("separator", { label: "Remove", icon: ICONS.trash, hint: drawing ? "Del" : undefined, danger: true, onSelect: () => chart.removeObject(id) });
  }
  return items;
}

const isIndicator = (o: ChartObject) => o.kind === "indicator" || o.kind === "study";
const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/** The chart menu (right-click on empty chart). `price` = the price under the pointer. */
export function chartMenuItems(chart: ChartController, price: number | null, opts: ContextMenuOptions = {}): MenuItem[] {
  const objs = chart.getObjects();
  const drawings = objs.filter((o) => o.kind === "drawing");
  const indicators = objs.filter(isIndicator);
  const allLocked = drawings.length > 0 && drawings.every((o) => chart.getDrawing(o.id)?.style.locked);
  const hidden = chart.drawingsAreHidden;
  const p = chart.options.precision ?? 2;
  const items: MenuItem[] = [
    { label: "Reset chart view", icon: MENU_ICONS.reset, hint: "Alt+R", onSelect: () => chart.resetView() },
  ];
  if (price != null) {
    const text = fmtValue(price, p);
    items.push({ label: `Copy price ${Number(text).toLocaleString("en-IN", { minimumFractionDigits: p, maximumFractionDigits: p })}`, icon: MENU_ICONS.copy,
      onSelect: () => { void navigator.clipboard?.writeText(text).catch(() => undefined); } });
  }
  items.push("separator",
    { label: allLocked ? "Unlock all drawings" : "Lock all drawings", icon: allLocked ? MENU_ICONS.unlock : MENU_ICONS.lock, disabled: !drawings.length,
      onSelect: () => { for (const o of drawings) chart.setDrawingStyle(o.id, { locked: !allLocked }); } },
    { label: hidden ? "Show all drawings" : "Hide all drawings", icon: hidden ? ICONS.eye : ICONS.eyeOff, disabled: !drawings.length && !hidden,
      onSelect: () => chart.setDrawingsHidden(!hidden) },
    { label: drawings.length ? `Remove ${plural(drawings.length, "drawing")}` : "Remove drawings", icon: ICONS.trash, danger: true, disabled: !drawings.length,
      onSelect: () => chart.clearDrawings() },
    { label: indicators.length ? `Remove ${plural(indicators.length, "indicator")}` : "Remove indicators", icon: ICONS.trash, danger: true, disabled: !indicators.length,
      onSelect: () => { for (const o of indicators) chart.removeObject(o.id); } });
  if (opts.onObjectTree) items.push("separator", { label: "Object tree…", icon: MENU_ICONS.tree, onSelect: opts.onObjectTree });
  const extra = opts.extraItems?.(chart, price) ?? [];
  if (extra.length) items.push("separator", ...extra);
  return items;
}

/** Right-click on the chart opens TradingView's menus (a drawing's own, or the chart's). */
export function attachContextMenu(chart: ChartController, opts: ContextMenuOptions = {}): { dispose: Unsubscribe } {
  const el = chart.element;
  const onMenu = (e: MouseEvent) => {
    if ((e.target as Element | null)?.closest?.(".tl-lg-row, .tl-dbar, input, textarea")) return;   // legend rows have their own
    e.preventDefault();
    const id = chart.takeRightClickedDrawing();
    const r = el.getBoundingClientRect();
    const items = id ? objectMenuItems(chart, id, opts) : chartMenuItems(chart, chart.priceAt(e.clientX - r.left, e.clientY - r.top), opts);
    if (items.length) openMenu(items, e.clientX, e.clientY, { theme: opts.theme });
  };
  el.addEventListener("contextmenu", onMenu);
  return { dispose: () => { el.removeEventListener("contextmenu", onMenu); current?.close(); } };
}
