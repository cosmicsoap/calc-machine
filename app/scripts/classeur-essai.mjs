// Fabrique le classeur d'essai, à compléter à chaque nouveauté :
//     node scripts/classeur-essai.mjs /chemin/Essai.calc

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import init from "@ironcalc/wasm";
import { createServer } from "vite";

const here = (path) => fileURLToPath(new URL(path, import.meta.url));
const target = resolve(process.argv[2] ?? "Essai Calc machine.calc");
await init({ module_or_path: readFileSync(here("../node_modules/@ironcalc/wasm/wasm_bg.wasm")) });
const server = await createServer({ root: here(".."), server: { middlewareMode: true, hmr: false, ws: false }, appType: "custom", optimizeDeps: { noDiscovery: true }, logLevel: "error" });
const load = (path) => server.ssrLoadModule(path);
const [{ newWorkbook }, tables, { setList }, { addChart }, { group }, analyse, couleurs, { CHECKBOX, writeCheck }, { setNote }] = await Promise.all(["/src/moteur.ts", "/src/tables.ts", "/src/listes.ts", "/src/graphiques.ts", "/src/groupe.ts", "/src/analyse.ts", "/src/couleurs.ts", "/src/regles.ts", "/src/notes.ts"].map(load));

/** Un petit PDF, déjà joint à une ligne. */
function pdf(lines) {
  const text = `BT /F1 20 Tf 60 760 Td 30 TL ${lines.map((l) => `(${l.replace(/[()\\]/g, "\\$&")}) Tj T*`).join(" ")} ET`;
  const objects = ["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [3 0 R] /Count 1 >>", "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>", `<< /Length ${text.length} >>\nstream\n${text}\nendstream`, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>"];
  let out = "%PDF-1.4\n";
  const places = objects.map((o, i) => {
    const at = out.length;
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
    return `${String(at).padStart(10, "0")} 00000 n \n`;
  });
  const end = out.length;
  out += `xref\n0 6\n0000000000 65535 f \n${places.join("")}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${end}\n%%EOF\n`;
  const bytes = Buffer.from(out, "latin1");
  return { bytes, id: `pj-${createHash("sha256").update(bytes).digest("hex")}` };
}
const PLAN = pdf(["Plan d'accès", "Un document d'essai, joint à la journée portes ouvertes.", "S'il s'affiche, tout va bien."]);

const book = newWorkbook("Essai Calc machine");
const letter = (c) => String.fromCharCode(64 + c);

/** Ajoute une feuille remplie, avec ses titres en gras et figés. */
function sheet(name, widths, rows, { header = 1, formats = {} } = {}) {
  if (sheet.used) book.newSheet();
  sheet.used = true;
  const at = book.getWorksheetsProperties().length - 1;
  book.renameSheet(at, name);
  rows.forEach((row, r) => row.forEach((value, c) => value !== "" && value !== null && book.setUserInput(at, r + 1, c + 1, String(value))));
  widths.forEach((w, c) => book.setColumnsWidth(at, c + 1, c + 1, w));
  style(at, header, 1, 1, widths.length, { "font.b": "true", "fill.color": "#DDE5EC" });
  for (const [column, format] of Object.entries(formats)) style(at, header + 1, Number(column), rows.length - header, 1, { num_fmt: format });
  book.setFrozenRowsCount(at, header);
  return at;
}
const style = (at, row, column, height, width, settings) => {
  for (const [path, value] of Object.entries(settings)) book.updateRangeStyle({ sheet: at, row, column, width, height }, path, value);
};

// --- À essayer ----------------------------------------------------------------------------

const STEPS = [
  ["Couleurs automatiques", "Offres", "Change une décision en « Écarté ».", "Toute la ligne devient grise et barrée."],
  ["Couleurs automatiques", "Offres", "Clique sur une case « Refusé », puis Format > Couleurs automatiques… > Ajouter une règle.", "La fenêtre propose déjà la ligne et la valeur. Choisis une couleur, puis Ajouter."],
  ["Liens", "Offres", "Survole une case de la colonne Lien, puis clique sur l'adresse.", "Le navigateur s'ouvre sur exemple.fr. Le crayon modifie le lien."],
  ["Cases à cocher", "Offres", "Clique sur une case de la colonne Relancé, puis essaie la barre d'espace.", "Elle se coche et se décoche, et le compte à droite suit."],
  ["Règles de saisie", "Offres", "Écris 15 dans la colonne Intérêt.", "La valeur est refusée : il faut un nombre entre 0 et 10."],
  ["Notes", "Offres", "Survole la case au petit coin orange, puis ajoute une note ailleurs avec Insertion > Note…", "La note s'affiche à côté de la case, et suit sa ligne quand tu tries."],
  ["Calendrier", "Candidatures", "Clique sur la vue « Calendrier », puis fais glisser une candidature vers un autre jour.", "Elle change de jour, et sa date « Envoyée le » aussi."],
  ["Formulaire", "Entreprises", "Clique sur le + à côté de la vue, puis Formulaire. Remplis-le et ajoute la ligne.", "« Ligne ajoutée. » s'affiche, et la ligne est dans « Toutes les lignes »."],
  ["Noms", "Budget", "Sélectionne B2 à B7, écris « prévu » à la place de B2:B7 en haut à gauche, puis Entrée. Ailleurs, écris =SOMME(prévu).", "Le résultat est 1 385."],
  ["Reprise d'Excel", "Toutes", "Ouvre ton vrai suivi de candidatures avec Fichier > Ouvrir…", "Ses liens, ses couleurs et ses commentaires sont là. Ton fichier d'origine ne change pas."],
  ["Quitter", "Toutes", "⌘Q, puis rouvre l'application.", "Tout est là, même ce que tu venais d'écrire."],
  ["Formules", "Budget", "Change un montant de la colonne B.", "Le total, le reste et les graphiques suivent."],
  ["Formules", "Budget", "Dans une case vide, écris =SOMME(B2:B7) puis Entrée.", "Le total des dépenses prévues : 1 385."],
  ["Recopier", "Budget", "Tire vers le bas le petit carré de la case D2.", "La formule s'adapte à chaque ligne."],
  ["Graphiques", "Budget", "Fais glisser un graphique, puis double-clique dessus.", "Il se déplace, puis ses réglages s'ouvrent."],
  ["Listes déroulantes", "Contacts", "Clique sur une case de la colonne Groupe, puis sur sa flèche.", "Quatre choix sont proposés."],
  ["Trier", "Contacts", "Données > Trier, par Nom.", "Élodie et Émile sont rangés avec les E."],
  ["Filtrer", "Contacts", "Données > Filtre, puis le bouton du titre Ville.", "Seules les villes cochées restent."],
  ["Rechercher", "Contacts", "⌘F, puis écris « elodie » sans accent.", "Élodie est trouvée quand même."],
  ["Annuler", "Contacts", "⌘Z plusieurs fois.", "Le tri et le filtre se défont un par un."],
  ["Créer une table", "Suivi à convertir", "Place-toi dans le tableau, puis Données > Créer une table avec ce tableau…", "Une nouvelle table s'ajoute à gauche, la feuille ne change pas."],
  ["Saisir dans une table", "Candidatures", "Écris un poste dans « Nouvelle ligne », puis Tab.", "Une ligne s'ajoute, le calendrier et les listes s'ouvrent."],
  ["Vues", "Candidatures", "Clique sur « À relancer », « Par statut » et « En fiches ».", "Les mêmes lignes, montrées autrement."],
  ["Fiche", "Candidatures", "Clique sur le numéro d'une ligne, là où une flèche apparaît.", "Sa fiche s'ouvre à droite."],
  ["Liens", "Entreprises", "Ouvre la fiche de « Atelier Nord ».", "Ses candidatures sont listées en bas."],
  ["Liens", "Entreprises", "Renomme « Atelier Nord ».", "Le nouveau nom apparaît aussi dans Candidatures."],
  ["Colonne calculée", "Candidatures", "Clique sur le titre Ville, puis Modifier la colonne…", "La formule [Entreprise].[Ville] se lit dans la fenêtre."],
  ["Feuille et table", "Bilan", "Change un statut dans Candidatures, puis reviens dans Bilan.", "Les nombres et le graphique ont changé."],
  ["Liens vers plusieurs lignes", "Entretiens", "Double-clique dans la colonne Candidatures, puis choisis-en deux.", "Les deux noms s'affichent, et le total des salaires suit."],
  ["Fichiers joints", "Entretiens", "Dans la colonne Documents, clique sur « Plan d'accès.pdf ».", "Le PDF s'ouvre dans ton lecteur habituel."],
  ["Fichiers joints", "Entretiens", "Glisse un PDF sur une autre ligne, ou survole sa case Documents et clique sur « + Joindre ».", "Son nom s'affiche sur la bonne ligne, et un clic l'ouvre."],
  ["Fichier dans une cellule", "Contacts", "Glisse un fichier texte ou un PDF sur une case vide, puis clique sur le trombone.", "Le fichier s'ouvre en consultation seule."],
  ["Original modifié", "Contacts", "Modifie le fichier texte d'origine, enregistre-le, puis reviens dans Calc machine.", "Le trombone devient orange. Au survol, « Mettre à jour la copie… » remplace la copie."],
  ["Renommer", "N'importe laquelle", "Clique sur le nom du classeur, en haut, et change-le. Puis Fichier > Afficher dans le Finder.", "Le fichier a son nouveau nom dans le Finder, et l'historique des versions est toujours là."],
  ["Coller sans mise en forme", "N'importe laquelle", "Copie une cellule en couleur, puis Édition > Coller sans mise en forme ailleurs.", "Seule la valeur arrive, sans la couleur."],
  ["Zoom et plein écran", "N'importe laquelle", "⌘+ et ⌘- changent la taille de la grille. Affichage > Plein écran, deux fois.", "La grille grandit et rétrécit. La fenêtre prend tout l'écran, puis revient."],
  ["Date du jour", "N'importe laquelle", "Insertion > Date du jour.", "La date d'aujourd'hui s'écrit dans la cellule."],
  ["Fichiers récents", "N'importe laquelle", "Fichier > Fichiers récents.", "Les derniers fichiers ouverts sont listés avec leur dossier, et un clic en rouvre un."],
  ["Importer", "Entreprises", "Données > Importer un fichier dans cette table…, avec « Entreprises à importer.csv ».", "2 lignes mises à jour et 1 ajoutée sont annoncées."],
  ["Copier une liste", "Contacts", "Tire vers le bas le petit carré de la case C25.", "Les nouvelles cases ont aussi leur flèche."],
  ["Tableau de bord", "Tableau de bord", "Change un montant dans Dépenses, puis reviens dans Tableau de bord.", "Le total, le tableau et les graphiques ont changé."],
  ["Tableau de bord", "Tableau de bord", "Bouton ⋮ du graphique, puis Modifier…, et choisis un autre type.", "L'aperçu change tout de suite, puis le bloc."],
  ["Tableau de bord", "Tableau de bord", "Ajoute un bloc « Liste de lignes » avec la vue « À relancer ».", "Un clic sur une ligne ouvre sa fiche."],
  ["Tableau croisé", "Dépenses", "Données > Tableau croisé…, avec Personne en lignes et Poste en colonnes.", "Une page s'ajoute avec les totaux de chacun."],
  ["Tableau croisé", "Contacts", "Données > Tableau croisé…, avec Ville en lignes et Groupe en colonnes.", "Il marche aussi sur une feuille ordinaire."],
  ["Versions", "Toutes", "Fichier > Historique des versions…, écris un nom, puis Garder la version actuelle.", "Elle apparaît dans la liste, avec son nom."],
  ["Versions", "Toutes", "Change une case, rouvre l'historique et choisis cette version, puis Revenir à cette version.", "Le changement est décrit à droite, puis la case retrouve sa valeur."],
  ["CSV joint", "Contacts", "Glisse « Entreprises à importer.csv » sur une cellule, choisis Joindre, puis clique sur le trombone.", "Il s'ouvre dans un nouvel onglet de Calc machine, et refuse d'être modifié."],
  ["Styles", "Budget", "Sélectionne une ligne, puis Format > Styles > Total. Ensuite Format > Styles > Modifier les styles…, et change la couleur de Total.", "La ligne prend le style, puis change de couleur avec lui."],
  ["Styles", "Budget", "Mets une cellule en forme à ton goût, puis Format > Styles > Créer un style avec cette cellule….", "Ton style apparaît dans le menu et s'applique à d'autres cellules."],
  ["Imprimer", "Budget", "⌘P, puis Imprimer. Tu peux annuler dans la fenêtre du Mac.", "L'aperçu du Mac montre le tableau et les graphiques, dans le bon sens et sans page blanche."],
  ["PDF", "Budget", "⇧⌘P, puis Exporter.", "Le PDF montre le tableau et les graphiques."],
  ["Excel", "Toutes", "Fichier > Exporter en Excel, puis ouvre le fichier.", "Feuilles, listes et graphiques sont là."],
];
const last = STEPS.length + 4;
const todo = sheet(
  "À essayer",
  [185, 145, 120, 590, 480, 300],
  [
    ["Classeur d'essai de Calc machine"],
    ["Fais les essais dans l'ordre que tu veux, puis choisis un résultat dans la colonne C. Toutes les données sont inventées."],
    [`="Essayés : "&NBVAL(C5:C${last})&" sur ${STEPS.length}, à corriger : "&NB.SI(C5:C${last};"Problème")`],
    ["Fonction", "Feuille", "Résultat", "Ce qu'il faut faire", "Ce que tu dois voir", "Remarque"],
    // L'apostrophe garde les exemples de formule en texte.
    ...STEPS.map(([what, where, ...rest]) => [what, where, "", ...rest.map((text) => `'${text}`)]),
  ],
  { header: 4 },
);
style(todo, 1, 1, 3, 6, { "fill.color": "" });
style(todo, 2, 1, 2, 6, { "font.b": "false" });
style(todo, 1, 1, 1, 1, { "font.size": "18", "font.b": "true" });
book.setRowsHeight(todo, 1, 1, 34);
setList(book, todo, { r1: 5, c1: 3, r2: last, c2: 3 }, { values: ["OK", "Problème", "Pas compris"] }, true);

// --- Offres ----------------------------------------------------------------------------------

const DECISIONS = ["À étudier", "Envoyé", "Écarté", "Refusé"];
const offers = [
  ["Maquettiste", "voir l'offre", "14/12/2026", 1, 8, 0], ["Graphiste", "voir l'offre", "09/12/2026", 1, 7, 1], ["Vente en boutique", "voir l'offre", "", 2, 3, 0],
  ["Mise en page", "voir l'offre", "28/11/2026", 3, 6, 1], ["Illustration", "voir l'offre", "", 0, 9, 0], ["Accueil", "voir l'offre", "", 2, 2, 0], ["Webdesign", "voir l'offre", "18/12/2026", 1, 10, 0],
];
const offersAt = sheet(
  "Offres",
  [170, 110, 110, 110, 85, 85, 20, 125, 50],
  [["Poste", "Lien", "Envoyé le", "Décision", "Intérêt", "Relancé"], ...offers.map(([job, link, sent, decision, mark, again]) => [job, link, sent, DECISIONS[decision], mark, again ? "TRUE" : "FALSE"])],
);
style(offersAt, 1, 7, 1, 3, { "fill.color": "" });
book.setUserInput(offersAt, 2, 8, "Déjà relancés");
book.setUserInput(offersAt, 2, 9, "=NB.SI(F2:F40;VRAI)");
offers.forEach((_, i) => book.setCellLink(offersAt, i + 2, 2, { type: "External", target: `https://exemple.fr/offre-${i + 1}`, tooltip: null }));
setList(book, offersAt, { r1: 2, c1: 4, r2: 40, c2: 4 }, { values: DECISIONS }, true);
setList(book, offersAt, { r1: 2, c1: 5, r2: 40, c2: 5 }, { values: writeCheck({ kind: "regle", type: "nombre", operator: "entre", limits: [0, 10], message: "" }) }, true);
setList(book, offersAt, { r1: 2, c1: 6, r2: 40, c2: 6 }, { values: CHECKBOX }, true);
setNote(book, offersAt, 2, 1, "Rappeler lundi matin, avant 10 h.");
const offerRows = { r1: 2, c1: 1, r2: 40, c2: 6 };
const grey = { kind: "style", column: 4, when: "egal", values: ["Écarté"], look: { fill: "#e8eaed", ink: "#6b7280", bold: false, strike: true } };
couleurs.saveColor(book, offersAt, offerRows, couleurs.buildRule(offerRows, grey));

// --- Budget ----------------------------------------------------------------------------------

const costs = [["Loyer", 720, 720], ["Courses", 320, 347.8], ["Transports", 75, 68.4], ["Sorties", 120, 155], ["Téléphone", 30, 29.99], ["Énergie", 120, 98.5]];
const budget = sheet(
  "Budget",
  [150, 110, 110, 110, 40],
  [["Poste", "Prévu", "Dépensé", "Reste"], ...costs.map(([name, a, b], i) => [name, a, String(b).replace(".", ","), `=B${i + 2}-C${i + 2}`]), ["Total", "=SOMME(B2:B7)", "=SOMME(C2:C7)", "=SOMME(D2:D7)"]],
  { formats: { 2: '#,##0.00" €"', 3: '#,##0.00" €"', 4: '#,##0.00" €"' } },
);
style(budget, 8, 1, 1, 4, { "font.b": "true" });
const chart = { header: true, labels: true, byRow: false };
addChart(book, budget, { ...chart, row: 1, column: 6, dx: 0, dy: 5, w: 460, h: 270, type: "colonnes", title: "Prévu et dépensé", data: { sheet: budget, ranges: [{ r1: 1, c1: 1, r2: 7, c2: 3 }] } });
addChart(book, budget, { ...chart, row: 13, column: 6, dx: 0, dy: 0, w: 460, h: 270, type: "anneau", title: "Dépenses par poste", data: { sheet: budget, ranges: [{ r1: 1, c1: 1, r2: 7, c2: 1 }, { r1: 1, c1: 3, r2: 7, c2: 3 }] } });

// --- Contacts -----------------------------------------------------------------------------------

const names = ["Zoé Lambert", "Élodie Garnier", "Marc Petit", "Émile Roux", "Eva Morel", "Ali Benali", "Çelik Aydin", "Inès Faure", "Hugo Blanc", "Nadia Perrin", "Oscar Meunier", "Léa Fontaine", "Yanis Colin", "Jeanne Dupuis", "Tom Renard", "Àlex Vidal", "Rose Michel", "Karim Haddad", "Sofia Lopes", "Paul Girard", "Agnès Noël", "Bao Tran", "Clara Simon", "David Weiss"];
const towns = ["Lyon", "Nantes", "Lille", "Brest", "Dijon"];
const groups = ["Famille", "Amis", "Travail", "Club"];
const contacts = sheet(
  "Contacts",
  [180, 120, 120, 130, 110],
  [["Nom", "Ville", "Groupe", "Dernier appel", "Âge"], ...names.map((name, i) => [name, towns[(i * 3) % 5], groups[(i * 7) % 4], `${String(1 + ((i * 11) % 28)).padStart(2, "0")}/${String(7 + (i % 6)).padStart(2, "0")}/2026`, 19 + ((i * 17) % 53)])],
);
setList(book, contacts, { r1: 2, c1: 3, r2: names.length + 1, c2: 3 }, { values: groups }, true);

// --- Suivi à convertir ---------------------------------------------------------------------------

sheet(
  "Suivi à convertir",
  [200, 130, 120, 120, 90],
  [
    ["Livre", "Auteur", "Commencé le", "État", "Pages"],
    ["Les jours clairs", "A. Morin", "03/09/2026", "Lu", 312],
    ["Le port du nord", "J. Kaya", "21/09/2026", "Lu", 198],
    ["Petites machines", "L. Orsini", "05/10/2026", "En cours", 420],
    ["Trois hivers", "A. Morin", "", "À lire", 256],
    ["Carnet de sel", "P. Nguyen", "", "À lire", 174],
    ["La carte blanche", "J. Kaya", "18/11/2026", "En cours", 288],
    ["Un train de retard", "M. Diallo", "02/12/2026", "Lu", 233],
    ["Rue des Tilleuls", "L. Orsini", "", "À lire", 301],
    ["Basse saison", "P. Nguyen", "11/12/2026", "Lu", 265],
  ],
);

// --- Tables -----------------------------------------------------------------------------------------

const find = (name) => tables.readTables(book).find((t) => t.name === name);
const id = (table, name) => find(table).columns.find((c) => c.name === name).id;
const STATUS = ["À envoyer", "Envoyée", "Entretien", "Acceptée", "Refusée"];
group(book, () => {
  tables.createTable(book, "Entreprises", [{ name: "Nom", type: "texte" }, { name: "Ville", type: "texte" }, { name: "Secteur", type: "choix", options: ["Design", "Logiciel", "Édition"] }, { name: "Site", type: "texte" }], [
    ["Atelier Nord", "Lille", "Design", "atelier-nord.example"],
    ["Pixel & Cie", "Lyon", "Logiciel", "pixel.example"],
    ["Éditions du Quai", "Nantes", "Édition", "quai.example"],
    ["Studio Marée", "Brest", "Design", "maree.example"],
  ]);
  const candidatures = tables.createTable(
    book,
    "Candidatures",
    [
      { name: "Poste", type: "texte" },
      { name: "Entreprise", type: "reference", target: find("Entreprises").id },
      { name: "Statut", type: "choix", options: STATUS },
      { name: "Envoyée le", type: "date" },
      { name: "Salaire", type: "nombre", format: '#,##0.00" €"' },
      { name: "Relancée", type: "case" },
      { name: "Atouts", type: "choixMultiples", options: ["Télétravail", "Proche", "Formation", "Équipe"] },
      { name: "Ville", type: "texte", formula: "[Entreprise].[Ville]" },
    ],
    [
      ["Graphiste", "Atelier Nord", "Envoyée", "02/12/2026", "2150", "", "Proche, Équipe"],
      ["Intégrateur web", "Pixel & Cie", "Entretien", "24/11/2026", "2400", "oui", "Télétravail"],
      ["Maquettiste", "Éditions du Quai", "Refusée", "10/11/2026", "2050", "oui", ""],
      ["Illustration", "Studio Marée", "À envoyer", "", "1900", "", "Équipe, Formation"],
      ["Direction artistique", "Atelier Nord", "Envoyée", "15/12/2026", "2800", "", "Télétravail, Proche"],
      ["Support client", "Pixel & Cie", "Envoyée", "18/11/2026", "2000", "oui", "Formation"],
      ["Mise en page", "Éditions du Quai", "Acceptée", "28/10/2026", "2100", "", "Équipe"],
    ],
  );
  tables.createTable(
    book,
    "Entretiens",
    [
      { name: "Rencontre", type: "texte" },
      { name: "Date", type: "date" },
      { name: "Candidatures", type: "references", target: find("Candidatures").id },
      { name: "Documents", type: "fichiers" },
      { name: "Salaires", type: "nombre", format: '#,##0.00" €"', formula: "SOMME([Candidatures].[Salaire])" },
    ],
    [["Journée portes ouvertes", "08/01/2027", "Graphiste, Mise en page", "", ""], ["Appel avec Pixel & Cie", "12/01/2027", "Intégrateur web", "", ""], ["Salon du livre", "21/01/2027", "", "", ""]],
  );
  const talks = find("Entretiens");
  tables.attachFiles(book, talks.sheet, id("Entretiens", "Documents"), 2, [{ id: PLAN.id, nom: "Plan d'accès.pdf" }]);
  const column = (name) => id("Candidatures", name);
  const view = (name, settings, kind) => tables.changeView(book, candidatures, tables.addView(book, candidatures, name, undefined, kind), settings);
  view("À relancer", { filters: [{ column: column("Statut"), op: "est", value: "Envoyée" }, { column: column("Relancée"), op: "decoche", value: "" }], sorts: [{ column: column("Envoyée le"), descending: false }] });
  view("Par statut", { group: column("Statut") });
  view("En fiches", {}, "fiches");
  view("Calendrier", {}, "calendrier");
});

const report = sheet("Bilan", [150, 130, 40], [["Statut", "Candidatures"], ...STATUS.map((s, i) => [s, `=NB.SI(Candidatures.Statut;A${i + 2})`]), ["Total", "=SOMME(B2:B6)"], ["Salaire moyen", "=MOYENNE(Candidatures.Salaire)"]]);
style(report, 7, 1, 1, 2, { "font.b": "true" });
style(report, 8, 2, 1, 1, { num_fmt: '#,##0.00" €"' });
addChart(book, report, { ...chart, row: 1, column: 4, dx: 0, dy: 5, w: 460, h: 270, type: "barres", title: "Candidatures par statut", data: { sheet: report, ranges: [{ r1: 1, c1: 1, r2: 6, c2: 2 }] } });

// --- Dépenses et tableau de bord ---------------------------------------------------------------------

const POSTS = ["Courses", "Loisirs", "Transports", "Maison", "Santé"];
group(book, () => {
  tables.createTable(
    book,
    "Dépenses",
    [
      { name: "Achat", type: "texte" },
      { name: "Date", type: "date" },
      { name: "Poste", type: "choix", options: POSTS },
      { name: "Montant", type: "nombre", format: '#,##0.00" €"' },
      { name: "Personne", type: "choix", options: ["Alix", "Sam"] },
    ],
    [
      ["Supermarché", "03/09/2026", 0, "84,20", 0], ["Cinéma", "12/09/2026", 1, "22", 1], ["Train", "18/09/2026", 2, "47,50", 0], ["Lampe", "26/09/2026", 3, "39,90", 1],
      ["Marché", "04/10/2026", 0, "31,60", 1], ["Concert", "10/10/2026", 1, "56", 0], ["Pharmacie", "15/10/2026", 4, "18,40", 1], ["Essence", "21/10/2026", 2, "62,10", 1],
      ["Supermarché", "07/11/2026", 0, "97,35", 0], ["Peinture", "14/11/2026", 3, "73,80", 0], ["Livre", "19/11/2026", 1, "19,90", 1], ["Dentiste", "27/11/2026", 4, "45", 0],
      ["Marché", "05/12/2026", 0, "42,70", 1], ["Train", "11/12/2026", 2, "88", 0], ["Restaurant", "19/12/2026", 1, "64,50", 1], ["Rideaux", "22/12/2026", 3, "58,30", 1],
    ].map((row) => [row[0], row[1], POSTS[row[2]], row[3], ["Alix", "Sam"][row[4]]]),
  );
  const source = { table: find("Dépenses").id };
  const key = (name) => String(id("Dépenses", name));
  const sum = [{ fn: "somme", key: key("Montant") }];
  const board = analyse.createBoard(book, "Tableau de bord");
  const add = (kind, settings) => analyse.saveBlock(book, board, { ...analyse.newBlock(kind, source), values: sum, ...settings });
  add("chiffre", { title: "Total dépensé" });
  add("chiffre", { title: "Dépense moyenne", values: [{ fn: "moyenne", key: key("Montant") }] });
  add("texte", { title: "À quoi sert cette page", text: "Elle résume la table Dépenses. Rien n'est à recopier : change une dépense, et tout suit.", source: undefined });
  add("croise", { rows: [{ key: key("Poste") }], column: { key: key("Date"), by: "mois" } });
  add("graphique", { rows: [{ key: key("Date"), by: "mois" }], column: { key: key("Personne") }, chart: "empilees", title: "Dépenses par mois et par personne" });
  add("graphique", { rows: [{ key: key("Poste") }], chart: "anneau", title: "Répartition par poste" });
});

// ----------------------------------------------------------------------------------------------------

for (let s = 0; s < book.getWorksheetsProperties().length; s++) {
  for (let r = 1; r <= 30; r++) for (let c = 1; c <= 12; c++) {
    const text = book.getFormattedCellValue(s, r, c);
    if (text.startsWith("#")) throw new Error(`${book.getWorksheetsProperties()[s].name} ${letter(c)}${r} : ${text}`);
  }
}
book.setSelectedSheet(0);
book.setSelectedCell(5, 3);
const temp = mkdtempSync(join(tmpdir(), "essai-"));
writeFileSync(join(temp, "classeur.bin"), book.toBytes());
mkdirSync(join(temp, "pieces"));
writeFileSync(join(temp, "pieces", PLAN.id), PLAN.bytes);
execFileSync("cargo", ["run", "-q", "-p", "cm-fichier", "--example", "ranger", "--", join(temp, "classeur.bin"), target, join(temp, "pieces")], { cwd: here("../.."), stdio: "inherit" });
rmSync(temp, { recursive: true });
writeFileSync(
  join(dirname(target), "Entreprises à importer.csv"),
  "\ufeffNom;Ville;Secteur;Site\r\nAtelier Nord;Roubaix;Design;atelier-nord.example\r\nPixel & Cie;Lyon;Logiciel;pixel-et-cie.example\r\nMaison Lune;Dijon;Édition;lune.example\r\n",
);
await server.close();
console.log(target);
process.exit();
