// Tableaux de bord : des blocs qui résument des tables ou des feuilles.
//
// Un tableau de bord est une feuille vide du moteur. Ses blocs, en JSON, sont
// dans une règle conditionnelle sans effet (`cm.bord`) en A1. Rien n'est écrit
// dans les cellules : tout est calculé à l'affichage, et à l'export.

import { addChart, dataRanges, trackData, untrackData, trimRange, parseShown, type ChartData, type ChartType } from "./graphiques";
import { group } from "./groupe";
import { CELL_NUMBER, readWorkbook, type Range, type Workbook } from "./moteur";
import { cellText, columnById, formatNumber, freeName, isChecked, isLink, jsonRule, parseDate, readJson, readTables, splitChoices, viewRows, type Column, type Table } from "./tables";
import { compareText, growDown, guessHeader } from "./tri";

export type Period = "jour" | "mois" | "trimestre" | "annee";
export interface Field {
  /** Numéro d'une colonne de table, ou titre d'une colonne de feuille. */
  key: string;
  by?: Period;
}

export const FUNCTIONS = {
  nombre: "Nombre de lignes",
  somme: "Somme",
  moyenne: "Moyenne",
  min: "Plus petite valeur",
  max: "Plus grande valeur",
  distinct: "Valeurs différentes",
} as const;
export interface Measure {
  fn: keyof typeof FUNCTIONS;
  key?: string;
}

export type Source = { table: number; view?: number } | { data: number };

export const BLOCKS = {
  croise: "Tableau croisé",
  graphique: "Graphique",
  chiffre: "Chiffre",
  liste: "Liste de lignes",
  texte: "Texte",
} as const;
export type BlockKind = keyof typeof BLOCKS;

export const SHARES = { "": "Valeurs", total: "% du total", ligne: "% de la ligne", colonne: "% de la colonne" } as const;

export interface Block {
  id: number;
  kind: BlockKind;
  title: string;
  /** Largeur, en quarts de la page. */
  width: number;
  source?: Source;
  rows: Field[];
  column?: Field;
  values: Measure[];
  share: keyof typeof SHARES;
  /** Du plus grand au plus petit, au lieu de l'ordre des noms. */
  biggest: boolean;
  chart: ChartType;
  /** Lignes montrées par une liste. */
  limit: number;
  text: string;
}

export interface Board {
  sheet: number;
  index: number;
  blocks: Block[];
}

const MARK = "cm.bord";

export function readBoard(book: Workbook, sheet: number): Board | null {
  const rule = readJson<{ blocks: Block[] }>(book, sheet, MARK);
  return rule && { sheet, index: rule.index, blocks: rule.value.blocks };
}

export const isBoard = (book: Workbook, sheet: number) => !!readJson(book, sheet, MARK);

export const writeBoard = (book: Workbook, { sheet, index, blocks }: Board) => book.updateConditionalFormatting(sheet, index, "A1", jsonRule(MARK, { blocks }));

export function createBoard(book: Workbook, name: string, blocks: Block[] = []): number {
  const free = freeName(name, book.getWorksheetsProperties().map((s) => s.name));
  book.newSheet();
  const sheet = book.getWorksheetsProperties().length - 1;
  book.renameSheet(sheet, free);
  book.addConditionalFormatting(sheet, "A1", jsonRule(MARK, { blocks }));
  book.setSelectedSheet(sheet);
  return sheet;
}

export const newBlock = (kind: BlockKind, source?: Source): Block => ({
  id: 0,
  kind,
  title: "",
  width: kind === "chiffre" ? 1 : kind === "croise" ? 4 : 2,
  source,
  rows: [],
  values: [{ fn: "nombre" }],
  share: "",
  biggest: false,
  chart: "colonnes",
  limit: 10,
  text: "",
});

/** Ajoute ou remplace un bloc. `range` : cellules d'une feuille à résumer. */
export function saveBlock(book: Workbook, sheet: number, block: Block, range?: { sheet: number; range: Range }) {
  const board = readBoard(book, sheet)!;
  const saved = { ...block, id: block.id || Math.max(0, ...board.blocks.map((b) => b.id)) + 1 };
  if (range) saved.source = { data: trackData(book, range.sheet, [range.range]) };
  const at = board.blocks.findIndex((b) => b.id === saved.id);
  if (at < 0) board.blocks.push(saved);
  else board.blocks[at] = saved;
  writeBoard(book, board);
  forgetData(book);
}

export function removeBlock(book: Workbook, sheet: number, id: number) {
  const board = readBoard(book, sheet)!;
  board.blocks = board.blocks.filter((b) => b.id !== id);
  writeBoard(book, board);
  forgetData(book);
}

/** Retire les repères de cellules que ni un bloc ni un graphique ne cite. */
function forgetData(book: Workbook) {
  const used = new Set<number>();
  for (let s = 0; s < book.getWorksheetsProperties().length; s++) {
    for (const { source } of readBoard(book, s)?.blocks ?? []) if (source && "data" in source) used.add(source.data);
  }
  untrackData(book, used);
}

// --- Données -------------------------------------------------------------------------------------

export interface SourceColumn {
  key: string;
  name: string;
  type: "texte" | "nombre" | "date" | "case" | "choix" | "liste";
  format: string;
  options?: string[];
}

export interface Data {
  columns: SourceColumn[];
  count: number;
  /** Valeur affichée, et sa valeur de calcul si c'est un nombre ou une date. */
  read: (key: string) => { text: string; value: number | null }[];
}

export class MissingSource extends Error {}

const columnKind = (c: Column): SourceColumn["type"] =>
  c.type === "choixMultiples" || c.type === "references" || c.type === "fichiers" ? "liste" : isLink(c) ? "texte" : (c.type as SourceColumn["type"]);

export const sourceTable = (book: Workbook, source: Source | undefined): Table | undefined =>
  source && "table" in source ? readTables(book).find((t) => t.id === source.table) : undefined;

const cached = <T>(make: (key: string) => T) => {
  const known = new Map<string, T>();
  return (key: string) => {
    if (!known.has(key)) known.set(key, make(key));
    return known.get(key)!;
  };
};

export function readSource(book: Workbook, source: Source | undefined, range?: { sheet: number; range: Range }): Data {
  if (range) return readCells(book, range.sheet, range.range);
  if (!source) throw new MissingSource("Choisissez une table ou une feuille à résumer.");
  if ("data" in source) {
    const found = dataRanges(book, source.data);
    if (!found) throw new MissingSource("Les cellules résumées n'existent plus.");
    return readCells(book, found.sheet, growDown(book, found.sheet, found.ranges[0]));
  }
  const table = sourceTable(book, source);
  if (!table) throw new MissingSource("La table résumée n'existe plus.");
  const view = viewOf(table, source);
  const rows = view ? viewRows(book, table, { ...view, group: null }).flatMap((g) => g.rows) : Array.from({ length: table.rows }, (_, i) => i + 2);
  return {
    columns: table.columns.map((c) => ({ key: String(c.id), name: c.name, type: columnKind(c), format: c.type === "date" ? "dd/mm/yyyy" : (c.format ?? "general"), options: c.options })),
    count: rows.length,
    read: cached((key) => {
      const column = columnById(table, Number(key));
      if (!column) throw new MissingSource("Une colonne résumée n'existe plus.");
      return rows.map((row) => {
        if (column.type === "case") return { text: isChecked(book, table, column, row) ? "Oui" : "Non", value: null };
        const text = cellText(book, table, column, row);
        return { text, value: text && book.getCellType(table.sheet, row, column.at) === CELL_NUMBER ? exact(book, table.sheet, row, column.at, text) : null };
      });
    }),
  };
}

/** Vue choisie. Sans elle, les totaux porteraient en silence sur toute la table. */
function viewOf(table: Table, source: Source | undefined) {
  const id = source && "view" in source ? source.view : undefined;
  const view = table.views.find((v) => v.id === id);
  if (id && !view) throw new MissingSource("La vue résumée n'existe plus.");
  return view;
}

export type Reader = (source: Source | undefined) => Data;

/** Lit chaque source une seule fois, pour un même affichage. */
export function reader(book: Workbook): Reader {
  const known = new Map<string, Data>();
  return (source) => {
    const key = JSON.stringify(source ?? null);
    if (!known.has(key)) known.set(key, readSource(book, source));
    return known.get(key)!;
  };
}

/** Le contenu saisi est plus précis que le nombre affiché. */
function exact(book: Workbook, sheet: number, row: number, column: number, text: string): number | null {
  const content = book.getCellContent(sheet, row, column);
  return parseShown(content.startsWith("=") || text.includes("/") ? text : content);
}

function readCells(book: Workbook, sheet: number, whole: Range): Data {
  const range = trimRange(book, sheet, whole);
  const header = guessHeader(book, sheet, range) || wordsOnly(book, sheet, range);
  const rows: number[] = [];
  for (let r = range.r1 + (header ? 1 : 0); r <= range.r2; r++) rows.push(r);
  const names: string[] = [];
  const at = new Map<string, number>();
  const columns = Array.from({ length: range.c2 - range.c1 + 1 }, (_, i): SourceColumn => {
    const c = range.c1 + i;
    const title = header ? book.getFormattedCellValue(sheet, range.r1, c) : "";
    const name = freeName(title || `Colonne ${i + 1}`, names);
    names.push(name);
    at.set(name, c);
    const full = rows.filter((r) => book.getCellContent(sheet, r, c) !== "").slice(0, 200);
    const numeric = full.length > 0 && full.every((r) => book.getCellType(sheet, r, c) === CELL_NUMBER);
    const format = numeric ? book.getCellStyle(sheet, full[0], c).style.num_fmt : "general";
    const date = numeric && parseDate(book.getFormattedCellValue(sheet, full[0], c).split(" ")[0]) !== null && /[dmy]/i.test(format);
    return { key: name, name, type: date ? "date" : numeric ? "nombre" : "texte", format };
  });
  return {
    columns,
    count: rows.length,
    read: cached((key) => {
      const c = at.get(key);
      if (c === undefined) throw new MissingSource(`La colonne « ${key} » n'existe plus.`);
      return rows.map((row) => {
        const text = book.getFormattedCellValue(sheet, row, c);
        return { text, value: text && book.getCellType(sheet, row, c) === CELL_NUMBER ? exact(book, sheet, row, c, text) : null };
      });
    }),
  };
}

/** Des mots tous différents en première ligne sont presque toujours des titres. */
export function wordsOnly(book: Workbook, sheet: number, { r1, r2, c1, c2 }: Range): boolean {
  const titles = Array.from({ length: c2 - c1 + 1 }, (_, i) => book.getFormattedCellValue(sheet, r1, c1 + i).trim().toLowerCase());
  return r2 > r1 && titles.every((t, i) => t && parseShown(t) === null && titles.indexOf(t) === i);
}

// --- Résumé --------------------------------------------------------------------------------------

const DAY = 86_400_000;
const toDate = (serial: number) => new Date((Math.floor(serial) - 25569) * DAY);

/** Groupe d'une date : son rang et son nom. */
function period(serial: number, by: Period): [number, string] {
  const date = toDate(serial);
  const [y, m] = [date.getUTCFullYear(), date.getUTCMonth()];
  if (by === "annee") return [y, String(y)];
  if (by === "trimestre") return [y * 4 + Math.floor(m / 3), `T${Math.floor(m / 3) + 1} ${y}`];
  if (by === "mois") return [y * 12 + m, date.toLocaleDateString("fr-FR", { month: "short", year: "numeric", timeZone: "UTC" })];
  return [Math.floor(serial), date.toLocaleDateString("fr-FR", { timeZone: "UTC" })];
}

const names = (format: Intl.DateTimeFormatOptions, count: number, day: (i: number) => number) =>
  Array.from({ length: count }, (_, i) => new Date(day(i)).toLocaleDateString("fr-FR", { ...format, timeZone: "UTC" }));
/** Mots qui ont leur propre ordre : les mois et les jours. */
const ORDERS = [names({ month: "long" }, 12, (i) => Date.UTC(2026, i, 1)), names({ weekday: "long" }, 7, (i) => Date.UTC(2026, 0, 5 + i))];

const EMPTY = "(vide)";
type Key = { label: string; order: number | string | null };

/** Groupes de chaque ligne pour ce champ. Une ligne à plusieurs choix est dans
    chacun d'eux. */
function keysOf(data: Data, field: Field): Key[][] {
  const column = data.columns.find((c) => c.key === field.key);
  if (!column) throw new MissingSource("Une colonne résumée n'existe plus.");
  const options = new Map(column.options?.map((o, i) => [o, i]));
  const calendar = column.type === "texte" && ORDERS.find((words) => data.read(field.key).every(({ text }) => !text || words.includes(text.toLowerCase())));
  if (calendar) for (const { text } of data.read(field.key)) if (text) options.set(text, calendar.indexOf(text.toLowerCase()));
  const key = (label: string): Key => ({ label: label || EMPTY, order: label ? (options.get(label) ?? label) : null });
  return data.read(field.key).map(({ text, value }) => {
    if (column.type === "date" && value !== null) {
      const [order, label] = period(value, field.by ?? "mois");
      return [{ label, order }];
    }
    if (column.type === "liste") {
      const parts = splitChoices(text);
      return parts.length ? parts.map(key) : [key("")];
    }
    return [value !== null && column.type === "nombre" ? { label: text, order: value } : key(text)];
  });
}

function compareKeys(a: Key, b: Key): number {
  if (a.order === null || b.order === null) return a.order === b.order ? 0 : a.order === null ? 1 : -1;
  if (typeof a.order === "number" && typeof b.order === "number") return a.order - b.order;
  return typeof a.order === "number" ? -1 : typeof b.order === "number" ? 1 : compareText(a.order, b.order);
}

function measure(data: Data, { fn, key }: Measure, rows: number[]): number | null {
  if (fn === "nombre" || !key) return rows.length;
  const cells = data.read(key);
  if (fn === "distinct") return new Set(rows.map((r) => cells[r].text).filter(Boolean)).size;
  let [count, sum, min, max] = [0, 0, Infinity, -Infinity];
  for (const r of rows) {
    const { value } = cells[r];
    if (value === null) continue;
    count++;
    sum += value;
    min = Math.min(min, value);
    max = Math.max(max, value);
  }
  if (!count) return null;
  return { somme: sum, moyenne: sum / count, min, max }[fn];
}

/** Format d'un résultat, celui de la colonne mesurée. */
function formatOf(data: Data, { fn, key }: Measure): string {
  if (fn === "nombre" || fn === "distinct" || !key) return "#,##0";
  const format = data.columns.find((c) => c.key === key)?.format ?? "general";
  return fn === "moyenne" && format === "general" ? "#,##0.00" : format;
}

export function show(n: number | null, format: string): string {
  if (n === null) return "";
  if (/[dy]/i.test(format.replace(/"[^"]*"|\[[^\]]*\]/g, "").replace(/general/i, ""))) return toDate(n).toLocaleDateString("fr-FR", { timeZone: "UTC" });
  return formatNumber(n, format);
}

export function measureName(data: Data, { fn, key }: Measure): string {
  const name = data.columns.find((c) => c.key === key)?.name;
  if (fn === "nombre" || !name) return "Nombre";
  return { somme: name, moyenne: `${name} (moyenne)`, min: `${name} (min)`, max: `${name} (max)`, distinct: `${name} (différents)` }[fn];
}

export interface SummaryRow {
  label: string;
  /** Profondeur : une ligne de niveau 0 qui en contient d'autres est leur total. */
  level: number;
  values: (number | null)[];
}

export interface Summary {
  /** Titre de la première colonne. */
  corner: string;
  heads: string[];
  formats: string[];
  rows: SummaryRow[];
  total: SummaryRow | null;
}

const MAX_COLUMNS = 60;
const MAX_ROWS = 2000;

/** Calcule un tableau croisé. Les totaux viennent des lignes, pas des sommes
    affichées : une moyenne reste juste. */
export function summarise(data: Data, block: Pick<Block, "rows" | "column" | "values" | "share" | "biggest">): Summary {
  const values = block.values.length ? block.values : [{ fn: "nombre" } as Measure];
  const all = Array.from({ length: data.count }, (_, i) => i);
  const split = (rows: number[], keys: Key[][]) => {
    const groups = new Map<string, { key: Key; rows: number[] }>();
    for (const row of rows) {
      for (const key of keys[row]) {
        const found = groups.get(key.label);
        if (found) found.rows.push(row);
        else groups.set(key.label, { key, rows: [row] });
      }
    }
    return [...groups.values()].sort((a, b) => compareKeys(a.key, b.key));
  };
  const columnKeys = block.column ? keysOf(data, block.column) : null;
  const heads = columnKeys ? split(all, columnKeys).slice(0, MAX_COLUMNS).map((g) => g.key.label) : [];
  const several = values.length > 1;
  const share = block.share;

  const raw = (rows: number[]): (number | null)[] => {
    const cells = columnKeys ? heads.map((head) => rows.filter((r) => columnKeys[r].some((k) => k.label === head))) : [];
    return [...cells, rows].flatMap((part) => values.map((m) => (part.length || m.fn === "nombre" ? measure(data, m, part) : null)));
  };
  const grand = raw(all);
  const cells = (rows: number[]) => {
    const line = raw(rows);
    if (!share) return line;
    return line.map((n, i) => {
      const last = line.length - values.length + (i % values.length);
      const base = share === "ligne" ? line[last] : share === "colonne" ? grand[i] : grand[last];
      return n === null || !base ? null : n / base;
    });
  };
  const rowKeys = block.rows.map((field) => keysOf(data, field));
  const lines: SummaryRow[] = [];
  const walk = (rows: number[], level: number) => {
    const groups = split(rows, rowKeys[level]).map((g) => ({ ...g, line: cells(g.rows) }));
    const last = groups[0]?.line.length - values.length;
    if (block.biggest) groups.sort((a, b) => (b.line[last] ?? -Infinity) - (a.line[last] ?? -Infinity));
    for (const g of groups) {
      if (lines.length >= MAX_ROWS) return;
      lines.push({ label: g.key.label, level, values: g.line });
      if (level + 1 < rowKeys.length) walk(g.rows, level + 1);
    }
  };
  if (rowKeys.length) walk(all, 0);
  const names = values.map((m) => measureName(data, m));
  return {
    corner: block.rows.map((f) => data.columns.find((c) => c.key === f.key)?.name ?? "").join(" / "),
    heads: [...heads.flatMap((h) => (several ? names.map((n) => `${h} · ${n}`) : [h])), ...(columnKeys ? (several ? names.map((n) => `Total · ${n}`) : ["Total"]) : names)],
    formats: Array.from({ length: (heads.length + 1) * values.length }, (_, i) => (share ? "0.0%" : formatOf(data, values[i % values.length]))),
    rows: lines,
    total: { label: "Total", level: 0, values: cells(all) },
  };
}

/** Résumé prêt à dessiner : une série par colonne, sans les totaux. */
export function summaryChart(summary: Summary, block: Block): ChartData {
  const n = Math.max(1, block.values.length);
  const count = block.column ? summary.heads.length - n : summary.heads.length;
  // Avec deux niveaux, seules les lignes les plus fines sont dessinées.
  const deep = Math.max(0, block.rows.length - 1);
  let parent = "";
  const rows = summary.rows.flatMap((row) => {
    if (row.level < deep) parent = row.label;
    return row.level === deep ? [{ ...row, label: deep ? `${parent} · ${row.label}` : row.label }] : [];
  });
  return {
    categories: rows.map((r) => r.label),
    xs: rows.map((_, i) => i + 1),
    series: summary.heads.slice(0, count).map((name, i) => ({ name, values: rows.map((r) => r.values[i]), texts: rows.map((r) => show(r.values[i], summary.formats[i])) })),
    format: summary.formats[0],
  };
}

export interface Listing {
  table: Table;
  columns: Column[];
  rows: number[];
  total: number;
}

/** Lignes d'une vue de table, pour un bloc « liste ». */
export function listing(book: Workbook, block: Block): Listing {
  const table = sourceTable(book, block.source);
  if (!table) throw new MissingSource("Choisissez une table.");
  const view = viewOf(table, block.source) ?? table.views[0];
  const rows = viewRows(book, table, view).flatMap((g) => g.rows);
  return { table, columns: table.columns.filter((c) => !view.hidden.includes(c.id)).slice(0, 8), rows: rows.slice(0, block.limit), total: rows.length };
}

/** Titre d'un bloc, écrit ou déduit de son contenu. */
export function blockTitle(book: Workbook, block: Block, read: Reader = (s) => readSource(book, s)): string {
  if (block.title || block.kind === "texte") return block.title;
  try {
    if (block.kind === "liste") {
      const { table } = listing(book, block);
      const view = table.views.find((v) => v.id === (block.source as { view?: number }).view);
      return view && view !== table.views[0] ? `${table.name} · ${view.name}` : table.name;
    }
    const data = read(block.source);
    const what = (block.values.length ? block.values : [{ fn: "nombre" } as Measure]).map((m) => (m.fn === "nombre" ? `Nombre${"table" in block.source! ? ` · ${sourceTable(book, block.source)!.name}` : ""}` : measureName(data, m))).join(", ");
    const by = [...block.rows, ...(block.column ? [block.column] : [])].map((f) => data.columns.find((c) => c.key === f.key)?.name.toLowerCase()).filter(Boolean);
    return by.length ? `${what} par ${by.join(" et ")}` : what;
  } catch {
    return BLOCKS[block.kind];
  }
}

// --- Export ----------------------------------------------------------------------------------------

/** Copie du classeur où les tableaux de bord sont écrits dans leurs cellules,
    avec de vrais graphiques. Le classeur lui-même s'il n'en a pas. */
export function withBoardsWritten(book: Workbook): Workbook {
  const sheets = book.getWorksheetsProperties().flatMap((_, i) => (isBoard(book, i) ? [i] : []));
  if (!sheets.length) return book;
  const copy = readWorkbook(book.toBytes());
  group(copy, () => {
    for (const sheet of sheets) writeCells(copy, sheet);
  });
  return copy;
}

function writeCells(book: Workbook, sheet: number) {
  let row = 1;
  let wide = 1;
  const text = (r: number, c: number, value: string) => value && book.setUserInput(sheet, r, c, `'${value}`);
  const number = (r: number, c: number, n: number) => book.setUserInput(sheet, r, c, String(Number(n.toPrecision(14))).replace(".", ","));
  const style = (r: number, c: number, width: number, height: number, path: string, value: string) => book.updateRangeStyle({ sheet, row: r, column: c, width, height }, path, value);
  const read = reader(book);
  for (const block of readBoard(book, sheet)!.blocks) {
    const title = blockTitle(book, block, read);
    if (title) {
      text(row, 1, title);
      style(row, 1, 1, 1, "font.b", "true");
      style(row, 1, 1, 1, "font.size", "14");
      row++;
    }
    try {
      if (block.kind === "texte") {
        for (const line of block.text.split("\n")) text(row++, 1, line);
      } else if (block.kind === "liste") {
        const { table, columns, rows } = listing(book, block);
        columns.forEach((c, i) => text(row, i + 1, c.name));
        style(row, 1, columns.length, 1, "font.b", "true");
        for (const [n, r] of rows.entries()) {
          for (const [i, c] of columns.entries()) {
            const shown = cellText(book, table, c, r);
            const value = c.type !== "case" && shown && book.getCellType(table.sheet, r, c.at) === CELL_NUMBER ? exact(book, table.sheet, r, c.at, shown) : null;
            if (value === null) text(row + 1 + n, i + 1, c.type === "case" ? (isChecked(book, table, c, r) ? "Oui" : "Non") : shown);
            else {
              number(row + 1 + n, i + 1, value);
              style(row + 1 + n, i + 1, 1, 1, "num_fmt", book.getCellStyle(table.sheet, r, c.at).style.num_fmt);
            }
          }
        }
        row += rows.length + 1;
        wide = Math.max(wide, columns.length);
      } else {
        const summary = summarise(read(block.source), block);
        const lines = block.kind === "chiffre" ? [summary.total!] : [...summary.rows, ...(block.kind === "croise" && summary.total ? [summary.total] : [])];
        const width = block.kind === "graphique" && block.column ? summary.heads.length - Math.max(1, block.values.length) : summary.heads.length;
        text(row, 1, block.kind === "chiffre" ? "" : summary.corner);
        summary.heads.slice(0, width).forEach((h, i) => text(row, i + 2, h));
        style(row, 1, width + 1, 1, "font.b", "true");
        const top = row++;
        for (const line of lines) {
          text(row, 1, `${"    ".repeat(line.level)}${line.label}`);
          line.values.slice(0, width).forEach((n, i) => n !== null && number(row, i + 2, n));
          row++;
        }
        summary.formats.slice(0, width).forEach((f, i) => lines.length && style(top + 1, i + 2, 1, lines.length, "num_fmt", f));
        if (block.kind === "graphique" && lines.length) {
          addChart(book, sheet, {
            row: row + 1, column: 1, dx: 0, dy: 0, w: 560, h: 300, type: block.chart, title, header: true, labels: true, byRow: false,
            data: { sheet, ranges: [{ r1: top, r2: row - 1, c1: 1, c2: width + 1 }] },
          });
          row += 15;
        }
        wide = Math.max(wide, width + 1);
      }
    } catch (error) {
      if (!(error instanceof MissingSource)) throw error;
      text(row++, 1, error.message);
    }
    row++;
  }
  book.setColumnsWidth(sheet, 1, 1, 200);
  if (wide > 1) book.setColumnsWidth(sheet, 2, wide, 120);
}
