import { describe, it, expect, beforeEach, vi } from "vitest";

// --- Mock klinecharts: capture the calls ChartController makes so we can assert
// the isStack rule (A1) and main->candle_pane mapping (A2) without a real chart.
type Call = { method: string; args: any[] };

function makeChartSpy() {
  const calls: Call[] = [];
  const log = (method: string) => (...args: any[]) => {
    calls.push({ method, args });
    // createIndicator returns the pane id it was asked to use.
    if (method === "createIndicator") {
      const paneOpts = args[2];
      return paneOpts?.id ?? "candle_pane";
    }
    if (method === "createOverlay") return "overlay_1";
    return undefined;
  };
  const chart: any = {
    applyNewData: log("applyNewData"), updateData: log("updateData"),
    clearData: log("clearData"), setLoadDataCallback: log("setLoadDataCallback"),
    createIndicator: log("createIndicator"), removeIndicator: log("removeIndicator"),
    createOverlay: log("createOverlay"), overrideOverlay: log("overrideOverlay"),
    removeOverlay: log("removeOverlay"), getOverlayById: () => null,
    subscribeAction: log("subscribeAction"), unsubscribeAction: () => {},
    setPaneOptions: log("setPaneOptions"), getVisibleRange: () => ({ from: 0, to: 100 }),
    setBarSpace: log("setBarSpace"), scrollToTimestamp: log("scrollToTimestamp"),
    zoomAtTimestamp: log("zoomAtTimestamp"), setTimezone: log("setTimezone"),
    resize: log("resize"), setStyles: log("setStyles"),
    scrollByDistance: log("scrollByDistance"), scrollToDataIndex: log("scrollToDataIndex"), getBarSpace: () => 10,
    getDataList: () => chart.__data ?? [], __data: [] as any[], __initOpts: null as any,
  };
  return { chart, calls };
}

let spy: ReturnType<typeof makeChartSpy>;
vi.mock("klinecharts", () => ({
  init: (_el: unknown, o: unknown) => { spy.chart.__initOpts = o; return spy.chart; },
  dispose: () => {},
  LoadDataType: { Init: "init", Forward: "forward", Backward: "backward" },
  ActionType: {
    OnCrosshairChange: "onCrosshairChange", OnVisibleRangeChange: "onVisibleRangeChange",
    OnCandleBarClick: "onCandleBarClick",
  },
}));

import { createChart } from "../ChartController";

function fresh(): { chart: ReturnType<typeof createChart>; calls: Call[] } {
  spy = makeChartSpy();
  const div = document.createElement("div");
  const chart = createChart(div, { datafeed: { getBars: async () => [], subscribe: () => () => {} } } as never);
  return { chart, calls: spy.calls };
}

describe("ChartController.addIndicator — isStack rule (A1) + main->candle_pane (A2)", () => {
  beforeEach(() => { spy = makeChartSpy(); });

  it("overlays EMA on the main pane with isStack=true and pane id 'candle_pane'", () => {
    const { chart, calls } = fresh();
    chart.addIndicator("EMA", "main", [20, 50]);
    const c = calls.find((x) => x.method === "createIndicator")!;
    expect(c.args[0]).toEqual({ name: "EMA", calcParams: [20, 50], visible: true });
    expect(c.args[1]).toBe(true);            // isStack: overlay on candles
    expect(c.args[2]).toEqual({ id: "candle_pane" }); // "main" -> candle_pane
  });

  it("defaults paneId to the candle pane (overlay, stack=true) when omitted", () => {
    const { chart, calls } = fresh();
    chart.addIndicator("BOLL");
    const c = calls.find((x) => x.method === "createIndicator")!;
    expect(c.args[1]).toBe(true);
    expect(c.args[2]).toEqual({ id: "candle_pane" });
  });

  it("puts a sub-pane indicator (VOL) into a created pane with isStack=false", () => {
    const { chart, calls } = fresh();
    const paneId = chart.createPane({ height: 120 });
    chart.addIndicator("VOL", paneId);
    const c = calls.find((x) => x.method === "createIndicator" && x.args[2]?.id === paneId)!;
    expect(c.args[1]).toBe(false);           // standalone pane, no stack
    expect(c.args[2].id).toBe(paneId);
  });
});

describe("ChartController overlay registry (B4) — draw/serialize/restore", () => {
  beforeEach(() => { spy = makeChartSpy(); });

  it("serialize() reflects drawings pushed via draw()", () => {
    const { chart } = fresh();
    chart.draw("trendline", [{ ts: 1, value: 10 }, { ts: 2, value: 20 }]);
    const snap = chart.serialize();
    expect(snap.version).toBe(1);
    expect(snap.drawings).toHaveLength(1);
    expect(snap.drawings[0].tool).toBe("trendline");
    expect(snap.drawings[0].points).toEqual([{ ts: 1, value: 10 }, { ts: 2, value: 20 }]);
  });

  it("clearDrawings empties the serialized layout", () => {
    const { chart } = fresh();
    chart.draw("rect", [{ ts: 1, value: 10 }, { ts: 2, value: 20 }]);
    chart.clearDrawings();
    expect(chart.serialize().drawings).toHaveLength(0);
  });

  it("restore() re-creates drawings via draw()", () => {
    const { chart, calls } = fresh();
    chart.restore({
      version: 1, drawings: [
        { id: "x", tool: "hline", points: [{ ts: 1, value: 99 }] },
      ], panes: [], seriesSpecs: [], viewRange: { from: 0, to: 100 },
    });
    // restore -> clearDrawings (removeOverlay no-arg) + one createOverlay for the hline
    const overlays = calls.filter((x) => x.method === "createOverlay");
    expect(overlays.length).toBeGreaterThanOrEqual(1);
  });
});

describe("ChartController events (A3) — on() wires subscribeAction", () => {
  beforeEach(() => { spy = makeChartSpy(); });

  it("subscribes to OnCrosshairChange only when a crosshairMove handler is added", () => {
    const { chart, calls } = fresh();
    const off = chart.on("crosshairMove", () => {});
    const subs = calls.filter((x) => x.method === "subscribeAction");
    expect(subs).toHaveLength(1);
    expect(subs[0].args[0]).toBe("onCrosshairChange");
    off();
  });

  it("setTimezone forwards to v9 (v1, D-T5)", () => {
    const { chart, calls } = fresh();
    chart.setTimezone("Asia/Kolkata");
    expect(calls.some((x) => x.method === "setTimezone" && x.args[0] === "Asia/Kolkata")).toBe(true);
  });
});

describe("ChartController drawing lifecycle events (Step 2)", () => {
  beforeEach(() => { spy = makeChartSpy(); });

  it("emits drawingCreated immediately for a programmatic draw (points given)", () => {
    const { chart } = fresh();
    let created: any = null;
    chart.on("drawingCreated", (e) => { created = e; });
    chart.draw("hline", [{ ts: 100, value: 50 }]);
    expect(created).toMatchObject({ id: "overlay_1", tool: "hline", points: [{ ts: 100, value: 50 }] });
    expect(created.style.line.color).toBeTruthy(); // the drawing's full style rides along (sync / save)
  });

  it("onDrawEnd callback converts v9 {timestamp,value} -> TickLine {ts,value} and emits drawingCreated", () => {
    const { chart, calls } = fresh();
    let created: any = null;
    chart.on("drawingCreated", (e) => { created = e; });
    chart.draw("segment"); // interactive (no points) -> no immediate emit
    expect(created).toBeNull();
    // grab the handlers passed to createOverlay and simulate the engine firing onDrawEnd
    const createCall = calls.find((c) => c.method === "createOverlay")!;
    const handlers = createCall.args[0] as { onDrawEnd: (e: any) => boolean };
    handlers.onDrawEnd({ overlay: { id: "overlay_1", points: [{ timestamp: 200, value: 99 }, { timestamp: 300, value: 77 }] } });
    expect(created).toMatchObject({ id: "overlay_1", tool: "segment", points: [{ ts: 200, value: 99 }, { ts: 300, value: 77 }] });
  });

  it("onPressedMoveEnd emits drawingModified; onRemoved emits drawingRemoved", () => {
    const { chart, calls } = fresh();
    let modified: any = null, removed: any = null;
    chart.on("drawingModified", (e) => { modified = e; });
    chart.on("drawingRemoved", (e) => { removed = e; });
    chart.draw("rect", [{ ts: 1, value: 10 }, { ts: 2, value: 20 }]);
    const handlers = calls.find((c) => c.method === "createOverlay")!.args[0] as any;
    handlers.onPressedMoveEnd({ overlay: { id: "overlay_1", points: [{ timestamp: 1, value: 5 }] } });
    expect(modified.tool).toBe("rect");
    expect(modified.points).toEqual([{ ts: 1, value: 5 }]);
    handlers.onRemoved({ overlay: { id: "overlay_1" } });
    expect(removed).toEqual({ id: "overlay_1" });
  });

  it("restore() re-creates drawings WITHOUT emitting drawingCreated (silent bulk rehydrate)", () => {
    const { chart } = fresh();
    let count = 0;
    chart.on("drawingCreated", () => { count++; });
    chart.restore({
      version: 1, drawings: [{ id: "x", tool: "hline", points: [{ ts: 1, value: 1 }] }],
      panes: [], seriesSpecs: [], viewRange: { from: 0, to: 1 },
    });
    expect(count).toBe(0);
  });

  it("a drawing still being placed (no points yet) is not saved, and empty saves don't restore", () => {
    const { chart, calls } = fresh();
    chart.draw("fib");                                        // interactive: no points until placed
    expect(chart.serialize().drawings).toHaveLength(0);
    const before = calls.filter((c) => c.method === "createOverlay").length;
    chart.restore({ version: 1, drawings: [{ id: "x", tool: "fib", points: [] }], panes: [], seriesSpecs: [], viewRange: null } as never);
    expect(calls.filter((c) => c.method === "createOverlay").length).toBe(before);
  });

  it("clearDrawings emits drawingRemoved for each known drawing", () => {
    const { chart } = fresh();
    const removed: string[] = [];
    chart.on("drawingRemoved", (e) => { removed.push(e.id); });
    chart.draw("hline", [{ ts: 1, value: 1 }]);
    chart.clearDrawings();
    expect(removed).toContain("overlay_1");
  });
});

describe("ChartController — bounded (historical/replay) feeds", () => {
  const END = Date.UTC(2025, 5, 30, 10, 0);
  const START = END - 60 * 86_400_000;

  function bounded() {
    spy = makeChartSpy();
    const getBars = vi.fn(async (_s: string, _p: string, from: number, to: number) =>
      [{ ts: Math.max(from, START), open: 1, high: 1, low: 1, close: 1, volume: 0 }, { ts: Math.min(to, END), open: 1, high: 1, low: 1, close: 1, volume: 0 }]);
    const subscribe = vi.fn(() => () => {});
    const chart = createChart(document.createElement("div"), {
      datafeed: { getBars, subscribe, getRange: () => ({ from: START, to: END }) },
    } as never);
    return { chart, getBars, subscribe, calls: spy.calls };
  }

  it("opens at the feed's END (not Date.now()) and subscribes", async () => {
    const { chart, getBars, subscribe } = bounded();
    await chart.setSymbol("NIFTY");
    const [, , from, to] = getBars.mock.calls[0];
    expect(to).toBe(END);
    expect(to - from).toBe(7 * 86_400_000);
    expect(subscribe).toHaveBeenCalledTimes(1);
  });

  it("jumpTo() reloads a window centred on ts and does not subscribe mid-history", async () => {
    const { chart, getBars, subscribe, calls } = bounded();
    await chart.setSymbol("NIFTY");
    const ts = START + 20 * 86_400_000;
    await chart.jumpTo(ts);
    const [, , from, to] = getBars.mock.calls[1];
    expect(from).toBe(ts - 3.5 * 86_400_000);
    expect(to).toBe(ts + 3.5 * 86_400_000);
    expect(subscribe).toHaveBeenCalledTimes(1); // only the initial at-end load
    // the spy never stores data, so centring falls back to scrollToTimestamp(ts)
    expect(calls.filter((c) => c.method === "scrollToTimestamp").slice(-1)[0].args[0]).toBe(ts);
  });

  it("pages NEWER bars on Backward for bounded feeds; answers empty for live feeds", async () => {
    const { chart, getBars, calls } = bounded();
    await chart.setSymbol("NIFTY");
    const cb = calls.find((c) => c.method === "setLoadDataCallback")!.args[0];
    const after = END - 2 * 86_400_000;
    // already live at the feed's end (replay catch-up): append, but keep the view pinned right
    const pinned = vi.fn();
    cb({ type: "backward", data: { timestamp: after }, callback: pinned });
    await new Promise((r) => setTimeout(r, 0));
    expect(pinned.mock.calls[0][0].length).toBe(2);
    expect(calls.some((c) => c.method === "scrollByDistance")).toBe(false);
    // opened mid-history (jumpTo, not live): page newer bars and hold the view in place
    await chart.jumpTo(START + 20 * 86_400_000);
    const done = vi.fn();
    cb({ type: "backward", data: { timestamp: after }, callback: done });
    await new Promise((r) => setTimeout(r, 0));
    expect(getBars.mock.calls.slice(-1)[0].slice(2)).toEqual([after + 1, after + 7 * 86_400_000]);
    expect(done.mock.calls[0][1]).toBe(false); // reached END -> no more
    // view held in place: scrolled back by the 2 appended bars x barSpace 10
    expect(calls.filter((c) => c.method === "scrollByDistance").slice(-1)[0].args[0]).toBe(20);
    // live feed (no getRange): Backward stays empty
    const live = fresh();
    await live.chart.setSymbol("X");
    const liveCb = live.calls.find((c) => c.method === "setLoadDataCallback")!.args[0];
    const liveDone = vi.fn();
    liveCb({ type: "backward", data: { timestamp: after }, callback: liveDone });
    expect(liveDone).toHaveBeenCalledWith([], false);
  });

  it("history: opens on the newest N bars, pages N more, and stops at the cap", async () => {
    spy = makeChartSpy();
    const M = 60_000;
    // a feed that ignores countBack: TickLine keeps the newest N itself
    const getBars = vi.fn(async (_s: string, _p: string, _from: number, to: number, _n?: number) =>
      Array.from({ length: 10 }, (_, i) => ({ ts: to - (9 - i) * M, open: 1, high: 1, low: 1, close: 1, volume: 0 })));
    const chart = createChart(document.createElement("div"), {
      datafeed: { getBars, subscribe: () => () => {}, getRange: () => ({ from: START, to: END }) },
      history: { bars: () => 4, max: 6 },
    } as never);
    await chart.setSymbol("NIFTY");
    expect(getBars.mock.calls[0][4]).toBe(4);
    const first = spy.calls.find((c) => c.method === "applyNewData")!.args;
    expect(first[0]).toHaveLength(4);
    expect(first[1]).toBe(true);                               // older bars exist, under the cap
    const cb = spy.calls.find((c) => c.method === "setLoadDataCallback")!.args[0];
    spy.chart.__data = first[0];
    const page = vi.fn();
    cb({ type: "forward", data: { timestamp: first[0][0].timestamp }, callback: page });
    await new Promise((r) => setTimeout(r, 0));
    expect(getBars.mock.calls[1][4]).toBe(2);                   // clipped to the cap (6 - 4)
    expect(page.mock.calls[0][0]).toHaveLength(2);
    expect(page.mock.calls[0][1]).toBe(false);                  // at the cap: no more
    spy.chart.__data = [...page.mock.calls[0][0], ...first[0]];
    const capped = vi.fn();
    cb({ type: "forward", data: { timestamp: spy.chart.__data[0].timestamp }, callback: capped });
    expect(capped).toHaveBeenCalledWith([], false);
    expect(getBars).toHaveBeenCalledTimes(2);
  });

  it("click: a tap anywhere on the price pane emits its bar time; a drag (pan) does not", () => {
    const { chart } = fresh();
    spy.chart.getSize = () => ({ left: 0, top: 0, width: 500, height: 300 });
    spy.chart.convertFromPixel = ([p]: any[]) => [{ timestamp: 1_000_000 + p.x, value: 100 + p.y }];
    const clicks: any[] = [];
    chart.on("click", (e) => clicks.push(e));
    const el = chart.element;
    const press = (x0: number, x1: number) => {
      el.dispatchEvent(new MouseEvent("pointerdown", { clientX: x0, clientY: 50 }));
      el.dispatchEvent(new MouseEvent("pointerup", { clientX: x1, clientY: 50 }));
    };
    press(120, 121);                          // empty space between candles: still a click
    press(120, 220);                          // a pan
    press(600, 600);                          // on the price axis, outside the pane
    expect(clicks).toEqual([{ ts: 1_000_121, value: 150 }]);
  });

  it("a synced time outside the view shows an edge hint on that side; in view hides it", () => {
    const { chart } = fresh();
    spy.chart.getSize = () => ({ left: 0, top: 0, width: 500, height: 300 });
    spy.chart.__data = [5, 6, 7].map((m) => ({ timestamp: m * 60_000, open: 1, high: 1, low: 1, close: 1, volume: 0 }));
    spy.chart.getVisibleRange = () => ({ from: 0, to: 3 });
    const hint = () => chart.element.querySelector<HTMLDivElement>("div[style*='pointer-events']");
    chart.setCrosshair(60_000);               // before the first bar in view
    expect(hint()?.textContent?.startsWith("◀")).toBe(true);
    chart.setCrosshair(60 * 60_000);          // after the last
    expect(hint()?.textContent?.endsWith("▶")).toBe(true);
    chart.setCrosshair(6 * 60_000);           // in view
    expect(hint()?.style.display).toBe("none");
  });

  it("touch on the price axis scales it (v9 only does this for a mouse)", () => {
    const { chart } = fresh();
    let range = { from: 100, to: 200, range: 100, realFrom: 100, realTo: 200, realRange: 100 };
    const axis = { getRange: () => range, getScrollZoomEnabled: () => true, convertToRealValue: (v: number) => v, setRange: (r: typeof range) => { range = r; } };
    spy.chart.getSize = (_id: string, pos?: string) => (pos === "yAxis" ? { left: 500, top: 0, width: 60, height: 300 } : null);
    spy.chart.getDrawPaneById = () => ({ getAxisComponent: () => axis });
    const el = chart.element;
    const ptr = (type: string, y: number, pointerType = "touch") => {
      const e = new MouseEvent(type, { clientX: 530, clientY: y, cancelable: true });
      Object.defineProperties(e, { pointerType: { value: pointerType }, pointerId: { value: 1 } });
      el.dispatchEvent(e);
    };
    ptr("pointerdown", 100); ptr("pointermove", 260); ptr("pointerup", 260);    // drag down 160 px
    expect(range.range).toBeCloseTo(100 * Math.E);                              // compressed: wider range
    expect((range.from + range.to) / 2).toBeCloseTo(150);                       // about the centre
    const wide = range.range;
    ptr("pointerdown", 260); ptr("pointermove", 100); ptr("pointerup", 100);    // drag back up
    expect(range.range).toBeCloseTo(wide / Math.E);
    ptr("pointerdown", 100, "mouse"); ptr("pointermove", 260, "mouse");         // a mouse: v9 handles it
    expect(range.range).toBeCloseTo(wide / Math.E);
  });

  it("theme 'dark' passes TickLine's full palette to init and paints the background", () => {
    spy = makeChartSpy();
    const div = document.createElement("div");
    const chart = createChart(div, { datafeed: { getBars: async () => [], subscribe: () => () => {} }, theme: "dark" } as never);
    expect(spy.chart.__initOpts.styles.candle.bar.upColor).toBe("#26a69a");
    expect(div.style.background).not.toBe("");
    chart.setTheme("light");
    expect(spy.calls.some((c) => c.method === "setStyles")).toBe(true);
  });

  it("setMarkers no longer throws and creates a tlMarker overlay for a loaded bar", () => {
    const { chart, calls } = fresh();
    spy.chart.__data = [{ timestamp: 1000, open: 1, high: 2, low: 0.5, close: 1.5, volume: 0 }];
    chart.setMarkers([{ ts: 1000, position: "belowBar", shape: "arrowUp" }]);
    const c = calls.find((x) => x.method === "createOverlay" && x.args[0].name === "tlMarker")!;
    expect(c.args[0].points).toEqual([{ timestamp: 1000, value: 0.5 }]);
  });
});
