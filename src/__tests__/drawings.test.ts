import { describe, it, expect } from "vitest";
import {
  TOOL_DEFS, resolveStyle, mergeStyle, deriveHandles, applyHandle, syncHandles, completePoints, canonCount,
  extendSegment, buildFigures, visibleOnPeriod, overlayName, withAlpha, type V9Pt, type FigCtx,
} from "../drawings";

const ctx = (tool: string, coords: { x: number; y: number }[], points: V9Pt[], selected = false): FigCtx => ({
  coords, points, style: resolveStyle(tool), bounding: { width: 800, height: 400 },
  yToPx: (v) => 400 - v, xToIndex: (x) => x / 10, precision: 2, selected,
});

describe("drawing styles", () => {
  it("reads the old { color, width, dash, fillColor } saves", () => {
    const s = resolveStyle("rect", { color: "#ff0000", width: 3, dash: [4, 4], fillColor: "rgba(1,2,3,0.5)" });
    expect(s.line).toEqual({ color: "#ff0000", width: 3, style: "dashed" });
    expect(s.fill).toEqual({ show: true, color: "rgba(1,2,3,0.5)" });
  });
  it("layers tool defaults, the remembered template and the drawing's own style", () => {
    expect(resolveStyle("ray").extendRight).toBe(true);
    const s = resolveStyle("trendline", { line: { width: 4 } }, { line: { color: "#00ff00" } });
    expect(s.line).toEqual({ color: "#00ff00", width: 4, style: "solid" }); // template under the drawing's own style
    expect(resolveStyle("trendline", { line: { color: "#123456" } }, { line: { color: "#00ff00" } }).line.color).toBe("#123456");
  });
  it("mergeStyle deep-merges objects and replaces arrays, without mutating", () => {
    const base = resolveStyle("fib");
    const out = mergeStyle(base, { levels: [{ value: 0.5, color: "#fff", show: true }], text: { bold: true } });
    expect(out.levels).toHaveLength(1);
    expect(out.text.bold).toBe(true);
    expect(out.text.size).toBe(14);
    expect(base.levels.length).toBeGreaterThan(1);
  });
  it("visibility per timeframe", () => {
    const s = resolveStyle("hline", { visibility: { minutes: { on: true, min: 5, max: 30 }, hours: { on: false } } });
    expect(visibleOnPeriod(s, "1m")).toBe(false);
    expect(visibleOnPeriod(s, "15m")).toBe(true);
    expect(visibleOnPeriod(s, "1h")).toBe(false);
    expect(visibleOnPeriod(s, "1d")).toBe(true);
    expect(visibleOnPeriod(s, "weird")).toBe(true);
  });
  it("withAlpha", () => {
    expect(withAlpha("#ff0000", 0.2)).toBe("rgba(255,0,0,0.2)");
    expect(withAlpha("rgba(1,2,3,0.9)", 0.1)).toBe("rgba(1,2,3,0.1)");
  });
});

describe("drawing handles", () => {
  it("a rectangle has 8 handles: its 2 corners plus 6 derived", () => {
    const c: V9Pt[] = [{ timestamp: 100, value: 10 }, { timestamp: 300, value: 20 }];
    const d = deriveHandles("rect", c);
    expect(d).toHaveLength(6);
    expect(d[0]).toEqual({ timestamp: 100, value: 20 }); // other corners
    expect(d[1]).toEqual({ timestamp: 300, value: 10 });
    expect(d[2]).toEqual({ timestamp: 100, value: 15 }); // left / right middles
    expect(d[4]).toEqual({ timestamp: 200, value: 10 }); // edge middles
  });
  it("dragging a rectangle's edge handle moves only that edge", () => {
    const pts: V9Pt[] = [{ timestamp: 100, value: 10 }, { timestamp: 300, value: 20 }];
    pts.push(...deriveHandles("rect", pts));
    pts[4] = { timestamp: 50, value: 999, dataIndex: 5 }; // left middle dragged (its value is ignored)
    syncHandles("rect", pts, 4);
    expect(pts.slice(0, 2)).toEqual([{ timestamp: 50, value: 10 }, { timestamp: 300, value: 20 }]);
    expect(pts).toHaveLength(8);
    pts[7] = { timestamp: 175, value: 25 };               // edge middle on b's side: value only
    syncHandles("rect", pts, 7);
    expect(pts[1]).toEqual({ timestamp: 300, value: 25 });
  });
  it("a channel keeps its width when its first point moves; its middle handle shifts one line", () => {
    const c: V9Pt[] = [{ timestamp: 0, value: 10 }, { timestamp: 100, value: 20 }, { timestamp: 0, value: 15 }];
    let out = applyHandle("channel", c, 0, { timestamp: 10, value: 12 });
    expect(out[2]).toEqual({ timestamp: 10, value: 17 });
    out = applyHandle("channel", c, 4, { timestamp: 50, value: 17 }); // first line's middle (15) -> 17
    expect(out[0].value).toBe(12);
    expect(out[1].value).toBe(22);
    expect(out[2].value).toBe(15);
  });
  it("a position's target and stop share their bar", () => {
    const c: V9Pt[] = [{ timestamp: 0, value: 100 }, { timestamp: 50, value: 110 }, { timestamp: 50, value: 95 }];
    const out = applyHandle("long", c, 1, { timestamp: 80, value: 120 });
    expect(out[1]).toEqual({ timestamp: 80, value: 120 });
    expect(out[2]).toEqual({ timestamp: 80, value: 95 });
  });
  it("only the stored points are saved", () => {
    expect(canonCount("rect", 8)).toBe(2);
    expect(canonCount("zigzag", 7)).toBe(7);
    expect(canonCount("long", 3)).toBe(3);
  });
});

describe("completing a placed drawing", () => {
  it("a zig zag drops the duplicate points a double-click leaves", () => {
    const out = completePoints("zigzag", [
      { timestamp: 1, value: 10 }, { timestamp: 2, value: 12 }, { timestamp: 3, value: 9 }, { timestamp: 3, value: 9 }, { timestamp: 3, value: 9 },
    ], { span: 0, barMs: 0 });
    expect(out).toEqual([{ timestamp: 1, value: 10 }, { timestamp: 2, value: 12 }, { timestamp: 3, value: 9 }]);
  });
  it("a channel's third click becomes the width at the first point's bar", () => {
    const out = completePoints("channel", [
      { timestamp: 0, value: 10, dataIndex: 0 }, { timestamp: 10, value: 20, dataIndex: 10 }, { timestamp: 5, value: 18, dataIndex: 5 },
    ], { span: 0, barMs: 0 })!;
    expect(out[2]).toEqual({ timestamp: 0, value: 13 }); // line is 15 at bar 5 -> width +3
  });
  it("a long position gets a 2R target above and a 1R stop below", () => {
    const [e, t, s] = completePoints("long", [{ timestamp: 1000, value: 100 }], { span: 50, barMs: 60_000 })!;
    expect(e.value).toBe(100);
    expect(t.value).toBeCloseTo(106);
    expect(s.value).toBeCloseTo(97);
    expect(t.timestamp).toBe(s.timestamp);
    const [, ts] = completePoints("short", [{ timestamp: 1000, value: 100 }], { span: 50, barMs: 60_000 })!;
    expect(ts.value).toBeLessThan(100);
  });
});

describe("drawing figures", () => {
  it("extends a segment to the pane edges", () => {
    const [s, e] = extendSegment({ x: 100, y: 100 }, { x: 200, y: 50 }, true, true, { width: 800, height: 400 });
    expect(s).toEqual({ x: 0, y: 150 });
    expect(e).toEqual({ x: 800, y: -250 });
  });
  it("every tool renders without throwing, while placing and when placed", () => {
    const coords = [{ x: 100, y: 200 }, { x: 300, y: 100 }, { x: 120, y: 240 }];
    const points: V9Pt[] = [{ timestamp: 1, value: 200 }, { timestamp: 2, value: 300 }, { timestamp: 1, value: 160 }];
    for (const d of TOOL_DEFS) {
      for (const n of [1, 2, 3]) {
        expect(() => buildFigures(d.tool, ctx(d.tool, coords.slice(0, n), points.slice(0, n), true)), `${d.tool}/${n}`).not.toThrow();
      }
      expect(buildFigures(d.tool, ctx(d.tool, coords, points)).length, d.tool).toBeGreaterThan(0);
    }
  });
  it("a selected rectangle without text shows the '+ Add text' placeholder", () => {
    const figs = buildFigures("rect", ctx("rect", [{ x: 0, y: 0 }, { x: 100, y: 50 }], [], true));
    expect(figs.some((f) => f.key === "addText")).toBe(true);
    const plain = buildFigures("rect", ctx("rect", [{ x: 0, y: 0 }, { x: 100, y: 50 }], [], false));
    expect(plain.some((f) => f.key === "addText")).toBe(false);
  });
  it("Fib levels sit at their prices (level 0 at the second point)", () => {
    const c = ctx("fib", [{ x: 0, y: 300 }, { x: 100, y: 200 }], [{ value: 100 }, { value: 200 }]);
    const figs = buildFigures("fib", c);
    const levelYs = figs.filter((f) => f.type === "line").map((f) => (f.attrs as { coordinates: { y: number }[] }).coordinates[0].y);
    expect(levelYs).toContain(200);  // 0 -> 200
    expect(levelYs).toContain(300);  // 1 -> 100
    expect(levelYs).toContain(250);  // 0.5 -> 150
  });
  it("an open-ended tool has a finished variant", () => {
    expect(overlayName("zigzag")).toBe("tlDraw_zigzag");
    expect(overlayName("zigzag", true)).toBe("tlDraw_zigzag_done");
    expect(overlayName("rect", true)).toBe("tlDraw_rect");
  });
});
