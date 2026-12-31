// Fenêtre de création et de modification d'un graphique, avec un aperçu.

import { CHART_TYPES, chartData, type ChartSettings, type ChartType } from "../graphiques";
import { parseSource, sourceName } from "../listes";
import type { Workbook } from "../moteur";
import { drawChart } from "./trace-graphique";

type Ask = (title: string, body: string | HTMLElement[], buttons: [string, string][]) => Promise<string>;

const PREVIEW = { w: 440, h: 230 };

/** « A1:A9;C1:C9 », « Ventes!A1:C9 ». Toutes les plages sont dans une feuille. */
function parseData(book: Workbook, sheet: number, text: string): ChartSettings["data"] | null {
  const parts = text.split(";").filter((p) => p.trim());
  const first = parts[0] ? parseSource(book, sheet, parts[0]) : null;
  if (!first) return null;
  const others = parts.slice(1).map((p) => parseSource(book, p.includes("!") ? sheet : first.sheet, p));
  if (others.some((o) => !o || o.sheet !== first.sheet)) return null;
  return { sheet: first.sheet, ranges: [first.range, ...others.map((o) => o!.range)] };
}

const dataName = (book: Workbook, sheet: number, { sheet: s, ranges }: ChartSettings["data"]) =>
  ranges.map((range, i) => sourceName(book, i ? s : sheet, { sheet: s, range })).join(";");

/** Renvoie les réglages choisis, « delete », ou `null` si on renonce. */
export async function askChart(ask: Ask, book: Workbook, sheet: number, now: ChartSettings, existing: boolean): Promise<ChartSettings | "delete" | null> {
  const form = document.createElement("div");
  form.className = "list-form chart-form";
  form.innerHTML = `
    <div class="chart-options">
      <label><span>Type</span><select id="chart-type"></select></label>
      <label><span>Titre</span><input type="text" id="chart-title" maxlength="200" autocomplete="off" /></label>
    </div>
    <label><span>Données</span><input type="text" id="chart-data" autocomplete="off" spellcheck="false" placeholder="A1:C10" /></label>
    <div class="chart-checks">
      <label class="inline"><input type="checkbox" id="chart-header" /> Titres en première ligne</label>
      <label class="inline"><input type="checkbox" id="chart-labels" /> Noms en première colonne</label>
      <label class="inline"><input type="checkbox" id="chart-row" /> Une série par ligne</label>
    </div>
    <canvas class="chart-preview" aria-label="Aperçu du graphique"></canvas>`;
  const get = <T extends HTMLElement>(id: string) => form.querySelector<T>(`#${id}`)!;
  const type = get<HTMLSelectElement>("chart-type");
  const title = get<HTMLInputElement>("chart-title");
  const data = get<HTMLInputElement>("chart-data");
  const [header, labels, byRow] = ["chart-header", "chart-labels", "chart-row"].map((id) => get<HTMLInputElement>(id));
  type.append(...Object.entries(CHART_TYPES).map(([value, label]) => new Option(label, value)));
  type.value = now.type;
  title.value = now.title;
  data.value = dataName(book, sheet, now.data);
  header.checked = now.header;
  labels.checked = now.labels;
  byRow.checked = now.byRow;

  const read = (): ChartSettings | null => {
    const source = parseData(book, sheet, data.value);
    return source && { type: type.value as ChartType, title: title.value.trim(), data: source, header: header.checked, labels: labels.checked, byRow: byRow.checked };
  };
  const canvas = form.querySelector("canvas")!;
  const ratio = window.devicePixelRatio || 1;
  canvas.width = PREVIEW.w * ratio;
  canvas.height = PREVIEW.h * ratio;
  const ctx = canvas.getContext("2d")!;
  const show = () => {
    const chosen = read();
    data.setAttribute("aria-invalid", String(!chosen));
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    drawChart(ctx, { type: type.value as ChartType, title: title.value.trim(), data: chartData(book, chosen ?? { data: null, header: false, labels: false, byRow: false }) }, 0, 0, PREVIEW.w, PREVIEW.h);
  };
  form.addEventListener("input", show);
  show();

  for (;;) {
    const answer = await ask(existing ? "Modifier le graphique" : "Nouveau graphique", [form], [
      ["", "Annuler"],
      ...(existing ? [["delete", "Supprimer"] as [string, string]] : []),
      ["ok", existing ? "Modifier" : "Créer"],
    ]);
    if (answer === "delete") return "delete";
    if (answer !== "ok") return null;
    const chosen = read();
    if (chosen) return chosen;
    await ask("Données introuvables", `« ${data.value} » ne désigne pas des cellules de ce classeur. Exemple : A1:C10, ou Ventes!A1:C10 pour une autre feuille.`, [["", "OK"]]);
  }
}
