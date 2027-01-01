// Seul module qui parle au moteur de calcul (IronCalc). Le reste de
// l'application passe par les types et fonctions exportés ici, pour pouvoir
// changer de version ou de moteur sans tout reprendre.

import init, { Model, columnNameFromNumber, type AxisSizes, type CellStyle, type MergedCell } from "@ironcalc/wasm";
import wasmUrl from "@ironcalc/wasm/wasm_bg.wasm?url";

export { Model as Workbook };
export type { AxisSizes, CellStyle, MergedCell };

export const LAST_ROW = 1_048_576;
export const LAST_COLUMN = 16_384;

/** Police par défaut du moteur, affichée en Lexend comme dans Typing Machine. */
const ENGINE_FONT = "Inter";
export const DEFAULT_FONT = "Lexend";

/** Types de cellule renvoyés par le moteur. */
export const CELL_NUMBER = 1;
export const CELL_TEXT = 2;
export const CELL_BOOLEAN = 4;

export const loadEngine = () => init({ module_or_path: wasmUrl });

export const timeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";

export const newWorkbook = (name: string) => new Model(name, "fr", timeZone(), "fr");

export function readWorkbook(bytes: Uint8Array) {
  const book = Model.fromBytes(bytes, "fr");
  // Sans quoi les liens écrits par une formule manquent.
  book.evaluate();
  return book;
}

export const columnName = columnNameFromNumber;

export const fontName = (name: string) => (!name || name === ENGINE_FONT ? DEFAULT_FONT : name);

export interface Range {
  r1: number;
  c1: number;
  r2: number;
  c2: number;
}

export const rangeName = (r: Range) => {
  const a = `${columnName(r.c1)}${r.r1}`;
  if (r.r1 === r.r2 && r.c1 === r.c2) return a;
  if (r.r1 === 1 && r.r2 === LAST_ROW) return `${columnName(r.c1)}:${columnName(r.c2)}`;
  if (r.c1 === 1 && r.c2 === LAST_COLUMN) return `${r.r1}:${r.r2}`;
  return `${a}:${columnName(r.c2)}${r.r2}`;
};

export const toArea = (sheet: number, r: Range) => ({
  sheet,
  row: r.r1,
  column: r.c1,
  width: r.c2 - r.c1 + 1,
  height: r.r2 - r.r1 + 1,
});

const REFERENCE = /\$?([A-Z]{1,3})\$?(\d{1,7})(?::\$?([A-Z]{1,3})\$?(\d{1,7}))?/gi;

const columnNumber = (name: string) => [...name.toUpperCase()].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0);

/** Lit « B3 » ou « B3:D8 ». `null` si ce n'est pas une référence. */
export function parseRange(text: string): Range | null {
  const m = new RegExp(`^${REFERENCE.source}$`, "i").exec(text.trim());
  if (!m) return null;
  const c1 = columnNumber(m[1]);
  const r1 = Number(m[2]);
  const c2 = m[3] ? columnNumber(m[3]) : c1;
  const r2 = m[4] ? Number(m[4]) : r1;
  if (Math.min(r1, r2) < 1 || Math.max(r1, r2) > LAST_ROW || Math.max(c1, c2) > LAST_COLUMN) return null;
  return { r1: Math.min(r1, r2), c1: Math.min(c1, c2), r2: Math.max(r1, r2), c2: Math.max(c1, c2) };
}

/** Références de la feuille courante citées dans une formule. */
export function formulaRanges(formula: string): Range[] {
  if (!formula.startsWith("=")) return [];
  const found: Range[] = [];
  // Hors textes entre guillemets, autres feuilles et noms de fonctions.
  const code = formula.replace(/"[^"]*"/g, (s) => " ".repeat(s.length));
  for (const m of code.matchAll(REFERENCE)) {
    const before = code[m.index - 1] ?? "";
    const after = code[m.index + m[0].length] ?? "";
    if (/[\w.!'À-ÿ]/.test(before) || /[\w.(!À-ÿ]/.test(after)) continue;
    const range = parseRange(m[0]);
    if (range) found.push(range);
  }
  return found;
}

/** Lit un tableau copié ailleurs : une ligne par ligne, tabulations entre les
    cellules, guillemets autour de celles de plusieurs lignes. */
export function parseRows(text: string): string[][] {
  const rows: string[][] = [[]];
  // Un champ, entre guillemets ou non, puis une tabulation, une fin de ligne ou
  // la fin du texte.
  const field = /(?:"((?:[^"]|"")*)"(?=[\t\n]|$)|([^\t\n]*))(\t|\n|$)/g;
  for (const m of text.replace(/\r\n?/g, "\n").replace(/\n$/, "").matchAll(field)) {
    rows[rows.length - 1].push(m[1] === undefined ? m[2] : m[1].replace(/""/g, '"'));
    if (m[3] === "\n") rows.push([]);
    if (!m[3]) break;
  }
  return rows;
}

/** Prépare un tableau copié ailleurs pour le moteur, qui s'arrête à la première
    ligne d'une autre longueur et saute les lignes vides. */
export function evenRows(text: string): string {
  const rows = parseRows(text);
  const width = Math.max(...rows.map((r) => r.length));
  return rows.map((r) => Array.from({ length: width }, (_, i) => `"${typed(r[i] ?? "").replace(/"/g, '""')}"`).join("\t")).join("\n");
}

/** « VRAI » et « FAUX » : le moteur n'attend que leurs noms anglais, et en ferait des textes. */
export const typed = (text: string) => (/^\s*vrai\s*$/i.test(text) ? "TRUE" : /^\s*faux\s*$/i.test(text) ? "FALSE" : text);

/** Ajoute les parenthèses fermantes oubliées : « =SOMME(A1 » → « =SOMME(A1) ». */
export function closeParentheses(formula: string): string {
  if (!formula.startsWith("=")) return formula;
  let open = 0;
  let quoted = false;
  for (const ch of formula) {
    if (ch === '"') quoted = !quoted;
    else if (!quoted && ch === "(") open++;
    else if (!quoted && ch === ")") open--;
  }
  return quoted || open <= 0 ? formula : formula + ")".repeat(open);
}

/** Ajoute (+1) ou retire (-1) une décimale à un format de nombre. */
export function changeDecimals(format: string, by: 1 | -1): string {
  const base = !format || format === "general" ? "0" : format;
  // Parties entre guillemets laissées telles quelles.
  return base.replace(/("[^"]*")|([#0?][#0?,]*)(\.0*)?/g, (all, quoted, whole, decimals = "") => {
    if (quoted) return all;
    const count = Math.max(0, Math.min(15, Math.max(0, decimals.length - 1) + by));
    return whole + (count ? `.${"0".repeat(count)}` : "");
  });
}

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
