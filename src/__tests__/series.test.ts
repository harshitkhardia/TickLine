// Tier-2 host-computed series (plotSeries / updateSeries / removeSeries / movePaneSeries,
// serialize + restore of SeriesSource-backed specs). klinecharts is mocked: each registered
// template's calc() is run against fake bars to check timestamp alignment and gaps.
import { describe, it, expect, vi } from "vitest";

type Call = { method: string; args: any[] };
const templates = new Map<string, any>();
let spy: { chart: any; calls: Call[] };
function makeChartSpy() {
  const calls: Call[] = [];
  const log = (method: string) => (...args: any[]) => { calls.push({ method, args }); return undefined; };
  const chart: any = {
    applyNewData: log("applyNewData"), updateData: log("updateData"), clearData: log("clearData"),
    setLoadDataCallback: (cb: any) => { chart.__load = cb; },
    createIndicator: (t: any, s: any, p: any) => { calls.push({ method: "createIndicator", args: [t, s, p] }); return p?.id ?? "candle_pane"; },
    removeIndicator: log("removeIndicator"), overrideIndicator: log("overrideIndicator"),
    createOverlay: () => "o1", overrideOverlay: log("overrideOverlay"), removeOverlay: log("removeOverlay"),
    subscribeAction: () => {}, setPaneOptions: log("setPaneOptions"), getVisibleRange: () => ({ from: 0, to: 0 }),
    setBarSpace: () => {}, scrollToTimestamp: () => {}, scrollToDataIndex: () => {}, scrollByDistance: () => {},
    getBarSpace: () => 10, resize: () => {}, setStyles: () => {}, setTimezone: () => {},
    getDataList: () => [], __load: null as any,
  };
  return { chart, calls };
}
vi.mock("klinecharts", () => ({
  init: () => spy.chart,
  dispose: () => {},
  registerIndicator: (t: any) => { templates.set(t.name, t); },
  LoadDataType: { Init: "init", Forward: "forward", Backward: "backward" },
  ActionType: { OnCrosshairChange: "c", OnVisibleRangeChange: "v", OnCandleBarClick: "k" },
}));

import { createChart } from "../ChartController";
import type { SeriesSource } from "../adapters";

const bars = [1000, 2000, 3000, 4000].map((t) => ({ timestamp: t, open: 1, high: 1, low: 1, close: 1 }));
function mount(series?: SeriesSource) {
  spy = makeChartSpy();
  const datafeed = { getBars: async () => [], subscribe: () => () => {} };
  return createChart(document.createElement("div"), { datafeed, series } as never);
}
const calc = (name: string) => templates.get(name).calc(bars).map((r: any) => r.v);
const nameOf = () => { const c = spy.calls.filter((x) => x.method === "createIndicator"); return c[c.length - 1].args[0].name as string; };

describe("plotSeries", () => {
  it("overlays on the main pane (stacked) and aligns values by timestamp, gaps where missing", () => {
    const c = mount();
    const id = c.plotSeries("main", [{ ts: 1000, value: 10, confirmed: true }, { ts: 3000, value: 30, confirmed: true }],
      { label: "EMA 9", color: "#f59e0b" });
    expect(id).toMatch(/^series_/);
    const call = spy.calls.find((x) => x.method === "createIndicator")!;
    expect(call.args[1]).toBe(true);
    expect(call.args[2]).toEqual({ id: "candle_pane" });
    expect(calc(nameOf())).toEqual([10, undefined, 30, undefined]);
    expect(c.listSeries()).toEqual([{ id, label: "EMA 9", paneId: "candle_pane" }]);
  });

  it("puts a sub-pane series in its own (non-stacked) pane with the recorded height", () => {
    const c = mount();
    const pane = c.createPane({ height: 90 });
    c.plotSeries(pane, [], { label: "RSI 14" });
    const call = spy.calls.find((x) => x.method === "createIndicator")!;
    expect(call.args[1]).toBe(false);
    expect(spy.calls.some((x) => x.method === "setPaneOptions" && x.args[0].height === 90)).toBe(true);
  });

  it("gives each series its own template name (v9 keys indicators by name per pane)", () => {
    const c = mount();
    c.plotSeries("main", [], { label: "a" }); const n1 = nameOf();
    c.plotSeries("main", [], { label: "b" }); const n2 = nameOf();
    expect(n1).not.toBe(n2);
  });

  it("rejects a series without a label on the error channel", () => {
    const c = mount();
    const errs: any[] = [];
    c.on("error", (e) => errs.push(e));
    expect(c.plotSeries("main", [], {} as never)).toBe("");
    expect(errs[0]).toMatchObject({ kind: "series", op: "plotSeries", retryable: false });
  });

  it("legend shows the label and the value under the cursor, without calcParams", () => {
    mount().plotSeries("main", [{ ts: 2000, value: 21.5, confirmed: true }], { label: "VWAP", precision: 1 });
    const t = templates.get(nameOf());
    const tip = t.createTooltipDataSource({ indicator: { result: [{ v: undefined }, { v: 21.5 }] }, crosshair: { dataIndex: 1 } });
    expect(tip.name).toBe("VWAP");
    expect(tip.calcParamsText).toBe("");
    expect(tip.values[0].value.text).toBe("21.5");
  });

  it("draws a histogram series as bars from zero", () => {
    mount().plotSeries("main", [], { label: "hist", type: "histogram" });
    const inst = spy.calls.filter((x) => x.method === "createIndicator").pop()!.args[0];
    expect(inst.figures[0]).toMatchObject({ type: "bar", baseValue: 0 });
    expect(inst.shortName).toBe("hist");
  });

  it("reuses pooled indicator names: a removed series frees its name and its points", () => {
    const c = mount();
    const a = c.plotSeries("main", [{ ts: 1000, value: 1, confirmed: true }], { label: "a" });
    const nameA = nameOf();
    const before = templates.size;
    c.removeSeries(a);
    c.plotSeries("main", [{ ts: 2000, value: 2, confirmed: true }], { label: "b" });
    expect(nameOf()).toBe(nameA);                        // same template, no new registration
    expect(templates.size).toBe(before);
    expect(calc(nameA)).toEqual([undefined, 2, undefined, undefined]); // a's points are gone
  });

  it("dispose releases every series name", () => {
    const c = mount();
    c.plotSeries("main", [], { label: "x" });
    const n = nameOf();
    c.dispose();
    const d = mount();
    d.plotSeries("main", [], { label: "y" });
    expect(nameOf()).toBe(n);
  });
});

describe("updateSeries / removeSeries / movePaneSeries", () => {
  it("upserts by timestamp, clears on non-finite, and forces a recalc via calcParams", () => {
    const c = mount();
    const id = c.plotSeries("main", [{ ts: 1000, value: 1, confirmed: false }], { label: "x" });
    const name = nameOf();
    c.updateSeries(id, { ts: 1000, value: 2, confirmed: true });
    c.updateSeries(id, [{ ts: 4000, value: 4, confirmed: true }, { ts: 1000, value: NaN, confirmed: true }]);
    expect(calc(name)).toEqual([undefined, undefined, undefined, 4]);
    const ov = spy.calls.filter((x) => x.method === "overrideIndicator");
    expect(ov.map((x) => x.args[0].calcParams[0])).toEqual([1, 2]);
  });

  it("reports an unknown id instead of throwing", () => {
    const c = mount();
    const errs: string[] = [];
    c.on("error", (e) => errs.push(e.op));
    c.updateSeries("nope", { ts: 1, value: 1, confirmed: true });
    c.movePaneSeries("nope", "main");
    expect(errs).toEqual(["updateSeries", "movePaneSeries"]);
  });

  it("removing the last series in a sub-pane removes the pane", () => {
    const c = mount();
    const pane = c.createPane();
    const id = c.plotSeries(pane, [], { label: "x" });
    expect(c.getPanes().some((p) => p.id === pane)).toBe(true);
    c.removeSeries(id);
    expect(c.getPanes().some((p) => p.id === pane)).toBe(false);
  });

  it("moves a series to another pane, keeping its values", () => {
    const c = mount();
    const id = c.plotSeries("main", [{ ts: 2000, value: 5, confirmed: true }], { label: "x" });
    const name = nameOf();
    const pane = c.createPane();
    c.movePaneSeries(id, pane);
    expect(spy.calls.some((x) => x.method === "removeIndicator" && x.args[0] === "candle_pane" && x.args[1] === name)).toBe(true);
    expect(c.listSeries()[0].paneId).toBe(pane);
    expect(calc(name)).toEqual([undefined, 5, undefined, undefined]);
  });
});

describe("SeriesSource refresh", () => {
  it("re-requests spec'd series for the chart's CURRENT symbol after setSymbol", async () => {
    const request = vi.fn(async () => ({ meta: { label: "EMA" }, points: [] }));
    spy = makeChartSpy();
    const datafeed = { getBars: async () => [{ ts: 1000, open: 1, high: 1, low: 1, close: 1, volume: 0 }], subscribe: () => () => {} };
    const c = createChart(document.createElement("div"), { datafeed, series: { request } } as never);
    c.plotSeries("main", [], { label: "EMA" }, { symbol: "NIFTY50", indicator: "EMA", params: [20], timeframe: "5m" });
    await c.setSymbol("NIFTYBANK");
    await new Promise((r) => setTimeout(r, 0));
    expect(request).toHaveBeenCalledWith(expect.objectContaining({ symbol: "NIFTYBANK" }));
    expect(c.serialize().seriesSpecs[0].spec.symbol).toBe("NIFTYBANK");
  });
});

describe("SeriesSource refresh — failures and stale pages", () => {
  it("drops old-symbol values at setSymbol even when the re-request fails", async () => {
    const request = vi.fn(async () => { throw new Error("down"); });
    spy = makeChartSpy();
    const datafeed = { getBars: async () => [{ ts: 1000, open: 1, high: 1, low: 1, close: 1, volume: 0 }], subscribe: () => () => {} };
    const c = createChart(document.createElement("div"), { datafeed, series: { request } } as never);
    c.plotSeries("main", [{ ts: 1000, value: 5, confirmed: true }], { label: "EMA" }, { symbol: "A", indicator: "EMA", params: [20], timeframe: "5m" });
    const name = nameOf();
    await c.setSymbol("B");
    await new Promise((r) => setTimeout(r, 0));
    expect(calc(name)).toEqual([undefined, undefined, undefined, undefined]);
  });

  it("a backfill page that fails after a newer reload raises no error", async () => {
    spy = makeChartSpy();
    let fail: (e: Error) => void = () => {};
    let n = 0;
    const datafeed = {
      getBars: () => (++n === 2 ? new Promise((_, rej) => { fail = rej; }) : Promise.resolve([{ ts: 5000, open: 1, high: 1, low: 1, close: 1, volume: 0 }])),
      subscribe: () => () => {},
    };
    const c = createChart(document.createElement("div"), { datafeed } as never);
    const errs: unknown[] = [];
    c.on("error", (e) => errs.push(e));
    await c.setSymbol("A");                                    // getBars #1
    const cb = vi.fn();
    spy.chart.__load({ type: "forward", data: { timestamp: 5000 }, callback: cb });   // getBars #2, pending
    await c.setSymbol("B");                                    // newer reload (getBars #3)
    fail(new Error("superseded"));
    await new Promise((r) => setTimeout(r, 0));
    expect(cb).toHaveBeenCalledWith([], false);
    expect(errs).toEqual([]);
  });
});

describe("serialize / restore", () => {
  it("saves specs of SeriesSource series only; restore re-requests and re-plots them", async () => {
    const request = vi.fn(async () => ({ meta: { label: "EMA 15m 20" }, points: [{ ts: 3000, value: 7, confirmed: true }] }));
    const c = mount({ request });
    c.plotSeries("main", [], { label: "host only" });
    const spec = { symbol: "NIFTY", indicator: "EMA", params: [20], timeframe: "15m" };
    c.plotSeries("main", [], { label: "EMA 15m 20" }, spec);
    const snap = c.serialize();
    expect(snap.seriesSpecs).toHaveLength(1);
    expect(snap.seriesSpecs[0]).toMatchObject({ spec, meta: { label: "EMA 15m 20" } });

    const d = mount({ request });
    d.restore(snap);
    await new Promise((r) => setTimeout(r, 0));
    expect(request).toHaveBeenCalledWith(spec);
    expect(d.listSeries().map((s) => s.label)).toEqual(["EMA 15m 20"]);
    expect(calc(nameOf())).toEqual([undefined, undefined, 7, undefined]);
  });

  it("restores a sub-pane series with its saved pane height", async () => {
    const request = vi.fn(async () => ({ meta: { label: "RSI" }, points: [] }));
    const d = mount({ request });
    d.restore({ version: 1, drawings: [], panes: [{ id: "rsi_pane", height: 120 }], viewRange: { from: 0, to: 0 },
      seriesSpecs: [{ id: "s", paneId: "rsi_pane", meta: { label: "RSI" }, spec: { symbol: "NIFTY", indicator: "RSI", params: [14], timeframe: "5m" } }] });
    await new Promise((r) => setTimeout(r, 0));
    expect(spy.calls.some((x) => x.method === "setPaneOptions" && x.args[0].id === "rsi_pane" && x.args[0].height === 120)).toBe(true);
  });
});
