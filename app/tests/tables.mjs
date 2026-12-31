// Essais des tables avec le vrai moteur, sans interface.
//     node tests/tables.mjs

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";
import init, { Model } from "@ironcalc/wasm";

const here = (path) => fileURLToPath(new URL(path, import.meta.url));
await init({ module_or_path: readFileSync(here("../node_modules/@ironcalc/wasm/wasm_bg.wasm")) });
const server = await createServer({ root: here(".."), server: { middlewareMode: true, hmr: false, ws: false }, appType: "custom", optimizeDeps: { noDiscovery: true }, logLevel: "error" });
const T = await server.ssrLoadModule("/src/tables.ts");
const { step } = await server.ssrLoadModule("/src/groupe.ts");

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

const table = (book, name) => T.readTables(book).find((t) => t.name === name);
const column = (t, name) => t.columns.find((c) => c.name === name);
const texts = (book, name, col) => {
  const t = table(book, name);
  return Array.from({ length: t.rows }, (_, i) => T.cellText(book, t, column(t, col), i + 2).replace(/\s/g, " "));
};
const set = (book, name, col, row, text) => {
  const t = table(book, name);
  T.change(book, () => T.setCells(book, t.sheet, [{ row, column: column(t, col).id, text }]));
};
const at = (book, cell, formula) => {
  book.setUserInput(0, cell, 1, formula);
  return book.getFormattedCellValue(0, cell, 1);
};

/** Clients et factures liées, avec un total TTC et la ville du client. */
function invoices(book) {
  T.change(book, () => {
    T.createTable(book, "Clients", [{ name: "Nom", type: "texte" }, { name: "Ville", type: "texte" }], [["Durand", "Lyon"], ["Martin", "Nantes"], ["Petit", ""]]);
    const clients = table(book, "Clients").id;
    T.createTable(
      book,
      "Mes factures",
      [
        { name: "Client", type: "reference", target: clients },
        { name: "Prix HT", type: "nombre", format: '#,##0.00" €"' },
        { name: "Payée", type: "case" },
        { name: "Envoi", type: "date" },
        { name: "TTC", type: "nombre", format: '#,##0.00" €"', formula: "[Prix HT]*1,2" },
        { name: "Ville", type: "texte", formula: "[Client].Ville" },
      ],
      [["Durand", "100", "oui", "3/4/2026"], ["martin", "50,5 €", "", "2026-12-31"], ["Durand", "10", "", "31.2.2026"], ["", "abc", "", ""]],
    );
  });
}

test("types, liens et formules de colonne", (book) => {
  invoices(book);
  assert.deepEqual(texts(book, "Mes factures", "Client"), ["Durand", "Martin", "Durand", ""]);
  assert.deepEqual(texts(book, "Mes factures", "Ville"), ["Lyon", "Nantes", "Lyon", ""]);
  assert.deepEqual(texts(book, "Mes factures", "TTC"), ["120,00 €", "60,60 €", "12,00 €", "#VALEUR!"]);
  assert.deepEqual(texts(book, "Mes factures", "Envoi"), ["03/04/2026", "31/12/2026", "31.2.2026", ""]);
  const t = table(book, "Mes factures");
  assert.deepEqual([2, 4].map((r) => T.isInvalid(book, t, column(t, "Envoi"), r)), [false, true]);
  assert.ok(T.isChecked(book, t, column(t, "Payée"), 2) && !T.isChecked(book, t, column(t, "Payée"), 3));
  // Changer de client, ou la ville d'un client, change la facture.
  set(book, "Mes factures", "Client", 2, "Martin");
  set(book, "Clients", "Ville", 3, "Brest");
  assert.deepEqual(texts(book, "Mes factures", "Ville"), ["Brest", "Brest", "Lyon", ""]);
});

test("liens vers plusieurs lignes", (book) => {
  invoices(book);
  T.change(book, () => {
    const factures = table(book, "Mes factures").id;
    T.createTable(
      book,
      "L'envoi",
      [
        { name: "Nom", type: "texte" },
        { name: "Clients", type: "references", target: table(book, "Clients").id },
        { name: "Factures", type: "references", target: factures, show: column(table(book, "Mes factures"), "Prix HT").id },
        { name: "Villes", type: "texte", formula: "[Clients].Ville" },
        { name: "Total", type: "nombre", formula: "SOMME([Factures].[Prix HT])" },
      ],
      [["a", "Durand, martin"], ["b", "Durand, Inconnu"], ["c", ""]],
    );
  });
  const name = "L'envoi";
  assert.deepEqual(texts(book, name, "Clients"), ["Durand, Martin", "Durand, Inconnu", ""]);
  assert.deepEqual(texts(book, name, "Villes"), ["Lyon, Nantes", "", ""]);
  let t = table(book, name);
  assert.ok(T.isInvalid(book, t, column(t, "Clients"), 3));
  T.change(book, () => T.setCells(book, t.sheet, [{ row: 2, column: column(t, "Factures").id, text: "", links: [2, 3] }]));
  assert.deepEqual(texts(book, name, "Total"), ["150,50 €", "0", "0"]);
  // Supprimer un client retire son lien et garde l'autre.
  assert.deepEqual(T.linksTo(book, table(book, "Clients"), 3).map((l) => l.rows), [[3], [2]]);
  T.change(book, () => T.deleteRows(book, table(book, "Clients").sheet, [2]));
  assert.deepEqual([texts(book, name, "Clients")[0], texts(book, name, "Villes")[0]], ["Martin", "Nantes"]);
  assert.deepEqual(T.linkedRows(book, table(book, name), column(table(book, name), "Clients"), 2), [2]);
  // Un seul lien, puis plusieurs, sans perdre la ligne.
  t = table(book, "Mes factures");
  const id = column(t, "Client").id;
  T.change(book, () => T.updateColumn(book, t.sheet, id, { ...column(t, "Client"), type: "references" }));
  assert.deepEqual(texts(book, "Mes factures", "Client"), ["", "Martin", "", ""]);
  assert.deepEqual(texts(book, "Mes factures", "Ville")[1], "Nantes");
});

test("une feuille cite une table, même quand elle grandit ou change de nom", (book) => {
  invoices(book);
  assert.equal(at(book, 1, "=SOMME(Mes_factures.Prix_HT)"), "160,5");
  assert.equal(at(book, 2, '=SOMME.SI(Mes_factures.Client;"Durand";Mes_factures.Prix_HT)'), "110");
  set(book, "Mes factures", "Prix HT", 6, "1000");
  assert.equal(book.getFormattedCellValue(0, 1, 1), "1160,5");
  const { sheet } = table(book, "Mes factures");
  T.change(book, () => T.renameTable(book, sheet, "Ventes 2026"));
  const t = table(book, "Ventes 2026");
  T.change(book, () => T.updateColumn(book, sheet, column(t, "Prix HT").id, { ...column(t, "Prix HT"), name: "Montant" }));
  assert.equal(book.getCellContent(0, 1, 1), "=SOMME(Ventes_2026.Montant)");
  assert.equal(book.getFormattedCellValue(0, 1, 1), "1160,5");
  assert.equal(column(table(book, "Ventes 2026"), "TTC").formula, "[Montant]*1,2");
  assert.equal(texts(book, "Ventes 2026", "TTC")[4], "1 200,00 €");
  step(book);
  step(book);
  assert.equal(book.getCellContent(0, 1, 1), "=SOMME(Mes_factures.Prix_HT)");
  assert.equal(column(table(book, "Mes factures"), "TTC").formula, "[Prix HT]*1,2");
});

test("formule d'une autre table, et nom de colonne entre crochets", (book) => {
  invoices(book);
  const { sheet } = table(book, "Clients");
  T.change(book, () => T.addColumn(book, sheet, { name: "Total", type: "nombre", formula: "SOMME.SI(Mes_factures.Client;[Nom];Mes_factures.[Prix HT])" }));
  assert.deepEqual(texts(book, "Clients", "Total"), ["110", "50,5", "0"]);
  const t = table(book, "Clients");
  assert.match(T.formulaProblem(T.readTables(book), t, { formula: "[Rien]+1" }), /« Rien » n'existe pas/);
  assert.match(T.formulaProblem(T.readTables(book), t, { formula: "[Nom].Ville" }), /pas un lien/);
});

test("supprimer des lignes vide les liens et garde les autres", (book) => {
  invoices(book);
  at(book, 1, "=LIGNES(Clients.Nom)");
  const { sheet } = table(book, "Clients");
  T.change(book, () => T.deleteRows(book, sheet, [2]));
  assert.deepEqual(texts(book, "Clients", "Nom"), ["Martin", "Petit"]);
  assert.deepEqual(texts(book, "Mes factures", "Client"), ["", "Martin", "", ""]);
  assert.deepEqual(texts(book, "Mes factures", "Ville"), ["", "Nantes", "", ""]);
  assert.equal(book.getFormattedCellValue(0, 1, 1), "2");
  step(book);
  assert.deepEqual(texts(book, "Mes factures", "Ville"), ["Lyon", "Nantes", "Lyon", ""]);
  const f = table(book, "Mes factures");
  T.change(book, () => T.deleteRows(book, f.sheet, [2, 4, 5]));
  assert.deepEqual(texts(book, "Mes factures", "TTC"), ["60,60 €"]);
});

test("changer de type convertit, supprimer une colonne se voit", (book) => {
  invoices(book);
  const { sheet } = table(book, "Mes factures");
  const get = (name) => column(table(book, "Mes factures"), name);
  T.change(book, () => T.updateColumn(book, sheet, get("Client").id, { name: "Client", type: "choix", options: [] }));
  assert.deepEqual(texts(book, "Mes factures", "Client"), ["Durand", "Martin", "Durand", ""]);
  assert.deepEqual(get("Client").options, ["Durand", "Martin"]);
  assert.match(T.formulaProblem(T.readTables(book), table(book, "Mes factures"), get("Ville")), /pas un lien/);
  T.change(book, () => T.updateColumn(book, sheet, get("Client").id, { name: "Client", type: "reference", target: table(book, "Clients").id }));
  assert.deepEqual(texts(book, "Mes factures", "Ville"), ["Lyon", "Nantes", "Lyon", ""]);
  T.change(book, () => T.updateColumn(book, sheet, get("TTC").id, { name: "TTC", type: "nombre" }));
  assert.deepEqual(texts(book, "Mes factures", "TTC").slice(0, 3), ["120", "60,6", "12"]);
  // La colonne montrée par le lien disparaît : une autre la remplace.
  const clients = table(book, "Clients");
  T.change(book, () => T.deleteColumn(book, clients.sheet, column(clients, "Nom").id));
  assert.deepEqual(texts(book, "Mes factures", "Client"), ["Lyon", "Nantes", "Lyon", ""]);
  // La place libre est reprise.
  T.change(book, () => T.addColumn(book, clients.sheet, { name: "Nom", type: "texte" }, column(clients, "Ville").id));
  assert.deepEqual(table(book, "Clients").columns.map((c) => c.name), ["Nom", "Ville"]);
  assert.deepEqual(texts(book, "Clients", "Nom"), ["", "", ""]);
});

test("importer en mettant à jour les lignes", (book) => {
  invoices(book);
  const t = table(book, "Mes factures");
  const [prix, envoi, payee] = ["Prix HT", "Envoi", "Payée"].map((n) => column(t, n).id);
  const values = [["100,00 €", "3/4/26", "oui"], ["10", "5/5/2026", ""], ["99", "", "x"], ["99", "1/1/2027", ""], ["", "", ""]];
  const plan = T.planImport(book, t, values, [prix, envoi, payee], prix);
  assert.deepEqual([plan.added, plan.updated, plan.same], [1, 1, 1]);
  T.change(book, () => T.setCells(book, t.sheet, plan.changes));
  assert.deepEqual(texts(book, "Mes factures", "Envoi"), ["03/04/2026", "31/12/2026", "05/05/2026", "", "01/01/2027"]);
  assert.deepEqual(texts(book, "Mes factures", "TTC").at(-1), "118,80 €");
  assert.equal(T.planImport(book, table(book, "Mes factures"), values, [prix, envoi, payee], null).added, 4);
});

test("fichiers joints", (book) => {
  T.change(book, () => T.createTable(book, "Pièces", [{ name: "Nom", type: "texte" }, { name: "Contrat", type: "fichiers" }], [["a", ""], ["b", ""]]));
  const id = column(table(book, "Pièces"), "Contrat").id;
  const { sheet } = table(book, "Pièces");
  const files = () => column(table(book, "Pièces"), "Contrat").files;
  T.change(book, () => T.attachFiles(book, sheet, id, 2, [{ id: "x", nom: "devis, final.pdf" }, { id: "y", nom: "photo.png" }]));
  T.change(book, () => T.attachFiles(book, sheet, id, 4, [{ id: "z", nom: "photo.png" }]));
  assert.deepEqual(texts(book, "Pièces", "Contrat"), ["devis final.pdf, photo.png", "", "photo 2.png"]);
  assert.deepEqual(files(), { "devis final.pdf": "x", "photo.png": "y", "photo 2.png": "z" });
  // Renommer la colonne les garde, copier une cellule aussi ; un nom inconnu se voit.
  T.change(book, () => T.updateColumn(book, sheet, id, { name: "Fichiers", type: "fichiers" }));
  set(book, "Pièces", "Fichiers", 3, "photo.png, absent.pdf");
  let t = table(book, "Pièces");
  assert.deepEqual([2, 3].map((r) => T.isInvalid(book, t, column(t, "Fichiers"), r)), [false, true]);
  T.change(book, () => T.deleteRows(book, sheet, [2]));
  t = table(book, "Pièces");
  assert.deepEqual(column(t, "Fichiers").files, { "photo.png": "y", "photo 2.png": "z" });
});

test("copier et supprimer une table", (book) => {
  invoices(book);
  T.change(book, () => T.duplicateTable(book, table(book, "Clients").sheet));
  assert.deepEqual(T.readTables(book).map((t) => t.name).sort(), ["Clients", "Clients 2", "Mes factures"]);
  assert.equal(at(book, 1, "=LIGNES(Clients_2.Nom)"), "3");
  T.change(book, () => T.deleteTable(book, table(book, "Clients").sheet));
  assert.deepEqual(texts(book, "Mes factures", "Client"), ["Durand", "Martin", "Durand", ""]);
  assert.ok(!book.getDefinedNameList().some((n) => n.name.startsWith("Clients.")));
  step(book);
  assert.deepEqual(texts(book, "Mes factures", "Ville"), ["Lyon", "Nantes", "Lyon", ""]);
  assert.equal(at(book, 1, "=LIGNES(Clients.Nom)"), "3");
});

test("vues : filtre, tri, regroupement, recherche", (book) => {
  invoices(book);
  const t = table(book, "Mes factures");
  const id = (name) => column(t, name).id;
  const rows = (view, search) => T.viewRows(book, t, { filters: [], sorts: [], group: null, ...view }, search).map((g) => [g.label, ...g.rows]);
  assert.deepEqual(rows({ sorts: [{ column: id("Prix HT"), descending: true }] }), [[null, 5, 2, 3, 4]]);
  assert.deepEqual(rows({ sorts: [{ column: id("Client"), descending: false }] }), [[null, 2, 4, 3, 5]]);
  assert.deepEqual(rows({ filters: [{ column: id("Prix HT"), op: "sup", value: "10" }] }), [[null, 2, 3]]);
  assert.deepEqual(rows({ filters: [{ column: id("Envoi"), op: "infegal", value: "1/6/2026" }] }), [[null, 2]]);
  assert.deepEqual(rows({ filters: [{ column: id("Payée"), op: "decoche", value: "" }] }), [[null, 3, 4, 5]]);
  assert.deepEqual(rows({ group: id("Client") }), [["Durand", 2, 4], ["Martin", 3], ["(vide)", 5]]);
  assert.deepEqual(rows({}, "nantés"), [[null, 3]]);
  assert.equal(T.columnTotal(book, t, column(t, "TTC"), [2, 3, 4]).replace(/\s/g, " "), "192,60 €");
  const clients = table(book, "Clients");
  assert.deepEqual(T.linksTo(book, clients, 2).map((l) => [l.table.name, ...l.rows]), [["Mes factures", 2, 4]]);
});

test("table créée à partir d'un tableau : types devinés", (book) => {
  const lines = [["Nom", "Date", "Prix", "État"], ["Vis", "31/12/2026", "1,50 €", "Neuf"], ["Clou", "1/2/2026", "2", "Neuf"], ["Écrou", "", "3", "Neuf"], ["01000", "", "4", "Usé"], ["b", "", "", "Usé"], ["c", "", "", "Usé"]];
  lines.forEach((line, r) => line.forEach((text, c) => text && book.setUserInput(0, r + 1, c + 1, text === "01000" ? "'01000" : text)));
  T.change(book, () => T.tableFromRange(book, 0, { r1: 1, c1: 1, r2: 7, c2: 4 }, true, "Stock"));
  const t = table(book, "Stock");
  assert.deepEqual(t.columns.map((c) => c.type), ["texte", "date", "nombre", "choix"]);
  assert.deepEqual(texts(book, "Stock", "Nom"), ["Vis", "Clou", "Écrou", "01000", "b", "c"]);
  assert.deepEqual(texts(book, "Stock", "Date").slice(0, 3), ["31/12/2026", "01/02/2026", ""]);
  assert.equal(at(book, 20, "=SOMME(Stock.Prix)"), "10,5");
  while (book.canUndo() && T.readTables(book).length) step(book);
  assert.equal(book.getWorksheetsProperties().length, 1);
});

test("tableau avec des liens : les adresses suivent", (book) => {
  [["Poste", "Site"], ["Graphiste", "exemple.fr ↗"], ["Intégrateur", "exemple.org ↗"], ["Monteur", ""]].forEach((line, r) => line.forEach((text, c) => text && book.setUserInput(0, r + 1, c + 1, text)));
  book.setCellLink(0, 2, 1, { type: "External", target: "https://a.fr/graphiste" });
  book.setCellLink(0, 2, 2, { type: "External", target: "https://exemple.fr/1" });
  book.setCellLink(0, 3, 2, { type: "External", target: "https://www.exemple.org/2" });
  T.change(book, () => T.tableFromRange(book, 0, { r1: 1, c1: 1, r2: 4, c2: 2 }, true, "Offres"));
  assert.deepEqual(table(book, "Offres").columns.map((c) => c.name), ["Poste", "Poste (lien)", "Site"]);
  assert.deepEqual(texts(book, "Offres", "Poste (lien)"), ["https://a.fr/graphiste", "", ""]);
  assert.deepEqual(texts(book, "Offres", "Site"), ["https://exemple.fr/1", "https://www.exemple.org/2", ""]);
});

test("relu après enregistrement, 5 000 lignes", (book) => {
  invoices(book);
  const t = table(book, "Mes factures");
  const start = performance.now();
  T.change(book, () => T.setCells(book, t.sheet, Array.from({ length: 5000 }, (_, i) => ({ row: i + 2, column: column(t, "Prix HT").id, text: String(i) }))));
  const filled = performance.now();
  set(book, "Mes factures", "Client", 4000, "Petit");
  const again = Model.fromBytes(book.toBytes(), "fr");
  assert.equal(table(again, "Mes factures").rows, 5000);
  assert.equal(texts(again, "Mes factures", "TTC")[4999], "5 998,80 €");
  T.viewRows(again, table(again, "Mes factures"), { filters: [], sorts: [{ column: column(t, "TTC").id, descending: true }], group: null });
  console.log(`  remplir ${Math.round(filled - start)} ms, puis saisir, relire et trier ${Math.round(performance.now() - filled)} ms`);
});

await server.close();
console.log(failures ? `${failures} échec(s)` : "Tout passe");
process.exit(failures ? 1 : 0);
