// tickline/react — thin React wrapper over ChartController, plus hooks that read
// ChartManager / ChartController state (layout, active chart, objects, values) so a React
// host renders its own toolbars and panels from TickLine's state instead of copying it.
// The core is framework-neutral; this only bridges its events into React.

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createChart, ChartController } from "./ChartController";
import type { ChartManager, LayoutState } from "./ChartManager";
import type { ChartOptions } from "./adapters";
import type { ChartObject, ChartValues } from "./types";
import type { ReplayController, ReplayControllerState } from "./ReplayController";

export interface TickLineChartProps extends ChartOptions {
  className?: string;
  style?: React.CSSProperties;
  /** Called once the controller is created; use it to drive the chart imperatively. */
  onReady?: (chart: ChartController) => void;
}

export function TickLineChart({ className, style, onReady, ...opts }: TickLineChartProps) {
  const elRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<ChartController | null>(null);

  useEffect(() => {
    if (!elRef.current) return;
    const chart = createChart(elRef.current, opts);
    chartRef.current = chart;
    onReady?.(chart);
    return () => { chart.dispose(); chartRef.current = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return <div ref={elRef} className={className} style={{ width: "100%", height: "100%", ...style }} />;
}

const noop = () => () => {};

/** The manager's layout state (template, active index, maximized, sync, cells); re-renders on change. */
export function useLayoutState(manager: ChartManager | null | undefined): LayoutState | null {
  // a stable subscribe per manager: a new function each render would re-subscribe every render
  const subscribe = useCallback((cb: () => void) => (manager ? manager.on("change", cb) : noop()), [manager]);
  return useSyncExternalStore(subscribe, () => manager?.getState() ?? null);
}

/** The chart the shared UI acts on. */
export function useActiveChart(manager: ChartManager | null | undefined): ChartController | null {
  useLayoutState(manager);
  return manager?.activeChart ?? null;
}

/** A chart's objects (indicators, studies, series, drawings, annotation groups). */
export function useChartObjects(chart: ChartController | null | undefined): ChartObject[] {
  const [objs, setObjs] = useState<ChartObject[]>(() => chart?.getObjects() ?? []);
  useEffect(() => {
    if (!chart) { setObjs([]); return; }
    setObjs(chart.getObjects());
    return chart.on("objectsChange", () => setObjs(chart.getObjects()));
  }, [chart]);
  return objs;
}

/** Values at the bar under the crosshair; when the pointer is off the chart, at `fallbackTs`
 *  (e.g. a replay cursor) or the newest bar. Updates at most once per animation frame. */
export function useChartValues(chart: ChartController | null | undefined, fallbackTs?: number | null): ChartValues | null {
  const [vals, setVals] = useState<ChartValues | null>(null);
  const fallback = useRef(fallbackTs);
  fallback.current = fallbackTs;
  const hover = useRef<number | null>(null);
  const tick = useRef<() => void>(() => {});
  useEffect(() => {
    if (!chart) { setVals(null); return; }
    let raf = 0;
    const update = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => setVals(chart.valuesAt(hover.current ?? fallback.current ?? null)));
    };
    tick.current = update;
    hover.current = null;
    update();
    const offs = [
      chart.on("crosshairMove", (e) => { hover.current = e.ts || null; update(); }),   // ts 0 = pointer left
      chart.on("objectsChange", update),
      chart.on("barsChange", update),
    ];
    return () => { cancelAnimationFrame(raf); offs.forEach((o) => o()); };
  }, [chart]);
  useEffect(() => { if (hover.current == null) tick.current(); }, [fallbackTs]);
  return vals;
}

/** A ReplayController's state (cursor, playing, speed, clock…); re-renders on change. */
export function useReplayState(replay: ReplayController | null | undefined): ReplayControllerState | null {
  const [s, setS] = useState<ReplayControllerState | null>(() => replay?.state ?? null);
  useEffect(() => {
    if (!replay) { setS(null); return; }
    setS(replay.state);
    return replay.onState(setS);
  }, [replay]);
  return s;
}

export { createChart, ChartController } from "./ChartController";
export type { ChartOptions } from "./adapters";
export type { LayoutState } from "./ChartManager";
