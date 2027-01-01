// Tests de l'interface dans un navigateur, avec le vrai moteur de calcul et de
// faux fichiers (tauri-mock.js). `npm run build` d'abord.
// Navigateur : celui de Playwright, ou CHROME=/chemin/du/navigateur.

import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { preview } from "vite";

const here = (path) => fileURLToPath(new URL(path, import.meta.url));
const server = await preview({ root: here(".."), preview: { port: 4179, strictPort: true } });
const browser = await chromium.launch({ executablePath: process.env.CHROME || undefined });
const only = process.argv[2];
const { IMAGES } = process.env;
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

await test("coller un tableau : lignes vides et inégales", async (page, { go, k, content }) => {
  await page.evaluate(() => navigator.clipboard.writeText('Titre, "long"\r\n\r\nNom\tVille\tNote\r\n"a\nb"\tLyon\r\n\t\t=1+1\r\n'));
  await go("B2");
  await k.press("Control+v");
  const found = [];
  for (const cell of ["B2", "C2", "B3", "B4", "D4", "B5", "C5", "D5", "B6", "D6", "B7"]) found.push(await content(cell));
  assert.deepEqual(found, ['Titre, "long"', "", "", "Nom", "Note", "a\nb", "Lyon", "", "", "=1+1", ""]);
});

await test("fusionner des cellules remplies : demande, puis s'annule en une fois", async (page, { type, go, menu, content, k }) => {
  await type("A1", "titre", "autre");
  await go("A1:B2");
  await menu("Format", "Fusionner les cellules");
  assert.match(await page.textContent("#message-body"), /Seul le contenu de A1/);
  await page.click("#message button.primary");
  assert.equal(await content("A1"), "titre");
  await go("A2");
  assert.equal(await page.inputValue("#name-box"), "A1"); // A2 fait partie de A1
  await k.press("Control+z");
  assert.equal(await content("A2"), "autre");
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
  await page.locator(".menu-item", { has: page.locator('.label:text-is("Feuille")') }).last().click();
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
  await page.waitForFunction(() => document.activeElement.matches(".cell-editor"));
  assert.equal(await shown("A1"), "origine");
  await type("A1", "changé");
  await saved();
  assert.ok(await page.evaluate(() => window.__files.get("/moi/Ventes.xlsx") === window.__before));
  assert.match(await page.textContent("#save-status"), /^Copie de « Ventes\.xlsx » · Brouillon/);
});

await test("renommer un classeur et le montrer dans son dossier", async (page, { type, k, menu, saved }) => {
  const name = () => page.textContent("#file-name");
  await type("A1", "budget");
  // Un brouillon n'a pas de fichier : renommer l'enregistre.
  await page.evaluate(() => (window.__dialog = "/moi/Budget.calc"));
  await page.click("#file-name");
  await page.waitForFunction(() => document.querySelector("#file-name").textContent === "Budget");
  await menu("Fichier", "Renommer…");
  assert.equal(await page.inputValue("#new-name"), "Budget");
  await k.type("Budget 2027");
  await k.press("Enter");
  await page.waitForFunction(() => document.querySelector("#file-name").textContent === "Budget 2027");
  await type("A2", "suite");
  await page.waitForFunction(() => document.querySelector("#save-status").textContent === "Enregistré");
  assert.deepEqual(await page.evaluate(() => [...window.__files.keys()]), ["/moi/Budget 2027.calc"]);
  assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem("cm.recents"))), ["/moi/Budget 2027.calc"]);
  await menu("Fichier", "Afficher dans le dossier");
  assert.equal(await page.evaluate(() => window.__revealed), "/moi/Budget 2027.calc");
  // Nom déjà pris : rien ne change.
  await page.evaluate(() => window.__files.set("/moi/Pris.calc", new Uint8Array()));
  await page.click("#file-name");
  await k.type("Pris");
  await k.press("Enter");
  await page.waitForFunction(() => document.querySelector("#message-body").textContent.includes("existe déjà"));
  await k.press("Enter");
  assert.equal(await name(), "Budget 2027");
});

await test("coller sans mise en forme : valeurs entières, sans formule", async (page, { type, go, k, menu, content }) => {
  await type("A1", "1234,56789", "=A1/3", "31/12/2026", "'007", '="a"&"b"');
  await page.click("#name-box");
  await go("A1:A5");
  await k.press("Control+b");
  await k.press("Control+c");
  await go("C1");
  await menu("Édition", "Coller sans mise en forme");
  const pasted = async (c) => [await content(`${c}1`), await content(`${c}2`), await content(`${c}3`), await content(`${c}4`), await content(`${c}5`)];
  await page.waitForTimeout(200);
  const wanted = ["1234,56789", "411,52263", "31/12/2026", "'007", "'ab"];
  assert.deepEqual(await pasted("C"), wanted);
  const bold = () => page.locator('#toolbar [data-action="bold"]').evaluate((b) => b.className + b.getAttribute("aria-pressed"));
  await go("A1");
  const yes = await bold();
  await go("C1");
  assert.notEqual(await bold(), yes);
  await k.press("Control+z");
  assert.equal(await content("C2"), "");
  // Le clavier, une seconde fois, après des modifications.
  await go("E1");
  await k.press("Control+Shift+V");
  await page.waitForTimeout(200);
  assert.deepEqual(await pasted("E"), wanted);
});

await test("styles : appliquer, modifier partout, créer, supprimer", async (page, { type, go, k, menu }) => {
  const look = async (cell) => {
    await go(cell);
    return page.evaluate(() => [document.querySelector('[data-action="bold"]').className, document.querySelector("#font-size").value].join("/"));
  };
  await type("A1", "Mes dépenses", "Loyer", "Total");
  await type("B2", "650,5", "650,5");
  await go("A3:B3");
  const before = await look("A3");
  await go("A3:B3");
  await menu("Format", "Styles", "Total");
  const height = () => page.evaluate(() => getComputedStyle(document.querySelector(".cell-editor")).height);
  const row = async () => (await go("A3"), height());
  const tall = await row();
  await go("A9");
  assert.equal(tall, await height(), "un style de taille ordinaire n'agrandit pas la ligne");
  assert.notEqual(await look("B3"), before);
  await page.locator(".tab-row").first().waitFor();
  // Une colonne entière : le format des nombres, sans toucher au reste.
  await go("B1:B1048576");
  await menu("Format", "Styles", "Montant");
  const total = await look("B3");
  await k.press("Control+c");
  assert.match(await page.evaluate(() => navigator.clipboard.readText()), /650,50\s?€/);
  await go("A1");
  await menu("Format", "Styles", "Titre");
  assert.match(await look("A1"), /\/18$/);
  // Modifier « Total » change les cellules qui l'ont, en une seule étape.
  await menu("Format", "Styles", "Modifier les styles…");
  if (IMAGES) await page.screenshot({ path: `${IMAGES}/styles.png` });
  await page.locator(".color-rules li", { hasText: "Total" }).locator('[value="edit"]').click();
  await page.fill("#style-size", "20");
  await page.evaluate(() => {
    const fill = document.querySelector("#style-fill");
    fill.value = "#d4efd9";
    fill.dispatchEvent(new Event("input", { bubbles: true }));
  });
  if (IMAGES) await page.screenshot({ path: `${IMAGES}/style.png` });
  await page.click("#message button.primary");
  await page.locator("#message-title", { hasText: /^Styles$/ }).waitFor();
  await k.press("Escape");
  assert.match(await look("A3"), /\/20$/);
  assert.match(await look("B3"), /\/20$/, "« Montant » n'a pas fait perdre « Total »");
  if (IMAGES) await page.screenshot({ path: `${IMAGES}/styles2.png` });
  await k.press("Control+z");
  assert.equal(await look("A3"), total);
  // Un style à soi, à partir d'une cellule.
  await go("A2");
  await k.press("Control+i");
  await menu("Format", "Styles", "Créer un style avec cette cellule…");
  await page.fill("#style-name", "total");
  await page.click("#message button.primary");
  await page.waitForFunction(() => /s'appelle déjà/.test(document.querySelector(".form-error").textContent));
  await page.fill("#style-name", "Payé");
  await page.click("#message button.primary");
  await go("B2");
  await menu("Format", "Styles", "Payé");
  const checked = () => page.evaluate(() => [...document.querySelectorAll(".menu-item")].filter((e) => e.textContent.includes("Payé")).length);
  await page.locator(".menubar-item", { hasText: "Format" }).click();
  await page.locator(".menu-item", { has: page.locator('.label:text-is("Styles")') }).hover();
  assert.ok(await checked());
  await k.press("Escape");
  await k.press("Escape");
  await menu("Format", "Styles", "Modifier les styles…");
  await page.locator(".color-rules li", { hasText: "Payé" }).locator('[value="delete"]').click();
  await page.waitForFunction(() => ![...document.querySelectorAll(".color-rules li")].some((e) => e.textContent.includes("Payé")));
});

await test("zoom, plein écran et date du jour", async (page, { go, k, menu, content }) => {
  const zoom = () => page.inputValue("#zoom");
  await menu("Affichage", "Zoom", "Zoom avant");
  assert.equal(await zoom(), "1.25");
  await k.press("Control+-");
  await k.press("Control+-");
  assert.equal(await zoom(), "0.9");
  await k.press("Control+0");
  assert.equal(await zoom(), "1");
  await menu("Affichage", "Zoom", "150 %");
  assert.equal(await zoom(), "1.5");
  await menu("Affichage", "Plein écran");
  assert.equal(await page.evaluate(() => window.__fullscreen), true);
  await k.press("F11");
  await page.waitForFunction(() => window.__fullscreen === false);
  const today = new Date().toLocaleDateString("fr-FR", { timeZone: "Europe/Paris" });
  await go("B2");
  await menu("Insertion", "Date du jour");
  assert.equal(await content("B2"), today);
  await go("B3");
  await k.press("Control+;");
  assert.equal(await content("B3"), today);
  // Dans une table : seulement là où une date a un sens.
  await menu("Insertion", "Table");
  await page.waitForSelector("#table-view:not([hidden])");
  await k.press("Control+;");
  await page.waitForFunction((t) => document.querySelector("#table-view").textContent.includes(t), today);
});

await test("fichiers récents", async (page, { type, saved, k, shown, menu }) => {
  const recents = async () => {
    await menu("Fichier");
    await page.locator(".menu-item", { hasText: "Fichiers récents" }).hover();
  };
  await recents();
  assert.ok(await page.locator(".menu-item", { hasText: "Aucun fichier récent" }).isVisible());
  await k.press("Escape");
  await type("A1", "un");
  await saved();
  await page.evaluate(() => {
    for (const name of ["Budget.calc", "Suivi.xlsx"]) window.__files.set(`/moi/${name}`, window.__files.get("/brouillons/1.calc"));
  });
  for (const name of ["Budget.calc", "Suivi.xlsx"]) {
    await page.evaluate((n) => (window.__dialog = `/moi/${n}`), name);
    await k.press("Control+o");
    await page.waitForFunction((n) => document.querySelector("#file-name").textContent === n, name.split(".")[0]);
    if (name.endsWith("xlsx")) await page.click("#message button.primary");
  }
  await recents();
  if (process.env.IMAGES) await page.screenshot({ path: `${process.env.IMAGES}/recents.png` });
  assert.deepEqual(await page.locator(".submenu:visible .label").allInnerTexts(), ["Suivi.xlsx\n/moi", "Budget.calc\n/moi", "Vider la liste"]);
  await page.locator(".submenu .menu-item", { hasText: "Budget.calc" }).click();
  await page.waitForFunction(() => document.querySelector("#file-name").textContent === "Budget");
  assert.equal(await shown("A1"), "un");
  // Un fichier disparu le dit et sort de la liste.
  await page.evaluate(() => window.__files.delete("/moi/Suivi.xlsx"));
  await recents();
  await page.locator(".submenu .menu-item", { hasText: "Suivi.xlsx" }).click();
  await page.waitForSelector("#message[open]");
  assert.match(await page.textContent("#message-body"), /Suivi\.xlsx.*introuvable/);
  await k.press("Escape");
  await recents();
  assert.equal(await page.locator(".submenu:visible .menu-item").count(), 2);
  await page.locator(".submenu .menu-item", { hasText: "Vider la liste" }).click();
  await recents();
  assert.ok(await page.locator(".menu-item", { hasText: "Aucun fichier récent" }).isVisible());
});

await test("CSV : aperçu, ouverture et export", async (page, { type, saved, k, shown, menu }) => {
  await type("A1", "contenu", "a", "b");
  await saved();
  await page.evaluate(() => {
    window.__files.set("/moi/prix.csv", window.__files.get("/brouillons/1.calc"));
    window.__dialog = "/moi/prix.csv";
  });
  const open = async () => {
    await k.press("Control+o");
    await page.waitForSelector("#message[open]");
  };
  await open();
  assert.equal(await page.textContent(".csv-preview tr:nth-child(2) td"), "<b>Vis</b>");
  assert.match(await page.textContent("#csv-size"), /1.200 lignes, 2 colonnes/);
  assert.equal(await page.inputValue("#csv-decimal"), ",");
  await page.selectOption("#csv-separator", ",");
  await page.waitForFunction(() => document.querySelector("#csv-decimal").value === ".");
  await page.locator("#message button", { hasText: "Annuler" }).click();
  assert.equal(await page.locator(".doc-tab").count(), 1);
  await open();
  await page.uncheck("#csv-convert");
  await page.click("#message button.primary");
  await page.waitForFunction(() => document.querySelector("#file-name").textContent === "prix");
  assert.deepEqual(await page.evaluate(() => window.__csv), { separateur: ";", decimale: ",", texte: true });
  assert.equal(await shown("A1"), "contenu");
  await saved();
  assert.match(await page.textContent("#save-status"), /Brouillon/);

  await page.evaluate(() => (window.__dialog = "/moi/été"));
  await menu("Fichier", "Exporter la feuille en CSV…");
  await page.selectOption("#csv-separator", ",");
  await page.click("#message button.primary");
  await page.waitForFunction(() => window.__csv.feuille);
  assert.deepEqual(await page.evaluate(() => window.__csv), {
    chemin: encodeURIComponent("/moi/été.csv"),
    feuille: "0",
    separateur: "%2C",
    affichees: "0",
  });
});

await test("PDF : pages, titres répétés, sélection", async (page, { go, k, menu }) => {
  const lines = ["Nom\tDate", ...Array.from({ length: 80 }, (_, i) => `Élodie ${i}\t31/12/2026`)];
  await page.evaluate((t) => navigator.clipboard.writeText(t), lines.join("\n"));
  await go("A1");
  await k.press("Control+v");
  await menu("Affichage", "Figer", "La première ligne");
  const make = async (options) => {
    await page.evaluate(() => ((window.__pdf = null), (window.__dialog = "/moi/Liste")));
    await k.press("Control+Shift+P");
    await page.waitForSelector(".pdf-form");
    for (const [id, value] of Object.entries(options)) await page.selectOption(`#pdf-${id}`, value);
    await page.click("#message button.primary");
    await page.waitForFunction(() => window.__pdf);
    await page.waitForFunction(() => /PDF enregistré/.test(document.querySelector("#message-title").textContent));
    await page.click("#message button.primary");
    const { pages, polices } = await page.evaluate(() => window.__pdf);
    assert.deepEqual(polices[0], { famille: "Lexend", graisse: 300, italique: false });
    return pages.map((p) => ({ ...p, texts: p.traces.filter((t) => t.t === "x").map((t) => t.s) }));
  };
  const pages = await make({});
  assert.equal(pages.length, 3);
  assert.ok(pages[0].largeur < pages[0].hauteur);
  for (const p of pages) assert.equal(p.texts[0], "Nom");
  // Chaque ligne une fois, et une date collée tient dans sa colonne.
  const all = pages.flatMap((p) => p.texts);
  for (let i = 0; i < 80; i++) assert.equal(all.filter((t) => t === `Élodie ${i}`).length, 1);
  assert.equal(all.filter((t) => t === "31/12/2026").length, 80);
  assert.ok(pages[2].texts.includes("3 / 3"));
  assert.equal((await make({ fit: "page" })).length, 1);
  await go("A2:B3");
  const [part, ...rest] = await make({ zone: "range", orientation: "landscape" });
  assert.equal(rest.length, 0);
  assert.deepEqual(part.texts, ["Élodie 0", "31/12/2026", "Élodie 1", "31/12/2026"]);
  assert.ok(part.largeur > part.hauteur);
});

await test("imprimer : mêmes pages, une par feuille de papier", async (page, { go, k }) => {
  const lines = ["Nom & co\tDate", ...Array.from({ length: 80 }, (_, i) => `<Élodie> ${i}\t31/12/2026`)];
  await page.evaluate((t) => navigator.clipboard.writeText(t), lines.join("\n"));
  await go("A1");
  await k.press("Control+v");
  await k.press("Control+b");
  const print = async (orientation) => {
    await page.evaluate(() => (window.__printed = window.__pdf = null));
    await k.press("Control+p");
    await page.waitForSelector(".pdf-form");
    await page.selectOption("#pdf-orientation", orientation);
    await page.click("#message button.primary");
    await page.waitForFunction(() => window.__pdf);
    await page.waitForTimeout(100);
    return page.evaluate(() => !!window.__printed);
  };
  // Le Mac imprime le PDF lui-même.
  await page.evaluate(() => (window.__mac = true));
  assert.equal(await print("portrait"), false);
  assert.equal(await page.locator("#paper").count(), 0);
  await page.evaluate(() => (window.__mac = false));
  for (const [orientation, count] of [["portrait", 2], ["landscape", 3]]) {
    assert.equal(await print(orientation), true);
    assert.equal(await page.locator("#paper svg:visible").count(), 0, "rien à l'écran");
    const pdf = await page.pdf({ preferCSSPageSize: true, printBackground: true });
    if (IMAGES) writeFileSync(`${IMAGES}/papier-${orientation}.pdf`, pdf);
    const sizes = [...pdf.toString("latin1").matchAll(/\/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/g)].map((m) => Number(m[1]) > Number(m[2]));
    assert.equal(sizes.length, await page.locator(".paper-page").count());
    assert.ok(sizes.length >= count && sizes.every((wide) => wide === (orientation === "landscape")), String(sizes));
    assert.ok((await page.locator("#paper text").allTextContents()).includes("<Élodie> 79"));
  }
});

await test("sauvegardes : versions, comparaison, retour, dossier et réglage", async (page, { type, saved, k, shown, menu }) => {
  const history = () => menu("Fichier", "Historique des versions…").then(() => page.waitForSelector(".history-form"));
  const backups = () => menu("Fichier", "Sauvegardes de sécurité…").then(() => page.waitForSelector(".backups-form"));
  const press = async (label) => {
    await page.locator("#message button", { hasText: label }).click();
    await page.waitForTimeout(80);
  };
  await type("A1", "avant", "reste");
  await saved();
  assert.equal(await page.evaluate(() => window.__backups), undefined); // pas pour un brouillon
  await history();
  assert.match(await page.textContent(".history-detail"), /pas encore de nom/);
  assert.ok(await page.locator('#message-buttons [value="restore"]').isDisabled());
  await press("Fermer");
  await page.evaluate(() => (window.__dialog = "/moi/Budget.calc"));
  await k.press("Control+s");
  await page.waitForFunction(() => document.querySelector("#file-name").textContent === "Budget");
  assert.equal(await page.evaluate(() => window.__backups), "");
  await page.evaluate(() => {
    window.__files.set("/copies/Budget.calc", window.__files.get("/moi/Budget.calc"));
    window.__copies = [{ jour: "2026-12-17", heure: "10:42", nom: "", chemin: "/copies/Budget.calc", taille: 20480 }];
  });
  await type("A1", "après");
  await type("B2", "12");
  await saved();
  await history();
  assert.match(await page.textContent(".history-list"), /Jeudi 17 décembre 202610 h 4220 Ko/);
  await page.waitForSelector(".history-detail h4");
  assert.deepEqual(await page.locator(".history-detail li").allTextContents(), ["A1 : « avant » → « après »", "B2 : vide → « 12 »"]);
  if (IMAGES) await page.screenshot({ path: `${IMAGES}/versions.png` });
  await press("Ouvrir une copie");
  await page.waitForFunction(() => document.querySelector("#file-name").textContent === "Budget (jeudi 17 décembre 2026 à 10 h 42)");
  assert.equal(await shown("A1"), "avant");
  await page.locator(".doc-tab", { hasText: /^Budget×$/ }).click();
  assert.equal(await shown("A1"), "après");
  // Garder une version, puis revenir à l'ancienne.
  await history();
  await page.fill("#history-name", "Bonne version");
  await page.press("#history-name", "Enter");
  await page.waitForSelector(".history-list .named");
  await page.waitForFunction(() => /Aucune différence/.test(document.querySelector(".history-detail").textContent));
  await page.locator(".history-list li", { hasText: "10 h 42" }).click();
  await page.waitForSelector(".history-detail h4");
  await press("Revenir à cette version");
  assert.equal(await page.textContent("#file-name"), "Budget");
  assert.equal(await shown("A1"), "avant");
  assert.equal(await shown("A2"), "reste");
  await saved();
  await history();
  await page.waitForSelector(".history-detail button");
  assert.match(await page.textContent(".history-list"), /Avant le retour à la version « jeudi 17 décembre 2026 à 10 h 42 ».*Bonne version/);
  await press("Supprimer cette version");
  assert.equal(await page.locator(".history-list .named").count(), 1);
  // Réglages.
  await press("Réglages");
  await page.evaluate(() => (window.__dialog = "/Volumes/Clé été"));
  await press("Changer de dossier");
  await page.waitForFunction(() => document.querySelector(".backups-folder").textContent.includes("Clé été"));
  await press("Fermer");
  await page.evaluate(() => (window.__backupFails = true));
  await type("A2", "x");
  await page.waitForFunction(() => /sans copie/.test(document.querySelector("#save-status").textContent));
  assert.equal(await page.evaluate(() => window.__backups), encodeURIComponent("/Volumes/Clé été"));
  await backups();
  assert.match(await page.textContent(".backups-error"), /Clé USB absente/);
  await page.uncheck("#backups-on");
  await page.click("#message button.primary");
  await page.evaluate(() => (window.__backupFails = false));
  await type("A2", "y");
  await page.waitForFunction(() => document.querySelector("#save-status").textContent === "Enregistré");
  assert.equal(await page.evaluate(() => window.__backups), undefined);
});

await test("revenir à une version garde la feuille affichée", async (page, { type, saved, k, menu, shown }) => {
  await menu("Insertion", "Feuille");
  await type("A1", "avant");
  await page.evaluate(() => (window.__dialog = "/moi/Budget.calc"));
  await k.press("Control+s");
  await page.waitForFunction(() => document.querySelector("#file-name").textContent === "Budget");
  await page.evaluate(() => {
    window.__files.set("/copies/Budget.calc", window.__files.get("/moi/Budget.calc"));
    window.__copies = [{ jour: "2026-12-17", heure: "10:42", nom: "", chemin: "/copies/Budget.calc", taille: 20480 }];
  });
  await type("A1", "après");
  await saved();
  await menu("Fichier", "Historique des versions…");
  await page.waitForSelector(".history-detail h4");
  await page.locator("#message button", { hasText: "Revenir à cette version" }).click();
  await page.waitForTimeout(100);
  assert.equal(await page.locator(".tab-row.active .tab-title").textContent(), "Feuil2");
  assert.equal(await shown("A1"), "avant");
  // Export Excel : un message dit où est le fichier.
  await page.evaluate(() => (window.__dialog = "/moi/Copie"));
  await menu("Fichier", "Exporter en Excel (.xlsx)…");
  await page.waitForFunction(() => /Fichier Excel enregistré/.test(document.querySelector("#message-title").textContent));
  assert.match(await page.textContent("#message-body"), /Copie\.xlsx/);
});

await test("un échec d'enregistrement se voit", async (page, { type }) => {
  await page.evaluate(() => (window.__fail = true));
  await type("A1", "x");
  await page.waitForFunction(() => /Échec/.test(document.querySelector("#save-status").textContent));
  await page.evaluate(() => (window.__fail = false));
  await type("A2", "y");
  await page.waitForFunction(() => /Brouillon/.test(document.querySelector("#save-status").textContent));
});

await test("volets figés : les colonnes défilées ne les recouvrent pas", async (page, { type, go }) => {
  await type("A2", "un", "deux", "trois");
  await type("B2", "x", "y", "z");
  for (const c of ["C", "D", "E"]) await type(`${c}1`, `Titre ${c}`, `texte assez long pour déborder ${c}`, `autre ${c}`);
  await go("C1");
  await page.locator('[data-action="bold"]').click();
  await page.locator("#fill-color").evaluate((e) => {
    e.value = "#202a35";
    e.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await go("B1");
  await page.locator(".menubar-item", { hasText: "Affichage" }).click();
  await page.locator(".menu-item", { hasText: "Figer" }).hover();
  await page.locator(".menu-item", { hasText: "Jusqu'à la ligne" }).click();
  await go("H9");
  const box = await page.locator("#grid").boundingBox();
  const shot = async (left) => {
    await page.locator("#grid").evaluate((e, x) => (e.scrollLeft = x), left);
    await page.waitForTimeout(100);
    // En-têtes, puis colonnes A et B (90 px chacune), sans le trait de séparation.
    return (await page.screenshot({ clip: { x: box.x, y: box.y, width: 46 + 178, height: 140 } })).toString("base64");
  };
  const still = await shot(0);
  for (const left of [35, 100, 230]) assert.equal(await shot(left), still, `défilé de ${left} px`);
});

const createList = async (page, text, { range = false, strict = true } = {}) => {
  await page.locator(".menubar-item", { hasText: "Insertion" }).click();
  await page.locator(".menu-item", { hasText: "Liste déroulante" }).click();
  await page.fill(range ? "#list-range" : "#list-values", text);
  await page.setChecked("#list-strict", strict);
  await page.click("#message button.primary");
  await page.waitForTimeout(100);
};
const clickArrow = async (page, column, row) => {
  const box = await page.locator("#grid").boundingBox();
  await page.mouse.click(box.x + 46 + 90 * column - 9, box.y + 24 + 25 * (row - 0.5));
};

await test("liste déroulante : créer, choisir, refuser", async (page, { go, k, content }) => {
  await go("B2:B5");
  await createList(page, "Écarté\nPostulé\nEn attente");
  await clickArrow(page, 2, 3);
  assert.deepEqual(await page.locator(".choice-menu .label").allTextContents(), ["Écarté", "Postulé", "En attente"]);
  await page.locator(".choice-menu .menu-item", { hasText: "Postulé" }).click();
  assert.equal(await content("B3"), "Postulé");
  // Au clavier : la saisie filtre, sans tenir compte des accents.
  await go("B4");
  await k.type("eca");
  assert.deepEqual(await page.locator(".choice-menu .label").allTextContents(), ["Écarté"]);
  await k.press("Enter");
  assert.equal(await content("B4"), "Écarté");
  await go("B4");
  await k.press("Alt+ArrowDown");
  await k.press("ArrowDown");
  await k.press("Enter");
  assert.equal(await content("B4"), "Postulé");
  await go("B5");
  await k.type("autre");
  await k.press("Enter");
  assert.match(await page.textContent("#message-body"), /«\sautre\s» n'est pas dans la liste/);
  await page.click("#message button.primary");
  assert.equal(await content("B5"), "");
  // La poignée de recopie étend la liste, et le copier-coller l'emporte ailleurs.
  const labels = () => page.locator(".choice-menu .label").allTextContents();
  await go("B4");
  const handle = await page.evaluate(() => { const b = document.querySelector("#grid").getBoundingClientRect(); return [b.x + 46 + 180, b.y + 24 + 100]; });
  await page.mouse.move(...handle);
  await page.mouse.down();
  await page.mouse.move(handle[0] - 20, handle[1] + 90);
  await page.mouse.up();
  await clickArrow(page, 2, 8);
  assert.equal((await labels()).length, 3);
  await k.press("Escape");
  await go("B8");
  await k.press("Control+c");
  await k.press("Control+n");
  await go("A1");
  await k.press("Control+v");
  assert.equal(await content("A1"), "Postulé");
  await clickArrow(page, 1, 1);
  assert.deepEqual(await labels(), ["Écarté", "Postulé", "En attente"]);
  await k.press("Escape");
  // Hors de la liste, tout est accepté.
  await go("B6");
  await k.type("autre");
  await k.press("Enter");
  assert.equal(await content("B6"), "autre");
});

await test("liste déroulante : plage d'une autre feuille, lignes insérées", async (page, { type, go, k, content }) => {
  const labels = () => page.locator(".choice-menu .label").allTextContents();
  await page.click("#sheet-add");
  await page.locator(".menu-item", { has: page.locator('.label:text-is("Feuille")') }).last().click();
  await type("A1", "Lyon", "Nice");
  await page.locator(".tab-row").first().click();
  await go("C1:C3");
  await createList(page, "Feuil2!A1:A5", { range: true, strict: false });
  await clickArrow(page, 3, 1);
  assert.deepEqual(await labels(), ["Lyon", "Nice"]);
  await k.press("Escape");
  // Une ligne et un choix de plus dans la feuille des choix.
  await page.locator(".tab-row").nth(1).click();
  await go("A2");
  await page.locator(".menubar-item", { hasText: "Insertion" }).click();
  await page.locator(".menu-item", { hasText: "ligne" }).first().click();
  await type("A2", "Metz");
  await page.locator(".tab-row").first().click();
  await go("A1");
  await page.locator(".menubar-item", { hasText: "Insertion" }).click();
  await page.locator(".menu-item", { hasText: "ligne" }).first().click();
  await go("C4");
  await k.press("Alt+ArrowDown");
  assert.deepEqual(await labels(), ["Lyon", "Metz", "Nice"]);
  await k.press("Escape");
  await go("C1");
  await k.press("Alt+ArrowDown");
  assert.equal(await page.locator(".choice-menu").isVisible(), false);
  await go("C2");
  await k.type("Paris");
  await k.press("Enter");
  assert.equal(await content("C2"), "Paris");
  // Retirer la liste d'une seule cellule.
  await go("C3");
  await page.locator(".menubar-item", { hasText: "Insertion" }).click();
  await page.locator(".menu-item", { hasText: "Liste déroulante" }).click();
  assert.equal(await page.inputValue("#list-range"), "Feuil2!A1:A6");
  await page.locator("#message button", { hasText: "Retirer" }).click();
  await page.waitForTimeout(100);
  for (const [cell, on] of [["C2", true], ["C3", false], ["C4", true]]) {
    await go(cell);
    await k.press("Alt+ArrowDown");
    assert.equal(await page.locator(".choice-menu").isVisible(), on, cell);
    await k.press("Escape");
  }
});

const TABLE = [["Nom", "Ville", "Montant"], ["Zoé", "Paris", "30"], ["Élodie", "Lyon", "10"], ["eric", "Paris", "20"], ["Ali", "Nantes", "5"]];
const fill = async (page, k, go, rows = TABLE) => {
  await go("A1");
  await page.evaluate((t) => navigator.clipboard.writeText(t), rows.map((r) => r.join("\t")).join("\n"));
  await k.press("Control+v");
};
/** Bouton de filtre d'une colonne, en première ligne. */
const filterButton = async (page, column) => {
  const box = await page.locator("#grid").boundingBox();
  await page.mouse.click(box.x + 46 + column * 90 - 9, box.y + 24 + 12);
  await page.waitForSelector(".filter-panel");
};
const lines = async (page, k, go, range) => {
  await go(range);
  await k.press("Control+c");
  return (await page.evaluate(() => navigator.clipboard.readText())).split("\n").map((l) => l.trimEnd().replace(/\t/g, "|"));
};

await test("tri : accents, titres gardés, une seule annulation", async (page, { k, go, menu, content }) => {
  await fill(page, k, go);
  await go("D2");
  await k.type("=C2*2");
  await k.press("Enter");
  await go("A3");
  await menu("Données", "Trier de A à Z");
  assert.deepEqual(await lines(page, k, go, "A1:C5"), ["Nom|Ville|Montant", "Ali|Nantes|5", "Élodie|Lyon|10", "eric|Paris|20", "Zoé|Paris|30"]);
  assert.equal(await content("D5"), "=C5*2");
  await k.press("Control+z");
  assert.deepEqual((await lines(page, k, go, "A2:A5")), ["Zoé", "Élodie", "eric", "Ali"]);
  assert.equal(await content("D2"), "=C2*2");
  await k.press("Control+y");
  assert.equal((await lines(page, k, go, "A2:A5"))[0], "Ali");
  // Deux critères.
  await go("A3");
  await menu("Données", "Trier la plage…");
  assert.equal(await page.isChecked("#sort-header"), true);
  await page.selectOption("#sort-column-0", { label: "Ville" });
  await page.selectOption("#sort-column-1", { label: "Montant" });
  await page.selectOption("#sort-order-1", "down");
  await page.click("#message button.primary");
  await page.waitForTimeout(100);
  assert.deepEqual(await lines(page, k, go, "A2:C5"), ["Élodie|Lyon|10", "Ali|Nantes|5", "Zoé|Paris|30", "eric|Paris|20"]);
});

await test("filtre : valeurs, condition, lignes masquées protégées", async (page, { k, go, menu, shown }) => {
  await fill(page, k, go);
  await go("B2");
  const lit = () => page.getAttribute('#toolbar [data-action="filter"]', "aria-pressed");
  for (const on of ["true", "false", "true"]) {
    await k.press("Control+Shift+l");
    assert.equal(await lit(), on);
  }
  await filterButton(page, 2);
  assert.deepEqual(await page.locator(".filter-list label").allTextContents(), ["Lyon", "Nantes", "Paris"]);
  await page.fill(".filter-search", "par");
  await k.press("Enter");
  assert.deepEqual(await lines(page, k, go, "A1:A5"), ["Nom", "Zoé", "eric"]);
  // Le filtre d'une autre colonne ne propose que ce qui reste.
  await filterButton(page, 1);
  assert.deepEqual(await page.locator(".filter-list label").allTextContents(), ["eric", "Zoé"]);
  await page.selectOption(".filter-panel select", "contains");
  await page.fill(".filter-operands input >> nth=0", "É");
  await k.press("Escape");
  // Supprimer les lignes visibles laisse les masquées.
  await go("A2:A4");
  await menu("Édition", "Supprimer les lignes");
  await menu("Données", "Montrer toutes les lignes");
  assert.deepEqual(await lines(page, k, go, "A1:A5"), ["Nom", "Élodie", "Ali"]);
  await go("A1");
  await k.press("Control+z");
  await k.press("Control+z");
  assert.deepEqual(await lines(page, k, go, "A1:A5"), ["Nom", "Zoé", "eric"]);
  await menu("Données", "Montrer toutes les lignes");
  await filterButton(page, 3);
  await page.selectOption(".filter-panel select", "atLeast");
  await page.click(".filter-panel .primary");
  assert.match(await page.textContent(".filter-error"), /valeur/);
  await page.fill(".filter-operands input >> nth=0", "20");
  await page.click(".filter-panel .primary");
  assert.deepEqual(await lines(page, k, go, "A1:A5"), ["Nom", "Zoé", "eric"]);
  await filterButton(page, 3);
  assert.equal(await page.inputValue(".filter-panel select"), "atLeast");
  assert.equal(await page.inputValue(".filter-operands input >> nth=0"), "20");
  await page.locator(".filter-panel [data-sort=up]").click();
  assert.deepEqual(await lines(page, k, go, "A1:A5"), ["Nom", "eric", "Zoé"]);
  // Une ligne ajoutée sous le tableau entre dans le filtre.
  await go("A6");
  await k.type("Bob");
  await k.press("Tab");
  await k.press("Tab");
  await k.type("1");
  await k.press("Enter");
  await menu("Données", "Appliquer de nouveau le filtre");
  assert.deepEqual(await lines(page, k, go, "A1:A7"), ["Nom", "eric", "Zoé"]);
  await menu("Données", "Filtre");
  assert.equal(await shown("A6"), "Bob");
});

await test("rechercher et remplacer", async (page, { k, go, menu, shown, content, type }) => {
  await fill(page, k, go);
  await type("E1", '=A3&" paris"');
  await go("A1");
  await k.press("Control+f");
  await page.fill("#find-input", "elo");
  assert.equal(await page.textContent("#find-count"), "1 sur 2");
  assert.equal(await page.inputValue("#name-box"), "E1");
  await k.press("Enter");
  assert.equal(await page.inputValue("#name-box"), "A3");
  await page.check("#find-exact");
  assert.equal(await page.textContent("#find-count"), "Aucun résultat");
  await page.uncheck("#find-exact");
  await page.fill("#find-input", "paris");
  await page.fill("#replace-input", "Brest");
  await page.locator("[data-find=replaceAll]").click();
  assert.match(await page.textContent("#find-count"), /^2 cellules modifiées, 1 laissée/);
  assert.equal(await content("E1"), '=A3&" paris"');
  assert.deepEqual(await lines(page, k, go, "B2:B5"), ["Brest", "Lyon", "Brest", "Nantes"]);
  await k.press("Escape");
  await k.press("Escape");
  assert.equal(await page.isVisible("#find-bar"), false);
  await k.press("Control+z");
  assert.deepEqual(await lines(page, k, go, "B2:B5"), ["Paris", "Lyon", "Paris", "Nantes"]);
  // Dans une autre feuille.
  await page.click("#sheet-add");
  await page.locator(".menu-item", { has: page.locator('.label:text-is("Feuille")') }).last().click();
  await go("C3");
  await k.press("Control+f");
  await page.fill("#find-input", "nantes");
  assert.equal(await page.textContent("#find-count"), "Aucun résultat");
  await page.check("#find-all");
  assert.equal(await page.inputValue("#name-box"), "B5");
  await k.press("Escape");
  assert.equal(await shown("B5"), "Nantes");
});

await test("aide : guide dans son onglet, raccourcis, à propos", async (page, { type, k, shown, go }) => {
  const help = async (label) => {
    await page.locator(".menubar-item", { hasText: "Aide" }).click();
    await page.locator(".menu-item", { hasText: label }).click();
  };
  await type("A1", "avant");
  await help("Guide de");
  assert.equal(await page.textContent("#guide-page h1"), "Bienvenue dans Calc machine");
  assert.equal(await page.isVisible("#toolbar"), false);
  await page.locator("#guide-list .tab-row", { hasText: "Formules" }).click();
  assert.match(await page.textContent("#guide-page table"), /SOMME/);
  // Ni la frappe ni les raccourcis de la grille ne touchent au classeur caché.
  await k.type("xyz");
  await k.press("Control+a");
  await k.press("Delete");
  await page.locator(".menubar-item", { hasText: "Édition" }).click();
  assert.equal(await page.locator(".menu-item:not(:disabled)").count(), 0);
  await k.press("Escape");
  await page.locator(".doc-tab").first().click();
  assert.equal(await page.isVisible("#guide-page"), false);
  assert.equal(await shown("A1"), "avant");
  await help("Nouveautés");
  assert.equal(await page.textContent("#guide-page h1"), "Nouveautés");
  assert.equal(await page.locator(".doc-tab").count(), 2);
  await k.press("Control+w");
  assert.deepEqual(await page.locator(".doc-tab-name").allTextContents(), ["Sans titre"]);
  await go("B1");
  await k.press("Control+/");
  assert.match(await page.textContent("#shortcuts-list"), /EnregistrerCtrl\+S/);
  assert.doesNotMatch(await page.textContent("#shortcuts-list"), /14:30/);
  assert.ok(await page.evaluate(() => { const l = document.querySelector(".shortcuts-scroll"); return l.scrollWidth <= l.clientWidth; }), "rien hors de vue");
  await k.press("Escape");
  await help("À propos");
  await page.click("#about-licences");
  const licences = await page.textContent("#guide-page");
  for (const text of [/SIL Open Font License/i, /ironcalc_base 0\./, /TERMS AND CONDITIONS FOR USE/, /Mozilla Public License/]) assert.match(licences, text);
  await help("Signaler");
  await page.fill("#report-text", "La colonne & la ligne");
  await page.click("#report-send");
  const link = new URL(await page.evaluate(() => window.__link));
  assert.equal(link.searchParams.get("title"), "La colonne & la ligne");
  assert.match(link.searchParams.get("body"), /linux \(x86_64\)/);
});

await test("graphiques : création, déplacement, modification, annulation", async (page, { k, go, content }) => {
  await page.evaluate(() => navigator.clipboard.writeText("Mois\tVentes\tCoûts\nJanvier\t1200\t800\nFévrier\t1500\t=B3*0,6\nMars\t900\t950"));
  await go("A1");
  await k.press("Control+v");
  await page.waitForTimeout(100);
  await go("B2");
  await page.click('[data-action="chart"]');
  await page.waitForSelector("#message[open] .chart-preview");
  assert.equal(await page.inputValue("#chart-data"), "A1:C4");
  assert.ok((await page.isChecked("#chart-header")) && (await page.isChecked("#chart-labels")));
  await page.selectOption("#chart-type", "courbes");
  await page.fill("#chart-title", 'Le "trimestre"');
  await page.click("#message button.primary");
  await page.waitForTimeout(100);
  // Posé à droite du tableau, à 24 px du bord de la colonne D.
  const grid = await page.locator("#grid").boundingBox();
  const [x, y] = [grid.x + 46 + 3 * 90 + 24, grid.y + 24];
  const cursor = async (px, py) => {
    await page.mouse.move(px, py);
    return page.evaluate(() => document.querySelector("#grid").style.cursor);
  };
  const tip = async (px, py) => {
    await page.mouse.move(px + 3, py);
    await page.mouse.move(px, py);
    return page.evaluate(() => (document.querySelector("#chart-tip").hidden ? "" : document.querySelector("#chart-tip").textContent));
  };
  assert.match(await tip(x + 250, y + 150), /Février.*Ventes1500.*Coûts900/);
  assert.equal(await cursor(x + 480, y + 300), "nwse-resize");
  // Déplacement, puis agrandissement par le coin.
  const drag = async (px, py, dx, dy) => {
    await page.mouse.move(px, py);
    await page.mouse.down();
    await page.mouse.move(px + dx / 2, py + dy / 2);
    await page.mouse.move(px + dx, py + dy);
    await page.mouse.up();
  };
  await drag(x + 60, y + 60, 40, 90);
  assert.equal(await cursor(x + 520, y + 390), "nwse-resize");
  assert.equal(await cursor(x + 40, y + 390), "nesw-resize");
  await drag(x + 520, y + 390, -100, 50);
  assert.equal(await cursor(x + 420, y + 440), "nwse-resize");
  // Une ligne insérée au milieu agrandit les données. Le double-clic modifie sur place.
  await k.press("Escape");
  await go("A3");
  await page.mouse.click(grid.x + 20, grid.y + 24 + 62, { button: "right" });
  await page.locator(".menu-item:visible", { hasText: "Insérer une ligne au-dessus" }).click();
  await page.mouse.dblclick(x + 120, y + 180);
  await page.waitForSelector("#message[open] .chart-preview");
  assert.equal(await page.inputValue("#chart-data"), "A1:C5");
  assert.equal(await page.inputValue("#chart-title"), 'Le "trimestre"');
  await page.selectOption("#chart-type", "secteurs");
  await page.fill("#chart-data", "n'importe quoi");
  await page.click("#message button.primary");
  await page.waitForFunction(() => /introuvables/.test(document.querySelector("#message-title").textContent));
  await page.click("#message button.primary");
  await page.waitForSelector("#message[open] .chart-preview");
  await page.fill("#chart-data", "A1:B5");
  await page.click("#message button.primary");
  await page.waitForTimeout(100);
  // Suppr efface le graphique, pas la cellule ; il revient d'un seul retour en arrière.
  const inside = [x + 130, y + 90 + 25 + 160];
  assert.match(await tip(...inside), /Ventes.*42 %/);
  await k.press("Delete");
  assert.equal(await tip(...inside), "");
  await k.press("Control+z");
  assert.match(await tip(...inside), /42 %/);
  await k.press("Control+z");
  await page.mouse.dblclick(...inside);
  await page.waitForSelector("#message[open] .chart-preview");
  assert.equal(await page.inputValue("#chart-type"), "courbes");
  await page.locator("#message button", { hasText: "Supprimer" }).click();
  await page.waitForTimeout(50);
  assert.equal(await tip(...inside), "");
  assert.equal(await content("A4"), "Février");
});

await test("premier lancement, puis nouveautés après une mise à jour", async (page) => {
  const start = async (version) => {
    await page.addInitScript((v) => (window.__version = v), version);
    await page.reload();
    await page.waitForSelector(".doc-tab");
    await page.waitForTimeout(150);
    return page.evaluate(() => (document.querySelector("#guide-page").hidden ? "" : document.querySelector("#guide-page h1").textContent));
  };
  assert.equal(await start("0.1.7"), "Bienvenue dans Calc machine");
  assert.equal(await start("0.1.7"), "");
  assert.equal(await start("0.1.8"), "Nouveautés");
  assert.match(await page.textContent("#guide-page"), /version 0\.1\.8/);
});

await test("mise à jour : proposée, enregistre avant d'installer", async (page, { type }) => {
  const calls = () => page.evaluate(() => window.__calls.filter((c) => /updater|process|enregistrer/.test(c)));
  const search = async () => {
    await page.locator(".menubar-item", { hasText: "Aide" }).click();
    await page.locator(".menu-item", { hasText: "Rechercher des mises" }).click();
    await page.waitForSelector("#message[open]");
  };
  await search();
  assert.match(await page.textContent("#message-title"), /est à jour/);
  await page.click("#message button.primary");
  await page.evaluate(() => (window.__update = { rid: 1, currentVersion: "0.1.7", version: "0.1.8", rawJson: {} }));
  await search();
  await page.locator("#message button", { hasText: "Plus tard" }).click();
  assert.ok(!(await calls()).includes("plugin:updater|download"));
  await type("A1", "à garder");
  await search();
  await page.click("#message button.primary");
  await page.waitForFunction(() => window.__calls.includes("plugin:process|restart"));
  const done = await calls();
  assert.ok(done.indexOf("enregistrer") >= 0 && done.indexOf("enregistrer") < done.indexOf("plugin:updater|install"), done.join());
  // Un échec après l'accord se voit ; rien n'est installé si un classeur n'est pas écrit.
  await page.evaluate(() => (window.__updateFails = true));
  await search();
  await page.click("#message button.primary");
  await page.waitForFunction(() => /signature invalide/.test(document.querySelector("#message-body").textContent));
  await page.click("#message button.primary");
  await page.evaluate(() => ((window.__fail = true), (window.__calls.length = 0)));
  await type("A2", "x");
  await search();
  await page.click("#message button.primary");
  await page.waitForFunction(() => /mise à jour est annulée/.test(document.querySelector("#message-body").textContent));
  assert.ok(!(await calls()).includes("plugin:updater|install"));
});

/** Crée une table « Clients » (Nom, Ville) puis « Factures » (Objet, Montant, Statut, Client). */
async function withTables(page, { k, menu, type }) {
  await type("A1", "Nom", "Durand", "Martin", "Petit");
  await type("B1", "Ville", "Lyon", "Paris", "Nantes");
  await menu("Données", "Créer une table avec ce tableau…");
  await k.type("Clients");
  await k.press("Enter");
  await page.waitForSelector("#table-view .tv-row");
  await menu("Insertion", "Feuille");
  await type("A1", "Objet", "Affiche", "Logo", "Site");
  await type("B1", "Montant", "100", "250,5", "1000");
  await type("C1", "Statut", "Payé", "Envoyé", "Payé");
  await menu("Données", "Créer une table avec ce tableau…");
  await k.type("Factures");
  await k.press("Enter");
  await page.waitForFunction(() => document.querySelector(".tv-head")?.textContent.includes("Montant"));
}
const cell = (page, row, column) => page.locator(`.tv-row:nth-child(${row}) .tv-cell`).nth(column - 1);
const column = async (page, name, value, ...more) => {
  await page.fill("#column-name", name);
  await page.selectOption("#column-type", value);
  for (const [id, v] of more) await (id === "column-calculated" ? page.check(`#${id}`) : (await page.locator(`#${id}`).evaluate((e) => e.tagName)) === "SELECT" ? page.selectOption(`#${id}`, v) : page.fill(`#${id}`, v));
  await page.click("#message button.primary");
  await page.waitForTimeout(60);
};

await test("table : création, saisie, clavier et annulation", async (page, { k, menu }) => {
  await page.click("#sheet-add");
  await page.locator(".menu-item", { hasText: "Une liste à suivre" }).click();
  await page.waitForSelector("#table-view .tv-row.new");
  assert.equal(await page.locator(".formula-row").isVisible(), false);
  await k.type("être");
  await k.press("Tab");
  await k.type("deux");
  await k.press("Enter");
  await cell(page, 1, 1).click();
  assert.equal(await cell(page, 1, 1).textContent(), "être");
  assert.equal(await cell(page, 1, 2).textContent(), "deux");
  await k.press("Delete");
  assert.equal(await cell(page, 1, 1).textContent(), "");
  await k.press("Control+z");
  assert.equal(await cell(page, 1, 1).textContent(), "être");
  // Copier une plage et la coller sur la ligne « + ».
  await k.press("Shift+ArrowRight");
  await k.press("Control+c");
  await page.locator(".tv-row.new .tv-cell").first().click();
  await k.press("Control+v");
  assert.equal(await cell(page, 2, 2).textContent(), "deux");
  assert.match(await page.textContent(".tv-foot"), /2 lignes/);
  await cell(page, 1, 1).click({ button: "right" });
  await page.locator(".menu-item", { hasText: "Supprimer la ligne" }).click();
  assert.match(await page.textContent(".tv-foot"), /1 ligne/);
  await menu("Édition", "Annuler");
  assert.match(await page.textContent(".tv-foot"), /2 lignes/);
});

await test("table : depuis un tableau, lien, formule et feuille", async (page, t) => {
  await withTables(page, t);
  const { k, type, shown } = t;
  assert.equal(await cell(page, 2, 2).textContent(), "250,5");
  await page.click(".tv-add");
  await column(page, "Client", "reference", ["column-target", { label: "Clients" }]);
  await cell(page, 1, 4).click();
  await k.type("mar");
  await k.press("Enter");
  assert.equal(await cell(page, 1, 4).textContent(), "Martin");
  await page.click(".tv-add");
  await column(page, "TTC", "nombre", ["column-calculated", true], ["column-formula", "[Montant]*1,2"]);
  assert.equal(await cell(page, 1, 5).textContent(), "120");
  await page.click(".tv-add");
  await column(page, "Lieu", "texte", ["column-calculated", true], ["column-formula", "[Client].[Ville]"]);
  assert.equal(await cell(page, 1, 6).textContent(), "Paris");
  // Une colonne « Ville » peut citer la ville de l'autre table, et se modifier.
  for (const now of ["Lieu", "Ville"]) {
    await page.locator(".tv-title > button", { hasText: now }).click();
    await page.locator(".menu-item", { hasText: "Modifier la colonne" }).click();
    await page.fill("#column-name", "Ville");
    assert.equal(await page.textContent(".tv-error"), "");
    await page.click("#message button.primary");
    await page.waitForTimeout(80);
    assert.equal(await page.locator("#message[open]").count(), 0);
  }
  assert.match(await page.textContent(".tv-head"), /Ville/);
  await page.click(".tv-add");
  await column(page, "Contacts", "references", ["column-target", { label: "Clients" }]);
  await cell(page, 1, 7).click();
  await k.type("dur");
  await k.press("Enter");
  await k.type("pet");
  await k.press("Enter");
  await k.press("Enter");
  assert.equal(await cell(page, 1, 7).textContent(), "Durand, Petit");
  await k.press("ArrowUp");
  await k.press("Enter");
  await page.locator(".tv-list .menu-item", { hasText: "Durand" }).click();
  await k.press("Tab");
  assert.equal(await cell(page, 1, 7).textContent(), "Petit");
  // La fiche du client montre ses factures.
  await cell(page, 1, 1).click();
  await k.press("Shift+Enter");
  await page.locator(".tv-go").click();
  assert.equal(await page.textContent(".tv-card h2"), "Martin");
  assert.match(await page.textContent(".tv-linked"), /Affiche/);
  await page.locator(".sheet-row, .tab-row", { hasText: "Feuil1" }).first().click();
  await type("E1", "=SOMME(Factures.Montant)");
  assert.equal(await shown("E1"), "1350,5");
});

await test("table : vues, filtre, tri, groupes et fiches", async (page, t) => {
  await withTables(page, t);
  const { k, menu } = t;
  const names = () => page.locator(".tv-row.row .tv-cell:nth-child(2)").allTextContents();
  await menu("Données", "Trier…");
  await page.locator(".tv-condition select").first().selectOption({ label: "Montant" });
  await page.locator(".tv-condition select").nth(1).selectOption("down");
  await page.click("#message button.primary");
  await page.waitForTimeout(60);
  assert.deepEqual(await names(), ["Site", "Logo", "Affiche"]);
  await menu("Données", "Filtrer…");
  await page.locator(".tv-condition select").first().selectOption({ label: "Montant" });
  await page.locator(".tv-condition .op").selectOption("sup");
  await page.fill(".tv-condition .value", "200");
  await page.click("#message button.primary");
  await page.waitForTimeout(60);
  assert.deepEqual(await names(), ["Site", "Logo"]);
  assert.match(await page.textContent(".tv-foot"), /2 lignes sur 3/);
  await page.fill(".tv-search", "log");
  assert.deepEqual(await names(), ["Logo"]);
  await page.fill(".tv-search", "");
  await menu("Données", "Regrouper par", "Statut");
  assert.equal(await page.locator(".tv-row.group").count(), 2);
  await page.locator(".tv-row.group").first().click();
  assert.equal((await names()).length, 1);
  await page.click(".tv-tab.add");
  await page.locator(".menu-item", { hasText: "Fiches" }).click();
  await k.press("Enter");
  await page.locator(".tv-tile", { hasText: "Logo" }).click();
  await page.locator('.tv-card .tv-value').first().click();
  await k.type(" neuf");
  await k.press("Enter");
  assert.equal(await page.textContent(".tv-card h2"), "Logo neuf");
  await page.locator(".tv-tab").first().click();
  assert.equal(await page.locator(".tv-row.group").count(), 2);
});

await test("table : vue en calendrier, glisser et ajouter", async (page, t) => {
  const { menu, k, type } = t;
  const now = new Date();
  const on = (d) => `${String(d).padStart(2, "0")}/${String(now.getMonth() + 1).padStart(2, "0")}/${now.getFullYear()}`;
  await type("A1", "Poste", "Dev", "Chef", "Pilote", "Mime", "Un", "Deux", "Trois", "Quatre");
  await type("B1", "Statut", "Envoyé", "Refusé", "Envoyé", "Envoyé", "Refusé", "Envoyé", "Refusé", "Envoyé");
  await type("C1", "Relance", on(5), on(12), on(12), "", on(20), on(20), on(20), on(20));
  await type("D1", "Fin", on(8));
  await menu("Données", "Créer une table avec ce tableau…");
  await k.type("Suivi");
  await k.press("Enter");
  await page.waitForSelector("#table-view .tv-row");
  await page.click(".tv-tab.add");
  await page.locator(".menu-item", { hasText: "Calendrier" }).click();
  await k.press("Enter");
  await page.waitForSelector(".cal-grid");
  const day = (d) => page.locator(`.cal-day[data-date="${on(d)}"]`);
  const inDay = (d) => day(d).locator(".cal-item").allTextContents();
  assert.deepEqual(await inDay(12), ["Chef", "Pilote"]);
  assert.equal((await inDay(20)).length, 4);
  assert.match(await page.textContent(".cal-undated"), /Sans date : 1/);
  if (IMAGES) await page.screenshot({ path: `${IMAGES}/calendrier.png` });
  // Glisser change la date, sans ouvrir la fiche.
  const from = await day(5).locator(".cal-item").boundingBox();
  const to = await day(13).boundingBox();
  await page.mouse.move(from.x + 20, from.y + 8);
  await page.mouse.down();
  await page.mouse.move(to.x + 30, to.y + 60, { steps: 5 });
  await page.mouse.up();
  await page.waitForTimeout(80);
  assert.deepEqual(await inDay(13), ["Dev"]);
  assert.ok(await page.locator(".tv-card").isHidden());
  // Un clic ouvre la fiche, le + ajoute une ligne à cette date.
  await day(13).locator(".cal-item").click();
  assert.equal(await page.textContent(".tv-card h2"), "Dev");
  await day(14).hover();
  await day(14).locator(".cal-add").click();
  await k.type("Nouveau");
  await k.press("Enter");
  await page.waitForTimeout(80);
  assert.deepEqual(await inDay(14), ["Nouveau"]);
  // Autre colonne de date, puis mois suivant.
  await page.selectOption(".cal-column", { label: "Fin" });
  await page.waitForTimeout(80);
  assert.deepEqual(await inDay(8), ["Dev"]);
  await page.click(".cal-head [title='Mois suivant']");
  assert.equal(await page.locator(".cal-grid .cal-item").count(), 0);
  await page.locator(".tv-tab").first().click();
  assert.ok(await page.locator(".cal-grid").isHidden());
  assert.match(await page.locator(".tv-row").first().textContent(), new RegExp(on(13)));
});

await test("table : vue en formulaire", async (page, t) => {
  await withTables(page, t);
  const { k } = t;
  await page.click(".tv-add");
  await column(page, "Client", "reference", ["column-target", { label: "Clients" }]);
  await page.click(".tv-add");
  await column(page, "Échéance", "date");
  await page.click(".tv-tab.add");
  await page.locator(".menu-item", { hasText: "Formulaire" }).click();
  await k.press("Enter");
  const field = (label) => page.locator(".form-field", { has: page.locator(`label:text-is("${label}")`) }).locator("input, select");
  await field("Objet").fill("Carte");
  await field("Montant").fill("beaucoup");
  await field("Statut").fill("Envoyé");
  await field("Client").selectOption({ label: "Martin" });
  await field("Échéance").fill("2027-02-03");
  await page.click(".form-foot button");
  assert.match(await page.textContent(".form-page"), /« beaucoup » n'est pas un nombre/);
  await field("Montant").fill("12,5");
  if (IMAGES) await page.screenshot({ path: `${IMAGES}/formulaire.png` });
  await field("Montant").press("Enter");
  await page.waitForTimeout(80);
  assert.equal(await page.textContent(".form-done"), "Ligne ajoutée.");
  assert.equal(await field("Objet").inputValue(), "");
  assert.equal(await page.evaluate(() => document.activeElement?.id.startsWith("form-")), true);
  await page.click(".form-foot button");
  assert.match(await page.textContent(".form-done"), /au moins un champ/);
  await page.locator(".tv-tab").first().click();
  assert.match(await page.locator(".tv-row").nth(3).textContent(), /Carte12,5EnvoyéMartin03\/02\/2027/);
});

await test("table : importer un fichier met à jour les lignes", async (page, t) => {
  await withTables(page, t);
  const { menu, k, saved } = t;
  await saved();
  // Le même classeur, dont une valeur a changé depuis.
  await page.evaluate(() => {
    window.__files.set("/moi/ancien.calc", window.__files.get("/brouillons/1.calc"));
    window.__dialog = "/moi/ancien.calc";
  });
  await cell(page, 2, 2).click();
  await k.type("999");
  await k.press("Enter");
  await cell(page, 3, 1).click();
  await k.press("Home");
  await page.locator(".tv-row .tv-cell", { hasText: "Site" }).click({ button: "right" });
  await page.locator(".menu-item", { hasText: "Supprimer la ligne" }).click();
  await menu("Données", "Importer un fichier dans cette table…");
  await page.selectOption("#import-sheet", { label: "Feuil2" });
  assert.match(await page.textContent("#import-count"), /1 ligne ajoutée, 1 ligne mise à jour, 1 ligne déjà identique/);
  if (process.env.IMAGES) await page.screenshot({ path: `${process.env.IMAGES}/import.png` });
  await page.click("#message button.primary");
  await page.waitForTimeout(60);
  assert.equal(await cell(page, 2, 2).textContent(), "250,5");
  assert.equal(await cell(page, 3, 1).textContent(), "Site");
  await menu("Édition", "Annuler");
  assert.equal(await cell(page, 2, 2).textContent(), "999");
});

await test("couleurs automatiques : ajouter, modifier, supprimer, barres", async (page, t) => {
  const { type, go, k, menu } = t;
  // Couleur du fond d'une cellule, près de son bord droit.
  const fill = async (column, row) => {
    await page.waitForTimeout(80);
    return page.evaluate(([x, y]) => {
      const c = document.querySelector("#grid canvas, canvas#grid");
      const s = c.width / c.getBoundingClientRect().width;
      return [...c.getContext("2d").getImageData(x * s, y * s, 1, 1).data.slice(0, 3)].map((v) => v.toString(16).padStart(2, "0")).join("");
    }, [46 + column * 90 - 5, 24 + row * 25 - 5]);
  };
  await type("A1", "Poste", "Dev", "Chef", "Pilote");
  await type("B1", "Décision", "Écarté", "", "Écarté");
  await type("C1", "Note", "10", "-5", "20");
  await go("B2");
  await menu("Format", "Couleurs automatiques…");
  assert.match(await page.textContent("#message-body"), /Aucune règle/);
  await page.click("#message button[value=add]");
  await page.waitForSelector("#color-range");
  assert.equal(await page.inputValue("#color-range"), "A2:C1004");
  assert.equal(await page.inputValue("#color-value"), "Écarté");
  assert.match(await page.locator("#color-column option:checked").textContent(), /selon Décision \(B\)/);
  await page.click(".color-look[aria-label=Gris]");
  if (IMAGES) await page.screenshot({ path: `${IMAGES}/couleur.png` });
  await page.click("#message button.primary");
  await page.waitForTimeout(100);
  assert.deepEqual([await fill(1, 2), await fill(3, 4), await fill(1, 3)], ["e8eaed", "e8eaed", "ffffff"]);
  // La règle suit les changements, et une erreur garde la fenêtre ouverte.
  await type("B3", "Écarté");
  assert.equal(await fill(1, 3), "e8eaed");
  await go("C2");
  await menu("Format", "Couleurs automatiques…");
  await page.click("#message button[value=add]");
  await page.selectOption("#color-column", "");
  await page.selectOption("#color-condition", "plus");
  assert.equal(await page.getAttribute("#color-value", "list"), null);
  await page.press("#color-value", "a");
  assert.equal(await page.getAttribute("#color-value", "list"), "color-known");
  await page.fill("#color-value", "abc");
  await page.click("#message button.primary");
  await page.waitForFunction(() => /nombre ou une date/.test(document.querySelector(".form-error")?.textContent));
  await page.fill("#color-range", "C2:C4");
  await page.selectOption("#color-condition", "barres");
  await page.click("#message button.primary");
  await page.waitForTimeout(100);
  await menu("Format", "Couleurs automatiques…");
  assert.equal(await page.locator(".color-rules li").count(), 2);
  assert.match(await page.locator(".color-rules li").nth(1).textContent(), /Décision \(B\) est « Écarté »/);
  if (IMAGES) await page.screenshot({ path: `${IMAGES}/couleurs.png` });
  await page.locator(".color-rules li").nth(1).locator("button[value=edit]").click();
  await page.waitForSelector("#color-value");
  await page.fill("#color-value", "Autre");
  await page.click("#message button.primary");
  await page.waitForSelector(".color-rules");
  assert.equal(await fill(1, 2), "ffffff");
  await page.locator(".color-rules li").nth(1).locator("button[value=delete]").click();
  await page.waitForFunction(() => document.querySelectorAll(".color-rules li").length === 1);
  await page.keyboard.press("Escape");
  await page.click("#grid", { position: { x: 700, y: 400 } });
  await k.press("Control+z");
  await k.press("Control+z");
  assert.equal(await fill(1, 2), "e8eaed");
});

await test("cases à cocher : clic, espace, saisie, VRAI reconnu", async (page, t) => {
  const { type, go, k, content, shown, menu, at } = t;
  await type("A1", "vrai", "=NB.SI(B1:B4;VRAI)");
  assert.equal(await shown("A1"), "VRAI");
  await type("B1", "oui", "autre texte");
  await go("B1:B4");
  await menu("Insertion", "Cases à cocher");
  assert.equal(await shown("A2"), "1");
  await page.mouse.click(...(await at(2, 3)));
  assert.equal(await page.inputValue("#name-box"), "B3");
  assert.equal(await page.inputValue("#formula"), "VRAI");
  await k.press("Space");
  assert.equal(await content("B3"), "FAUX");
  // Cliquer à côté de la case sélectionne seulement.
  const [x, y] = await at(2, 4);
  await page.mouse.click(x - 35, y);
  assert.equal(await page.inputValue("#formula"), "");
  // Espace coche toute la sélection, en un seul pas ; l'autre texte reste.
  await go("B3:B4");
  await k.press("Space");
  assert.equal(await shown("A2"), "3");
  if (IMAGES) await page.screenshot({ path: `${IMAGES}/cases.png` });
  await k.press("Control+z");
  assert.equal(await shown("A2"), "1");
  assert.equal(await content("B2"), "autre texte");
  await type("B4", "x");
  assert.equal(await content("B4"), "VRAI");
  await go("B4");
  await k.type("bof");
  await k.press("Enter");
  await page.waitForFunction(() => /case à cocher/.test(document.querySelector("#message-body").textContent));
  await page.click("#message button");
  assert.equal(await content("B4"), "VRAI");
  await go("B1:B4");
  await menu("Insertion", "Cases à cocher");
  await go("B3");
  await k.press("Space");
  await k.press("Escape");
  assert.equal(await content("B3"), "FAUX");
});

await test("noms : créer, citer, suivre les lignes, modifier, supprimer", async (page, t) => {
  const { type, go, k, content, shown, menu } = t;
  await type("B1", "10", "20", "30");
  await go("B1:B3");
  await go("mes prix");
  assert.equal(await page.inputValue("#name-box"), "mes_prix");
  await type("D1", "=SOMME(mes_prix)");
  assert.equal(await shown("D1"), "60");
  await go("MES_PRIX");
  assert.equal(await page.inputValue("#name-box"), "mes_prix");
  // Une ligne insérée au milieu, puis la première supprimée.
  await go("B2");
  await menu("Insertion", "Insérer une ligne au-dessus");
  await type("B2", "5");
  assert.equal(await shown("D1"), "65");
  await go("mes_prix");
  await k.press("ArrowDown");
  await go("B3");
  await menu("Données", "Noms des cellules…");
  assert.match(await page.textContent(".color-rules"), /B1:B4/);
  if (IMAGES) await page.screenshot({ path: `${IMAGES}/noms.png` });
  await page.click(".color-rules button[value=edit]");
  await page.fill("#cell-name", "B12");
  await page.click("#message button.primary");
  await page.waitForFunction(() => /ne peut pas/.test(document.querySelector(".form-error")?.textContent));
  await page.fill("#cell-name", "tarifs");
  await page.fill("#cell-name-range", "B1:B2");
  await page.click("#message button.primary");
  await page.waitForFunction(() => /tarifs/.test(document.querySelector(".color-rules")?.textContent));
  await page.keyboard.press("Escape");
  assert.equal(await content("D1"), "=SOMME(tarifs)");
  assert.equal(await shown("D1"), "15");
  await go("A1");
  await k.press("Control+z");
  assert.equal(await shown("D1"), "65");
  await go("1 + 1");
  await page.waitForFunction(() => document.querySelector("#message").open);
});

await test("notes : écrire, survoler, trier, retirer", async (page, t) => {
  const { type, go, k, shown, menu, at } = t;
  await type("A1", "c", "a", "b");
  const over = async (row) => {
    await page.mouse.move(...(await at(5, 9)));
    await page.mouse.move(...(await at(1, row)), { steps: 3 });
    await page.waitForTimeout(350);
    return page.locator(".note-tip").evaluate((e) => (e.hidden ? null : e.textContent));
  };
  await go("A1");
  await k.press("Shift+F2");
  await page.fill("#note-text", 'Rappeler "lundi"\nsans faute');
  await page.click("#message button.primary");
  await page.waitForTimeout(80);
  assert.equal(await over(1), 'Rappeler "lundi"\nsans faute');
  if (IMAGES) await page.screenshot({ path: `${IMAGES}/note.png` });
  assert.equal(await over(2), null);
  // La note suit sa ligne au tri, et revient avec l'annulation.
  await go("A1:A3");
  await menu("Données", "Trier de A à Z");
  await page.waitForTimeout(80);
  assert.equal(await shown("A3"), "c");
  assert.match(await over(3), /lundi/);
  assert.equal(await over(1), null);
  await k.press("Control+z");
  assert.match(await over(1), /lundi/);
  await go("A1");
  await menu("Insertion", "Modifier la note…");
  assert.match(await page.inputValue("#note-text"), /sans faute/);
  await page.click("#message button[value=remove]");
  await page.waitForTimeout(80);
  assert.equal(await over(1), null);
});

await test("règles de saisie : refus, message, avertissement", async (page, t) => {
  const { type, go, k, content, menu } = t;
  const refused = async (cell, value, message) => {
    await go(cell);
    await k.type(value);
    await k.press("Enter");
    await page.waitForFunction((m) => document.querySelector("#message").open && document.querySelector("#message-body").textContent.replace(/\s/g, " ").includes(m), message);
    await page.click("#message button");
  };
  await go("A1:A5");
  await menu("Données", "Règle de saisie…");
  await page.click("#message button.primary");
  await page.waitForFunction(() => /Écrivez un nombre/.test(document.querySelector(".form-error").textContent));
  await page.fill("#rule-a", "10");
  await page.fill("#rule-b", "1,5");
  if (IMAGES) await page.screenshot({ path: `${IMAGES}/regle.png` });
  await page.click("#message button.primary");
  await page.waitForTimeout(80);
  await type("A1", "2,5");
  await refused("A1", "12", "attend un nombre entre 1,5 et 10");
  assert.equal(await content("A1"), "2,5");
  await refused("A2", "abc", "attend un nombre");
  assert.equal(await content("A2"), "");
  // Prévenir seulement, avec une date et un message.
  await go("B1");
  await menu("Données", "Règle de saisie…");
  await page.selectOption("#rule-type", "date");
  await page.selectOption("#rule-operator", "auMoins");
  await page.fill("#rule-a", "1/1/2026");
  await page.fill("#rule-message", "Date de cette année ?");
  await page.uncheck("#rule-strict");
  await page.click("#message button.primary");
  await page.waitForTimeout(80);
  await refused("B1", "03/02/2025", "Date de cette année ?");
  assert.equal(await content("B1"), "03/02/2025");
  await go("B1");
  await menu("Données", "Règle de saisie…");
  assert.equal(await page.inputValue("#rule-a"), "01/01/2026");
  await page.click("#message button[value=remove]");
  await page.waitForTimeout(80);
  await type("B1", "texte libre");
  assert.equal(await content("B1"), "texte libre");
});

await test("liens : survol, ouverture, ajout, effacement", async (page, t) => {
  const { type, go, k, content, shown, menu } = t;
  const opened = () => page.evaluate(() => window.__url ?? null);
  const box = await page.locator("#grid").boundingBox();
  const over = (column, row) => page.mouse.move(box.x + 46 + column * 90 - 50, box.y + 24 + row * 25 - 12, { steps: 3 });
  await type("A1", "https://exemple.fr/offre", "texte", "12");
  await over(1, 1);
  await page.click(".link-open");
  assert.equal(await opened(), "https://exemple.fr/offre");
  // Un lien vers une autre feuille, avec son propre texte.
  await menu("Insertion", "Feuille");
  await page.locator(".tab-row", { hasText: "Feuil1" }).click();
  await go("A2");
  await k.press("Control+k");
  await page.fill("#link-target", "pas une adresse");
  await page.click("#message button.primary");
  await page.waitForFunction(() => /ni une adresse/.test(document.querySelector(".form-error").textContent));
  await page.fill("#link-target", "Feuil2!B3");
  await page.click("#message button.primary");
  await page.waitForTimeout(80);
  assert.equal(await shown("A2"), "texte");
  await over(1, 2);
  await page.waitForFunction(() => document.querySelector(".link-open")?.textContent === "Feuil2!B3");
  if (IMAGES) await page.screenshot({ path: `${IMAGES}/lien.png` });
  await page.click(".link-open");
  assert.equal(await page.locator(".tab-row.active .tab-title").textContent(), "Feuil2");
  assert.equal(await page.inputValue("#name-box"), "B3");
  await page.locator(".tab-row", { hasText: "Feuil1" }).click();
  // Un nombre reste un nombre, et ⌘ clic ouvre.
  await go("A3");
  await k.press("Control+k");
  await page.fill("#link-target", "exemple.org");
  await page.click("#message button.primary");
  await page.waitForTimeout(80);
  assert.equal(await content("A3"), "12");
  await k.down("Control");
  await page.mouse.click(box.x + 60, box.y + 24 + 62);
  await k.up("Control");
  assert.equal(await opened(), "https://exemple.org");
  // Effacer retire le lien et son style ; annuler les rend.
  await go("A1");
  await k.press("Delete");
  await type("A1", "simple");
  await over(1, 1);
  await page.waitForTimeout(400);
  assert.ok(await page.locator(".link-tip").isHidden());
  await go("A1");
  assert.equal(await page.getAttribute('#toolbar [data-action="underline"]', "aria-pressed"), "false");
  // Une formule.
  await type("B1", '=LIEN_HYPERTEXTE("https://formule.fr";"voir")');
  await over(2, 1);
  await page.waitForFunction(() => document.querySelector(".link-open")?.textContent === "https://formule.fr");
  assert.equal(await page.locator(".link-tip .round").count(), 0);
});

await test("table : adresse ouverte d'un clic", async (page, t) => {
  await withTables(page, t);
  await cell(page, 1, 1).click();
  await t.k.type("www.exemple.fr");
  await t.k.press("Enter");
  if (IMAGES) await page.screenshot({ path: `${IMAGES}/adresse.png` });
  await page.locator(".tv-url").click();
  assert.equal(await page.evaluate(() => window.__url), "https://www.exemple.fr");
});

await test("table : fichiers joints", async (page, t) => {
  await withTables(page, t);
  const { k, menu } = t;
  await page.click(".tv-add");
  await column(page, "Devis", "fichiers");
  await page.evaluate(() => (window.__dialog = ["/moi/devis.pdf", "/moi/été.png"]));
  await cell(page, 1, 4).dblclick();
  await page.waitForSelector(".tv-file");
  assert.deepEqual(await page.locator(".tv-file").allTextContents(), ["devis.pdf", "été.png"]);
  // Un clic sur le nom l'ouvre, un double-clic aussi, une seule fois.
  await page.evaluate(() => (window.__piece = null));
  await page.locator(".tv-file").first().click();
  assert.equal(await page.evaluate(() => window.__piece?.nom), "devis.pdf");
  await page.evaluate(() => (window.__piece = null));
  await page.locator(".tv-file").last().dblclick();
  assert.equal(await page.evaluate(() => window.__piece?.nom), "été.png");
  assert.equal(await page.locator(".menu-item:visible").count(), 0);
  await page.evaluate(() => (window.__dialog = "/moi/Copie"));
  await menu("Fichier", "Exporter en Excel (.xlsx)…");
  await page.waitForFunction(() => /Fichier Excel enregistré/.test(document.querySelector("#message-title").textContent));
  assert.match(await page.textContent("#message-body"), /les tables deviennent de simples feuilles, et les fichiers joints ne sont que des noms/);
  await k.press("Escape");
  await page.locator(".tv-file").first().click({ button: "right" });
  await page.locator(".menu-item:visible", { hasText: "Joindre des fichiers…" }).waitFor();
  await k.press("Escape");
  // Un double-clic à côté du nom ouvre le menu, comme un clic dans la fiche.
  const box = await cell(page, 1, 4).boundingBox();
  await page.mouse.dblclick(box.x + 4, box.y + box.height - 3);
  await page.locator(".menu-item:visible", { hasText: "devis.pdf" }).waitFor();
  await k.press("Escape");
  await page.evaluate(() => (window.__piece = null));
  await k.press("Enter");
  await page.locator(".menu-item", { hasText: "devis.pdf" }).click();
  assert.equal(await page.evaluate(() => window.__piece?.nom), "devis.pdf");
  await page.evaluate(() => (window.__piece = null));
  await k.press("Enter");
  await page.locator(".menu-item", { hasText: "devis.pdf" }).hover();
  if (process.env.IMAGES) await page.screenshot({ path: `${process.env.IMAGES}/fichiers.png` });
  await page.locator(".menu-item:visible", { hasText: "Consulter" }).last().click();
  assert.equal(await page.evaluate(() => window.__piece.nom), "devis.pdf");
  await k.press("Enter");
  await page.locator(".menu-item", { hasText: "été.png" }).hover();
  await page.locator(".menu-item:visible", { hasText: "Retirer" }).last().click();
  assert.equal(await page.locator(".tv-file").count(), 1);
  await menu("Édition", "Annuler");
  assert.equal(await page.locator(".tv-file").count(), 2);
});

await test("fichier joint : l'original a changé", async (page, t) => {
  await withTables(page, t);
  const { k } = t;
  await page.click(".tv-add");
  await column(page, "Devis", "fichiers");
  await page.evaluate(() => (window.__dialog = ["/moi/devis.pdf"]));
  await cell(page, 1, 4).dblclick();
  await page.waitForSelector(".tv-file");
  assert.equal(await page.locator(".tv-changed").count(), 0);
  const opened = async () => {
    await page.evaluate(() => (window.__piece = null));
    await page.locator(".tv-cell .tv-file").click();
    return page.evaluate(() => window.__piece.id);
  };
  const first = await opened();
  // Au retour dans l'application, l'original a changé.
  const change = () => page.evaluate((id) => ((window.__changed = new Set([id])), window.dispatchEvent(new Event("focus"))), first);
  await change();
  await page.locator(".tv-changed").click();
  await page.waitForSelector("#message[open]");
  assert.match(await page.textContent("#message-body"), /devis\.pdf.*1 janvier 2027.*10:05.*\/moi\/Documents/);
  if (process.env.IMAGES) await page.screenshot({ path: `${process.env.IMAGES}/original.png` });
  await page.locator("#message button", { hasText: "Plus tard" }).click();
  assert.equal(await page.locator(".tv-changed").count(), 1);
  assert.equal(await opened(), first);
  await page.locator(".tv-changed").click();
  await page.click("#message button.primary");
  await page.waitForFunction(() => !document.querySelector(".tv-changed"));
  const second = await opened();
  assert.notEqual(second, first);
  assert.deepEqual(await page.locator(".tv-cell .tv-file").allTextContents(), ["devis.pdf"]);
  await k.press("Control+z");
  assert.equal(await opened(), first);
  // Depuis la fiche aussi.
  await change();
  await page.locator(".tv-changed").waitFor();
  await cell(page, 1, 1).hover();
  await page.locator(".tv-row .tv-open").first().click();
  await page.locator(".tv-value .tv-changed").click();
  await page.click("#message button.primary");
  await page.waitForFunction(() => !document.querySelector(".tv-changed"));
});

await test("un classeur ou un CSV joint s'ouvre ici, en consultation", async (page, { type, go, k, menu, content, saved, at }) => {
  await type("A1", "contenu", "a", "b");
  await saved();
  await page.evaluate(() => {
    window.__files.set("/cache/prix.csv", [...window.__files.values()][0]);
    window.__dialog = ["/moi/prix.csv"];
  });
  await go("B1");
  await menu("Insertion", "Joindre un fichier…");
  await page.waitForTimeout(100);
  await saved();
  const before = await page.evaluate(() => window.__files.size);
  const open = async () => {
    const [x, y] = await at(2, 1);
    await page.mouse.click(x + 35, y);
    await page.waitForFunction(() => document.querySelector("#file-name").textContent === "prix");
  };
  await open();
  assert.match(await page.textContent("#save-status"), /consultation/);
  assert.equal(await content("A1"), "contenu");
  await k.press("Escape");
  await go("A1");
  await k.type("xyz");
  await k.press("Enter");
  await page.locator("#message-title", { hasText: "consultation" }).waitFor();
  await k.press("Escape");
  assert.equal(await content("A1"), "contenu");
  await k.press("Escape");
  await go("A1");
  await k.press("Delete");
  await page.locator("#message-title", { hasText: "consultation" }).waitFor();
  await k.press("Escape");
  // Filtrer aide à lire : c'est permis, et rien ne s'enregistre.
  await menu("Données", "Filtre");
  await page.waitForTimeout(900);
  assert.equal(await page.locator("dialog[open]").count(), 0);
  assert.equal(await page.evaluate(() => window.__files.size), before);
  await k.press("Control+w");
  await page.waitForFunction(() => document.querySelector("#file-name").textContent !== "prix");
  // Une copie enregistrée se modifie.
  await open();
  await page.evaluate(() => (window.__dialog = "/moi/Mes prix.calc"));
  await k.press("Control+s");
  await page.waitForFunction(() => document.querySelector("#file-name").textContent === "Mes prix");
  await type("A1", "changé");
  assert.equal(await content("A1"), "changé");
});

await test("fichiers glissés sur la fenêtre", async (page, t) => {
  await withTables(page, t);
  await page.click(".tv-add");
  await column(page, "Devis", "fichiers");
  const middle = async (locator) => {
    const box = await locator.boundingBox();
    return [box.x + box.width / 2, box.y + box.height / 2];
  };
  const drag = async (type, [x, y], ...paths) => {
    await page.evaluate((a) => window.__drag(...a), [type, x, y, paths]);
    await page.waitForTimeout(80);
  };
  const files = () => page.locator(".tv-file").allTextContents();
  // Sur la case, puis sur une autre case de la ligne : il n'y a qu'une colonne de fichiers.
  const target = await middle(cell(page, 1, 4));
  await drag("over", target);
  const mark = await page.locator(".drop-mark").boundingBox();
  assert.ok(Math.abs(mark.x + mark.width / 2 - target[0]) < 2 && Math.abs(mark.y + mark.height / 2 - target[1]) < 2);
  if (process.env.IMAGES) await page.screenshot({ path: `${process.env.IMAGES}/glisser.png` });
  await drag("drop", target, "/moi/devis.pdf");
  assert.ok(await page.locator(".drop-mark").isHidden());
  await drag("drop", await middle(cell(page, 1, 2)), "/moi/été.png");
  assert.deepEqual(await files(), ["devis.pdf", "été.png"]);
  assert.equal(await cell(page, 1, 4).locator(".tv-file").count(), 2);
  await t.k.press("Control+z");
  assert.deepEqual(await files(), ["devis.pdf"]);
  // Sur une cellule : le fichier s'y joint. Un classeur s'ouvre, ou se joint.
  await page.locator(".tab-row", { hasText: "Feuil1" }).click();
  const target2 = await t.at(3, 5);
  await drag("over", target2);
  const on = await page.locator(".drop-mark").boundingBox();
  assert.ok(Math.abs(on.x + on.width / 2 - target2[0]) < 2 && Math.abs(on.y + on.height / 2 - target2[1]) < 2);
  await drag("drop", target2, "/moi/devis.pdf");
  assert.equal(await t.shown("C5"), "devis.pdf");
  await t.saved();
  await page.evaluate(() => window.__files.set("/moi/Reçu.calc", [...window.__files.values()][0]));
  await drag("drop", await t.at(3, 7), "/moi/Reçu.calc");
  await page.locator("#message button", { hasText: "Joindre à C7" }).click();
  await page.waitForTimeout(80);
  assert.equal(await t.shown("C7"), "Reçu.calc");
  // Hors de la grille, un PDF ne peut aller nulle part.
  await drag("drop", [60, 400], "/moi/autre.pdf");
  assert.match(await page.textContent("#message-body"), /colonne «\sFichiers joints\s»/);
  await t.k.press("Escape");
  await drag("drop", await t.at(3, 8), "/moi/Reçu.calc");
  await page.click("#message button.primary");
  await page.waitForFunction(() => document.querySelector("#file-name").textContent === "Reçu");
});

await test("fichiers joints aux cellules", async (page, t) => {
  const { type, go, k, shown, content, menu, at } = t;
  const join = async (cell, ...paths) => {
    await go(cell);
    await page.evaluate((p) => (window.__dialog = p), paths);
    await menu("Insertion", "Joindre un fichier…");
    await page.waitForTimeout(80);
  };
  const over = async (column, row) => {
    await page.mouse.move(...(await at(7, 12)));
    await page.waitForTimeout(300);
    await page.mouse.move(...(await at(column, row)), { steps: 3 });
    await page.waitForTimeout(350);
    return page.locator(".joint-tip").evaluate((e) => (e.hidden ? null : [...e.querySelectorAll(".link-open")].map((b) => b.textContent)));
  };
  const opened = () => page.evaluate(() => window.__piece);
  await type("A1", "c", "a", "b");
  await join("A1", "/moi/contrat.pdf");
  assert.equal(await shown("A1"), "c", "le texte de la cellule reste");
  await join("B1", "/moi/2027.txt", "/moi/un, deux.xlsx");
  assert.equal(await shown("B1"), "2027.txt, un deux.xlsx");
  assert.deepEqual(await over(1, 1), ["contrat.pdf"]);
  await page.locator(".joint-tip .link-open").click();
  assert.equal((await opened()).nom, "contrat.pdf");
  // Le trombone ouvre le fichier, ou montre la liste s'il y en a plusieurs.
  await page.evaluate(() => (window.__piece = null));
  const clip = async (column, row) => {
    const [x, y] = await at(column, row);
    await page.mouse.click(x + 35, y);
  };
  await clip(1, 1);
  assert.equal((await opened()).nom, "contrat.pdf");
  await clip(2, 1);
  assert.equal(await page.locator(".joint-tip .link-open").count(), 2);
  // Le fichier suit sa ligne au tri.
  await go("A1:B3");
  await menu("Données", "Trier de A à Z");
  await page.waitForTimeout(80);
  assert.equal(await shown("A3"), "c");
  assert.deepEqual(await over(1, 3), ["contrat.pdf"]);
  assert.equal(await over(1, 1), null);
  await k.press("Control+z");
  // L'original a changé.
  const { id } = await opened();
  await page.evaluate((i) => ((window.__changed = new Set([i])), window.dispatchEvent(new Event("focus"))), id);
  await page.waitForTimeout(80);
  await over(1, 1);
  if (IMAGES) await page.screenshot({ path: `${IMAGES}/joint.png` });
  await page.locator(".joint-tip button", { hasText: "Mettre à jour la copie" }).click();
  await page.click("#message button.primary");
  await page.waitForTimeout(80);
  await clip(1, 1);
  assert.notEqual((await opened()).id, id);
  await over(1, 1);
  assert.equal(await page.locator(".joint-changed").count(), 0);
  // Retirer : le nom écrit s'en va avec le fichier, pas un autre texte.
  await page.locator(".joint-tip [title='Retirer le fichier']").click();
  assert.equal(await shown("A1"), "c");
  assert.equal(await over(1, 1), null);
  await over(2, 1);
  await page.locator(".joint-tip [title='Retirer le fichier']").first().click();
  assert.equal(await shown("B1"), "un deux.xlsx");
  await over(2, 1);
  await page.locator(".joint-tip [title='Retirer le fichier']").click();
  assert.equal(await content("B1"), "");
  await k.press("Control+z");
  assert.deepEqual(await over(2, 1), ["un deux.xlsx"]);
});

await test("fichier glissé sur un Mac : la barre de titre ne compte pas", async (page) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "platform", { get: () => "MacIntel" });
    window.__titleBar = 28;
  });
  await page.reload();
  await page.waitForSelector(".tab-row.active");
  await withTables(page, tools(page));
  await page.click(".tv-add");
  await column(page, "Devis", "fichiers");
  const box = await cell(page, 1, 4).boundingBox();
  await page.evaluate(([x, y]) => window.__drag("over", x, y, []), [box.x + 10, box.y + box.height - 2 + 28]);
  const mark = await page.locator(".drop-mark").boundingBox();
  assert.ok(Math.abs(mark.y + mark.height / 2 - box.y - box.height / 2) < 2);
});

await test("table : choix, date et case", async (page, t) => {
  await withTables(page, t);
  const { k } = t;
  await page.locator(".tv-title button", { hasText: "Statut" }).click();
  await page.locator(".menu-item", { hasText: "Modifier la colonne" }).click();
  await column(page, "Statut", "choix", ["column-options", "Envoyé\nPayé"]);
  await cell(page, 1, 3).click();
  await k.type("Annulé");
  await k.press("Enter");
  assert.equal(await page.locator(".tv-chip").first().textContent(), "Annulé");
  await page.click(".tv-add");
  await column(page, "Fait", "case");
  await page.locator(".tv-row.row .tv-check").nth(1).click();
  assert.equal(await page.locator('.tv-check[aria-checked="true"]').count(), 1);
  await page.click(".tv-add");
  await column(page, "Échéance", "date");
  await cell(page, 1, 5).click();
  await k.type("3/2/2027");
  await k.press("Enter");
  assert.equal(await cell(page, 1, 5).textContent(), "03/02/2027");
  await cell(page, 1, 5).dblclick();
  await page.locator(".tv-days button", { hasText: "15" }).click();
  assert.equal(await cell(page, 1, 5).textContent(), "15/02/2027");
  await cell(page, 2, 5).click();
  await k.type("demain");
  await k.press("Enter");
  assert.equal(await page.locator(".tv-cell.invalid").count(), 1);
  if (process.env.IMAGES) {
    const shot = (n) => page.screenshot({ path: `${process.env.IMAGES}/${n}.png` });
    await cell(page, 1, 5).dblclick();
    await shot("date");
    await k.press("Escape");
    await page.click(".tv-add");
    await column(page, "Client", "reference", ["column-target", { label: "Clients" }]);
    await cell(page, 1, 6).click();
    await k.press("Enter");
    await shot("lien");
    await k.press("ArrowDown");
    await k.press("Enter");
    await cell(page, 1, 1).click();
    await k.press("Shift+Enter");
    await page.emulateMedia({ colorScheme: "dark" });
    await shot("fiche");
    await page.emulateMedia({ colorScheme: "light" });
    await page.locator(".tv-title button", { hasText: "Montant" }).click();
    await shot("menu");
    await page.locator(".menu-item", { hasText: "Modifier la colonne" }).click();
    await page.check("#column-calculated");
    await page.fill("#column-formula", "[Montan]*2");
    await shot("colonne");
    await page.locator("#message-buttons button").first().click();
    await t.menu("Données", "Regrouper par", "Statut");
    await t.menu("Données", "Filtrer…");
    await shot("filtre");
    await page.locator("#message-buttons button").first().click();
    await page.click(".tv-tab.add");
    await page.locator(".menu-item", { hasText: "Fiches" }).click();
    await k.press("Enter");
    await page.waitForTimeout(80);
    await shot("fiches");
  }
});

await test("tableau de bord : tableau croisé, chiffre, graphique et liste", async (page, t) => {
  const { k, menu, type, shown } = t;
  const ok = async () => {
    await page.click("#message-buttons .primary");
    await page.waitForTimeout(80);
  };
  await type("A1", "Poste", "Courses", "Loisirs", "Courses");
  await type("B1", "Mois", "Janvier", "Janvier", "Février");
  await type("C1", "Montant", "40", "15", "60");
  await t.go("B2");
  // Un tableau croisé depuis les cellules.
  await menu("Données", "Tableau croisé…");
  assert.equal(await page.inputValue("#block-cells"), "A1:C4");
  await page.selectOption("#block-column select", { label: "Mois" });
  assert.match(await page.textContent(".tb-preview"), /Total/);
  await ok();
  const rows = (n = 0) => page.locator(".tb-card").nth(n).locator("tr").evaluateAll((l) => l.map((r) => [...r.children].map((c) => c.textContent).join("|")));
  assert.deepEqual(await rows(), ["Poste|Janvier|Février|Total", "Courses|40|60|100", "Loisirs|15||15", "Total|55|60|115"]);
  assert.equal(await page.textContent(".tb-card h3"), "Montant par poste et mois");
  assert.equal(await page.locator(".tab-row.active .tab-title").textContent(), "Tableau croisé");
  const add = async (kind) => {
    await page.click(".tb-add");
    await page.locator(".menu-item", { has: page.locator(`.label:text-is("${kind}")`) }).click();
  };
  // Petite fenêtre : les boutons restent visibles.
  await page.setViewportSize({ width: 800, height: 460 });
  await page.locator(".tb-card").first().locator(".tb-more").click();
  await page.locator(".menu-item:visible", { has: page.locator('.label:text-is("Modifier…")') }).click();
  const seen = await page.locator("#message-buttons .primary").evaluate((b) => {
    const box = b.getBoundingClientRect();
    return box.bottom <= innerHeight && document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2) === b;
  });
  if (IMAGES) await page.screenshot({ path: `${IMAGES}/petite.png` });
  assert.ok(seen);
  await k.press("Escape");
  await page.setViewportSize({ width: 1200, height: 800 });
  await page.click(".tb-add");
  if (IMAGES) await page.screenshot({ path: `${IMAGES}/ajouter.png` });
  assert.ok(await page.locator(".menu-item:visible .label").evaluateAll((l) => l.every((x) => x.scrollWidth <= x.clientWidth)));
  await k.press("Escape");
  // Il se met à jour avec la feuille.
  await page.locator(".tab-row", { hasText: "Feuil1" }).click();
  await type("C2", "100");
  await page.locator(".tab-row", { hasText: "Tableau croisé" }).click();
  assert.equal((await rows())[1], "Courses|100|60|160");
  await add("Chiffre");
  await page.fill("#block-title", "Dépensé");
  await page.press("#block-title", "Enter");
  await page.waitForTimeout(80);
  assert.equal(await page.locator(".tb-card .tb-figure strong").textContent(), "175");
  await add("Graphique");
  await ok();
  await add("Texte");
  await page.fill("#block-text", "Penser au loyer");
  await ok();
  assert.equal(await page.locator(".tb-card").count(), 4);
  // Survol du graphique.
  const box = await page.locator(".tb-card .tb-chart").boundingBox();
  await page.mouse.move(box.x + box.width * 0.3, box.y + box.height * 0.6);
  assert.match(await page.textContent("#chart-tip"), /Courses.*160/);
  if (IMAGES) await page.screenshot({ path: `${IMAGES}/bord.png` });
  await page.mouse.move(5, 5);
  // Déplacer, annuler, supprimer.
  const act = async (n, ...labels) => {
    await page.locator(".tb-card").nth(n).locator(".tb-more").click();
    for (const label of labels) await page.locator(".menu-item:visible", { has: page.locator(`.label:text-is("${label}")`) }).last().click();
  };
  await act(1, "Placer avant");
  assert.equal(await page.locator(".tb-card h3").first().textContent(), "Dépensé");
  await k.press("Control+z");
  assert.equal(await page.locator(".tb-card h3").first().textContent(), "Montant par poste et mois");
  await act(3, "Supprimer");
  assert.equal(await page.locator(".tb-card").count(), 3);
  await act(0, "Modifier…");
  await page.selectOption("#block-share", "ligne");
  if (IMAGES) await page.screenshot({ path: `${IMAGES}/bloc.png` });
  await ok();
  assert.match((await rows())[1], /^Courses\|62,5/);
  // Les menus de la feuille ne s'appliquent pas ici.
  await page.locator(".menubar-item", { hasText: "Format" }).click();
  assert.equal(await page.locator(".menu-item:visible").count(), 1);
  await k.press("Escape");
  await page.locator(".tab-row", { hasText: "Feuil1" }).click();
  assert.equal(await shown("C2"), "100");
});

await test("tableau de bord : liste d'une table et fiche", async (page, t) => {
  await withTables(page, t);
  await page.click("#sheet-add");
  await page.locator(".menu-item", { hasText: "réunis sur une page" }).click();
  await page.click(".tb-add");
  await page.locator(".menu-item", { has: page.locator('.label:text-is("Liste de lignes")') }).click();
  await page.selectOption("#block-source", { label: "Clients" });
  await page.click("#message-buttons .primary");
  if (IMAGES) await page.screenshot({ path: `${IMAGES}/liste.png` });
  await page.locator(".tb-card .tb-list tbody tr").nth(1).click();
  assert.equal(await page.textContent(".tv-card h2"), "Martin");
  // Un tableau croisé depuis la table.
  await t.menu("Données", "Tableau croisé…");
  await page.click("#message-buttons .primary");
  await page.waitForSelector(".tb-card .tb-table");
  assert.ok((await page.locator(".tb-card .tb-table tr").count()) > 2);
});

await test("annuler montre la feuille concernée", async (page, { type, k, menu, shown }) => {
  await type("A1", "un");
  await menu("Insertion", "Feuille");
  await type("A1", "deux");
  await k.press("Control+z");
  const active = () => page.locator(".tab-row.active .tab-title").textContent();
  assert.equal(await active(), "Feuil2");
  await page.locator(".tab-row", { hasText: "Feuil1" }).click();
  await type("A2", "trois");
  await page.locator(".tab-row", { hasText: "Feuil2" }).click();
  await k.press("Control+z");
  assert.equal(await active(), "Feuil1");
  assert.equal(await shown("A2"), "");
  await page.locator(".tab-row", { hasText: "Feuil2" }).click();
  await k.press("Control+y");
  assert.equal(await active(), "Feuil1");
  assert.equal(await shown("A2"), "trois");
});

await test("filtre et calendrier : rien n'est caché", async (page, { type, go, menu, k }) => {
  await type("A1", "Dernier appel reçu", "01/02/2026", "02/02/2026");
  await go("A2");
  await menu("Données", "Filtre");
  if (IMAGES) await page.screenshot({ path: `${IMAGES}/titre.png` });
  await k.press("Control+z");
  await page.setViewportSize({ width: 1200, height: 520 });
  await menu("Données", "Créer une table avec ce tableau…");
  await k.type("Appels");
  await k.press("Enter");
  await page.waitForSelector("#table-view .tv-row");
  for (let i = 0; i < 6; i++) {
    await page.locator(".tv-row.new .tv-cell").first().click();
    await k.type(`0${i + 1}/03/2026`);
    await k.press("Enter");
  }
  await cell(page, 6, 1).dblclick();
  // Entier et cliquable, même dans une fenêtre très basse.
  const ends = await page.evaluate(() => {
    const box = document.querySelector(".tv-calendar").getBoundingClientRect();
    return [box.top + 6, box.bottom - 6].map((y) => !!document.elementFromPoint(box.left + 20, y)?.closest(".tv-calendar"));
  });
  if (IMAGES) await page.screenshot({ path: `${IMAGES}/calendrier.png` });
  assert.deepEqual(ends, [true, true]);
});

await browser.close();
await server.close();
console.log(failures ? `${failures} échec(s)` : "Tout passe");
process.exit(failures ? 1 : 0);
