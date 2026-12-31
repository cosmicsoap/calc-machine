// Fenêtres des tables : colonne, filtres, tris, nom d'une vue.

import type { Workbook } from "../moteur";
import { COLUMN_TYPES, cleanFormula, cleanName, columnById, formulaName, formulaProblem, isLink, readTables, type Column, type ColumnSettings, type ColumnType, type Condition, type Operator, type Table, type View } from "../tables";
import { element } from "./saisie";

export type Ask = (title: string, body: string | HTMLElement[], buttons: [string, string][]) => Promise<string>;

export const FORMATS: [string, string][] = [
  ["general", "Automatique"],
  ["#,##0", "1 235"],
  ["#,##0.00", "1 234,50"],
  ['#,##0.00" €"', "1 234,50 €"],
  ["0.00%", "12,50 %"],
];

/** Colonnes de la table citées par une formule. Dans [Client].[Ville], la seconde
    est celle de l'autre table. */
const citedAlone = (formula = "") => [...formula.matchAll(/(\.\s*)?\[([^\]]+)\]/g)].flatMap((m) => (m[1] ? [] : [m[2].trim().toLowerCase()]));

/** Types possibles pour le résultat d'une formule. */
const RESULTS: ColumnType[] = ["texte", "nombre", "date", "case"];

/** Crée ou modifie une colonne. */
export async function askColumn(ask: Ask, book: Workbook, sheet: number, column: Column | null): Promise<ColumnSettings | null> {
  const tables = readTables(book);
  const table = tables.find((t) => t.sheet === sheet)!;
  const form = element("div", "list-form tv-form");
  form.innerHTML = `
    <label><span>Nom</span><input type="text" id="column-name" autocomplete="off" /></label>
    <label><span>Type</span><select id="column-type"></select></label>
    <label data-for="nombre"><span>Format</span><select id="column-format"></select></label>
    <label data-for="choix choixMultiples"><span>Choix, un par ligne</span><textarea id="column-options"></textarea></label>
    <label data-for="reference references"><span>Table liée</span><select id="column-target"></select></label>
    <label data-for="reference references"><span>Colonne montrée</span><select id="column-show"></select></label>
    <label class="inline" data-not="reference references choix choixMultiples fichiers"><input type="checkbox" id="column-calculated" /> Calculer cette colonne avec une formule</label>
    <div id="column-formula-block">
      <label><span>Formule, pour chaque ligne</span><textarea id="column-formula" spellcheck="false" placeholder="[Prix]*[Quantité]"></textarea></label>
      <div class="tv-insert" aria-label="Insérer une colonne"></div>
    </div>
    <p class="tv-error" role="status"></p>
    <p class="tv-note"></p>`;
  const get = <T extends HTMLElement>(id: string) => form.querySelector<T>(`#${id}`)!;
  const name = get<HTMLInputElement>("column-name");
  const type = get<HTMLSelectElement>("column-type");
  const format = get<HTMLSelectElement>("column-format");
  const options = get<HTMLTextAreaElement>("column-options");
  const target = get<HTMLSelectElement>("column-target");
  const show = get<HTMLSelectElement>("column-show");
  const calculated = get<HTMLInputElement>("column-calculated");
  const formula = get<HTMLTextAreaElement>("column-formula");
  const error = form.querySelector<HTMLElement>(".tv-error")!;

  name.value = column?.name ?? "";
  name.placeholder = `Colonne ${table.columns.length + 1}`;
  type.append(...Object.entries(COLUMN_TYPES).map(([value, label]) => new Option(label, value)));
  type.value = column?.type ?? "texte";
  const known = FORMATS.some(([f]) => f === column?.format);
  format.append(...FORMATS.map(([value, label]) => new Option(label, value)), ...(column?.format && !known ? [new Option(column.format, column.format)] : []));
  format.value = column?.format ?? "general";
  options.value = (column?.options ?? []).join("\n");
  target.append(...tables.map((t) => new Option(t.name, String(t.id))));
  target.value = String(column?.target ?? tables.find((t) => t !== table)?.id ?? table.id);
  calculated.checked = !!column?.formula;
  formula.value = column?.formula ?? "";

  const fillShow = () => {
    const t = tables.find((x) => String(x.id) === target.value)!;
    show.replaceChildren(...t.columns.filter((c) => !isLink(c) && !(type.value === "references" && (c.type === "date" || c.type === "case"))).map((c) => new Option(c.name, String(c.id))));
    const wanted = t.id === column?.target ? column.show : undefined;
    show.value = String(wanted ?? (t.columns.find((c) => c.type === "texte" && !c.formula) ?? t.columns[0])?.id ?? "");
  };
  fillShow();

  const read = (): ColumnSettings => {
    const kind = type.value as ColumnType;
    const settings: ColumnSettings = { name: name.value.trim() || name.placeholder, type: kind };
    if (kind === "nombre") settings.format = format.value;
    if (kind === "choix" || kind === "choixMultiples") {
      // La virgule sépare les choix multiples.
      settings.options = [...new Set(options.value.split("\n").map((v) => v.replace(/,/g, " ").replace(/\s+/g, " ").trim()).filter(Boolean))];
    }
    if (isLink(settings)) Object.assign(settings, { target: Number(target.value), show: Number(show.value) || undefined });
    if (calculated.checked && RESULTS.includes(kind)) settings.formula = cleanFormula(formula.value);
    return settings;
  };

  // Colonnes à insérer dans la formule d'un clic.
  const insert = form.querySelector<HTMLElement>(".tv-insert")!;
  const add = (text: string) => {
    formula.setRangeText(text, formula.selectionStart, formula.selectionEnd, "end");
    formula.focus();
    check();
  };
  for (const c of table.columns) {
    if (c.id === column?.id) continue;
    const linked = isLink(c) && !c.formula ? tables.find((t) => t.id === c.target) : undefined;
    for (const text of [`[${c.name}]`, ...(linked?.columns ?? []).slice(0, 6).map((f) => `[${c.name}].[${f.name}]`)]) {
      const button = element("button", "", text);
      button.type = "button";
      button.addEventListener("click", () => add(text));
      insert.append(button);
    }
  }

  const check = () => {
    const settings = read();
    let problem = "";
    if (calculated.checked && RESULTS.includes(settings.type)) {
      problem = settings.formula ? formulaProblem(tables, table, { ...settings, id: -1, at: 0, width: 0 }) : "";
      if (column && citedAlone(settings.formula).includes(column.name.toLowerCase())) problem = "Une colonne ne peut pas se citer elle-même.";
    }
    error.textContent = problem;
    return problem;
  };
  const update = () => {
    for (const el of form.querySelectorAll<HTMLElement>("[data-for]")) el.hidden = !el.dataset.for!.split(" ").includes(type.value);
    for (const el of form.querySelectorAll<HTMLElement>("[data-not]")) el.hidden = el.dataset.not!.split(" ").includes(type.value);
    get("column-formula-block").hidden = !calculated.checked || !RESULTS.includes(type.value as ColumnType);
    const label = name.value.trim() || name.placeholder;
    form.querySelector(".tv-note")!.textContent = `Dans une feuille, cette colonne s'écrit ${formulaName(table, { name: label } as Column)}.`;
    check();
  };
  target.addEventListener("change", fillShow);
  type.addEventListener("change", fillShow);
  form.addEventListener("input", update);
  form.addEventListener("change", update);
  update();

  for (;;) {
    const answer = ask(column ? `Colonne « ${column.name} »` : "Nouvelle colonne", [form], [
      ["", "Annuler"],
      ["ok", column ? "Modifier" : "Ajouter"],
    ]);
    name.focus();
    name.select();
    if ((await answer) !== "ok") return null;
    const settings = read();
    let problem = check();
    if (calculated.checked && RESULTS.includes(settings.type) && !settings.formula) problem = "Écrivez une formule, ou décochez le calcul.";
    if (table.columns.some((c) => c.id !== column?.id && cleanName(c.name).toLowerCase() === cleanName(settings.name).toLowerCase())) problem = `Une autre colonne s'appelle déjà « ${settings.name} ».`;
    if (!problem) return settings;
    await ask("Colonne à corriger", problem, [["", "OK"]]);
  }
}

const OPERATORS: Record<string, [Operator, string][]> = {
  text: [["contient", "contient"], ["exclut", "ne contient pas"], ["est", "est"], ["nestpas", "n'est pas"], ["rempli", "est rempli"], ["vide", "est vide"]],
  number: [["est", "="], ["nestpas", "≠"], ["sup", ">"], ["supegal", "≥"], ["inf", "<"], ["infegal", "≤"], ["rempli", "est rempli"], ["vide", "est vide"]],
  date: [["est", "est le"], ["infegal", "au plus tard le"], ["supegal", "à partir du"], ["inf", "avant le"], ["sup", "après le"], ["rempli", "est remplie"], ["vide", "est vide"]],
  choice: [["est", "est"], ["nestpas", "n'est pas"], ["rempli", "est rempli"], ["vide", "est vide"]],
  check: [["coche", "est cochée"], ["decoche", "n'est pas cochée"]],
};
const operatorsOf = ({ type }: Column) =>
  OPERATORS[type === "nombre" ? "number" : type === "date" ? "date" : type === "case" ? "check" : type === "choix" || type === "choixMultiples" ? "choice" : "text"];

const NO_VALUE: Operator[] = ["vide", "rempli", "coche", "decoche"];

/** Phrase d'un filtre, pour la bulle du bouton. */
export function filterText(table: Table, { column: id, op, value }: Condition): string {
  const column = columnById(table, id);
  if (!column) return "";
  const label = operatorsOf(column).find(([o]) => o === op)?.[1] ?? op;
  return `${column.name} ${label}${NO_VALUE.includes(op) ? "" : ` ${value}`}`;
}

function removeButton(row: HTMLElement) {
  const button = element("button", "round", "×");
  button.type = "button";
  button.title = "Retirer";
  button.addEventListener("click", () => row.remove());
  return button;
}

const columnSelect = (table: Table, value?: number) => {
  const select = element("select");
  select.ariaLabel = "Colonne";
  select.append(...table.columns.map((c) => new Option(c.name, String(c.id))));
  if (value !== undefined) select.value = String(value);
  return select;
};

/** Liste de réglages qu'on ajoute et qu'on retire. */
function rowsForm(add: string, make: () => HTMLElement, rows: HTMLElement[]) {
  const form = element("div", "list-form tv-form");
  const list = element("div", "tv-conditions");
  list.append(...rows);
  const button = element("button", "small", add);
  button.type = "button";
  button.addEventListener("click", () => list.append(make()));
  form.append(list, button);
  return { form, list };
}

export async function askFilters(ask: Ask, table: Table, view: View, start?: number): Promise<Condition[] | null> {
  const make = (c?: Condition) => {
    const row = element("div", "tv-condition");
    const column = columnSelect(table, c?.column ?? start);
    const op = element("select", "op");
    op.ariaLabel = "Condition";
    const value = element("input", "value");
    value.type = "text";
    value.ariaLabel = "Valeur";
    value.value = c?.value ?? "";
    const list = element("datalist");
    list.id = `tv-values-${Math.random().toString(36).slice(2)}`;
    value.setAttribute("list", list.id);
    const fill = (keep?: string) => {
      const chosen = columnById(table, Number(column.value))!;
      op.replaceChildren(...operatorsOf(chosen).map(([o, label]) => new Option(label, o)));
      if (keep) op.value = keep;
      if (!op.value) op.selectedIndex = 0;
      list.replaceChildren(...(chosen.options ?? []).map((o) => new Option(o)));
      value.placeholder = chosen.type === "date" ? "31/12/2026" : "";
      value.hidden = NO_VALUE.includes(op.value as Operator);
    };
    column.addEventListener("change", () => fill(op.value));
    op.addEventListener("change", () => (value.hidden = NO_VALUE.includes(op.value as Operator)));
    fill(c?.op);
    row.append(column, op, value, list, removeButton(row));
    return row;
  };
  const rows = view.filters.map(make);
  if (!rows.length || start !== undefined) rows.push(make());
  const { form, list } = rowsForm("Ajouter un filtre", () => make(), rows);
  const answer = ask("Filtrer les lignes", [form], [
    ["", "Annuler"],
    ...(view.filters.length ? [["none", "Tout montrer"] as [string, string]] : []),
    ["ok", "Filtrer"],
  ]);
  list.querySelector<HTMLInputElement>(".tv-condition:last-child .value:not([hidden])")?.focus();
  const chosen = await answer;
  if (chosen === "none") return [];
  if (chosen !== "ok") return null;
  return [...list.children].flatMap((row) => {
    const [column, op] = row.querySelectorAll("select");
    const value = row.querySelector("input")!.value.trim();
    // Une ligne laissée sans valeur ne filtre rien.
    return value || NO_VALUE.includes(op.value as Operator) ? [{ column: Number(column.value), op: op.value as Operator, value }] : [];
  });
}

export async function askSorts(ask: Ask, table: Table, view: View): Promise<View["sorts"] | null> {
  const make = (s?: View["sorts"][number]) => {
    const row = element("div", "tv-condition");
    const order = element("select");
    order.ariaLabel = "Ordre";
    order.append(new Option("croissant", ""), new Option("décroissant", "down"));
    order.value = s?.descending ? "down" : "";
    row.append(columnSelect(table, s?.column), order, removeButton(row));
    return row;
  };
  const { form, list } = rowsForm("Ajouter un tri", () => make(), view.sorts.length ? view.sorts.map(make) : [make()]);
  const answer = await ask("Trier les lignes", [form], [
    ["", "Annuler"],
    ...(view.sorts.length ? [["none", "Ne plus trier"] as [string, string]] : []),
    ["ok", "Trier"],
  ]);
  if (answer === "none") return [];
  if (answer !== "ok") return null;
  return [...list.children].map((row) => {
    const [column, order] = row.querySelectorAll("select");
    return { column: Number(column.value), descending: !!order.value };
  });
}

/** Demande un nom. `extra` : autres réglages montrés dessous. */
export async function askName(ask: Ask, title: string, value: string, button: string, extra: HTMLElement[] = []): Promise<string> {
  const form = element("div", "list-form");
  const label = element("label");
  const input = element("input");
  input.type = "text";
  input.value = value;
  label.append(element("span", "", "Nom"), input);
  form.append(label, ...extra);
  const answer = ask(title, [form], [
    ["", "Annuler"],
    ["ok", button],
  ]);
  input.select();
  return (await answer) === "ok" ? input.value.trim() : "";
}
