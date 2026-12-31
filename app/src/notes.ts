// Notes des cellules, rangées comme les listes déroulantes : une règle de mise en
// forme conditionnelle sans effet par note, qui suit les lignes insérées, la copie
// et l'annulation. crates/cm-io-xlsx/src/notes.rs les lit et les écrit dans les .xlsx.

import { group } from "./groupe";
import { subtract } from "./listes";
import { parseRange, rangeName, type Range, type Workbook } from "./moteur";

export interface Note {
  index: number;
  ranges: Range[];
  text: string;
}

export const MAX_NOTE = 5000;

/** Notes d'une feuille, la plus récente d'abord : c'est elle qui se montre. */
export const readNotes = (book: Workbook, sheet: number): Note[] =>
  book.getConditionalFormattingList(sheet).flatMap(({ index, range, cf_rule }) => {
    const m = cf_rule.type === "Formula" ? /"cm\.note"[;,]"((?:[^"]|"")*)"/.exec(cf_rule.formula) : null;
    return m ? [{ index, text: m[1].replace(/""/g, '"'), ranges: range.split(" ").flatMap((r) => parseRange(r) ?? []) }] : [];
  });

export const noteAt = (notes: Note[], row: number, column: number) =>
  notes.find((n) => n.ranges.some((r) => row >= r.r1 && row <= r.r2 && column >= r.c1 && column <= r.c2));

const rule = (text: string) => ({ type: "Formula" as const, formula: `=ET(FAUX;"cm.note";"${text.replace(/"/g, '""')}")`, format: {}, stop_if_true: false });

/** Retire les notes d'une plage. */
export function removeNotes(book: Workbook, sheet: number, range: Range) {
  // Du dernier au premier : une suppression décale les suivants.
  for (const note of readNotes(book, sheet).sort((a, b) => b.index - a.index)) {
    const left = note.ranges.flatMap((r) => subtract(r, range));
    if (!left.length) book.deleteConditionalFormatting(sheet, note.index);
    else if (left.length !== note.ranges.length || left.some((r, i) => r !== note.ranges[i])) book.updateConditionalFormatting(sheet, note.index, left.map(rangeName).join(" "), rule(note.text));
  }
}

/** Écrit la note d'une cellule, à la place de celle qui s'y trouve. */
export function setNote(book: Workbook, sheet: number, row: number, column: number, text: string) {
  const cell = { r1: row, c1: column, r2: row, c2: column };
  group(book, () => {
    removeNotes(book, sheet, cell);
    if (text) book.addConditionalFormatting(sheet, rangeName(cell), rule(text));
  });
}

/** Déplace les notes avec leurs lignes après un tri. `order` : ancienne ligne de
    chaque ligne, à partir de `range.r1`. */
export function moveNotes(book: Workbook, sheet: number, range: Range, order: number[]) {
  const notes = readNotes(book, sheet);
  const moved: { row: number; column: number; text: string }[] = [];
  order.forEach((from, i) => {
    for (let column = range.c1; column <= range.c2; column++) {
      const note = noteAt(notes, from, column);
      if (note) moved.push({ row: range.r1 + i, column, text: note.text });
    }
  });
  removeNotes(book, sheet, range);
  for (const { row, column, text } of moved) book.addConditionalFormatting(sheet, rangeName({ r1: row, c1: column, r2: row, c2: column }), rule(text));
}
