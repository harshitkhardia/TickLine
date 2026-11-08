// TradingView-style pickers for the drawing UI: a colour swatch button that opens a palette
// popover (preset grid, custom colour, opacity), and a line button that adds thickness and
// line style. Popovers are fixed to the page and close on an outside press or Esc (caught on
// window before the dialog's own Esc handler, so Esc closes the popover only).

import { injectUiCss, h, parseColor, toColor } from "./dom";
import type { LineDef, LineStyleName } from "../drawings";

const PALETTE = [
  ["#ffffff", "#d1d4dc", "#b2b5be", "#9598a1", "#787b86", "#5d606b", "#434651", "#2a2e39", "#131722", "#000000"],
  ["#f23645", "#ff9800", "#ffeb3b", "#4caf50", "#089981", "#00bcd4", "#2962ff", "#673ab7", "#9c27b0", "#e91e63"],
  ["#fccbcd", "#ffe0b2", "#fff9c4", "#c8e6c9", "#ace5dc", "#b2ebf2", "#bbd9fb", "#d1c4e9", "#e1bee7", "#f8bbd0"],
  ["#faa1a4", "#ffcc80", "#fff59d", "#a5d6a7", "#70ccbd", "#80deea", "#90bff9", "#b39ddb", "#ce93d8", "#f48fb1"],
  ["#b22833", "#f57c00", "#fbc02d", "#388e3c", "#056656", "#0097a7", "#1848cc", "#512da8", "#7b1fa2", "#c2185b"],
  ["#801922", "#e65100", "#f57f17", "#1b5e20", "#00332a", "#006064", "#0c3299", "#311b92", "#4a148c", "#880e4f"],
];
const WIDTHS = [1, 2, 3, 4];
const STYLES: [LineStyleName, string][] = [["solid", "Solid"], ["dashed", "Dashed"], ["dotted", "Dotted"]];

let cssDone = false;
export function pickerCss(): void {
  injectUiCss();
  if (cssDone || typeof document === "undefined") return;
  cssDone = true;
  const s = document.createElement("style");
  s.dataset.tickline = "pickers";
  s.textContent = `
.tl-ui .tl-swb{display:inline-flex;align-items:center;gap:6px;height:30px;padding:3px;border:1px solid var(--_bd);border-radius:6px}
.tl-ui .tl-swb:hover{border-color:var(--_mut)}
.tl-chip{position:relative;display:inline-block;width:22px;height:22px;border-radius:4px;overflow:hidden;
  background:repeating-conic-gradient(#808080 0 25%,#c0c0c0 0 50%) 0 0/8px 8px}
.tl-chip>i{position:absolute;inset:0}
.tl-lprev{display:inline-block;width:34px;height:0;border-top:2px solid currentColor;margin-right:3px}
.tl-pop{position:fixed;z-index:1100;padding:10px;background:var(--_bg);border:1px solid var(--_bd);border-radius:8px;box-shadow:0 12px 32px rgba(0,0,0,.45)}
.tl-pal{display:grid;grid-template-columns:repeat(10,18px);gap:3px}
.tl-ui .tl-pal button{width:18px;height:18px;border-radius:3px;border:1px solid rgba(127,127,127,.35)}
.tl-ui .tl-pal button:hover{transform:scale(1.15)}
.tl-ui .tl-pal button[aria-pressed=true]{outline:2px solid var(--_acc);outline-offset:1px}
.tl-pop-row{display:flex;align-items:center;gap:8px;margin-top:10px}
.tl-pop-row .tl-op{flex:1;width:auto}
.tl-pop-lab{color:var(--_mut);font-size:11px;min-width:58px}
.tl-ui .tl-seg{display:inline-flex;align-items:center;justify-content:center;height:26px;min-width:34px;padding:0 6px;border:1px solid var(--_bd);border-radius:5px}
.tl-ui .tl-seg[aria-pressed=true]{border-color:var(--_acc);background:var(--_hov)}
.tl-seg i{display:block;width:22px;border-top-color:var(--_fg);border-top-style:solid}
.tl-ui .tl-plus{display:inline-flex;align-items:center;justify-content:center;width:18px;height:18px;border:1px dashed var(--_mut);border-radius:3px;color:var(--_mut);position:relative;overflow:hidden;cursor:pointer}
.tl-plus svg{width:12px;height:12px}
.tl-plus input{position:absolute;inset:0;opacity:0;cursor:pointer}
.tl-pct{font-variant-numeric:tabular-nums;color:var(--_mut);width:36px;text-align:right}
.tl-pop-sep{height:1px;background:var(--_bd);margin:12px 0 10px}
.tl-op-lab{display:block;color:var(--_mut);font-size:12px;margin:12px 0 6px}
.tl-op-row{display:flex;align-items:center;gap:10px}
/* opacity: the colour fading in over a checkerboard, TradingView-style */
.tl-ui .tl-opr{-webkit-appearance:none;appearance:none;flex:1;height:14px;margin:0;border-radius:7px;cursor:pointer;
  border:1px solid var(--_bd);background:var(--_grad),repeating-conic-gradient(#808080 0 25%,#c0c0c0 0 50%) 0 0/10px 10px}
.tl-opr:focus-visible{outline:2px solid var(--_acc);outline-offset:2px}
.tl-opr::-webkit-slider-thumb{-webkit-appearance:none;width:16px;height:16px;border-radius:50%;background:#fff;border:2px solid #111;box-shadow:0 1px 3px rgba(0,0,0,.5)}
.tl-opr::-moz-range-thumb{width:14px;height:14px;border-radius:50%;background:#fff;border:2px solid #111}
.tl-opr::-moz-range-track{background:transparent}
.tl-ui input.tl-opn{width:64px;height:30px;padding:0 22px 0 8px;text-align:right;font:inherit;font-variant-numeric:tabular-nums;color:var(--_fg);
  background:transparent;border:1px solid var(--_bd);border-radius:6px}
.tl-opn:focus{outline:none;border-color:var(--_acc)}
.tl-opn{-moz-appearance:textfield}
.tl-opn::-webkit-inner-spin-button,.tl-opn::-webkit-outer-spin-button{-webkit-appearance:none;margin:0}
.tl-opn-wrap{position:relative;display:inline-flex;align-items:center}
.tl-opn-wrap>span{position:absolute;right:8px;color:var(--_mut);pointer-events:none}
.tl-opn-wrap>input{padding-right:20px}
.tl-menu{min-width:190px;padding:4px}
.tl-ui .tl-menu button{display:block;width:100%;text-align:left;padding:7px 10px;border-radius:5px}
.tl-ui .tl-menu button:hover{background:var(--_hov)}
`;
  document.head.appendChild(s);
}

let current: { close(): void } | null = null;
/** Open `content` in a popover under `anchor`; closes on an outside press or Esc. */
export function popover(anchor: HTMLElement, content: HTMLElement, theme?: "dark" | "light"): { close(): void } {
  current?.close();
  pickerCss();
  const pop = h("div", { class: `tl-ui tl-pop${theme === "light" ? " tl-light" : ""}` }, content);
  document.body.append(pop);
  const r = anchor.getBoundingClientRect(), pr = pop.getBoundingClientRect();
  const left = Math.max(8, Math.min(r.left, window.innerWidth - pr.width - 8));
  const below = r.bottom + 6 + pr.height < window.innerHeight;
  pop.style.left = `${left}px`;
  pop.style.top = `${below ? r.bottom + 6 : Math.max(8, r.top - pr.height - 6)}px`;
  const outside = (e: PointerEvent) => { if (!pop.contains(e.target as Node) && !anchor.contains(e.target as Node)) close(); };
  const key = (e: KeyboardEvent) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); } };
  window.addEventListener("pointerdown", outside, true);
  window.addEventListener("keydown", key, true);
  pop.addEventListener("pointerdown", (e) => e.stopPropagation());
  function close(): void {
    window.removeEventListener("pointerdown", outside, true);
    window.removeEventListener("keydown", key, true);
    pop.remove();
    if (current === handle) current = null;
  }
  const handle = { close };
  current = handle;
  return handle;
}

/** Palette grid + custom colour + opacity, editing one colour. */
function colorPanel(value: string, set: (c: string) => void): HTMLElement {
  let { hex, alpha } = parseColor(value);
  const wrap = h("div", {});
  const grid = h("div", { class: "tl-pal" });
  let emit = () => { set(toColor(hex, alpha)); mark(); };
  const mark = () => grid.querySelectorAll("button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.c === hex)));
  for (const row of PALETTE) for (const c of row) {
    const b = h("button", { type: "button", title: c, "aria-label": c });
    b.dataset.c = c;
    b.style.background = c;
    b.onclick = () => { hex = c; emit(); };
    grid.append(b);
  }
  const custom = h("input", { type: "color", "aria-label": "Custom colour" });
  custom.value = hex;
  custom.oninput = () => { hex = custom.value; emit(); };
  const plus = h("label", { class: "tl-plus", title: "Custom colour" });
  plus.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 6v12M6 12h12"/></svg>';
  plus.append(custom);
  // Opacity: a slider over the colour fading in, and the exact % to type
  const op = h("input", { type: "range", class: "tl-opr", min: "0", max: "100", "aria-label": "Opacity" });
  const num = h("input", { type: "number", class: "tl-opn", min: "0", max: "100", step: "1", "aria-label": "Opacity percent" });
  const paintOp = () => {
    op.style.setProperty("--_grad", `linear-gradient(to right, ${toColor(hex, 0)}, ${hex})`);
    op.value = num.value = String(Math.round(alpha * 100));
  };
  op.oninput = () => { alpha = Number(op.value) / 100; num.value = op.value; emit(); };
  num.oninput = () => {
    const v = Number(num.value);
    if (num.value === "" || !Number.isFinite(v)) return;
    alpha = Math.max(0, Math.min(100, Math.round(v))) / 100;
    op.value = String(Math.round(alpha * 100));
    emit();
  };
  num.onchange = () => paintOp();
  const emitColor = emit;
  emit = () => { emitColor(); paintOp(); };
  wrap.append(grid, h("div", { class: "tl-pop-sep" }), h("div", { class: "tl-pop-row" }, plus),
    h("label", { class: "tl-op-lab" }, "Opacity"),
    h("div", { class: "tl-op-row" }, op, h("span", { class: "tl-opn-wrap" }, num, h("span", {}, "%"))));
  paintOp();
  mark();
  return wrap;
}

function chip(color: string): HTMLElement {
  const c = h("span", { class: "tl-chip" }, h("i", {}));
  (c.firstChild as HTMLElement).style.background = color;
  return c;
}

/** A swatch that edits one colour. `update` re-paints it from outside. */
export function colorButton(value: string, onChange: (c: string) => void, label: string, theme?: "dark" | "light"):
  HTMLButtonElement & { update(c: string): void } {
  pickerCss();
  let cur = value;
  const b = h("button", { type: "button", class: "tl-swb", title: label, "aria-label": label }) as HTMLButtonElement & { update(c: string): void };
  const paint = () => { b.textContent = ""; b.append(chip(cur)); };
  b.update = (c) => { cur = c; paint(); };
  b.onclick = (e) => { e.stopPropagation(); popover(b, colorPanel(cur, (c) => { cur = c; paint(); onChange(c); }), theme); };
  b.addEventListener("pointerdown", (e) => e.stopPropagation());
  paint();
  return b;
}

/** A swatch + line preview that edits colour, thickness and line style. */
export function lineButton(value: LineDef, onChange: (l: LineDef) => void, label: string,
  opts: { theme?: "dark" | "light"; width?: boolean } = {}): HTMLButtonElement & { update(l: LineDef): void } {
  pickerCss();
  let cur = { ...value };
  const b = h("button", { type: "button", class: "tl-swb", title: label, "aria-label": label }) as HTMLButtonElement & { update(l: LineDef): void };
  const paint = () => {
    b.textContent = "";
    const prev = h("span", { class: "tl-lprev" });
    prev.style.borderTopStyle = cur.style;
    prev.style.borderTopWidth = `${Math.min(4, cur.width)}px`;
    prev.style.color = "var(--_mut)";
    b.append(chip(cur.color), prev);
  };
  b.update = (l) => { cur = { ...l }; paint(); };
  const emit = () => { paint(); onChange({ ...cur }); };
  b.onclick = (e) => {
    e.stopPropagation();
    const panel = colorPanel(cur.color, (c) => { cur.color = c; emit(); });
    if (opts.width !== false) {
      const row = h("div", { class: "tl-pop-row" }, h("span", { class: "tl-pop-lab" }, "Thickness"));
      for (const w of WIDTHS) {
        const s = h("button", { type: "button", class: "tl-seg", title: `${w}px`, "aria-pressed": String(cur.width === w) }, h("i", {}));
        (s.firstChild as HTMLElement).style.borderTopWidth = `${w}px`;
        s.onclick = () => { cur.width = w; row.querySelectorAll(".tl-seg").forEach((x) => x.setAttribute("aria-pressed", String(x === s))); emit(); };
        row.append(s);
      }
      panel.append(row);
    }
    const srow = h("div", { class: "tl-pop-row" }, h("span", { class: "tl-pop-lab" }, "Line style"));
    for (const [st, name] of STYLES) {
      const s = h("button", { type: "button", class: "tl-seg", title: name, "aria-pressed": String(cur.style === st) }, h("i", {}));
      const i = s.firstChild as HTMLElement;
      i.style.borderTopWidth = "2px";
      i.style.borderTopStyle = st;
      s.onclick = () => { cur.style = st; srow.querySelectorAll(".tl-seg").forEach((x) => x.setAttribute("aria-pressed", String(x === s))); emit(); };
      srow.append(s);
    }
    panel.append(srow);
    popover(b, panel, opts.theme);
  };
  b.addEventListener("pointerdown", (e) => e.stopPropagation());
  paint();
  return b;
}

/** A small menu popover (Template ▾). */
export function menu(anchor: HTMLElement, items: [string, () => void][], theme?: "dark" | "light"): void {
  pickerCss();
  const m = h("div", { class: "tl-menu", role: "menu" });
  const pop = popover(anchor, m, theme);
  for (const [label, fn] of items) {
    const b = h("button", { type: "button", role: "menuitem" }, label);
    b.onclick = () => { pop.close(); fn(); };
    m.append(b);
  }
  (m.parentElement as HTMLElement).style.padding = "0";
}
