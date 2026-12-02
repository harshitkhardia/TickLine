import { describe, it, expect, vi } from "vitest";

// The DOM UI against a fake chart: the settings dialog's Cancel / Defaults semantics, and the
// legend following bars (not just the crosshair) and handing v9's tooltips back on dispose.

vi.mock("klinecharts", () => ({ registerOverlay: () => {}, getSupportedOverlays: () => [] }));

import { openSettings } from "../ui/SettingsDialog";
import { attachLegend } from "../ui/Legend";
import type { ObjectSettings, ChartValues, StudyStyleValue } from "../types";

const SETTINGS: ObjectSettings = {
  schema: {
    id: "cp", name: "CP", overlay: true,
    inputs: [{ kind: "int", key: "n", label: "N", default: 5 }],
    styles: [{ key: "a", label: "A", kind: "line", color: "#111111" }, { key: "b", label: "B", kind: "box", fill: "#222222" }],
  },
  inputs: { n: 7 },
  styles: { a: { color: "#ff0000" } },
};

function fakeChart() {
  let cur: ObjectSettings = structuredClone(SETTINGS);
  const applied: { inputs?: unknown; styles?: Record<string, StudyStyleValue | null> }[] = [];
  const chart = {
    getSettings: () => structuredClone(cur),
    applySettings: (_id: string, p: { inputs?: Record<string, number>; styles?: Record<string, StudyStyleValue | null> }) => {
      applied.push(structuredClone(p));
      if (p.inputs) cur.inputs = { ...cur.inputs, ...p.inputs };
      if (p.styles) for (const [k, v] of Object.entries(p.styles)) { if (v == null) delete cur.styles[k]; else cur.styles[k] = v; }
    },
  };
  return { chart: chart as never, applied, cur: () => cur };
}
const button = (label: string) => [...document.querySelectorAll<HTMLButtonElement>(".tl-dlg button")].find((b) => b.textContent === label)!;

describe("settings dialog", () => {
  it("Cancel with no edits applies nothing", () => {
    const f = fakeChart();
    openSettings(f.chart, "x");
    button("Cancel").click();
    expect(f.applied).toEqual([]);
    expect(document.querySelector(".tl-modal")).toBeNull();
  });

  it("Cancel puts back exactly the overrides it opened with", () => {
    const f = fakeChart();
    openSettings(f.chart, "x");
    f.chart && (f.chart as unknown as { applySettings: Function }).applySettings("x", { styles: { a: { color: "#00ff00" }, b: { fill: "#333333" } } });
    button("Cancel").click();
    expect(f.cur().styles).toEqual({ a: { color: "#ff0000" } });     // "b" had no override: dropped, not frozen at a default
  });

  it("Defaults clears overrides instead of copying today's defaults in", () => {
    const f = fakeChart();
    openSettings(f.chart, "x");
    button("Defaults").click();
    expect(f.applied.slice(-1)[0]).toEqual({ inputs: { n: 5 }, styles: { a: null } });
    expect(f.cur().styles).toEqual({});
    button("Ok").click();
  });

  it("Enter on a focused button doesn't mean OK", () => {
    const f = fakeChart();
    openSettings(f.chart, "x");
    const cancel = button("Cancel");
    cancel.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    expect(document.querySelector(".tl-modal")).not.toBeNull();
    cancel.click();
  });

  it("Esc closes the dialog without reaching the host's own Esc handler", () => {
    const f = fakeChart();
    let hostSaw = 0;
    const host = () => { hostSaw++; };               // e.g. "leave full screen" in QuantPrime
    window.addEventListener("keydown", host);
    openSettings(f.chart, "x");
    button("Cancel").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    window.removeEventListener("keydown", host);
    expect(document.querySelector(".tl-modal")).toBeNull();
    expect(hostSaw).toBe(0);
  });
});

describe("legend", () => {
  function legendChart() {
    const handlers = new Map<string, Set<(e: unknown) => void>>();
    let styles: Record<string, any> = { indicator: { tooltip: { showRule: "follow_cross" } }, candle: { tooltip: { showRule: "none" }, bar: {} } };
    let close = 100;
    const el = document.createElement("div");
    const chart = {
      element: el, symbolId: "NIFTY", periodId: "5m", options: {},
      raw: {
        getStyles: () => styles,
        setStyles: (s: Record<string, any>) => { styles = { indicator: { tooltip: { ...styles.indicator.tooltip, ...s.indicator?.tooltip } }, candle: { ...styles.candle, tooltip: { ...styles.candle.tooltip, ...s.candle?.tooltip } } }; },
      },
      getObjects: () => [{ kind: "indicator", id: "i1", name: "EMA", paneId: "main", params: [20], visible: true }],
      objectTitle: () => "EMA 20",
      paneBounds: () => ({ top: 0, height: 100, width: 100 }),
      valuesAt: (): ChartValues => ({ ts: 1, bar: { ts: 1, open: 1, high: 1, low: 1, close, volume: 0 }, objects: [{ id: "i1", name: "EMA 20", rows: [{ label: "EMA", value: close, precision: 0 }] }] }),
      on: (t: string, h: (e: unknown) => void) => { (handlers.get(t) ?? handlers.set(t, new Set()).get(t)!).add(h); return () => handlers.get(t)!.delete(h); },
      emit: (t: string) => handlers.get(t)?.forEach((h) => h({})),
      setClose: (c: number) => { close = c; },
      styles: () => styles,
    };
    return chart;
  }
  const frame = () => new Promise((r) => requestAnimationFrame(() => r(null)));

  it("re-reads values when the bars change, not only on the crosshair", async () => {
    const c = legendChart();
    const lg = attachLegend(c as never);
    const vals = () => c.element.querySelector(".tl-lg-row:not(.tl-lg-ohlc) .tl-lg-vals")!.textContent;
    expect(vals()).toBe("100");
    c.setClose(105);
    c.emit("barsChange");
    await frame();
    expect(vals()).toBe("105");
    lg.dispose();
  });

  it("hands the host's own tooltip rules back on dispose", () => {
    const c = legendChart();
    const lg = attachLegend(c as never);
    expect(c.styles().indicator.tooltip.showRule).toBe("none");
    lg.dispose();
    expect(c.styles().indicator.tooltip.showRule).toBe("follow_cross");
    expect(c.styles().candle.tooltip.showRule).toBe("none");
    expect(c.element.querySelector(".tl-legend")).toBeNull();
  });
});

describe("settings dialog input groups", () => {
  const headers = () => [...document.querySelectorAll(".tl-dlg-body .tl-sub")].map((e) => e.textContent);
  const open = (inputs: ObjectSettings["schema"]["inputs"]) => {
    const f = fakeChart();
    const s = f.cur();
    s.schema.inputs = inputs;
    (f.chart as unknown as { getSettings: () => ObjectSettings }).getSettings = () => structuredClone(s);
    openSettings(f.chart, "x");
  };
  it("renders a header per group in first-appearance order, ungrouped first", () => {
    open([
      { kind: "int", key: "a", label: "A", default: 1, group: "Zed" },
      { kind: "bool", key: "u", label: "U", default: true },
      { kind: "int", key: "b", label: "B", default: 1, group: "Alpha" },
      { kind: "int", key: "c", label: "C", default: 1, group: "Zed" },
    ]);
    expect(headers()).toEqual(["Zed", "Alpha"]);
    expect([...document.querySelectorAll(".tl-dlg-body label")].map((l) => l.textContent)).toEqual(["U", "A", "C", "B"]);
    button("Cancel").click();
  });
  it("lists a `when` input (and its header) only while one of its switches is on", () => {
    open([
      { kind: "bool", key: "n", label: "Enable", default: true, group: "Enable" },
      { kind: "bool", key: "m", label: "Other", default: false, group: "Enable" },
      { kind: "int", key: "a", label: "A", default: 1, group: "Rules", when: ["m", "k"] },
    ]);
    const box = () => document.getElementById("tl-in-m") as HTMLInputElement;
    expect(headers()).toEqual(["Enable"]);
    box().click();
    expect(headers()).toEqual(["Enable", "Rules"]);
    expect(document.activeElement).toBe(box());
    box().click();
    expect(headers()).toEqual(["Enable"]);
    button("Cancel").click();
  });
  it("renders no header when nothing is grouped", () => {
    open([{ kind: "int", key: "a", label: "A", default: 1 }]);
    expect(headers()).toEqual([]);
    button("Cancel").click();
  });
});
