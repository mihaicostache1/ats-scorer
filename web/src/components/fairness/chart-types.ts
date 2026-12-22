/** The shapes the comparison chart takes. Types only, so importing them costs no JavaScript. */

export interface Series {
  key: "a" | "b";
  name: string;
}

export interface ChartDatum {
  label: string;
  a: number | null;
  b: number | null;
  /** Text drawn above the bar, e.g. "2.2% ▼". */
  aText: string;
  bText: string;
}

export interface ChartTableRow {
  label: string;
  cells: string[];
}
