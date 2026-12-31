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

/** Annule ou rétablit une action entière. */
export function step(book: Workbook, redo = false) {
  const can = () => (redo ? book.canRedo() : book.canUndo());
  if (!can()) return;
  book.pauseEvaluation();
  try {
    do {
      if (redo) book.redo();
      else book.undo();
    } while (findMark(book) && can());
    // Suite interrompue par une erreur : rien à rétablir.
    if (redo) while (findMark(book) && book.canUndo()) book.undo();
  } finally {
    book.resumeEvaluation();
    book.evaluate();
  }
}

let running = false;

/** Exécute `action` comme une seule modification. Si elle échoue, rien ne change.
    Le recalcul attend la fin, sauf appel à `book.evaluate()`. */
export function group(book: Workbook, action: () => void) {
  if (running) return action();
  running = true;
  book.pauseEvaluation();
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
    running = false;
    book.resumeEvaluation();
    book.evaluate();
  }
}
