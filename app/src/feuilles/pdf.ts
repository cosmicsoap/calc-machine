// Fenêtre Fichier > Imprimer… et Exporter en PDF…

import { rangeName, type Range, type Workbook } from "../moteur";
import { PAPERS, type PrintJob, type PrintOptions } from "./impression";

type Ask = (title: string, body: string | HTMLElement[], buttons: [string, string][]) => Promise<string>;

const KEY = "cm.pdf";
const DEFAULTS: PrintOptions = { paper: "a4", orientation: "", fit: "width", gridLines: true };

function remembered(): PrintOptions {
  try {
    return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) ?? "{}") };
  } catch {
    return DEFAULTS;
  }
}

/** Demande quoi imprimer ou exporter, et comment. `null` si on renonce. */
export async function askPdfOptions(ask: Ask, book: Workbook, sheet: number, selection: Range, print = false): Promise<{ jobs: PrintJob[]; options: PrintOptions } | null> {
  const sheets = book.getWorksheetsProperties();
  const visible = sheets.flatMap((s, i) => (s.state === "visible" ? [i] : []));
  const several = selection.r1 !== selection.r2 || selection.c1 !== selection.c2;
  const now = remembered();
  const form = document.createElement("div");
  form.className = "list-form pdf-form";
  const choice = (id: string, label: string, options: [string, string][], value: string) => {
    const box = document.createElement("label");
    const select = Object.assign(document.createElement("select"), { id });
    select.append(...options.map(([v, text]) => new Option(text, v, false, v === value)));
    box.append(Object.assign(document.createElement("span"), { textContent: label }), select);
    form.append(box);
    return select;
  };
  const zone = choice(
    "pdf-zone",
    "Contenu",
    [
      ["sheet", `Feuille « ${sheets[sheet].name} »`],
      ...(several ? [["range", `Sélection ${rangeName(selection)}`] as [string, string]] : []),
      ...(visible.length > 1 ? [["all", `Toutes les feuilles (${visible.length})`] as [string, string]] : []),
    ],
    "sheet",
  );
  const fit = choice(
    "pdf-fit",
    "Taille",
    [
      ["width", "Réduire pour tenir en largeur"],
      ["page", "Réduire pour tenir sur une page"],
      ["none", "Taille réelle"],
    ],
    now.fit,
  );
  const orientation = choice(
    "pdf-orientation",
    "Orientation",
    [
      ["", "Automatique"],
      ["portrait", "Portrait"],
      ["landscape", "Paysage"],
    ],
    now.orientation,
  );
  const paper = choice("pdf-paper", "Papier", Object.entries(PAPERS).map(([id, [name]]) => [id, name]), now.paper);
  const lines = document.createElement("label");
  lines.className = "inline";
  const grid = Object.assign(document.createElement("input"), { type: "checkbox", id: "pdf-grid", checked: now.gridLines });
  lines.append(grid, " Quadrillage");
  form.append(lines);

  const answer = await ask(print ? "Imprimer" : "Exporter en PDF", [form], [
    ["", "Annuler"],
    ["ok", print ? "Imprimer…" : "Exporter…"],
  ]);
  if (answer !== "ok") return null;
  const options = {
    paper: paper.value,
    orientation: orientation.value,
    fit: fit.value,
    gridLines: grid.checked,
  } as PrintOptions;
  localStorage.setItem(KEY, JSON.stringify(options));
  const jobs: PrintJob[] =
    zone.value === "all" ? visible.map((i) => ({ sheet: i })) : [{ sheet, range: zone.value === "range" ? selection : undefined }];
  return { jobs, options };
}
