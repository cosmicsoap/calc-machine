// Textes attachés aux cellules : notes et fichiers joints. Rangés comme les listes
// déroulantes, une règle de mise en forme conditionnelle sans effet par cellule, qui
// suit les lignes insérées, la copie et l'annulation.

import { group } from "./groupe";
import { parseRange, rangeName, subtract, type Range, type Workbook } from "./moteur";

export interface Mark {
  index: number;
  ranges: Range[];
  text: string;
}

export const markAt = <T extends { ranges: Range[] }>(marks: T[], row: number, column: number) =>
  marks.find((n) => n.ranges.some((r) => row >= r.r1 && row <= r.r2 && column >= r.c1 && column <= r.c2));

const cell = (row: number, column: number): Range => ({ r1: row, c1: column, r2: row, c2: column });

/** `tag` : nom du repère dans la formule, comme « cm.note ». */
export function cellMarks(tag: string) {
  const pattern = new RegExp(`"${tag.replace(".", "\\.")}"[;,]"((?:[^"]|"")*)"`);
  const rule = (text: string) => ({ type: "Formula" as const, formula: `=ET(FAUX;"${tag}";"${text.replace(/"/g, '""')}")`, format: {}, stop_if_true: false });

  /** Ceux d'une feuille, le plus récent d'abord : c'est lui qui se montre. */
  const read = (book: Workbook, sheet: number): Mark[] =>
    book.getConditionalFormattingList(sheet).flatMap(({ index, range, cf_rule }) => {
      const m = cf_rule.type === "Formula" ? pattern.exec(cf_rule.formula) : null;
      return m ? [{ index, text: m[1].replace(/""/g, '"'), ranges: range.split(" ").flatMap((r) => parseRange(r) ?? []) }] : [];
    });

  /** Retire ceux d'une plage. */
  function remove(book: Workbook, sheet: number, range: Range) {
    // Du dernier au premier : une suppression décale les suivants.
    for (const mark of read(book, sheet).sort((a, b) => b.index - a.index)) {
      const left = mark.ranges.flatMap((r) => subtract(r, range));
      if (!left.length) book.deleteConditionalFormatting(sheet, mark.index);
      else if (left.length !== mark.ranges.length || left.some((r, i) => r !== mark.ranges[i])) book.updateConditionalFormatting(sheet, mark.index, left.map(rangeName).join(" "), rule(mark.text));
    }
  }

  /** Écrit celui d'une cellule, à la place du précédent. Texte vide : le retire. */
  function set(book: Workbook, sheet: number, row: number, column: number, text: string) {
    group(book, () => {
      remove(book, sheet, cell(row, column));
      if (text) book.addConditionalFormatting(sheet, rangeName(cell(row, column)), rule(text));
    });
  }

  /** Les déplace avec leurs lignes après un tri. `order` : ancienne ligne de
      chaque ligne, à partir de `range.r1`. */
  function move(book: Workbook, sheet: number, range: Range, order: number[]) {
    const marks = read(book, sheet);
    const moved: { row: number; column: number; text: string }[] = [];
    order.forEach((from, i) => {
      for (let column = range.c1; column <= range.c2; column++) {
        const mark = markAt(marks, from, column);
        if (mark) moved.push({ row: range.r1 + i, column, text: mark.text });
      }
    });
    remove(book, sheet, range);
    for (const { row, column, text } of moved) book.addConditionalFormatting(sheet, rangeName(cell(row, column)), rule(text));
  }

  return { read, set, move };
}
