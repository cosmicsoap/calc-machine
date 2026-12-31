// Fenêtre d'une règle de saisie.

import { OPERATORS, RULE_TYPES, limitText, parseLimit, type EntryRule, type Operator, type RuleType } from "../regles";

type Ask = (title: string, body: HTMLElement[], buttons: [string, string][]) => Promise<string>;

/** Demande une règle. Renvoie « remove » pour la retirer, null si on annule. */
export async function askEntryRule(ask: Ask, cells: string, current: EntryRule | null, strict: boolean): Promise<{ rule: EntryRule; strict: boolean } | "remove" | null> {
  const form = document.createElement("div");
  form.className = "list-form rule-form";
  form.innerHTML = `
    <label><span>Les cellules attendent</span><select id="rule-type"></select></label>
    <div class="color-when">
      <label><span>Limite</span><select id="rule-operator"></select></label>
      <label><span>Valeur</span><input type="text" id="rule-a" autocomplete="off" /></label>
      <label><span>et</span><input type="text" id="rule-b" autocomplete="off" /></label>
    </div>
    <label><span>Message si la valeur ne convient pas (facultatif)</span><input type="text" id="rule-message" maxlength="200" autocomplete="off" /></label>
    <label><input type="checkbox" id="rule-strict" /> Refuser les autres valeurs, au lieu de seulement prévenir</label>
    <p class="form-error" role="alert" hidden></p>`;
  const get = <T extends HTMLElement>(id: string) => form.querySelector<T>(`#${id}`)!;
  const type = get<HTMLSelectElement>("rule-type");
  const operator = get<HTMLSelectElement>("rule-operator");
  const inputs = [get<HTMLInputElement>("rule-a"), get<HTMLInputElement>("rule-b")];
  const message = get<HTMLInputElement>("rule-message");
  const refuse = get<HTMLInputElement>("rule-strict");
  const error = form.querySelector<HTMLElement>(".form-error")!;
  type.append(...Object.entries(RULE_TYPES).map(([value, label]) => new Option(label, value)));
  operator.append(...Object.entries(OPERATORS).map(([value, { label }]) => new Option(label, value)));
  type.value = current?.type ?? "nombre";
  operator.value = current?.operator ?? "entre";
  inputs.forEach((input, i) => (input.value = current?.limits[i] === undefined ? "" : limitText(current.type, current.limits[i])));
  message.value = current?.message ?? "";
  refuse.checked = strict;
  const paint = () => {
    const { values } = OPERATORS[operator.value as Operator];
    inputs.forEach((input, i) => {
      input.closest("label")!.hidden = i >= values;
      input.placeholder = type.value === "date" ? (i ? "31/12/2027" : "01/01/2026") : i ? "100" : "0";
    });
  };
  paint();
  type.addEventListener("change", paint);
  operator.addEventListener("change", paint);
  for (;;) {
    const answer = ask(`Règle de saisie en ${cells}`, [form], [["", "Annuler"], ...(current ? [["remove", "Retirer la règle"] as [string, string]] : []), ["ok", current ? "Modifier" : "Ajouter"]]);
    type.focus();
    const chosen = await answer;
    if (chosen === "remove") return "remove";
    if (chosen !== "ok") return null;
    const kind = type.value as RuleType;
    const op = operator.value as Operator;
    const limits = inputs.slice(0, OPERATORS[op].values).map((i) => parseLimit(kind, i.value));
    if (limits.every((l): l is number => l !== null)) {
      // Deux limites données à l'envers.
      if (limits.length === 2) limits.sort((a, b) => a - b);
      return { rule: { kind: "regle", type: kind, operator: op, limits, message: message.value.trim() }, strict: refuse.checked };
    }
    error.hidden = false;
    error.textContent = kind === "date" ? "Écrivez une date, par exemple 31/12/2026." : "Écrivez un nombre.";
  }
}
