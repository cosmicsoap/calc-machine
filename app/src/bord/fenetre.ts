// Fenêtre d'un bloc : ce qu'il résume, comment, et un aperçu.

import {
  BLOCKS,
  FUNCTIONS,
  SHARES,
  blockTitle,
  reader,
  readSource,
  type Block,
  type BlockKind,
  type Data,
  type Field,
  type Measure,
  type Period,
  type Reader,
  type Source,
  type SourceColumn,
} from "../analyse";
import { CHART_TYPES, dataRanges, type ChartType } from "../graphiques";
import { parseSource, sourceName } from "../listes";
import type { Range, Workbook } from "../moteur";
import { readTables } from "../tables";
import type { Ask } from "../tables/fenetres";
import { element } from "../tables/saisie";
import { renderContent } from "./contenu";

export interface Cells {
  sheet: number;
  range: Range;
}
export interface Chosen {
  block: Block;
  cells?: Cells;
}

const PERIODS: Record<Period, string> = { jour: "par jour", mois: "par mois", trimestre: "par trimestre", annee: "par année" };
const CELLS = "cells";
const MAX_VALUES = 3;

const sourceKey = (source: Source | undefined) => (!source ? "" : "data" in source ? CELLS : `${source.table}${source.view ? `:${source.view}` : ""}`);

/** Colonnes qu'une fonction sait résumer. */
const suited = (fn: Measure["fn"], columns: SourceColumn[]) =>
  fn === "distinct" ? columns : columns.filter((c) => c.type === "nombre" || (c.type === "date" && (fn === "min" || fn === "max")));

/** Réglages de départ : une colonne qui revient souvent, et un nombre. */
function guess(data: Data, block: Block): Pick<Block, "rows" | "column" | "values"> {
  const repeats = (c: SourceColumn) => {
    const texts = data.read(c.key).map((v) => v.text).filter(Boolean);
    return texts.length > 1 && new Set(texts).size <= texts.length * 0.7;
  };
  const row =
    data.columns.find((c) => c.type === "choix") ??
    data.columns.find((c) => c.type === "texte" && repeats(c)) ??
    data.columns.find((c) => c.type === "date") ??
    data.columns.find((c) => c.type !== "nombre");
  const number = data.columns.find((c) => c.type === "nombre" && c.format !== "general") ?? data.columns.find((c) => c.type === "nombre");
  return {
    rows: row && block.kind !== "chiffre" ? [{ key: row.key, ...(row.type === "date" ? { by: "mois" as const } : {}) }] : [],
    column: undefined,
    values: [number ? { fn: "somme", key: number.key } : { fn: "nombre" }],
  };
}

/** Crée ou modifie un bloc. `cells` : tableau d'une feuille à résumer. */
export async function askBlock(ask: Ask, book: Workbook, start: Block, sheet: number, cells?: Cells): Promise<Chosen | null> {
  if (start.kind === "texte") return askText(ask, start);
  const existing = !!start.id;
  const block: Block = { ...start, rows: [...start.rows], values: start.values.map((v) => ({ ...v })) };
  const tables = readTables(book);
  const form = element("div", "list-form tv-form tb-form");
  form.innerHTML = `
    <div class="tb-pair">
      <label><span>À résumer</span><select id="block-source"></select></label>
      <label><span>Présentation</span><select id="block-kind"></select></label>
    </div>
    <label id="block-cells-line"><span>Cellules</span><input type="text" id="block-cells" autocomplete="off" spellcheck="false" placeholder="Feuille1!A1:D50" /></label>
    <div data-for="croise graphique" class="tb-pair">
      <label><span id="block-row-label">Lignes</span><span class="tb-field" id="block-row"></span></label>
      <label><span id="block-column-label">Colonnes</span><span class="tb-field" id="block-column"></span></label>
    </div>
    <div data-for="croise graphique chiffre" class="tb-block">
      <span class="tb-label">Calculs</span>
      <div id="block-values"></div>
      <button type="button" class="small" id="block-add">Ajouter un calcul</button>
    </div>
    <div class="tb-pair" data-for="croise">
      <label><span>Détailler chaque ligne par</span><span class="tb-field" id="block-row2"></span></label>
      <label><span>Montrer</span><select id="block-share"></select></label>
    </div>
    <div class="tb-pair">
      <label data-for="graphique"><span>Type de graphique</span><select id="block-chart"></select></label>
      <label data-for="liste"><span>Nombre de lignes montrées</span><input type="number" id="block-limit" min="1" max="200" /></label>
      <label><span>Titre</span><input type="text" id="block-title" maxlength="200" autocomplete="off" /></label>
    </div>
    <label class="inline" data-for="croise graphique"><input type="checkbox" id="block-biggest" /> Les plus grandes valeurs d'abord</label>
    <p class="tv-error" role="status"></p>
    <div class="tb-preview" aria-label="Aperçu"></div>`;
  const get = <T extends HTMLElement>(id: string) => form.querySelector<T>(`#${id}`)!;
  const source = get<HTMLSelectElement>("block-source");
  const kind = get<HTMLSelectElement>("block-kind");
  const range = get<HTMLInputElement>("block-cells");
  const chart = get<HTMLSelectElement>("block-chart");
  const share = get<HTMLSelectElement>("block-share");
  const limit = get<HTMLInputElement>("block-limit");
  const title = get<HTMLInputElement>("block-title");
  const biggest = get<HTMLInputElement>("block-biggest");
  const error = form.querySelector<HTMLElement>(".tv-error")!;
  const preview = form.querySelector<HTMLElement>(".tb-preview")!;
  const options = (record: Record<string, string>) => Object.entries(record).map(([value, label]) => new Option(label, value));

  source.append(
    ...tables.flatMap((t) => t.views.map((v, i) => new Option(i ? `${t.name} · ${v.name}` : t.name, i ? `${t.id}:${v.id}` : String(t.id)))),
    new Option("Cellules d'une feuille", CELLS),
  );
  const { texte: _, ...kinds } = BLOCKS;
  kind.append(...options(kinds));
  chart.append(...options(CHART_TYPES).filter((o) => o.value !== "points"));
  share.append(...options(SHARES));
  kind.value = block.kind;
  chart.value = block.chart;
  share.value = block.share;
  limit.value = String(block.limit);
  title.value = block.title;
  biggest.checked = block.biggest;
  const known = block.source && "data" in block.source ? dataRanges(book, block.source.data) : null;
  const first = cells ?? (known && { sheet: known.sheet, range: known.ranges[0] });
  range.value = first ? sourceName(book, sheet, first) : "";
  source.value = cells || !tables.length ? CELLS : sourceKey(block.source) || String(tables[0].id);
  // La vue ou la table choisie n'existe plus.
  if (source.selectedIndex < 0) source.value = tables.length ? String(tables[0].id) : CELLS;

  let data: Data | null = null;
  let read: Reader = reader(book);
  let found: Cells | undefined;
  /** Lit la source. Les réglages qui n'y ont plus de sens sont devinés. */
  const load = (keep: boolean) => {
    data = null;
    found = undefined;
    error.textContent = "";
    if (source.value === CELLS) {
      const at = parseSource(book, sheet, range.value);
      if (!at) {
        error.textContent = range.value.trim() ? "Ces cellules sont introuvables. Exemple : A1:D50, ou Ventes!A1:D50 pour une autre feuille." : "Indiquez les cellules à résumer, titres compris.";
        return;
      }
      found = { sheet: at.sheet, range: at.range };
      block.source = undefined;
    } else {
      const [table, view] = source.value.split(":").map(Number);
      block.source = { table, ...(view ? { view } : {}) };
    }
    try {
      const loaded = readSource(book, block.source, found);
      data = loaded;
      read = () => loaded;
    } catch (problem) {
      error.textContent = String(problem instanceof Error ? problem.message : problem);
      return;
    }
    const has = (key?: string) => data!.columns.some((c) => c.key === key);
    const fields = [...block.rows, ...(block.column ? [block.column] : [])];
    if (!keep || fields.some((f) => !has(f.key)) || block.values.some((v) => v.fn !== "nombre" && !has(v.key))) Object.assign(block, guess(data, block));
  };

  /** Liste de colonnes, avec la période pour une date. */
  const fieldSelect = (value: Field | undefined, empty: string, change: (field: Field | undefined) => void) => {
    const select = element("select");
    select.append(...(empty ? [new Option(empty, "")] : []), ...data!.columns.map((c) => new Option(c.name, c.key)));
    select.value = value?.key ?? "";
    const parts: HTMLElement[] = [select];
    const isDate = data!.columns.find((c) => c.key === value?.key)?.type === "date";
    const by = element("select", "op");
    if (isDate) {
      by.ariaLabel = "Regrouper les dates";
      by.append(...options(PERIODS));
      by.value = value!.by ?? "mois";
      parts.push(by);
    }
    const send = () => {
      const column = data!.columns.find((c) => c.key === select.value);
      change(column && { key: column.key, ...(column.type === "date" ? { by: (by.value || "mois") as Period } : {}) });
      fill();
    };
    for (const el of parts) el.addEventListener("change", send);
    return parts;
  };

  const measureLine = (measure: Measure, at: number) => {
    const line = element("div", "tv-condition");
    const fn = element("select");
    fn.ariaLabel = "Calcul";
    fn.append(...options(FUNCTIONS).filter((o) => o.value === "nombre" || suited(o.value as Measure["fn"], data!.columns).length));
    fn.value = measure.fn;
    const column = element("select");
    column.ariaLabel = "Colonne à calculer";
    const columns = suited(measure.fn, data!.columns);
    column.append(...columns.map((c) => new Option(c.name, c.key)));
    column.value = measure.key ?? "";
    column.hidden = measure.fn === "nombre";
    fn.addEventListener("change", () => {
      measure.fn = fn.value as Measure["fn"];
      const fit = suited(measure.fn, data!.columns);
      if (measure.fn === "nombre") delete measure.key;
      else if (!fit.some((c) => c.key === measure.key)) measure.key = fit[0].key;
      fill();
    });
    column.addEventListener("change", () => {
      measure.key = column.value;
      fill();
    });
    line.append(fn, column);
    if (block.values.length > 1) {
      const remove = element("button", "round", "×");
      remove.type = "button";
      remove.title = "Retirer ce calcul";
      remove.addEventListener("click", () => {
        block.values.splice(at, 1);
        fill();
      });
      line.append(remove);
    }
    return line;
  };

  const show = () => {
    form.querySelectorAll<HTMLElement>("[data-for]").forEach((el) => (el.hidden = !el.dataset.for!.split(" ").includes(block.kind)));
    get("block-cells-line").hidden = source.value !== CELLS;
    title.placeholder = data ? blockTitle(book, { ...block, title: "", source: block.source ?? { data: 0 } }, read) : "";
    preview.replaceChildren(...(data ? [renderContent(book, block, read)] : []));
  };

  function fill() {
    if (data) {
      get("block-row-label").textContent = block.kind === "graphique" ? "Catégories" : "Lignes";
      get("block-column-label").textContent = block.kind === "graphique" ? "Une couleur par" : "Colonnes";
      get("block-row").replaceChildren(...fieldSelect(block.rows[0], "Aucune", (f) => (block.rows = f ? [f, ...block.rows.slice(1)] : [])));
      get("block-row2").replaceChildren(...fieldSelect(block.rows[1], "Aucun détail", (f) => (block.rows = f && block.rows[0] ? [block.rows[0], f] : block.rows.slice(0, 1))));
      get("block-column").replaceChildren(...fieldSelect(block.column, "Aucune", (f) => (block.column = f)));
      get("block-values").replaceChildren(...block.values.map(measureLine));
      get("block-add").hidden = block.values.length >= MAX_VALUES;
    }
    show();
  }

  get("block-add").addEventListener("click", () => {
    block.values.push({ fn: "nombre" });
    fill();
  });
  source.addEventListener("change", () => {
    // Une liste ne montre que des tables.
    if (source.value === CELLS && block.kind === "liste") kind.value = block.kind = "croise";
    load(false);
    fill();
  });
  range.addEventListener("change", () => {
    load(true);
    fill();
  });
  kind.addEventListener("change", () => {
    const before = block.kind;
    block.kind = kind.value as BlockKind;
    if (block.kind === "liste" && source.value === CELLS) {
      if (tables.length) source.value = String(tables[0].id);
      else {
        error.textContent = "Une liste de lignes montre une table, et ce classeur n'en a pas encore.";
        kind.value = block.kind = before;
        return;
      }
    }
    if (block.kind === "graphique") block.rows = block.rows.slice(0, 1);
    if (block.kind === "chiffre") Object.assign(block, { rows: [], column: undefined });
    if (block.kind !== "croise") block.share = "";
    share.value = block.share;
    load(!["chiffre", "liste"].includes(before));
    fill();
  });
  chart.addEventListener("change", () => ((block.chart = chart.value as ChartType), show()));
  share.addEventListener("change", () => ((block.share = share.value as Block["share"]), show()));
  biggest.addEventListener("change", () => ((block.biggest = biggest.checked), show()));
  limit.addEventListener("input", () => ((block.limit = Math.max(1, Math.min(200, Number(limit.value) || 10))), show()));

  if (block.kind === "liste" && source.value === CELLS) block.kind = "croise";
  kind.value = block.kind;
  load(existing);
  fill();

  for (;;) {
    const answer = await ask(existing ? "Modifier le bloc" : BLOCKS[start.kind], [form], [
      ["", "Annuler"],
      ["ok", existing ? "Modifier" : "Ajouter"],
    ]);
    if (answer !== "ok") return null;
    // Des cellules tapées juste avant de valider.
    if (source.value === CELLS) {
      load(true);
      fill();
    }
    block.title = title.value.trim();
    // Un graphique a au moins des catégories.
    if (data && (block.kind !== "graphique" || block.rows.length)) return { block, cells: found };
    await ask("Bloc à compléter", error.textContent || "Choisissez une colonne pour les catégories.", [["", "OK"]]);
  }
}

async function askText(ask: Ask, start: Block): Promise<Chosen | null> {
  const form = element("div", "list-form tv-form");
  form.innerHTML = `
    <label><span>Titre</span><input type="text" id="block-title" maxlength="200" autocomplete="off" /></label>
    <label><span>Texte</span><textarea id="block-text"></textarea></label>`;
  const title = form.querySelector<HTMLInputElement>("#block-title")!;
  const text = form.querySelector<HTMLTextAreaElement>("#block-text")!;
  title.value = start.title;
  text.value = start.text;
  const answer = await ask(start.id ? "Modifier le texte" : "Texte", [form], [
    ["", "Annuler"],
    ["ok", start.id ? "Modifier" : "Ajouter"],
  ]);
  if (answer !== "ok" || !(title.value.trim() || text.value.trim())) return null;
  return { block: { ...start, title: title.value.trim(), text: text.value.trim() } };
}
