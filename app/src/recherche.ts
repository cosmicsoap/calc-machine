// Rechercher et remplacer dans les cellules.

import { choices, listAt, readLists } from "./listes";
import { CELL_TEXT, typed, type Workbook } from "./moteur";
import { accepts, boxValue } from "./regles";
import { usedColumns } from "./tri";

export interface Options {
  /** Respecte les majuscules et les accents. */
  exact: boolean;
  /** La cellule entière doit correspondre. */
  whole: boolean;
  /** Cherche aussi dans le texte des formules. */
  formulas: boolean;
}

export interface Match {
  sheet: number;
  row: number;
  column: number;
}

/** Sans accents ni majuscules, un caractère pour un caractère : les positions
    restent celles du texte d'origine. */
export const fold = (text: string) =>
  text.replace(/[^\x20-\x40\x5b-\x7e]/g, (ch) => (/\s/.test(ch) ? " " : (ch.normalize("NFD")[0].toLowerCase()[0] ?? ch)));

const spaces = (text: string) => text.replace(/[\u00a0\u202f]/g, " ");

function finder(text: string, { exact, whole }: Options) {
  const norm = exact ? spaces : fold;
  const wanted = norm(text);
  return {
    norm,
    wanted,
    test: (value: string) => (whole ? norm(value) === wanted : norm(value).includes(wanted)),
  };
}

/** Lignes ou colonnes masquées, pour les laisser de côté. */
function hiddenIn(sizes: { runs: { first: number; last: number; size: number }[] }) {
  const runs = sizes.runs.filter((r) => r.size === 0);
  return (index: number) => runs.some((r) => index >= r.first && index <= r.last);
}

/** Cellules qui contiennent un texte, ligne par ligne. `hidden` : nombre de
    résultats dans des lignes ou des colonnes masquées. */
export function search(book: Workbook, sheets: number[], text: string, options: Options): { found: Match[]; hidden: number } {
  const found: Match[] = [];
  let hidden = 0;
  if (!text) return { found, hidden };
  const { test } = finder(text, options);
  for (const sheet of sheets) {
    const hiddenRow = hiddenIn(book.getRowSizes(sheet));
    const hiddenColumn = hiddenIn(book.getColumnSizes(sheet));
    const here: Match[] = [];
    for (const column of usedColumns(book, sheet)) {
      const skip = hiddenColumn(column);
      for (const row of book.getRowsWithData(sheet, column)) {
        const content = book.getCellContent(sheet, row, column);
        const inContent = (options.formulas || !content.startsWith("=")) && test(content);
        if (!inContent && !test(book.getFormattedCellValue(sheet, row, column))) continue;
        if (skip || hiddenRow(row)) hidden++;
        else here.push({ sheet, row, column });
      }
    }
    found.push(...here.sort((a, b) => a.row - b.row || a.column - b.column));
  }
  return { found, hidden };
}

/** Remplace dans une cellule. Faux si son contenu ne s'y prête pas : résultat
    d'une formule, nombre écrit autrement qu'affiché, choix refusé par une liste. */
export function replaceIn(book: Workbook, { sheet, row, column }: Match, text: string, by: string, options: Options): boolean {
  const content = book.getCellContent(sheet, row, column);
  if (content.startsWith("=") && !options.formulas) return false;
  // L'apostrophe qui force le texte n'en fait pas partie.
  const quote = content.startsWith("'") && book.getCellType(sheet, row, column) === CELL_TEXT ? "'" : "";
  const value = content.slice(quote.length);
  const { norm, wanted } = finder(text, options);
  const plain = norm(value);
  if (options.whole ? plain !== wanted : !plain.includes(wanted)) return false;
  let next = "";
  if (options.whole) next = by;
  else {
    let from = 0;
    for (let at = plain.indexOf(wanted); at >= 0; at = plain.indexOf(wanted, from)) {
      next += value.slice(from, at) + by;
      from = at + wanted.length;
    }
    next += value.slice(from);
  }
  if (next === value) return false;
  const list = listAt(readLists(book, sheet), row, column);
  if (list?.check?.kind === "regle" && list.strict && !accepts(list.check, next)) return false;
  if (list?.check?.kind === "case" && !boxValue(next)) return false;
  if (list?.strict && !list.check && next && !choices(book, list).some((c) => c.label === next || c.input === next)) return false;
  book.setUserInput(sheet, row, column, quote + (quote ? next : typed(next)));
  return true;
}
