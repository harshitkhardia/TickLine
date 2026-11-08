import { describe, it, expect, vi, afterEach } from "vitest";

// TradingView keymap: combo parsing, routing to the active chart, keys left alone when nothing
// acts (inputs, no selection, no host handler), scope, and the go-to-date timezone maths.

vi.mock("klinecharts", () => ({ registerOverlay: () => {}, getSupportedOverlays: () => [] }));

import { attachShortcuts, comboOf, formatKeys, parseInterval, type ShortcutHandle } from "../shortcuts";
import { zonedToEpoch } from "../ui/GoToDate";

function fakeChart(selected: string | null = null) {
  const calls: string[] = [];
  const scale = { log: false, percent: false, invert: false };
  const chart = {
    selectedDrawing: selected,
    drawingsAreHidden: false,
    scrollBars: (n: number) => calls.push(`scroll ${n}`),
    zoom: (s: number) => calls.push(`zoom ${s > 1 ? "in" : "out"}`),
    resetView: () => calls.push("reset"),
    draw: (t: string) => calls.push(`draw ${t}`),
    cancelDrawing: () => false,
    removeDrawing: (id: string) => calls.push(`remove ${id}`),
    nudgeDrawing: (id: string, bars: number) => calls.push(`nudge ${id} ${bars}`),
    getPriceScale: () => ({ ...scale }),
    setPriceScale: (p: Partial<typeof scale>) => { Object.assign(scale, p); calls.push(`scale ${JSON.stringify(p)}`); },
    setDrawingsHidden: (h: boolean) => calls.push(`hide ${h}`),
    setPeriod: (p: string) => { calls.push(`period ${p}`); return Promise.resolve(); },
    element: document.body,
  };
  return { chart: chart as never, calls };
}

const press = (code: string, mods: Partial<KeyboardEventInit> = {}, target: EventTarget = document.body) => {
  const e = new KeyboardEvent("keydown", { code, key: code.replace(/^Key/, "").toLowerCase(), bubbles: true, cancelable: true, ...mods });
  target.dispatchEvent(e);
  return e;
};

let handle: ShortcutHandle | null = null;
afterEach(() => { handle?.dispose(); handle = null; document.body.innerHTML = ""; });

describe("comboOf / formatKeys", () => {
  it("reads letters from code, so Option/Alt on a Mac still spells the letter", () => {
    expect(comboOf(new KeyboardEvent("keydown", { code: "KeyT", key: "†", altKey: true }))).toBe("Alt+T");
    expect(comboOf(new KeyboardEvent("keydown", { code: "KeyH", ctrlKey: true, altKey: true }))).toBe("Mod+Alt+H");
    expect(comboOf(new KeyboardEvent("keydown", { code: "ArrowUp", metaKey: true }))).toBe("Mod+Up");
    expect(comboOf(new KeyboardEvent("keydown", { code: "Slash", key: "?", shiftKey: true }))).toBe("Shift+/");
  });
  it("formats for help screens", () => {
    expect(formatKeys("Mod+Alt+H", false)).toBe("Ctrl + Alt + H");
    expect(formatKeys("Mod+Up", true)).toBe("⌘ + ↑");
  });
});

describe("attachShortcuts", () => {
  it("routes TradingView keys to the active chart", () => {
    const f = fakeChart();
    handle = attachShortcuts({ chart: () => f.chart });
    press("KeyT", { altKey: true });
    press("KeyR", { altKey: true, shiftKey: true });
    press("KeyR", { altKey: true });
    press("ArrowLeft");
    press("ArrowUp", { ctrlKey: true });
    press("KeyL", { altKey: true });
    press("KeyH", { ctrlKey: true, altKey: true });
    expect(f.calls).toEqual(["draw trendline", "draw rect", "reset", "scroll 1", "zoom in", 'scale {"log":true}', "hide true"]);
  });

  it("arrows move the selected drawing instead of the chart; Delete removes it", () => {
    const f = fakeChart("d1");
    handle = attachShortcuts({ chart: () => f.chart });
    press("ArrowRight");
    press("Delete", { key: "Delete" });
    expect(f.calls).toEqual(["nudge d1 1", "remove d1"]);
  });

  it("leaves a key alone when nothing acts on it", () => {
    const f = fakeChart();
    handle = attachShortcuts({ chart: () => f.chart });
    const input = document.body.appendChild(document.createElement("input"));
    expect(press("KeyT", { altKey: true }, input).defaultPrevented).toBe(false);   // typing in an input
    expect(press("Delete", { key: "Delete" }).defaultPrevented).toBe(false);        // no selected drawing
    expect(press("Escape", { key: "Escape" }).defaultPrevented).toBe(false);        // nothing being drawn: host Esc still works
    expect(press("ArrowDown", { shiftKey: true }).defaultPrevented).toBe(false);    // replay key with no host handler
    expect(f.calls).toEqual([]);
  });

  it("host actions bind replay keys and can override built-ins", () => {
    const f = fakeChart();
    const host: string[] = [];
    handle = attachShortcuts({
      chart: () => f.chart,
      actions: { replayToggle: () => { host.push("toggle"); }, replayStep: () => { host.push("step"); }, resetView: () => false },
    });
    press("ArrowDown", { shiftKey: true });
    press("ArrowRight", { shiftKey: true });
    const e = press("KeyR", { altKey: true });     // host returned false: not handled
    expect(host).toEqual(["toggle", "step"]);
    expect(e.defaultPrevented).toBe(false);
    expect(f.calls).toEqual([]);
  });

  it("with a scope, acts only after the pointer goes into it", () => {
    const f = fakeChart();
    const scope = document.body.appendChild(document.createElement("div"));
    const outside = document.body.appendChild(document.createElement("div"));
    handle = attachShortcuts({ chart: () => f.chart, scope });
    press("ArrowLeft");
    scope.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    press("ArrowLeft");
    outside.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    press("ArrowLeft");
    expect(f.calls).toEqual(["scroll 1"]);
  });
});

describe("interval typing", () => {
  const type = (keys: string) => { for (const k of keys.split(" ")) document.body.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); };
  const box = () => document.querySelector(".tl-ivl");

  it("parses what TradingView accepts", () => {
    expect(parseInterval("5")).toBe("5m");
    expect(parseInterval("15m")).toBe("15m");
    expect(parseInterval("60")).toBe("1h");
    expect(parseInterval("240m")).toBe("4h");
    expect(parseInterval("1H")).toBe("1h");
    expect(parseInterval("30s")).toBe("30s");
    expect(parseInterval("120s")).toBe("2m");
    expect(parseInterval("1d")).toBe("1d");
    expect(parseInterval("2w")).toBe("2w");
    expect(parseInterval("0")).toBeNull();
    expect(parseInterval("")).toBeNull();
    expect(parseInterval("h")).toBeNull();
  });

  it("a unit letter applies at once; Enter applies minutes; the box shows meanwhile", () => {
    const f = fakeChart();
    handle = attachShortcuts({ chart: () => f.chart });
    type("1");
    expect(box()?.textContent).toContain("1");
    type("h");
    expect(box()).toBeNull();
    type("1 5 Enter");
    type("3 0 s");
    type("6 0 Enter");
    type(", 4 h");
    expect(f.calls).toEqual(["period 1h", "period 15m", "period 30s", "period 1h", "period 4h"]);
  });

  it("Esc and Backspace edit or drop the box without changing anything", () => {
    const f = fakeChart();
    handle = attachShortcuts({ chart: () => f.chart });
    type("5 Escape");
    type("2 Backspace");
    expect(box()).toBeNull();
    type("1 5 Backspace Enter");
    expect(f.calls).toEqual(["period 1m"]);
  });

  it("refuses intervals the screen doesn't offer, or the host refuses, and says so", () => {
    const f = fakeChart();
    const asked: string[] = [];
    handle = attachShortcuts({ chart: () => f.chart, intervals: ["1m", "5m", "1h"], onInterval: (p) => { asked.push(p); return p !== "1h"; } });
    type("7 m");
    expect(box()?.classList.contains("tl-err")).toBe(true);
    expect(box()?.textContent).toContain("isn't offered");
    type("Escape 1 h");
    expect(box()?.textContent).toContain("can't be set");
    type("Escape 5 Enter");
    expect(asked).toEqual(["1h", "5m"]);
    expect(f.calls).toEqual([]);   // the host's onInterval replaced setPeriod
  });

  it("digits with a modifier, or typed into an input, never open the box", () => {
    const f = fakeChart();
    handle = attachShortcuts({ chart: () => f.chart });
    document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "1", ctrlKey: true, bubbles: true }));
    const input = document.body.appendChild(document.createElement("input"));
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "5", bubbles: true }));
    expect(box()).toBeNull();
  });
});

describe("zonedToEpoch", () => {
  it("reads the wall-clock time in the chart's timezone", () => {
    expect(zonedToEpoch("2026-04-20T11:20", "Asia/Kolkata")).toBe(Date.UTC(2026, 3, 20, 5, 50));
    expect(zonedToEpoch("2026-04-20T11:20", "UTC")).toBe(Date.UTC(2026, 3, 20, 11, 20));
    expect(zonedToEpoch("nonsense", "UTC")).toBeNaN();
  });
});
