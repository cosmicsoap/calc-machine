// Tests de l'interface dans un navigateur, avec le vrai moteur de calcul et de
// faux fichiers (tauri-mock.js). `npm run build` d'abord.
// Navigateur : celui de Playwright, ou CHROME=/chemin/du/navigateur.

import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { preview } from "vite";

const here = (path) => fileURLToPath(new URL(path, import.meta.url));
const server = await preview({ root: here(".."), preview: { port: 4179, strictPort: true } });
const browser = await chromium.launch({ executablePath: process.env.CHROME || undefined });
const only = process.argv[2];
let failures = 0;

async function test(name, run) {
  if (only && !name.includes(only)) return;
  const context = await browser.newContext({ viewport: { width: 1200, height: 800 }, locale: "fr-FR", timezoneId: "Europe/Paris" });
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.addInitScript({ path: here("tauri-mock.js") });
  await page.goto("http://localhost:4179");
  await page.waitForSelector(".tab-row.active");
  try {
    await run(page, tools(page));
    assert.deepEqual(errors, [], "erreurs dans la page");
    console.log(`✓ ${name}`);
  } catch (error) {
    failures++;
    console.log(`✗ ${name}\n  ${error.message.split("\n").slice(0, 12).join("\n  ")}`);
    await page.screenshot({ path: here(`resultats/${name.replace(/\W+/g, "-")}.png`) }).catch(() => {});
  }
  await context.close();
}

const tools = (page) => {
  const k = page.keyboard;
  const go = async (cell) => {
    await page.fill("#name-box", cell);
    await page.press("#name-box", "Enter");
  };
  return {
    k,
    go,
    /** Écrit des valeurs vers le bas à partir d'une cellule. */
    async type(cell, ...values) {
      await go(cell);
      for (const v of values) {
        await k.type(v);
        await k.press("Enter");
      }
    },
    /** Contenu d'une cellule (formule comprise). */
    async content(cell) {
      await go(cell);
      return page.inputValue("#formula");
    },
    /** Valeur affichée, lue par une copie. */
    async shown(cell) {
      await go(cell);
      await k.press("Control+c");
      return page.evaluate(() => navigator.clipboard.readText());
    },
    menu: async (...labels) => {
      await page.locator(".menubar-item", { hasText: labels[0] }).click();
      for (const [i, label] of labels.slice(1).entries()) {
        const item = page.locator(".menu-item:visible", { has: page.locator(`.label:text-is("${label}")`) }).last();
        if (i < labels.length - 2) await item.hover();
        else await item.click();
      }
    },
    /** Centre d'une cellule de la première page, sans mise en forme. */
    at: async (column, row) => {
      const box = await page.locator("#grid").boundingBox();
      return [box.x + 46 + (column - 0.5) * 90, box.y + 24 + (row - 0.5) * 25];
    },
    saved: () => page.waitForFunction(() => !/Enregistrement/.test(document.querySelector("#save-status").textContent)),
  };
};

await test("saisie et formules en français", async (page, { type, shown, content }) => {
  await type("A1", "12,5", "3", "=somme(a1:a2");
  assert.equal(await shown("A3"), "15,5");
  assert.equal(await content("A3"), "=SOMME(A1:A2)");
  await type("B1", "=SI(A1>10;\"grand\";\"petit\")");
  assert.equal(await shown("B1"), "grand");
});

await test("recalcul après modification", async (page, { type, shown }) => {
  await type("A1", "1", "=A1*10");
  await type("A1", "5");
  assert.equal(await shown("A2"), "50");
});

await test("clavier : Tab, Entrée, flèches, Échap, F2", async (page, { k, go, content }) => {
  await go("B2");
  for (const v of ["a", "b"]) {
    await k.type(v);
    await k.press("Tab");
  }
  await k.type("c");
  await k.press("Enter");
  assert.equal(await page.inputValue("#name-box"), "B3");
  await k.type("bas");
  await k.press("ArrowRight");
  assert.equal(await page.inputValue("#name-box"), "C3");
  await k.type("non");
  await k.press("Escape");
  assert.equal(await content("C3"), "");
  await go("B3");
  await k.press("F2");
  await k.press("ArrowLeft");
  await k.type("X");
  await k.press("Enter");
  assert.equal(await content("B3"), "baXs");
  assert.equal(await content("D2"), "c");
});

await test("accents composés dès la première touche", async (page, { go, content }) => {
  await go("A1");
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Input.imeSetComposition", { text: "^", selectionStart: 1, selectionEnd: 1 });
  await cdp.send("Input.insertText", { text: "ê" });
  await page.keyboard.type("tre");
  await page.keyboard.press("Enter");
  assert.equal(await content("A1"), "être");
});

await test("citer une plage à la souris dans une formule", async (page, { type, go, k, at, shown }) => {
  await type("A1", "1", "2", "3");
  await go("C1");
  await k.type("=SOMME(");
  await page.mouse.move(...(await at(1, 1)));
  await page.mouse.down();
  await page.mouse.move(...(await at(1, 2)));
  await page.mouse.move(...(await at(1, 3)));
  await page.mouse.up();
  assert.equal(await page.inputValue("#formula"), "=SOMME(A1:A3");
  await k.press("Enter");
  assert.equal(await shown("C1"), "6");
});

await test("barre de formule", async (page, { go, k, content }) => {
  await go("A1");
  await page.click("#formula");
  await k.type("=1+1");
  await k.press("Enter");
  assert.equal(await content("A1"), "=1+1");
});

await test("copier, couper, coller", async (page, { type, go, k, shown, content }) => {
  await type("A1", "4", "=A1*2");
  await go("A1:A2");
  await k.press("Control+c");
  await go("C5");
  await k.press("Control+v");
  assert.equal(await content("C6"), "=C5*2");
  await go("A1");
  await k.press("Control+x");
  await go("E1");
  await k.press("Control+v");
  assert.equal(await content("A1"), "");
  assert.equal(await content("A2"), "=E1*2");
  await page.evaluate(() => navigator.clipboard.writeText("x\t1,5\ny\t2,5"));
  await go("G1");
  await k.press("Control+v");
  assert.equal(await shown("H2"), "2,5");
});

await test("recopie avec la poignée", async (page, { type, go, at, shown }) => {
  await type("A1", "1", "2");
  await go("A1:A2");
  const [x, y] = await at(1, 2);
  await page.mouse.move(x + 45, y + 12);
  await page.mouse.down();
  await page.mouse.move(...(await at(1, 4)));
  await page.mouse.move(...(await at(1, 5)));
  await page.mouse.up();
  assert.equal(await shown("A5"), "5");
});

await test("mise en forme, annuler et rétablir", async (page, { type, go, k, menu, shown }) => {
  await type("A1", "1234,5");
  await go("A1");
  await page.click('[data-action="euro"]');
  assert.match(await shown("A1"), /^1\s234,50\s€$/);
  await go("A1");
  await page.click('[data-action="fewerDecimals"]');
  assert.match(await shown("A1"), /^1\s23[45],[05]\s€$/);
  await go("A1");
  await k.press("Control+b");
  assert.equal(await page.getAttribute('[data-action="bold"]', "aria-pressed"), "true");
  await k.press("Control+z");
  assert.equal(await page.getAttribute('[data-action="bold"]', "aria-pressed"), "false");
  await k.press("Control+Shift+z");
  assert.equal(await page.getAttribute('[data-action="bold"]', "aria-pressed"), "true");
  await menu("Format", "Effacer la mise en forme");
  assert.equal(await shown("A1"), "1234,5");
});

await test("lignes, colonnes et volets", async (page, { type, go, menu, content }) => {
  await type("B2", "x", "=B2");
  await go("B2");
  await menu("Insertion", "Insérer une ligne au-dessus");
  assert.equal(await content("B4"), "=B3");
  await go("A1");
  await menu("Édition", "Supprimer les colonnes");
  assert.equal(await content("A4"), "=A3");
  await menu("Affichage", "Figer", "La première ligne");
  await go("A500");
  assert.equal(await content("A3"), "x");
});

await test("feuilles : ajouter, renommer, formule entre feuilles, supprimer", async (page, { type, k, shown }) => {
  await type("A1", "7");
  await page.click("#sheet-add");
  await page.locator(".tab-row.active").dblclick();
  await k.type("Résumé");
  await k.press("Enter");
  assert.equal(await page.locator(".tab-row.active .tab-title").textContent(), "Résumé");
  await type("A1", "=Feuil1!A1+1");
  assert.equal(await shown("A1"), "8");
  await page.locator(".tab-row.active .more").click();
  await page.locator(".menu-item", { hasText: "Supprimer" }).click();
  await page.locator("#message button.primary").click();
  await page.waitForFunction(() => document.querySelectorAll(".tab-row").length === 1);
  assert.equal(await shown("A1"), "7");
});

await test("brouillon, enregistrer sous, réouverture", async (page, { type, saved, k, shown }) => {
  await type("A1", "gardé");
  await saved();
  await page.reload();
  await page.waitForSelector(".tab-row.active");
  // Les faux fichiers ne survivent pas au rechargement : classeur neuf, sans erreur.
  assert.equal(await shown("A1"), "");
  await type("A1", "budget");
  await page.evaluate(() => (window.__dialog = "/moi/Budget été.calc"));
  await k.press("Control+s");
  await page.waitForFunction(() => document.querySelector("#file-name").textContent === "Budget été");
  await type("A2", "suite");
  await page.waitForFunction(() => document.querySelector("#save-status").textContent === "Enregistré");
  assert.deepEqual(await page.evaluate(() => [...window.__files.keys()]), ["/moi/Budget été.calc"]);
  await k.press("Control+w");
  assert.equal(await page.textContent("#file-name"), "Sans titre");
  await k.press("Control+o");
  await page.waitForFunction(() => document.querySelector("#file-name").textContent === "Budget été");
  assert.equal(await shown("A2"), "suite");
});

await test("ouvrir un Excel crée une copie et annonce les pertes", async (page, { type, saved, k, shown }) => {
  await type("A1", "origine");
  await saved();
  await page.evaluate(() => {
    window.__files.set("/moi/Ventes.xlsx", window.__files.get("/brouillons/1.calc"));
    window.__before = window.__files.get("/moi/Ventes.xlsx");
    window.__dialog = "/moi/Ventes.xlsx";
  });
  await k.press("Control+o");
  await page.waitForSelector("#message[open]");
  assert.match(await page.textContent("#message-body"), /1 graphique/);
  await page.click("#message button.primary");
  assert.equal(await shown("A1"), "origine");
  await type("A1", "changé");
  await saved();
  assert.ok(await page.evaluate(() => window.__files.get("/moi/Ventes.xlsx") === window.__before));
  assert.match(await page.textContent("#save-status"), /Brouillon/);
});

await test("un échec d'enregistrement se voit", async (page, { type }) => {
  await page.evaluate(() => (window.__fail = true));
  await type("A1", "x");
  await page.waitForFunction(() => /Échec/.test(document.querySelector("#save-status").textContent));
  await page.evaluate(() => (window.__fail = false));
  await type("A2", "y");
  await page.waitForFunction(() => /Brouillon/.test(document.querySelector("#save-status").textContent));
});

await browser.close();
await server.close();
console.log(failures ? `${failures} échec(s)` : "Tout passe");
process.exit(failures ? 1 : 0);
