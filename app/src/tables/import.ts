// Import d'un fichier dans une table : lignes ajoutées ou mises à jour.

import type { Range, Workbook } from "../moteur";
import { addColumn, cleanName, isTable, planImport, readRange, readTable, setCells, type Column, type Source, type Table } from "../tables";
import { guessHeader, usedColumns } from "../tri";
import type { Ask } from "./fenetres";
import { element } from "./saisie";

const NEW = "new";

/** Tableau d'une feuille : de sa première à sa dernière cellule remplie. */
function wholeRange(book: Workbook, sheet: number): Range | null {
  // La première colonne d'une table ne contient que son nombre de lignes.
  const columns = usedColumns(book, sheet).filter((c) => c > 1 || !isTable(book, sheet));
  if (!columns.length) return null;
  const rows = columns.map((c) => book.getRowsWithData(sheet, c)).filter((r) => r.length);
  return { r1: Math.min(...rows.map((r) => r[0])), r2: Math.max(...rows.map((r) => r[r.length - 1])), c1: columns[0], c2: columns[columns.length - 1] };
}

const lines = (n: number, end: string) => `${n.toLocaleString("fr-FR")} ligne${n > 1 ? "s" : ""} ${end}${n > 1 ? "s" : ""}`;

/** Demande quoi importer du classeur `from`, puis renvoie la modification à
    faire, ou `null` si on renonce. */
export async function askImport(ask: Ask, book: Workbook, table: Table, from: Workbook, name: string): Promise<(() => void) | null> {
  const sheets = from.getWorksheetsProperties().flatMap(({ name }, sheet) => {
    const range = wholeRange(from, sheet);
    return range ? [{ name, sheet, range }] : [];
  });
  if (!sheets.length) {
    await ask("Rien à importer", "Ce fichier est vide.", [["", "OK"]]);
    return null;
  }
  const writable = table.columns.filter((c) => !c.formula && c.type !== "fichiers");
  const form = element("div", "list-form tv-form");
  form.innerHTML = `
    <label><span>Feuille du fichier</span><select id="import-sheet"></select></label>
    <label class="inline"><input type="checkbox" id="import-header" /> La première ligne contient les titres</label>
    <div class="tv-mapping"><strong>Dans le fichier</strong><strong>Dans la table</strong></div>
    <label><span>Reconnaître les lignes déjà dans la table par</span><select id="import-key"></select></label>
    <p id="import-count" role="status"></p>`;
  const get = <T extends HTMLElement>(id: string) => form.querySelector<T>(`#${id}`)!;
  const sheet = get<HTMLSelectElement>("import-sheet");
  const header = get<HTMLInputElement>("import-header");
  const key = get<HTMLSelectElement>("import-key");
  const mapping = form.querySelector<HTMLElement>(".tv-mapping")!;
  const titles = [...mapping.children];
  sheet.append(...sheets.map((s, i) => new Option(s.name, String(i))));
  sheet.parentElement!.hidden = sheets.length < 2;
  let source: Source;

  const selects = () => [...mapping.querySelectorAll("select")];
  const columnIds = () => selects().map((s) => (s.value && s.value !== NEW ? Number(s.value) : null));

  /** Colonne qui a l'air d'identifier une ligne : remplie partout, sans doublon. */
  const guessKey = () => {
    const ids = columnIds();
    const fits = ids.map((id, i) => {
      const column = writable.find((c) => c.id === id);
      const texts = source.values.map((line) => line[i].trim().toLowerCase());
      return !!column && !["case", "choix", "choixMultiples", "date"].includes(column.type) && texts.every(Boolean) && new Set(texts).size === texts.length;
    });
    const type = (i: number) => writable.find((c) => c.id === ids[i])?.type;
    const best = [fits.findIndex((fit, i) => fit && type(i) === "texte"), fits.indexOf(true)].find((i) => i >= 0);
    return best === undefined ? "" : String(ids[best]);
  };

  const count = () => {
    const plan = planImport(book, table, source.values, columnIds(), key.value ? Number(key.value) : null);
    // Les valeurs des nouvelles colonnes changent aussi les lignes reconnues.
    const more = selects().some((s) => s.value === NEW);
    const parts = [
      plan.added && lines(plan.added, "ajoutée"),
      plan.updated && lines(plan.updated, "mise") + " à jour",
      plan.same && lines(plan.same, more ? "complétée" : "déjà identique"),
    ].filter(Boolean);
    const twice = plan.twice ? ` ${plan.twice} doublon${plan.twice > 1 ? "s" : ""} dans la table : seule la première ligne de chaque valeur est mise à jour.` : "";
    get("import-count").textContent = `${parts.join(", ") || "Rien à importer"}.${twice} Une case vide du fichier n'efface rien.`;
  };

  const fillKeys = (keep?: string) => {
    const ids = columnIds();
    key.replaceChildren(new Option("Aucune, tout ajouter", ""), ...writable.filter((c) => ids.includes(c.id)).map((c) => new Option(c.name, String(c.id))));
    key.value = keep ?? guessKey();
    if (key.selectedIndex < 0) key.value = "";
    count();
  };

  const read = (guess: boolean) => {
    const { sheet: at, range } = sheets[Number(sheet.value)];
    if (guess) {
      const words = Array.from({ length: range.c2 - range.c1 + 1 }, (_, i) => cleanName(from.getFormattedCellValue(at, range.r1, range.c1 + i)).toLowerCase());
      header.checked = guessHeader(from, at, range) || writable.some((c) => words.includes(cleanName(c.name).toLowerCase()));
    }
    source = readRange(from, at, range, header.checked);
    const free = new Set(writable);
    const take = (test: (c: Column) => boolean) => {
      const column = [...free].find(test);
      if (column) free.delete(column);
      return column;
    };
    mapping.replaceChildren(
      ...titles,
      ...source.columns.flatMap((c, i) => {
        const select = element("select");
        select.ariaLabel = `Colonne pour « ${c.name} »`;
        select.append(...writable.map((w) => new Option(w.name, String(w.id))), new Option("Nouvelle colonne", NEW), new Option("Ne pas importer", ""));
        // Même nom, ou même place quand le fichier n'a pas de titres.
        const column = take((w) => (header.checked ? cleanName(w.name).toLowerCase() === cleanName(c.name).toLowerCase() : w === writable[i]));
        select.value = column ? String(column.id) : "";
        select.addEventListener("change", () => {
          // Une colonne ne reçoit qu'une valeur.
          for (const other of selects()) if (other !== select && select.value && select.value !== NEW && other.value === select.value) other.value = "";
          fillKeys(key.value);
        });
        const example = source.values.find((line) => line[i])?.[i] ?? "";
        const label = element("span", "", c.name);
        label.append(element("span", "tv-hint", example));
        return [label, select];
      }),
    );
    fillKeys();
  };
  sheet.addEventListener("change", () => read(true));
  header.addEventListener("change", () => read(false));
  key.addEventListener("change", count);
  read(true);

  const answer = await ask(`Importer « ${name} » dans « ${table.name} »`, [form], [
    ["", "Annuler"],
    ["ok", "Importer"],
  ]);
  if (answer !== "ok") return null;
  const chosen = key.value ? Number(key.value) : null;
  return () => {
    const ids = selects().map((select, i) => (select.value === NEW ? addColumn(book, table.sheet, source.columns[i]) : select.value ? Number(select.value) : null));
    setCells(book, table.sheet, planImport(book, readTable(book, table.sheet)!, source.values, ids, chosen).changes);
  };
}
