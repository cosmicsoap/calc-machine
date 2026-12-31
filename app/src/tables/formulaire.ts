// Vue en formulaire : une ligne à la fois, tous ses champs l'un sous l'autre.

import type { Workbook } from "../moteur";
import { isLink, parseDate, parseNumber, readTables, rowTitle, type Change, type Column, type Table } from "../tables";
import { element } from "./saisie";

type Value = Omit<Change, "row">;

/** Champ d'une colonne : `read` rend sa valeur, ou un message si elle ne convient pas. */
function fieldOf(book: Workbook, column: Column, id: string): { el: HTMLElement; read: () => Value | string } {
  const choices = (options: { value: string; label: string }[], many: boolean) => {
    if (!many) {
      const select = element("select");
      select.id = id;
      select.append(new Option("", ""), ...options.map((o) => new Option(o.label, o.value)));
      return { el: select, chosen: () => (select.value ? [select.value] : []) };
    }
    const box = element("div", "form-choices");
    for (const { value, label } of options) {
      const line = element("label", "inline");
      const check = Object.assign(element("input"), { type: "checkbox", value });
      line.append(check, label);
      box.append(line);
    }
    return { el: box, chosen: () => [...box.querySelectorAll("input:checked")].map((c) => (c as HTMLInputElement).value) };
  };
  if (isLink(column)) {
    const target = readTables(book).find((t) => t.id === column.target);
    const rows = Array.from({ length: target?.rows ?? 0 }, (_, i) => ({ value: String(i + 2), label: rowTitle(book, target!, i + 2) }));
    const { el, chosen } = choices(rows, column.type === "references");
    return { el, read: () => ({ column: column.id, text: "", links: chosen().map(Number) }) };
  }
  if (column.type === "choix" || column.type === "choixMultiples") {
    const { el, chosen } = choices((column.options ?? []).map((o) => ({ value: o, label: o })), column.type === "choixMultiples");
    return { el, read: () => ({ column: column.id, text: chosen().join(", ") }) };
  }
  if (column.type === "case") {
    const check = Object.assign(element("input"), { type: "checkbox", id });
    return { el: check, read: () => ({ column: column.id, text: check.checked ? "oui" : "" }) };
  }
  const input = Object.assign(element("input"), { type: column.type === "date" ? "date" : "text", id, autocomplete: "off" });
  if (column.type === "nombre") input.inputMode = "decimal";
  return {
    el: input,
    read: () => {
      const text = input.value.trim();
      if (column.type === "nombre" && text && parseNumber(text) === null) return `« ${text} » n'est pas un nombre.`;
      if (column.type === "date") return input.validity.badInput ? "Cette date n'est pas complète." : { column: column.id, text: parseDate(text) ?? "" };
      return { column: column.id, text };
    },
  };
}

/** Dessine le formulaire. `add` ajoute la ligne ; le formulaire se vide ensuite. */
export function drawForm(root: HTMLElement, book: Workbook, table: Table, columns: Column[], add: (values: Value[]) => void, added: boolean) {
  const form = element("form", "form-page");
  form.noValidate = true;
  form.append(element("h2", "", table.name), element("p", "form-hint", "Remplissez les champs, puis ajoutez la ligne. « Colonnes » choisit ceux qui sont montrés."));
  // Une formule se calcule, et un fichier se joint sur sa ligne.
  const fields = columns
    .filter((c) => !c.formula && c.type !== "fichiers")
    .map((column) => {
      const id = `form-${column.id}`;
      const field = fieldOf(book, column, id);
      const block = element("div", column.type === "case" ? "form-field check" : "form-field");
      const label = element("label", "", column.name);
      label.htmlFor = id;
      const problem = element("p", "form-error");
      problem.hidden = true;
      if (column.type === "case") block.append(field.el, label);
      else block.append(label, field.el, problem);
      return { ...field, block, problem };
    });
  const done = element("span", "form-done", added ? "Ligne ajoutée." : "");
  done.role = "status";
  const send = element("button", "primary", "Ajouter la ligne");
  const foot = element("div", "form-foot");
  foot.append(send, done);
  form.append(...fields.map((f) => f.block), foot);
  form.addEventListener("input", () => (done.textContent = ""));
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const values: Value[] = [];
    let wrong: HTMLElement | null = null;
    for (const { read, problem, el } of fields) {
      const value = read();
      problem.hidden = typeof value !== "string";
      if (typeof value === "string") {
        problem.textContent = value;
        wrong ??= el;
      } else values.push(value);
    }
    if (wrong) return wrong.focus();
    if (values.every((v) => !v.text && !v.links?.length)) {
      done.textContent = "Remplissez au moins un champ.";
      return;
    }
    add(values);
  });
  root.replaceChildren(form);
}
