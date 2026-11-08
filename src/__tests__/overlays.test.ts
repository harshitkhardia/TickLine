import { describe, it, expect, vi } from "vitest";

// Capture registerOverlay calls to prove the custom `rect` overlay is registered.
const registered: any[] = [];
vi.mock("klinecharts", () => ({
  registerOverlay: (t: any) => registered.push(t),
  getSupportedOverlays: () => [], // pretend nothing is registered yet
}));

import { registerBuiltinOverlays } from "../overlays";

describe("custom overlay registration (rect)", () => {
  it("registers a 2-point `rect` overlay using the v9 rect figure", () => {
    registerBuiltinOverlays();
    const rect = registered.find((t) => t.name === "rect");
    expect(rect).toBeDefined();
    expect(rect.totalStep).toBe(3);
    // createPointFigures draws a bounding box from 2 coordinates
    const figs = rect.createPointFigures({ coordinates: [{ x: 10, y: 20 }, { x: 30, y: 5 }] });
    expect(figs[0].type).toBe("rect");
    expect(figs[0].attrs).toEqual({ x: 10, y: 5, width: 20, height: 15 });
  });

  it("is idempotent (does not register twice)", () => {
    const before = registered.length;
    registerBuiltinOverlays();
    expect(registered.length).toBe(before);
  });
});

import { markerFigures, positionFigures, tradeResult } from "../overlays";

describe("trade annotation overlays", () => {
  it("registers tlMarker / tlPosition / tlLevel as locked-style annotations (no point handles)", () => {
    for (const name of ["tlMarker", "tlPosition", "tlLevel"]) {
      const t = registered.find((x) => x.name === name);
      expect(t, name).toBeDefined();
      expect(t.needDefaultPointFigure).toBe(false);
    }
  });

  it("draws a belowBar arrowUp under the anchor, tip pointing up, text beneath", () => {
    const figs = markerFigures({ x: 100, y: 50 }, { position: "belowBar", shape: "arrowUp", color: "#0f0", text: "BUY" });
    const tri = figs[0].attrs as { coordinates: { x: number; y: number }[] };
    expect(figs[0].type).toBe("polygon");
    expect(Math.min(...tri.coordinates.map((c) => c.y))).toBeGreaterThan(50); // entirely below the bar low
    expect(tri.coordinates[0]).toEqual({ x: 100, y: 56 });                    // tip is the top vertex
    expect(figs[1].type).toBe("text");
    expect((figs[1].attrs as { text: string }).text).toBe("BUY");
  });

  it("computes R for long and short closed trades", () => {
    expect(tradeResult({ side: "long", entry: 100, stop: 95, exit: 110 })).toEqual({ pnl: 10, r: 2 });
    expect(tradeResult({ side: "short", entry: 100, stop: 104, exit: 102 })).toEqual({ pnl: -2, r: -0.5 });
    expect(tradeResult({ side: "long", entry: 100, exit: 101 })).toEqual({ pnl: 1, r: null });
  });

  it("position box: profit + loss zones, and a result chip when closed", () => {
    const ext = { side: "long" as const, entry: 100, stop: 95, target: 110, exit: 110, closed: true, precision: 2 };
    const figs = positionFigures([{ x: 10, y: 100 }, { x: 60, y: 50 }, { x: 60, y: 125 }, { x: 60, y: 50 }], ext);
    const rects = figs.filter((f) => f.type === "rect").map((f) => f.attrs);
    expect(rects).toEqual([{ x: 10, y: 50, width: 50, height: 50 }, { x: 10, y: 100, width: 50, height: 25 }]);
    const texts = figs.filter((f) => f.type === "text").map((f) => (f.attrs as { text: string }).text);
    expect(texts).toContain("+2.00R (+10.00)");
    expect(texts.some((t) => t.startsWith("TP 110.00"))).toBe(true);
    // open trade: no result chip
    const open = positionFigures([{ x: 10, y: 100 }, { x: 60, y: 50 }, { x: 60, y: 125 }], { ...ext, closed: false, exit: undefined });
    expect(open.some((f) => f.type === "circle")).toBe(false);
  });
});

import { segmentFigures, boxFigures, labelFigures } from "../overlays";
describe("shape figures", () => {
  it("segment: one line between the points, dashed on request, optional mid label", () => {
    const f = segmentFigures([{ x: 0, y: 10 }, { x: 100, y: 50 }], { color: "#f00", width: 2, dash: true, label: "BOS" });
    expect(f[0]).toMatchObject({ type: "line", styles: { style: "dashed", size: 2 } });
    expect(f[1]).toMatchObject({ type: "text", attrs: { x: 50, text: "BOS" } });
  });
  it("box: normalised rect, stroked only when a border colour is given", () => {
    const f = boxFigures([{ x: 80, y: 40 }, { x: 20, y: 10 }], { fill: "rgba(0,0,0,.2)", border: "#0f0" });
    expect(f[0].attrs).toEqual({ x: 20, y: 10, width: 60, height: 30 });
    expect((f[0].styles as any).style).toBe("stroke_fill");
    expect((boxFigures([{ x: 0, y: 0 }, { x: 5, y: 5 }], { fill: "#000" })[0].styles as any).style).toBe("fill");
  });
  it("label: text placed above / below / at the point", () => {
    expect(labelFigures([{ x: 5, y: 50 }], { text: "SELL", color: "#f00", position: "above" })[0].attrs).toMatchObject({ y: 46, baseline: "bottom" });
    expect(labelFigures([{ x: 5, y: 50 }], { text: "BUY", color: "#0f0", position: "below" })[0].attrs).toMatchObject({ y: 54, baseline: "top" });
  });
});


describe("box label placement (study boxes, e.g. SCOB)", () => {
  const box = [{ x: 100, y: 50 }, { x: 200, y: 90 }];
  const label = (ext: object) => boxFigures(box, { fill: "red", label: "SCOB", ...ext }).find((f) => f.type === "text")!.attrs as any;
  it("Inside + Center puts the text in the middle of the box", () => {
    expect(label({ labelV: "middle", labelH: "center" })).toMatchObject({ x: 150, y: 70, align: "center", baseline: "middle" });
  });
  it("Top sits above the box, Bottom below; Left / Right hug the edges", () => {
    expect(label({ labelV: "top", labelH: "left" })).toMatchObject({ x: 103, y: 48, align: "left", baseline: "bottom" });
    expect(label({ labelV: "bottom", labelH: "right" })).toMatchObject({ x: 197, y: 92, align: "right", baseline: "top" });
  });
  it("no placement given keeps the old inside top-left spot", () => {
    expect(label({})).toMatchObject({ x: 103, y: 52, align: "left", baseline: "top" });
  });
});

describe("label offset (study labels, e.g. HH / LL)", () => {
  it("defaults to 4px and honours a larger offset above / below", () => {
    const at = (ext: object) => (labelFigures([{ x: 50, y: 100 }], { text: "HH", color: "#fff", position: "above", ...ext })[0].attrs as any).y;
    expect(at({})).toBe(96);
    expect(at({ offset: 16 })).toBe(84);
    expect((labelFigures([{ x: 50, y: 100 }], { text: "LL", color: "#fff", position: "below", offset: 16 })[0].attrs as any).y).toBe(116);
  });
});
