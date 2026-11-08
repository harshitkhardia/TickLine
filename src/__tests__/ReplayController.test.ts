import { describe, it, expect, vi } from "vitest";
import { StaticDatafeed } from "../StaticDatafeed";
import { ReplayController } from "../ReplayController";
import type { Bar, SessionSpec } from "../types";

const MIN = 60_000;
const T0 = Date.UTC(2025, 0, 6, 3, 45);   // Mon 09:15 IST
const NSE: SessionSpec = { tz: "Asia/Kolkata", sessions: [{ start: "09:15", end: "15:30" }] };
const m1 = (n: number, t0 = T0): Bar[] => Array.from({ length: n }, (_, i) => ({ ts: t0 + i * MIN, open: i, high: i + 1, low: i - 1, close: i, volume: 1 }));
const fold = (bars: Bar[]): Bar => ({
  ts: bars[0].ts, open: bars[0].open, close: bars[bars.length - 1].close, volume: bars.length,
  high: Math.max(...bars.map((b) => b.high)), low: Math.min(...bars.map((b) => b.low)),
});

function feed(n = 60) {
  const one = m1(n);
  const five = Array.from({ length: Math.ceil(n / 5) }, (_, k) => fold(one.slice(k * 5, k * 5 + 5)));
  return { one, f: new StaticDatafeed().set("NIFTY", "1m", one).set("NIFTY", "5m", five).set("BANK", "1m", m1(n)) };
}

describe("ReplayController", () => {
  it("passes through without a cursor", async () => {
    const { f } = feed();
    const r = new ReplayController(f);
    expect(await r.getBars("NIFTY", "1m", 0, Infinity)).toHaveLength(60);
    expect(r.getRange("NIFTY", "1m")).toEqual(f.getRange("NIFTY", "1m"));
    expect(r.state.active).toBe(false);
  });

  it("clips to the cursor and rebuilds the forming higher-TF bar from 1m", async () => {
    const { f, one } = feed();
    const r = new ReplayController(f, { session: () => NSE });
    r.start(T0 + 7 * MIN);   // 09:22: the 09:20 5m bar has 3 of its 5 minutes
    expect((await r.getBars("NIFTY", "1m", 0, Infinity)).map((b) => b.ts)).toEqual(one.slice(0, 8).map((b) => b.ts));
    const five = await r.getBars("NIFTY", "5m", 0, Infinity);
    expect(five).toHaveLength(2);
    expect(five[1]).toEqual({ ...fold(one.slice(5, 8)), volume: 3 });
    expect(r.getRange("NIFTY", "5m")!.to).toBe(T0 + 7 * MIN);
  });

  it("drops a higher-TF bar none of which has happened", async () => {
    const { f } = feed();
    const r = new ReplayController(f, { session: () => NSE });
    r.start(T0 + 4 * MIN);   // the end of the first 5m bar: it is complete, the next one absent
    const five = await r.getBars("NIFTY", "5m", 0, Infinity);
    expect(five).toHaveLength(1);
    expect(five[0].close).toBe(4);
  });

  it("steps one clock bar at a time and pushes 1m bars of every subscribed symbol", async () => {
    const { f } = feed();
    const r = new ReplayController(f, { session: () => NSE });
    r.setClock("NIFTY", "5m");
    const nifty: number[] = [], bank: number[] = [];
    r.subscribe("NIFTY", "1m", (b) => nifty.push(b.ts));
    r.subscribe("BANK", "1m", (b) => bank.push(b.ts));
    r.start(T0 + 2 * MIN);   // mid-bar: the first step completes it
    await r.step();
    expect(r.state.cursor).toBe(T0 + 4 * MIN);
    await r.step(2);
    expect(r.state.cursor).toBe(T0 + 14 * MIN);
    expect(nifty).toEqual(Array.from({ length: 12 }, (_, i) => T0 + (i + 3) * MIN));
    expect(bank).toEqual(nifty);
  });

  it("ends at the last bar and stays there", async () => {
    const { f } = feed(12);
    const r = new ReplayController(f, { session: () => NSE, chunkMs: 5 * MIN });
    r.setClock("NIFTY", "5m");
    r.start(T0 + 9 * MIN);
    await r.step(5);
    expect(r.state.cursor).toBe(T0 + 11 * MIN);
    await r.step();
    expect(r.state.ended).toBe(true);
    expect(r.state.cursor).toBe(T0 + 11 * MIN);
  });

  it("fires onSeek on start / seek / stop, and live bars only pass outside replay", () => {
    const live = new Set<(b: Bar) => void>();
    const inner = { getBars: async () => [], subscribe: (_s: string, _p: string, cb: (b: Bar) => void) => { live.add(cb); return () => live.delete(cb); } };
    const r = new ReplayController(inner);
    const seeks = vi.fn();
    r.onSeek(seeks);
    const got: Bar[] = [];
    r.subscribe("X", "1m", (b) => got.push(b));
    const bar = m1(1)[0];
    for (const cb of live) cb(bar);
    r.start(T0);
    for (const cb of live) cb(bar);
    r.stop();
    expect(got).toHaveLength(1);
    expect(seeks).toHaveBeenCalledTimes(2);
  });
});
