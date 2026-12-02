// SettingsDialog — TradingView-style settings for one indicator / study, built entirely from
// its schema (ObjectSettings): an Inputs tab (re-computes) and a Style tab (redraws). Edits
// apply live; Cancel puts back what was there when the dialog opened; Defaults resets to the
// schema's defaults. The study itself declares the fields — no per-study UI code.

import type { ChartController } from "../ChartController";
import type { StudyInput, StudyStyleDef, StudyStyleValue, ObjectSettings } from "../types";
import { injectUiCss, h, iconBtn, ICONS } from "./dom";
import { colorButton } from "./pickers";

export interface SettingsDialogOptions {
  theme?: "dark" | "light";
  /** Where the modal goes (default document.body). */
  container?: HTMLElement;
  /** Timeframes offered for "timeframe" inputs (any value can still be typed). */
  timeframes?: string[];
  onClose?: () => void;
}
export interface SettingsDialogHandle { close(): void; }

const TIMEFRAMES = ["1m", "3m", "5m", "15m", "30m", "1h", "2h", "4h", "1d", "1w"];
const WIDTHS = [1, 2, 3, 4];
let open: SettingsDialogHandle | null = null;

/** Open the dialog for object `id` (null when it has no settings, e.g. a study still loading). */
export function openSettings(chart: ChartController, id: string, opts: SettingsDialogOptions = {}): SettingsDialogHandle | null {
  const initial = chart.getSettings(id);
  if (!initial) return null;
  open?.close();
  injectUiCss();
  const { schema } = initial;
  const inputs = { ...initial.inputs };
  const styles: Record<string, StudyStyleValue> = structuredClone(initial.styles);
  let inputTimer = 0;

  // ---- apply helpers (live)
  const applyInputs = (now = false) => {
    clearTimeout(inputTimer);
    const run = () => chart.applySettings(id, { inputs: { ...inputs } });
    if (now) run(); else inputTimer = window.setTimeout(run, 350);  // typing 1→14 shouldn't compute "1"
  };
  const applyStyle = (key: string) => chart.applySettings(id, { styles: { [key]: { ...styles[key] } } });
  const effective = (d: StudyStyleDef): StudyStyleDef => ({ ...d, ...styles[d.key] });

  // ---- DOM
  const modal = h("div", { class: `tl-ui tl-modal${opts.theme === "light" ? " tl-light" : ""}` });
  const dlg = h("div", { class: "tl-dlg", role: "dialog", "aria-modal": "true", "aria-label": `${schema.name} settings` });
  const head = h("div", { class: "tl-dlg-head" }, h("span", {}, schema.name), iconBtn(ICONS.close, "Close", () => cancel()));
  const tabs = h("div", { class: "tl-tabs", role: "tablist" });
  const body = h("div", { class: "tl-dlg-body" });
  const foot = h("div", { class: "tl-dlg-foot" });
  dlg.append(head, tabs, body, foot);
  modal.append(dlg);

  const pages: { id: string; label: string; render: () => void }[] = [];
  if (schema.inputs.length) pages.push({ id: "inputs", label: "Inputs", render: renderInputs });
  if (schema.styles?.length) pages.push({ id: "style", label: "Style", render: renderStyles });
  let page = pages[0]?.id ?? "";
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
    if (!pages.length) body.append(h("span", { class: "tl-muted" }, "This indicator has no settings."));
  }

  function renderInputs(): void {
    // ungrouped first, then one section per group in order of first appearance
    const listed = schema.inputs.filter((i) => !i.when || i.when.some((k) => inputs[k]));
    const groups = [...new Set(listed.map((i) => i.group).filter((g): g is string => !!g))];
    for (const g of [undefined, ...groups]) {
      if (g) body.append(h("div", { class: "tl-sub" }, g));
      for (const inp of listed.filter((i) => i.group === g || (!g && !i.group))) {
        const lab = h("label", { for: `tl-in-${inp.key}` }, inp.label);
        body.append(lab, inputField(inp));
      }
    }
  }
  function inputField(inp: StudyInput): HTMLElement {
    const idAttr = `tl-in-${inp.key}`;
    const v = inputs[inp.key];
    if (inp.kind === "bool") {
      const c = h("input", { id: idAttr, type: "checkbox", class: "tl-chk" });
      c.checked = Boolean(v);
      c.onchange = () => {
        inputs[inp.key] = c.checked;
        applyInputs(true);
        if (schema.inputs.some((i) => i.when?.includes(inp.key))) {   // other inputs appear / go: redraw, keep the place
          const top = body.scrollTop;
          show();
          body.scrollTop = top;
          document.getElementById(idAttr)?.focus({ preventScroll: true });
        }
      };
      return c;
    }
    if (inp.kind === "choice") {
      const s = h("select", { id: idAttr, class: "tl-in" });
      for (const o of inp.options) { const op = h("option", { value: o }, o); op.selected = o === v; s.append(op); }
      s.onchange = () => { inputs[inp.key] = s.value; applyInputs(true); };
      return s;
    }
    if (inp.kind === "int" || inp.kind === "float") {
      const n = h("input", {
        id: idAttr, type: "number", class: "tl-in", step: String(inp.step ?? (inp.kind === "int" ? 1 : 0.1)),
        min: inp.min != null ? String(inp.min) : undefined, max: inp.max != null ? String(inp.max) : undefined,
      });
      n.value = String(v ?? inp.default);
      n.oninput = () => {
        let x = Number(n.value);
        if (n.value === "" || !Number.isFinite(x)) return;
        if (inp.kind === "int") x = Math.round(x);
        if (inp.min != null) x = Math.max(inp.min, x);
        if (inp.max != null) x = Math.min(inp.max, x);
        inputs[inp.key] = x;
        applyInputs();
      };
      n.onchange = () => { n.value = String(inputs[inp.key]); applyInputs(true); };
      return n;
    }
    // timeframe / string: free text, with suggestions for timeframes
    const t = h("input", { id: idAttr, type: "text", class: "tl-in", spellcheck: "false" });
    t.value = String(v ?? inp.default);
    if (inp.kind === "timeframe") {
      const listId = `tl-tf-${Math.random().toString(36).slice(2, 8)}`;
      const dl = h("datalist", { id: listId });
      for (const tf of opts.timeframes ?? TIMEFRAMES) dl.append(h("option", { value: tf }));
      t.setAttribute("list", listId);
      t.style.width = "90px";
      const wrap = h("span", {}, t, dl);
      t.onchange = () => { if (t.value.trim()) { inputs[inp.key] = t.value.trim(); applyInputs(true); } };
      return wrap;
    }
    t.onchange = () => { inputs[inp.key] = t.value; applyInputs(true); };
    return t;
  }

  function renderStyles(): void {
    for (const d of schema.styles ?? []) {
      const st = effective(d);
      const vis = h("input", { type: "checkbox", class: "tl-chk", title: "Show", "aria-label": `Show ${d.label}` });
      vis.checked = st.visible !== false;
      vis.onchange = () => { styles[d.key] = { ...styles[d.key], visible: vis.checked }; applyStyle(d.key); };
      const lab = h("label", { class: "tl-sty" }, vis, d.label);
      const ctl = h("span", { class: "tl-sty" });
      if (d.kind === "box") {
        ctl.append(...colorField(st.fill, (c) => { styles[d.key] = { ...styles[d.key], fill: c }; applyStyle(d.key); }, "Fill"));
        if (st.border != null) ctl.append(...colorField(st.border, (c) => { styles[d.key] = { ...styles[d.key], border: c }; applyStyle(d.key); }, "Border"));
        if (d.text != null) {
          // TradingView's box text: the label, its colour, and where it sits
          body.append(lab, ctl);
          const set = (p: StudyStyleValue) => { styles[d.key] = { ...styles[d.key], ...p }; applyStyle(d.key); };
          const txt = h("input", { type: "text", class: "tl-in", "aria-label": `${d.label} text`, spellcheck: "false" });
          txt.value = st.text ?? "";
          txt.style.width = "90px";
          txt.oninput = () => set({ text: txt.value });
          const tctl = h("span", { class: "tl-sty" }, txt, ...colorField(st.textColor ?? st.border ?? "#d4d4d8", (c) => set({ textColor: c }), "Text colour"));
          body.append(h("label", { class: "tl-sty-sub" }, "Text"), tctl);
          const sel = <T extends string>(value: T, opts: [T, string][], label: string, on: (v: T) => void) => {
            const s = h("select", { class: "tl-in", "aria-label": label });
            for (const [v, l] of opts) { const o = h("option", { value: v }, l); o.selected = v === value; s.append(o); }
            s.onchange = () => on(s.value as T);
            return s;
          };
          body.append(h("label", { class: "tl-sty-sub" }, "Text alignment"), h("span", { class: "tl-sty" },
            sel(st.textV ?? "middle", [["top", "Top"], ["middle", "Inside"], ["bottom", "Bottom"]], `${d.label} vertical alignment`, (v) => set({ textV: v })),
            sel(st.textH ?? "center", [["left", "Left"], ["center", "Center"], ["right", "Right"]], `${d.label} horizontal alignment`, (v) => set({ textH: v }))));
          continue;
        }
      } else {
        ctl.append(...colorField(st.color, (c) => { styles[d.key] = { ...styles[d.key], color: c }; applyStyle(d.key); }, "Colour"));
        if (d.kind === "line") {
          const w = h("select", { class: "tl-in", title: "Width", "aria-label": `${d.label} width` });
          for (const n of WIDTHS) { const o = h("option", { value: String(n) }, `${n}px`); o.selected = n === (st.width ?? 1); w.append(o); }
          w.onchange = () => { styles[d.key] = { ...styles[d.key], width: Number(w.value) }; applyStyle(d.key); };
          const dash = h("select", { class: "tl-in", title: "Line style", "aria-label": `${d.label} line style` });
          for (const [v, l] of [["0", "Solid"], ["1", "Dashed"]] as const) { const o = h("option", { value: v }, l); o.selected = (v === "1") === !!st.dash; dash.append(o); }
          dash.onchange = () => { styles[d.key] = { ...styles[d.key], dash: dash.value === "1" }; applyStyle(d.key); };
          ctl.append(w, dash);
        }
      }
      body.append(lab, ctl);
    }
  }
  /** One colour: a swatch opening the palette popover (presets, custom colour, opacity). */
  function colorField(value: string | undefined, set: (c: string) => void, label: string): HTMLElement[] {
    return [colorButton(value ?? "#888888", set, label, opts.theme)];
  }

  // ---- footer
  const defaults = h("button", { type: "button", class: "tl-btn" }, "Defaults");
  defaults.onclick = () => {
    for (const inp of schema.inputs) inputs[inp.key] = inp.default;
    // clear the overrides (rather than copy today's defaults in): a later change to the study's
    // own defaults then still shows
    const clear: Record<string, null> = {};
    for (const k of Object.keys(styles)) { clear[k] = null; delete styles[k]; }
    chart.applySettings(id, { inputs: { ...inputs }, styles: clear });
    show();
  };
  const cancelBtn = h("button", { type: "button", class: "tl-btn" }, "Cancel");
  cancelBtn.onclick = () => cancel();
  const ok = h("button", { type: "button", class: "tl-btn tl-pri" }, "Ok");
  ok.onclick = () => { clearTimeout(inputTimer); applyIfChanged(); close(); };
  foot.append(defaults, h("span", { class: "tl-grow" }), cancelBtn, ok);

  /** Flush a pending (debounced) input edit. */
  function applyIfChanged(): void {
    const cur = chart.getSettings(id);
    if (cur && JSON.stringify(cur.inputs) !== JSON.stringify(inputs)) applyInputs(true);
  }
  function cancel(): void {
    clearTimeout(inputTimer);
    revert(initial!);
    close();
  }
  /** Put back exactly the settings from when the dialog opened; nothing is re-applied when
   *  nothing changed (a style re-apply redraws every shape of the study). */
  function revert(s: ObjectSettings): void {
    const cur = chart.getSettings(id);
    if (!cur) return;
    const inputsChanged = JSON.stringify(cur.inputs) !== JSON.stringify(s.inputs);
    const back: Record<string, StudyStyleValue | null> = {};
    for (const k of new Set([...Object.keys(cur.styles), ...Object.keys(s.styles)])) {
      if (JSON.stringify(cur.styles[k]) !== JSON.stringify(s.styles[k])) back[k] = s.styles[k] ?? null;
    }
    const stylesChanged = Object.keys(back).length > 0;
    if (inputsChanged || stylesChanged) {
      chart.applySettings(id, { ...(inputsChanged ? { inputs: { ...s.inputs } } : {}), ...(stylesChanged ? { styles: back } : {}) });
    }
  }
  function close(): void {
    document.removeEventListener("keydown", onKey, true);
    modal.remove();
    if (open === handle) open = null;
    opts.onClose?.();
  }
  const onKey = (e: KeyboardEvent) => {
    // the modal owns its keys: a host's own Esc (e.g. leave full screen) must not fire too
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); cancel(); }
    else if (e.key === "Enter" && !["SELECT", "BUTTON"].includes((e.target as HTMLElement)?.tagName)) { e.preventDefault(); ok.click(); }
  };
  document.addEventListener("keydown", onKey, true);
  modal.addEventListener("pointerdown", (e) => { if (e.target === modal) cancel(); });

  (opts.container ?? document.body).append(modal);
  show();
  (body.querySelector("input,select") as HTMLElement | null)?.focus();
  const handle: SettingsDialogHandle = { close };
  open = handle;
  return handle;
}

