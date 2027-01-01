// Coller sans mise en forme : les valeurs de cellules copiées, sans leurs
// formules ni leur présentation.

import { CELL_NUMBER, CELL_TEXT, parseRows, readWorkbook, type Workbook } from "./moteur";

/** Seul moyen de lire en entier le résultat d'une formule : le moteur ne donne
    que son texte affiché. */
const EXACT = "0.####################";

/** Un format de date ou d'heure : sa valeur affichée est gardée. */
const isDate = (format: string) => /[dmyhs]/i.test(format.replace(/"[^"]*"|\[[^\]]*\]|\\./g, ""));

/** `shown` : le texte de la copie, comme à l'écran, qui commence en `row`, `column`. */
export function plainValues(book: Workbook, sheet: number, row: number, column: number, shown: string): string {
  const rows = parseRows(shown);
  const computed: [number, number][] = [];
  rows.forEach((cells, i) =>
    cells.forEach((text, j) => {
      const [r, c] = [row + i, column + j];
      const content = book.getCellContent(sheet, r, c);
      const type = book.getCellType(sheet, r, c);
      if (!content.startsWith("=")) cells[j] = content;
      else if (type === CELL_TEXT) cells[j] = text && `'${text}`;
      else if (type === CELL_NUMBER && !isDate(book.getCellStyle(sheet, r, c).style.num_fmt)) computed.push([i, j]);
    }),
  );
  if (computed.length) {
    // Dans une copie : changer le format ne doit pas toucher au classeur.
    const copy = readWorkbook(book.toBytes());
    for (const [i, j] of computed) {
      const [r, c] = [row + i, column + j];
      copy.updateRangeStyle({ sheet, row: r, column: c, width: 1, height: 1 }, "num_fmt", EXACT);
      rows[i][j] = copy.getFormattedCellValue(sheet, r, c).replace(/,$/, "");
    }
    copy.free();
  }
  return rows.map((cells) => cells.map((t) => (/[\t\n"]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t)).join("\t")).join("\n");
}
