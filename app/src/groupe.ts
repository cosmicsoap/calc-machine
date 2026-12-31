// Actions en plusieurs étapes, annulées d'un seul coup. Le moteur n'a pas cette
// notion : une règle de mise en forme sans effet, posée au début et retirée à la
// fin, signale les états intermédiaires. L'annulation ne s'y arrête pas.

import type { Workbook } from "./moteur";

const MARK = '"cm.groupe"';

/** Feuille et place de la marque, si le classeur est entre deux étapes. */
function findMark(book: Workbook) {
  for (let sheet = 0; sheet < book.getWorksheetsProperties().length; sheet++) {
    const rule = book
      .getConditionalFormattingList(sheet)
      .find(({ cf_rule }) => cf_rule.type === "Formula" && cf_rule.formula.includes(MARK));
    if (rule) return { sheet, index: rule.index };
  }
  return null;
}

/** Annule ou rétablit une action entière. Renvoie la feuille où elle a été
    faite, si on la connaît et qu'elle existe encore. */
export function step(book: Workbook, redo = false): number | null {
  const can = () => (redo ? book.canRedo() : book.canUndo());
  if (!can()) return null;
  let id: number | undefined;
  book.pauseEvaluation();
  try {
    for (;;) {
      if (redo) book.redo();
      else book.undo();
      const mark = findMark(book);
      if (!mark) break;
      id = book.getWorksheetsProperties()[mark.sheet].sheet_id;
      if (!can()) break;
    }
    // Suite interrompue par une erreur : rien à rétablir.
    if (redo) while (findMark(book) && book.canUndo()) book.undo();
  } finally {
    book.resumeEvaluation();
    book.evaluate();
  }
  const sheet = book.getWorksheetsProperties().findIndex((s) => s.sheet_id === id && s.state === "visible");
  return sheet < 0 ? null : sheet;
}

let marked = false;
let paused = false;

/** Exécute `action` comme une seule modification, qui se souvient de sa feuille.
    Si elle échoue, rien ne change. */
export function tagged(book: Workbook, action: () => void) {
  if (marked) return action();
  marked = true;
  try {
    // Cellule hors d'usage, assez loin des bords pour ne pas en sortir.
    book.addConditionalFormatting(book.getSelectedSheet(), "WZZ1000000", {
      type: "Formula",
      formula: `=ET(FAUX;${MARK})`,
      format: {},
      stop_if_true: false,
    });
    try {
      action();
      const mark = findMark(book);
      if (mark) book.deleteConditionalFormatting(mark.sheet, mark.index);
    } catch (error) {
      while (findMark(book) && book.canUndo()) book.undo();
      throw error;
    }
  } finally {
    marked = false;
  }
}

/** Comme `tagged`, et le recalcul attend la fin, sauf appel à `book.evaluate()`. */
export function group(book: Workbook, action: () => void) {
  if (paused) return action();
  paused = true;
  book.pauseEvaluation();
  try {
    tagged(book, action);
  } finally {
    paused = false;
    book.resumeEvaluation();
    book.evaluate();
  }
}
