// A demo StudyProvider computed in the browser from the demo datafeed — stands in for a
// backend (QuantPrime serves real studies, e.g. CPrice Action, over HTTP). It shows the whole
// contract: a schema with inputs / styles / values, and results of shapes + per-bar values.

import type { Datafeed, StudyProvider, StudySchema, StudyResult, Shape, Bar } from "tickline";

const SWINGS: StudySchema = {
  id: "swings",
  name: "Pivot Swings",
  short: "Swings",
  description: "Pivot highs / lows joined into a zigzag, with the last swing's range as a zone.",
  overlay: true,
  inputs: [
    { kind: "int", key: "lookback", label: "Pivot lookback", default: 5, min: 2, max: 50 },
    { kind: "bool", key: "labels", label: "Show HH / LL labels", default: true },
    { kind: "choice", key: "zone", label: "Zone", default: "last", options: ["none", "last", "all"] },
  ],
  styles: [
    { key: "zigzag", label: "Zigzag", kind: "line", color: "rgba(96,165,250,0.8)", width: 1, dash: true },
    { key: "high", label: "Swing high", kind: "label", color: "#f87171" },
    { key: "low", label: "Swing low", kind: "label", color: "#34d399" },
    { key: "zone", label: "Swing zone", kind: "box", fill: "rgba(167,139,250,0.12)", border: "rgba(167,139,250,0.5)" },
  ],
  values: [
    { key: "trend", label: "Trend" },
    { key: "lastHigh", label: "Last swing high", precision: 2 },
    { key: "lastLow", label: "Last swing low", precision: 2 },
  ],
};

export function createDemoStudies(feed: Datafeed): StudyProvider {
  return {
    list: async () => [SWINGS],
    async compute(req): Promise<StudyResult> {
      if (req.id !== "swings") throw new Error(`unknown study ${req.id}`);
      const bars = await feed.getBars(req.symbol, req.period, req.from, req.to);
      return swings(bars, Number(req.inputs.lookback), Boolean(req.inputs.labels), String(req.inputs.zone));
    },
  };
}

function swings(bars: Bar[], L: number, labels: boolean, zone: string): StudyResult {
  type P = { i: number; hi: boolean; price: number; born: number };
  const piv: P[] = [];
  for (let i = L; i < bars.length - L; i++) {
    let hi = true, lo = true;
    for (let k = 1; k <= L; k++) {
      if (bars[i - k].high > bars[i].high || bars[i + k].high >= bars[i].high) hi = false;
      if (bars[i - k].low < bars[i].low || bars[i + k].low <= bars[i].low) lo = false;
    }
    const born = bars[i + L].ts;                     // known L bars later (no look-ahead)
    const last = piv[piv.length - 1];
    for (const [isHi, ok, price] of [[true, hi, bars[i].high], [false, lo, bars[i].low]] as const) {
      if (!ok) continue;
      if (last && last.hi === isHi) {                 // keep the more extreme of two same-side pivots
        if (isHi ? price > last.price : price < last.price) Object.assign(last, { i, price, born });
      } else piv.push({ i, hi: isHi, price, born });
    }
  }
  const shapes: Shape[] = [];
  for (let k = 1; k < piv.length; k++) {
    const a = piv[k - 1], b = piv[k];
    shapes.push({ kind: "segment", t1: bars[a.i].ts, p1: a.price, t2: bars[b.i].ts, p2: b.price, style: "zigzag", born: b.born });
  }
  if (labels) {
    let prevHi: number | null = null, prevLo: number | null = null;
    for (const p of piv) {
      const ref = p.hi ? prevHi : prevLo;
      const text = p.hi ? (ref == null || p.price > ref ? "HH" : "LH") : (ref == null || p.price < ref ? "LL" : "HL");
      shapes.push({ kind: "label", ts: bars[p.i].ts, price: p.price, text, position: p.hi ? "above" : "below", style: p.hi ? "high" : "low", born: p.born });
      if (p.hi) prevHi = p.price; else prevLo = p.price;
    }
  }
  const zones = zone === "all" ? piv.slice(1) : zone === "last" ? piv.slice(-1) : [];
  for (const p of zones) {
    const k = piv.indexOf(p);
    if (k < 1) continue;
    const a = piv[k - 1];
    shapes.push({
      kind: "box", t1: bars[a.i].ts, t2: bars[Math.min(bars.length - 1, p.i + 20)].ts,
      top: Math.max(a.price, p.price), bottom: Math.min(a.price, p.price), style: "zone", born: p.born,
    });
  }
  // per-bar values: what was known at each bar
  const ts: number[] = [], trend: (string | null)[] = [], hiV: (number | null)[] = [], loV: (number | null)[] = [];
  let j = 0, lastHi: number | null = null, lastLo: number | null = null, tr: string | null = null;
  const byBorn = [...piv].sort((x, y) => x.born - y.born);
  for (const b of bars) {
    while (j < byBorn.length && byBorn[j].born <= b.ts) {
      const p = byBorn[j++];
      if (p.hi) { tr = lastHi != null && p.price > lastHi ? "Up" : lastHi != null ? "Down" : tr; lastHi = p.price; }
      else { tr = lastLo != null && p.price < lastLo ? "Down" : lastLo != null ? "Up" : tr; lastLo = p.price; }
    }
    ts.push(b.ts); trend.push(tr); hiV.push(lastHi); loV.push(lastLo);
  }
  return { shapes, values: [{ key: "trend", ts, v: trend }, { key: "lastHigh", ts, v: hiV }, { key: "lastLow", ts, v: loV }] };
}
