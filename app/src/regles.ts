// Cases à cocher et règles de saisie. Rangées comme les listes déroulantes
// (listes.ts), avec un premier choix particulier : « cm:case », ou « cm:regle »
// suivi du type, de la comparaison, des deux limites et du message. Les limites
// sont des nombres écrits avec un point, ou le numéro du jour pour une date.
// crates/cm-io-xlsx/src/listes.rs les lit et les écrit dans les .xlsx.

import { parseDate, parseNumber } from "./tables";

export const RULE_TYPES = { nombre: "un nombre", entier: "un nombre entier", date: "une date", longueur: "un texte, selon sa longueur" } as const;
export type RuleType = keyof typeof RULE_TYPES;
export const OPERATORS = {
  tout: { label: "quelconque", values: 0 },
  entre: { label: "entre", values: 2 },
  hors: { label: "en dehors de", values: 2 },
  egal: { label: "égal à", values: 1 },
  different: { label: "différent de", values: 1 },
  plus: { label: "plus grand que", values: 1 },
  auMoins: { label: "au moins", values: 1 },
  moins: { label: "plus petit que", values: 1 },
  auPlus: { label: "au plus", values: 1 },
} as const;
export type Operator = keyof typeof OPERATORS;

export interface EntryRule {
  kind: "regle";
  type: RuleType;
  operator: Operator;
  limits: number[];
  /** Message montré à la place du nôtre. */
  message: string;
}
export type Check = { kind: "case" } | EntryRule;

export const CHECKBOX = ["cm:case"];

export function readCheck(values: string[]): Check | undefined {
  if (values[0] === "cm:case") return { kind: "case" };
  const [mark, type, operator, a, b, message] = values;
  if (mark !== "cm:regle" || !(type in RULE_TYPES) || !(operator in OPERATORS)) return undefined;
  return { kind: "regle", type: type as RuleType, operator: operator as Operator, limits: [a, b].slice(0, OPERATORS[operator as Operator].values).map(Number), message: message ?? "" };
}

export const writeCheck = ({ type, operator, limits, message }: EntryRule) => ["cm:regle", type, operator, String(limits[0] ?? ""), String(limits[1] ?? ""), message];

/** Nombre écrit au clavier, ou numéro du jour pour une date. */
export function parseLimit(type: RuleType, text: string): number | null {
  if (type !== "date") return parseNumber(text);
  const [d, m, y] = parseDate(text)?.split("/").map(Number) ?? [];
  return y ? Date.UTC(y, m - 1, d) / 864e5 + 25569 : null;
}

export function limitText(type: RuleType, value: number): string {
  if (type !== "date") return String(value).replace(".", ",");
  const day = new Date((value - 25569) * 864e5);
  return `${String(day.getUTCDate()).padStart(2, "0")}/${String(day.getUTCMonth() + 1).padStart(2, "0")}/${day.getUTCFullYear()}`;
}

const TESTS: Record<Operator, (v: number, a: number, b: number) => boolean> = {
  tout: () => true,
  entre: (v, a, b) => v >= a && v <= b,
  hors: (v, a, b) => v < a || v > b,
  egal: (v, a) => v === a,
  different: (v, a) => v !== a,
  plus: (v, a) => v > a,
  auMoins: (v, a) => v >= a,
  moins: (v, a) => v < a,
  auPlus: (v, a) => v <= a,
};

/** Ce qu'une cellule attend, pour le message d'une valeur refusée. */
export function expected({ type, operator, limits, message }: EntryRule): string {
  if (message) return message;
  const [a, b] = limits.map((v) => limitText(type, v));
  const range =
    operator === "tout" ? "" : operator === "entre" ? ` entre ${a} et ${b}` : operator === "hors" ? ` en dehors de ${a} à ${b}` : ` ${type === "date" && operator !== "different" ? DATE_WORDS[operator] : OPERATORS[operator].label} ${a}`;
  return type === "longueur" ? `Cette cellule attend un texte dont le nombre de caractères est${range || " quelconque"}.` : `Cette cellule attend ${RULE_TYPES[type]}${range}.`;
}
const DATE_WORDS: Partial<Record<Operator, string>> = { egal: "égale au", plus: "après le", auMoins: "à partir du", moins: "avant le", auPlus: "jusqu'au" };

const YES = /^(vrai|true|oui|x|1|✓)$/i;
const NO = /^(faux|false|non|0)$/i;
/** « oui », « x » ou « VRAI » dans une case à cocher. */
export const boxValue = (text: string) => (YES.test(text.trim()) ? "TRUE" : NO.test(text.trim()) ? "FALSE" : null);

/** Vrai si la valeur convient. Une formule n'est pas vérifiée. */
export function accepts(rule: EntryRule, text: string): boolean {
  if (!text.trim() || text.startsWith("=")) return true;
  const value = rule.type === "longueur" ? text.length : parseLimit(rule.type, text);
  if (value === null || (rule.type === "entier" && !Number.isInteger(value))) return false;
  return TESTS[rule.operator](value, rule.limits[0], rule.limits[1]);
}
