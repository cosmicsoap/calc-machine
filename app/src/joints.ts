// Fichiers joints aux cellules d'une feuille. Leur contenu est rangé à part dans
// le .calc (crates/cm-fichier/src/pieces.rs) ; la cellule n'en garde que le nom.

import type { Attachment } from "./fichiers";
import { group } from "./groupe";
import { CELL_TEXT, type Range, type Workbook } from "./moteur";
import { cellMarks, markAt } from "./reperes";

export interface Joint {
  index: number;
  ranges: Range[];
  files: Attachment[];
}

const marks = cellMarks("cm.fichier");
export const moveJoints = marks.move;

export const readJoints = (book: Workbook, sheet: number): Joint[] =>
  marks.read(book, sheet).flatMap(({ index, ranges, text }) => {
    try {
      const files: unknown = JSON.parse(text);
      return Array.isArray(files) && files.length ? [{ index, ranges, files: files as Attachment[] }] : [];
    } catch {
      return [];
    }
  });

export const jointAt = markAt<Joint>;
export const filesAt = (book: Workbook, sheet: number, row: number, column: number) => jointAt(readJoints(book, sheet), row, column)?.files ?? [];

const names = (files: Attachment[]) => files.map((f) => f.nom).join(", ");

/** Remplace les fichiers d'une cellule. Leurs noms s'y écrivent, sauf si elle
    contient déjà autre chose. */
export function setFiles(book: Workbook, sheet: number, row: number, column: number, files: Attachment[]) {
  const before = names(filesAt(book, sheet, row, column));
  // Le moteur garde l'apostrophe d'une cellule vidée.
  const content = book.getCellContent(sheet, row, column).replace(/^'/, "");
  const ours = !content || (book.getCellType(sheet, row, column) === CELL_TEXT && content === before);
  group(book, () => {
    marks.set(book, sheet, row, column, files.length ? JSON.stringify(files) : "");
    if (!ours) return;
    const text = names(files);
    if (!text) return content ? book.rangeClearContents(sheet, row, column, row, column) : undefined;
    book.setUserInput(sheet, row, column, text);
    // Un nom comme « 12.5 » ou « =A1.pdf » reste un texte.
    if (book.getCellType(sheet, row, column) !== CELL_TEXT || book.getCellContent(sheet, row, column) !== text) book.setUserInput(sheet, row, column, `'${text}`);
  });
}
