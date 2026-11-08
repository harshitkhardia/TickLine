// MockDatafeed — self-contained synthetic prices. No backend required.
// Used as a fallback (VITE_USE_MOCK=1) so the demo runs standalone / in CI.
// Always marks data as synthetic via onMockFlag(true).
//
// Price is a fixed function of (symbol, time): a few slow waves plus smooth noise sampled every 10s. Every
// window, every timeframe and the live tail sample the SAME path, so a 5m bar is exactly the
// fold of its 1m bars and the live edge continues the history (a per-request random walk
// made 1m/5m disagree and the live tail jump).

import type { Datafeed } from "tickline";
import { type Bar, type Period, type Unsubscribe } from "tickline";

const MIN = 60_000;
const PERIOD_MS: Record<string, number> = {
  "1m": MIN, "3m": 3 * MIN, "5m": 5 * MIN, "15m": 15 * MIN, "30m": 30 * MIN,
  "1h": 60 * MIN, "4h": 240 * MIN, "1d": 1440 * MIN,
};

function hash(n: number): number { // deterministic 0..1 from an integer
  let t = (n + 0x6D2B79F5) | 0;
  t = Math.imul(t ^ (t >>> 15), 1 | t);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

function symbolSeed(symbol: string): number {
  return Array.from(symbol).reduce((h, c) => (h * 31 + c.charCodeAt(0)) | 0, 7);
}

const STEP = 10_000; // the path is sampled every 10s, so even a 1m bar has a real body and wicks
const STEPS_PER_MIN = MIN / STEP;

/** Smooth 0-centred noise: random values at integer x, eased in between (continuous path). */
function valueNoise(seed: number, x: number): number {
  const i = Math.floor(x), f = x - i, e = f * f * (3 - 2 * f);
  const a = hash(i ^ seed), b = hash((i + 1) ^ seed);
  return a + (b - a) * e - 0.5;
}

/** Price of `symbol` at 10s step `s` (ms epoch / 10k). */
function priceAt(seed: number, s: number): number {
  const base = 20000 + (Math.abs(seed) % 5000);
  const m = s / STEPS_PER_MIN;
  const wave = 0.03 * Math.sin(m / 1440 + seed) + 0.01 * Math.sin(m / 97 + seed / 3) + 0.004 * Math.sin(m / 13);
  const noise =
    0.0016 * valueNoise(seed, s / 24) +      // ~4-minute swings
    0.0009 * valueNoise(seed * 3 + 1, s / 6) + // ~1-minute swings
    0.0004 * valueNoise(seed * 7 + 2, s / 2);  // ~20-second jitter
  return base * (1 + wave + noise);
}

function barAt(seed: number, ts: number, step: number, upto = Infinity): Bar {
  const s0 = Math.floor(ts / STEP);
  const s1 = Math.min(s0 + step / STEP, Math.floor(upto / STEP) + 1);
  let high = -Infinity, low = Infinity, volume = 0;
  for (let s = s0; s < s1; s++) {
    const p = priceAt(seed, s);
    high = Math.max(high, p); low = Math.min(low, p);
    volume += 80 + Math.floor(hash(s * 7 + seed) * 250);
  }
  const open = priceAt(seed, s0);
  const close = priceAt(seed, s1 - 1);
  return { ts, open, high, low, close, volume };
}

function genBars(symbol: string, period: Period, from: number, to: number): Bar[] {
  const step = PERIOD_MS[period] ?? PERIOD_MS["5m"];
  const seed = symbolSeed(symbol);
  const bars: Bar[] = [];
  const end = Math.min(to, Date.now());
  for (let t = Math.floor(from / step) * step; t <= end; t += step) bars.push(barAt(seed, t, step, end));
  return bars;
}

export function createMockDatafeed(): Datafeed {
  return {
    async getBars(symbol, period, from, to) {
      await new Promise((r) => setTimeout(r, 60)); // simulate latency
      return genBars(symbol, period, from, to);
    },
    subscribe(symbol, period, onBar) {
      const step = PERIOD_MS[period] ?? PERIOD_MS["5m"];
      const seed = symbolSeed(symbol);
      const timer = setInterval(() => {
        const now = Date.now();
        onBar(barAt(seed, Math.floor(now / step) * step, step, now)); // the forming bar so far
      }, 1000);
      return (() => clearInterval(timer)) as Unsubscribe;
    },
  };
}
