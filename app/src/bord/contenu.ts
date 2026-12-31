// Contenu d'un bloc de tableau de bord, dans la page ou dans l'aperçu.

import { MissingSource, listing, show, summarise, summaryChart, type Block, type Reader } from "../analyse";
import { drawChart, type ChartZone } from "../feuilles/trace-graphique";
import type { Workbook } from "../moteur";
import { element, renderValue } from "../tables/saisie";

export const CHART_HEIGHT = 280;

export interface Hooks {
  /** Survol d'un graphique. */
  hover?: (zone: ChartZone | null, event: MouseEvent) => void;
  /** Clic sur une ligne d'une liste. */
  open?: (sheet: number, row: number) => void;
}

const hint = (text: string) => element("p", "tb-hint", text);

export function renderContent(book: Workbook, block: Block, read: Reader, hooks: Hooks = {}): HTMLElement {
  try {
    if (block.kind === "texte") return element("p", "tb-text", block.text);
    if (block.kind === "liste") return renderList(book, block, hooks);
    const summary = summarise(read(block.source), block);
    if (block.kind === "chiffre") {
      const box = element("div", "tb-figures");
      summary.total!.values.forEach((value, i) => {
        const figure = element("div", "tb-figure");
        figure.append(element("strong", "", show(value, summary.formats[i]) || "–"));
        // Avec un seul chiffre, le titre du bloc suffit.
        if (summary.heads.length > 1) figure.append(element("span", "", summary.heads[i]));
        box.append(figure);
      });
      return box;
    }
    if (block.kind === "graphique") {
      if (!block.rows.length) return hint("Choisissez une colonne pour les catégories.");
      if (!summary.rows.length) return hint("Rien à dessiner : la source est vide.");
      return renderChart(summaryChart(summary, block), block, hooks);
    }
    const table = element("table", "tb-table");
    const head = element("tr");
    head.append(element("th", "", summary.corner), ...summary.heads.map((h) => element("th", "number", h)));
    const thead = element("thead");
    thead.append(head);
    const body = element("tbody");
    const totals = block.column ? Math.max(1, block.values.length) : 0;
    for (const line of [...summary.rows, summary.total!]) {
      const row = element("tr", line === summary.total ? "total" : line.level === 0 && block.rows.length > 1 ? "group" : "");
      const name = element("th", "", line.label);
      name.scope = "row";
      name.style.paddingLeft = `${12 + line.level * 18}px`;
      row.append(name, ...line.values.map((n, i) => element("td", i >= line.values.length - totals ? "number total" : "number", show(n, summary.formats[i]))));
      body.append(row);
    }
    table.append(thead, body);
    const box = element("div", "tb-scroll");
    box.append(table);
    return box;
  } catch (error) {
    if (error instanceof MissingSource) return hint(error.message);
    throw error;
  }
}

function renderList(book: Workbook, block: Block, { open }: Hooks) {
  const { table, columns, rows, total } = listing(book, block);
  if (!rows.length) return hint("Aucune ligne pour le moment.");
  const box = element("div", "tb-scroll");
  const el = element("table", "tb-table tb-list");
  const head = element("tr");
  head.append(...columns.map((c) => element("th", c.type === "nombre" ? "number" : "", c.name)));
  const thead = element("thead");
  thead.append(head);
  const body = element("tbody");
  for (const row of rows) {
    const line = element("tr");
    for (const column of columns) {
      const cell = element("td", "tb-cell");
      const value = element("span", "tv-value");
      renderValue(value, book, table, column, row);
      cell.classList.toggle("number", column.type === "nombre");
      cell.append(value);
      line.append(cell);
    }
    if (open) {
      line.tabIndex = 0;
      line.title = "Ouvrir la fiche";
      line.addEventListener("click", () => open(table.sheet, row));
      line.addEventListener("keydown", (e) => e.key === "Enter" && open(table.sheet, row));
    }
    body.append(line);
  }
  el.append(thead, body);
  box.append(el);
  if (total > rows.length) box.append(hint(`et ${total - rows.length} autre${total - rows.length > 1 ? "s" : ""}`));
  return box;
}

function renderChart(data: ReturnType<typeof summaryChart>, block: Block, { hover }: Hooks) {
  const canvas = element("canvas", "tb-chart");
  canvas.role = "img";
  canvas.ariaLabel = data.categories.map((c, i) => `${c} : ${data.series.map((s) => s.texts[i]).join(", ")}`).slice(0, 30).join(" ; ");
  let zones: ChartZone[] = [];
  let width = 0;
  const draw = () => {
    if (canvas.clientWidth === width || !canvas.clientWidth) return;
    width = canvas.clientWidth;
    const ratio = window.devicePixelRatio || 1;
    canvas.width = width * ratio;
    canvas.height = CHART_HEIGHT * ratio;
    const ctx = canvas.getContext("2d")!;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    // Le titre est celui du bloc : le nom d'une série seule le répéterait.
    zones = drawChart(ctx, { type: block.chart, title: "", data: data.series.length === 1 ? { ...data, series: [{ ...data.series[0], name: "" }] } : data }, 0, 0, width, CHART_HEIGHT);
  };
  new ResizeObserver(draw).observe(canvas);
  if (hover) {
    canvas.addEventListener("mousemove", (e) => hover([...zones].reverse().find((z) => e.offsetX >= z.x && e.offsetX <= z.x + z.w && e.offsetY >= z.y && e.offsetY <= z.y + z.h) ?? null, e));
    canvas.addEventListener("mouseleave", (e) => hover(null, e));
  }
  return canvas;
}
