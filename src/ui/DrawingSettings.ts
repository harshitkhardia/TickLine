// DrawingSettings — TradingView's settings dialog for one drawing: Style · Text · Coordinates ·
// Visibility, a Template menu, Cancel / Ok. What each tab shows comes from the tool's entry in
// drawings.ts (TOOL_DEFS: style sections, text placement, point kinds), so every tool gets the
// dialog without its own UI code. Edits apply live; Cancel puts back the style and points from
// when it opened; Ok also remembers the style for the tool's next drawings.

import type { ChartController } from "../ChartController";
import type { Point } from "../types";
import {
  toolDef, factoryStyle, loadTemplate, saveTemplate, clearTemplate, TF_UNITS,
  type DrawingStyle, type DeepPartial, type TfUnit,
} from "../drawings";
import { injectUiCss, h, iconBtn, ICONS } from "./dom";
import { colorButton, lineButton, menu, pickerCss } from "./pickers";

export type DrawingTab = "style" | "text" | "coordinates" | "visibility";
export interface DrawingSettingsOptions {
  tab?: DrawingTab;
  theme?: "dark" | "light";
  /** Where the modal goes (default document.body). */
  container?: HTMLElement;
  onClose?: () => void;
}
export interface DrawingSettingsHandle { close(): void; }

const SIZES = [10, 11, 12, 14, 16, 20, 24, 28, 32, 40];
let open: DrawingSettingsHandle | null = null;

let cssDone = false;
function css(): void {
  pickerCss();
  if (cssDone) return;
  cssDone = true;
  const s = document.createElement("style");
  s.textContent = `
.tl-dlg.tl-ddlg{width:min(460px,calc(100vw - 32px))}
.tl-ddlg .tl-dlg-head{gap:8px;justify-content:flex-start}
.tl-ddlg .tl-dlg-head .tl-title{font-size:17px;font-weight:600}
.tl-ddlg .tl-dlg-head input{font:inherit;font-size:16px;font-weight:600;color:var(--_fg);background:transparent;border:1px solid var(--_acc);border-radius:6px;padding:2px 6px;min-width:0;flex:1}
.tl-ddlg .tl-dlg-body{min-height:200px;align-content:start;grid-template-columns:auto 1fr;gap:12px 18px;padding:16px 18px}
.tl-ddlg .tl-tabs{gap:22px;padding:0 18px}
.tl-ddlg .tl-tab{font-size:14px;font-weight:500}
.tl-ddlg .tl-row{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.tl-ddlg .tl-full{grid-column:1/-1}
.tl-ddlg label.tl-ck{display:flex;align-items:center;gap:8px;cursor:pointer}
.tl-ddlg select.tl-in{height:30px;min-width:120px}
.tl-ddlg input.tl-in[type=number]{width:110px;height:30px}
.tl-ddlg textarea.tl-in{width:100%;min-height:92px;resize:vertical;font:inherit;font-size:13px;line-height:1.4}
.tl-ui .tl-tog{width:30px;height:30px;border:1px solid var(--_bd);border-radius:6px;font-size:14px}
.tl-ui .tl-tog[aria-pressed=true]{border-color:var(--_acc);background:var(--_hov);color:var(--_fg)}
.tl-levels{display:grid;grid-template-columns:1fr 1fr;gap:6px 18px}
.tl-levels .tl-row input.tl-in[type=number]{width:76px;height:28px}
.tl-vis-range{display:flex;align-items:center;gap:6px;color:var(--_mut)}
.tl-vis-range input.tl-in[type=number]{width:64px;height:28px}
.tl-ui .tl-tmpl{display:inline-flex;align-items:center;gap:4px}
.tl-chev{display:inline-flex}.tl-chev svg{width:14px;height:14px}
`;
  document.head.appendChild(s);
}

/** Open the settings of drawing `id` (null when there is no such drawing). */
export function openDrawingSettings(chart: ChartController, id: string, opts: DrawingSettingsOptions = {}): DrawingSettingsHandle | null {
  const initial = chart.getDrawing(id);
  if (!initial) return null;
  open?.close();
  injectUiCss();
  css();
  const def = toolDef(initial.tool);
  const theme = opts.theme;
  let st: DrawingStyle = structuredClone(initial.style);
  let pts: Point[] = initial.points.map((p) => ({ ...p }));

  const apply = (patch: DeepPartial<DrawingStyle>) => {
    chart.setDrawingStyle(id, patch);
    st = chart.getDrawing(id)?.style ?? st;
  };

  // ---- DOM
  const modal = h("div", { class: `tl-ui tl-modal${theme === "light" ? " tl-light" : ""}` });
  const dlg = h("div", { class: "tl-dlg tl-ddlg", role: "dialog", "aria-modal": "true" });
  const title = h("span", { class: "tl-title" });
  const head = h("div", { class: "tl-dlg-head" });
  const rename = iconBtn(svgPencil, "Rename", () => startRename());
  const renderTitle = () => { title.textContent = st.name || def?.name || initial.tool; dlg.setAttribute("aria-label", `${title.textContent} settings`); };
  head.append(title, rename, h("span", { class: "tl-grow" }), iconBtn(ICONS.close, "Close", () => cancel()));
  renderTitle();
  function startRename(): void {
    const inp = h("input", { "aria-label": "Drawing name", spellcheck: "false", "data-own-keys": "1" });
    inp.value = title.textContent ?? "";
    title.replaceWith(inp);
    rename.style.display = "none";
    inp.focus();
    inp.select();
    const done = (keep: boolean) => {
      if (keep) apply({ name: inp.value.trim() === def?.name ? "" : inp.value.trim() });
      inp.replaceWith(title);
      rename.style.display = "";
      renderTitle();
    };
    inp.onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); done(true); } if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); done(false); } };
    inp.onblur = () => { if (inp.isConnected) done(true); };
  }

  const tabs = h("div", { class: "tl-tabs", role: "tablist" });
  const body = h("div", { class: "tl-dlg-body" });
  const foot = h("div", { class: "tl-dlg-foot" });
  dlg.append(head, tabs, body, foot);
  modal.append(dlg);

  const pages: { id: DrawingTab; label: string; render: () => void }[] = [];
  if (def?.sections.length) pages.push({ id: "style", label: "Style", render: renderStyle });
  if (def?.text) pages.push({ id: "text", label: "Text", render: renderText });
  if (initial.tool !== "brush") pages.push({ id: "coordinates", label: "Coordinates", render: renderCoords });
  pages.push({ id: "visibility", label: "Visibility", render: renderVisibility });
  let page: DrawingTab = pages.find((p) => p.id === opts.tab)?.id ?? pages[0].id;
  const tabBtns = pages.map((p) => {
    const b = h("button", { type: "button", class: "tl-tab", role: "tab" }, p.label);
    b.onclick = () => { page = p.id; show(); };
    tabs.append(b);
    return b;
  });
  function show(): void {
    pages.forEach((p, i) => tabBtns[i].setAttribute("aria-selected", String(p.id === page)));
    body.textContent = "";
    pages.find((p) => p.id === page)?.render();
  }

  // ---- helpers
  const row = (label: string | HTMLElement, ...ctl: HTMLElement[]) => {
    body.append(typeof label === "string" ? h("label", {}, label) : label, h("div", { class: "tl-row" }, ...ctl));
  };
  const check = (label: string, on: boolean, set: (v: boolean) => void): HTMLLabelElement => {
    const c = h("input", { type: "checkbox", class: "tl-chk" });
    c.checked = on;
    c.onchange = () => set(c.checked);
    return h("label", { class: "tl-ck" }, c, label);
  };
  const select = <T extends string>(value: T, options: [T, string][], set: (v: T) => void, label: string): HTMLSelectElement => {
    const s = h("select", { class: "tl-in", "aria-label": label });
    for (const [v, l] of options) { const o = h("option", { value: v }, l); o.selected = v === value; s.append(o); }
    s.onchange = () => set(s.value as T);
    return s;
  };
  const num = (value: number, set: (v: number) => void, label: string, step = "any", digits?: number): HTMLInputElement => {
    const n = h("input", { type: "number", class: "tl-in", step, "aria-label": label });
    const show = (v: number) => String(digits != null ? Number(v.toFixed(digits)) : v);
    n.value = show(value);
    n.onchange = () => { const v = Number(n.value); if (n.value !== "" && Number.isFinite(v)) set(v); else n.value = show(value); };
    return n;
  };

  // ---- Style
  function renderStyle(): void {
    for (const sec of def?.sections ?? []) {
      if (sec === "line") row(def?.lineLabel ?? "Line", lineButton(st.line, (l) => apply({ line: l }), def?.lineLabel ?? "Line", { theme }));
      else if (sec === "extend") {
        const v = st.extendLeft && st.extendRight ? "both" : st.extendLeft ? "left" : st.extendRight ? "right" : "none";
        row("Extend", select(v, [["none", "Don't extend"], ["left", "Extend left"], ["right", "Extend right"], ["both", "Extend both"]],
          (x) => apply({ extendLeft: x === "left" || x === "both", extendRight: x === "right" || x === "both" }), "Extend"));
      } else if (sec === "arrows") {
        row("Left end", select(st.arrowStart ? "arrow" : "normal", [["normal", "Normal"], ["arrow", "Arrow"]], (x) => apply({ arrowStart: x === "arrow" }), "Left end"));
        row("Right end", select(st.arrowEnd ? "arrow" : "normal", [["normal", "Normal"], ["arrow", "Arrow"]], (x) => apply({ arrowEnd: x === "arrow" }), "Right end"));
      } else if (sec === "middle") {
        row(check("Middle line", st.middle.show, (v) => apply({ middle: { show: v } })),
          lineButton({ color: st.middle.color, width: 1, style: st.middle.style }, (l) => apply({ middle: { color: l.color, style: l.style } }), "Middle line", { theme, width: false }));
      } else if (sec === "fill") {
        row(check("Background", st.fill.show, (v) => apply({ fill: { show: v } })), colorButton(st.fill.color, (c) => apply({ fill: { color: c } }), "Background", theme));
      } else if (sec === "levels") {
        const grid = h("div", { class: "tl-levels tl-full" });
        st.levels.forEach((lv, i) => {
          const setLv = (p: Partial<typeof lv>) => apply({ levels: st.levels.map((x, j) => (j === i ? { ...x, ...p } : x)) });
          const c = h("input", { type: "checkbox", class: "tl-chk", "aria-label": `Show level ${lv.value}` });
          c.checked = lv.show;
          c.onchange = () => setLv({ show: c.checked });
          grid.append(h("div", { class: "tl-row" }, c, num(lv.value, (v) => setLv({ value: v }), "Level"), colorButton(lv.color, (col) => setLv({ color: col }), `Level ${lv.value} colour`, theme)));
        });
        body.append(grid);
        row(check("Reverse", st.reverse, (v) => apply({ reverse: v })), check("Prices", st.showPrices, (v) => apply({ showPrices: v })));
        row("Labels", select(st.levelLabels, [["left", "Left"], ["right", "Right"], ["none", "None"]], (x) => apply({ levelLabels: x }), "Labels"));
        row(check("Background", st.fill.show, (v) => apply({ fill: { show: v } })));
      } else if (sec === "position") {
        row("Target", colorButton(st.profitColor, (c) => apply({ profitColor: c }), "Target colour", theme));
        row("Stop", colorButton(st.lossColor, (c) => apply({ lossColor: c }), "Stop colour", theme));
        row("Entry line", lineButton(st.line, (l) => apply({ line: l }), "Entry line", { theme }));
      } else if (sec === "pointLabels") {
        row("Point labels", select(st.pointLabels, [["none", "None"], ["price", "Price"], ["change", "Change (price, %)"]], (x) => apply({ pointLabels: x }), "Point labels"));
      } else if (sec === "textBox") {
        textControls();
        row(check("Background", st.text.bg, (v) => apply({ text: { bg: v } })), colorButton(st.text.bgColor, (c) => apply({ text: { bgColor: c } }), "Background", theme));
        row(check("Border", st.text.border, (v) => apply({ text: { border: v } })), colorButton(st.text.borderColor, (c) => apply({ text: { borderColor: c } }), "Border", theme));
      }
    }
  }

  // ---- Text
  function textControls(): void {
    const t = st.text;
    const size = select(String(t.size), SIZES.map((n) => [String(n), String(n)] as [string, string]), (v) => apply({ text: { size: Number(v) } }), "Font size");
    size.style.minWidth = "72px";
    const tog = (label: string, on: boolean, set: (v: boolean) => void, style: string) => {
      const b = h("button", { type: "button", class: "tl-tog", title: label, "aria-label": label, "aria-pressed": String(on) }, label[0]);
      b.style.cssText = style;
      b.onclick = () => { const v = b.getAttribute("aria-pressed") !== "true"; b.setAttribute("aria-pressed", String(v)); set(v); };
      return b;
    };
    body.append(h("div", { class: "tl-row tl-full" },
      colorButton(t.color, (c) => apply({ text: { color: c } }), "Text colour", theme), size,
      tog("Bold", t.bold, (v) => apply({ text: { bold: v } }), "font-weight:700"),
      tog("Italic", t.italic, (v) => apply({ text: { italic: v } }), "font-style:italic;font-family:serif")));
    const ta = h("textarea", { class: "tl-in tl-full", placeholder: "Add text", "aria-label": "Text", spellcheck: "false" });
    ta.value = t.value;
    ta.oninput = () => apply({ text: { value: ta.value } });
    body.append(ta);
    if (page === "text") setTimeout(() => ta.focus(), 0);
  }
  function renderText(): void {
    if (initial!.tool !== "text") textControls();
    else {
      // the Text tool's text lives on its Style tab (with background / border); here: alignment only
      const ta = h("textarea", { class: "tl-in tl-full", placeholder: "Add text", "aria-label": "Text" });
      ta.value = st.text.value;
      ta.oninput = () => apply({ text: { value: ta.value } });
      body.append(ta);
      setTimeout(() => ta.focus(), 0);
    }
    const t = st.text;
    const vOpts: ["top" | "middle" | "bottom", string][] = def?.text === "box"
      ? [["top", "Top"], ["middle", "Inside"], ["bottom", "Bottom"]]
      : [["top", "Top"], ["middle", "Middle"], ["bottom", "Bottom"]];
    row("Text alignment",
      select(t.valign, vOpts, (v) => apply({ text: { valign: v } }), "Vertical alignment"),
      select(t.halign, [["left", "Left"], ["center", "Center"], ["right", "Right"]], (v) => apply({ text: { halign: v } }), "Horizontal alignment"));
  }

  // ---- Coordinates: price + bar number per stored point
  function renderCoords(): void {
    const kinds = def?.coords ?? [];
    const prec = chart.raw.getPriceVolumePrecision?.().price ?? 2;
    pts.forEach((p, i) => {
      const kind = kinds[i] ?? "both";
      const name = def?.pointNames?.[i] ?? `#${i + 1}`;
      const ctl: HTMLElement[] = [];
      const setPt = (np: Point) => {
        pts = pts.map((q, j) => (j === i ? np : q));
        // a position's target and stop share their bar
        if ((initial!.tool === "long" || initial!.tool === "short") && i === 1 && pts[2]) pts[2] = { ...pts[2], ts: np.ts };
        chart.updateDrawing(id, pts);
      };
      if (kind !== "bar") ctl.push(num(p.value, (v) => setPt({ ...pts[i], value: v }), `${name} price`, "any", prec));
      if (kind !== "price") ctl.push(num(chart.barIndexOf(p.ts), (v) => setPt({ ...pts[i], ts: chart.tsAtBarIndex(v) }), `${name} bar`, "1"));
      row(`${name} (${kind === "both" ? "price, bar" : kind})`, ...ctl);
    });
  }

  // ---- Visibility per timeframe unit
  function renderVisibility(): void {
    for (const [unit, label, max] of TF_UNITS) {
      const r = st.visibility[unit as TfUnit];
      const setR = (p: Partial<typeof r>) => apply({ visibility: { [unit]: { ...st.visibility[unit as TfUnit], ...p } } as DeepPartial<DrawingStyle["visibility"]> });
      const lo = num(r.min, (v) => setR({ min: Math.max(1, Math.min(max, Math.round(v))) }), `${label} from`, "1");
      const hi = num(r.max, (v) => setR({ max: Math.max(1, Math.min(max, Math.round(v))) }), `${label} to`, "1");
      body.append(check(label, r.on, (v) => setR({ on: v })), h("div", { class: "tl-vis-range" }, lo, "–", hi));
    }
  }

  // ---- footer
  const chev = h("span", { class: "tl-chev", "aria-hidden": "true" });
  chev.innerHTML = ICONS.chevDown;
  const tmpl = h("button", { type: "button", class: "tl-btn tl-tmpl", "aria-haspopup": "menu" }, "Template", chev);
  tmpl.onclick = () => menu(tmpl, [
    ["Save as default", () => saveTemplate(initial.tool, st)],
    ["Apply default", () => { const t = loadTemplate(initial.tool); if (t) { apply(t); show(); } }],
    ["Reset to factory settings", () => {
      clearTemplate(initial.tool);
      const f = factoryStyle(initial.tool);
      apply({ ...f, name: st.name, text: { ...f.text, value: st.text.value }, visibility: st.visibility, locked: st.locked });
      show();
    }],
  ], theme);
  const cancelBtn = h("button", { type: "button", class: "tl-btn" }, "Cancel");
  cancelBtn.onclick = () => cancel();
  const ok = h("button", { type: "button", class: "tl-btn tl-pri" }, "Ok");
  ok.onclick = () => { saveTemplate(initial.tool, st); close(); };
  foot.append(tmpl, h("span", { class: "tl-grow" }), cancelBtn, ok);

  function cancel(): void {
    if (chart.getDrawing(id)) {
      chart.setDrawingStyle(id, initial!.style);
      if (JSON.stringify(pts) !== JSON.stringify(initial!.points)) chart.updateDrawing(id, initial!.points);
    }
    close();
  }
  function close(): void {
    document.removeEventListener("keydown", onKey, true);
    offRemoved();
    modal.remove();
    if (open === handle) open = null;
    opts.onClose?.();
  }
  const offRemoved = chart.on("drawingRemoved", (e) => { if (e.id === id) close(); });
  const onKey = (e: KeyboardEvent) => {
    // the modal owns its keys: a host's own Esc / chart shortcuts must not fire too
    if ((e.target as HTMLElement)?.dataset?.ownKeys) return;   // the rename field handles Enter / Esc itself
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); cancel(); }
    else if (e.key === "Enter" && !["SELECT", "BUTTON", "TEXTAREA"].includes((e.target as HTMLElement)?.tagName)) { e.preventDefault(); ok.click(); }
  };
  document.addEventListener("keydown", onKey, true);
  modal.addEventListener("pointerdown", (e) => { if (e.target === modal) cancel(); });

  (opts.container ?? document.body).append(modal);
  show();
  const handle: DrawingSettingsHandle = { close };
  open = handle;
  return handle;
}

const svgPencil = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20h4L19 9l-4-4L4 16v4z"/><path d="M13.5 6.5l4 4"/></svg>';
