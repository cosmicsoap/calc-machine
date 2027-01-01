// Styles de cellules : une mise en forme qui porte un nom. Modifier le style
// change toutes les cellules qui l'ont. Ce sont les « Styles de cellules »
// d'Excel, tenus par le moteur.

import type { CellStyle, Range, Workbook } from "./moteur";

/** Ce qu'un style règle. Le reste de la cellule n'est pas touché. */
export type Includes = ReturnType<Workbook["getNamedStyleIncludes"]>;

export interface NamedLook {
  name: string;
  style: CellStyle;
  includes: Includes;
}

/** Nom qui retire le style d'une cellule. */
export const NO_STYLE = "normal";
/** Un style règle soit tout l'aspect d'une cellule, soit seulement ses nombres.
    Cela ne change plus ensuite : le moteur n'étend pas aux cellules ce que leur
    style ne réglait pas quand elles l'ont reçu. */
const LOOK: Includes = { number_format: false, font: true, fill: true, border: true, alignment: true, protection: false };
const NUMBERS: Includes = { number_format: true, font: false, fill: false, border: false, alignment: false, protection: false };
const onlyNumbers = (i: Includes) => i.number_format && !i.font && !i.fill && !i.border && !i.alignment;

/** Noms qu'Excel écrit en anglais dans ses fichiers. */
const FRENCH: Record<string, string> = {
  Good: "Satisfaisant",
  Bad: "Insatisfaisant",
  Neutral: "Neutre",
  Calculation: "Calcul",
  "Check Cell": "Cellule de contrôle",
  "Explanatory Text": "Texte explicatif",
  Input: "Saisie",
  "Linked Cell": "Cellule liée",
  Output: "Résultat",
  "Warning Text": "Avertissement",
  Title: "Titre (Excel)",
  "Heading 1": "Titre 1",
  "Heading 2": "Titre 2",
  "Heading 3": "Titre 3",
  "Heading 4": "Titre 4",
  Comma: "Milliers",
  "Comma [0]": "Milliers, sans décimale",
  Currency: "Monétaire",
  "Currency [0]": "Monétaire, sans décimale",
  Percent: "Pourcentage",
};
export const styleLabel = (name: string) => FRENCH[name] ?? name.replace(/^(\d+)% - Accent(\d)$/, "Accent $2, $1 %");

const plain = (book: Workbook): CellStyle => book.getNamedStyle(book.getNamedStyleList().find((n) => n.toLowerCase() === NO_STYLE) ?? NO_STYLE);

/** Styles proposés d'office. Écrits dans le classeur au premier emploi. */
const PRESETS: [string, (base: CellStyle) => Partial<CellStyle>, Includes][] = [
  ["Titre", ({ font }) => ({ font: { ...font, b: true, sz: 18 } }), LOOK],
  ["En-tête", ({ font }) => ({ font: { ...font, b: true }, fill: { color: "#dde3ee" } }), LOOK],
  ["Total", ({ font }) => ({ font: { ...font, b: true }, border: { top: { style: "thin", color: "#17181a" } } as CellStyle["border"] }), LOOK],
  ["Note", ({ font }) => ({ font: { ...font, i: true, color: "#6b7280" } }), LOOK],
  ["Montant", () => ({ num_fmt: '#,##0.00" €"' }), NUMBERS],
  ["Date", () => ({ num_fmt: "dd/mm/yyyy" }), NUMBERS],
];

const sameName = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

const inBook = (book: Workbook) => book.getNamedStyleList().filter((n) => !sameName(n, NO_STYLE));

/** Les styles proposés d'office, puis ceux du classeur. */
export function readStyles(book: Workbook): NamedLook[] {
  const own = inBook(book);
  const base = plain(book);
  return [
    ...PRESETS.map(([name, change, includes]): NamedLook => {
      const at = own.findIndex((n) => sameName(n, name));
      if (at < 0) return { name, style: { ...base, ...change(base) }, includes };
      const [found] = own.splice(at, 1);
      return { name: found, style: book.getNamedStyle(found), includes: book.getNamedStyleIncludes(found) };
    }),
    ...own.map((name) => ({ name, style: book.getNamedStyle(name), includes: book.getNamedStyleIncludes(name) })),
  ];
}

/** Style de la cellule active, vide si elle n'en a pas. Le moteur ne le donne
    que dans une copie : elle se limite ici à cette cellule. */
export function styleAt(book: Workbook, row: number, column: number): string {
  const { row: r, column: c, range } = book.getSelectedView();
  book.setSelectedCell(row, column);
  const name = [...book.copyToClipboard().data.values()][0]?.get(column)?.named_style ?? "";
  book.setSelectedCell(r, c);
  book.setSelectedRange(...range);
  return sameName(name, NO_STYLE) ? "" : name;
}

/** Cellules choisies dont le style règle l'aspect et pas les nombres. Une cellule
    n'a qu'un style : « Montant » donné à la colonne ne doit pas faire perdre le
    sien à la ligne « Total ». */
function lookCells(book: Workbook, except: string): [number, number, string][] {
  const keeps = new Map<string, boolean>();
  const keep = (name: string) => {
    if (!keeps.has(name)) keeps.set(name, !sameName(name, NO_STYLE) && !sameName(name, except) && !book.getNamedStyleIncludes(name).number_format);
    return keeps.get(name)!;
  };
  return [...book.copyToClipboard().data].flatMap(([row, cells]) =>
    [...cells].flatMap(([column, { named_style }]): [number, number, string][] => (named_style && keep(named_style) ? [[row, column, named_style]] : [])),
  );
}

const has = (book: Workbook, name: string) => book.getNamedStyleList().some((n) => sameName(n, name));

/** Donne ce style à la sélection : cellules, lignes ou colonnes entières. */
export function applyStyle(book: Workbook, look: NamedLook | null) {
  if (!look) return book.onApplyNamedStyle(book.getNamedStyleList().find((n) => sameName(n, NO_STYLE)) ?? NO_STYLE);
  if (!has(book, look.name)) book.createNamedStyle(look.name, look.style, look.includes);
  const kept = onlyNumbers(look.includes) ? lookCells(book, look.name) : [];
  book.onApplyNamedStyle(look.name);
  if (!kept.length) return;
  const { row, column, range } = book.getSelectedView();
  for (const [r, c, name] of kept) {
    book.setSelectedCell(r, c);
    book.onApplyNamedStyle(name);
  }
  book.setSelectedCell(row, column);
  book.setSelectedRange(...range);
}

/** Crée un style, ou en remplace un partout où il est employé. */
export function saveStyle(book: Workbook, look: NamedLook, old = "") {
  if (old && has(book, old)) book.updateNamedStyle(old, look.name, look.style, look.includes);
  else book.createNamedStyle(look.name, look.style, look.includes);
}

/** Un style proposé d'office n'est dans le classeur qu'une fois employé. */
export const canDelete = (book: Workbook, name: string) => has(book, name);

/** Les cellules gardent leur mise en forme. */
export const deleteStyle = (book: Workbook, name: string) => book.deleteNamedStyle(name);

/** La mise en forme d'une cellule, prête à devenir un style. */
export function styleFrom(book: Workbook, sheet: number, { r1, c1 }: Pick<Range, "r1" | "c1">): Omit<NamedLook, "name"> {
  const { style } = book.getCellStyle(sheet, r1, c1);
  return {
    style: { ...style, quote_prefix: false },
    includes: { ...LOOK, number_format: style.num_fmt !== "general" },
  };
}

export const styleProblem = (book: Workbook, name: string, old = "") =>
  !name
    ? "Donnez un nom à ce style."
    : !sameName(name, old) && (sameName(name, NO_STYLE) || readStyles(book).some((s) => sameName(s.name, name)))
      ? `Un style s'appelle déjà « ${name} ».`
      : "";
