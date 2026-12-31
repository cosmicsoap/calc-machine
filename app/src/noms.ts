// Noms donnés à des cellules, pour les citer dans une formule : « =B2*taux ».
// Le moteur les garde et les écrit dans les fichiers Excel, mais ne les décale
// pas quand on insère ou supprime des lignes : `shiftNames` s'en charge.

import { parseSource } from "./listes";
import { LAST_COLUMN, LAST_ROW, columnName, rangeName, type Range, type Workbook } from "./moteur";

export interface CellName {
  name: string;
  scope?: number;
  formula: string;
  /** Cellules nommées ; `null` si le nom désigne autre chose. */
  target: { sheet: number; range: Range } | null;
}

/** Noms du classeur, sans ceux des colonnes de tables ni ceux qu'Excel se réserve. */
export const readNames = (book: Workbook): CellName[] =>
  book
    .getDefinedNameList()
    .filter((n) => !n.hidden && !/^_xl/i.test(n.name) && !/:INDEX\(/.test(n.formula))
    .map(({ name, scope, formula }) => ({ name, scope, formula, target: parseSource(book, scope ?? 0, formula) }))
    .sort((a, b) => a.name.localeCompare(b.name, "fr"));

const same = (a: Range, b: Range) => a.r1 === b.r1 && a.c1 === b.c1 && a.r2 === b.r2 && a.c2 === b.c2;

export const nameOf = (names: CellName[], sheet: number, range: Range) => names.find((n) => n.target?.sheet === sheet && same(n.target.range, range))?.name;

export const findName = (book: Workbook, sheet: number, text: string) => {
  const found = readNames(book).filter((n) => n.name.toLowerCase() === text.trim().toLowerCase());
  // Un nom propre à la feuille passe avant celui du classeur.
  return found.find((n) => n.scope === sheet) ?? found.find((n) => n.scope === undefined);
};

/** « Taux de TVA » devient « Taux_de_TVA ». */
export const tidyName = (text: string) => text.trim().replace(/[\s'-]+/g, "_");

/** Pourquoi un nom ne convient pas, ou une chaîne vide. */
export function nameProblem(book: Workbook, name: string, old?: string): string {
  if (!name) return "Écrivez un nom.";
  if (/^(vrai|faux|true|false|l|c|r|lc|rc)$/i.test(name) || !/^[\p{L}_][\p{L}\d_.]*$/u.test(name) || /^([a-z]{1,3}\d+|[lr]\d*c\d*)$/i.test(name))
    return `« ${name} » ne peut pas être un nom. Utilisez des lettres, des chiffres et _, en commençant par une lettre, sans ressembler à une cellule comme B2.`;
  const taken = book.getDefinedNameList().some((n) => n.name.toLowerCase() === name.toLowerCase());
  return taken && name.toLowerCase() !== old?.toLowerCase() ? `Le nom « ${name} » est déjà pris.` : "";
}

const quoted = (book: Workbook, sheet: number) => `'${book.getWorksheetsProperties()[sheet].name.replace(/'/g, "''")}'`;

function formulaOf(book: Workbook, sheet: number, r: Range): string {
  const corner = (row: number, column: number) => `$${columnName(column)}$${row}`;
  const cells = r.r1 === r.r2 && r.c1 === r.c2 ? corner(r.r1, r.c1) : `${corner(r.r1, r.c1)}:${corner(r.r2, r.c2)}`;
  return `${quoted(book, sheet)}!${cells}`;
}

export function saveName(book: Workbook, name: string, target: { sheet: number; range: Range }, old?: CellName) {
  const entry = { name, formula: formulaOf(book, target.sheet, target.range), scope: old?.scope };
  if (old) book.updateDefinedName(old.name, old.scope, entry);
  else book.newDefinedName(entry);
}

export const removeName = (book: Workbook, { name, scope }: CellName) => book.deleteDefinedName(name, scope);

/** Nouvelle étendue de [a, b] après l'insertion (`count` > 0) ou la suppression
    de lignes à partir de `at`. `null` si elle disparaît. */
function shift(a: number, b: number, at: number, count: number, last: number): [number, number] | null {
  if (count > 0) {
    // Une colonne ou une ligne entière le reste.
    if (a === 1 && b === last) return [a, b];
    return a >= at ? [Math.min(last, a + count), Math.min(last, b + count)] : b >= at ? [a, Math.min(last, b + count)] : [a, b];
  }
  if (a === 1 && b === last) return [a, b];
  const end = at - count - 1;
  const move = (n: number, start: boolean) => (n < at ? n : n > end ? n + count : start ? at : at - 1);
  const [x, y] = [move(a, true), move(b, false)];
  return x > y ? null : [x, y];
}

/** À appeler avec chaque insertion ou suppression, dans la même annulation. */
export function shiftNames(book: Workbook, sheet: number, axis: "rows" | "columns", at: number, count: number) {
  for (const name of readNames(book)) {
    if (name.target?.sheet !== sheet) continue;
    const { r1, r2, c1, c2 } = name.target.range;
    const moved = axis === "rows" ? shift(r1, r2, at, count, LAST_ROW) : shift(c1, c2, at, count, LAST_COLUMN);
    if (!moved) removeName(book, name);
    else {
      const range = axis === "rows" ? { r1: moved[0], r2: moved[1], c1, c2 } : { r1, r2, c1: moved[0], c2: moved[1] };
      if (!same(range, name.target.range)) saveName(book, name.name, { sheet, range }, name);
    }
  }
}

export const targetText = (book: Workbook, { target, formula }: CellName) => (target ? `${book.getWorksheetsProperties()[target.sheet].name} : ${rangeName(target.range)}` : formula);
