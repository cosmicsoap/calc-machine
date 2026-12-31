// Listes déroulantes. Le moteur ne les connaît pas : elles sont rangées dans des
// règles de mise en forme conditionnelle sans effet, dont les plages suivent les
// lignes insérées et l'annulation. Format décrit dans
// crates/cm-io-xlsx/src/listes.rs, qui les lit et les écrit dans les .xlsx.

import { keepColors } from "./couleurs";
import { readCharts } from "./graphiques";
import { readCheck, type Check } from "./regles";
import { readNotes } from "./notes";
import { LAST_ROW, parseRange, rangeName, type Range, type Workbook } from "./moteur";

export interface List {
  /** Place de la règle dans la feuille. */
  index: number;
  ranges: Range[];
  /** Vrai : les autres valeurs sont refusées. */
  strict: boolean;
  /** Numéro de la plage des choix ; 0 si les choix sont dans `values`. */
  source: number;
  values: string[];
  /** Case à cocher ou règle de saisie, au lieu d'une liste de choix. */
  check?: Check;
}

export interface Choice {
  label: string;
  /** Texte à saisir pour obtenir ce choix. */
  input: string;
}

/** Lignes gardées sous les données pour une liste sur une colonne entière : une
    règle sur un million de lignes ralentirait chaque saisie. */
const SPARE_ROWS = 5000;
const MAX_CHOICES = 2000;

const STRING = /"((?:[^"]|"")*)"/g;

function rules(book: Workbook, sheet: number) {
  return book.getConditionalFormattingList(sheet).flatMap((view) => {
    if (view.cf_rule.type !== "Formula") return [];
    const m = /"cm\.(liste|source)"[;,](\d+)(?:[;,](\d+))?/.exec(view.cf_rule.formula);
    if (!m) return [];
    const rest = view.cf_rule.formula.slice(m.index + m[0].length);
    return [{
      index: view.index,
      kind: m[1] as "liste" | "source",
      numbers: [Number(m[2]), Number(m[3] ?? 0)],
      values: [...rest.matchAll(STRING)].map((s) => s[1].replace(/""/g, '"')),
      ranges: view.range.split(" ").flatMap((r) => parseRange(r) ?? []),
    }];
  });
}

export const readLists = (book: Workbook, sheet: number): List[] =>
  rules(book, sheet)
    .filter((r) => r.kind === "liste")
    .map(({ index, ranges, numbers, values }) => ({ index, ranges, strict: numbers[0] === 1, source: numbers[1], values, check: readCheck(values) }));

export const listAt = (lists: List[], row: number, column: number) =>
  lists.find((l) => l.ranges.some((r) => row >= r.r1 && row <= r.r2 && column >= r.c1 && column <= r.c2));

/** Plage des choix d'une liste. */
export function sourceOf(book: Workbook, list: List): { sheet: number; range: Range } | null {
  if (!list.source) return null;
  const count = book.getWorksheetsProperties().length;
  for (let sheet = 0; sheet < count; sheet++) {
    const rule = rules(book, sheet).find((r) => r.kind === "source" && r.numbers[0] === list.source);
    if (rule?.ranges[0]) return { sheet, range: rule.ranges[0] };
  }
  return null;
}

export function choices(book: Workbook, list: List): Choice[] {
  if (list.check) return [];
  const source = sourceOf(book, list);
  const found = new Map<string, Choice>();
  if (!source) for (const label of list.values) found.set(label, { label, input: label });
  else {
    const { sheet, range } = source;
    for (let c = range.c1; c <= range.c2; c++) {
      for (const row of book.getRowsWithData(sheet, c)) {
        if (row < range.r1 || row > range.r2 || found.size >= MAX_CHOICES) continue;
        const label = book.getFormattedCellValue(sheet, row, c);
        if (!label || found.has(label)) continue;
        const content = book.getCellContent(sheet, row, c);
        found.set(label, { label, input: content.startsWith("=") ? label : content });
      }
    }
  }
  return [...found.values()];
}

const quote = (text: string) => `"${text.replace(/"/g, '""')}"`;
const rule = (args: string) => ({
  type: "Formula" as const,
  formula: `=ET(FAUX;${args})`,
  format: {},
  stop_if_true: false,
});
const write = (ranges: Range[]) => ranges.map(rangeA1).join(" ");
/** Comme rangeName, mais avec les numéros de ligne même pour une colonne entière. */
const rangeA1 = (r: Range) => `${rangeName({ ...r, r2: r.r1, c2: r.c1 })}:${rangeName({ ...r, r1: r.r2, c1: r.c2 })}`;

/** Ce qui reste d'une plage quand on en retire une autre. */
export function subtract(a: Range, b: Range): Range[] {
  if (b.r1 > a.r2 || b.r2 < a.r1 || b.c1 > a.c2 || b.c2 < a.c1) return [a];
  const r1 = Math.max(a.r1, b.r1);
  const r2 = Math.min(a.r2, b.r2);
  const parts = [
    { ...a, r2: r1 - 1 },
    { ...a, r1: r2 + 1 },
    { r1, r2, c1: a.c1, c2: b.c1 - 1 },
    { r1, r2, c1: b.c2 + 1, c2: a.c2 },
  ];
  return parts.filter((p) => p.r1 <= p.r2 && p.c1 <= p.c2);
}

/** Retire les listes d'une plage. */
export function removeLists(book: Workbook, sheet: number, range: Range) {
  // Du dernier au premier : une suppression décale les suivants.
  for (const list of readLists(book, sheet).sort((a, b) => b.index - a.index)) {
    const left = list.ranges.flatMap((r) => subtract(r, range));
    if (write(left) === write(list.ranges)) continue;
    if (!left.length) book.deleteConditionalFormatting(sheet, list.index);
    else {
      const args = [`"cm.liste"`, list.strict ? 1 : 0, list.source, ...list.values.map(quote)].join(";");
      book.updateConditionalFormatting(sheet, list.index, write(left), rule(args));
    }
  }
}

export type Source = { values: string[] } | { sheet: number; range: Range };

/** Met une liste sur une plage, à la place de celles qui s'y trouvent. */
export function setList(book: Workbook, sheet: number, range: Range, source: Source, strict: boolean) {
  let number = 0;
  let values: string[] = [];
  if ("values" in source) values = source.values;
  else {
    const count = book.getWorksheetsProperties().length;
    let last = 0;
    for (let s = 0; s < count; s++) {
      for (const r of rules(book, s)) {
        if (r.kind !== "source") continue;
        last = Math.max(last, r.numbers[0]);
        if (s === source.sheet && write(r.ranges) === write([source.range])) number = r.numbers[0];
      }
    }
    if (!number) {
      number = last + 1;
      book.addConditionalFormatting(source.sheet, write([source.range]), rule(`"cm.source";${number}`));
    }
  }
  removeLists(book, sheet, range);
  let { r2 } = range;
  if (r2 === LAST_ROW) {
    let used = range.r1;
    for (let c = range.c1; c <= Math.min(range.c2, range.c1 + 100); c++) used = Math.max(used, book.getRowsWithData(sheet, c).at(-1) ?? 0);
    r2 = Math.min(LAST_ROW, used + SPARE_ROWS);
  }
  const args = [`"cm.liste"`, strict ? 1 : 0, number, ...values.map(quote)].join(";");
  book.addConditionalFormatting(sheet, write([{ ...range, r2 }]), rule(args));
}

const common = (a: Range, b: Range): Range[] => {
  const r = { r1: Math.max(a.r1, b.r1), r2: Math.min(a.r2, b.r2), c1: Math.max(a.c1, b.c1), c2: Math.min(a.c2, b.c2) };
  return r.r1 <= r.r2 && r.c1 <= r.c2 ? [r] : [];
};

/** Listes d'une plage copiée, avec leurs choix, pour un autre classeur : le
    moteur ne les colle que dans le même. */
export const copyLists = (book: Workbook, sheet: number, range: Range) =>
  readLists(book, sheet).flatMap((list) => {
    const parts = list.ranges.flatMap((r) => common(r, range)).map((r) => ({ r1: r.r1 - range.r1, r2: r.r2 - range.r1, c1: r.c1 - range.c1, c2: r.c2 - range.c1 }));
    return parts.length ? [{ parts, strict: list.strict, values: list.check ? list.values : choices(book, list).map((c) => c.label) }] : [];
  });

export function pasteLists(book: Workbook, sheet: number, row: number, column: number, lists: ReturnType<typeof copyLists>) {
  // La première règle l'emporte : posée en dernier.
  for (const { parts, strict, values } of [...lists].reverse()) {
    for (const p of parts) setList(book, sheet, { r1: row + p.r1, r2: row + p.r2, c1: column + p.c1, c2: column + p.c2 }, { values }, strict);
  }
}

/** Étend les listes aux cellules remplies avec la poignée de recopie. */
export function fillLists(book: Workbook, sheet: number, from: Range, to: Range) {
  const down = to.r1 < from.r1 || to.r2 > from.r2;
  const lines = down ? [from.c1, from.c2] : [from.r1, from.r2];
  for (let i = lines[0]; i <= lines[1]; i++) {
    const row = down ? (to.r2 > from.r2 ? from.r2 : from.r1) : i;
    const column = down ? i : to.c2 > from.c2 ? from.c2 : from.c1;
    const lists = readLists(book, sheet);
    if (!lists.length) return;
    const list = listAt(lists, row, column);
    if (!list) continue;
    for (const part of subtract(down ? { ...to, c1: i, c2: i } : { ...to, r1: i, r2: i }, from)) {
      if (list.ranges.some((r) => !subtract(part, r).length)) continue;
      setList(book, sheet, part, sourceOf(book, list) ?? { values: list.values }, list.strict);
    }
  }
}

/** À appeler avant de supprimer des lignes ou des colonnes : le moteur laisserait
    sur les cellules voisines une liste, ou les données d'un graphique, dont toutes les cellules
    disparaissent. */
export function forgetDeleted(book: Workbook, sheet: number, deleted: Range) {
  const inside = readLists(book, sheet).filter((l) => l.ranges.every((r) => !subtract(r, deleted).length));
  const charts = readCharts(book, sheet).filter((c) => c.data?.sheet === sheet && c.data.ranges.every((r) => !subtract(r, deleted).length));
  const notes = readNotes(book, sheet).filter((n) => n.ranges.every((r) => !subtract(r, deleted).length));
  for (const { index } of [...inside, ...charts, ...notes].sort((a, b) => b.index - a.index)) book.deleteConditionalFormatting(sheet, index);
  keepColors(book, sheet, deleted);
}

/** Lit « A2:A9 », « Listes!A2:A9 » ou « 'Mes listes'!A:A ». */
export function parseSource(book: Workbook, sheet: number, text: string): { sheet: number; range: Range } | null {
  const at = text.lastIndexOf("!");
  let name = text.slice(0, Math.max(0, at)).trim().replace(/^=/, "");
  if (/^'.*'$/.test(name)) name = name.slice(1, -1).replace(/''/g, "'");
  const where = at < 0 ? sheet : book.getWorksheetsProperties().findIndex((s) => s.name.toLowerCase() === name.toLowerCase());
  const cells = text.slice(at + 1).trim().replace(/^=/, "");
  const columns = /^\$?([a-z]{1,3}):\$?([a-z]{1,3})$/i.exec(cells);
  const range = parseRange(columns ? `${columns[1]}1:${columns[2]}${LAST_ROW}` : cells);
  return where < 0 || !range ? null : { sheet: where, range };
}

export function sourceName(book: Workbook, sheet: number, source: { sheet: number; range: Range }): string {
  const cells = rangeName(source.range);
  if (source.sheet === sheet) return cells;
  const { name } = book.getWorksheetsProperties()[source.sheet];
  return `${/^[\p{L}_][\p{L}\d_]*$/u.test(name) ? name : `'${name.replace(/'/g, "''")}'`}!${cells}`;
}
