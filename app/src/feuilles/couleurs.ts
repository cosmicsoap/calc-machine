// Fenêtres des couleurs automatiques : les règles de la feuille, puis une règle.

import { ICONS } from "../commun/icons";
import { CONDITIONS, buildRule, describe, readColors, type ColorRule, type Condition, type Effect, type Look } from "../couleurs";
import { LAST_ROW, columnName, parseRange, rangeName, type Range, type Workbook } from "../moteur";
import { compareText, usedColumns } from "../tri";

type Ask = (title: string, body: HTMLElement[], buttons: [string, string][]) => Promise<string>;

/** Fonds clairs et encres foncées, lisibles ensemble. */
const LOOKS: [string, string, string][] = [
  ["Rouge", "#fbd9d6", "#8c1d18"],
  ["Orange", "#fde3c8", "#7a3e00"],
  ["Jaune", "#fff1b3", "#5c4500"],
  ["Vert", "#d4efd9", "#14532d"],
  ["Bleu", "#d6e5fb", "#153e75"],
  ["Violet", "#e6dcf8", "#4a2a84"],
  ["Gris", "#e8eaed", "#6b7280"],
  ["Sans couleur", "", ""],
];
const SCALES: [string, string[]][] = [
  ["Blanc à vert", ["#ffffff", "#7cc88b"]],
  ["Blanc à rouge", ["#ffffff", "#f0938b"]],
  ["Blanc à bleu", ["#ffffff", "#86b0ee"]],
  ["Rouge, jaune, vert", ["#f0938b", "#ffe699", "#7cc88b"]],
  ["Vert, jaune, rouge", ["#7cc88b", "#ffe699", "#f0938b"]],
];
const BARS = ["#8db4ec", "#8ecf9b", "#f3b27a", "#b9a3e6", "#b4bac2"];

const element = <K extends keyof HTMLElementTagNameMap>(tag: K, className = "", text = "") => {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text) el.textContent = text;
  return el;
};

/** Titre d'une colonne : le texte au-dessus de la plage, ou sa lettre. */
function columnTitle(book: Workbook, sheet: number, range: Range, column: number): string {
  const title = range.r1 > 1 ? book.getFormattedCellValue(sheet, range.r1 - 1, column).trim() : "";
  return title && title.length < 40 ? `${title} (${columnName(column)})` : `Colonne ${columnName(column)}`;
}

function swatch(effect: Effect): HTMLElement {
  const el = element("span", "color-swatch", effect.kind === "style" ? "Abc" : "");
  if (effect.kind === "style") {
    const { fill, ink, bold, strike } = effect.look;
    Object.assign(el.style, { background: fill || "#ffffff", color: ink || "#17181a", fontWeight: bold ? "600" : "", textDecoration: strike ? "line-through" : "" });
  } else if (effect.kind === "echelle") el.style.background = `linear-gradient(to right, ${effect.colors.join(", ")})`;
  else if (effect.kind === "barres") el.style.background = `linear-gradient(to right, ${effect.color} 60%, #ffffff 60%)`;
  return el;
}

export type RulesAnswer = { action: "add" } | { action: "edit" | "delete"; rule: ColorRule } | null;

/** Montre les règles de la feuille. */
export async function askRules(ask: Ask, book: Workbook, sheet: number): Promise<RulesAnswer> {
  const rules = readColors(book, sheet);
  let answer: RulesAnswer = null;
  const list = element("ul", "color-rules");
  for (const rule of rules) {
    const line = element("li");
    const text = element("div", "color-rule-text");
    text.append(element("span", "", describe(rule, (c) => columnTitle(book, sheet, rule.ranges[0], c))), element("small", "", rule.ranges.map(rangeName).join(", ")));
    const button = (icon: string, title: string, action: "edit" | "delete") => {
      const b = element("button", "round");
      b.value = action;
      b.title = b.ariaLabel = title;
      b.innerHTML = icon;
      b.addEventListener("click", () => (answer = { action, rule }));
      return b;
    };
    line.append(swatch(rule.effect), text);
    if (rule.effect.kind !== "autre") line.append(button(ICONS.pencil, "Modifier la règle", "edit"));
    line.append(button(ICONS.close, "Supprimer la règle", "delete"));
    list.append(line);
  }
  const body = rules.length
    ? [list, ...(rules.length > 1 ? [element("p", "form-hint", "Quand deux règles touchent la même cellule, celle du haut l'emporte.")] : [])]
    : [element("p", "", "Aucune règle dans cette feuille. Une règle colore les cellules selon ce qu'elles contiennent, par exemple les lignes « Refusé » en gris.")];
  const chosen = await ask("Couleurs automatiques", body, [["", "Fermer"], ["add", "Ajouter une règle…"]]);
  return chosen === "add" ? { action: "add" } : chosen ? answer : null;
}

export interface RuleAnswer {
  range: Range;
  effect: Exclude<Effect, { kind: "autre" }>;
}

/** Demande une règle. `start` : celle à modifier, ou un point de départ. */
export async function askRule(ask: Ask, book: Workbook, sheet: number, start: RuleAnswer, editing: boolean): Promise<RuleAnswer | null> {
  const form = element("div", "list-form color-form");
  form.innerHTML = `
    <label><span>Cellules à colorer</span><input type="text" id="color-range" autocomplete="off" spellcheck="false" /></label>
    <label><span>Selon</span><select id="color-column"></select></label>
    <div class="color-when">
      <label><span>Condition</span><select id="color-condition"></select></label>
      <label class="color-value"><span>Valeur</span><input type="text" id="color-value" autocomplete="off" /></label>
      <label class="color-value"><span>et</span><input type="text" id="color-value-2" autocomplete="off" /></label>
    </div>
    <datalist id="color-known"></datalist>
    <div class="color-looks" role="radiogroup" aria-label="Couleur"></div>
    <div class="color-marks">
      <label class="inline"><input type="checkbox" id="color-bold" /> Gras</label>
      <label class="inline"><input type="checkbox" id="color-strike" /> Barré</label>
    </div>
    <p class="form-error" role="alert" hidden></p>`;
  const get = <T extends HTMLElement>(id: string) => form.querySelector<T>(`#${id}`)!;
  const cells = get<HTMLInputElement>("color-range");
  const column = get<HTMLSelectElement>("color-column");
  const condition = get<HTMLSelectElement>("color-condition");
  const inputs = [get<HTMLInputElement>("color-value"), get<HTMLInputElement>("color-value-2")];
  // Sur Mac, les suggestions s'ouvrent dès que le champ est actif et cachent les
  // couleurs : elles attendent qu'on y écrive ou qu'on y clique.
  for (const type of ["keydown", "mousedown"]) inputs[0].addEventListener(type, () => inputs[0].setAttribute("list", "color-known"));
  inputs[0].addEventListener("blur", () => inputs[0].removeAttribute("list"));
  const looks = form.querySelector<HTMLElement>(".color-looks")!;
  const error = form.querySelector<HTMLElement>(".form-error")!;
  const { effect } = start;
  const style = effect.kind === "style" ? effect : null;
  cells.value = rangeName(start.range);
  let look: Look = style?.look ?? { fill: LOOKS[0][1], ink: LOOKS[0][2], bold: false, strike: false };
  let colors = effect.kind === "echelle" ? effect.colors : SCALES[0][1];
  let bar = effect.kind === "barres" ? effect.color : BARS[0];
  get<HTMLInputElement>("color-bold").checked = look.bold;
  get<HTMLInputElement>("color-strike").checked = look.strike;
  inputs.forEach((input, i) => (input.value = style?.values[i] ?? ""));

  const option = (value: string, label: string) => new Option(label, value);
  const range = () => {
    const found = parseRange(cells.value.trim());
    if (found) return found;
    const whole = /^\$?([a-z]{1,3}):\$?([a-z]{1,3})$/i.exec(cells.value.trim());
    return whole && parseRange(`${whole[1]}1:${whole[2]}${LAST_ROW}`);
  };
  /** Une colonne regardée colore toute la ligne. */
  const fillColumns = (chosen: string) => {
    const r = range() ?? start.range;
    const used = usedColumns(book, sheet).filter((c) => (c >= r.c1 && c <= r.c2) || String(c) === chosen);
    if (chosen && !used.includes(Number(chosen))) used.push(Number(chosen));
    column.replaceChildren(option("", "Chaque cellule"), ...used.sort((a, b) => a - b).map((c) => option(String(c), `Toute la ligne, selon ${columnTitle(book, sheet, r, c)}`)));
    column.value = chosen;
  };
  const fillConditions = (chosen: string) => {
    const whole = column.value !== "";
    condition.replaceChildren(
      ...(Object.keys(CONDITIONS) as Condition[]).filter((w) => !whole || w !== "doublon").map((w) => option(w, CONDITIONS[w].label)),
      ...(whole ? [] : [option("echelle", "Dégradé selon la valeur"), option("barres", "Barres selon la valeur")]),
    );
    condition.value = chosen;
    if (!condition.value) condition.value = "egal";
  };
  const fillKnown = () => {
    const r = range();
    const c = column.value ? Number(column.value) : r?.c1;
    const known = new Set<string>();
    if (r && c) for (const row of book.getRowsWithData(sheet, c)) if (row >= r.r1 && row <= r.r2 && known.size < 60) known.add(book.getFormattedCellValue(sheet, row, c));
    form.querySelector("datalist")!.replaceChildren(...[...known].filter((t) => t && t.length < 60).sort(compareText).map((t) => new Option(t)));
  };
  const paint = () => {
    const when = condition.value;
    const count = when in CONDITIONS ? CONDITIONS[when as Condition].values : 0;
    inputs.forEach((input, i) => (input.closest("label")!.hidden = i >= count));
    inputs[0].closest("label")!.querySelector("span")!.textContent = when === "bientot" || when === "ancienne" ? "Nombre de jours" : when === "formule" ? "Formule, pour la première cellule" : when === "avant" || when === "apres" ? "Date" : "Valeur";
    inputs[0].placeholder = when === "formule" ? "=$B2>$C2" : when === "avant" || when === "apres" ? "31/12/2026" : "";
    form.querySelector<HTMLElement>(".color-marks")!.hidden = !(when in CONDITIONS);
    const choice = (label: string, sample: Effect, on: boolean, pick: () => void) => {
      const b = element("button", "color-look");
      b.type = "button";
      b.role = "radio";
      b.ariaChecked = String(on);
      b.title = b.ariaLabel = label;
      b.append(swatch(sample));
      b.addEventListener("click", () => {
        pick();
        paint();
      });
      return b;
    };
    if (when === "echelle") {
      const all = SCALES.some(([, s]) => s.join() === colors.join()) || effect.kind !== "echelle" ? SCALES : [...SCALES, ["Couleurs du fichier", effect.colors] as [string, string[]]];
      looks.replaceChildren(...all.map(([label, s]) => choice(label, { kind: "echelle", colors: s }, s.join() === colors.join(), () => (colors = s))));
    } else if (when === "barres") {
      const all = BARS.includes(bar) || effect.kind !== "barres" ? BARS : [...BARS, effect.color];
      looks.replaceChildren(...all.map((c) => choice("Couleur des barres", { kind: "barres", color: c }, c === bar, () => (bar = c))));
    } else {
      look = { ...look, bold: get<HTMLInputElement>("color-bold").checked, strike: get<HTMLInputElement>("color-strike").checked };
      const own = style && !LOOKS.some(([, f, i]) => f === style.look.fill && i === style.look.ink) ? [["Couleurs actuelles", style.look.fill, style.look.ink] as [string, string, string]] : [];
      looks.replaceChildren(
        ...[...LOOKS, ...own].map(([label, fill, ink]) => {
          const same = fill === look.fill && ink === look.ink;
          return choice(label, { kind: "style", column: null, when: "egal", values: [], look: { ...look, fill, ink } }, same, () => (look = { ...look, fill, ink }));
        }),
      );
    }
  };
  fillColumns(style?.column ? String(style.column) : "");
  fillConditions(effect.kind === "style" ? effect.when : effect.kind);
  fillKnown();
  paint();
  cells.addEventListener("change", () => {
    fillColumns(column.value);
    fillKnown();
  });
  column.addEventListener("change", () => {
    fillConditions(condition.value);
    fillKnown();
    paint();
  });
  for (const el of [condition, get("color-bold"), get("color-strike")]) el.addEventListener("change", paint);

  for (;;) {
    const answer = ask(editing ? "Modifier la règle" : "Nouvelle règle de couleur", [form], [["", "Annuler"], ["ok", editing ? "Modifier" : "Ajouter"]]);
    (inputs[0].closest("label")!.hidden ? condition : inputs[0]).focus();
    if ((await answer) !== "ok") return null;
    const r = range();
    const when = condition.value;
    const chosen: RuleAnswer["effect"] =
      when === "echelle" ? { kind: "echelle", colors } : when === "barres" ? { kind: "barres", color: bar } : { kind: "style", column: column.value ? Number(column.value) : null, when: when as Condition, values: inputs.map((i) => i.value), look };
    let problem = "";
    if (!r) problem = `« ${cells.value} » ne désigne pas des cellules. Exemple : A2:F200.`;
    else if (chosen.kind === "style" && !look.fill && !look.ink && !look.bold && !look.strike) problem = "Choisissez une couleur, Gras ou Barré.";
    else {
      const built = buildRule(r, chosen);
      if (typeof built === "string") problem = built;
    }
    if (!problem) return { range: r!, effect: chosen };
    error.hidden = false;
    error.textContent = problem;
  }
}
