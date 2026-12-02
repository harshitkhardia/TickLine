// TradeLayer — markers, position boxes and level lines over a v9 chart.
//
// v9 resolves an overlay point's timestamp to the NEAREST loaded bar, so an
// annotation whose bar isn't loaded would be drawn clamped to the data edge.
// The layer therefore only materializes annotations whose time lies inside the
// loaded data, and re-evaluates on every data change (`sync()`). That one rule
// gives chunked loading AND replay for free: in replay, a trade's entry marker,
// box and exit appear exactly when the replay reaches those bars.

import type { Chart, KLineData } from "klinecharts";
import type { Marker, TradePosition, LevelLine, Shape } from "./types";
import type { MarkerExt, PositionExt, LevelExt, SegmentExt, BoxExt, LabelExt } from "./overlays"; // type-only: no runtime klinecharts
import { PROFIT, LOSS } from "./colors";

const GROUP = "__tickline_trade";

interface MarkerRec { m: Marker; oid: string | null; anchor?: number; }
interface PositionRec { p: TradePosition; oid: string | null; phase: "hidden" | "open" | "closed"; endTs: number; }
interface LevelRec { l: LevelLine; oid: string | null; }
export type AnnotationKind = "markers" | "positions" | "levels";

interface ShapeRec { s: Shape; oid: string | null; from: number; to: number; born: number; }

/** Time span of a shape (for the "only draw what's loaded" rule). */
export function shapeSpan(s: Shape): [number, number] {
  if (s.kind === "label") return [s.ts, s.ts];
  return [Math.min(s.t1, s.t2), Math.max(s.t1, s.t2)];
}

/** Index of the last bar with timestamp <= ts (-1 if none). */
export function barIndexAtOrBefore(list: KLineData[], ts: number): number {
  let lo = 0, hi = list.length - 1, ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (list[mid].timestamp <= ts) { ans = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return ans;
}

export class TradeLayer {
  private markers: MarkerRec[] = [];
  private positions: PositionRec[] = [];
  private levels: LevelRec[] = [];
  private shapes = new Map<string, ShapeRec[]>();   // setId → its shapes
  private hidden = new Set<AnnotationKind>();        // groups the user hid (object tree eye)

  constructor(private chart: Chart, private periodMs: () => number, private knownUntil: () => number | null = () => null) {}

  /** Hide / show a whole annotation group; it keeps its data. */
  setHidden(kind: AnnotationKind, hidden: boolean): void {
    if (hidden === this.hidden.has(kind)) return;
    if (hidden) this.hidden.add(kind); else this.hidden.delete(kind);
    this.sync();
  }
  isHidden(kind: AnnotationKind): boolean { return this.hidden.has(kind); }

  setMarkers(marks: Marker[]): void {
    this.removeAll(this.markers);
    this.markers = [...marks].sort((a, b) => a.ts - b.ts).map((m) => ({ m, oid: null }));
    this.sync();
  }
  setPositions(ps: TradePosition[]): void {
    this.removeAll(this.positions);
    this.positions = ps.map((p) => ({ p, oid: null, phase: "hidden" as const, endTs: 0 }));
    this.sync();
  }
  setLevels(ls: LevelLine[]): void {
    this.removeAll(this.levels);
    this.levels = ls.map((l) => ({ l, oid: null }));
    this.sync();
  }
  /** Replace one named set of shapes (other sets are untouched). */
  setShapes(shapes: Shape[], setId = "default"): void {
    this.removeAll(this.shapes.get(setId) ?? []);
    this.shapes.set(setId, shapes.map((s) => { const [from, to] = shapeSpan(s); return { s, oid: null, from, to, born: s.born ?? -Infinity }; }));
    this.sync();
  }
  /** Remove one set, or every set when no id is given. */
  clearShapes(setId?: string): void {
    for (const [id, recs] of [...this.shapes]) {
      if (setId != null && id !== setId) continue;
      this.removeAll(recs);
      this.shapes.delete(id);
    }
  }
  clear(): void {
    this.chart.removeOverlay({ groupId: GROUP } as never);
    this.markers = []; this.positions = []; this.levels = []; this.shapes.clear();
  }
  /** The engine dropped every overlay (e.g. removeOverlay() with no args): forget ids, re-create. */
  invalidate(): void {
    for (const r of this.markers) r.oid = null;
    for (const r of this.positions) { r.oid = null; r.phase = "hidden"; }
    for (const r of this.levels) r.oid = null;
    for (const recs of this.shapes.values()) for (const r of recs) r.oid = null;
    this.sync();
  }
  get counts(): { markers: number; positions: number; levels: number; shapes: number } {
    let shapes = 0;
    for (const recs of this.shapes.values()) shapes += recs.length;
    return { markers: this.markers.length, positions: this.positions.length, levels: this.levels.length, shapes };
  }

  private removeAll(recs: Array<{ oid: string | null }>): void {
    for (const r of recs) if (r.oid) this.chart.removeOverlay(r.oid);
  }
  private create(name: string, points: Array<{ timestamp: number; value: number }>, extendData: unknown): string | null {
    const id = this.chart.createOverlay({ name, groupId: GROUP, lock: true, points, extendData } as never);
    return (Array.isArray(id) ? id[0] : id) ?? null;
  }
  private precision(): number {
    try { return (this.chart as any).getPriceVolumePrecision?.()?.price ?? 2; } catch { return 2; }
  }

  /** Re-evaluate visibility against the currently loaded bars. Cheap; call after any data change. */
  sync(): void {
    if (!this.markers.length && !this.positions.length && !this.levels.length && !this.shapes.size) return;
    const list = (this.chart.getDataList?.() ?? []) as KLineData[];
    if (!list.length) {
      for (const r of this.markers) if (r.oid) { this.chart.removeOverlay(r.oid); r.oid = null; }
      for (const r of this.positions) if (r.oid) { this.chart.removeOverlay(r.oid); r.oid = null; r.phase = "hidden"; }
      for (const r of this.levels) if (r.oid) { this.chart.removeOverlay(r.oid); r.oid = null; }
      for (const recs of this.shapes.values()) for (const r of recs) if (r.oid) { this.chart.removeOverlay(r.oid); r.oid = null; }
      return;
    }
    const first = list[0].timestamp;
    const last = list[list.length - 1].timestamp;
    const lastEnd = last + this.periodMs(); // the newest bar covers [last, last+period)
    this.syncMarkers(list, first, lastEnd);
    this.syncPositions(first, last, lastEnd);
    this.syncLevels(first, lastEnd);
    this.syncShapes(first, lastEnd);
  }

  private syncShapes(first: number, lastEnd: number): void {
    // replay: a shape is decided at its born bar's close; while that bar is still forming at the cursor it stays hidden
    // (studies are computed from the lake's complete bars, so the forming bar's shapes already "know" its close)
    const known = this.knownUntil(), pMs = this.periodMs();
    for (const recs of this.shapes.values()) {
      for (const r of recs) {
        // born: unknown before that bar, so replay reveals it only once it gets there
        const visible = r.from < lastEnd && r.to >= first && r.born < lastEnd && (known == null || r.born + pMs <= known);
        if (visible && !r.oid) {
          const s = r.s;
          if (s.kind === "segment") {
            const ext: SegmentExt = { color: s.color ?? "#60a5fa", width: s.width ?? 1, dash: s.dash ?? false, label: s.label };
            r.oid = this.create("tlSegment", [{ timestamp: s.t1, value: s.p1 }, { timestamp: s.t2, value: s.p2 }], ext);
          } else if (s.kind === "box") {
            const ext: BoxExt = { fill: s.fill ?? "rgba(167,139,250,0.15)", border: s.border, label: s.label, labelColor: s.labelColor, labelV: s.labelV, labelH: s.labelH };
            r.oid = this.create("tlBox", [{ timestamp: s.t1, value: s.top }, { timestamp: s.t2, value: s.bottom }], ext);
          } else {
            const ext: LabelExt = { text: s.text, color: s.color ?? "#d4d4d8", position: s.position ?? "center", bg: s.bg, offset: s.offset };
            r.oid = this.create("tlLabel", [{ timestamp: s.ts, value: s.price }], ext);
          }
        } else if (!visible && r.oid) {
          this.chart.removeOverlay(r.oid); r.oid = null;
        }
      }
    }
  }

  private syncMarkers(list: KLineData[], first: number, lastEnd: number): void {
    const lastTs = list[list.length - 1].timestamp;
    const anchorOf = (m: Marker): number => {
      if (m.price != null) return m.price;
      const bar = list[barIndexAtOrBefore(list, m.ts)];
      return m.position === "aboveBar" ? bar.high : m.position === "belowBar" ? bar.low : bar.close;
    };
    for (const r of this.markers) {
      const { m } = r;
      const visible = !this.hidden.has("markers") && m.ts >= first && m.ts < lastEnd;
      if (visible && !r.oid) {
        const anchor = anchorOf(m);
        const color = m.color ?? (m.shape === "arrowDown" ? LOSS : PROFIT);
        const ext: MarkerExt = { position: m.position, shape: m.shape, color, text: m.text };
        r.oid = this.create("tlMarker", [{ timestamp: m.ts, value: anchor }], ext);
        r.anchor = anchor;
      } else if (visible && r.oid && m.price == null && m.ts >= lastTs) {
        // On the forming bar, high/low/close still move: follow them.
        const anchor = anchorOf(m);
        if (anchor !== r.anchor) {
          this.chart.overrideOverlay({ id: r.oid, points: [{ timestamp: m.ts, value: anchor }] } as never);
          r.anchor = anchor;
        }
      } else if (!visible && r.oid) {
        this.chart.removeOverlay(r.oid); r.oid = null;
      }
    }
  }

  private syncPositions(first: number, last: number, lastEnd: number): void {
    for (const r of this.positions) {
      const { p } = r;
      const phase: PositionRec["phase"] =
        this.hidden.has("positions") || p.entryTs < first || p.entryTs >= lastEnd ? "hidden"
        : p.exitTs != null && p.exitTs < lastEnd ? "closed" : "open";
      const endTs = phase === "closed" ? p.exitTs! : last;
      if (phase === "hidden") {
        if (r.oid) { this.chart.removeOverlay(r.oid); r.oid = null; }
        r.phase = phase;
        continue;
      }
      if (r.oid && r.phase === phase && r.endTs === endTs) continue; // nothing moved
      const points = [
        { timestamp: p.entryTs, value: p.entryPrice },
        { timestamp: endTs, value: p.targetPrice ?? p.entryPrice },
        { timestamp: endTs, value: p.stopPrice ?? p.entryPrice },
      ];
      if (phase === "closed" && p.exitPrice != null) points.push({ timestamp: p.exitTs!, value: p.exitPrice });
      const ext: PositionExt = {
        side: p.side, entry: p.entryPrice, stop: p.stopPrice, target: p.targetPrice,
        exit: phase === "closed" ? p.exitPrice : undefined, closed: phase === "closed",
        label: p.label, precision: this.precision(),
      };
      if (r.oid) this.chart.overrideOverlay({ id: r.oid, points, extendData: ext } as never);
      else r.oid = this.create("tlPosition", points, ext);
      r.phase = phase;
      r.endTs = endTs;
    }
  }

  private syncLevels(first: number, lastEnd: number): void {
    for (const r of this.levels) {
      const { l } = r;
      const visible = !this.hidden.has("levels") && l.fromTs < lastEnd && l.toTs >= first;
      if (visible && !r.oid) {
        const ext: LevelExt = { color: l.color ?? "#f59e0b", width: l.width ?? 1, dash: l.dash ?? true, label: l.label };
        r.oid = this.create("tlLevel", [{ timestamp: l.fromTs, value: l.price }, { timestamp: l.toTs, value: l.price }], ext);
      } else if (!visible && r.oid) {
        this.chart.removeOverlay(r.oid); r.oid = null;
      }
    }
  }
}
