// DrawingToolbar — TradingView's floating bar for the selected drawing: line colour / width /
// style, background, text colour, settings, lock, clone, remove. It sits at the top of the
// chart and can be dragged by its grip (the spot is kept for the page's lifetime). It also opens
// the settings dialog when the chart asks for it (double-click, "+ Add text", a new Text).

import type { ChartController } from "../ChartController";
import { toolDef } from "../drawings";
import { h, iconBtn, ICONS } from "./dom";
import { colorButton, lineButton, pickerCss } from "./pickers";
import { openDrawingSettings, type DrawingTab } from "./DrawingSettings";

export interface DrawingToolbarOptions {
  theme?: "dark" | "light";
  /** Open the settings dialog yourself (default: TickLine's DrawingSettings). */
  onEdit?: (chart: ChartController, id: string, tab?: DrawingTab) => void;
  /** Changes made from the bar also become the tool's style for new drawings (default true). */
  remember?: boolean;
}
export interface DrawingToolbarHandle { dispose(): void; }

const svg = (d: string) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
const ICON = {
  grip: svg('<circle cx="9" cy="6" r="1"/><circle cx="15" cy="6" r="1"/><circle cx="9" cy="12" r="1"/><circle cx="15" cy="12" r="1"/><circle cx="9" cy="18" r="1"/><circle cx="15" cy="18" r="1"/>'),
  lock: svg('<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>'),
  unlock: svg('<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 7.5-2"/>'),
  clone: svg('<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3"/>'),
  text: svg('<path d="M5 6V4h14v2M12 4v16M9 20h6"/>'),
};

let pos: { x: number; y: number } | null = null;   // where the user dragged the bar to
let cssDone = false;
function css(): void {
  pickerCss();
  if (cssDone) return;
  cssDone = true;
  const s = document.createElement("style");
  s.textContent = `
.tl-dbar{position:absolute;z-index:6;display:flex;align-items:center;gap:2px;padding:3px;border:1px solid var(--_bd);border-radius:8px;
  background:var(--_bg);box-shadow:0 6px 20px rgba(0,0,0,.35);user-select:none}
.tl-dbar .tl-swb{height:28px;border-color:transparent}
.tl-dbar .tl-swb:hover{border-color:var(--_bd);background:var(--_hov)}
.tl-ui .tl-dbar .tl-ib{width:28px;height:28px}
.tl-ui .tl-dbar .tl-ib svg{width:17px;height:17px}
.tl-ui .tl-dbar .tl-ib[aria-pressed=true]{color:var(--_acc)}
.tl-dbar .tl-grip{cursor:grab;color:var(--_mut);display:inline-flex;padding:0 1px}
.tl-dbar .tl-grip svg{width:14px;height:18px}
.tl-dbar .tl-sep{width:1px;height:18px;background:var(--_bd);margin:0 2px}
.tl-dbar .tl-tcol{position:relative}
.tl-dbar .tl-tcol .tl-chip{width:18px;height:18px}
`;
  document.head.appendChild(s);
}

/** Show the floating bar on `chart` whenever a drawing is selected. */
export function attachDrawingToolbar(chart: ChartController, opts: DrawingToolbarOptions = {}): DrawingToolbarHandle {
  css();
  const host = chart.element;
  const theme = opts.theme;
  const remember = opts.remember !== false;
  let bar: HTMLDivElement | null = null;
  let current = "";

  const edit = (id: string, tab?: DrawingTab) => {
    if (opts.onEdit) opts.onEdit(chart, id, tab);
    else openDrawingSettings(chart, id, { tab, theme });
  };

  function hide(): void { bar?.remove(); bar = null; current = ""; }
  function show(id: string): void {
    const d = chart.getDrawing(id);
    if (!d) return hide();
    const def = toolDef(d.tool);
    const st = d.style;
    hide();
    current = id;
    const set = (patch: Parameters<ChartController["setDrawingStyle"]>[1]) => chart.setDrawingStyle(id, patch, { remember });
    const b = h("div", { class: `tl-ui tl-dbar${theme === "light" ? " tl-light" : ""}`, role: "toolbar", "aria-label": `${def?.name ?? d.tool} toolbar` });
    for (const t of ["pointerdown", "mousedown", "touchstart", "click", "dblclick", "wheel"]) b.addEventListener(t, (e) => e.stopPropagation());

    const grip = h("span", { class: "tl-grip", title: "Drag to move" });
    grip.innerHTML = ICON.grip;
    grip.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      const r0 = b.getBoundingClientRect(), hb = host.getBoundingClientRect();
      const dx = e.clientX - r0.left, dy = e.clientY - r0.top;
      const move = (m: PointerEvent) => {
        pos = {
          x: Math.max(0, Math.min(hb.width - r0.width, m.clientX - hb.left - dx)),
          y: Math.max(0, Math.min(hb.height - r0.height, m.clientY - hb.top - dy)),
        };
        place();
      };
      const up = () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); };
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", up);
    });
    b.append(grip);

    const sec = new Set(def?.sections ?? []);
    if (sec.has("line") || sec.has("position")) b.append(lineButton(st.line, (l) => set({ line: l }), def?.lineLabel ?? "Line", { theme }));
    if (sec.has("fill")) b.append(colorButton(st.fill.color, (c) => set({ fill: { show: true, color: c } }), "Background", theme));
    if (def?.text) {
      const tc = colorButton(st.text.color, (c) => set({ text: { color: c } }), "Text colour", theme);
      tc.classList.add("tl-tcol");
      const t = iconBtn(ICON.text, "Text", () => edit(id, "text"));
      b.append(h("span", { class: "tl-sep" }), t, tc);
    }
    b.append(h("span", { class: "tl-sep" }));
    b.append(iconBtn(ICONS.gear, "Settings", () => edit(id)));
    const lock = iconBtn(st.locked ? ICON.lock : ICON.unlock, st.locked ? "Unlock" : "Lock", () => {
      const now = !chart.getDrawing(id)?.style.locked;
      chart.setDrawingStyle(id, { locked: now });
      lock.innerHTML = now ? ICON.lock : ICON.unlock;
      lock.title = now ? "Unlock" : "Lock";
      lock.setAttribute("aria-label", lock.title);
      lock.setAttribute("aria-pressed", String(now));
    });
    lock.setAttribute("aria-pressed", String(st.locked));
    b.append(lock);
    b.append(iconBtn(ICON.clone, "Clone", () => { chart.cloneDrawing(id); }));
    b.append(iconBtn(ICONS.trash, "Remove", () => chart.removeDrawing(id), "tl-danger"));

    host.append(b);
    bar = b;
    place();
  }
  function place(): void {
    if (!bar) return;
    if (pos) { bar.style.left = `${pos.x}px`; bar.style.top = `${pos.y}px`; bar.style.transform = ""; }
    else { bar.style.left = "50%"; bar.style.top = "8px"; bar.style.transform = "translateX(-50%)"; }
  }

  const offs = [
    chart.on("drawingSelected", (e) => show(e.id)),
    chart.on("drawingDeselected", (e) => { if (e.id === current) hide(); }),
    chart.on("drawingRemoved", (e) => { if (e.id === current) hide(); }),
    chart.on("drawingEditRequest", (e) => edit(e.id, e.tab)),
  ];
  return { dispose() { offs.forEach((o) => o()); hide(); } };
}
