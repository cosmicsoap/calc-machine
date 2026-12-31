// Fenêtres des noms de cellules : la liste, puis un nom.

import { ICONS } from "../commun/icons";
import { parseSource, sourceName } from "../listes";
import type { Range, Workbook } from "../moteur";
import { nameProblem, readNames, targetText, tidyName, type CellName } from "../noms";

type Ask = (title: string, body: HTMLElement[], buttons: [string, string][]) => Promise<string>;
type Target = { sheet: number; range: Range };

export async function askNames(ask: Ask, book: Workbook): Promise<{ action: "add" } | { action: "edit" | "delete"; name: CellName } | null> {
  const names = readNames(book);
  let answer: { action: "edit" | "delete"; name: CellName } | null = null;
  const list = document.createElement("ul");
  list.className = "color-rules";
  for (const name of names) {
    const line = document.createElement("li");
    const text = document.createElement("div");
    text.className = "color-rule-text";
    text.append(Object.assign(document.createElement("span"), { textContent: name.name }), Object.assign(document.createElement("small"), { textContent: targetText(book, name) }));
    line.append(text);
    for (const [action, icon, title] of [["edit", ICONS.pencil, "Modifier le nom"], ["delete", ICONS.close, "Supprimer le nom"]] as const) {
      if (action === "edit" && !name.target) continue;
      const b = Object.assign(document.createElement("button"), { className: "round", value: action, title, innerHTML: icon });
      b.ariaLabel = title;
      b.addEventListener("click", () => (answer = { action, name }));
      line.append(b);
    }
    list.append(line);
  }
  const hint = document.createElement("p");
  hint.textContent = names.length
    ? "Une formule qui cite un nom supprimé affiche une erreur."
    : "Un nom remplace l'adresse d'une cellule dans les formules : =B2*taux se lit mieux que =B2*F1. Sélectionnez des cellules, puis donnez-leur un nom.";
  if (names.length) hint.className = "form-hint";
  const chosen = await ask("Noms des cellules", names.length ? [list, hint] : [hint], [["", "Fermer"], ["add", "Nommer la sélection…"]]);
  return chosen === "add" ? { action: "add" } : chosen ? answer : null;
}

export async function askCellName(ask: Ask, book: Workbook, sheet: number, target: Target, old?: CellName): Promise<{ name: string; target: Target } | null> {
  const form = document.createElement("div");
  form.className = "list-form";
  form.innerHTML = `
    <label><span>Nom</span><input type="text" id="cell-name" maxlength="80" autocomplete="off" spellcheck="false" /></label>
    <label><span>Cellules</span><input type="text" id="cell-name-range" autocomplete="off" spellcheck="false" /></label>
    <p class="form-error" role="alert" hidden></p>`;
  const [name, cells] = form.querySelectorAll("input");
  const error = form.querySelector<HTMLElement>(".form-error")!;
  name.value = old?.name ?? "";
  cells.value = sourceName(book, sheet, target);
  for (;;) {
    const answer = ask(old ? "Modifier le nom" : "Nommer des cellules", [form], [["", "Annuler"], ["ok", old ? "Modifier" : "Ajouter"]]);
    name.focus();
    name.select();
    if ((await answer) !== "ok") return null;
    const tidy = tidyName(name.value);
    const found = parseSource(book, sheet, cells.value);
    const problem = nameProblem(book, tidy, old?.name) || (found ? "" : `« ${cells.value} » ne désigne pas des cellules. Exemple : B2:B20.`);
    if (!problem) return { name: tidy, target: found! };
    error.hidden = false;
    error.textContent = problem;
  }
}
