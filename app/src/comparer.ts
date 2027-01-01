// Différences entre deux versions d'un classeur, en phrases courtes.

import { BLOCKS, blockTitle, isBoard, readBoard, type Block } from "./analyse";
import { describe, readColors } from "./couleurs";
import { CHART_TYPES, readCharts, type Chart } from "./graphiques";
import { columnName, rangeName, type Workbook } from "./moteur";
import { readJoints } from "./joints";
import { readNotes } from "./notes";
import { cellText, isChecked, readTable, rowTitle, type Table } from "./tables";
import { usedColumns } from "./tri";

export interface SheetChange {
  sheet: string;
  lines: string[];
  /** Changements au-delà de ceux cités. */
  more: number;
}

const SHOWN = 12;

interface Line {
  row: number;
  /** Valeurs affichées, et ce qui est écrit dans les cellules. */
  shown: string[];
  typed: string[];
}

interface Content {
  lines: Line[];
  columns: string[];
  table: Table | null;
}

function read(book: Workbook, sheet: number): Content {
  const table = readTable(book, sheet);
  if (table) {
    return {
      table,
      columns: table.columns.map((c) => c.name),
      lines: Array.from({ length: table.rows }, (_, i) => {
        const shown = table.columns.map((c) => (c.type === "case" ? (isChecked(book, table, c, i + 2) ? "oui" : "") : cellText(book, table, c, i + 2)));
        return { row: i + 2, shown, typed: shown };
      }),
    };
  }
  const used = usedColumns(book, sheet);
  const last = Math.max(0, ...used.flatMap((c) => [...book.getRowsWithData(sheet, c)].slice(-1)));
  const width = Math.max(0, ...used);
  const lines = Array.from({ length: last }, (_, i): Line => ({ row: i + 1, shown: Array(width).fill(""), typed: Array(width).fill("") }));
  for (const c of used) {
    for (const r of book.getRowsWithData(sheet, c)) {
      lines[r - 1].shown[c - 1] = book.getFormattedCellValue(sheet, r, c);
      lines[r - 1].typed[c - 1] = book.getCellContent(sheet, r, c);
    }
  }
  // Une cellule effacée compte encore comme remplie pour le moteur.
  while (lines.length && !lines[lines.length - 1].typed.some(Boolean)) lines.pop();
  return { table: null, columns: Array.from({ length: width }, (_, i) => columnName(i + 1)), lines };
}

const quote = (text: string) => (text ? `« ${text.length > 40 ? `${text.slice(0, 39)}…` : text} »` : "vide");
const rows = (n: number) => `${n} ligne${n > 1 ? "s" : ""}`;

function compareSheets(before: Workbook, a: number, after: Workbook, b: number): string[] {
  const [old, now] = [read(before, a), read(after, b)];
  const found: string[] = [];
  // Les colonnes d'une table sont suivies par leur numéro, celles d'une feuille par leur place.
  let pairs: [number, number][];
  if (old.table && now.table) {
    const ids = old.table.columns.map((c) => c.id);
    pairs = now.table.columns.flatMap((c, i): [number, number][] => (ids.includes(c.id) ? [[ids.indexOf(c.id), i]] : []));
    for (const [i, c] of now.table.columns.entries()) if (!pairs.some(([, n]) => n === i)) found.push(`Colonne « ${c.name} » ajoutée`);
    for (const [i, c] of old.table.columns.entries()) if (!pairs.some(([o]) => o === i)) found.push(`Colonne « ${c.name} » supprimée`);
    for (const [o, n] of pairs) if (old.columns[o] !== now.columns[n]) found.push(`Colonne « ${old.columns[o]} » renommée « ${now.columns[n]} »`);
  } else pairs = Array.from({ length: Math.max(old.columns.length, now.columns.length) }, (_, i) => [i, i]);
  // Lignes repérées par ce qu'on y voit : une formule décalée n'est pas un changement.
  const sign = (line: Line, side: 0 | 1) => pairs.map((p) => line.shown[p[side]] ?? "").join("\u0001");
  const oldSigns = old.lines.map((l) => sign(l, 0));
  const newSigns = now.lines.map((l) => sign(l, 1));
  let top = 0;
  while (top < oldSigns.length && top < newSigns.length && oldSigns[top] === newSigns[top]) top++;
  let end = 0;
  while (end < oldSigns.length - top && end < newSigns.length - top && oldSigns[oldSigns.length - 1 - end] === newSigns[newSigns.length - 1 - end]) end++;
  const [gone, come] = [old.lines.slice(top, old.lines.length - end), now.lines.slice(top, now.lines.length - end)];
  const place = (content: Content, book: Workbook, line: Line) => (content.table ? `« ${rowTitle(book, content.table, line.row) || `ligne ${line.row - 1}`} »` : "");
  const listed = (content: Content, book: Workbook, all: Line[], word: string) => {
    // Écrire sous un tableau laisse des lignes vides entre les deux : elles ne comptent pas.
    const filled = content.table ? all : all.filter((l) => l.typed.some(Boolean));
    const lines = filled.length ? filled : all;
    const [first, last] = [lines[0]?.row, lines[lines.length - 1]?.row];
    const where = lines.length < 2 ? ` (${first})` : last - first < lines.length ? `, de ${first} à ${last}` : `, entre ${first} et ${last}`;
    if (content.table && lines.length <= 5) for (const line of lines) found.push(`Ligne ${place(content, book, line)} ${word}`);
    else if (lines.length) found.push(`${rows(lines.length)} ${word}${lines.length > 1 ? "s" : ""}${content.table ? "" : where}`);
  };
  const cells = (from: Line[], to: Line[], field: "shown" | "typed") => {
    for (const [i, line] of to.entries()) {
      for (const [o, n] of pairs) {
        const [x, y] = [from[i][field][o] ?? "", line[field][n] ?? ""];
        if (x === y) continue;
        const name = now.table ? `${place(now, after, line)}, ${now.columns[n]}` : `${columnName(n + 1)}${line.row}`;
        found.push(`${name} : ${quote(x)} → ${quote(y)}`);
      }
    }
  };
  if (gone.length === come.length) cells(gone, come, "shown");
  else {
    // Des lignes en plus à la fin : celles d'avant peuvent avoir changé aussi.
    const same = Math.min(gone.length, come.length);
    if (same) cells(gone.slice(0, same), come.slice(0, same), "shown");
    listed(now, after, come.slice(same), "ajoutée");
    listed(old, before, gone.slice(same), "supprimée");
  }
  // Mêmes valeurs partout : une formule a pu changer sans changer son résultat.
  if (!found.length && !now.table) cells(old.lines, now.lines, "typed");
  return found;
}

/** Rapproche deux listes : selon chaque règle, de la plus sûre à la plus large. */
function pairUp<T>(old: T[], now: T[], rules: ((a: T, b: T) => boolean)[]) {
  const [gone, come] = [[...old], [...now]];
  const pairs: [T, T][] = [];
  for (const rule of rules) {
    for (const b of [...come]) {
      const at = gone.findIndex((a) => rule(a, b));
      if (at < 0) continue;
      pairs.push([gone.splice(at, 1)[0], b]);
      come.splice(come.indexOf(b), 1);
    }
  }
  return { pairs, gone, come };
}

/** Graphiques posés sur une feuille. Leur place suit les lignes insérées : elle n'est pas comparée. */
function compareCharts(before: Workbook, a: number, after: Workbook, b: number): string[] {
  const name = (c: Chart) => (c.title ? `Graphique « ${c.title} »` : "Graphique sans titre");
  const look = (c: Chart) => JSON.stringify([c.type, c.title, c.header, c.labels, c.byRow, c.w, c.h]);
  // Modifier un graphique peut lui donner un autre numéro, à la même place.
  const { pairs, gone, come } = pairUp(readCharts(before, a), readCharts(after, b), [
    (x, y) => x.id === y.id && look(x) === look(y),
    (x, y) => x.id === y.id,
    (x, y) => x.row === y.row && x.column === y.column,
  ]);
  const found = pairs.flatMap(([x, y]) => {
    const lines: string[] = [];
    if (x.title !== y.title) lines.push(`${name(x)} : titre ${quote(x.title)} → ${quote(y.title)}`);
    if (x.type !== y.type) lines.push(`${name(y)} : ${CHART_TYPES[x.type]} → ${CHART_TYPES[y.type]}`);
    if (x.w !== y.w || x.h !== y.h) lines.push(`${name(y)} redimensionné`);
    if (!lines.length && (x.id !== y.id || look(x) !== look(y))) lines.push(`${name(y)} modifié`);
    return lines;
  });
  return [...found, ...come.map((c) => `${name(c)} ajouté`), ...gone.map((c) => `${name(c)} supprimé`)];
}

/** Notes. Leur cellule suit les lignes insérées ou triées : seul leur texte est comparé. */
function compareNotes(before: Workbook, a: number, after: Workbook, b: number): string[] {
  const [old, now] = [readNotes(before, a), readNotes(after, b)].map((notes) => notes.map((n) => ({ text: n.text, at: rangeName(n.ranges[0]) })));
  const { pairs, gone, come } = pairUp(old, now, [(x, y) => x.text === y.text && x.at === y.at, (x, y) => x.text === y.text, (x, y) => x.at === y.at]);
  return [
    ...pairs.flatMap(([x, y]) => (x.text === y.text ? [] : [`Note modifiée en ${y.at} : ${quote(y.text)}`])),
    ...come.map((n) => `Note ajoutée en ${n.at} : ${quote(n.text)}`),
    ...gone.map((n) => `Note supprimée : ${quote(n.text)}`),
  ];
}

/** Fichiers joints aux cellules, comparés comme les notes. */
function compareJoints(before: Workbook, a: number, after: Workbook, b: number): string[] {
  const list = (book: Workbook, sheet: number) => readJoints(book, sheet).flatMap((j) => j.files.map((f) => ({ ...f, at: rangeName(j.ranges[0]) })));
  const { pairs, gone, come } = pairUp(list(before, a), list(after, b), [(x, y) => x.id === y.id && x.nom === y.nom, (x, y) => x.nom === y.nom]);
  return [
    ...pairs.flatMap(([x, y]) => (x.id === y.id ? [] : [`Fichier mis à jour en ${y.at} : ${quote(y.nom)}`])),
    ...come.map((f) => `Fichier joint en ${f.at} : ${quote(f.nom)}`),
    ...gone.map((f) => `Fichier retiré : ${quote(f.nom)}`),
  ];
}

/** Couleurs automatiques. Leurs plages suivent les lignes insérées : elles ne sont pas comparées. */
function compareColors(before: Workbook, a: number, after: Workbook, b: number): string[] {
  const rules = (book: Workbook, sheet: number) =>
    readColors(book, sheet).map(({ effect }) => ({ key: JSON.stringify(effect), name: describe({ effect }, (c) => `Colonne ${columnName(c)}`) }));
  const { pairs, gone, come } = pairUp(rules(before, a), rules(after, b), [(x, y) => x.key === y.key, (x, y) => x.name === y.name]);
  return [
    ...pairs.flatMap(([x, y]) => (x.key === y.key ? [] : [`Couleur automatique modifiée : ${y.name}`])),
    ...come.map((r) => `Couleur automatique ajoutée : ${r.name}`),
    ...gone.map((r) => `Couleur automatique supprimée : ${r.name}`),
  ];
}

function compareBoards(before: Workbook, a: number, after: Workbook, b: number): string[] {
  const [old, now] = [readBoard(before, a)?.blocks ?? [], readBoard(after, b)?.blocks ?? []];
  const name = (book: Workbook, block: Block) => `${BLOCKS[block.kind]}${block.kind === "texte" && !block.title ? "" : ` « ${blockTitle(book, block)} »`}`;
  const { pairs, gone, come } = pairUp(old, now, [(x, y) => x.id === y.id]);
  const found = pairs.flatMap(([x, y]) => {
    if (JSON.stringify(x) === JSON.stringify(y)) return [];
    if (x.kind === "graphique" && y.kind === "graphique" && x.chart !== y.chart) return [`${name(after, y)} : ${CHART_TYPES[x.chart]} → ${CHART_TYPES[y.chart]}`];
    return [`Bloc modifié : ${name(after, y)}`];
  });
  const order = (blocks: Block[]) => blocks.filter((x) => pairs.some(([p]) => p.id === x.id)).map((x) => x.id).join();
  if (order(old) !== order(now)) found.push("Ordre des blocs changé");
  return [...found, ...come.map((x) => `Bloc ajouté : ${name(after, x)}`), ...gone.map((x) => `Bloc supprimé : ${name(before, x)}`)];
}

/** Ce qui a changé de `before` à `after`, feuille par feuille. */
export function compareBooks(before: Workbook, after: Workbook): SheetChange[] {
  const [old, now] = [before, after].map((b) => b.getWorksheetsProperties().map((s, index) => ({ ...s, index })));
  const changes: SheetChange[] = [];
  const add = (sheet: string, lines: string[]) => lines.length && changes.push({ sheet, lines: lines.slice(0, SHOWN), more: Math.max(0, lines.length - SHOWN) });
  for (const sheet of now) {
    const was = old.find((s) => s.sheet_id === sheet.sheet_id);
    if (!was) add(sheet.name, ["Feuille ajoutée"]);
    else {
      const renamed = was.name === sheet.name ? [] : [`Avant, cette feuille s'appelait « ${was.name} »`];
      const boards = isBoard(before, was.index) || isBoard(after, sheet.index);
      add(sheet.name, [...renamed, ...(boards ? compareBoards : compareSheets)(before, was.index, after, sheet.index), ...compareCharts(before, was.index, after, sheet.index), ...compareColors(before, was.index, after, sheet.index), ...compareNotes(before, was.index, after, sheet.index), ...compareJoints(before, was.index, after, sheet.index)]);
    }
  }
  for (const sheet of old) if (!now.some((s) => s.sheet_id === sheet.sheet_id)) add(sheet.name, ["Feuille supprimée"]);
  return changes;
}
