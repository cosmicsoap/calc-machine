// Essais des couleurs automatiques avec le vrai moteur, sans interface.
//     node tests/couleurs.mjs

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";
import init, { Model } from "@ironcalc/wasm";

const here = (path) => fileURLToPath(new URL(path, import.meta.url));
await init({ module_or_path: readFileSync(here("../node_modules/@ironcalc/wasm/wasm_bg.wasm")) });
const server = await createServer({ root: here(".."), server: { middlewareMode: true, hmr: false, ws: false }, appType: "custom", optimizeDeps: { noDiscovery: true }, logLevel: "error" });
const C = await server.ssrLoadModule("/src/couleurs.ts");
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
const look = { fill: "#fbd9d6", ink: "#8c1d18", bold: true, strike: true };
const range = { r1: 2, c1: 1, r2: 9, c2: 3 };
const day = (n) => new Date(Date.now() + n * 864e5).toLocaleDateString("fr-FR", { timeZone: "Europe/Paris" });
const add = (book, effect, r = range) => {
  const built = C.buildRule(r, { kind: "style", column: 2, values: [], look, ...effect });
  assert.equal(typeof built, "object", String(built));
  C.saveColor(book, 0, r, built);
};
/** Lignes colorées dans la colonne A. */
const colored = (book, last = 9, column = 1) => {
  const block = book.getCellsBlock(0, 1, column, 1, last);
  return block.style_indices.flatMap((s, i) => (/fbd9d6/i.test(JSON.stringify(block.styles[s].style.fill)) ? [i + 1] : []));
};

const CASES = [
  ["egal", ["Écarté"], ["écarté", "Écarté", "autre", ""], [2, 3]],
  ["egal", ['dit "oui"'], ['dit "oui"', "oui"], [2]],
  ["egal", ["12,5"], ["12,5", "12"], [2]],
  ["egal", ["31/12/2026"], ["31/12/2026", "30/12/2026"], [2]],
  ["different", ["a"], ["a", "b", ""], [3]],
  ["contient", ["voy"], ["un voyage", "rien", ""], [2]],
  ["sans", ["voy"], ["un voyage", "rien", ""], [3]],
  ["vide", [], ["", "x", ""], [2, 4]],
  ["rempli", [], ["", "x"], [3]],
  ["plus", ["-4,5"], ["3", "-5", "texte", ""], [2]],
  ["moins", ["10"], ["3", "15", "texte", ""], [2]],
  ["entre", ["1", "10"], ["1", "10", "11", ""], [2, 3]],
  ["entre", ["01/01/2026", "31/01/2026"], ["15/01/2026", "15/02/2026"], [2]],
  ["passee", [], [day(-1), day(0), day(1), "", "x"], [2]],
  ["aujourdhui", [], [day(-1), day(0), day(1), ""], [3]],
  ["bientot", ["7"], [day(-1), day(0), day(7), day(8), ""], [3, 4]],
  ["ancienne", ["30"], [day(-31), day(-30), ""], [2]],
  ["avant", ["15/01/2026"], ["14/01/2026", "15/01/2026", ""], [2]],
  ["apres", ["15/01/2026"], ["14/01/2026", "15/01/2026", "16/01/2026", ""], [4]],
];
for (const column of [2, null]) {
  for (const [when, values, cells, expected] of CASES) {
    test(`${when} ${values.join(" ")} ${column ? "(ligne)" : "(cellule)"}`, (book) => {
      const watched = column ?? 1;
      const other = column ? 1 : 2;
      cells.forEach((v, i) => (book.setUserInput(0, i + 2, watched, v), book.setUserInput(0, i + 2, other, "z")));
      add(book, { when, values, column });
      const last = cells.length + 1;
      assert.deepEqual(colored(book, last), expected);
      const [rule] = C.readColors(book, 0);
      assert.deepEqual(rule.effect, { kind: "style", when, values, column, look });
      assert.deepEqual(rule.ranges, [range]);
    });
  }
}

test("doublon, formule, dégradé et barres se relisent", (book) => {
  ["a", "b", "a"].forEach((v, i) => book.setUserInput(0, i + 2, 1, v));
  add(book, { when: "doublon", column: null });
  assert.deepEqual(colored(book), [2, 4]);
  for (const effect of [{ kind: "echelle", colors: ["#ffffff", "#7cc88b"] }, { kind: "echelle", colors: ["#f0938b", "#ffe699", "#7cc88b"] }, { kind: "barres", color: "#8db4ec" }]) {
    C.saveColor(book, 0, range, C.buildRule(range, effect));
    assert.deepEqual(C.readColors(book, 0)[0].effect, effect);
  }
  add(book, { when: "formule", column: null, values: ["$B2>$C2"] });
  assert.deepEqual(C.readColors(book, 0)[0].effect.values, ["=$B2>$C2"]);
  assert.equal(C.readColors(book, 0).at(-1).effect.when, "doublon");
});

test("la règle la plus récente l'emporte, et se modifie à sa place", (book) => {
  book.setUserInput(0, 2, 2, "x");
  add(book, { when: "rempli", look: { ...look, fill: "#d4efd9" } });
  add(book, { when: "egal", values: ["x"] });
  assert.deepEqual(colored(book), [2]);
  const [, old] = C.readColors(book, 0);
  assert.equal(old.effect.when, "rempli");
  C.saveColor(book, 0, range, C.buildRule(range, { ...old.effect, when: "vide" }), old.index);
  assert.deepEqual(C.readColors(book, 0).map((r) => r.effect.when), ["egal", "vide"]);
});

test("valeurs refusées", () => {
  for (const [when, values] of [["egal", [""]], ["plus", ["abc"]], ["entre", ["1", ""]], ["bientot", ["x"]], ["avant", ["12"]], ["formule", [" "]]])
    assert.equal(typeof C.buildRule(range, { kind: "style", column: null, look, when, values }), "string", when);
});

const remove = (book, kind, from, count) => {
  C.keepColors(book, 0, kind === "rows" ? { r1: from, r2: from + count - 1, c1: 1, c2: 16384 } : { r1: 1, r2: 1048576, c1: from, c2: from + count - 1 });
  if (kind === "rows") book.deleteRows(0, from, count);
  else book.deleteColumns(0, from, count);
};
test("supprimer des lignes garde les règles", (book) => {
  ["x", "y", "x", "x"].forEach((v, i) => book.setUserInput(0, i + 2, 2, v));
  add(book, { when: "egal", values: ["x"] });
  add(book, { when: "vide" });
  remove(book, "rows", 1, 2);
  assert.deepEqual(colored(book, 5), [2, 3]);
  assert.deepEqual(C.readColors(book, 0).map((r) => [r.ranges[0].r1, r.effect.when]), [[1, "vide"], [1, "egal"]]);
  remove(book, "rows", 2, 1);
  assert.deepEqual(colored(book, 3), [2]);
  remove(book, "rows", 1, 20);
  assert.equal(C.readColors(book, 0).length, 0);
});
test("supprimer des colonnes garde les règles utiles", (book) => {
  book.setUserInput(0, 2, 2, "x");
  add(book, { when: "egal", values: ["x"] });
  add(book, { when: "egal", values: ["x"], column: null });
  add(book, { when: "rempli", column: 3 });
  remove(book, "columns", 1, 1);
  assert.deepEqual(C.readColors(book, 0).map((r) => [r.effect.when, r.effect.column]), [["rempli", 2], ["egal", null], ["egal", 1]]);
  assert.deepEqual(colored(book), [2]);
  remove(book, "columns", 1, 1);
  assert.deepEqual(C.readColors(book, 0).map((r) => r.effect.column), [1, null]);
});

await server.close();
console.log(failures ? `${failures} échec(s)` : "Tout passe");
process.exit(failures ? 1 : 0);
