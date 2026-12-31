// Fenêtres d'ouverture et d'export des fichiers CSV.

import { baseName, previewCsv, type CsvOptions, type CsvPreview } from "../fichiers";

type Ask = (title: string, body: string | HTMLElement[], buttons: [string, string][]) => Promise<string>;

const SEPARATORS: [string, string][] = [
  [";", "Point-virgule"],
  [",", "Virgule"],
  ["\t", "Tabulation"],
  ["|", "Barre verticale"],
];

const options = (list: [string, string][]) => list.map(([value, label]) => new Option(label, value));

const count = (n: number, name: string) => `${n.toLocaleString("fr-FR")} ${name}${n > 1 ? "s" : ""}`;

/** Demande comment lire le fichier, avec un aperçu. `null` si on renonce. */
export async function askCsvOptions(ask: Ask, path: string, button = "Ouvrir"): Promise<CsvOptions | null> {
  let current = await previewCsv(path, {});
  const form = document.createElement("div");
  form.className = "list-form csv-form";
  form.innerHTML = `
    <div class="csv-options">
      <label><span>Colonnes séparées par</span><select id="csv-separator"></select></label>
      <label><span>Décimales</span><select id="csv-decimal"></select></label>
    </div>
    <label class="inline"><input type="checkbox" id="csv-convert" checked /> Reconnaître les nombres et les dates</label>
    <div class="csv-preview" tabindex="0"><table></table></div>
    <p id="csv-size"></p>`;
  const separator = form.querySelector<HTMLSelectElement>("#csv-separator")!;
  const decimal = form.querySelector<HTMLSelectElement>("#csv-decimal")!;
  const convert = form.querySelector<HTMLInputElement>("#csv-convert")!;
  const known = SEPARATORS.some(([value]) => value === current.separateur);
  separator.append(...options(known ? SEPARATORS : [...SEPARATORS, [current.separateur, current.separateur]]));
  decimal.append(...options([[",", "Virgule (1,5)"], [".", "Point (1.5)"]]));

  const show = (preview: CsvPreview) => {
    separator.value = preview.separateur;
    decimal.value = preview.decimale;
    decimal.disabled = !convert.checked;
    form.querySelector("table")!.replaceChildren(
      ...preview.lignes.map((line) => {
        const row = document.createElement("tr");
        row.append(
          ...line.map(([text, number]) => {
            const cell = document.createElement("td");
            cell.textContent = text;
            cell.classList.toggle("number", number);
            return cell;
          }),
        );
        return row;
      }),
    );
    form.querySelector("#csv-size")!.textContent = preview.total_lignes
      ? `${count(preview.total_lignes, "ligne")}, ${count(preview.total_colonnes, "colonne")}. Le fichier d'origine ne sera pas modifié.`
      : "Ce fichier est vide.";
  };
  show(current);

  const chosen = (): CsvOptions => ({ separateur: separator.value, decimale: decimal.value, texte: !convert.checked });
  let asked = 0;
  const update = async (choice: CsvOptions) => {
    const n = ++asked;
    const preview = await previewCsv(path, choice);
    if (n === asked) show((current = preview));
  };
  // Autre séparateur : les décimales sont de nouveau à deviner.
  separator.addEventListener("change", () => void update({ ...chosen(), decimale: undefined }));
  decimal.addEventListener("change", () => void update(chosen()));
  convert.addEventListener("change", () => void update(chosen()));

  const answer = await ask(`Ouvrir « ${baseName(path)} »`, [form], [
    ["", "Annuler"],
    ["ok", button],
  ]);
  return answer === "ok" ? chosen() : null;
}

/** Demande comment écrire la feuille. `null` si on renonce. */
export async function askCsvExport(ask: Ask, sheet: string): Promise<{ separator: string; shown: boolean } | null> {
  const form = document.createElement("div");
  form.className = "list-form csv-form";
  form.innerHTML = `
    <label><span>Colonnes séparées par</span><select id="csv-separator"></select></label>
    <label class="inline"><input type="checkbox" id="csv-shown" /> Nombres comme à l'écran, avec symboles et arrondis</label>
    <p>Un fichier CSV ne garde que les valeurs : ni formules, ni mise en forme, ni autres feuilles.</p>`;
  const separator = form.querySelector<HTMLSelectElement>("#csv-separator")!;
  separator.append(
    ...options([
      [";", "Point-virgule, pour Excel en français"],
      [",", "Virgule, pour les logiciels en anglais"],
      ["\t", "Tabulation"],
    ]),
  );
  const answer = await ask(`Exporter « ${sheet} » en CSV`, [form], [
    ["", "Annuler"],
    ["ok", "Exporter…"],
  ]);
  if (answer !== "ok") return null;
  return { separator: separator.value, shown: form.querySelector<HTMLInputElement>("#csv-shown")!.checked };
}
