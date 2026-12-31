// Liens des cellules : adresses de sites, de courriel, et cellules du classeur.
// Une adresse écrite seule devient un lien ; un lien peut aussi porter un autre
// texte, ou venir de la fonction LIEN_HYPERTEXTE.

import type { CellLink } from "@ironcalc/wasm";
import { parseSource, sourceName } from "./listes";
import type { Workbook } from "./moteur";

export type { CellLink };
export type Target = { url: string } | { location: string };

const SITE = /^(?:https?:\/\/)?[\p{L}\d-]+(?:\.[\p{L}\d-]+)*\.\p{L}{2,}(?::\d+)?(?:[/?#]\S*)?$/iu;
const MAIL = /^[^\s@:/]+@[^\s@:/]+\.[^\s@:/]+$/;
/** Les seules adresses que l'application transmet au système. */
const SAFE = /^(?:https?:\/\/\S+|mailto:\S+|tel:[\d+\s().-]+)$/i;

export const canOpenUrl = (url: string) => SAFE.test(url);

/** Adresse écrite telle quelle dans une cellule, à ouvrir. */
export function writtenUrl(text: string): string | null {
  const t = text.trim();
  if (/^(?:https?:\/\/|mailto:)/i.test(t)) return canOpenUrl(t) ? t : null;
  if (/^www\./i.test(t) && SITE.test(t)) return `https://${t}`;
  return MAIL.test(t) ? `mailto:${t}` : null;
}

/** Lit ce qu'on a écrit dans la fenêtre d'un lien. `null` si ce n'est ni une
    adresse, ni un endroit du classeur. */
export function parseTarget(book: Workbook, sheet: number, text: string): Target | null {
  const t = text.trim().replace(/^#/, "");
  if (!t) return null;
  const cells = parseSource(book, sheet, t);
  if (cells) {
    const { name } = book.getWorksheetsProperties()[cells.sheet];
    const plain = sourceName(book, cells.sheet, cells);
    return { location: `'${name.replace(/'/g, "''")}'!${plain}` };
  }
  if (book.getDefinedNameList().some((n) => !n.hidden && n.name.toLowerCase() === t.toLowerCase())) return { location: t };
  const written = writtenUrl(t);
  if (written) return { url: written };
  if (canOpenUrl(t)) return { url: t };
  return SITE.test(t) ? { url: `https://${t}` } : null;
}

/** Endroit du classeur visé par un lien. */
export function locate(book: Workbook, sheet: number, location: string) {
  const name = book.getDefinedNameList().find((n) => n.name.toLowerCase() === location.toLowerCase());
  return parseSource(book, sheet, (name?.formula ?? location).replace(/^=/, ""));
}

/** Ce que l'on montre d'un lien. */
export const linkText = (link: CellLink) => (link.type === "External" ? link.target.replace(/^mailto:/i, "") : link.location.replace(/^'([\p{L}_][\p{L}\d_]*)'!/u, "$1!"));

const domain = (url: string) => /^https?:\/\/(?:www\.)?([^/?#:]+)/i.exec(url)?.[1].toLowerCase() ?? "";

/** Vrai si le texte ne dit rien de plus que l'adresse, comme « exemple.fr ↗ ». */
export const isJustUrl = (text: string, url: string) => text === url || writtenUrl(text) !== null || (!!domain(url) && text.toLowerCase().includes(domain(url)) && text.length < domain(url).length + 8);
