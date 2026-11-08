// Layout templates — how N charts tile a grid (the TradingView layout picker). Pure data: the
// host renders the grid with CSS grid; ChartManager only remembers which template is chosen.

export interface LayoutTemplate {
  id: string;
  label?: string;
  /** How many charts this layout holds. */
  count: number;
  /** CSS grid-template-columns / -rows, e.g. "repeat(2, 1fr)" or "3fr 2fr". */
  columns: string;
  rows: string;
  /** CSS grid-template-areas rows using a, b, c, … for cell 0, 1, 2, … (spans). */
  areas?: string[];
}

const AREA = "abcdefghijklmnop";

function grid(id: string, cols: number, rows: number, label?: string, areas?: string[]): LayoutTemplate {
  const count = areas ? new Set(areas.join(" ").split(/\s+/)).size : cols * rows;
  return { id, label, count, columns: `repeat(${cols}, 1fr)`, rows: `repeat(${rows}, 1fr)`, ...(areas ? { areas } : {}) };
}

/** The built-in catalog (same arrangements as TradingView's picker). */
export const LAYOUTS: LayoutTemplate[] = [
  grid("1", 1, 1, "Single"),
  grid("2h", 2, 1, "2 side by side"),
  grid("2v", 1, 2, "2 stacked"),
  grid("3h", 3, 1, "3 side by side"),
  grid("1L2R", 2, 2, "1 left, 2 right", ["a b", "a c"]),
  grid("1T2B", 2, 2, "1 top, 2 below", ["a a", "b c"]),
  grid("2x2", 2, 2, "2 × 2"),
  grid("1T3B", 3, 2, "1 top, 3 below", ["a a a", "b c d"]),
  grid("4h", 4, 1, "4 side by side"),
  grid("3x2", 3, 2, "3 × 2"),
  grid("2x3", 2, 3, "2 × 3"),
  grid("4x2", 4, 2, "4 × 2"),
  grid("3x3", 3, 3, "3 × 3"),
];

/** CSS for the grid container. */
export function layoutGridStyle(t: LayoutTemplate): { gridTemplateColumns: string; gridTemplateRows: string; gridTemplateAreas: string } {
  return {
    gridTemplateColumns: t.columns,
    gridTemplateRows: t.rows,
    gridTemplateAreas: t.areas ? t.areas.map((r) => `"${r}"`).join(" ") : "",
  };
}

/** CSS grid-area of cell `i` ("" when the template places cells in order). */
export function layoutCellArea(t: LayoutTemplate, i: number): string {
  return t.areas ? AREA[i] ?? "" : "";
}
