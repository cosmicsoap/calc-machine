// Tri et filtre d'une feuille. Le moteur déplace et masque les lignes ; ici, on
// choisit la plage, l'ordre alphabétique français et les critères.

import type { AutoFilter, Filter, FilterCondition } from "@ironcalc/wasm";

import { group } from "./groupe";
import { moveJoints, readJoints } from "./joints";
import { moveNotes, readNotes } from "./notes";
import { CELL_TEXT, LAST_COLUMN, columnName, parseRange, rangeName, type Range, type Workbook } from "./moteur";

export type { Filter };

export interface SortKey {
  column: number;
  descending: boolean;
}

/** Accents à leur place (é avec e), majuscules et minuscules ensemble. */
const collator = new Intl.Collator("fr", { sensitivity: "accent" });
export const compareText = collator.compare;

/** Lignes d'une colonne dont la cellule n'est pas vide. */
const filledRows = (book: Workbook, sheet: number, column: number) =>
  [...book.getRowsWithData(sheet, column)].filter((row) => book.getCellContent(sheet, row, column) !== "");

/** Bloc de cellules remplies autour d'une cellule. */
export function regionAround(book: Workbook, sheet: number, row: number, column: number): Range {
  const cache = new Map<number, Set<number>>();
  const filled = (c: number) => {
    if (!cache.has(c)) cache.set(c, new Set(c >= 1 && c <= LAST_COLUMN ? filledRows(book, sheet, c) : []));
    return cache.get(c)!;
  };
  const r: Range = { r1: row, c1: column, r2: row, c2: column };
  const inRow = (at: number) => {
    for (let c = r.c1; c <= r.c2; c++) if (filled(c).has(at)) return true;
    return false;
  };
  const inColumn = (c: number) => [...filled(c)].some((at) => at >= r.r1 && at <= r.r2);
  for (let again = true; again; ) {
    again = false;
    while (inRow(r.r1 - 1)) r.r1--, (again = true);
    while (inRow(r.r2 + 1)) r.r2++, (again = true);
    while (inColumn(r.c1 - 1)) r.c1--, (again = true);
    while (inColumn(r.c2 + 1)) r.c2++, (again = true);
  }
  return r;
}

/** Plage à trier ou à filtrer : la sélection sans ses lignes vides du bas, ou
    le tableau autour de la cellule active. */
export function tableRange(book: Workbook, sheet: number, selection: Range, cursor: { row: number; column: number }): Range {
  const s = { ...selection };
  if (s.r1 === s.r2 && s.c1 === s.c2) return regionAround(book, sheet, cursor.row, cursor.column);
  let last = s.r1;
  let right = s.c1;
  for (let c = s.c1; c <= s.c2 && c <= 1000; c++) {
    const row = filledRows(book, sheet, c).filter((at) => at >= s.r1 && at <= s.r2).at(-1);
    if (row === undefined) continue;
    last = Math.max(last, row);
    right = c;
  }
  if (s.c2 === LAST_COLUMN) s.c2 = right;
  return { ...s, r2: last };
}

/** Vrai si la première ligne ressemble à des titres : du texte partout, et en
    gras ou au-dessus d'autre chose que du texte. */
export function guessHeader(book: Workbook, sheet: number, r: Range): boolean {
  if (r.r1 === r.r2) return false;
  let bold = true;
  let differs = false;
  let titles = 0;
  for (let c = r.c1; c <= r.c2; c++) {
    if (book.getCellContent(sheet, r.r1, c) === "") continue;
    if (book.getCellType(sheet, r.r1, c) !== CELL_TEXT) return false;
    titles++;
    bold &&= !!book.getCellStyle(sheet, r.r1, c).style.font.b;
    for (let row = r.r1 + 1; row <= Math.min(r.r2, r.r1 + 5); row++) {
      if (book.getCellContent(sheet, row, c) !== "" && book.getCellType(sheet, row, c) !== CELL_TEXT) differs = true;
    }
  }
  return titles > 0 && (bold || differs);
}

/** Rang alphabétique de chaque texte d'une colonne, ou `null` si l'ordre du
    moteur, qui place « é » après « z », est le même. */
function textRanks(book: Workbook, sheet: number, column: number, first: number, last: number): string[] | null {
  const texts = new Set<string>();
  const rows: (string | null)[] = [];
  for (let row = first; row <= last; row++) {
    const text = book.getCellType(sheet, row, column) === CELL_TEXT ? book.getFormattedCellValue(sheet, row, column) : null;
    rows.push(text);
    if (text) texts.add(text);
  }
  const sorted = [...texts].sort(collator.compare);
  const rank = new Map<string, number>();
  let same = true;
  sorted.forEach((text, i) => {
    const before = sorted[i - 1];
    const tie = i > 0 && collator.compare(before, text) === 0;
    rank.set(text, tie ? rank.get(before)! : i + 1);
    if (i > 0) same &&= tie ? before.toLowerCase() === text.toLowerCase() : before.toLowerCase() < text.toLowerCase();
  });
  if (same) return null;
  return rows.map((text, i) => {
    if (text) return String(rank.get(text));
    // Nombres avant les textes, le reste après, cellules vides à la fin.
    if (book.getCellContent(sheet, first + i, column) === "") return "";
    return book.getCellType(sheet, first + i, column) === 1 ? "0" : String(sorted.length + 1);
  });
}

/** Formules qui citent le bord de la feuille : l'ajout provisoire d'une ligne ou
    d'une colonne les abîmerait. */
function edgeFormulas(book: Workbook, edge: RegExp) {
  const found: { sheet: number; row: number; column: number; content: string }[] = [];
  for (let sheet = 0; sheet < book.getWorksheetsProperties().length; sheet++) {
    for (const column of usedColumns(book, sheet)) {
      for (const row of book.getRowsWithData(sheet, column)) {
        const content = book.getCellContent(sheet, row, column);
        if (content.startsWith("=") && edge.test(content)) found.push({ sheet, row, column, content });
      }
    }
  }
  return found;
}

/** Colonnes qui contiennent quelque chose. */
export function usedColumns(book: Workbook, sheet: number): number[] {
  const columns: number[] = [];
  // Le moteur ne donne pas la dernière colonne : on s'arrête après une longue
  // suite de colonnes vides.
  for (let c = 1, empty = 0; c <= LAST_COLUMN && empty < 300; c++) {
    if (book.getRowsWithData(sheet, c).length) {
      columns.push(c);
      empty = 0;
    } else empty++;
  }
  return columns;
}

/** Trie les lignes d'une plage. `header` : la première ligne reste en place. */
export function sortRange(book: Workbook, sheet: number, range: Range, keys: SortKey[], header: boolean) {
  const first = range.r1 + (header ? 1 : 0);
  if (range.r2 <= first) return;
  const merged = book
    .getMergedCells(sheet)
    .some((m) => m.row <= range.r2 && m.row + m.height > first && m.column <= range.c2 && m.column + m.width > range.c1);
  if (merged) throw new Error("Cette plage contient des cellules fusionnées. Séparez-les avant de trier.");
  const filter = book.getAutoFilter(sheet);
  const { row, column, range: selected } = book.getSelectedView();
  const ranks = keys.map((key) => textRanks(book, sheet, key.column, first, range.r2));
  const helpers = ranks.filter((r) => r !== null);
  // Les notes et les fichiers joints ne suivent pas le tri du moteur : une colonne de plus retient la
  // place d'origine des lignes.
  const lines = { ...range, r1: first };
  const noted = [...readNotes(book, sheet), ...readJoints(book, sheet)].some((n) => n.ranges.some((r) => r.r1 <= lines.r2 && r.r2 >= lines.r1 && r.c1 <= lines.c2 && r.c2 >= lines.c1));
  if (noted) helpers.push(Array.from({ length: range.r2 - first + 1 }, (_, i) => String(first + i)));
  let order: number[] = [];
  // Le moteur trie sous une ligne de titres : il en faut une.
  const extraRow = first === 1 ? 1 : 0;
  const edge = [helpers.length ? "XFD\\$?\\d" : "", extraRow ? "1048576" : ""].filter(Boolean).join("|");
  const fragile = edge ? edgeFormulas(book, new RegExp(edge)) : [];
  const inside = (f: { sheet: number; row: number; column: number }) =>
    f.sheet === sheet && f.row >= first && f.row <= range.r2 && f.column >= range.c1 && f.column <= range.c2;
  if (fragile.some(inside)) {
    throw new Error("Une formule de cette plage cite la feuille jusqu'à son dernier bord. Écrivez plutôt B:B que B1:B1048576, puis triez.");
  }
  try {
    group(book, () => {
      // Mises de côté : ni l'ajout de la ligne ni son annulation ne les touchent.
      for (const f of fragile) book.setUserInput(f.sheet, f.row, f.column, "0");
      if (extraRow) book.insertRows(sheet, 1, 1);
      const top = first + extraRow;
      const bottom = range.r2 + extraRow;
      const right = range.c2 + helpers.length;
      if (helpers.length) {
        book.insertColumns(sheet, range.c2 + 1, helpers.length);
        // Sans la mise en forme héritée de la colonne voisine.
        book.rangeClearAll(sheet, top, range.c2 + 1, bottom, right);
        book.setSelectedCell(top, range.c2 + 1);
        const values = Array.from({ length: bottom - top + 1 }, (_, i) => helpers.map((h) => h[i]).join("\t"));
        book.pasteCsvText({ sheet, row: top, column: range.c2 + 1, width: 1, height: 1 }, values.join("\n"));
      }
      const all = rangeName({ r1: top - 1, c1: range.c1, r2: bottom, c2: right });
      const sortBy = (at: number, descending: boolean) =>
        book.setAutoFilter(sheet, { range: all, columns: [], sort: { column: at - range.c1, descending } });
      // Du dernier critère au premier : un tri garde l'ordre des lignes égales.
      for (let i = keys.length - 1; i >= 0; i--) {
        sortBy(keys[i].column, keys[i].descending);
        const helper = ranks[i];
        if (helper) sortBy(range.c2 + 1 + helpers.indexOf(helper), keys[i].descending);
      }
      if (noted) order = Array.from({ length: bottom - top + 1 }, (_, i) => Number(book.getCellContent(sheet, top + i, right)));
      if (helpers.length) book.deleteColumns(sheet, range.c2 + 1, helpers.length);
      if (extraRow) book.deleteRows(sheet, 1, 1);
      if (noted) {
        moveNotes(book, sheet, lines, order);
        moveJoints(book, sheet, lines, order);
      }
      for (const f of fragile) book.setUserInput(f.sheet, f.row, f.column, f.content);
      book.evaluate();
      if (filter) book.setAutoFilter(sheet, { range: filter.range, columns: filter.columns });
      else book.deleteAutoFilter(sheet);
    });
  } catch (error) {
    if (/array/i.test(String(error))) throw new Error("Cette plage contient une formule qui remplit plusieurs cellules. Elle ne peut pas être triée.");
    throw error;
  } finally {
    book.setSelectedCell(row, column);
    book.setSelectedRange(...selected);
  }
}

// --- Filtre -----------------------------------------------------------------------

export interface SheetFilter {
  range: Range;
  /** Critère de chaque colonne filtrée, par numéro de colonne. */
  columns: Map<number, Filter>;
}

export function readFilter(book: Workbook, sheet: number): SheetFilter | null {
  const filter = book.getAutoFilter(sheet);
  const range = filter && parseRange(filter.range);
  if (!range) return null;
  return { range, columns: new Map(filter.columns.map((c) => [range.c1 + c.column, c.filter])) };
}

/** Plage du filtre, avec les lignes ajoutées juste en dessous. */
export const grownRange = (book: Workbook, sheet: number, { range }: SheetFilter): Range => growDown(book, sheet, range);

/** Plage et lignes remplies qui la suivent. */
export function growDown(book: Workbook, sheet: number, range: Range): Range {
  const rows = new Set<number>();
  for (let c = range.c1; c <= range.c2; c++) for (const r of filledRows(book, sheet, c)) if (r > range.r2) rows.add(r);
  let { r2 } = range;
  while (rows.has(r2 + 1)) r2++;
  return { ...range, r2 };
}

/** Pose un filtre sur une plage, ou applique de nouveaux critères. */
export function writeFilter(book: Workbook, sheet: number, range: Range, columns: Map<number, Filter> = new Map()) {
  const filter: AutoFilter = {
    range: rangeName(range),
    columns: [...columns].map(([c, f]) => ({ column: c - range.c1, filter: f })),
  };
  book.setAutoFilter(sheet, filter);
}

/** Valeurs différentes d'une colonne, triées, sans celles que les autres filtres
    masquent. Une cellule vide est un texte vide, placé à la fin. */
export function filterValues(book: Workbook, sheet: number, filter: SheetFilter, column: number): string[] {
  const found = new Map<string, string>();
  for (const { value, hidden } of book.getAutoFilterColumnValues(sheet, column - filter.range.c1)) {
    if (!hidden) found.set(value.toLowerCase(), value);
  }
  const { r2 } = grownRange(book, sheet, filter);
  for (let row = filter.range.r2 + 1; row <= r2; row++) {
    const value = book.getFormattedCellValue(sheet, row, column);
    if (!found.has(value.toLowerCase())) found.set(value.toLowerCase(), value);
  }
  const number = new Map([...found.values()].map((v) => [v, v ? book.parseAutoFilterNumber(v)?.value : undefined]));
  return [...found.values()].sort((a, b) => {
    if (!a || !b) return a ? -1 : b ? 1 : 0;
    const x = number.get(a);
    const y = number.get(b);
    if (x !== undefined && y !== undefined) return x - y;
    return x !== undefined ? -1 : y !== undefined ? 1 : collator.compare(a, b);
  });
}

export const CONDITIONS = [
  ["", "Aucune condition"],
  ["contains", "Contient"],
  ["excludes", "Ne contient pas"],
  ["starts", "Commence par"],
  ["equal", "Égal à"],
  ["different", "Différent de"],
  ["greater", "Supérieur à"],
  ["atLeast", "Supérieur ou égal à"],
  ["less", "Inférieur à"],
  ["atMost", "Inférieur ou égal à"],
  ["between", "Entre"],
  ["filled", "Non vide"],
] as const;
export type Condition = (typeof CONDITIONS)[number][0];

const escape = (text: string) => text.replace(/[~*?]/g, "~$&");
const unescape = (text: string) => text.replace(/~([~*?])/g, "$1");

/** Critère du moteur pour une condition. Texte d'erreur si une valeur manque. */
export function toFilter(book: Workbook, condition: Condition, a: string, b: string): Filter | string {
  const one = (...conditions: FilterCondition[]): Filter => ({ type: "Custom", and: true, conditions });
  if (condition === "filled") return one({ type: "TextNotEquals", value: " " });
  a = a.trim();
  b = b.trim();
  if (!a || (condition === "between" && !b)) return "Écrivez une valeur.";
  if (condition === "contains") return one({ type: "TextEquals", value: `*${escape(a)}*` });
  if (condition === "excludes") return one({ type: "TextNotEquals", value: `*${escape(a)}*` });
  if (condition === "starts") return one({ type: "TextEquals", value: `${escape(a)}*` });
  const x = book.parseAutoFilterNumber(a);
  if (condition === "equal" || condition === "different") {
    const not = condition === "different" ? "NotEquals" : "Equals";
    return one(x ? { type: `${x.type}${not}`, value: x.value } : { type: `Text${not}`, value: escape(a) });
  }
  const y = condition === "between" ? book.parseAutoFilterNumber(b) : x;
  if (!x || !y) return "Écrivez un nombre ou une date.";
  if (condition === "greater") return one({ type: `${x.type}GreaterThan`, value: x.value });
  if (condition === "less") return one({ type: `${x.type}LessThan`, value: x.value });
  if (condition === "atLeast") return one({ type: `${x.type}GreaterThanOrEqual`, value: x.value });
  if (condition === "atMost") return one({ type: `${x.type}LessThanOrEqual`, value: x.value });
  const [low, high] = x.value <= y.value ? [x, y] : [y, x];
  return one({ type: `${low.type}GreaterThanOrEqual`, value: low.value }, { type: `${high.type}LessThanOrEqual`, value: high.value });
}

/** Lit un critère. `null` : condition d'un fichier Excel que la fenêtre du
    filtre ne sait pas montrer. */
export function fromFilter(book: Workbook, filter: Filter): { condition: Condition; a: string; b: string } | null {
  if (filter.type === "Values") return { condition: "", a: "", b: "" };
  const [first, second] = filter.conditions;
  const show = (c: FilterCondition) =>
    typeof c.value === "string"
      ? unescape(c.value)
      : c.type.startsWith("Date")
        ? book.formatAutoFilterDate(c.value)
        : book.formatAutoFilterNumber(c.value);
  if (second) {
    const between = filter.and && filter.conditions.length === 2 && /GreaterThanOrEqual$/.test(first.type) && /LessThanOrEqual$/.test(second.type);
    return between ? { condition: "between", a: show(first), b: show(second) } : null;
  }
  if (!first) return { condition: "", a: "", b: "" };
  const kind = first.type.replace(/^(Text|Number|Date)/, "");
  if (typeof first.value === "string") {
    const not = kind === "NotEquals";
    if (!first.value.trim()) return not ? { condition: "filled", a: "", b: "" } : null;
    const [, start, text, end] = /^(\*?)((?:~.|[^*?~])*)(\*?)$/.exec(first.value) ?? [];
    if (text === undefined) return null;
    const a = unescape(text);
    if (start && end) return { condition: not ? "excludes" : "contains", a, b: "" };
    if (!start && end && !not) return { condition: "starts", a, b: "" };
    return start || end ? null : { condition: not ? "different" : "equal", a, b: "" };
  }
  const names: Record<string, Condition> = {
    Equals: "equal",
    NotEquals: "different",
    GreaterThan: "greater",
    GreaterThanOrEqual: "atLeast",
    LessThan: "less",
    LessThanOrEqual: "atMost",
  };
  return { condition: names[kind], a: show(first), b: "" };
}

/** Nom d'une colonne dans les menus : son titre, ou sa lettre. */
export const columnTitle = (book: Workbook, sheet: number, column: number, headerRow?: number) =>
  (headerRow && book.getFormattedCellValue(sheet, headerRow, column).trim()) || `Colonne ${columnName(column)}`;
