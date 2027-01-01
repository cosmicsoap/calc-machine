// Tables : des colonnes nommées et typées, une formule par colonne, des liens
// entre tables et plusieurs vues.
//
// Une table est une feuille du moteur : titres en ligne 1, une ligne par
// enregistrement ensuite. Ce que le moteur ne connaît pas (types, vues) est
// rangé en JSON dans une règle de mise en forme sans effet posée en A1, comme
// les listes et les graphiques : l'annulation la suit. A1 contient le numéro de
// la dernière ligne, dans une colonne A masquée.
//
// Chaque colonne a un nom défini, « Factures.Montant », que les formules des
// feuilles peuvent citer. Un lien est une formule qui cite la cellule montrée
// de l'autre table : le moteur la décale quand des lignes disparaissent.

import { parseShown } from "./graphiques";
import { canOpenUrl, isJustUrl } from "./liens";
import { group } from "./groupe";
import { CELL_NUMBER, CELL_TEXT, LAST_ROW, closeParentheses, columnName, rangeName, type Range, type Workbook } from "./moteur";
import { compareText } from "./tri";

export const COLUMN_TYPES = {
  texte: "Texte",
  nombre: "Nombre",
  date: "Date",
  case: "Case à cocher",
  choix: "Choix",
  choixMultiples: "Choix multiples",
  reference: "Lien vers une ligne d'une autre table",
  references: "Liens vers plusieurs lignes",
  fichiers: "Fichiers joints",
} as const;
export type ColumnType = keyof typeof COLUMN_TYPES;

/** Colonne dont les cellules mènent à des lignes d'une table. */
export const isLink = ({ type }: Pick<Column, "type">) => type === "reference" || type === "references";

export interface Column {
  id: number;
  /** Colonne de la feuille. */
  at: number;
  name: string;
  type: ColumnType;
  width: number;
  /** Format de nombre. */
  format?: string;
  options?: string[];
  /** Table liée, et colonne montrée. */
  target?: number;
  show?: number;
  /** Fichiers joints : nom montré dans les cellules, et nom de la pièce rangée
      par src-tauri/src/pieces.rs. */
  files?: Record<string, string>;
  /** Formule telle qu'écrite, sans le signe égal. */
  formula?: string;
}

export type Operator = "contient" | "exclut" | "est" | "nestpas" | "sup" | "supegal" | "inf" | "infegal" | "vide" | "rempli" | "coche" | "decoche";

export interface Condition {
  column: number;
  op: Operator;
  value: string;
}

export interface View {
  id: number;
  name: string;
  kind: "table" | "fiches" | "calendrier" | "formulaire";
  /** Colonne de date d'un calendrier. La première, par défaut. */
  date?: number;
  filters: Condition[];
  sorts: { column: number; descending: boolean }[];
  group: number | null;
  hidden: number[];
}

export interface Table {
  sheet: number;
  /** Place de la règle dans la feuille. */
  index: number;
  id: number;
  name: string;
  nextId: number;
  columns: Column[];
  views: View[];
  /** Nombre de lignes. */
  rows: number;
}

type Meta = Pick<Table, "id" | "nextId" | "columns" | "views">;

const MARK = "cm.table";
/** Excel refuse les textes plus longs dans une formule. */
const CHUNK = 250;

/** Réglages JSON rangés dans une règle conditionnelle sans effet. */
export function jsonRule(mark: string, value: unknown) {
  const text = [...JSON.stringify(value)];
  const parts: string[] = [];
  for (let i = 0; i < text.length; i += CHUNK) parts.push(`"${text.slice(i, i + CHUNK).join("").replace(/"/g, '""')}"`);
  return { type: "Formula" as const, formula: `=ET(FAUX;"${mark}";${parts.join(";")})`, format: {}, stop_if_true: false };
}

export function readJson<T>(book: Workbook, sheet: number, mark: string): { index: number; value: T } | null {
  const quoted = `"${mark}"`;
  for (const { index, cf_rule } of book.getConditionalFormattingList(sheet)) {
    if (cf_rule.type !== "Formula" || !cf_rule.formula.includes(quoted)) continue;
    const rest = cf_rule.formula.slice(cf_rule.formula.indexOf(quoted) + quoted.length);
    return { index, value: JSON.parse([...rest.matchAll(/"((?:[^"]|"")*)"/g)].map((m) => m[1].replace(/""/g, '"')).join("")) as T };
  }
  return null;
}

const writeRule = ({ id, nextId, columns, views }: Meta) => jsonRule(MARK, { id, nextId, columns, views });

export function readTable(book: Workbook, sheet: number): Table | null {
  const rule = readJson<Meta>(book, sheet, MARK);
  if (!rule) return null;
  const { name } = book.getWorksheetsProperties()[sheet];
  return { ...rule.value, sheet, index: rule.index, name, rows: Math.max(0, Number(book.getCellContent(sheet, 1, 1)) - 1 || 0) };
}

export const readTables = (book: Workbook): Table[] => book.getWorksheetsProperties().flatMap((_, sheet) => readTable(book, sheet) ?? []);

export const isTable = (book: Workbook, sheet: number) =>
  book.getConditionalFormattingList(sheet).some(({ cf_rule }) => cf_rule.type === "Formula" && cf_rule.formula.includes(`"${MARK}"`));

/** Enregistre les colonnes et les vues d'une table. */
export const writeTable = (book: Workbook, table: Table) => book.updateConditionalFormatting(table.sheet, table.index, "A1", writeRule(table));

export const columnById = (table: Table, id: number | null | undefined) => table.columns.find((c) => c.id === id);
const tableById = (tables: Table[], id: number | undefined) => tables.find((t) => t.id === id);

// --- Noms ------------------------------------------------------------------------------------

/** « Date d'envoi » s'écrit « Date_d_envoi » dans une formule de feuille. */
export function cleanName(name: string): string {
  const clean = name.normalize("NFC").replace(/[^\p{L}\d_]+/gu, "_").replace(/^_+|_+$/g, "") || "Sans_nom";
  return /^\d/.test(clean) || /^[a-z]{1,3}\d+$/i.test(clean) ? `_${clean}` : clean;
}

const same = (a: string, b: string) => cleanName(a).toLowerCase() === cleanName(b).toLowerCase();
export const formulaName = (table: Table, column: Column) => `${cleanName(table.name)}.${cleanName(column.name)}`;

/** « Client », puis « Client 2 » si le nom est pris. */
export function freeName(name: string, taken: string[]): string {
  const base = name.replace(/[[\]]/g, "").replace(/\s+/g, " ").trim() || "Colonne";
  let free = base;
  for (let n = 2; taken.some((t) => same(t, free)); n++) free = `${base} ${n}`;
  return free;
}

const sheetRef = (table: Table) => `'${table.name.replace(/'/g, "''")}'`;

function nameEntry(table: Table, column: Column) {
  const s = `${sheetRef(table)}!`;
  const c = `$${columnName(column.at)}`;
  // S'arrête à la dernière ligne, dont le numéro est en A1.
  return { name: formulaName(table, column), formula: `${s}${c}$2:INDEX(${s}${c}$1:${c}$${LAST_ROW};MAX(2;${s}$A$1))` };
}

// --- Formules de colonne -----------------------------------------------------------------------

type Token =
  | { kind: "text"; text: string }
  | { kind: "own"; column: Column }
  | { kind: "field"; column: Column; table: Table; field: Column }
  | { kind: "all"; table: Table; column: Column };

const PIECE = /"(?:[^"]|"")*"|\[([^\]]+)\](?:\.(?:\[([^\]]+)\]|([\p{L}_][\p{L}\d_]*)))?|([\p{L}_][\p{L}\d_]*)\.(?:\[([^\]]+)\]|([\p{L}\d_]+))/gu;

/** Découpe une formule. Erreur si elle cite une colonne inconnue. */
function parseFormula(tables: Table[], table: Table, formula: string): Token[] {
  const tokens: Token[] = [];
  let at = 0;
  for (const m of formula.matchAll(PIECE)) {
    const [all, name, bracketField, plainField, prefix, bracketColumn, plainColumn] = m;
    if (all.startsWith('"')) continue;
    let token: Token | null = null;
    const find = (t: Table, wanted: string) => {
      const column = t.columns.find((c) => same(c.name, wanted));
      if (!column) throw new Error(`La colonne « ${wanted} » n'existe pas dans « ${t.name} ».`);
      return column;
    };
    if (name) {
      const field = bracketField ?? plainField;
      const column = table.columns.find((c) => same(c.name, name));
      const other = tables.find((t) => same(t.name, name));
      if (field === undefined || column) {
        const own = column ?? find(table, name);
        if (field === undefined) token = { kind: "own", column: own };
        else {
          const target = isLink(own) && !own.formula ? tableById(tables, own.target) : undefined;
          if (!target) throw new Error(`« ${own.name} » n'est pas un lien vers une autre table : [${own.name}].${field} ne veut rien dire.`);
          token = { kind: "field", column: own, table: target, field: find(target, field) };
        }
      } else if (other) token = { kind: "all", table: other, column: find(other, field) };
      else find(table, name);
    } else {
      // Un nom inconnu peut être un nom défini du classeur : laissé tel quel.
      const other = tables.find((t) => same(t.name, prefix));
      if (other) token = { kind: "all", table: other, column: find(other, bracketColumn ?? plainColumn) };
    }
    if (!token) continue;
    if (m.index > at) tokens.push({ kind: "text", text: formula.slice(at, m.index) });
    tokens.push(token);
    at = m.index + all.length;
  }
  if (at < formula.length) tokens.push({ kind: "text", text: formula.slice(at) });
  return tokens;
}

const field = (name: string) => (/^[\p{L}_][\p{L}\d_]*$/u.test(name) ? name : `[${name}]`);

/** Récrit une formule avec les noms actuels. */
const printFormula = (tokens: Token[]) =>
  tokens
    .map((t) => {
      if (t.kind === "text") return t.text;
      if (t.kind === "own") return `[${t.column.name}]`;
      if (t.kind === "field") return `[${t.column.name}].${field(t.field.name)}`;
      return `${cleanName(t.table.name)}.${field(t.column.name)}`;
    })
    .join("");

/** Problème d'une formule, ou texte vide. */
export function formulaProblem(tables: Table[], table: Table, column: Column): string {
  if (!column.formula) return "";
  try {
    parseFormula(tables, table, column.formula);
    return "";
  } catch (error) {
    return (error as Error).message;
  }
}

/** Lignes liées par une cellule de lien. */
export function linkedRows(book: Workbook, table: Table, column: Column, row: number): number[] {
  const content = book.getCellContent(table.sheet, row, column.at);
  if (!content.startsWith("=")) return [];
  // Le nom de la table, entre apostrophes, peut contenir n'importe quoi.
  const cells = content.replace(/'(?:[^']|'')*'!/g, "!").matchAll(/![A-Z]+(\d+)/g);
  return [...new Set([...cells].map((m) => Number(m[1])))];
}

export const linkedRow = (book: Workbook, table: Table, column: Column, row: number): number | null => linkedRows(book, table, column, row)[0] ?? null;

const shownColumn = (target: Table, column: Column) =>
  columnById(target, column.show) ?? target.columns.find((c) => c.type === "texte" && !c.formula) ?? target.columns.find((c) => !isLink(c)) ?? target.columns[0];

/** Une formule ne prend pas plus de 255 valeurs. */
const MAX_LINKS = 200;

function linkFormula(target: Table, column: Column, rows: number[]): string {
  const at = columnName(shownColumn(target, column).at);
  const cells = rows.slice(0, MAX_LINKS).map((row) => `${sheetRef(target)}!${at}${row}`);
  return column.type === "references" ? `=JOINDRE.TEXTE(", ";VRAI;${cells.join(";")})` : `=SI(${cells[0]}="";"";${cells[0]})`;
}

/** Écrit le résultat d'une formule de colonne dans ces lignes. */
function fillFormula(book: Workbook, tables: Table[], table: Table, column: Column, rows: Iterable<number>) {
  let tokens: Token[];
  try {
    tokens = parseFormula(tables, table, column.formula!);
  } catch {
    // La colonne citée a disparu : l'erreur se voit, et l'en-tête l'explique.
    for (const row of rows) book.setUserInput(table.sheet, row, column.at, "=NA()");
    return;
  }
  // Une colonne citée seule : une cellule vide reste vide, au lieu de 0.
  const alone = tokens.length === 1 && tokens[0].kind !== "all";
  for (const row of rows) {
    let text = "";
    for (const t of tokens) {
      if (t.kind === "text") text += t.text;
      else if (t.kind === "own") text += `${columnName(t.column.at)}${row}`;
      else if (t.kind === "all") text += formulaName(t.table, t.column);
      else {
        const cells = linkedRows(book, table, t.column, row).map((linked) => `${sheetRef(t.table)}!${columnName(t.field.at)}${linked}`);
        if (t.column.type === "reference") text += cells[0] ?? '""';
        else if (alone) text += cells.length ? `JOINDRE.TEXTE(", ";VRAI;${cells.join(";")})` : '""';
        // Sans lien, une cellule vide : sa somme et son nombre valent 0.
        else text += cells.join(";") || `$A${row}`;
      }
    }
    book.setUserInput(table.sheet, row, column.at, alone && text !== '""' ? `=SI(${text}="";"";${text})` : `=${text}`);
  }
}

const allRows = (table: Table) => Array.from({ length: table.rows }, (_, i) => i + 2);

/** Récrit toutes les formules, après un changement de colonnes. */
function refill(book: Workbook) {
  const tables = readTables(book);
  for (const table of tables) for (const column of table.columns) if (column.formula) fillFormula(book, tables, table, column, allRows(table));
}

// --- Cellules -----------------------------------------------------------------------------------

export const cellText = (book: Workbook, table: Table, column: Column, row: number) => book.getFormattedCellValue(table.sheet, row, column.at);

export const isChecked = (book: Workbook, table: Table, column: Column, row: number) => /^(VRAI|TRUE)$/i.test(cellText(book, table, column, row));

/** Valeur qui ne correspond pas au type de la colonne. */
export function isInvalid(book: Workbook, table: Table, column: Column, row: number): boolean {
  const content = book.getCellContent(table.sheet, row, column.at);
  if (!content) return false;
  if (column.formula) return /^#/.test(cellText(book, table, column, row));
  if (column.type === "nombre" || column.type === "date") return book.getCellType(table.sheet, row, column.at) === CELL_TEXT;
  if (column.type === "fichiers") return splitChoices(cellText(book, table, column, row)).some((name) => !column.files?.[name]);
  return isLink(column) && !content.startsWith("=");
}

/** Contenu à modifier d'une cellule. */
export function cellInput(book: Workbook, table: Table, column: Column, row: number): string {
  if (isLink(column) || column.formula) return cellText(book, table, column, row);
  const content = book.getCellContent(table.sheet, row, column.at);
  return content.startsWith("'") ? content.slice(1) : content;
}

export const splitChoices = (text: string) => [...new Set(text.split(",").map((v) => v.trim()).filter(Boolean))];

export function parseNumber(text: string): number | null {
  const bare = text.replace(/[\s\u00a0\u202f€$]/g, "").replace(/[−–]/, "-");
  const m = /^(-?)(\d*)(?:[.,](\d+))?(%?)$/.exec(bare);
  if (!m || !(m[2] || m[3])) return null;
  return (Number(`${m[1]}${m[2] || 0}.${m[3] ?? 0}`) * 1) / (m[4] ? 100 : 1);
}

/** « 3/4 », « 3/4/26 », « 03.04.2026 » ou « 2026-04-03 » en jj/mm/aaaa. */
export function parseDate(text: string): string | null {
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(text.trim());
  const m = iso ? [iso[0], iso[3], iso[2], iso[1]] : /^(\d{1,2})[/.\- ](\d{1,2})(?:[/.\- ](\d{2}|\d{4}))?$/.exec(text.trim());
  if (!m) return null;
  const [day, month] = [Number(m[1]), Number(m[2])];
  const year = m[3] ? Number(m[3]) + (m[3].length === 2 ? 2000 : 0) : new Date().getFullYear();
  const date = new Date(year, month - 1, day);
  if (date.getMonth() !== month - 1 || date.getDate() !== day || year < 1900) return null;
  return `${String(day).padStart(2, "0")}/${String(month).padStart(2, "0")}/${year}`;
}

/** Texte à donner au moteur. Une valeur du mauvais type est gardée comme texte. */
function toInput(column: Column, text: string): string {
  const value = text.trim();
  if (!value) return "";
  if (column.type === "case") return /^(vrai|true|oui|x|1|✓)$/i.test(value) ? "TRUE" : "FALSE";
  if (column.type === "nombre") {
    const n = parseNumber(value);
    if (n !== null) return String(n).replace(".", ",");
  }
  if (column.type === "date") {
    const date = parseDate(value);
    if (date) return date;
  }
  if (column.type === "choixMultiples" || column.type === "fichiers") return `'${splitChoices(value).join(", ")}`;
  return `'${column.type === "texte" ? text : value}`;
}

export interface Change {
  row: number;
  column: number;
  text: string;
  /** Lignes liées, choisies dans une liste. */
  links?: number[];
}

/** Écrit des cellules, en ajoutant les lignes qui manquent. */
export function setCells(book: Workbook, sheet: number, changes: Change[]) {
  const tables = readTables(book);
  const table = tables.find((t) => t.sheet === sheet)!;
  const last = Math.max(0, ...changes.map((c) => c.row)) - 1;
  if (last > table.rows) addRows(book, tables, table, last - table.rows);
  const labels = new Map<number, Map<string, number>>();
  const linked = new Set<number>();
  const attached = new Set<Column>();
  let options = false;
  for (const { row, column: id, text, links } of changes) {
    const column = columnById(table, id);
    if (!column || column.formula) continue;
    let input = toInput(column, text);
    if (isLink(column)) {
      const target = tableById(tables, column.target);
      if (target && !labels.has(id)) {
        const show = shownColumn(target, column);
        labels.set(id, new Map(allRows(target).reverse().map((r) => [cellText(book, target, show, r).toLowerCase(), r])));
      }
      const find = (name: string) => labels.get(id)?.get(name.trim().toLowerCase());
      const whole = text.trim() ? find(text) : undefined;
      const parts = column.type === "references" && !whole ? splitChoices(text).map(find) : [whole];
      // Un nom inconnu garde tout le texte, montré comme à corriger.
      const to = links ?? (parts.every((row) => row !== undefined) ? (parts as number[]) : []);
      if (target && to.length) input = linkFormula(target, column, to);
      else if (links) input = "";
      linked.add(row);
    }
    // Une nouvelle valeur rejoint les choix de la colonne.
    if (column.type === "choix" || column.type === "choixMultiples") {
      const values = column.type === "choix" ? [text.trim()] : splitChoices(text);
      for (const value of values) {
        if (!value || column.options?.includes(value)) continue;
        (column.options ??= []).push(value);
        options = true;
      }
    }
    if (column.type === "fichiers") {
      // Collé d'une autre colonne : le fichier y est déjà.
      for (const name of splitChoices(text)) {
        const file = column.files?.[name] ?? tables.flatMap((t) => t.columns).find((c) => c.files?.[name])?.files?.[name];
        if (file) (column.files ??= {})[name] = file;
      }
      attached.add(column);
    }
    if (input) book.setUserInput(sheet, row, column.at, input);
    else book.rangeClearContents(sheet, row, column.at, row, column.at);
  }
  for (const column of attached) forgetFiles(book, table, column);
  if (options || attached.size) writeTable(book, table);
  // Les formules qui suivent un lien citent la ligne liée.
  if (linked.size) for (const column of table.columns) if (column.formula?.includes("].")) fillFormula(book, tables, table, column, linked);
}

/** Oublie les fichiers qu'aucune cellule ne cite plus. */
function forgetFiles(book: Workbook, table: Table, column: Column) {
  const used = new Set(allRows(table).flatMap((row) => splitChoices(cellInput(book, table, column, row))));
  column.files = Object.fromEntries(Object.entries(column.files ?? {}).filter(([name]) => used.has(name)));
}

export interface Attachment {
  id: string;
  nom: string;
}

/** Remplace une copie jointe par une plus récente, sous le même nom. */
export function renewFile(book: Workbook, sheet: number, id: number, name: string, file: string) {
  const table = readTable(book, sheet)!;
  const column = columnById(table, id);
  if (!column?.files?.[name]) return;
  column.files[name] = file;
  writeTable(book, table);
}

/** Joint des fichiers à une ligne. */
export function attachFiles(book: Workbook, sheet: number, id: number, row: number, files: Attachment[]) {
  const table = readTable(book, sheet)!;
  const column = columnById(table, id)!;
  const names = row > table.rows + 1 ? [] : splitChoices(cellInput(book, table, column, row));
  column.files ??= {};
  for (const file of files) {
    // La virgule sépare les noms dans la cellule.
    const base = file.nom.replace(/[,\s]+/g, " ").trim() || "Fichier";
    const [, stem, end] = /^(.*?)(\.[^.]*)?$/.exec(base)!;
    let name = base;
    for (let n = 2; column.files[name] && column.files[name] !== file.id; n++) name = `${stem} ${n}${end ?? ""}`;
    column.files[name] = file.id;
    if (!names.includes(name)) names.push(name);
  }
  writeTable(book, table);
  setCells(book, sheet, [{ row, column: id, text: names.join(", ") }]);
}

function addRows(book: Workbook, tables: Table[], table: Table, count: number) {
  const first = table.rows + 2;
  table.rows += count;
  book.setUserInput(table.sheet, 1, 1, String(table.rows + 1));
  const added = Array.from({ length: count }, (_, i) => first + i);
  for (const column of table.columns) if (column.formula) fillFormula(book, tables, table, column, added);
}

/** Supprime des lignes, et vide les liens qui y menaient. */
export function deleteRows(book: Workbook, sheet: number, rows: number[]) {
  const tables = readTables(book);
  const table = tables.find((t) => t.sheet === sheet)!;
  const gone = new Set(rows);
  for (const other of tables) {
    for (const column of other.columns) {
      if (!isLink(column) || column.formula || column.target !== table.id) continue;
      const lost: number[] = [];
      for (const r of allRows(other)) {
        if (other === table && gone.has(r)) continue;
        const links = linkedRows(book, other, column, r);
        const left = links.filter((l) => !gone.has(l));
        if (left.length === links.length) continue;
        lost.push(r);
        if (left.length) book.setUserInput(other.sheet, r, column.at, linkFormula(table, column, left));
        else book.rangeClearContents(other.sheet, r, column.at, r, column.at);
      }
      if (lost.length) for (const c of other.columns) if (c.formula?.includes("].")) fillFormula(book, tables, other, c, lost);
    }
  }
  const sorted = [...gone].sort((a, b) => b - a);
  for (let i = 0; i < sorted.length; ) {
    let n = 1;
    while (sorted[i + n] === sorted[i] - n) n++;
    book.deleteRows(sheet, sorted[i + n - 1], n);
    i += n;
  }
  book.setUserInput(sheet, 1, 1, String(table.rows + 1 - gone.size));
  const left = readTable(book, sheet)!;
  const attached = left.columns.filter((c) => c.type === "fichiers");
  for (const column of attached) forgetFiles(book, left, column);
  if (attached.length) writeTable(book, left);
}

// --- Import ---------------------------------------------------------------------------------------

/** Forme sous laquelle deux valeurs d'une colonne se comparent. */
const comparable = (column: Column, text: string) => (isLink(column) ? text.trim() : toInput(column, text)).toLowerCase();

export interface Import {
  changes: Change[];
  added: number;
  updated: number;
  same: number;
  /** Valeurs de repère portées par plusieurs lignes de la table. */
  twice: number;
}

/** Compare des lignes à celles de la table. `columns` : colonne qui reçoit
    chaque valeur, `null` pour l'ignorer. `key` : colonne qui reconnaît une ligne
    déjà là ; sans elle, tout est ajouté. Une valeur vide n'efface rien. */
export function planImport(book: Workbook, table: Table, values: string[][], columns: (number | null)[], key: number | null): Import {
  const plan: Import = { changes: [], added: 0, updated: 0, same: 0, twice: 0 };
  const targets = columns.map((id) => columnById(table, id) ?? null);
  const at = key === null ? -1 : columns.indexOf(key);
  const read = (column: Column, row: number) => comparable(column, column.type === "case" ? String(isChecked(book, table, column, row)) : cellInput(book, table, column, row));
  const known = new Map<string, number>();
  if (at >= 0) {
    for (const row of allRows(table)) {
      const value = read(targets[at]!, row);
      if (value && known.has(value)) plan.twice++;
      else if (value) known.set(value, row);
    }
  }
  const last = table.rows + 1;
  let next = last + 1;
  for (const line of values) {
    if (!line.some((text, i) => targets[i] && text.trim())) continue;
    const name = at >= 0 ? comparable(targets[at]!, line[at]) : "";
    const found = name ? known.get(name) : undefined;
    const row = found ?? next++;
    if (!found && name) known.set(name, row);
    const changes = line.flatMap((text, i): Change[] => {
      const column = targets[i];
      if (!column || !text.trim() || (found && i === at)) return [];
      return found && found <= last && read(column, found) === comparable(column, text) ? [] : [{ row, column: column.id, text }];
    });
    plan.changes.push(...changes);
    if (!found) plan.added++;
    else if (found <= last) changes.length ? plan.updated++ : plan.same++;
  }
  return plan;
}

// --- Colonnes ------------------------------------------------------------------------------------

const numberFormat = (column: Column) => (column.type === "date" ? "dd/mm/yyyy" : column.type === "nombre" ? column.format || "general" : "general");

function styleColumn(book: Workbook, table: Table, column: Column) {
  book.updateRangeStyle({ sheet: table.sheet, row: 1, column: column.at, width: 1, height: LAST_ROW }, "num_fmt", numberFormat(column));
}

export type ColumnSettings = Pick<Column, "name" | "type"> & Partial<Pick<Column, "format" | "options" | "target" | "show" | "formula" | "width">>;

/** Ajoute une colonne à la fin, ou avant une autre. */
export function addColumn(book: Workbook, sheet: number, settings: ColumnSettings, before?: number): number {
  const table = readTable(book, sheet)!;
  const used = new Set(table.columns.map((c) => c.at));
  // Reprend la place d'une colonne supprimée.
  let at = 2;
  while (used.has(at)) at++;
  const column: Column = { ...settings, id: table.nextId++, at, width: settings.width ?? 150, name: freeName(settings.name, table.columns.map((c) => c.name)) };
  const index = table.columns.findIndex((c) => c.id === before);
  table.columns.splice(index < 0 ? table.columns.length : index, 0, column);
  writeTable(book, table);
  book.setColumnsHidden(sheet, at, at, false);
  book.setColumnsWidth(sheet, at, at, column.width);
  book.setUserInput(sheet, 1, at, `'${column.name}`);
  book.updateRangeStyle({ sheet, row: 1, column: at, width: 1, height: 1 }, "font.b", "true");
  styleColumn(book, table, column);
  book.newDefinedName(nameEntry(table, column));
  if (column.formula) fillFormula(book, readTables(book), table, column, allRows(table));
  return column.id;
}

/** Change le nom, le type ou la formule d'une colonne. Les valeurs sont
    converties si elles s'y prêtent. */
export function updateColumn(book: Workbook, sheet: number, id: number, settings: ColumnSettings) {
  const tables = readTables(book);
  const table = tables.find((t) => t.sheet === sheet)!;
  const column = columnById(table, id)!;
  const before = { ...column };
  const beforeName = formulaName(table, column);
  const texts = allRows(table).map((row) => (column.type === "case" ? String(isChecked(book, table, column, row)) : cellInput(book, table, column, row)));
  const shown = allRows(table).map((row) => cellText(book, table, column, row));
  const links = allRows(table).map((row) => (isLink(column) ? linkedRows(book, table, column, row) : []));
  // Formules lues avec l'ancien nom, récrites avec le nouveau.
  const formulas = readFormulas(tables);
  Object.assign(column, { format: undefined, options: undefined, target: undefined, show: undefined, formula: undefined, files: before.type === settings.type ? before.files : undefined }, settings);
  column.name = freeName(settings.name, table.columns.filter((c) => c !== column).map((c) => c.name));
  if (column.name !== before.name) {
    for (const f of formulas) if (f.column !== column) f.column.formula = printFormula(f.tokens);
    book.setUserInput(sheet, 1, column.at, `'${column.name}`);
    if (formulaName(table, column) !== beforeName) book.updateDefinedName(beforeName, undefined, nameEntry(table, column));
  }
  for (const t of tables) writeTable(book, t);
  if (numberFormat(column) !== numberFormat(before)) styleColumn(book, table, column);
  if (column.formula) return refill(book);
  const changed = before.formula || before.type !== column.type || before.target !== column.target;
  // D'un lien à plusieurs, ou l'inverse : les lignes liées restent.
  const relinked = !before.formula && isLink(before) && isLink(column) && before.target === column.target;
  if (relinked) {
    if (before.type !== column.type || before.show !== column.show) setCells(book, sheet, links.flatMap((l, i) => (l.length ? [{ row: i + 2, column: id, text: "", links: l }] : [])));
  } else if (changed) {
    const plain = before.formula || isLink(before) || before.type === "date" ? shown : texts;
    setCells(book, sheet, plain.map((text, i) => ({ row: i + 2, column: id, text })));
  }
  if (changed || column.name !== before.name) refill(book);
}

const readFormulas = (tables: Table[]) =>
  tables.flatMap((table) =>
    table.columns.flatMap((column) => {
      if (!column.formula) return [];
      try {
        return [{ column, tokens: parseFormula(tables, table, column.formula) }];
      } catch {
        return [];
      }
    }),
  );

export function deleteColumn(book: Workbook, sheet: number, id: number) {
  const table = readTable(book, sheet)!;
  const column = columnById(table, id)!;
  table.columns = table.columns.filter((c) => c !== column);
  for (const view of table.views) {
    view.filters = view.filters.filter((f) => f.column !== id);
    view.sorts = view.sorts.filter((s) => s.column !== id);
    view.hidden = view.hidden.filter((h) => h !== id);
    if (view.group === id) view.group = null;
  }
  writeTable(book, table);
  book.deleteDefinedName(formulaName(table, column));
  book.rangeClearAll(sheet, 1, column.at, table.rows + 1, column.at);
  book.setColumnsHidden(sheet, column.at, column.at, true);
  relink(book, table.id, id);
  refill(book);
}

/** Les liens qui montraient une colonne disparue en montrent une autre. */
function relink(book: Workbook, target: number, shown: number) {
  for (const table of readTables(book)) {
    for (const column of table.columns) {
      if (!isLink(column) || column.formula || column.target !== target) continue;
      if (column.show !== undefined && column.show !== shown) continue;
      const links = allRows(table).map((row) => linkedRows(book, table, column, row));
      column.show = undefined;
      writeTable(book, table);
      setCells(book, table.sheet, links.flatMap((l, i) => (l.length ? [{ row: i + 2, column: column.id, text: "", links: l }] : [])));
    }
  }
}

export function setColumnWidth(book: Workbook, sheet: number, id: number, width: number) {
  const table = readTable(book, sheet)!;
  const column = columnById(table, id)!;
  column.width = Math.round(width);
  writeTable(book, table);
  book.setColumnsWidth(sheet, column.at, column.at, column.width);
}

/** Déplace une colonne d'une place parmi celles de la vue. */
export function moveColumn(book: Workbook, sheet: number, id: number, by: -1 | 1, visible: number[]) {
  const table = readTable(book, sheet)!;
  const other = visible[visible.indexOf(id) + by];
  const [a, b] = [id, other].map((i) => table.columns.findIndex((c) => c.id === i));
  if (b < 0) return;
  [table.columns[a], table.columns[b]] = [table.columns[b], table.columns[a]];
  writeTable(book, table);
}

// --- Tables ----------------------------------------------------------------------------------------

const newView = (id: number, name: string, kind: View["kind"] = "table"): View => ({ id, name, kind, filters: [], sorts: [], group: null, hidden: [] });

export function addView(book: Workbook, sheet: number, name: string, from?: View, kind: View["kind"] = "table"): number {
  const table = readTable(book, sheet)!;
  const id = table.nextId++;
  table.views.push(from ? { ...(JSON.parse(JSON.stringify(from)) as View), id, name, kind } : newView(id, name, kind));
  writeTable(book, table);
  return id;
}

export function changeView(book: Workbook, sheet: number, id: number, change: Partial<View> | null) {
  const table = readTable(book, sheet)!;
  if (!change) table.views = table.views.filter((v) => v.id !== id);
  else Object.assign(table.views.find((v) => v.id === id)!, change);
  writeTable(book, table);
}

const taken = (book: Workbook) => book.getWorksheetsProperties().map((s) => s.name);

/** Crée une table dans une nouvelle feuille, et l'affiche. */
export function createTable(book: Workbook, name: string, columns: ColumnSettings[], rows: string[][] = []): number {
  const tables = readTables(book);
  const id = Math.max(0, ...tables.map((t) => t.id)) + 1;
  const free = freeName(name.replace(/[:*?/\\]/g, " ").slice(0, 28), taken(book));
  book.newSheet();
  const sheet = book.getWorksheetsProperties().length - 1;
  book.renameSheet(sheet, free);
  book.setUserInput(sheet, 1, 1, "1");
  book.addConditionalFormatting(sheet, "A1", writeRule({ id, nextId: 2, columns: [], views: [newView(1, "Toutes les lignes")] }));
  book.setColumnsHidden(sheet, 1, 1, true);
  book.setFrozenRowsCount(sheet, 1);
  // Assez large pour presque toutes les valeurs.
  const ids = columns.map((column, c) => {
    const lengths = rows.map((row) => row[c]?.length ?? 0).sort((a, b) => a - b);
    const long = Math.max(column.name.length + 3, lengths[Math.floor(lengths.length * 0.95)] ?? 0);
    return addColumn(book, sheet, { ...column, width: Math.max(150, Math.min(320, long * 8 + 30)) });
  });
  if (rows.length) setCells(book, sheet, rows.flatMap((row, r) => row.map((text, c) => ({ row: r + 2, column: ids[c], text }))));
  book.setSelectedSheet(sheet);
  return sheet;
}

const DEFAULT_COLUMNS: ColumnSettings[] = [
  { name: "Nom", type: "texte" },
  { name: "Date", type: "date" },
  { name: "Montant", type: "nombre", format: "#,##0.00" },
];
export const newTable = (book: Workbook) => createTable(book, "Table", DEFAULT_COLUMNS);

/** Crée une table avec les valeurs d'un tableau. */
export function tableFromRange(book: Workbook, sheet: number, range: Range, header: boolean, name: string): number {
  const { columns, values } = readRange(book, sheet, range, header);
  return createTable(book, name, columns, values);
}

export interface Source {
  columns: ColumnSettings[];
  values: string[][];
}

/** Colonnes d'un tableau, aux types devinés, et ses valeurs. */
export function readRange(book: Workbook, sheet: number, range: Range, header: boolean): Source {
  const first = range.r1 + (header ? 1 : 0);
  const rows = Array.from({ length: range.r2 - first + 1 }, (_, i) => first + i);
  const columns: ColumnSettings[] = [];
  const values: string[][] = rows.map(() => []);
  const links = new Map(book.getLinks(sheet).flatMap((l) => (l.type === "External" && canOpenUrl(l.target) ? [[`${l.row}:${l.column}`, l.target]] : [])));
  for (let c = range.c1; c <= range.c2; c++) {
    const title = header ? book.getFormattedCellValue(sheet, range.r1, c).trim() : "";
    const full = rows.filter((r) => book.getCellContent(sheet, r, c) !== "");
    const kinds = new Set(full.map((r) => book.getCellType(sheet, r, c)));
    const urls = rows.map((r) => links.get(`${r}:${c}`) ?? "");
    const shown = rows.map((r) => book.getFormattedCellValue(sheet, r, c));
    // « exemple.fr ↗ » : l'adresse complète est plus utile. Sinon elle va dans sa propre colonne.
    const swap = urls.every((url, i) => !url || isJustUrl(shown[i], url));
    const texts = swap ? shown.map((t, i) => urls[i] || t) : shown;
    const column: ColumnSettings = { name: freeName(title || `Colonne ${columns.length + 1}`, columns.map((k) => k.name)), type: "texte" };
    let cells = texts;
    if (full.length && kinds.size === 1 && kinds.has(CELL_NUMBER)) {
      const formats = full.map((r) => book.getCellStyle(sheet, r, c).style.num_fmt);
      const bare = formats[0].replace(/"[^"]*"|\[[^\]]*\]/g, "");
      if (/[dy]/i.test(bare) && !/h/i.test(bare)) {
        column.type = "date";
        cells = texts.map((t, i) => (t ? dateOf(book, sheet, rows[i], c) : ""));
      } else {
        column.type = "nombre";
        const format = formats.every((f) => f === formats[0]) && formats[0].includes("€") ? '#,##0.00" €"' : bare.includes("%") ? "0.00%" : /0\.0/.test(bare) ? "#,##0.00" : "general";
        column.format = format;
        cells = rows.map((r) => {
          const content = book.getCellContent(sheet, r, c);
          return content.startsWith("=") ? String(parseShown(book.getFormattedCellValue(sheet, r, c)) ?? "").replace(".", ",") : content;
        });
      }
    } else if (kinds.size === 1 && kinds.has(4)) column.type = "case";
    else if (kinds.size === 1 && kinds.has(CELL_TEXT)) {
      const different = new Set(texts.filter(Boolean));
      if (different.size <= 12 && full.length >= different.size * 3 && ![...different].some((t) => t.includes(",") || t.length > 30)) {
        column.type = "choix";
        column.options = [...different].sort(compareText);
      }
    }
    columns.push(column);
    cells.forEach((text, i) => values[i].push(text));
    if (!swap) {
      columns.push({ name: freeName(`${column.name} (lien)`, columns.map((k) => k.name)), type: "texte" });
      urls.forEach((url, i) => values[i].push(url));
    }
  }
  return { columns, values };
}

/** Date d'une cellule en jj/mm/aaaa, quel que soit son format. */
function dateOf(book: Workbook, sheet: number, row: number, column: number): string {
  const content = book.getCellContent(sheet, row, column);
  return parseDate(content.split(" ")[0]) ?? parseDate(book.getFormattedCellValue(sheet, row, column)) ?? book.getFormattedCellValue(sheet, row, column);
}

export function renameTable(book: Workbook, sheet: number, name: string) {
  const tables = readTables(book);
  const table = tables.find((t) => t.sheet === sheet)!;
  const others = taken(book).filter((_, i) => i !== sheet);
  const free = freeName(name, others);
  const formulas = readFormulas(tables);
  const old = { ...table };
  book.renameSheet(sheet, free);
  table.name = free;
  const known = new Set(book.getDefinedNameList().map((n) => n.name));
  for (const column of table.columns) {
    const before = formulaName(old, column);
    // Une copie n'a pas encore ses noms.
    if (!known.has(before)) book.newDefinedName(nameEntry(table, column));
    else if (before !== formulaName(table, column)) book.updateDefinedName(before, undefined, nameEntry(table, column));
  }
  for (const f of formulas) f.column.formula = printFormula(f.tokens);
  for (const t of tables) writeTable(book, t);
  refill(book);
}

export function duplicateTable(book: Workbook, sheet: number) {
  const id = Math.max(...readTables(book).map((t) => t.id)) + 1;
  const count = book.getWorksheetsProperties().length;
  const names = new Set(taken(book));
  book.duplicateSheet(sheet);
  const at = book.getWorksheetsProperties().findIndex((s) => !names.has(s.name));
  if (at < 0 || book.getWorksheetsProperties().length === count) return;
  // Noms propres à la copie, posés par le moteur : remplacés par les nôtres.
  for (const n of book.getDefinedNameList()) if (n.scope === at) book.deleteDefinedName(n.name, at);
  const copy = readTable(book, at)!;
  copy.id = id;
  writeTable(book, copy);
  renameTable(book, at, freeName(book.getWorksheetsProperties()[sheet].name, [...names]));
}

export function deleteTable(book: Workbook, sheet: number) {
  const table = readTable(book, sheet)!;
  // Les liens vers cette table deviennent des textes.
  for (const other of readTables(book)) {
    if (other.id === table.id) continue;
    for (const column of other.columns) {
      if (isLink(column) && column.target === table.id && !column.formula) updateColumn(book, other.sheet, column.id, { name: column.name, type: "texte" });
    }
  }
  for (const column of table.columns) book.deleteDefinedName(formulaName(table, column));
  book.deleteSheet(sheet);
  refill(book);
}

// --- Vues ---------------------------------------------------------------------------------------------

/** Valeur qui sert à trier et à comparer. */
function keyOf(book: Workbook, table: Table, column: Column, row: number): string | number | null {
  const text = cellText(book, table, column, row);
  if (column.type === "case") return isChecked(book, table, column, row) ? 1 : 0;
  if (!text) return null;
  if (column.type === "nombre" || column.type === "date" || book.getCellType(table.sheet, row, column.at) === CELL_NUMBER) {
    const content = book.getCellContent(table.sheet, row, column.at);
    const n = book.getCellType(table.sheet, row, column.at) === CELL_NUMBER ? parseShown(content.startsWith("=") || column.type === "date" ? text : content) : null;
    return n ?? text;
  }
  if (column.type === "choix" && column.options?.includes(text)) return column.options.indexOf(text);
  return text;
}

function compareKeys(a: string | number | null, b: string | number | null): number {
  if (typeof a === "number" && typeof b === "number") return a - b;
  return typeof a === "number" ? -1 : typeof b === "number" ? 1 : compareText(a!, b!);
}

const plain = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

function matches(book: Workbook, table: Table, { column: id, op, value }: Condition, row: number): boolean {
  const column = columnById(table, id);
  if (!column) return true;
  if (op === "coche" || op === "decoche") return isChecked(book, table, column, row) === (op === "coche");
  const text = cellText(book, table, column, row);
  if (op === "vide" || op === "rempli") return !text === (op === "vide");
  if (op === "contient" || op === "exclut") return plain(text).includes(plain(value.trim())) === (op === "contient");
  const numeric = column.type === "nombre" || column.type === "date";
  const wanted = column.type === "date" ? parseShown(parseDate(value) ?? "") : numeric ? parseNumber(value) : null;
  if (numeric && wanted !== null) {
    const n = keyOf(book, table, column, row);
    if (typeof n !== "number") return op === "nestpas";
    const d = Math.abs(n - wanted) < 1e-9 ? 0 : n - wanted;
    return { est: d === 0, nestpas: d !== 0, sup: d > 0, supegal: d >= 0, inf: d < 0, infegal: d <= 0 }[op];
  }
  const parts = column.type === "choixMultiples" ? splitChoices(text) : [text];
  const has = parts.some((p) => plain(p) === plain(value.trim()));
  return op === "nestpas" ? !has : op === "est" && has;
}

export interface RowGroup {
  /** Nom du groupe ; `null` sans regroupement. */
  label: string | null;
  rows: number[];
}

/** Lignes d'une vue, filtrées, triées et regroupées. */
export function viewRows(book: Workbook, table: Table, view: View, search = ""): RowGroup[] {
  let rows = allRows(table);
  for (const filter of view.filters) rows = rows.filter((row) => matches(book, table, filter, row));
  const wanted = plain(search.trim());
  if (wanted) rows = rows.filter((row) => table.columns.some((c) => c.type !== "case" && plain(cellText(book, table, c, row)).includes(wanted)));
  const sorts = view.sorts.flatMap(({ column: id, descending }) => {
    const column = columnById(table, id);
    return column ? [{ keys: new Map(rows.map((row) => [row, keyOf(book, table, column, row)])), sign: descending ? -1 : 1 }] : [];
  });
  if (sorts.length) {
    rows.sort((a, b) => {
      for (const { keys, sign } of sorts) {
        const [x, y] = [keys.get(a)!, keys.get(b)!];
        // Les cellules vides restent à la fin dans les deux sens.
        if (x === null || y === null) {
          if (x === y) continue;
          return x === null ? 1 : -1;
        }
        const order = compareKeys(x, y);
        if (order) return order * sign;
      }
      return a - b;
    });
  }
  const by = columnById(table, view.group);
  if (!by) return [{ label: null, rows }];
  const groups = new Map<string, { key: string | number | null; rows: number[] }>();
  for (const row of rows) {
    const key = keyOf(book, table, by, row);
    const label = by.type === "case" ? (key ? "Coché" : "Non coché") : cellText(book, table, by, row);
    if (!groups.has(label)) groups.set(label, { key, rows: [] });
    groups.get(label)!.rows.push(row);
  }
  return [...groups]
    .sort(([, a], [, b]) => (a.key === null ? 1 : b.key === null ? -1 : compareKeys(a.key, b.key)))
    .map(([label, g]) => ({ label: label || "(vide)", rows: g.rows }));
}

/** Total d'une colonne de nombres, écrit comme ses cellules. */
export function columnTotal(book: Workbook, table: Table, column: Column, rows: number[]): string {
  if (column.type !== "nombre") return "";
  let total = 0;
  let found = false;
  for (const row of rows) {
    const n = keyOf(book, table, column, row);
    if (typeof n === "number") (total += n), (found = true);
  }
  if (!found) return "";
  return formatNumber(total, column.format ?? "general");
}

/** Écrit un nombre avec les formats courants. */
export function formatNumber(n: number, format: string): string {
  const percent = format.includes("%");
  const digits = /0[.,](0+)/.exec(format)?.[1].length ?? 0;
  const text = (percent ? n * 100 : n).toLocaleString("fr-FR", { minimumFractionDigits: digits, maximumFractionDigits: digits || (/^general$/i.test(format) ? 6 : 0) });
  return text + (percent ? " %" : format.includes("€") ? " €" : "");
}

/** Lignes des autres tables qui mènent à celle-ci. */
export function linksTo(book: Workbook, table: Table, row: number) {
  return readTables(book).flatMap((other) =>
    other.columns
      .filter((c) => isLink(c) && !c.formula && c.target === table.id)
      .map((column) => ({ table: other, column, rows: allRows(other).filter((r) => linkedRows(book, other, column, r).includes(row)) })),
  );
}

/** Nom d'une ligne : sa première colonne de texte. */
export function rowTitle(book: Workbook, table: Table, row: number): string {
  const column = table.columns.find((c) => c.type === "texte") ?? table.columns[0];
  return (column && cellText(book, table, column, row)) || `Ligne ${row - 1}`;
}

/** Lignes proposées pour un lien. */
export function linkChoices(book: Workbook, column: Column): { row: number; label: string }[] {
  const target = readTables(book).find((t) => t.id === column.target);
  if (!target) return [];
  const show = shownColumn(target, column);
  return allRows(target).map((row) => ({ row, label: cellText(book, target, show, row) || `Ligne ${row - 1}` }));
}

/** Exécute une modification annulable d'un seul coup. */
export const change = (book: Workbook, action: () => void) => group(book, action);

/** Formule prête à enregistrer. */
export const cleanFormula = (text: string) => closeParentheses(`=${text.trim().replace(/^=/, "")}`).slice(1).trim();

export const formulaExample = (table: Table, column: Column) => `=SOMME(${formulaName(table, column)})`;
export { rangeName };
