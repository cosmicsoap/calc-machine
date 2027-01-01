// Fenêtres des styles de cellules : la liste, puis un style.

import { ICONS } from "../commun/icons";
import { fontName, type CellStyle, type Workbook } from "../moteur";
import { canDelete, readStyles, styleLabel, styleProblem, type NamedLook } from "../styles";

type Ask = (title: string, body: HTMLElement[], buttons: [string, string][]) => Promise<string>;

/** Seules les couleurs écrites en clair : celles d'un thème Excel sont des numéros. */
const plainColor = (color: unknown) => (typeof color === "string" && /^#[0-9a-f]{6}$/i.test(color) ? color : "");

/** Aperçu d'un style sur un mot. */
export function lookOf({ style, includes }: Pick<NamedLook, "style" | "includes">): string {
  const { font } = style;
  const css: string[] = [];
  if (includes.font) {
    css.push(`font-family:"${fontName(font.name)}"`, `font-weight:${font.b ? 600 : 300}`);
    if (font.i) css.push("font-style:italic");
    const lines = [font.u && "underline", font.strike && "line-through"].filter(Boolean);
    if (lines.length) css.push(`text-decoration:${lines.join(" ")}`);
    if (plainColor(font.color)) css.push(`color:${plainColor(font.color)}`);
  }
  if (includes.fill && plainColor(style.fill.color)) {
    css.push(`background:${plainColor(style.fill.color)}`, "padding:2px 8px", "border-radius:3px");
    if (!includes.font || !plainColor(font.color)) css.push("color:#17181a");
  }
  if (includes.border && style.border.top) css.push("border-top:1px solid currentColor");
  return css.join(";");
}

export type StylesAnswer = { action: "add" } | { action: "edit" | "delete"; look: NamedLook } | null;

export async function askStyles(ask: Ask, book: Workbook): Promise<StylesAnswer> {
  let answer: StylesAnswer = null;
  const list = document.createElement("ul");
  list.className = "color-rules";
  for (const look of readStyles(book)) {
    const line = document.createElement("li");
    const text = document.createElement("div");
    text.className = "color-rule-text";
    const sample = Object.assign(document.createElement("span"), { textContent: styleLabel(look.name) });
    sample.style.cssText = `${lookOf(look)};justify-self:start`;
    text.append(sample);
    line.append(text);
    for (const [action, icon, title] of [["edit", ICONS.pencil, "Modifier le style"], ["delete", ICONS.close, "Supprimer le style"]] as const) {
      if (action === "delete" && !canDelete(book, look.name)) continue;
      const b = Object.assign(document.createElement("button"), { className: "round", value: action, title, innerHTML: icon });
      b.ariaLabel = title;
      b.addEventListener("click", () => (answer = { action, look }));
      line.append(b);
    }
    list.append(line);
  }
  const hint = Object.assign(document.createElement("p"), {
    className: "form-hint",
    textContent: "Modifier un style change toutes les cellules qui l'ont, dans toutes les feuilles.",
  });
  const chosen = await ask("Styles", [list, hint], [["", "Fermer"], ["add", "Nouveau style…"]]);
  return chosen === "add" ? { action: "add" } : chosen ? answer : null;
}

const ALIGNMENTS: [string, string][] = [
  ["general", "Automatique"],
  ["left", "À gauche"],
  ["center", "Centré"],
  ["right", "À droite"],
];

/** Crée ou modifie un style. `formats` : ceux du menu Format > Nombre. */
export async function askStyle(ask: Ask, book: Workbook, start: NamedLook, old: string, formats: [string, string][]): Promise<NamedLook | null> {
  const { style, includes } = start;
  // À la création, tout se choisit ; ensuite, seulement ce que le style règle.
  const rules = old ? includes : { number_format: true, font: true, fill: true, alignment: true };
  const form = document.createElement("div");
  form.className = "list-form style-form";
  const tick = (id: string, label: string) => `<label class="inline"><input type="checkbox" id="${id}" /> ${label}</label>`;
  form.innerHTML = `
    <label><span>Nom</span><input type="text" id="style-name" maxlength="60" autocomplete="off" spellcheck="false" /></label>
    <div class="style-row" data-rule="font">${tick("style-b", "Gras")}${tick("style-i", "Italique")}${tick("style-u", "Souligné")}</div>
    <div class="style-row">
      <label data-rule="font"><span>Taille</span><input type="number" id="style-size" min="6" max="96" /></label>
      <label data-rule="font"><span>Texte</span><input type="color" id="style-ink" /></label>
      <div class="style-fill" data-rule="fill">${tick("style-filled", "Fond")}<input type="color" id="style-fill" aria-label="Couleur de fond" /></div>
    </div>
    <label data-rule="number_format"><span>Nombres</span><select id="style-format"></select></label>
    <label data-rule="alignment"><span>Alignement</span><select id="style-align"></select></label>
    <div class="style-sample"><span></span></div>
    <p class="form-error" role="alert" hidden></p>`;
  for (const field of form.querySelectorAll<HTMLElement>("[data-rule]")) field.hidden = !rules[field.dataset.rule as keyof typeof rules];
  const get = <T extends HTMLElement = HTMLInputElement>(id: string) => form.querySelector<T>(`#style-${id}`)!;
  const [name, bold, italic, underline, size, ink, filled, fill] = ["name", "b", "i", "u", "size", "ink", "filled", "fill"].map((id) => get(id));
  const [format, align] = ["format", "align"].map((id) => get<HTMLSelectElement>(id));
  const error = form.querySelector<HTMLElement>(".form-error")!;
  const sample = form.querySelector<HTMLElement>(".style-sample span")!;

  name.value = start.name;
  bold.checked = !!style.font.b;
  italic.checked = !!style.font.i;
  underline.checked = !!style.font.u;
  size.value = String(style.font.sz);
  ink.value = plainColor(style.font.color) || "#17181a";
  filled.checked = includes.fill && !!style.fill.color;
  fill.value = plainColor(style.fill.color) || "#dde3ee";
  const known = formats.some(([, f]) => f === style.num_fmt);
  format.append(
    ...(old ? [] : [new Option("Celui de la cellule", "")]),
    ...(includes.number_format && !known ? [new Option("Format actuel", style.num_fmt)] : []),
    ...formats.map(([label, f]) => new Option(label, f)),
  );
  format.value = includes.number_format ? style.num_fmt : "";
  align.append(...ALIGNMENTS.map(([value, label]) => new Option(label, value)));
  align.value = style.alignment?.horizontal ?? "general";
  if (!align.value) align.value = "general";

  // Ce qu'on ne touche pas reste tel quel : une couleur de thème, par exemple,
  // ou la police d'un style qui ne règle que les nombres.
  const touched = new Set<HTMLElement>();
  const read = (): NamedLook => {
    const points = Number(size.value);
    return {
      name: name.value.trim().replace(/\s+/g, " "),
      style: {
        ...style,
        num_fmt: format.value || "general",
        font: {
          ...style.font,
          b: bold.checked,
          i: italic.checked,
          u: underline.checked,
          sz: points >= 6 && points <= 96 ? Math.round(points) : style.font.sz,
          color: touched.has(ink) ? ink.value : style.font.color,
        },
        fill: !filled.checked ? {} : touched.has(fill) || !style.fill.color ? { color: fill.value } : style.fill,
        alignment: { vertical: "bottom", wrap_text: false, ...style.alignment, horizontal: align.value as NonNullable<CellStyle["alignment"]>["horizontal"] },
      },
      includes: old ? includes : { ...includes, number_format: !!format.value },
    };
  };
  const show = () => {
    const look = read();
    sample.style.cssText = `${lookOf(look)};font-size:${Math.min(32, look.includes.font ? look.style.font.sz * 1.1 : 14)}px`;
    sample.textContent = look.name || "Exemple";
  };
  form.addEventListener("input", (e) => {
    touched.add(e.target as HTMLElement);
    if (e.target === fill) filled.checked = true;
    show();
  });
  show();
  for (;;) {
    const answer = ask(old ? `Modifier le style « ${styleLabel(old)} »` : "Nouveau style", [form], [["", "Annuler"], ["ok", old ? "Modifier partout" : "Créer"]]);
    name.focus();
    name.select();
    if ((await answer) !== "ok") return null;
    const look = read();
    const problem = styleProblem(book, look.name, old);
    if (!problem) return look;
    error.hidden = false;
    error.textContent = problem;
  }
}
