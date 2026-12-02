import { describe, it, expect, beforeEach, vi } from "vitest";

// Indicators (several per pane, hide, settings), studies (StudyProvider: compute, styles,
// visibility, reload), the object list, values at a bar, and save / restore — on a mock v9.

type Call = { method: string; args: any[] };
const registered: string[] = [];

function makeChart() {
  const calls: Call[] = [];
  const instances = new Map<string, any>();      // `${pane}|${name}` → fake instance
  let oid = 0;
  const chart: any = {
    __data: [] as any[],
    getDataList: () => chart.__data,
    applyNewData: (d: any[]) => { chart.__data = d; },
    updateData: () => {}, clearData: () => {}, setLoadDataCallback: () => {},
    createIndicator: (v: any, isStack: boolean, p: any) => {
      calls.push({ method: "createIndicator", args: [v, isStack, p] });
      const pane = p?.id ?? "candle_pane";
      instances.set(`${pane}|${v.name}`, {
        name: v.name, shortName: v.name, calcParams: v.calcParams ?? [6, 12], precision: 2,
        figures: [{ key: "a", title: "A: ", type: "line" }, { key: "b", title: "B: ", type: "line" }],
        styles: null, result: chart.__data.map((_: any, i: number) => ({ a: i * 10, b: i * 100 })),
        calc: () => [], regenerateFigures: null, createTooltipDataSource: null, draw: null,
      });
      return pane;
    },
    getIndicatorByPaneId: (pane: string, name: string) => instances.get(`${pane}|${name}`) ?? null,
    overrideIndicator: (...a: any[]) => calls.push({ method: "overrideIndicator", args: a }),
    removeIndicator: (...a: any[]) => { calls.push({ method: "removeIndicator", args: a }); instances.delete(`${a[0]}|${a[1]}`); },
    createOverlay: (o: any) => { calls.push({ method: "createOverlay", args: [o] }); return `ov_${++oid}`; },
    overrideOverlay: (...a: any[]) => calls.push({ method: "overrideOverlay", args: a }),
    removeOverlay: (...a: any[]) => calls.push({ method: "removeOverlay", args: a }),
    getStyles: () => ({ indicator: { lines: [{ color: "#111" }, { color: "#222" }] } }),
    subscribeAction: () => {}, setPaneOptions: () => {}, getVisibleRange: () => ({ from: 0, to: 0 }),
    setBarSpace: () => {}, scrollToTimestamp: () => {}, scrollToDataIndex: () => {}, getBarSpace: () => 10,
    setStyles: () => {}, resize: () => {}, setPriceVolumePrecision: () => {},
  };
  return { chart, calls };
}

let mock: ReturnType<typeof makeChart>;
vi.mock("klinecharts", () => ({
  init: () => mock.chart,
  dispose: () => {},
  registerIndicator: (t: any) => registered.push(t.name),
  LoadDataType: { Init: "init", Forward: "forward", Backward: "backward" },
  ActionType: { OnCrosshairChange: "c", OnVisibleRangeChange: "v", OnCandleBarClick: "k" },
}));

import { createChart } from "../ChartController";
import type { StudyProvider } from "../adapters";
import type { StudySchema, StudyRequest } from "../types";

const M = 60_000;
const BARS = [0, 1, 2, 3].map((i) => ({ ts: 1_000 * M + i * M, open: 1, high: 2, low: 0, close: 1, volume: 5 }));
const flush = () => new Promise((r) => setTimeout(r, 0));

const SCHEMA: StudySchema = {
  id: "cp", name: "CPrice Action", short: "CP", overlay: true,
  inputs: [
    { kind: "timeframe", key: "ltf", label: "LTF", default: "1m" },
    { kind: "int", key: "lookback", label: "Lookback", default: 5, min: 2 },
  ],
  styles: [
    { key: "bos", label: "BOS", kind: "line", color: "#0f0" },
    { key: "zone", label: "Zone", kind: "box", fill: "#f001" },
  ],
  values: [{ key: "trend", label: "Trend" }],
};

function provider() {
  const reqs: StudyRequest[] = [];
  const p: StudyProvider = {
    list: async () => [SCHEMA],
    compute: async (req) => {
      reqs.push(req);
      return {
        shapes: [
          { kind: "segment", t1: BARS[0].ts, p1: 1, t2: BARS[1].ts, p2: 2, style: "bos" },
          { kind: "box", t1: BARS[1].ts, t2: BARS[2].ts, top: 2, bottom: 1, style: "zone" },
        ],
        values: [{ key: "trend", ts: [BARS[0].ts, BARS[2].ts], v: [1, -1] }],
      };
    },
  };
  return { p, reqs };
}

async function fresh(studies?: StudyProvider) {
  mock = makeChart();
  mock.chart.__data = BARS.map((b) => ({ timestamp: b.ts, ...b }));
  const chart = createChart(document.createElement("div"), {
    datafeed: { getBars: async () => BARS, subscribe: () => () => {} },
    studies,
  } as never);
  await chart.setSymbol("NIFTY");
  await flush();
  return chart;
}
const created = (name: string) => mock.calls.filter((c) => c.method === "createOverlay" && c.args[0].name === name);

describe("built-in indicators", () => {
  beforeEach(() => { registered.length = 0; });

  it("runs a second EMA on the same pane under a registered alias", async () => {
    const chart = await fresh();
    const a = chart.addIndicator("EMA", "main", [20]);
    const b = chart.addIndicator("EMA", "main", [50]);
    expect(a).not.toBe(b);
    const names = mock.calls.filter((c) => c.method === "createIndicator").map((c) => c.args[0].name);
    expect(names).toEqual(["EMA", "EMA~2"]);
    expect(registered).toContain("EMA~2");
    expect(chart.listIndicators().map((i) => [i.name, i.params])).toEqual([["EMA", [20]], ["EMA", [50]]]);
    chart.removeIndicator(b);
    expect(mock.calls.find((c) => c.method === "removeIndicator")!.args).toEqual(["candle_pane", "EMA~2"]);
  });

  it("stacks into a sub-pane that is already live instead of replacing it", async () => {
    const chart = await fresh();
    const pane = chart.createPane({ height: 90 });
    chart.addIndicator("VOL", pane);
    chart.addIndicator("MACD", pane);
    const stacks = mock.calls.filter((c) => c.method === "createIndicator").map((c) => c.args[1]);
    expect(stacks).toEqual([false, true]);
  });

  it("hides, re-params and re-colours an instance", async () => {
    const chart = await fresh();
    const id = chart.addIndicator("EMA", "main", [20]);
    chart.setObjectVisible(id, false);
    const s = chart.getSettings(id)!;
    expect(s.schema.inputs.map((i) => i.key)).toEqual(["p0"]);
    expect(s.schema.styles!.map((x) => x.color)).toEqual(["#111", "#222"]);
    chart.applySettings(id, { inputs: { p0: 34 }, styles: { line1: { color: "#abc" } } });
    const ov = mock.calls.filter((c) => c.method === "overrideIndicator").map((c) => c.args[0]);
    expect(ov[0]).toEqual({ name: "EMA", visible: false });
    expect(ov[1].calcParams).toEqual([34]);
    expect(ov[1].styles.lines.map((l: any) => l.color)).toEqual(["#111", "#abc"]);
    expect(chart.getObjects()[0]).toMatchObject({ kind: "indicator", params: [34], visible: false });
  });

  it("reports values at a bar per figure", async () => {
    const chart = await fresh();
    chart.addIndicator("EMA", "main", [6, 12]);
    const v = chart.valuesAt(BARS[2].ts);
    expect(v.bar?.ts).toBe(BARS[2].ts);
    expect(v.objects[0].rows).toEqual([
      { label: "A", value: 20, color: "#111", precision: 2 },
      { label: "B", value: 200, color: "#222", precision: 2 },
    ]);
  });
});

describe("studies", () => {
  it("computes for the chart's symbol / period / range with the schema defaults", async () => {
    const { p, reqs } = provider();
    const chart = await fresh(p);
    const id = chart.addStudy("cp", { inputs: { lookback: 8 } });
    await flush(); await flush();
    expect(reqs).toHaveLength(1);
    expect(reqs[0]).toMatchObject({ id: "cp", symbol: "NIFTY", period: "1m", from: BARS[0].ts, inputs: { ltf: "1m", lookback: 8 } });
    expect(chart.getObjects()[0]).toMatchObject({ kind: "study", id, name: "CPrice Action", status: "ready" });
    expect(chart.objectTitle(id)).toBe("CP 1m 8");
    expect(created("tlSegment")[0].args[0].extendData.color).toBe("#0f0");   // schema style applied
    expect(created("tlBox")).toHaveLength(1);
  });

  it("style changes only redraw; a hidden style drops its shapes; inputs re-compute", async () => {
    const { p, reqs } = provider();
    const chart = await fresh(p);
    const id = chart.addStudy("cp");
    await flush(); await flush();
    chart.applySettings(id, { styles: { bos: { color: "#123" }, zone: { visible: false } } });
    expect(reqs).toHaveLength(1);
    expect(created("tlSegment").slice(-1)[0].args[0].extendData.color).toBe("#123");
    expect(created("tlBox")).toHaveLength(1);            // only the first render drew the box
    chart.applySettings(id, { inputs: { lookback: 9 } });
    await flush();
    expect(reqs).toHaveLength(2);
    expect(reqs[1].inputs.lookback).toBe(9);
  });

  it("hiding clears its shapes and showing redraws without re-computing", async () => {
    const { p, reqs } = provider();
    const chart = await fresh(p);
    const id = chart.addStudy("cp");
    await flush(); await flush();
    const before = created("tlSegment").length;
    chart.setObjectVisible(id, false);
    expect(mock.calls.filter((c) => c.method === "removeOverlay").length).toBeGreaterThan(0);
    chart.setObjectVisible(id, true);
    expect(created("tlSegment").length).toBe(before + 1);
    expect(reqs).toHaveLength(1);
  });

  it("follows a symbol change; the same symbol reloading doesn't re-compute", async () => {
    const { p, reqs } = provider();
    const chart = await fresh(p);
    chart.addStudy("cp");
    await flush(); await flush();
    await chart.refresh(); await flush();
    expect(reqs).toHaveLength(1);
    await chart.setSymbol("BANKNIFTY"); await flush();
    expect(reqs.map((r) => r.symbol)).toEqual(["NIFTY", "BANKNIFTY"]);
  });

  it("a replay cursor narrowing the feed range reuses the result; a wider range re-computes", async () => {
    const { p, reqs } = provider();
    mock = makeChart();
    mock.chart.__data = BARS.map((b) => ({ timestamp: b.ts, ...b }));
    let range = { from: BARS[0].ts, to: BARS[3].ts };
    const chart = createChart(document.createElement("div"), {
      datafeed: { getBars: async () => BARS, subscribe: () => () => {}, getRange: () => range },
      studies: p,
    } as never);
    await chart.setSymbol("NIFTY"); await flush();
    chart.addStudy("cp");
    await flush(); await flush();
    range = { from: BARS[0].ts, to: BARS[1].ts };          // replay seek: clipped to the cursor
    await chart.refresh(); await flush();
    expect(reqs).toHaveLength(1);
    range = { from: BARS[0].ts - M, to: BARS[3].ts };       // wider than what was computed
    await chart.refresh(); await flush();
    expect(reqs).toHaveLength(2);
  });

  it("replay recomputes at every cursor and drops a result that knows later bars", async () => {
    const { p, reqs } = provider();
    mock = makeChart();
    mock.chart.__data = BARS.map((b) => ({ timestamp: b.ts, ...b }));
    let known: number | null = null;
    const pending: (() => void)[] = [];
    let hold = false;
    const slow = { ...p, compute: async (r: StudyRequest) => { const out = p.compute(r); if (hold) await new Promise<void>((ok) => pending.push(ok)); return out; } };
    const chart = createChart(document.createElement("div"), {
      datafeed: { getBars: async () => BARS, subscribe: () => () => {}, getRange: () => ({ from: BARS[0].ts, to: BARS[3].ts }), knownUntil: () => known },
      studies: slow,
    } as never);
    await chart.setSymbol("NIFTY"); await flush();
    chart.addStudy("cp");
    await flush(); await flush();
    expect(reqs).toHaveLength(1);
    expect(reqs[0].known).toBeUndefined();
    const removed = () => mock.calls.filter((c) => c.method === "removeOverlay").length;
    const before = removed();
    known = BARS[1].ts + M; hold = true;                    // replay starts: the full-run result goes at once
    await chart.refresh(); await flush();
    expect(reqs).toHaveLength(2);
    expect(reqs[1].known).toBe(known);
    expect(removed()).toBeGreaterThan(before);
    hold = false; pending.forEach((ok) => ok()); await flush();
    known = BARS[2].ts + M;                                 // a step: a new candle recomputes although the feed is bounded
    mock.chart.__data = mock.chart.__data.slice(0, 3);
    mock.chart.updateData = (k: any) => mock.chart.__data.push(k);
    chart.updateData(BARS[3]);
    await new Promise((r) => setTimeout(r, 300)); await flush();
    expect(reqs).toHaveLength(3);
    expect(reqs[2].known).toBe(known);
    known = null;                                           // replay stops: everything again
    await chart.refresh(); await flush();
    expect(reqs[3].known).toBeUndefined();
  });

  it('studySpan "loaded" computes over the loaded bars, not a long bounded feed', async () => {
    const { p, reqs } = provider();
    mock = makeChart();
    mock.chart.__data = BARS.map((b) => ({ timestamp: b.ts, ...b }));
    const chart = createChart(document.createElement("div"), {
      datafeed: { getBars: async () => BARS, subscribe: () => () => {}, getRange: () => ({ from: BARS[0].ts - 1e12, to: BARS[3].ts }) },
      studies: p, studySpan: "loaded",
    } as never);
    await chart.setSymbol("NIFTY"); await flush();
    chart.addStudy("cp");
    await flush(); await flush();
    expect(reqs).toHaveLength(1);
    expect(reqs[0].from).toBe(BARS[0].ts);                  // the first loaded bar, not the feed's start
  });

  it('studySpan "loaded": a pushed new candle (live / replay step) re-computes over the longer span', async () => {
    const { p, reqs } = provider();
    mock = makeChart();
    mock.chart.__data = BARS.slice(0, 3).map((b) => ({ timestamp: b.ts, ...b }));
    mock.chart.updateData = (k: any) => {          // append / replace like klinecharts
      const d = mock.chart.__data; if (d.length && d[d.length - 1].timestamp === k.timestamp) d[d.length - 1] = k; else d.push(k);
    };
    const chart = createChart(document.createElement("div"), {
      datafeed: { getBars: async () => BARS.slice(0, 3), subscribe: () => () => {} },
      studies: p, studySpan: "loaded",
    } as never);
    await chart.setSymbol("NIFTY"); await flush();
    chart.addStudy("cp");
    await flush(); await flush();
    expect(reqs).toHaveLength(1);
    chart.updateData(BARS[2]);                        // the last candle updating: no re-run
    await new Promise((r) => setTimeout(r, 300)); await flush();
    expect(reqs).toHaveLength(1);
    chart.updateData(BARS[3]);                        // a new candle (and a burst of one more update)
    chart.updateData(BARS[3]);
    await new Promise((r) => setTimeout(r, 300)); await flush();
    expect(reqs).toHaveLength(2);
    expect(reqs[1].to).toBeGreaterThan(reqs[0].to);
  });

  it("a pushed candle waits for a study run still in flight instead of dropping it (review R2-3)", async () => {
    const reqs: StudyRequest[] = [];
    let release: (() => void) | null = null;
    const p: StudyProvider = {
      list: async () => [SCHEMA],
      compute: (req) => { reqs.push(req); return new Promise((res) => { release = () => res({ shapes: [] }); }); },
    };
    mock = makeChart();
    mock.chart.__data = BARS.slice(0, 3).map((b) => ({ timestamp: b.ts, ...b }));
    mock.chart.updateData = (k: any) => { const d = mock.chart.__data; if (d[d.length - 1].timestamp === k.timestamp) d[d.length - 1] = k; else d.push(k); };
    const chart = createChart(document.createElement("div"), {
      datafeed: { getBars: async () => BARS.slice(0, 3), subscribe: () => () => {} }, studies: p, studySpan: "loaded",
    } as never);
    await chart.setSymbol("NIFTY"); await flush();
    chart.addStudy("cp"); await flush(); await flush();
    expect(reqs).toHaveLength(1);                     // in flight
    chart.updateData(BARS[3]);
    await new Promise((r) => setTimeout(r, 600)); await flush();
    expect(reqs).toHaveLength(1);                     // waited, didn't start a second run over the first
    release!(); await flush();
    await new Promise((r) => setTimeout(r, 300)); await flush();
    expect(reqs).toHaveLength(2);                     // ran once the first landed
  });

  it("replay: a shape born on a bar still forming at the cursor stays hidden until that bar closes (review R2-1)", async () => {
    let known: number | null = BARS[2].ts + 30_000;   // the cursor is half way through the last (1m) bar
    const p: StudyProvider = {
      list: async () => [SCHEMA],
      compute: async () => ({ shapes: [{ kind: "segment", t1: BARS[0].ts, p1: 1, t2: BARS[2].ts, p2: 1, style: "bos", born: BARS[2].ts }] }),
    };
    mock = makeChart();
    mock.chart.__data = BARS.slice(0, 3).map((b) => ({ timestamp: b.ts, ...b }));
    const chart = createChart(document.createElement("div"), {
      datafeed: { getBars: async () => BARS.slice(0, 3), subscribe: () => () => {}, knownUntil: () => known }, studies: p,
    } as never);
    await chart.setSymbol("NIFTY"); await flush();
    chart.addStudy("cp"); await flush(); await flush();
    expect(created("tlSegment")).toHaveLength(0);     // decided by bar 2's close, which hasn't happened at the cursor
    known = BARS[2].ts + M;                           // bar 2 closes
    chart.updateData(BARS[2]); await flush();
    expect(created("tlSegment")).toHaveLength(1);
    known = null;                                     // not replaying: unchanged behaviour
  });

  it("reports declared values at or before a bar", async () => {
    const { p } = provider();
    const chart = await fresh(p);
    const id = chart.addStudy("cp");
    await flush(); await flush();
    const at = (t: number) => chart.valuesAt(t).objects.find((o) => o.id === id)!.rows[0].value;
    expect(at(BARS[1].ts)).toBe(1);
    expect(at(BARS[3].ts)).toBe(-1);
  });

  it("an unknown study ends in error status without blanking the chart", async () => {
    const { p } = provider();
    const chart = await fresh(p);
    const errs: string[] = [];
    chart.on("error", (e) => errs.push(e.kind));
    chart.addStudy("nope");
    await flush(); await flush();
    expect(chart.getObjects()[0]).toMatchObject({ kind: "study", status: "error" });
    expect(errs).toEqual(["study"]);
    expect(chart.loadingState).toBe("ready");
  });
});

describe("objects, events and persistence", () => {
  it("emits barsChange once per burst of bar updates", async () => {
    const chart = await fresh();
    let n = 0;
    chart.on("barsChange", () => n++);
    chart.updateData(BARS[3]);
    chart.updateData(BARS[3]);
    await flush();
    expect(n).toBe(1);
    await chart.refresh(); await flush();
    expect(n).toBe(2);
  });

  it("a null style drops the override", async () => {
    const { p } = provider();
    const chart = await fresh(p);
    const id = chart.addStudy("cp");
    await flush(); await flush();
    chart.applySettings(id, { styles: { bos: { color: "#123" }, zone: { visible: false } } });
    chart.applySettings(id, { styles: { bos: null } });
    expect(chart.getSettings(id)!.styles).toEqual({ zone: { visible: false } });
    expect(created("tlSegment").slice(-1)[0].args[0].extendData.color).toBe("#0f0");   // back to the schema's
  });

  it("coalesces objectsChange per burst", async () => {
    const chart = await fresh();
    let n = 0;
    chart.on("objectsChange", () => n++);
    chart.addIndicator("EMA", "main", [20]);
    chart.addIndicator("EMA", "main", [50]);
    chart.draw("trendline", [{ ts: BARS[0].ts, value: 1 }, { ts: BARS[1].ts, value: 2 }]);
    await flush();
    expect(n).toBe(1);
    expect(chart.getObjects().map((o) => o.kind)).toEqual(["indicator", "indicator", "drawing"]);
  });

  it("round-trips indicators and studies through serialize / restore", async () => {
    const { p, reqs } = provider();
    const chart = await fresh(p);
    const a = chart.addIndicator("EMA", "main", [20]);
    chart.applySettings(a, { styles: { line0: { color: "#f00" } } });
    chart.setObjectVisible(a, false);
    const s = chart.addStudy("cp", { inputs: { lookback: 7 } });
    chart.applySettings(s, { styles: { bos: { width: 3 } } });
    await flush(); await flush();
    const snap = chart.serialize();
    expect(snap.indicators).toEqual([{ name: "EMA", paneId: "main", params: [20], visible: false, styles: { line0: { color: "#f00" } }, pos: 0 }]);
    expect(snap.studies).toEqual([{ studyId: "cp", inputs: { ltf: "1m", lookback: 7 }, visible: true, styles: { bos: { width: 3 } }, pos: 1 }]);

    const other = await fresh(p);
    other.restore(snap);
    await flush(); await flush();
    expect(other.serialize().indicators).toEqual(snap.indicators);
    expect(other.serialize().studies).toEqual(snap.studies);
    expect(reqs.slice(-1)[0].inputs.lookback).toBe(7);
  });

  it("restore keeps the order objects were added in, across kinds", async () => {
    const { p } = provider();
    const chart = await fresh(p);
    chart.addStudy("cp");
    chart.addIndicator("EMA", "main", [20]);
    await flush(); await flush();
    const other = await fresh(p);
    other.restore(chart.serialize());
    await flush(); await flush();
    expect(other.getObjects().map((o) => o.kind)).toEqual(["study", "indicator"]);
  });
});
