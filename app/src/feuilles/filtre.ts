// Fenêtre du filtre d'une colonne : tri, condition, valeurs à montrer. Elle
// s'ouvre dans un menu, sous le bouton de la ligne de titres.

import { closeMenus } from "../commun/menus";
import { fold } from "../recherche";
import type { Workbook } from "../moteur";
import { CONDITIONS, columnTitle, filterValues, fromFilter, toFilter, type Condition, type Filter, type SheetFilter } from "../tri";

/** Au-delà, la liste demande de chercher : elle resterait lente et illisible. */
const MAX_SHOWN = 1000;

export function filterPanel(
  book: Workbook,
  sheet: number,
  filter: SheetFilter,
  column: number,
  events: { sort: (descending: boolean) => void; apply: (filter: Filter | null) => void },
): HTMLElement {
  const current = filter.columns.get(column);
  const known = current ? fromFilter(book, current) : { condition: "" as Condition, a: "", b: "" };
  const values = filterValues(book, sheet, filter, column);
  // Textes cochés, sans tenir compte des majuscules, comme le moteur.
  const checked = new Set<string>();
  const kept = current?.type === "Values" ? new Set(current.values.map((v) => v.toLowerCase())) : null;
  for (const v of values) {
    if (!kept || (v ? kept.has(v.toLowerCase()) : current?.type === "Values" && current.blanks)) checked.add(v);
  }

  const el = document.createElement("div");
  el.className = "filter-panel";
  el.innerHTML = `
    <strong class="filter-title"></strong>
    <div class="filter-sort"><button type="button" data-sort="up">Trier de A à Z</button><button type="button" data-sort="down">Trier de Z à A</button></div>
    <select aria-label="Condition"></select>
    <div class="filter-operands"><input type="text" aria-label="Valeur" /><input type="text" aria-label="Deuxième valeur" /></div>
    <div class="filter-values">
      <input type="text" class="filter-search" placeholder="Chercher une valeur" />
      <label class="filter-all"><input type="checkbox" /> <span>Tout</span></label>
      <div class="filter-list"></div>
      <small class="filter-more"></small>
    </div>
    <p class="filter-error" role="alert"></p>
    <div class="filter-buttons"><button type="button" data-do="clear">Effacer le filtre</button><button type="button" data-do="apply" class="primary">Appliquer</button></div>`;
  const q = <T extends HTMLElement>(s: string) => el.querySelector<T>(s)!;
  q(".filter-title").textContent = columnTitle(book, sheet, column, filter.range.r1);
  // Le menu garde le clavier dans la grille ; ici, il faut pouvoir écrire.
  el.addEventListener("mousedown", (e) => e.stopPropagation());

  const select = q<HTMLSelectElement>("select");
  for (const [value, label] of CONDITIONS) select.append(new Option(label, value));
  if (!known) select.append(new Option("Condition du fichier Excel", "file"));
  select.value = known ? known.condition : "file";
  const [a, b] = el.querySelectorAll<HTMLInputElement>(".filter-operands input");
  a.value = known?.a ?? "";
  b.value = known?.b ?? "";
  const search = q<HTMLInputElement>(".filter-search");
  const all = q<HTMLInputElement>(".filter-all input");
  const error = q(".filter-error");

  const matching = () => {
    const wanted = fold(search.value.trim());
    return wanted ? values.filter((v) => fold(v).includes(wanted)) : values;
  };
  const renderAll = () => {
    const list = matching();
    const n = list.filter((v) => checked.has(v)).length;
    all.checked = list.length > 0 && n === list.length;
    all.indeterminate = n > 0 && n < list.length;
  };
  const renderList = () => {
    const list = matching();
    q(".filter-list").replaceChildren(
      ...list.slice(0, MAX_SHOWN).map((v) => {
        const label = document.createElement("label");
        const box = document.createElement("input");
        box.type = "checkbox";
        box.checked = checked.has(v);
        box.addEventListener("change", () => {
          if (box.checked) checked.add(v);
          else checked.delete(v);
          renderAll();
        });
        const text = document.createElement("span");
        text.textContent = v || "(Vides)";
        label.append(box, text);
        return label;
      }),
    );
    const more = list.length - MAX_SHOWN;
    q(".filter-more").textContent = more > 0 ? `Et ${more} autres valeurs : cherchez pour les voir.` : list.length ? "" : "Aucune valeur trouvée.";
    renderAll();
  };
  const renderCondition = () => {
    const on = select.value !== "";
    q(".filter-operands").hidden = !on || select.value === "filled" || select.value === "file";
    b.hidden = select.value !== "between";
    q(".filter-values").hidden = on;
    error.textContent = "";
  };

  select.addEventListener("change", () => {
    renderCondition();
    if (!q(".filter-operands").hidden) a.focus();
  });
  // Une recherche montre ses résultats cochés : « Appliquer » ne garde qu'eux.
  search.addEventListener("input", () => {
    if (search.value.trim()) for (const v of matching()) checked.add(v);
    renderList();
  });
  all.addEventListener("change", () => {
    for (const v of matching()) {
      if (all.checked) checked.add(v);
      else checked.delete(v);
    }
    renderList();
  });

  const apply = () => {
    let next: Filter | null;
    if (select.value === "file") return closeMenus();
    if (select.value) {
      const made = toFilter(book, select.value as Condition, a.value, b.value);
      if (typeof made === "string") {
        error.textContent = made;
        a.focus();
        return;
      }
      next = made;
    } else {
      const shown = matching().filter((v) => checked.has(v));
      if (!shown.length) {
        error.textContent = "Cochez au moins une valeur.";
        return;
      }
      next = shown.length === values.length ? null : { type: "Values", values: shown.filter(Boolean), blanks: shown.includes("") };
    }
    closeMenus();
    events.apply(next);
  };
  el.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !(e.target instanceof HTMLButtonElement)) {
      e.preventDefault();
      apply();
    }
  });
  el.addEventListener("click", (e) => {
    const button = (e.target as HTMLElement).closest("button");
    if (!button) return;
    if (button.dataset.do === "apply") return apply();
    closeMenus();
    if (button.dataset.sort) events.sort(button.dataset.sort === "down");
    else events.apply(null);
  });
  q<HTMLButtonElement>('[data-do="clear"]').disabled = !current;
  renderCondition();
  renderList();
  return el;
}
