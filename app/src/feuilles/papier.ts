// Impression là où le système n'imprime pas un PDF lui-même (Windows, Linux) :
// les pages de impression.ts deviennent des images SVG, une par feuille de
// papier, que la fenêtre imprime à la place de l'application.

import type { layOut } from "./impression";

type Layout = NonNullable<ReturnType<typeof layOut>>;
type Values = Record<string, never>;

const escape = (text: string) => text.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
const line = (points: number[][], close = "") =>
  points.map((p) => p.map((n, i) => (i % 2 ? n : `${i ? "L" : "M"}${n} `)).join("") + close).join("");

/** Une page, au format décrit dans crates/cm-pdf. */
export function pageToSvg({ largeur, hauteur, traces }: Layout["pages"][number], fonts: Layout["polices"]): string {
  const ends: string[] = [];
  const shapes = (traces as Values[]).map(({ t, x, y, l, h, c, a, d, e, g, o, k, s, p }) => {
    const seen = a === undefined ? "" : ` opacity="${a}"`;
    if (t === "m") return ends.push("</g>"), `<g transform="translate(${x} ${y}) scale(${k})">`;
    // Un cadre ne montre que ce qu'il contient, sans rien déplacer.
    if (t === "c") return ends.push("</svg>"), `<svg x="${x}" y="${y}" width="${Math.max(0, l)}" height="${Math.max(0, h)}" viewBox="${x} ${y} ${Math.max(0, l)} ${Math.max(0, h)}">`;
    if (t === "z") return ends.pop() ?? "";
    if (t === "r") return `<rect x="${x}" y="${y}" width="${l}" height="${h}" fill="${c}"${seen}/>`;
    if (t === "f") return `<path d="${line(d, "Z")}" fill="${c}"${seen}/>`;
    if (t === "l") return `<path d="${line(d)}" fill="none" stroke="${c}" stroke-width="${e}"${g ? ` stroke-dasharray="${g}"` : ""}${o ? ' stroke-linecap="round"' : ""}${seen}/>`;
    const font = fonts[p];
    return `<text x="${x}" y="${y}" fill="${c}"${seen} font-family="${escape(font.famille)}" font-weight="${font.graisse}" font-size="${e}"${font.italique ? ' font-style="italic"' : ""}>${escape(s)}</text>`;
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${largeur} ${hauteur}">${shapes.join("")}${ends.reverse().join("")}</svg>`;
}

/** Prépare les pages dans la fenêtre. Elles n'apparaissent que sur le papier. */
export function fillPaper({ pages, polices }: Layout) {
  let paper = document.getElementById("paper");
  if (!paper) {
    paper = Object.assign(document.createElement("div"), { id: "paper" });
    document.body.append(paper);
  }
  const [first] = pages;
  const size = (w: number, h: number) => `{ size: ${w}pt ${h}pt; margin: 0 }`;
  const style = document.createElement("style");
  // « tournee » : une page dans l'autre sens que la première.
  style.textContent = `@page ${size(first.largeur, first.hauteur)} @page tournee ${size(first.hauteur, first.largeur)}`;
  paper.replaceChildren(
    style,
    ...pages.map((page) => {
      const sheet = document.createElement("div");
      sheet.className = "paper-page";
      // Un point de moins : un arrondi ajouterait une page blanche.
      sheet.style.cssText = `width:${page.largeur}pt;height:${page.hauteur - 1}pt;${page.largeur === first.largeur ? "" : "page:tournee"}`;
      sheet.innerHTML = pageToSvg(page, polices);
      return sheet;
    }),
  );
}
