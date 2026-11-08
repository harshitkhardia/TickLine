import { describe, it, expect, vi } from "vitest";

// ChartManager's layout state: active chart (pointer-down selects), onActive re-targeting,
// templates, maximize, snapshot identity, and the v2 workspace snapshot.

vi.mock("klinecharts", () => {
  const make = () => {
    const chart: any = {
      getDataList: () => [], applyNewData: () => {}, updateData: () => {}, clearData: () => {},
      setLoadDataCallback: () => {}, createIndicator: (_v: any, _s: any, p: any) => p?.id ?? "candle_pane",
      getIndicatorByPaneId: () => null, overrideIndicator: () => {}, removeIndicator: () => {},
      createOverlay: () => "ov", overrideOverlay: () => {}, removeOverlay: () => {},
      subscribeAction: () => {}, setPaneOptions: () => {}, getVisibleRange: () => ({ from: 0, to: 0 }),
      setBarSpace: () => {}, scrollToTimestamp: () => {}, scrollToDataIndex: () => {}, getBarSpace: () => 10,
      setStyles: () => {}, resize: () => {}, getStyles: () => ({}),
    };
    return chart;
  };
  return {
    init: () => make(), dispose: () => {}, registerIndicator: () => {},
    LoadDataType: { Init: "init", Forward: "forward", Backward: "backward" },
    ActionType: { OnCrosshairChange: "c", OnVisibleRangeChange: "v", OnCandleBarClick: "k" },
  };
});

import { ChartManager } from "../ChartManager";

const feed = { getBars: async () => [], subscribe: () => () => {} };
function grid(n: number, opts: Record<string, unknown> = {}) {
  const m = new ChartManager({ datafeed: feed, ...opts } as never);
  const els = Array.from({ length: n }, () => document.createElement("div"));
  const charts = els.map((el, i) => m.addChart(el, { symbol: i < 2 ? "NIFTY" : "BANKNIFTY", period: "5m" }));
  return { m, els, charts };
}

describe("ChartManager layout state", () => {
  it("the first chart is active; a pointer-down in another selects it", () => {
    const { m, els, charts } = grid(4);
    expect(m.activeChart).toBe(charts[0]);
    const seen: number[] = [];
    m.on("activeChange", (e) => seen.push(e.index));
    els[1].dispatchEvent(new Event("pointerdown"));
    expect(m.activeChart).toBe(charts[1]);
    expect(m.getState().active).toBe(1);
    els[1].dispatchEvent(new Event("pointerdown"));      // same chart: no event
    expect(seen).toEqual([1]);
  });

  it("onActive follows the active chart", () => {
    const { m, charts } = grid(2);
    const got: string[] = [];
    m.onActive("drawingRemoved", (e) => got.push(e.id));
    charts[1].draw("trendline", [{ ts: 1, value: 1 }, { ts: 2, value: 2 }]);
    charts[0].removeDrawing("ov");
    m.setActive(1);
    charts[0].draw("trendline", [{ ts: 1, value: 1 }, { ts: 2, value: 2 }]);
    charts[1].removeDrawing("ov");
    expect(got).toEqual(["ov", "ov"]);                   // once from chart 0, once from chart 1
  });

  it("keeps the state snapshot until something changes", () => {
    const { m } = grid(2);
    const a = m.getState();
    expect(m.getState()).toBe(a);
    m.setMaximized(true);
    const b = m.getState();
    expect(b).not.toBe(a);
    expect(b.maximized).toBe(true);
  });

  it("only accepts known templates; custom templates replace the catalog", () => {
    const { m } = grid(1);
    m.setLayout("2x2");
    expect(m.getState().layout).toBe("2x2");
    m.setLayout("nope");
    expect(m.getState().layout).toBe("2x2");
    const custom = new ChartManager({ datafeed: feed, layouts: [{ id: "1+3", count: 4, columns: "1fr 1fr 1fr", rows: "3fr 2fr", areas: ["a a a", "b c d"] }] } as never);
    expect(custom.getState().layout).toBe("1+3");
  });

  it("removing the active chart activates its neighbour", () => {
    const { m, charts } = grid(3);
    m.setActive(2);
    m.removeChart(charts[2]);
    expect(m.activeChart).toBe(charts[1]);
    expect(m.getState().cells).toHaveLength(2);
  });

  it("saves and restores the workspace (v2)", async () => {
    const { m } = grid(4);
    m.setLayout("2x2");
    m.setActive(3);
    m.setSync({ crosshair: false });
    const snap = m.serializeLayout();
    expect(snap).toMatchObject({ version: 2, layout: "2x2", active: 3, maximized: false, sync: { crosshair: false } });
    expect(snap.cells.map((c) => c.symbol)).toEqual(["NIFTY", "NIFTY", "BANKNIFTY", "BANKNIFTY"]);

    const other = grid(4);
    await other.m.restoreLayout(snap);
    expect(other.m.getState()).toMatchObject({ layout: "2x2", active: 3, sync: { crosshair: false } });
  });
});
