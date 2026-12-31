// Graphiques. Le moteur ne les connaît pas : comme les listes déroulantes, ils
// sont rangés dans des règles de mise en forme conditionnelle sans effet, dont
// les plages suivent les lignes insérées et l'annulation. Format décrit dans
// crates/cm-io-xlsx/src/graphiques.rs, qui les lit et les écrit dans les .xlsx.

import { parseRange, rangeName, type Range, type Workbook } from "./moteur";
import { usedColumns } from "./tri";

export const CHART_TYPES = {
  colonnes: "Colonnes",
  empilees: "Colonnes empilées",
  barres: "Barres",
  courbes: "Courbes",
  aires: "Aires",
  secteurs: "Secteurs",
  anneau: "Anneau",
  points: "Nuage de points",
} as const;
export type ChartType = keyof typeof CHART_TYPES;

export interface ChartSettings {
  type: ChartType;
  title: string;
  /** Une ou plusieurs plages, de mêmes lignes ou de mêmes colonnes. */
  data: { sheet: number; ranges: Range[] };
  /** La première ligne et la première colonne contiennent des noms. */
  header: boolean;
  labels: boolean;
  /** Une série par ligne au lieu d'une par colonne. */
  byRow: boolean;
}

export interface Place {
  row: number;
  column: number;
  /** Écart avec le coin de cette cellule, et taille, en pixels. */
  dx: number;
  dy: number;
  w: number;
  h: number;
}

export interface Chart extends Place, Omit<ChartSettings, "data"> {
  /** Place de la règle dans la feuille. */
  index: number;
  id: number;
  data: ChartSettings["data"] | null;
}

function rules(book: Workbook, sheet: number, kind: "graphique" | "donnees") {
  return book.getConditionalFormattingList(sheet).flatMap((view) => {
    if (view.cf_rule.type !== "Formula") return [];
    const mark = `"cm.${kind}"`;
    const at = view.cf_rule.formula.indexOf(mark);
    if (at < 0) return [];
    const numbers: number[] = [];
    const texts: string[] = [];
    for (const m of view.cf_rule.formula.slice(at + mark.length).matchAll(/"((?:[^"]|"")*)"|(\d+)/g)) {
      if (m[2]) numbers.push(Number(m[2]));
      else texts.push(m[1].replace(/""/g, '"'));
    }
    return [{ index: view.index, numbers, texts, ranges: view.range.split(" ").flatMap((r) => parseRange(r) ?? []) }];
  });
}

const sheetCount = (book: Workbook) => book.getWorksheetsProperties().length;

/** Plages des données. Une feuille dupliquée garde les siennes. */
function findData(book: Workbook, id: number, near: number): ChartSettings["data"] | null {
  const sheets = [near, ...Array.from({ length: sheetCount(book) }, (_, i) => i).filter((i) => i !== near)];
  for (const sheet of sheets) {
    const rule = rules(book, sheet, "donnees").find((r) => r.numbers[0] === id);
    if (rule?.ranges.length) return { sheet, ranges: rule.ranges };
  }
  return null;
}

export const readCharts = (book: Workbook, sheet: number): Chart[] =>
  rules(book, sheet, "graphique").flatMap(({ index, numbers, texts, ranges }) => {
    const [id, dx, dy, w, h, flags = 0] = numbers;
    if (!ranges[0] || !(w && h)) return [];
    return [{
      index,
      id,
      row: ranges[0].r1,
      column: ranges[0].c1,
      dx,
      dy,
      w,
      h,
      type: texts[0] in CHART_TYPES ? (texts[0] as ChartType) : "colonnes",
      title: texts[1] ?? "",
      header: !!(flags & 1),
      labels: !!(flags & 2),
      byRow: !!(flags & 4),
      data: findData(book, id, sheet),
    }];
  });

const quote = (text: string) => `"${text.replace(/\s+/g, " ").replace(/"/g, '""')}"`;
const rule = (args: (string | number)[]) => ({ type: "Formula" as const, formula: `=ET(FAUX;${args.join(";")})`, format: {}, stop_if_true: false });

const chartRule = (id: number, chart: Place & Omit<ChartSettings, "data">) =>
  rule([
    '"cm.graphique"',
    id,
    ...[chart.dx, chart.dy, chart.w, chart.h].map((n) => Math.max(0, Math.round(n))),
    (chart.header ? 1 : 0) + (chart.labels ? 2 : 0) + (chart.byRow ? 4 : 0),
    quote(chart.type),
    quote(chart.title),
  ]);
const cellName = ({ row, column }: Place) => rangeName({ r1: row, r2: row, c1: column, c2: column });

/** Pose un repère sur des cellules : il les suit quand on insère des lignes. */
export function trackData(book: Workbook, sheet: number, ranges: Range[]): number {
  let id = 1;
  for (let s = 0; s < sheetCount(book); s++) {
    for (const kind of ["graphique", "donnees"] as const) for (const r of rules(book, s, kind)) id = Math.max(id, r.numbers[0] + 1);
  }
  book.addConditionalFormatting(sheet, ranges.map(rangeName).join(" "), rule(['"cm.donnees"', id]));
  return id;
}

export const dataRanges = (book: Workbook, id: number) => findData(book, id, 0);

/** Retire les repères qui ne servent ni à un graphique ni à `used`. */
export function untrackData(book: Workbook, used: Set<number>) {
  const kept = new Set(used);
  for (let s = 0; s < sheetCount(book); s++) for (const r of rules(book, s, "graphique")) kept.add(r.numbers[0]);
  for (let s = 0; s < sheetCount(book); s++) {
    for (const r of rules(book, s, "donnees").sort((a, b) => b.index - a.index)) if (!kept.has(r.numbers[0])) book.deleteConditionalFormatting(s, r.index);
  }
}

/** À appeler dans `group` : plusieurs règles changent. */
export function addChart(book: Workbook, sheet: number, chart: Place & ChartSettings) {
  const id = trackData(book, chart.data.sheet, chart.data.ranges);
  book.addConditionalFormatting(sheet, cellName(chart), chartRule(id, chart));
}

export function deleteChart(book: Workbook, sheet: number, chart: Chart) {
  book.deleteConditionalFormatting(sheet, chart.index);
  // Données gardées si une copie de la feuille s'en sert encore.
  for (let s = 0; s < sheetCount(book); s++) if (rules(book, s, "graphique").some((r) => r.numbers[0] === chart.id)) return;
  for (let s = 0; s < sheetCount(book); s++) {
    for (const r of rules(book, s, "donnees").reverse()) if (r.numbers[0] === chart.id) book.deleteConditionalFormatting(s, r.index);
  }
}

/** Déplace ou redimensionne. */
export const placeChart = (book: Workbook, sheet: number, chart: Chart, place: Place) =>
  book.updateConditionalFormatting(sheet, chart.index, cellName(place), chartRule(chart.id, { ...chart, ...place }));

// --- Données --------------------------------------------------------------------------------

export interface Series {
  name: string;
  values: (number | null)[];
  /** Valeurs telles qu'affichées dans les cellules. */
  texts: string[];
}

export interface ChartData {
  categories: string[];
  /** Abscisses d'un nuage de points. */
  xs: (number | null)[];
  series: Series[];
  /** Format de nombre de la première valeur. */
  format: string;
}

const MAX_POINTS = 5000;

/** Limite une colonne entière aux lignes remplies. */
export function trimRange(book: Workbook, sheet: number, r: Range): Range {
  if (r.r2 - r.r1 < 2000 && r.c2 - r.c1 < 200) return r;
  const columns = usedColumns(book, sheet).filter((c) => c >= r.c1 && c <= r.c2);
  const last = Math.max(r.r1, ...columns.map((c) => book.getRowsWithData(sheet, c).at(-1) ?? 0));
  return { ...r, r2: Math.min(r.r2, last), c2: Math.min(r.c2, columns.at(-1) ?? r.c1) };
}

export function chartData(book: Workbook, settings: Pick<ChartSettings, "header" | "labels" | "byRow"> & { data: ChartSettings["data"] | null }): ChartData {
  const empty: ChartData = { categories: [], xs: [], series: [], format: "general" };
  if (!settings.data) return empty;
  const { sheet, ranges } = settings.data;
  // Tableau de cellules : les plages côte à côte, ou l'une sous l'autre.
  type Cell = { text: string; value: number | null; format: string };
  const stacked = ranges.length > 1 && ranges.every((r) => r.c1 === ranges[0].c1 && r.c2 === ranges[0].c2);
  const grid: Cell[][] = [];
  for (const range of ranges) {
    const r = trimRange(book, sheet, range);
    const height = Math.min(r.r2 - r.r1 + 1, MAX_POINTS);
    const width = Math.min(r.c2 - r.c1 + 1, MAX_POINTS);
    const block = book.getCellsBlock(sheet, r.r1, r.c1, width, height);
    const top = stacked ? grid.length : 0;
    const left = stacked ? 0 : (grid[0]?.length ?? 0);
    for (let i = 0; i < height; i++) {
      grid[top + i] ??= Array.from({ length: left }, () => ({ text: "", value: null, format: "general" }));
      for (let j = 0; j < width; j++) grid[top + i][left + j] = { text: "", value: null, format: "general" };
    }
    for (const cell of block.texts) {
      const i = cell.row - r.r1;
      const j = cell.column - r.c1;
      const format = block.styles[block.style_indices[i * width + j]].style.num_fmt;
      const value = cell.cell_type === 1 ? numberAt(book, sheet, cell.row, cell.column) : null;
      grid[top + i][left + j] = { text: cell.text, value, format };
    }
  }
  if (!grid.length) return empty;
  // Ramené au cas courant : une série par colonne.
  const table = settings.byRow ? grid[0].map((_, j) => grid.map((row) => row[j])) : grid;
  const [names, first] = settings.byRow ? [settings.labels, settings.header] : [settings.header, settings.labels];
  const rows = names ? table.slice(1) : table;
  const from = first ? 1 : 0;
  const series: Series[] = [];
  for (let j = from; j < table[0].length; j++) {
    series.push({
      name: (names && table[0][j].text) || `Série ${j - from + 1}`,
      values: rows.map((row) => row[j].value),
      texts: rows.map((row) => row[j].text),
    });
  }
  return {
    categories: rows.map((row, i) => (first ? row[0].text : String(i + 1))),
    xs: rows.map((row, i) => (first ? row[0].value : i + 1)),
    series,
    format: rows.flatMap((row) => row.slice(from)).find((c) => c.value !== null)?.format ?? "general",
  };
}

/** Valeur d'une cellule de nombre. Le moteur ne donne que le contenu saisi ou le
    texte affiché : ce dernier suffit pour dessiner. */
function numberAt(book: Workbook, sheet: number, row: number, column: number): number | null {
  const content = book.getCellContent(sheet, row, column);
  return parseShown(content.startsWith("=") ? book.getFormattedCellValue(sheet, row, column) : content);
}

/** « 1 234,50 € », « 12 % », « (3,5) », « 31/12/2026 14:30 », « 08:15 ». */
export function parseShown(text: string): number | null {
  const date = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?: (.*))?$/.exec(text.trim());
  const time = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(date ? (date[4] ?? "") : text.trim());
  const day = date ? Math.round(Date.UTC(Number(date[3]), Number(date[2]) - 1, Number(date[1])) / 86_400_000) + 25569 : 0;
  const hour = time ? (Number(time[1]) + Number(time[2]) / 60 + Number(time[3] ?? 0) / 3600) / 24 : 0;
  if (date || time) return day + hour;
  // Le nombre au milieu de son unité.
  const m = /([-−(]?)[^\d,(−-]*([-−]?)(\d[\d\s\u00a0\u202f]*(?:,\d+)?(?:E[+-]?\d+)?)/i.exec(text);
  if (!m) return null;
  const n = Number(m[3].replace(/[\s\u00a0\u202f]/g, "").replace(",", "."));
  if (!Number.isFinite(n)) return null;
  return (m[1] || m[2] ? -n : n) / (/%/.test(text) ? 100 : 1);
}
