// Couleurs automatiques : la mise en forme conditionnelle du moteur, qui la lit
// et l'écrit dans les fichiers Excel. Nos règles sont des formules, pour pouvoir
// colorer toute une ligne selon une de ses colonnes ; elles sont relues d'après
// leur forme. Les règles sans effet de l'application (listes, graphiques,
// tables…) contiennent un texte « cm. » et n'apparaissent pas ici.

import type { CfRule, CfRuleInput, Dxf } from "@ironcalc/wasm";
import { LAST_ROW, columnName, parseRange, rangeName, type Range, type Workbook } from "./moteur";
import { parseDate, parseNumber } from "./tables";

/** Conditions proposées. `values` : nombre de valeurs à écrire. */
export const CONDITIONS = {
  egal: { label: "est", values: 1 },
  different: { label: "n'est pas", values: 1 },
  contient: { label: "contient", values: 1 },
  sans: { label: "ne contient pas", values: 1 },
  vide: { label: "est vide", values: 0 },
  rempli: { label: "est remplie", values: 0 },
  plus: { label: "est plus grand que", values: 1 },
  moins: { label: "est plus petit que", values: 1 },
  entre: { label: "est entre", values: 2 },
  passee: { label: "est une date passée", values: 0 },
  aujourdhui: { label: "est la date d'aujourd'hui", values: 0 },
  bientot: { label: "est une date des prochains jours", values: 1 },
  ancienne: { label: "est une date de plus de … jours", values: 1 },
  apres: { label: "est une date après le", values: 1 },
  avant: { label: "est une date avant le", values: 1 },
  doublon: { label: "est en double", values: 0 },
  formule: { label: "suit une formule", values: 1 },
} as const;
export type Condition = keyof typeof CONDITIONS;

export interface Look {
  fill: string;
  ink: string;
  bold: boolean;
  strike: boolean;
}

export type Effect =
  | { kind: "style"; column: number | null; when: Condition; values: string[]; look: Look }
  | { kind: "echelle"; colors: string[] }
  | { kind: "barres"; color: string }
  /** Règle d'Excel que l'application affiche sans savoir la modifier. */
  | { kind: "autre"; label: string };

export interface ColorRule {
  /** Place de la règle dans la feuille. */
  index: number;
  ranges: Range[];
  effect: Effect;
}

// --- Formules ---------------------------------------------------------------------------------------

const quote = (text: string) => `"${text.replace(/"/g, '""')}"`;
const days = (text: string) => /^\s*(\d{1,4})\s*$/.exec(text)?.[1] ?? null;

/** Valeur écrite dans la fenêtre, pour une formule. `null` si elle ne convient pas. */
function literal(text: string, when: Condition): string | null {
  const t = text.trim();
  if (!t) return null;
  if (when === "bientot" || when === "ancienne") return days(t);
  const date = parseDate(t);
  const [d, m, y] = date ? date.split("/").map(Number) : [];
  const asDate = date ? `DATE(${y};${m};${d})` : null;
  if (when === "avant" || when === "apres") return asDate;
  const n = /\d/.test(t) && /^[-+\d\s\u00a0\u202f,.%€$]+$/.test(t) ? parseNumber(t) : null;
  const asNumber = n === null ? null : String(n).replace(".", ",");
  if (when === "plus" || when === "moins" || when === "entre") return asDate ?? asNumber;
  if (when === "contient" || when === "sans") return quote(t);
  return asDate ?? asNumber ?? quote(t);
}

/** Texte à montrer pour une valeur lue dans une formule. */
function shown(value: string): string {
  const date = /^DATE\((\d+);(\d+);(\d+)\)$/.exec(value);
  if (date) return `${date[3].padStart(2, "0")}/${date[2].padStart(2, "0")}/${date[1]}`;
  return /^".*"$/s.test(value) ? value.slice(1, -1).replace(/""/g, '"') : value;
}

/** Formule d'une condition. `r` : cellule regardée, `row` : la ligne de la plage. */
const FORMULAS: Record<Exclude<Condition, "formule" | "doublon">, (r: string, v: string[], row: string) => string> = {
  egal: (r, [a]) => `${r}=${a}`,
  different: (r, [a]) => `ET(${r}<>"";${r}<>${a})`,
  contient: (r, [a]) => `ESTNUM(CHERCHE(${a};${r}))`,
  sans: (r, [a]) => `ET(${r}<>"";ESTERREUR(CHERCHE(${a};${r})))`,
  // Une ligne entièrement vide n'est pas encore remplie : elle reste blanche.
  vide: (r, _, row) => `ET(${r}="";NBVAL(${row})>0)`,
  rempli: (r) => `${r}<>""`,
  plus: (r, [a]) => `ET(ESTNUM(${r});${r}>${a})`,
  moins: (r, [a]) => `ET(ESTNUM(${r});${r}<${a})`,
  entre: (r, [a, b]) => `ET(ESTNUM(${r});${r}>=${a};${r}<=${b})`,
  passee: (r) => `ET(ESTNUM(${r});${r}<AUJOURDHUI())`,
  aujourdhui: (r) => `ET(ESTNUM(${r});ENT(${r})=AUJOURDHUI())`,
  bientot: (r, [a]) => `ET(ESTNUM(${r});${r}>=AUJOURDHUI();${r}<=AUJOURDHUI()+${a})`,
  ancienne: (r, [a]) => `ET(ESTNUM(${r});${r}<AUJOURDHUI()-${a})`,
  // Écrites autrement que « plus » et « moins », pour être relues comme des dates.
  avant: (r, [a]) => `ET(ESTNUM(${r});${r}<${a};${r}<>0)`,
  apres: (r, [a]) => `ET(ESTNUM(${r});${r}>=${a}+1)`,
};

const VALUE = String.raw`(?:"(?:[^"]|"")*"|-?\d+(?:,\d+)?|DATE\(\d+;\d+;\d+\))`;
const CELL = String.raw`(?<fixed>\$?)(?<column>[A-Z]{1,3})\d+`;
const PATTERNS = (Object.keys(FORMULAS) as (keyof typeof FORMULAS)[]).map((when) => {
  const plain = FORMULAS[when]("\u0001", ["\u0002", "\u0003"], "\u0004").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  let first = true;
  const source = plain.replace(/\u0001/g, () => (first ? ((first = false), CELL) : String.raw`\k<fixed>\k<column>\d+`)).replace(/[\u0002\u0003]/g, (c) => `(?<${c === "\u0002" ? "a" : "b"}>${VALUE})`).replace(/\u0004/g, String.raw`[$A-Z\d:]+`);
  return { when, pattern: new RegExp(`^=${source}$`) };
});

const NUMBER_OPERATORS: Record<string, Condition> = { Equal: "egal", NotEqual: "different", GreaterThan: "plus", LessThan: "moins", Between: "entre" };
const TEXT_OPERATORS: Record<string, Condition> = { Contains: "contient", DoesNotContain: "sans", Equals: "egal" };

const LABELS: Partial<Record<CfRule["type"], string>> = {
  IconSet: "Icônes selon la valeur",
  IconRating: "Note avec des icônes",
  TimePeriod: "Période de dates",
  AboveAverage: "Au-dessus de la moyenne",
  BelowAverage: "En dessous de la moyenne",
  Top10: "Plus grandes valeurs",
  Bottom10: "Plus petites valeurs",
  UniqueValues: "Valeurs uniques",
  Errors: "Erreurs",
  NoErrors: "Cellules sans erreur",
};

function readEffect(book: Workbook, sheet: number, index: number, rule: CfRule): Effect {
  const color = (c: Parameters<Workbook["resolveColor"]>[0]) => (c ? book.resolveColor(c) : "");
  if (rule.type === "ColorScale") return { kind: "echelle", colors: rule.thresholds.map((t) => color(t.color)) };
  if (rule.type === "DataBar") return { kind: "barres", color: color(rule.positive_color) };
  const dxf = book.getDxfForConditionalFormatting(sheet, index) ?? {};
  const look: Look = { fill: color(dxf.fill?.color), ink: color(dxf.font?.color), bold: !!dxf.font?.b, strike: !!dxf.font?.strike };
  const style = (when: Condition, values: string[] = [], column: number | null = null): Effect => ({ kind: "style", when, values, column, look });
  if (rule.type === "Formula") {
    for (const { when, pattern } of PATTERNS) {
      const m = pattern.exec(rule.formula)?.groups;
      if (m) return style(when, [m.a, m.b].filter((v) => v !== undefined).map(shown), m.fixed ? parseRange(`${m.column}1`)!.c1 : null);
    }
    return style("formule", [rule.formula]);
  }
  const bare = (text: string) => shown(text.replace(/^=/, ""));
  if (rule.type === "CellIs" && NUMBER_OPERATORS[rule.operator]) {
    const values = [rule.formula, ...(rule.formula2 ? [rule.formula2] : [])].map(bare);
    // Une limite calculée ne se modifie qu'en formule.
    if (values.every((v) => literal(v, NUMBER_OPERATORS[rule.operator]) !== null && !/^[A-Z$]+\d+$/.test(v))) return style(NUMBER_OPERATORS[rule.operator], values);
  }
  if (rule.type === "Text" && TEXT_OPERATORS[rule.operator]) return style(TEXT_OPERATORS[rule.operator], [bare(rule.value)]);
  if (rule.type === "DuplicateValues") return style("doublon");
  if (rule.type === "Blanks") return style("vide");
  if (rule.type === "NotBlanks") return style("rempli");
  return { kind: "autre", label: LABELS[rule.type] ?? "Règle d'Excel" };
}

// --- Lecture et écriture ------------------------------------------------------------------------------

const isOurs = (rule: CfRule) => rule.type === "Formula" && /"cm\.\w+"/.test(rule.formula);

/** Règles d'une feuille, la plus récente d'abord : c'est elle qui l'emporte. */
export const readColors = (book: Workbook, sheet: number): ColorRule[] =>
  book.getConditionalFormattingList(sheet).flatMap(({ index, range, cf_rule }) =>
    isOurs(cf_rule) ? [] : [{ index, ranges: range.split(" ").flatMap((r) => parseRange(r) ?? []), effect: readEffect(book, sheet, index, cf_rule) }],
  );

const cell = (row: number, column: number) => `${columnName(column)}${row}`;

/** Règle du moteur, ou un message si une valeur ne convient pas. */
export function buildRule({ r1, c1, c2 }: Range, effect: Exclude<Effect, { kind: "autre" }>): CfRuleInput | string {
  if (effect.kind === "echelle") {
    const [low, middle, high] = effect.colors.length > 2 ? effect.colors : [effect.colors[0], "", effect.colors[1]];
    return {
      type: "ColorScale",
      thresholds: [{ cfvo: "Min", color: low }, ...(middle ? [{ cfvo: { Percentile: 50 }, color: middle }] : []), { cfvo: "Max", color: high }],
    };
  }
  if (effect.kind === "barres") return { type: "DataBar", min: null, max: null, positive_color: effect.color, negative_color: "#d9534f", is_gradient: false, show_value: true };
  const { look, when, values, column } = effect;
  const format: Dxf = {};
  if (look.fill) format.fill = { color: look.fill };
  if (look.ink || look.bold || look.strike) format.font = { ...(look.ink && { color: look.ink }), ...(look.bold && { b: true }), ...(look.strike && { strike: true }) };
  const input = (formula: string): CfRuleInput => ({ type: "Formula", formula, format, stop_if_true: false });
  if (when === "doublon") return { type: "DuplicateValues", format, stop_if_true: false };
  if (when === "formule") return values[0].trim() ? input(`=${values[0].trim().replace(/^=/, "")}`) : "Écrivez une formule, par exemple =$B2>$C2";
  const wanted = CONDITIONS[when].values;
  const found = values.slice(0, wanted).map((v) => literal(v, when));
  if (found.length < wanted || found.some((v) => v === null)) {
    if (when === "avant" || when === "apres") return "Écrivez une date, par exemple 31/12/2026.";
    if (when === "bientot" || when === "ancienne") return "Écrivez un nombre de jours.";
    return when === "plus" || when === "moins" || when === "entre" ? "Écrivez un nombre ou une date." : "Écrivez la valeur à chercher.";
  }
  const at = column === null ? cell(r1, c1) : `$${cell(r1, column)}`;
  return input(`=${FORMULAS[when](at, found as string[], `$${cell(r1, c1)}:$${cell(r1, c2)}`)}`);
}

/** Lignes gardées sous les données d'une colonne entière : une règle sur un
    million de lignes ralentirait chaque saisie. */
const SPARE_ROWS = 5000;

export function saveColor(book: Workbook, sheet: number, range: Range, rule: CfRuleInput, index?: number) {
  let { r2 } = range;
  if (r2 === LAST_ROW) {
    let used = range.r1;
    for (let c = range.c1; c <= Math.min(range.c2, range.c1 + 100); c++) used = Math.max(used, book.getRowsWithData(sheet, c).at(-1) ?? 0);
    r2 = Math.min(LAST_ROW, used + SPARE_ROWS);
  }
  const cells = rangeName({ ...range, r2 });
  if (index === undefined) book.addConditionalFormatting(sheet, cells, rule);
  else book.updateConditionalFormatting(sheet, index, cells, rule);
}

export const removeColor = (book: Workbook, sheet: number, index: number) => book.deleteConditionalFormatting(sheet, index);

// --- Suppression de lignes ou de colonnes ---------------------------------------------------------------

/** Décale les références sans $ d'une formule, hors des textes. */
export const shiftFormula = (formula: string, rows: number, columns: number) =>
  formula.replace(/"(?:[^"]|"")*"|(\$?)([A-Z]{1,3})(\$?)(\d+)(?![\d(\w])/g, (all, fixedColumn: string | undefined, column: string, fixedRow: string, row: string) => {
    if (fixedColumn === undefined || !column) return all;
    const c = parseRange(`${column}1`)?.c1;
    if (!c) return all;
    return `${fixedColumn}${columnName(Math.max(1, fixedColumn ? c : c + columns))}${fixedRow}${Math.max(1, fixedRow ? Number(row) : Number(row) + rows)}`;
  });

/** À appeler avant de supprimer des lignes ou des colonnes. Le moteur écrit les
    formules pour la première cellule : si elle part, la règle ne marche plus. */
export function keepColors(book: Workbook, sheet: number, deleted: Range) {
  const rows = deleted.r2 < LAST_ROW || deleted.r1 > 1;
  // Les règles à retirer en dernier : une suppression décale les suivantes.
  const gone: number[] = [];
  for (const { index, range, cf_rule } of book.getConditionalFormattingList(sheet)) {
    if (isOurs(cf_rule)) continue;
    const ranges = range.split(" ").flatMap((r) => parseRange(r) ?? []);
    const left = ranges.flatMap((r) => {
      if (rows) {
        if (deleted.r1 > r.r1 || deleted.r2 < r.r1) return [r];
        return deleted.r2 >= r.r2 ? [] : [{ ...r, r1: deleted.r2 + 1 }];
      }
      if (deleted.c1 > r.c1 || deleted.c2 < r.c1) return [r];
      return deleted.c2 >= r.c2 ? [] : [{ ...r, c1: deleted.c2 + 1 }];
    });
    if (!left.length) {
      gone.push(index);
      continue;
    }
    if (cf_rule.type !== "Formula") continue;
    const watched = !rows && [...cf_rule.formula.matchAll(/\$([A-Z]{1,3})\d+/g)].some((m) => {
      const c = parseRange(`${m[1]}1`)?.c1 ?? 0;
      return c >= deleted.c1 && c <= deleted.c2;
    });
    if (watched) gone.push(index);
    else if (left.some((r, i) => r !== ranges[i])) {
      const formula = shiftFormula(cf_rule.formula, left[0].r1 - ranges[0].r1, left[0].c1 - ranges[0].c1);
      const format = book.getDxfForConditionalFormatting(sheet, index) ?? {};
      book.updateConditionalFormatting(sheet, index, left.map(rangeName).join(" "), { type: "Formula", formula, format, stop_if_true: cf_rule.stop_if_true });
    }
  }
  for (const index of gone.sort((a, b) => b - a)) book.deleteConditionalFormatting(sheet, index);
}

/** Une règle en quelques mots. */
export function describe({ effect }: Pick<ColorRule, "effect">, title: (column: number) => string): string {
  if (effect.kind === "autre") return effect.label;
  if (effect.kind === "echelle") return "Dégradé de couleurs selon la valeur";
  if (effect.kind === "barres") return "Barres selon la valeur";
  const { when, values, column } = effect;
  if (when === "formule") return `Formule ${values[0]}`;
  const what = column === null ? "La cellule" : title(column);
  if (when === "bientot") return `${what} est une date des ${values[0]} prochains jours`;
  if (when === "ancienne") return `${what} est une date de plus de ${values[0]} jours`;
  const quoted = values.map((v) => `« ${v} »`).join(" et ");
  return `${what} ${CONDITIONS[when].label}${quoted ? ` ${quoted}` : ""}`;
}
