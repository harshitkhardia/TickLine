// Multi-chart grid demo (kb/CHARTMANAGER.md §6). TradingView-style workspace over a ChartManager:
// the LAYOUT state (template, active chart, maximize, sync) lives in the manager; this file only
// renders it. One shared toolbar + side panel (Object tree / Data window) act on the ACTIVE chart;
// each chart has its own legend (eye / settings / remove per indicator). Runs on the Mock feed,
// with a browser-side demo StudyProvider standing in for a backend.

import {
  ChartManager, LAYOUTS, layoutGridStyle, layoutCellArea, attachLegend, mountSidePanel, periodToMs,
  type ChartController, type SyncConfig, type DrawTool, type LayoutTemplate, type LegendHandle, type GridSnapshot,
} from "tickline";
import { createMockDatafeed } from "./adapters/MockDatafeed";
import { createDemoStudies } from "./adapters/DemoStudies";

const DARK = {
  grid: { horizontal: { color: "#1c1c20" }, vertical: { color: "#1c1c20" } },
  candle: {
    bar: { upColor: "#34d399", downColor: "#ef4444", noChangeColor: "#71717a",
           upBorderColor: "#34d399", downBorderColor: "#ef4444", upWickColor: "#34d399", downWickColor: "#ef4444" },
    priceMark: { last: { line: { color: "#a78bfa" } } },
    tooltip: { text: { color: "#a1a1aa" } },
  },
  xAxis: { axisLine: { color: "#27272a" }, tickText: { color: "#a1a1aa" } },
  yAxis: { axisLine: { color: "#27272a" }, tickText: { color: "#a1a1aa" } },
  crosshair: {
    horizontal: { line: { color: "#52525b" }, text: { backgroundColor: "#27272a" } },
    vertical: { line: { color: "#52525b" }, text: { backgroundColor: "#27272a" } },
  },
};

const SYMBOLS = ["NIFTY", "BANKNIFTY", "CRUDEOIL", "GOLD"];
const DEFAULT_TF = ["1m", "5m", "15m", "1h"];
const SAVE_KEY = "tickline.demo.grid";

const feed = createMockDatafeed();
const studies = createDemoStudies(feed);
const manager = new ChartManager({
  datafeed: feed,
  studies,
  timezone: "Asia/Kolkata",
  theme: DARK as never,
  layout: "2x2",
  sync: { crosshair: true, drawings: true, indicators: false, time: true, dateRange: true, symbol: false, interval: false },
});

const gridEl = el("grid"), layoutsEl = el("layouts"), syncEl = el("sync");
const statusEl = el("status"), toolsEl = el("tools"), addSel = el("add-ind") as HTMLSelectElement;
(el("data-badge")).textContent = "MOCK (in-memory)";

interface Cell { chart: ChartController; wrap: HTMLElement; legend: LegendHandle; }
let cells: Cell[] = [];
const memory: { symbol: string; period: string }[] = [];

function defaultsFor(i: number, count: number): { symbol: string; period: string } {
  if (memory[i]) return memory[i];
  const half = Math.max(1, Math.ceil(count / 2));
  return { symbol: SYMBOLS[Math.floor(i / half) % SYMBOLS.length], period: DEFAULT_TF[i % 2] };
}

function buildCell(i: number, t: LayoutTemplate): Cell {
  const wrap = document.createElement("div");
  wrap.className = "cell";
  wrap.style.gridArea = layoutCellArea(t, i);

  const def = defaultsFor(i, t.count);
  const head = document.createElement("div");
  head.className = "cell-head";
  const symSel = selectFrom(SYMBOLS, def.symbol);
  const tfInput = document.createElement("input");
  tfInput.className = "tf"; tfInput.setAttribute("list", "tf-list"); tfInput.value = def.period;
  tfInput.title = "Interval — type any, e.g. 17m";
  head.append(symSel, tfInput, spacer());

  const body = document.createElement("div"); body.className = "cell-body";
  const chartEl = document.createElement("div");
  body.append(chartEl); wrap.append(head, body); gridEl.append(wrap);

  const chart = manager.addChart(chartEl, { symbol: def.symbol, period: def.period });
  wrap.addEventListener("pointerdown", () => manager.setActive(chart));   // the header selects too
  symSel.onchange = () => { remember(i, symSel.value, tfInput.value); void manager.setSymbol(chart, symSel.value); };
  tfInput.onchange = () => {
    const v = tfInput.value.trim();
    try { periodToMs(v); } catch { tfInput.value = chart.periodId; statusEl.textContent = `invalid interval "${v}"`; return; }
    remember(i, symSel.value, v); void manager.setPeriod(chart, v);
  };
  return { chart, wrap, legend: attachLegend(chart) };
}

/** Re-tile for the manager's template: create / drop charts to match its count. */
function applyLayout(): void {
  const t = manager.template;
  for (const c of cells) c.legend.dispose();
  manager.disposeAll();
  cells = [];
  gridEl.innerHTML = "";
  Object.assign(gridEl.style, layoutGridStyle(t));
  for (let i = 0; i < t.count; i++) cells.push(buildCell(i, t));
  render();
}

/** Paint the layout state: active border, maximize, picker, status. */
function render(): void {
  const s = manager.getState();
  cells.forEach((c, i) => {
    c.wrap.classList.toggle("active", i === s.active);
    c.wrap.style.display = s.maximized && i !== s.active ? "none" : "";
  });
  if (s.maximized) Object.assign(gridEl.style, { gridTemplateColumns: "1fr", gridTemplateRows: "1fr", gridTemplateAreas: "" });
  else Object.assign(gridEl.style, layoutGridStyle(manager.template));
  cells.forEach((c, i) => { c.wrap.style.gridArea = s.maximized ? "" : layoutCellArea(manager.template, i); });
  layoutsEl.querySelectorAll(".lay").forEach((b) => b.classList.toggle("active", (b as HTMLElement).dataset.id === s.layout));
  el("max").setAttribute("aria-pressed", String(s.maximized));
  const a = s.cells[s.active];
  statusEl.textContent = `layout ${s.layout} — ${s.cells.length} chart${s.cells.length > 1 ? "s" : ""} · active #${s.active + 1}${a ? ` ${a.symbol} ${a.period}` : ""}`;
}

let lastLayout = manager.getState().layout;
manager.on("change", (s) => {
  if (s.layout !== lastLayout) { lastLayout = s.layout; applyLayout(); return; }
  render();
});

function remember(i: number, symbol: string, period: string): void { memory[i] = { symbol, period }; }

// ---- layout picker ---------------------------------------------------------
for (const p of LAYOUTS) {
  const b = document.createElement("button");
  b.className = "lay"; b.dataset.id = p.id; b.title = p.label ?? p.id;
  Object.assign(b.style, layoutGridStyle(p));
  for (let i = 0; i < p.count; i++) { const c = document.createElement("i"); c.style.gridArea = layoutCellArea(p, i); b.append(c); }
  b.onclick = () => manager.setLayout(p.id);
  layoutsEl.append(b);
}
el("max").onclick = () => manager.setMaximized(!manager.maximized);

// ---- sync panel (LIVE) -----------------------------------------------------
const SYNC_DIMS: { label: string; key: keyof SyncConfig }[] = [
  { label: "Symbol", key: "symbol" }, { label: "Interval", key: "interval" },
  { label: "Crosshair", key: "crosshair" }, { label: "Drawings", key: "drawings" },
  { label: "Indicators", key: "indicators" }, { label: "Time", key: "time" }, { label: "Date range", key: "dateRange" },
];
for (const { label, key } of SYNC_DIMS) {
  const l = document.createElement("label"); l.className = "tgl";
  const cb = document.createElement("input"); cb.type = "checkbox"; cb.checked = !!manager.getSync()[key];
  cb.onchange = () => manager.setSync({ [key]: cb.checked } as Partial<SyncConfig>);
  l.append(cb, document.createTextNode(" " + label));
  syncEl.append(l);
}

// ---- draw toolbar + indicator picker (act on the ACTIVE chart) --------------
const ICON = (d: string) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">${d}</svg>`;
const TOOLS: { id: DrawTool; label: string; icon: string }[] = [
  { id: "trendline", label: "Trend line", icon: ICON('<line x1="4" y1="20" x2="20" y2="4"/>') },
  { id: "hline", label: "Horizontal line", icon: ICON('<line x1="3" y1="12" x2="21" y2="12"/>') },
  { id: "rect", label: "Rectangle", icon: ICON('<rect x="4" y="6" width="16" height="12" rx="1"/>') },
  { id: "fib", label: "Fibonacci", icon: ICON('<line x1="3" y1="5" x2="21" y2="5"/><line x1="3" y1="12" x2="21" y2="12"/><line x1="3" y1="19" x2="21" y2="19"/>') },
];
for (const t of TOOLS) {
  const b = document.createElement("button");
  b.className = "tool"; b.title = t.label + " (active chart)"; b.innerHTML = t.icon;
  b.onclick = () => manager.activeChart?.draw(t.id);
  toolsEl.append(b);
}

const ON_PRICE: [string, number[]][] = [["EMA", [20]], ["SMA", [12, 2]], ["MA", [50]], ["BOLL", [20, 2]], ["SAR", [2, 2, 20]]];
const OWN_PANE = ["VOL", "MACD", "RSI", "KDJ", "CCI", "OBV"];
void studies.list().then((list) => {
  const og = (label: string) => { const g = document.createElement("optgroup"); g.label = label; addSel.append(g); return g; };
  const s = og("Studies");
  for (const st of list) s.append(new Option(st.name, `study:${st.id}`));
  const p = og("On price");
  for (const [n] of ON_PRICE) p.append(new Option(n, `ind:${n}`));
  const o = og("Own pane");
  for (const n of OWN_PANE) o.append(new Option(n, `ind:${n}`));
});
addSel.onchange = () => {
  const chart = manager.activeChart, v = addSel.value;
  addSel.value = "";
  if (!chart || !v) return;
  const [kind, name] = v.split(":");
  if (kind === "study") manager.addStudy(chart, name);
  else {
    const onPrice = ON_PRICE.find(([n]) => n === name);
    manager.addIndicator(chart, name, onPrice ? "main" : chart.createPane({ height: 90 }), onPrice?.[1]);
  }
};

// ---- side panel (Object tree / Data window of the ACTIVE chart) -----------
mountSidePanel(el("side"), manager);

// ---- save / restore the workspace -----------------------------------------
el("save").onclick = () => {
  localStorage.setItem(SAVE_KEY, JSON.stringify(manager.serializeLayout()));
  statusEl.textContent = "workspace saved";
};
el("load").onclick = async () => {
  const raw = localStorage.getItem(SAVE_KEY);
  if (!raw) { statusEl.textContent = "nothing saved yet"; return; }
  const snap = JSON.parse(raw) as GridSnapshot;
  snap.cells.forEach((c, i) => remember(i, c.symbol, c.period));
  if (snap.layout && snap.layout !== manager.getState().layout) manager.setLayout(snap.layout);   // re-tiles
  else applyLayout();
  await manager.restoreLayout(snap);
};

// ---- helpers ---------------------------------------------------------------
function el(id: string): HTMLElement { return document.getElementById(id) as HTMLElement; }
function selectFrom(opts: string[], value: string): HTMLSelectElement {
  const s = document.createElement("select");
  for (const o of opts) { const opt = document.createElement("option"); opt.value = o; opt.textContent = o; if (o === value) opt.selected = true; s.append(opt); }
  return s;
}
function spacer(): HTMLElement { const s = document.createElement("span"); s.className = "spacer"; return s; }

applyLayout();

// debug hook (dev only) — lets the test harness inspect charts/sync
(window as unknown as { __grid: unknown }).__grid = { cells: () => cells, manager };
