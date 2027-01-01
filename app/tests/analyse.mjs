// Essais des tableaux croisés et des tableaux de bord avec le vrai moteur.
//     node tests/analyse.mjs

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";
import init, { Model } from "@ironcalc/wasm";

const here = (path) => fileURLToPath(new URL(path, import.meta.url));
await init({ module_or_path: readFileSync(here("../node_modules/@ironcalc/wasm/wasm_bg.wasm")) });
const server = await createServer({ root: here(".."), server: { middlewareMode: true, hmr: false, ws: false }, appType: "custom", optimizeDeps: { noDiscovery: true }, logLevel: "error" });
const A = await server.ssrLoadModule("/src/analyse.ts");
const T = await server.ssrLoadModule("/src/tables.ts");
const G = await server.ssrLoadModule("/src/graphiques.ts");
const { compareBooks } = await server.ssrLoadModule("/src/comparer.ts");
const { group, step } = await server.ssrLoadModule("/src/groupe.ts");

let failures = 0;
function test(name, run) {
  try {
    run(new Model("essai", "fr", "Europe/Paris", "fr"));
    console.log(`✓ ${name}`);
  } catch (error) {
    failures++;
    console.log(`✗ ${name}\n  ${error.stack.split("\n").slice(0, 14).join("\n  ")}`);
  }
}

const EURO = '#,##0.00" €"';
const ROWS = [
  ["Courses", "05/01/2026", "40", "Alix, Sam", "oui"],
  ["Loisirs", "20/01/2026", "15,5", "Sam", ""],
  ["Courses", "02/02/2026", "60", "Alix", ""],
  ["", "10/02/2025", "4,5", "", ""],
  ["Transport", "", "", "Alix", "oui"],
];
function expenses(book) {
  T.change(book, () =>
    T.createTable(
      book,
      "Dépenses",
      [
        { name: "Poste", type: "choix", options: ["Transport", "Courses", "Loisirs"] },
        { name: "Date", type: "date" },
        { name: "Montant", type: "nombre", format: EURO },
        { name: "Pour", type: "choixMultiples", options: ["Alix", "Sam"] },
        { name: "Payé", type: "case" },
      ],
      ROWS,
    ),
  );
  const table = T.readTables(book)[0];
  return { table, key: (name) => String(table.columns.find((c) => c.name === name).id), source: { table: table.id } };
}
const block = (more) => ({ ...A.newBlock("croise"), ...more });
const lines = (s) => [...s.rows, s.total].map((r) => [r.label, ...r.values.map((n, i) => A.show(n, s.formats[i]).replace(/\s/g, " "))]);
const compute = (book, b) => A.summarise(A.readSource(book, b.source), b);

test("totaux par catégorie et par mois", (book) => {
  const { key, source } = expenses(book);
  const sum = { fn: "somme", key: key("Montant") };
  const s = compute(book, block({ source, rows: [{ key: key("Poste") }], values: [sum] }));
  assert.deepEqual([s.corner, ...s.heads], ["Poste", "Montant"]);
  // Dans l'ordre des choix, les vides à la fin.
  assert.deepEqual(lines(s), [["Transport", ""], ["Courses", "100,00 €"], ["Loisirs", "15,50 €"], ["(vide)", "4,50 €"], ["Total", "120,00 €"]]);

  const c = compute(book, block({ source, rows: [{ key: key("Poste") }], column: { key: key("Date"), by: "mois" }, values: [sum] }));
  assert.deepEqual(c.heads, ["févr. 2025", "janv. 2026", "févr. 2026", "(vide)", "Total"]);
  assert.deepEqual(lines(c)[1], ["Courses", "", "40,00 €", "60,00 €", "", "100,00 €"]);
  assert.deepEqual(lines(c)[4], ["Total", "4,50 €", "55,50 €", "60,00 €", "", "120,00 €"]);
  const by = (p) => compute(book, block({ source, rows: [{ key: key("Date"), by: p }] })).rows.map((r) => r.label);
  assert.deepEqual(by("trimestre"), ["T1 2025", "T1 2026", "(vide)"]);
  assert.deepEqual(by("annee"), ["2025", "2026", "(vide)"]);
  assert.deepEqual(by("jour")[0], "10/02/2025");
});

test("calculs, choix multiples, parts et ordre", (book) => {
  const { key, source } = expenses(book);
  const k = key("Montant");
  const all = ["nombre", "somme", "moyenne", "min", "max", "distinct"].map((fn) => ({ fn, key: k }));
  assert.deepEqual(compute(book, block({ source, values: all })).total.values, [5, 120, 30, 4.5, 60, 4]);
  // Une dépense pour deux personnes compte chez les deux, une fois au total.
  const people = compute(book, block({ source, rows: [{ key: key("Pour") }], values: [all[1]] }));
  assert.deepEqual(lines(people).map((l) => l.join(" ")), ["Alix 100,00 €", "Sam 55,50 €", "(vide) 4,50 €", "Total 120,00 €"]);
  const part = compute(book, block({ source, rows: [{ key: key("Poste") }], values: [all[1]], share: "total", biggest: true }));
  assert.deepEqual(lines(part).map((l) => l.join(" ")), ["Courses 83,3 %", "Loisirs 12,9 %", "(vide) 3,8 %", "Transport ", "Total 100,0 %"]);
  const dates = compute(book, block({ source, values: [{ fn: "max", key: key("Date") }] }));
  assert.deepEqual(lines(dates), [["Total", "02/02/2026"]]);
  const two = compute(book, block({ source, rows: [{ key: key("Payé") }, { key: key("Poste") }] }));
  assert.deepEqual(two.rows.map((r) => [r.level, r.label, r.values[0]]).slice(0, 4), [[0, "Non", 3], [1, "Courses", 1], [1, "Loisirs", 1], [1, "(vide)", 1]]);
});

test("vue filtrée, colonne et table supprimées", (book) => {
  const { table, key, source } = expenses(book);
  T.change(book, () => T.addView(book, table.sheet, "Courses"));
  const view = T.readTables(book)[0].views[1];
  T.change(book, () => T.changeView(book, table.sheet, view.id, { filters: [{ column: Number(key("Poste")), op: "est", value: "Courses" }] }));
  const b = block({ source: { ...source, view: view.id }, values: [{ fn: "somme", key: key("Montant") }] });
  assert.equal(compute(book, b).total.values[0], 100);
  assert.throws(() => compute(book, { ...b, source: { ...source, view: 99 } }), /vue résumée/);
  T.change(book, () => T.deleteColumn(book, table.sheet, Number(key("Montant"))));
  assert.throws(() => compute(book, b), A.MissingSource);
  T.change(book, () => T.deleteTable(book, table.sheet));
  assert.throws(() => compute(book, b), /table résumée/);
  assert.equal(A.blockTitle(book, b), "Tableau croisé");
});

test("cellules d'une feuille : titres, ajouts et lignes insérées", (book) => {
  for (const [r, line] of [["Mois", "Ventes"], ["Janvier", "10"], ["Février", "20"], ["Janvier", "5"]].entries()) line.forEach((v, c) => book.setUserInput(0, r + 1, c + 1, v));
  let sheet;
  const cells = { sheet: 0, range: { r1: 1, r2: 4, c1: 1, c2: 2 } };
  group(book, () => {
    sheet = A.createBoard(book, "Bilan");
    A.saveBlock(book, sheet, block({ rows: [{ key: "Mois" }], values: [{ fn: "somme", key: "Ventes" }] }), cells);
  });
  const read = () => lines(compute(book, A.readBoard(book, sheet).blocks[0])).map((l) => l.join(" "));
  assert.deepEqual(read(), ["Janvier 15", "Février 20", "Total 35"]);
  book.setUserInput(0, 5, 1, "Mars");
  book.setUserInput(0, 5, 2, "7");
  group(book, () => book.insertRows(0, 1, 2));
  assert.deepEqual(read(), ["Janvier 15", "Février 20", "Mars 7", "Total 42"]);
  assert.equal(A.blockTitle(book, A.readBoard(book, sheet).blocks[0]), "Ventes par mois");
  // Le repère part avec son bloc, et revient avec l'annulation.
  const id = A.readBoard(book, sheet).blocks[0].source.data;
  group(book, () => A.removeBlock(book, sheet, 1));
  assert.equal(G.dataRanges(book, id), null);
  step(book, false);
  assert.deepEqual(read().length, 4);
});

test("export : le tableau de bord devient des cellules et un graphique", (book) => {
  const { key, source } = expenses(book);
  assert.equal(A.withBoardsWritten(book), book);
  let sheet;
  const common = { source, rows: [{ key: key("Poste") }], values: [{ fn: "somme", key: key("Montant") }] };
  group(book, () => {
    sheet = A.createBoard(book, "Bilan");
    for (const b of [block(common), block({ ...common, kind: "graphique" }), block({ ...common, kind: "chiffre", rows: [], title: "Dépensé" }), block({ kind: "liste", source, limit: 2 }), block({ kind: "texte", text: "=Bonjour\nà tous" })]) A.saveBlock(book, sheet, b);
  });
  const copy = A.withBoardsWritten(book);
  assert.notEqual(copy, book);
  assert.equal(book.getCellContent(sheet, 1, 1), "");
  const cell = (r, c) => copy.getFormattedCellValue(sheet, r, c).replace(/\s/g, " ");
  const text = Array.from({ length: 60 }, (_, r) => [1, 2, 3].map((c) => cell(r + 1, c)).join("|")).filter((l) => l !== "||");
  assert.deepEqual(text.slice(0, 7), ["Montant par poste||", "Poste|Montant|", "Transport||", "Courses|100,00 €|", "Loisirs|15,50 €|", "(vide)|4,50 €|", "Total|120,00 €|"]);
  assert.ok(text.includes("Dépensé||") && text.includes("=Bonjour||") && text.includes("Courses|05/01/2026|40,00 €"), text.join("\n"));
  // Dates et montants d'une liste : de vrais nombres, pas du texte.
  const at = Array.from({ length: 60 }, (_, r) => r + 1).find((r) => cell(r, 1) === "Courses" && cell(r, 2) === "05/01/2026");
  assert.deepEqual([1, 2, 3].map((c) => copy.getCellType(sheet, at, c)), [2, 1, 1]);
  const [chart] = G.readCharts(copy, sheet);
  assert.deepEqual(G.chartData(copy, chart).series[0].values, [null, 100, 15.5, 4.5]);
});

test("comparer deux versions", (book) => {
  const { table, key } = expenses(book);
  book.setUserInput(0, 1, 1, "a");
  book.setUserInput(0, 2, 1, "2");
  book.setUserInput(0, 3, 1, "=A2*2");
  const before = Model.fromBytes(book.toBytes(), "fr");
  const changes = () => compareBooks(before, book).map((c) => `${c.sheet} | ${c.lines.join(" ; ")}${c.more ? ` +${c.more}` : ""}`);
  assert.deepEqual(changes(), []);
  // Une ligne insérée décale tout sans rien changer d'autre.
  group(book, () => book.insertRows(0, 1, 1));
  assert.deepEqual(changes(), ["Feuil1 | 1 ligne ajoutée (1)"]);
  step(book, false);
  // Écrire plus bas laisse des lignes vides, qui ne comptent pas.
  book.setUserInput(0, 8, 2, "=A2*3");
  assert.deepEqual(changes(), ["Feuil1 | 1 ligne ajoutée (8)"]);
  book.setUserInput(0, 5, 1, "b");
  assert.deepEqual(changes(), ["Feuil1 | 2 lignes ajoutées, entre 5 et 8"]);
  step(book, false);
  step(book, false);
  assert.deepEqual(changes(), []);
  book.setUserInput(0, 3, 1, "=A2+2");
  assert.deepEqual(changes(), ["Feuil1 | A3 : « =A2*2 » → « =A2+2 »"]);
  book.setUserInput(0, 2, 1, "3");
  assert.deepEqual(changes(), ["Feuil1 | A2 : « 2 » → « 3 » ; A3 : « 4 » → « 5 »"]);
  T.change(book, () => T.setCells(book, table.sheet, [{ row: 2, column: Number(key("Montant")), text: "41" }, { row: 7, column: Number(key("Poste")), text: "Loisirs" }]));
  book.renameSheet(0, "Notes");
  book.newSheet();
  assert.deepEqual(changes().slice(1).map((c) => c.replace(/\s/g, " ")), ["Dépenses | « Courses », Montant : « 40,00 € » → « 41,00 € » ; Ligne « Loisirs » ajoutée", "Feuil1 | Feuille ajoutée"]);
  assert.match(changes()[0], /^Notes \| Avant, cette feuille s'appelait « Feuil1 »/);
});

test("comparer : graphiques et tableaux de bord", (book) => {
  const { source } = expenses(book);
  book.setUserInput(0, 1, 1, "a");
  const chart = { row: 3, column: 3, dx: 0, dy: 0, w: 400, h: 300, type: "colonnes", title: "Prévu", header: true, labels: true, byRow: false, data: { sheet: 0, ranges: [{ r1: 1, r2: 3, c1: 1, c2: 2 }] } };
  let sheet;
  group(book, () => {
    G.addChart(book, 0, chart);
    G.addChart(book, 0, { ...chart, row: 30, title: "Autre" });
    sheet = A.createBoard(book, "Bilan");
    A.saveBlock(book, sheet, block({ kind: "graphique", source }));
  });
  const before = Model.fromBytes(book.toBytes(), "fr");
  const changes = () => compareBooks(before, book).map((c) => `${c.sheet} | ${c.lines.join(" ; ")}`);
  assert.deepEqual(changes(), []);
  group(book, () => {
    const first = G.readCharts(book, 0).find((c) => c.title === "Prévu");
    G.deleteChart(book, 0, first);
    G.addChart(book, 0, { ...first, type: "courbes" });
    const [b] = A.readBoard(book, sheet).blocks;
    A.saveBlock(book, sheet, { ...b, chart: "secteurs" });
    A.saveBlock(book, sheet, block({ kind: "liste", source }));
  });
  assert.deepEqual(changes(), ["Feuil1 | Graphique « Prévu » : Colonnes → Courbes", "Bilan | Graphique « Nombre · Dépenses » : Colonnes → Secteurs ; Bloc ajouté : Liste de lignes « Dépenses »"]);
});

await server.close();
console.log(failures ? `${failures} essai(s) en échec` : "Tout passe");
process.exit(failures ? 1 : 0);
