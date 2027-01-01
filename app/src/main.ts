// Point d'entrée : relie la grille, la saisie, le panneau des feuilles, les
// menus et la barre d'outils au classeur ouvert.

import { BorderType, BorderStyle } from "@ironcalc/wasm";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { getCurrentWindow } from "@tauri-apps/api/window";

import { Guide, appVersion, openAbout, openReport, openShortcuts, setupHelp } from "./commun/aide";
import { ICONS } from "./commun/icons";
import { SEP, closeMenus, popup, setupMenubar, type MenuItem } from "./commun/menus";
import { isLinux, isMac, localizeShortcutTitles } from "./commun/platform";
import { THEME_LABELS, initTheme, keepPageLight, setKeepPageLight, setTheme, themeChoice } from "./commun/theme";
import { checkForUpdates } from "./commun/updates";
import * as docs from "./documents";
import { askChart } from "./feuilles/graphique";
import { FindBar } from "./feuilles/chercher";
import { askBackups } from "./feuilles/copies";
import { askHistory } from "./feuilles/historique";
import { askCsvExport, askCsvOptions } from "./feuilles/csv";
import { filterPanel } from "./feuilles/filtre";
import { Grid, type Hit } from "./feuilles/grille";
import { layOut } from "./feuilles/impression";
import { SheetPanel } from "./feuilles/panneau";
import { askRule, askRules, type RuleAnswer } from "./feuilles/couleurs";
import { askEntryRule } from "./feuilles/regle";
import { askCellName, askNames } from "./feuilles/noms";
import { askNote, NoteTip } from "./feuilles/note";
import { askLink, LinkTip } from "./feuilles/lien";
import { askPdfOptions } from "./feuilles/pdf";
import type { ChartZone } from "./feuilles/trace-graphique";
import { Editor } from "./feuilles/saisie";
import * as files from "./fichiers";
import { addChart, deleteChart, type ChartSettings } from "./graphiques";
import { buildRule, removeColor, saveColor } from "./couleurs";
import { CHECKBOX, boxValue, writeCheck } from "./regles";
import { setNote } from "./notes";
import { findName, nameOf, nameProblem, readNames, removeName, saveName, shiftNames, tidyName } from "./noms";
import { group } from "./groupe";
import { canOpenUrl, locate, type CellLink } from "./liens";
import { choices, copyLists, forgetDeleted, parseSource, pasteLists, removeLists, setList, sourceName, sourceOf, type Source } from "./listes";
import {
  LAST_COLUMN,
  LAST_ROW,
  changeDecimals,
  columnName,
  evenRows,
  fontName,
  loadEngine,
  rangeName,
  toArea,
  type Range,
  readWorkbook,
} from "./moteur";
import { createBoard, isBoard, newBlock, saveBlock, withBoardsWritten } from "./analyse";
import { askBlock } from "./bord/fenetre";
import { BoardView } from "./bord/vue";
import { nameVersion } from "./sauvegardes";
import { changedOriginal, checkOriginals } from "./originaux";
import { filesAt, readJoints, setFiles } from "./joints";
import { JointTip, type JointCell } from "./feuilles/joint";
import { askStyle, askStyles, lookOf } from "./feuilles/styles";
import { applyStyle, deleteStyle, readStyles, saveStyle, styleAt, styleFrom, styleLabel, type NamedLook } from "./styles";
import { fillPaper } from "./feuilles/papier";
import { plainValues } from "./valeurs";
import { clearRecents, forgetRecent, recentFiles, splitPath } from "./recents";
import { change as groupChange, readTables, tableFromRange } from "./tables";
import { parseShown } from "./graphiques";
import { askName } from "./tables/fenetres";
import { TableView } from "./tables/vue";
import { columnTitle, grownRange, guessHeader, readFilter, regionAround, sortRange, tableRange, usedColumns, writeFilter, type SortKey } from "./tri";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

initTheme();
document.querySelectorAll<HTMLElement>("[data-icon]").forEach((el) => {
  el.innerHTML = ICONS[el.dataset.icon!] + el.innerHTML;
});
localizeShortcutTitles();

await Promise.all([loadEngine(), document.fonts.load('300 16px "Lexend"'), document.fonts.load('600 16px "Lexend"')]);

const book = () => docs.activeDoc().workbook;

// --- Grille, saisie, panneau ----------------------------------------------------------

const guide: Guide = new Guide(() => renderDocs());
/** Un fichier joint ouvert en consultation ne se modifie pas : l'explique. */
function mayChange() {
  const doc = docs.activeDoc();
  if (!doc.viewing) return true;
  if (!document.querySelector("dialog[open]")) {
    void ask("Fichier en consultation", `« ${doc.from} » est un fichier joint : ce que vous y changeriez n'irait ni dans votre classeur, ni dans l'original. Pour travailler dessus, enregistrez-en une copie.`, [
      ["", "Fermer"],
      ["copy", "Enregistrer une copie…"],
    ]).then((answer) => answer === "copy" && saveAs());
    // Un mot tapé puis Entrée : la touche ne doit pas fermer le message aussitôt.
    const early = (e: KeyboardEvent) => e.key !== "Escape" && document.querySelector("dialog[open]") && (e.preventDefault(), e.stopPropagation());
    document.addEventListener("keydown", early, true);
    setTimeout(() => document.removeEventListener("keydown", early, true), 800);
  }
  return false;
}
const grid: Grid = new Grid($("grid"), {
  onSelect: () => {
    editor.update();
    updateToolbar();
  },
  onChange: () => {
    grid.copied = null;
    docs.changed();
    editor.update();
    updateToolbar();
    finder.update();
  },
  mayChange,
  onEdit: () => editor.open(),
  onList: () => editor.toggleList(),
  onFilter: (column) => openFilter(column),
  onMenu: (event, hit) => gridMenu(event, hit),
  onChart: () => void editChart(),
  onHover: showChartTip,
  onNote: (note) => noteTip.hover(editor.editing ? null : note),
  onLink: (link, open) => {
    if (link && open) followLink(link);
    else linkTip.hover(editor.editing ? null : link);
  },
  onJoint: (cell, open) => {
    if (cell && open && cell.files.length === 1) consult(cell.files[0]);
    else if (cell && open) jointTip.show(cell);
    else jointTip.hover(editor.editing ? null : cell);
  },
  onPoint: (range, done) => editor.point(range, done),
  onScroll: () => {
    linkTip.hide();
    jointTip.hide();
    noteTip.hide();
    editor.place();
  },
  onError: showError,
});
const editor: Editor = new Editor(grid, $("formula"), $("name-box"), book, (text, why, kept) => {
  if (why) void ask(kept ? "Valeur à vérifier" : "Valeur refusée", `« ${text} » ne convient pas. ${why}`, [["", "OK"]]);
  else void ask("Valeur refusée", `« ${text} » n'est pas dans la liste déroulante de cette cellule.`, [["", "OK"]]);
});
editor.names = { of: (range) => nameOf(readNames(book()), grid.sheet, range), go: fromNameBox };
const noteTip = new NoteTip(grid);
const linkTip = new LinkTip(grid, { open: followLink, edit: (link) => void editLink(link), remove: removeLink });
/** Ouvre un fichier joint : dans un onglet si c'est un classeur ou un CSV, sinon
    avec le logiciel habituel. */
const consult = (file: files.Attachment) => void (isSheetFile(file.nom) ? view(file) : files.openAttachment(docs.activeDoc().path, file)).catch(showError);
const isSheetFile = (name: string) => /\.(calc|xlsx|xlsm|csv|tsv)$/i.test(name);
async function view(file: files.Attachment) {
  if (!editor.commit()) return;
  const { imported, lost } = await docs.view(file, await files.attachmentPath(docs.activeDoc().path, file));
  guide.hide();
  refresh();
  if (imported) widenAll();
  if (lost.length) await ask("Fichier ouvert en consultation", `Ces éléments ne s'affichent pas ici : ${lost.join(", ")}. Le fichier joint les garde.`, [["", "OK"]]);
}
const saveCopy = (file: files.Attachment) => void files.saveAttachment(docs.activeDoc().path, file).catch(showError);
const jointTip = new JointTip(grid, {
  open: consult,
  save: saveCopy,
  renew: (cell, file) => void renewJoint(cell, file),
  remove: ({ row, column }, file) => grid.change(() => setFiles(book(), grid.sheet, row, column, filesAt(book(), grid.sheet, row, column).filter((f) => f.nom !== file.nom))),
});
const panel = new SheetPanel($("sheet-list"), {
  book,
  leave: () => editor.commit(),
  mayChange,
  onShow: () => refresh(),
  onChange: () => docs.changed(),
  onError: showError,
  confirmDelete: async (name) =>
    (await ask(`Supprimer « ${name} » ?`, "Vous pourrez encore annuler avec Édition > Annuler.", [
      ["", "Garder"],
      ["yes", "Supprimer"],
    ])) === "yes",
});

const finder: FindBar = new FindBar(grid, book, {
  show: (sheet) => {
    book().setSelectedSheet(sheet);
    refresh();
  },
  leave: () => editor.commit(),
  toGrid: () => editor.focus(),
});

/** Propose de remplacer une copie jointe par son original. Renvoie la nouvelle. */
async function renewCopy({ id, nom }: files.Attachment): Promise<string | null> {
  const original = changedOriginal(id);
  if (!original) return null;
  const when = new Date(original.quand).toLocaleString("fr-FR", { dateStyle: "long", timeStyle: "short" });
  const p = (text: string, className = "") => Object.assign(document.createElement("p"), { textContent: text, className });
  const body = [p(`« ${nom} » a changé depuis que vous l'avez joint. L'original date du ${when} :`), p(original.chemin, "original-path"), p("La copie du classeur sera remplacée. L'original n'est jamais modifié.")];
  if ((await ask("L'original a été modifié", body, [["", "Plus tard"], ["ok", "Mettre à jour la copie"]])) !== "ok") return null;
  try {
    const copy = await files.recopyOriginal(id);
    if (copy.id !== id) return copy.id;
    await ask("Copie déjà à jour", "L'original a été enregistré de nouveau, mais son contenu est le même.", [["", "Fermer"]]);
  } catch (error) {
    showError(error);
  }
  return null;
}

/** Affichée à la place de la grille quand la feuille est une table. */
const tableView: TableView = new TableView($("table-view"), {
  book,
  change: (action) => grid.change(action),
  mayChange,
  show: (sheet) => {
    book().setSelectedSheet(sheet);
    refresh();
  },
  ask: (...args) => ask(...args),
  files: {
    join: async () => {
      try {
        return await files.join();
      } catch (error) {
        showError(error);
        return [];
      }
    },
    open: consult,
    save: saveCopy,
    renew: renewCopy,
  },
  openSource: async () => {
    const path = await files.askOpen();
    if (!path) return null;
    try {
      const csv = files.isCsv(path) ? await askCsvOptions(ask, path, "Continuer") : undefined;
      if (csv === null) return null;
      return { book: readWorkbook((await files.read(path, csv)).bytes), name: files.baseName(path) };
    } catch (error) {
      showError(error);
      return null;
    }
  },
});

const boardView: BoardView = new BoardView($("board-view"), {
  book,
  change: (action) => {
    grid.change(action);
    refresh();
  },
  ask: (...args) => ask(...args),
  hover: showChartTip,
  open: (sheet, row) => {
    book().setSelectedSheet(sheet);
    refresh();
    tableView.openRow(row);
  },
});

/** Vue affichée à la place de la grille, s'il y en a une. */
const special = () => (boardView.shown ? boardView : tableView.shown ? tableView : null);

/** Affiche le classeur et la feuille ouverts. */
let checked = "";

function refresh() {
  grid.show(book(), docs.activeDoc().zoom);
  const before = special();
  tableView.show();
  boardView.show();
  // Une fois par feuille affichée, pas à chaque modification.
  const key = `${docs.activeDoc().id}/${grid.sheet}`;
  if (key !== checked) {
    checked = key;
    jointTip.hide();
    if (grid.joints.length) void recheckOriginals();
  }
  editor.elsewhere = special();
  $("chart-tip").hidden = true;
  // Le clavier suit ce qui est affiché.
  const active = document.activeElement;
  if (special() !== before && (!active || active === document.body || active === editor.cell || active.closest("#table-view, #board-view"))) editor.focus();
  if (special() && finder.shown) finder.close();
  panel.render();
  editor.update();
  updateToolbar();
  finder.update();
}

$("grid").addEventListener("mouseup", () => editor.focus());

// --- Fenêtres --------------------------------------------------------------------------

type Body = string | HTMLElement[];

/** Répond à la fenêtre en cours. */
let settle: (() => void) | null = null;

/** Boîte de dialogue. Renvoie la valeur du bouton, vide si on ferme. */
function ask(title: string, body: Body, buttons: [string, string][]): Promise<string> {
  const dialog = $<HTMLDialogElement>("message");
  // Un guillemet ne reste pas seul au bout d'une ligne.
  const solid = (text: string) => text.replace(/« /g, "«\u00a0").replace(/ ([»?!:;])/g, "\u00a0$1");
  $("message-title").textContent = solid(title);
  const parts = typeof body === "string" ? [Object.assign(document.createElement("p"), { textContent: solid(body) })] : body;
  $("message-body").replaceChildren(...parts);
  $("message-buttons").replaceChildren(
    ...buttons.map(([value, label], i) => {
      const button = document.createElement("button");
      button.value = value;
      button.textContent = label;
      if (i === buttons.length - 1) button.className = "primary";
      return button;
    }),
  );
  // « close » arrive un peu après la fermeture : la fenêtre précédente peut
  // encore attendre sa réponse.
  settle?.();
  dialog.returnValue = "";
  const before = document.activeElement;
  dialog.showModal();
  return new Promise((resolve) => {
    settle = () => {
      settle = null;
      resolve(dialog.returnValue);
    };
    dialog.onclose = () => {
      if (dialog.open) return;
      // Ne pas reprendre le clavier à un champ choisi entre-temps.
      const now = document.activeElement;
      if (now === before || !now?.matches("input, textarea, select")) editor.focus();
      settle?.();
    };
  });
}

// Entrée dans un champ vaut le bouton principal, pas le premier.
$("message-body").addEventListener("keydown", (e) => {
  if (e.key !== "Enter" || e.isComposing || !(e.target as HTMLElement).matches('input:not([type="checkbox"])')) return;
  e.preventDefault();
  $("message-buttons").querySelector<HTMLButtonElement>(".primary")?.click();
});

function showError(error: unknown) {
  void ask("Action impossible", String(error instanceof Error ? error.message : error), [["", "OK"]]);
}

// --- Classeurs ---------------------------------------------------------------------------

async function openFile() {
  if (!editor.commit()) return;
  const path = await files.askOpen();
  if (path) await openPath(path);
}

/** Élargit les colonnes trop étroites dans toutes les feuilles. */
function widenAll() {
  const start = grid.sheet;
  for (let i = 0; i < book().getWorksheetsProperties().length; i++) {
    book().setSelectedSheet(i);
    refresh();
    grid.widenNumbers();
  }
  book().setSelectedSheet(start);
  docs.clearHistory();
  docs.changed();
  refresh();
}

async function openPath(path: string) {
  try {
    // Fichier texte : il faut dire comment le lire.
    const csv = files.isCsv(path) ? await askCsvOptions(ask, path) : undefined;
    if (csv === null) return;
    const { doc, imported, lost } = await docs.openPath(path, csv);
    guide.hide();
    refresh();
    if (!imported) return;
    // Lexend, plus large que la police du fichier, ne doit pas masquer un nombre.
    widenAll();
    if (csv && !lost.length) return;
    const p = (text: string) => Object.assign(document.createElement("p"), { textContent: text });
    const body: HTMLElement[] = [p(`Vous travaillez sur une copie de « ${doc.name} ». Le fichier d'origine ne sera pas modifié.`)];
    if (lost.length) {
      const list = document.createElement("ul");
      list.append(...lost.map((text) => Object.assign(document.createElement("li"), { textContent: text })));
      body.push(p("Ces éléments ne sont pas repris dans la copie :"), list);
    }
    await ask(csv ? "Fichier CSV ouvert" : "Classeur Excel ouvert", body, [["", "OK"]]);
  } catch (error) {
    showError(error);
  }
}

async function saveNow() {
  if (!editor.commit()) return;
  const doc = docs.activeDoc();
  if (doc.draft) return saveAs();
  await docs.save(doc);
  if (doc.state === "error") showError(doc.error);
}

const revealLabel = isMac ? "Afficher dans le Finder" : isLinux ? "Afficher dans le dossier" : "Afficher dans l'Explorateur";

/** Renomme le fichier du classeur, avec ses versions. Un brouillon n'a pas
    encore de fichier à lui : l'enregistrer lui donne un nom. */
async function renameDoc() {
  if (guide.shown || document.querySelector("dialog[open]") || !editor.commit()) return;
  const doc = docs.activeDoc();
  if (doc.draft) return void saveAs();
  const form = Object.assign(document.createElement("div"), { className: "list-form" });
  form.innerHTML = '<label><span>Nouveau nom</span><input id="new-name" type="text" maxlength="200" spellcheck="false" autocomplete="off"></label>';
  const field = form.querySelector("input")!;
  field.value = doc.name;
  const answer = ask("Renommer le classeur", [form], [["", "Annuler"], ["ok", "Renommer"]]);
  field.select();
  if ((await answer) !== "ok" || field.value.trim() === doc.name) return;
  await docs.rename(doc, field.value).catch(showError);
}

async function saveAs(): Promise<boolean> {
  if (!editor.commit()) return false;
  const doc = docs.activeDoc();
  const path = await files.askSave(doc.name);
  if (!path) return false;
  try {
    await docs.saveAs(doc, path);
    return true;
  } catch (error) {
    showError(error);
    return false;
  }
}

async function exportExcel() {
  if (!editor.commit()) return;
  const doc = docs.activeDoc();
  const path = await files.askExport(doc.name);
  if (!path) return;
  try {
    await files.write(path, withBoardsWritten(doc.workbook).toBytes());
    const p = (text: string) => Object.assign(document.createElement("p"), { textContent: text });
    const body = [p(`Le classeur est copié dans « ${files.baseName(path)}.xlsx ».`)];
    // Rouvert ici, ce fichier n'aurait plus ses tables : mieux vaut le savoir avant.
    const tables = readTables(doc.workbook);
    const boards = doc.workbook.getWorksheetsProperties().some((_, i) => isBoard(doc.workbook, i));
    const attached = tables.some((t) => t.columns.some((c) => c.type === "fichiers")) || doc.workbook.getWorksheetsProperties().some((_, i) => readJoints(doc.workbook, i).length);
    const plain = [tables.length && "les tables", boards && "les tableaux de bord"].filter(Boolean).join(" et ");
    const lost = [plain && `${plain} deviennent de simples feuilles`, attached && "les fichiers joints ne sont que des noms"].filter(Boolean).join(", et ");
    if (lost) body.push(p(`Dans ce fichier, ${lost}. Pour continuer à travailler, gardez votre classeur Calc machine.`));
    await ask("Fichier Excel enregistré", body, [["", "Fermer"]]);
  } catch (error) {
    showError(error);
  }
}

async function exportCsv() {
  if (!editor.commit()) return;
  const { sheet } = grid;
  const { name } = book().getWorksheetsProperties()[sheet];
  const choice = await askCsvExport(ask, name);
  if (!choice) return;
  const path = await files.askCsv(book().getWorksheetsProperties().length > 1 ? name : docs.activeDoc().name);
  if (!path) return;
  try {
    await files.writeCsv(path, withBoardsWritten(book()).toBytes(), sheet, choice.separator, choice.shown);
    await ask("Fichier CSV enregistré", `La feuille « ${name} » est copiée dans « ${files.baseName(path)}.csv ».`, [["", "Fermer"]]);
  } catch (error) {
    showError(error);
  }
}

/** Ouvre la fenêtre d'impression du système. */
async function printDoc() {
  if (!editor.commit()) return;
  const choice = await askPdfOptions(ask, book(), grid.sheet, grid.selection, true);
  if (!choice) return;
  try {
    const pages = layOut(withBoardsWritten(book()), docs.activeDoc().name, choice.jobs, choice.options);
    if (!pages) return showError("Il n'y a rien à imprimer : la feuille est vide.");
    if (await files.printPages(pages)) return;
    fillPaper(pages);
    await files.printWindow();
  } catch (error) {
    showError(error);
  }
}

async function exportPdf() {
  if (!editor.commit()) return;
  const doc = docs.activeDoc();
  const choice = await askPdfOptions(ask, book(), grid.sheet, grid.selection);
  if (!choice) return;
  try {
    const pages = layOut(withBoardsWritten(book()), doc.name, choice.jobs, choice.options);
    if (!pages) return showError("Il n'y a rien à exporter : la feuille est vide.");
    const path = await files.askPdf(doc.name);
    if (!path) return;
    await files.writePdf(path, pages);
    const count = pages.pages.length;
    const answer = await ask("PDF enregistré", `« ${files.baseName(path)}.pdf » contient ${count} page${count > 1 ? "s" : ""}.`, [
      ["open", "Ouvrir le PDF"],
      ["", "Fermer"],
    ]);
    if (answer === "open") await files.showPdf(path);
  } catch (error) {
    showError(error);
  }
}

async function openBackups() {
  if (!editor.commit()) return;
  try {
    if ((await askBackups(ask, docs.activeDoc())) === "history") await openHistory();
  } catch (error) {
    showError(error);
  }
}

async function openHistory() {
  if (!editor.commit()) return;
  const doc = docs.activeDoc();
  try {
    await docs.save(doc);
    const choice = await askHistory(ask, doc);
    if (!choice) return;
    if (choice.action === "settings") return await openBackups();
    if (choice.action === "open") await docs.openCopy(choice.path, `${doc.name} (${choice.label})`);
    else {
      // L'état actuel reste dans l'historique : on peut toujours y revenir.
      await nameVersion(doc.path, `Avant le retour à la version « ${choice.label} »`);
      await docs.restore(doc, choice.path);
    }
    refresh();
  } catch (error) {
    showError(error);
  }
}

async function closeDoc(doc = docs.activeDoc()) {
  if (!editor.commit()) return;
  let discard = false;
  if (!docs.canCloseSilently(doc)) {
    guide.hide();
    docs.activate(doc);
    refresh();
    const answer = await ask(
      `Garder « ${doc.name} » ?`,
      "Ce classeur n'a pas encore de fichier. Sans enregistrement, son contenu sera supprimé.",
      [
        ["", "Annuler"],
        ["discard", "Supprimer"],
        ["save", "Enregistrer…"],
      ],
    );
    if (!answer) return;
    if (answer === "save") {
      if (!(await saveAs())) return;
    } else discard = true;
  }
  try {
    await docs.closeDoc(doc, discard);
  } catch (error) {
    showError(error);
  }
  refresh();
}

function switchTo(doc: docs.Doc) {
  if (guide.shown) guide.hide();
  else if (doc === docs.activeDoc()) return;
  if (!editor.commit()) return;
  docs.activate(doc);
  refresh();
}

function newDoc() {
  if (!editor.commit()) return;
  guide.hide();
  docs.newDoc();
  refresh();
  editor.focus();
}

/** Onglet d'un classeur ou du guide, en haut de la fenêtre. */
function docTab(name: string, active: boolean, show: () => void, close: () => void) {
  const tab = document.createElement("div");
  tab.className = "doc-tab";
  tab.classList.toggle("active", active);
  tab.role = "tab";
  tab.tabIndex = 0;
  tab.title = name;
  tab.setAttribute("aria-selected", String(active));
  const label = document.createElement("span");
  label.className = "doc-tab-name";
  label.textContent = name;
  const button = document.createElement("button");
  button.type = "button";
  button.className = "doc-tab-close";
  button.title = "Fermer (⌘W)";
  button.ariaLabel = `Fermer ${name}`;
  button.textContent = "×";
  button.addEventListener("click", (e) => {
    e.stopPropagation();
    close();
  });
  tab.addEventListener("click", show);
  tab.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && e.target === tab) show();
  });
  tab.append(label, button);
  return tab;
}

/** Avancement d'une mise à jour, affiché à la place de l'état du classeur. */
let updateStatus = "";

function renderDocs() {
  const active = docs.activeDoc();
  $("doc-tabs").replaceChildren(
    ...docs.docs.map((doc) => {
      const tab = docTab(doc.name, doc === active && !guide.shown, () => switchTo(doc), () => void closeDoc(doc));
      tab.classList.toggle("unsaved", doc.state === "error");
      tab.title = doc.draft ? doc.name : doc.path;
      return tab;
    }),
    ...(guide.opened ? [docTab("Guide", guide.shown, () => void showGuide(), closeGuide)] : []),
  );
  localizeShortcutTitles($("doc-tabs"));
  const status = $("save-status");
  if (guide.shown) {
    $("file-name").textContent = "Guide de Calc machine";
    status.title = "";
    status.textContent = updateStatus;
    document.title = "Guide – Calc machine";
    return;
  }
  $("file-name").textContent = active.name;
  status.title = active.error || active.backupError;
  status.textContent =
    active.state === "error"
      ? "Échec de l'enregistrement"
      : updateStatus
        ? updateStatus
      : active.state === "saving"
        ? "Enregistrement…"
        : active.viewing
          ? "Fichier joint, en consultation seule"
        : active.draft
          ? active.version
            ? `${active.from ? `Copie de « ${active.from} » · ` : ""}Brouillon conservé sur cet ordinateur`
            : ""
          : active.backupError
            ? "Enregistré, sans copie de sécurité"
            : "Enregistré";
  document.title = `${active.name} – Calc machine`;
}

// --- Mise en forme -------------------------------------------------------------------------

const area = (range: Range = grid.selection) => toArea(grid.sheet, range);

const setStyle = (path: string, value: string) => grid.change(() => book().updateRangeStyle(area(), path, value));

const activeStyle = () => {
  const { row, column } = grid.cursor;
  return book().getCellStyle(grid.sheet, row, column).style;
};

const toggle = (path: "font.b" | "font.i" | "font.u" | "font.strike") => {
  const font = activeStyle().font;
  setStyle(path, String(!font[path.slice(5) as "b" | "i" | "u" | "strike"]));
};

const align = (value: "left" | "center" | "right") =>
  setStyle("alignment.horizontal", activeStyle().alignment?.horizontal === value ? "general" : value);

function wrap() {
  setStyle("alignment.wrap_text", String(!activeStyle().alignment?.wrap_text));
  grid.fitRows(undefined, true);
}

const setSize = (size: number) => {
  if (!Number.isFinite(size)) return;
  setStyle("font.size", String(Math.max(6, Math.min(96, Math.round(size)))));
  grid.fitRows(undefined, true);
};

const NUMBER_FORMATS: [string, string, string][] = [
  ["Automatique", "general", ""],
  ["Nombre", "#,##0.00", "1 234,50"],
  ["Nombre entier", "#,##0", "1 235"],
  ["Pourcentage", "0.00%", "12,50 %"],
  ["Euro", '#,##0.00" €"', "1 234,50 €"],
  ["Dollar", '"$"#,##0.00', "$1 234,50"],
  ["Date", "dd/mm/yyyy", "31/12/2026"],
  ["Date longue", "d mmmm yyyy", "31 décembre 2026"],
  ["Heure", "hh:mm", "14:30"],
  ["Texte", "@", ""],
];

const numberItems = (): MenuItem[] => {
  const current = activeStyle().num_fmt;
  return NUMBER_FORMATS.map(([label, format, example]) => ({
    label,
    shortcut: example,
    checked: current === format,
    action: () => setStyle("num_fmt", format),
  }));
};

const FONTS = ["Lexend", "Arial", "Calibri", "Courier New", "Georgia", "Times New Roman", "Verdana"];

const fontItems = (): MenuItem[] => {
  const current = fontName(activeStyle().font.name);
  return [...new Set([current, ...FONTS])].map((name) => ({
    label: name,
    labelStyle: `font-family:"${name}"`,
    checked: name === current,
    action: () => setStyle("font.name", name),
  }));
};

const border = (type: BorderType, style = BorderStyle.Thin) =>
  grid.change(() => book().setAreaWithBorder(area(), { item: { style, color: "#000000" }, type }));

const borderItems = (): MenuItem[] => [
  { label: "Toutes les bordures", action: () => border(BorderType.All) },
  { label: "Contour", action: () => border(BorderType.Outer) },
  { label: "Contour épais", action: () => border(BorderType.Outer, BorderStyle.Medium) },
  { label: "Intérieur", action: () => border(BorderType.Inner) },
  SEP,
  { label: "Haut", action: () => border(BorderType.Top) },
  { label: "Bas", action: () => border(BorderType.Bottom) },
  { label: "Gauche", action: () => border(BorderType.Left) },
  { label: "Droite", action: () => border(BorderType.Right) },
  SEP,
  { label: "Aucune bordure", action: () => border(BorderType.None) },
];

const isMerged = () => {
  const { row, column } = grid.cursor;
  return !!grid.mergedAt(row, column);
};

async function merge() {
  const s = grid.selection;
  if (isMerged()) grid.change(() => book().unmergeCells(area()));
  else if (s.r1 !== s.r2 || s.c1 !== s.c2) {
    const { sheet } = grid;
    // Le moteur refuse de fusionner deux cellules remplies.
    const { texts } = book().getCellsBlock(sheet, s.r1, s.c1, s.c2 - s.c1 + 1, Math.min(s.r2 - s.r1 + 1, 5000));
    const [kept, ...lost] = texts.filter((t) => t.text);
    if (lost.length) {
      const answer = await ask("Fusionner les cellules ?", `Seul le contenu de ${columnName(kept.column)}${kept.row} est gardé. Celui des autres cellules sera effacé.`, [
        ["", "Annuler"],
        ["ok", "Fusionner"],
      ]);
      if (!answer) return;
    }
    grid.change(() =>
      group(book(), () => {
        for (const t of lost) book().rangeClearContents(sheet, t.row, t.column, t.row, t.column);
        book().mergeCells(toArea(sheet, s));
      }),
    );
  }
  const { row, column } = grid.cursor;
  grid.select(row, column, s, false);
}

const applyLook = (look: NamedLook | null) => {
  if (!editor.commit()) return;
  grid.change(() => {
    applyStyle(book(), look);
    grid.widenNumbers(grid.selection);
    grid.fitRows(undefined, true);
  });
};

const styleItems = (): MenuItem[] => {
  const current = styleAt(book(), grid.cursor.row, grid.cursor.column);
  const same = (name: string) => name.toLowerCase() === current.toLowerCase();
  return [
    ...readStyles(book()).map((look) => ({ label: styleLabel(look.name), labelStyle: lookOf(look), checked: same(look.name), action: () => applyLook(look) })),
    SEP,
    { label: "Aucun style", checked: !current, action: () => applyLook(null) },
    SEP,
    { label: "Créer un style avec cette cellule…", action: () => void newStyle() },
    { label: "Modifier les styles…", action: () => void editStyles() },
  ];
};

const STYLE_FORMATS = (): [string, string][] => NUMBER_FORMATS.map(([label, format]) => [label, format]);

/** Crée un style à partir de la cellule active, et le lui donne. */
async function newStyle() {
  if (!editor.commit()) return;
  const { row, column } = grid.cursor;
  const look = await askStyle(ask, book(), { name: "", ...styleFrom(book(), grid.sheet, { r1: row, c1: column }) }, "", STYLE_FORMATS());
  if (look) applyLook(look);
}

/** Le moteur garde tels quels ceux qu'un fichier Excel déclare comme les siens. */
const FIXED_STYLE = "Ce style est un de ceux d'Excel, repris avec le fichier : il ne se modifie pas et ne se supprime pas. Donnez-en un autre à ces cellules.";

async function editStyles() {
  if (!editor.commit()) return;
  for (;;) {
    const answer = await askStyles(ask, book());
    if (!answer) return;
    if (answer.action === "add") return newStyle();
    const { look } = answer;
    if (answer.action === "delete") {
      grid.change(() => {
        try {
          deleteStyle(book(), look.name);
        } catch {
          throw new Error(FIXED_STYLE);
        }
      });
    } else {
      const next = await askStyle(ask, book(), look, look.name, STYLE_FORMATS());
      if (next) {
        grid.change(() => {
          try {
            saveStyle(book(), next, look.name);
          } catch {
            throw new Error(FIXED_STYLE);
          }
          grid.growAll();
        });
      }
    }
  }
}

const clearFormat = () => {
  const s = grid.selection;
  grid.change(() => book().rangeClearFormatting(grid.sheet, s.r1, s.c1, s.r2, s.c2));
};

/** Écrit =SOMME(…) sur les nombres au-dessus, ou à gauche. */
function sum() {
  if (!editor.commit()) return;
  const s = grid.selection;
  const sheet = grid.sheet;
  const isNumber = (row: number, column: number) =>
    row > 0 && column > 0 && book().getCellType(sheet, row, column) === 1 && book().getCellContent(sheet, row, column) !== "";
  if (s.r1 !== s.r2 || s.c1 !== s.c2) {
    // Plage choisie : le total va sous chaque colonne, ou à droite d'une ligne.
    if (s.r2 >= LAST_ROW || s.c2 >= LAST_COLUMN) return;
    grid.change(() => {
      if (s.r1 === s.r2) {
        book().setUserInput(sheet, s.r1, s.c2 + 1, `=SOMME(${rangeName(s)})`);
      } else {
        for (let c = s.c1; c <= s.c2; c++) {
          book().setUserInput(sheet, s.r2 + 1, c, `=SOMME(${rangeName({ ...s, c1: c, c2: c })})`);
        }
      }
    });
    return;
  }
  const { r1: row, c1: column } = s;
  let top = row;
  while (isNumber(top - 1, column)) top--;
  let left = column;
  while (isNumber(row, left - 1)) left--;
  const range =
    top < row
      ? rangeName({ r1: top, c1: column, r2: row - 1, c2: column })
      : left < column
        ? rangeName({ r1: row, c1: left, r2: row, c2: column - 1 })
        : "";
  editor.open(`=SOMME(${range}`);
}

function updateToolbar() {
  const style = activeStyle();
  const { font } = style;
  const horizontal = style.alignment?.horizontal;
  const states: Record<string, boolean> = {
    bold: !!font.b,
    italic: !!font.i,
    underline: !!font.u,
    alignLeft: horizontal === "left",
    alignCenter: horizontal === "center",
    alignRight: horizontal === "right",
    wrap: !!style.alignment?.wrap_text,
    merge: isMerged(),
    filter: !!grid.filter,
  };
  for (const [action, on] of Object.entries(states)) {
    const button = document.querySelector<HTMLElement>(`#toolbar [data-action="${action}"]`)!;
    button.classList.toggle("active", on);
    button.setAttribute("aria-pressed", String(on));
  }
  $("font-name").textContent = fontName(font.name);
  if (document.activeElement !== $("font-size")) $<HTMLInputElement>("font-size").value = String(font.sz);
  $<HTMLSelectElement>("zoom").value = String(docs.activeDoc().zoom);
  for (const [action, on] of [["undo", book().canUndo()], ["redo", book().canRedo()]] as const) {
    document.querySelector<HTMLButtonElement>(`#toolbar [data-action="${action}"]`)!.disabled = !on;
  }
}

// --- Aide et mises à jour ---------------------------------------------------------------------

/** Affiche le guide, une fois la saisie en cours validée. */
async function showGuide(open: () => Promise<void> = () => guide.open()) {
  if (editor.commit()) await open();
}

function closeGuide() {
  guide.close();
  editor.focus();
}

setupHelp(guide);

const updateApp = (manual: boolean) =>
  checkForUpdates({
    manual,
    ask,
    save: async () => {
      if (!editor.commit()) return false;
      await docs.saveAll();
      const broken = docs.docs.find((doc) => doc.state === "error");
      if (broken) showError(`« ${broken.name} » n'a pas pu être enregistré, la mise à jour est annulée : ${broken.error}`);
      return !broken;
    },
    status: (text) => {
      updateStatus = text;
      renderDocs();
    },
  });

/** Guide au premier lancement, nouveautés après une mise à jour. */
async function showGuideIfNew() {
  const version = await appVersion();
  if (!version) return;
  const seen = localStorage.getItem("cm.guideVersion");
  localStorage.setItem("cm.guideVersion", version);
  if (seen !== version) await showGuide(seen ? guide.openNews : guide.openStart);
}

// --- Lignes, colonnes, presse-papiers ---------------------------------------------------------

function rowsAction(kind: "insertBefore" | "insertAfter" | "delete" | "hide" | "show") {
  const s = grid.selection;
  const n = s.r2 - s.r1 + 1;
  // Lignes masquées par un filtre au milieu de la sélection : elles restent.
  const runs = kind === "delete" ? grid.visibleRows(s.r1, s.r2) : [];
  if (runs.length < 2) runs.splice(0, 1, [s.r1, s.r2]);
  grid.change(() => {
    if (kind === "hide" || kind === "show") return book().setRowsHidden(grid.sheet, s.r1, s.r2, kind === "hide");
    group(book(), () => {
      if (kind !== "delete") {
        const at = kind === "insertBefore" ? s.r1 : s.r2 + 1;
        book().insertRows(grid.sheet, at, n);
        return shiftNames(book(), grid.sheet, "rows", at, n);
      }
      for (const [r1, r2] of runs.reverse()) {
        forgetDeleted(book(), grid.sheet, { r1, r2, c1: 1, c2: LAST_COLUMN });
        book().deleteRows(grid.sheet, r1, r2 - r1 + 1);
        shiftNames(book(), grid.sheet, "rows", r1, r1 - r2 - 1);
      }
    });
  });
}

function columnsAction(kind: "insertBefore" | "insertAfter" | "delete" | "hide" | "show") {
  const s = grid.selection;
  const n = s.c2 - s.c1 + 1;
  grid.change(() => {
    if (kind === "hide" || kind === "show") return book().setColumnsHidden(grid.sheet, s.c1, s.c2, kind === "hide");
    group(book(), () => {
      if (kind === "delete") {
        forgetDeleted(book(), grid.sheet, { r1: 1, r2: LAST_ROW, c1: s.c1, c2: s.c2 });
        book().deleteColumns(grid.sheet, s.c1, n);
        return shiftNames(book(), grid.sheet, "columns", s.c1, -n);
      }
      const at = kind === "insertBefore" ? s.c1 : s.c2 + 1;
      book().insertColumns(grid.sheet, at, n);
      shiftNames(book(), grid.sheet, "columns", at, n);
    });
  });
}

/** Crée, modifie ou retire la liste déroulante de la sélection. */
async function editList() {
  const { sheet, selection } = grid;
  const { row, column } = grid.cursor;
  const current = grid.listAt(row, column);
  const list = current?.check ? undefined : current;
  const from = list && sourceOf(book(), list);
  const form = document.createElement("div");
  form.className = "list-form";
  form.innerHTML = `
    <label><span>Choix, un par ligne</span><textarea id="list-values"></textarea></label>
    <label><span>Ou les cellules qui contiennent les choix</span><input type="text" id="list-range" placeholder="Listes!A2:A20" autocomplete="off" spellcheck="false" /></label>
    <label><input type="checkbox" id="list-strict" /> Refuser les autres valeurs</label>`;
  const values = form.querySelector<HTMLTextAreaElement>("#list-values")!;
  const range = form.querySelector<HTMLInputElement>("#list-range")!;
  const strict = form.querySelector<HTMLInputElement>("#list-strict")!;
  if (from) range.value = sourceName(book(), sheet, from);
  else if (list) values.value = choices(book(), list).map((c) => c.label).join("\n");
  strict.checked = list?.strict ?? true;
  const answer = ask(`Liste déroulante en ${rangeName(selection)}`, [form], [
    ["", "Annuler"],
    ...(list ? [["remove", "Retirer la liste"] as [string, string]] : []),
    ["ok", list ? "Modifier" : "Créer"],
  ]);
  (from ? range : values).focus();
  const chosen = await answer;
  if (chosen === "remove") grid.change(() => removeLists(book(), sheet, selection));
  if (chosen !== "ok") return;
  const lines = [...new Set(values.value.split("\n").map((v) => v.trim()).filter(Boolean))];
  const text = range.value.trim();
  let source: Source | null = lines.length ? { values: lines } : null;
  if (text) source = parseSource(book(), sheet, text);
  if (!source) {
    showError(text ? `« ${text} » ne désigne pas des cellules de ce classeur. Exemple : Listes!A2:A20` : "La liste est vide.");
    return;
  }
  grid.change(() => setList(book(), sheet, selection, source, strict.checked));
}

async function editNote() {
  if (!editor.commit()) return;
  const { sheet, cursor } = grid;
  const { row, column } = grid.mergedAt(cursor.row, cursor.column) ?? cursor;
  const text = grid.noteAt(row, column)?.text ?? "";
  noteTip.hide();
  const next = await askNote(ask, rangeName({ r1: row, c1: column, r2: row, c2: column }), text);
  if (next !== null && next !== text) grid.change(() => setNote(book(), sheet, row, column, next));
}

/** Joint des fichiers à une cellule, à la suite de ceux qu'elle a déjà. */
function joinTo(sheet: number, row: number, column: number, added: files.Attachment[]) {
  const kept = filesAt(book(), sheet, row, column);
  for (const { id, nom } of added) {
    const base = nom.replace(/[,\s]+/g, " ").trim() || "Fichier";
    const [, stem, end] = /^(.*?)(\.[^.]*)?$/.exec(base)!;
    let name = base;
    for (let n = 2; kept.some((f) => f.nom === name && f.id !== id); n++) name = `${stem} ${n}${end ?? ""}`;
    if (!kept.some((f) => f.nom === name)) kept.push({ id, nom: name });
  }
  grid.change(() => setFiles(book(), sheet, row, column, kept));
  void recheckOriginals();
}

async function joinFiles() {
  if (!editor.commit()) return;
  const { sheet, cursor } = grid;
  const from = docs.activeDoc();
  const { row, column } = grid.mergedAt(cursor.row, cursor.column) ?? cursor;
  try {
    const added = await files.join();
    if (added.length && docs.activeDoc() === from && grid.sheet === sheet) joinTo(sheet, row, column, added);
  } catch (error) {
    showError(error);
  }
}

async function renewJoint({ row, column }: JointCell, file: files.Attachment) {
  const { sheet } = grid;
  const from = docs.activeDoc();
  const id = await renewCopy(file);
  if (id && docs.activeDoc() === from && grid.sheet === sheet) grid.change(() => setFiles(book(), sheet, row, column, filesAt(book(), sheet, row, column).map((f) => (f.nom === file.nom && f.id === file.id ? { ...f, id } : f))));
  void recheckOriginals();
}

/** Cherche les fichiers joints affichés dont l'original a changé. */
async function recheckOriginals() {
  if (tableView.shown) return tableView.recheck();
  if (await checkOriginals(grid.joints.flatMap((j) => j.files.map((f) => f.id)))) grid.draw();
}

/** Texte de la case des noms : des cellules, un nom, ou un nouveau nom pour la sélection. */
function fromNameBox(text: string) {
  const at = parseSource(book(), grid.sheet, text) ?? findName(book(), grid.sheet, text)?.target;
  if (at) return goTo(at);
  const name = tidyName(text);
  const problem = nameProblem(book(), name);
  if (problem) return showError(problem);
  const target = { sheet: grid.sheet, range: grid.selection };
  grid.change(() => saveName(book(), name, target));
}

async function editNames() {
  if (!editor.commit()) return;
  for (;;) {
    const answer = await askNames(ask, book());
    if (!answer) return;
    if (answer.action === "delete") grid.change(() => removeName(book(), answer.name));
    else {
      const old = answer.action === "edit" ? answer.name : undefined;
      const chosen = await askCellName(ask, book(), grid.sheet, old?.target ?? { sheet: grid.sheet, range: grid.selection }, old);
      if (chosen) grid.change(() => saveName(book(), chosen.name, chosen.target, old));
    }
  }
}

/** Met des cases à cocher dans la sélection, ou les retire. */
function toggleCheckboxes() {
  if (!editor.commit()) return;
  const { sheet, selection: s } = grid;
  const { row, column } = grid.cursor;
  const on = grid.listAt(row, column)?.check?.kind === "case";
  grid.change(() =>
    group(book(), () => {
      if (on) return removeLists(book(), sheet, s);
      // « oui », « x » ou « VRAI » déjà écrits deviennent des cases cochées.
      for (const c of usedColumns(book(), sheet)) {
        if (c < s.c1 || c > s.c2) continue;
        for (const r of book().getRowsWithData(sheet, c)) {
          if (r < s.r1 || r > s.r2) continue;
          const content = book().getCellContent(sheet, r, c);
          const value = content.startsWith("=") ? null : boxValue(content);
          if (value) book().setUserInput(sheet, r, c, value);
        }
      }
      setList(book(), sheet, s, { values: CHECKBOX }, true);
    }),
  );
}

async function editEntryRule() {
  if (!editor.commit()) return;
  const { sheet, selection } = grid;
  const list = grid.listAt(grid.cursor.row, grid.cursor.column);
  const current = list?.check?.kind === "regle" ? list.check : null;
  const answer = await askEntryRule(ask, rangeName(selection), current, current ? list!.strict : true);
  if (answer === "remove") grid.change(() => removeLists(book(), sheet, selection));
  else if (answer) grid.change(() => setList(book(), sheet, selection, { values: writeCheck(answer.rule) }, answer.strict));
}

// --- Couleurs automatiques ------------------------------------------------------------------------

/** Lignes gardées sous un tableau : ce qu'on y ajoute sera coloré aussi. */
const SPARE_ROWS = 1000;

/** Première règle proposée : tout le tableau, selon la colonne et la valeur de la cellule active. */
function firstRule(): RuleAnswer {
  const { sheet, selection: s } = grid;
  const { row, column } = grid.cursor;
  const look = { fill: "#fbd9d6", ink: "#8c1d18", bold: false, strike: false };
  const several = s.r1 !== s.r2 || s.c1 !== s.c2;
  const table = tableRange(book(), sheet, s, { row, column });
  const range = { ...table, r1: guessHeader(book(), sheet, table) ? table.r1 + 1 : table.r1 };
  const wholeRows = !several && range.c2 > range.c1;
  if (!several || s.r2 === LAST_ROW) range.r2 = Math.min(LAST_ROW, range.r2 + SPARE_ROWS);
  const value = row >= range.r1 ? book().getFormattedCellValue(sheet, row, column) : "";
  return { range, effect: { kind: "style", column: wholeRows ? column : null, when: "egal", values: [value], look } };
}

async function editColors() {
  if (!editor.commit()) return;
  const { sheet } = grid;
  for (;;) {
    const answer = await askRules(ask, book(), sheet);
    if (!answer) return;
    if (answer.action === "delete") {
      grid.change(() => removeColor(book(), sheet, answer.rule.index));
      continue;
    }
    const rule = answer.action === "edit" ? answer.rule : null;
    if (rule?.effect.kind === "autre") continue;
    const chosen = await askRule(ask, book(), sheet, rule ? { range: rule.ranges[0], effect: rule.effect as RuleAnswer["effect"] } : firstRule(), !!rule);
    if (!chosen) continue;
    const built = buildRule(chosen.range, chosen.effect);
    if (typeof built !== "string") grid.change(() => saveColor(book(), sheet, chosen.range, built, rule?.index));
    // Un ajout se voit tout de suite ; plusieurs règles se relisent dans la liste.
    if (!rule) return;
  }
}

// --- Liens ----------------------------------------------------------------------------------------

function followLink(link: CellLink) {
  if (!editor.commit()) return;
  if (link.type === "External") {
    // La fenêtre du système serait incompréhensible.
    if (!canOpenUrl(link.target)) return showError(`Seuls les sites, les adresses de courriel et les numéros de téléphone s'ouvrent depuis une cellule. Ce lien mène à « ${link.target} ».`);
    return void files.openUrl(link.target).catch(showError);
  }
  const at = locate(book(), grid.sheet, link.location);
  if (!at) return showError(`« ${link.location} » n'existe plus dans ce classeur.`);
  goTo(at);
}

/** Montre des cellules, dans leur feuille. */
function goTo(at: { sheet: number; range: Range }) {
  if (at.sheet !== grid.sheet) {
    if (book().getWorksheetsProperties()[at.sheet].state !== "visible") return showError("Ces cellules sont dans une feuille masquée.");
    book().setSelectedSheet(at.sheet);
    refresh();
  }
  if (!special()) grid.select(at.range.r1, at.range.c1, at.range);
}

function removeLink({ row, column }: Pick<CellLink, "row" | "column">) {
  grid.change(() => book().deleteCellLink(grid.sheet, row, column));
}

/** Ajoute, modifie ou retire le lien d'une cellule : la cellule active, ou celle de `at`. */
async function editLink(at: Pick<CellLink, "row" | "column"> = grid.cursor) {
  if (!editor.commit()) return;
  const { sheet } = grid;
  const { row, column } = at;
  const link = grid.linkAt(row, column);
  if (link?.dynamic) return showError("Ce lien vient d'une formule : modifiez la formule de la cellule.");
  const content = book().getCellContent(sheet, row, column);
  const shown = book().getFormattedCellValue(sheet, row, column);
  const chosen = await askLink(ask, book(), sheet, shown, link);
  if (!chosen) return;
  if (chosen === "remove") return removeLink({ row, column });
  const target = "url" in chosen.target ? ({ type: "External", target: chosen.target.url } as const) : ({ type: "Internal", location: chosen.target.location } as const);
  // Un texte inchangé garde sa formule ou son nombre.
  const label = chosen.text === shown && content ? undefined : chosen.text || ("url" in chosen.target ? chosen.target.url : chosen.target.location);
  grid.change(() => book().setCellLink(sheet, row, column, target, label));
}

/** Entrées de menu du lien de la cellule active. */
const linkItems = (): MenuItem[] => {
  const link = grid.linkAt(grid.cursor.row, grid.cursor.column);
  return [
    ...(link ? [{ label: "Ouvrir le lien", action: () => followLink(link) }] : []),
    { label: link ? "Modifier le lien…" : "Lien…", shortcut: "⌘K", disabled: link?.dynamic, action: () => void editLink() },
  ];
};

// Adresses écrites dans une table, ou dans la liste d'un tableau de bord.
for (const type of ["mousedown", "click", "dblclick"] as const) {
  document.addEventListener(
    type,
    (e) => {
      const url = (e.target as Element).closest?.<HTMLElement>("[data-url]")?.dataset.url;
      if (!url) return;
      e.preventDefault();
      e.stopPropagation();
      if (type === "click") void files.openUrl(url).catch(showError);
    },
    true,
  );
}

// --- Graphiques -----------------------------------------------------------------------------------

/** Bulle des valeurs survolées. */
function showChartTip(zone: ChartZone | null, event: MouseEvent) {
  const tip = $("chart-tip");
  tip.hidden = !zone;
  if (!zone) return;
  const head = Object.assign(document.createElement("strong"), { textContent: zone.title });
  const lines = zone.lines.map(({ color, name, text }) => {
    const line = document.createElement("div");
    const key = document.createElement("i");
    key.style.background = color;
    line.append(key, Object.assign(document.createElement("span"), { textContent: name }), Object.assign(document.createElement("b"), { textContent: text }));
    return line;
  });
  tip.replaceChildren(head, ...lines);
  const frame = tip.parentElement!.getBoundingClientRect();
  const x = event.clientX - frame.left + 14;
  const y = event.clientY - frame.top + 14;
  tip.style.left = `${x + tip.offsetWidth > frame.width - 8 ? x - tip.offsetWidth - 24 : x}px`;
  tip.style.top = `${Math.max(4, Math.min(y, frame.height - tip.offsetHeight - 8))}px`;
}

async function newChart() {
  if (!editor.commit()) return;
  const { sheet } = grid;
  const range = tableRange(book(), sheet, grid.selection, grid.cursor);
  const labels = range.c2 > range.c1;
  const settings: ChartSettings = { type: "colonnes", title: "", data: { sheet, ranges: [range] }, header: range.r2 > range.r1 && guessHeader(book(), sheet, range), labels, byRow: false };
  const chosen = await askChart(ask, book(), sheet, settings, false);
  if (!chosen || chosen === "delete") return;
  // À droite du tableau, en laissant une colonne.
  const { r1, c2 } = range;
  const place = { row: Math.max(1, r1), column: Math.min(LAST_COLUMN - 10, c2 + 1), dx: 24, dy: 0, w: 480, h: 300 };
  grid.change(() => group(book(), () => addChart(book(), sheet, { ...place, ...chosen })));
  grid.showLastChart();
}

async function editChart() {
  const { chart, sheet } = grid;
  if (!chart || !editor.commit()) return;
  const data = chart.data ?? { sheet, ranges: [grid.selection] };
  const chosen = await askChart(ask, book(), sheet, { ...chart, data }, true);
  if (!chosen) return;
  if (chosen === "delete") return removeChart(chart);
  grid.change(() =>
    group(book(), () => {
      deleteChart(book(), sheet, chart);
      addChart(book(), sheet, { ...chart, ...chosen });
    }),
  );
  grid.showLastChart();
}

function removeChart(chart = grid.chart) {
  if (!chart) return;
  grid.chart = null;
  grid.change(() => group(book(), () => deleteChart(book(), grid.sheet, chart)));
}

// Graphique choisi : le clavier s'adresse à lui, avant la cellule active.
document.addEventListener(
  "keydown",
  (e) => {
    if (!grid.chart || editor.editing || document.activeElement !== editor.cell || document.querySelector("dialog[open]")) return;
    if (e.key === "Delete" || e.key === "Backspace") removeChart();
    else if (e.key === "Enter") void editChart();
    else if (e.key === "Escape") grid.chart = null;
    else return;
    e.preventDefault();
    e.stopPropagation();
  },
  true,
);

// --- Tri et filtre --------------------------------------------------------------------------------

/** Plage à trier : celle du filtre si la cellule active y est, sinon la
    sélection ou le tableau autour. */
function sortTarget(): { range: Range; header: boolean } {
  const { row, column } = grid.cursor;
  const s = grid.selection;
  const f = grid.filter;
  if (f) {
    const range = grownRange(book(), grid.sheet, f);
    const one = (s.r1 === s.r2 && s.c1 === s.c2) || s.r2 === LAST_ROW;
    if (one && row >= range.r1 && row <= range.r2 && column >= range.c1 && column <= range.c2) return { range, header: true };
  }
  let range = tableRange(book(), grid.sheet, s, { row, column });
  // Une seule colonne choisie : le reste du tableau suit, pour ne pas mélanger
  // les lignes.
  if (s.c1 === s.c2 && s.r1 !== s.r2) {
    const table = regionAround(book(), grid.sheet, range.r2, column);
    range = s.r2 === LAST_ROW && s.r1 === 1 ? table : { ...range, c1: table.c1, c2: table.c2 };
  }
  return { range, header: guessHeader(book(), grid.sheet, range) };
}

function applySort(range: Range, keys: SortKey[], header: boolean) {
  grid.change(() => sortRange(book(), grid.sheet, range, keys, header));
}

/** Tri immédiat selon la colonne de la cellule active. */
function quickSort(descending: boolean) {
  const { range, header } = sortTarget();
  if (range.r2 <= range.r1) return showError("Placez-vous dans un tableau d'au moins deux lignes.");
  applySort(range, [{ column: grid.cursor.column, descending }], header);
}

async function openSort() {
  const { range, header } = sortTarget();
  if (range.r2 <= range.r1) return showError("Placez-vous dans un tableau d'au moins deux lignes.");
  const form = document.createElement("div");
  form.className = "list-form sort-form";
  form.innerHTML = `
    <label class="inline"><input type="checkbox" id="sort-header" /> La première ligne contient des titres</label>
    ${["Trier par", "Puis par"]
      .map((label, i) => `<div class="sort-key"><span>${label}</span><select id="sort-column-${i}" aria-label="${label}"></select><select id="sort-order-${i}" aria-label="Ordre"><option value="">A à Z, 1 à 9</option><option value="down">Z à A, 9 à 1</option></select></div>`)
      .join("")}`;
  const get = <T extends HTMLElement>(id: string) => form.querySelector<T>(`#${id}`)!;
  const head = get<HTMLInputElement>("sort-header");
  const columns = [0, 1].map((i) => get<HTMLSelectElement>(`sort-column-${i}`));
  const fill = () =>
    columns.forEach((select, i) => {
      const value = select.value || (i ? "" : String(Math.min(range.c2, Math.max(range.c1, grid.cursor.column))));
      select.replaceChildren(...(i ? [new Option("Rien d'autre", "")] : []));
      for (let c = range.c1; c <= range.c2; c++) select.append(new Option(columnTitle(book(), grid.sheet, c, head.checked ? range.r1 : 0), String(c)));
      select.value = value;
    });
  head.checked = header;
  head.addEventListener("change", fill);
  fill();
  const answer = await ask(`Trier ${rangeName(range)}`, [form], [
    ["", "Annuler"],
    ["ok", "Trier"],
  ]);
  if (answer !== "ok") return;
  const keys = columns.flatMap((select, i) =>
    select.value ? [{ column: Number(select.value), descending: !!get<HTMLSelectElement>(`sort-order-${i}`).value }] : [],
  );
  applySort(range, keys, head.checked);
}

/** Pose les boutons de filtre sur le tableau, ou les retire. */
function toggleFilter() {
  const { sheet } = grid;
  if (grid.filter) return grid.adjust(() => book().deleteAutoFilter(sheet));
  const range = tableRange(book(), sheet, grid.selection, grid.cursor);
  const text = (row: number, column: number) => book().getFormattedCellValue(sheet, row, column).trim();
  const columns = Array.from({ length: range.c2 - range.c1 + 1 }, (_, i) => range.c1 + i);
  // La cellule active peut être juste sous le tableau.
  while (range.r2 > range.r1 && columns.every((c) => !text(range.r2, c))) range.r2--;
  if (range.r2 <= range.r1) return showError("Placez-vous dans un tableau : une ligne de titres, puis des données.");
  grid.adjust(() =>
    group(book(), () => {
      writeFilter(book(), sheet, range);
      grid.widenTitles(range);
    }),
  );
}

/** Applique les critères en place, ou aucun, aux données actuelles. */
function refilter(clear = false) {
  const f = readFilter(book(), grid.sheet);
  if (f) grid.adjust(() => writeFilter(book(), grid.sheet, grownRange(book(), grid.sheet, f), clear ? undefined : f.columns));
}

function openFilter(column: number) {
  const f = grid.filter;
  if (!f || !editor.commit()) return;
  const { sheet } = grid;
  const panel = filterPanel(book(), sheet, f, column, {
    sort: (descending) => {
      applySort(grownRange(book(), sheet, f), [{ column, descending }], true);
      editor.focus();
    },
    apply: (filter) => {
      const columns = new Map(f.columns);
      if (filter) columns.set(column, filter);
      else columns.delete(column);
      grid.adjust(() => writeFilter(book(), sheet, grownRange(book(), sheet, f), columns));
      editor.focus();
    },
  });
  const box = grid.cellBox(f.range.r1, column);
  const view = $("grid").getBoundingClientRect();
  const anchor = document.createElement("span");
  anchor.style.cssText = `position:fixed;left:${view.left + box.left}px;top:${view.top + box.top}px;width:${box.width}px;height:${box.height}px;`;
  document.body.append(anchor);
  popup(anchor, [{ content: () => panel }], { align: "right", className: "filter-popup" });
  anchor.remove();
}

function newTable() {
  panel.addTable();
  editor.focus();
}

function newBoard() {
  if (!editor.commit()) return;
  grid.change(() => groupChange(book(), () => createBoard(book(), "Tableau de bord")));
  refresh();
  editor.focus();
}

/** Résume le tableau de la cellule active, ou la table affichée. */
async function newPivot() {
  if (!editor.commit()) return;
  if (boardView.shown) return boardView.add("croise");
  const { sheet } = grid;
  const table = tableView.shown ? tableView.source : undefined;
  let cells: { sheet: number; range: Range } | undefined;
  if (!table) {
    const range = tableRange(book(), sheet, grid.selection, grid.cursor);
    if (range.r2 <= range.r1) return showError("Placez-vous dans un tableau d'au moins deux lignes.");
    cells = { sheet, range };
  }
  const chosen = await askBlock(ask, book(), newBlock("croise", table), sheet, cells);
  if (!chosen) return;
  grid.change(() =>
    groupChange(book(), () => {
      const board = createBoard(book(), "Tableau croisé");
      saveBlock(book(), board, chosen.block, chosen.cells);
    }),
  );
  refresh();
  editor.focus();
}

/** Copie le tableau autour de la cellule active dans une nouvelle table. */
async function toTable() {
  if (!editor.commit()) return;
  const { sheet } = grid;
  const range = tableRange(book(), sheet, grid.selection, grid.cursor);
  const text = (row: number, column: number) => book().getFormattedCellValue(sheet, row, column).trim();
  const columns = Array.from({ length: range.c2 - range.c1 + 1 }, (_, i) => range.c1 + i);
  // La cellule active peut être juste sous le tableau.
  while (range.r2 > range.r1 && columns.every((c) => !text(range.r2, c))) range.r2--;
  if (range.r2 <= range.r1) return showError("Placez-vous dans un tableau d'au moins deux lignes.");
  // Des mots tous différents en première ligne sont presque toujours des titres.
  const titles = columns.map((c) => text(range.r1, c).toLowerCase());
  const words = titles.every((t, i) => t && parseShown(t) === null && titles.indexOf(t) === i);
  const header = document.createElement("label");
  header.className = "inline";
  const box = Object.assign(document.createElement("input"), { type: "checkbox", checked: words || guessHeader(book(), sheet, range) });
  header.append(box, " La première ligne contient les titres");
  const name = await askName(ask, `Créer une table avec ${rangeName(range)}`, book().getWorksheetsProperties()[sheet].name, "Créer", [header]);
  if (!name) return;
  grid.change(() => groupChange(book(), () => tableFromRange(book(), sheet, range, box.checked, name)));
  refresh();
  editor.focus();
}

const freeze = (rows: number, columns: number) =>
  grid.adjust(() => {
    book().setFrozenRowsCount(grid.sheet, rows);
    book().setFrozenColumnsCount(grid.sheet, columns);
  });

/** Dernière copie faite ici : garde les formules et la mise en forme. */
let clip: {
  text: string;
  cut: boolean;
  sheet: number;
  doc: docs.Doc;
  version: number;
  lists: ReturnType<typeof copyLists>;
  data: ReturnType<ReturnType<typeof book>["copyToClipboard"]>;
  /** Les valeurs seules, lues au premier « Coller sans mise en forme ». */
  plain?: string;
} | null = null;

function copy(cut: boolean): string {
  const data = book().copyToClipboard();
  // Le moteur note une cellule vide seule « "" ».
  if (data.csv === '""') data.csv = "";
  clip = { text: data.csv, cut, sheet: grid.sheet, doc: docs.activeDoc(), version: docs.activeDoc().version, data, lists: copyLists(book(), grid.sheet, grid.selection) };
  grid.copied = { sheet: grid.sheet, range: grid.selection };
  grid.draw();
  return data.csv;
}

const sameText = (a: string, b: string) => a.replace(/\r\n?/g, "\n").trimEnd() === b.replace(/\r\n?/g, "\n").trimEnd();

function paste(text: string, plain = false) {
  let own = clip && sameText(clip.text, text) ? clip : null;
  if (own && plain) {
    // Classeur modifié ou fermé depuis : il reste le texte copié.
    const same = docs.docs.includes(own.doc) && own.doc.version === own.version;
    if (same) own.plain ??= plainValues(own.doc.workbook, own.sheet, own.data.range[0], own.data.range[1], own.text);
    text = own.plain ?? text;
    own = null;
  }
  const selection = grid.selection;
  grid.change(() => {
    if (own) {
      // Couper-coller : une seule fois, dans le même classeur et sans
      // modification entre les deux.
      const move = own.cut && own.doc === docs.activeDoc() && own.version === own.doc.version;
      const lists = own.doc === docs.activeDoc() ? [] : own.lists;
      const run = () => {
        book().pasteFromClipboard(own.sheet, own.data.range, own.data.data, move);
        pasteLists(book(), grid.sheet, selection.r1, selection.c1, lists);
      };
      if (lists.length) group(book(), run);
      else run();
      if (own.cut) clip = null;
    } else {
      group(book(), () => {
        book().pasteCsvText({ ...area(selection), width: 1, height: 1 }, evenRows(text));
        grid.widenNumbers(grid.selection);
      });
    }
  });
}

const ownField = () => document.activeElement === editor.cell && !editor.editing;

for (const type of ["copy", "cut"] as const) {
  document.addEventListener(type, (e) => {
    if (!ownField()) return;
    e.preventDefault();
    e.clipboardData?.setData("text/plain", copy(type === "cut"));
  });
}
document.addEventListener("paste", (e) => {
  if (!ownField()) return;
  e.preventDefault();
  paste(e.clipboardData?.getData("text/plain") ?? "");
});

function copyFromMenu(cut: boolean) {
  editor.focus();
  document.execCommand(cut ? "cut" : "copy");
}

async function pasteFromMenu(plain = false) {
  editor.focus();
  const text = await navigator.clipboard.readText().catch(() => null);
  if (text !== null) paste(text, plain);
  else if (clip) paste(clip.text, plain);
}

// --- Menus --------------------------------------------------------------------------------------

function undo(redo = false) {
  if (editor.editing) return;
  if (redo ? !book().canRedo() : !book().canUndo()) return;
  // On montre ce qui vient de changer, même dans une autre feuille.
  const sheet = grid.history(redo);
  if (sheet !== null) book().setSelectedSheet(sheet);
  refresh();
}

const hasSelection = (): string => {
  const s = grid.selection;
  return s.r1 === s.r2 ? "Ligne" : "Lignes";
};

const rowItems = (): MenuItem[] => {
  const many = hasSelection() === "Lignes";
  return [
    { label: many ? "Insérer des lignes au-dessus" : "Insérer une ligne au-dessus", action: () => rowsAction("insertBefore") },
    { label: many ? "Insérer des lignes en dessous" : "Insérer une ligne en dessous", action: () => rowsAction("insertAfter") },
    { label: many ? "Supprimer les lignes" : "Supprimer la ligne", action: () => rowsAction("delete") },
  ];
};

const columnItems = (): MenuItem[] => {
  const s = grid.selection;
  const many = s.c1 !== s.c2;
  return [
    { label: many ? "Insérer des colonnes à gauche" : "Insérer une colonne à gauche", action: () => columnsAction("insertBefore") },
    { label: many ? "Insérer des colonnes à droite" : "Insérer une colonne à droite", action: () => columnsAction("insertAfter") },
    { label: many ? "Supprimer les colonnes" : "Supprimer la colonne", action: () => columnsAction("delete") },
  ];
};

const clipboardItems = (): MenuItem[] => [
  { label: "Couper", shortcut: "⌘X", action: () => copyFromMenu(true) },
  { label: "Copier", shortcut: "⌘C", action: () => copyFromMenu(false) },
  { label: "Coller", shortcut: "⌘V", action: () => void pasteFromMenu() },
  { label: "Coller sans mise en forme", shortcut: "⇧⌘V", action: () => void pasteFromMenu(true) },
];

function gridMenu(event: MouseEvent, hit: Hit) {
  if (!editor.commit()) return;
  const items: MenuItem[] = hit.kind === "chart" ? [] : [...clipboardItems(), SEP];
  if (hit.kind === "row" || hit.kind === "rowEdge") {
    items.push(...rowItems(), SEP);
    items.push({ label: "Masquer", action: () => rowsAction("hide") }, { label: "Afficher les lignes masquées", action: () => rowsAction("show") });
    items.push({ label: "Ajuster la hauteur", action: () => grid.fitRows() });
  } else if (hit.kind === "column" || hit.kind === "columnEdge") {
    items.push(...columnItems(), SEP);
    items.push(
      { label: "Masquer", action: () => columnsAction("hide") },
      { label: "Afficher les colonnes masquées", action: () => columnsAction("show") },
      { label: "Ajuster la largeur", action: () => grid.fitColumns() },
    );
  } else if (hit.kind === "chart") {
    items.push({ label: "Modifier le graphique…", action: () => void editChart() }, { label: "Supprimer le graphique", shortcut: "⌫", action: () => removeChart() });
  } else items.push(...rowItems(), SEP, ...columnItems(), SEP, ...linkItems(), noteItem(), joinItem(), checkboxItem(), { label: "Couleurs automatiques…", action: () => void editColors() }, { label: "Effacer le contenu", shortcut: "⌫", action: () => editor.clear() });
  // Point d'ancrage à l'endroit du clic.
  const anchor = document.createElement("span");
  anchor.style.cssText = `position:fixed;left:${event.clientX}px;top:${event.clientY}px;`;
  document.body.append(anchor);
  popup(anchor, items);
  anchor.remove();
}

const setZoom = (zoom: number) => {
  docs.activeDoc().zoom = zoom;
  grid.show(book(), zoom);
  editor.update();
  updateToolbar();
};

const ZOOM_STEPS = [...$<HTMLSelectElement>("zoom").options].map((o) => Number(o.value));

/** Un cran de plus ou de moins, ou la taille réelle. */
function stepZoom(direction: 1 | -1 | 0) {
  const { zoom } = docs.activeDoc();
  const next = direction === 0 ? 1 : direction > 0 ? ZOOM_STEPS.find((z) => z > zoom) : [...ZOOM_STEPS].reverse().find((z) => z < zoom);
  if (next && next !== zoom) setZoom(next);
}

const zoomItems = (): MenuItem[] => {
  const { zoom } = docs.activeDoc();
  return [
    { label: "Zoom avant", shortcut: "⌘+", disabled: zoom >= ZOOM_STEPS[ZOOM_STEPS.length - 1], action: () => stepZoom(1) },
    { label: "Zoom arrière", shortcut: "⌘-", disabled: zoom <= ZOOM_STEPS[0], action: () => stepZoom(-1) },
    { label: "Taille réelle", shortcut: "⌘0", action: () => stepZoom(0) },
    SEP,
    ...ZOOM_STEPS.map((z) => ({ label: `${z * 100} %`, checked: z === zoom, action: () => setZoom(z) })),
  ];
};

/** Écrit la date du jour, qui ne changera plus, dans la cellule active. */
function insertDate() {
  if (!editor.commit()) return;
  const today = new Date().toLocaleDateString("fr-FR");
  if (tableView.shown) return tableView.writeDate(today);
  const { sheet, cursor } = grid;
  const { row, column } = grid.mergedAt(cursor.row, cursor.column) ?? cursor;
  grid.change(() => {
    book().setUserInput(sheet, row, column, today);
    grid.widenNumbers(grid.selection);
  });
}

const dateItem = (): MenuItem => ({ label: "Date du jour", shortcut: "⌘;", disabled: tableView.shown && !tableView.takesDate, action: insertDate });

function showPanel(on: boolean) {
  $("side-panel").hidden = !on;
  $("panel-show").hidden = on;
}

const joinItem = (): MenuItem => ({ label: "Joindre un fichier…", action: () => void joinFiles() });
const noteItem = (): MenuItem => ({ label: grid.noteAt(grid.cursor.row, grid.cursor.column) ? "Modifier la note…" : "Note…", shortcut: "⇧F2", action: () => void editNote() });
const checkboxItem = (): MenuItem => ({ label: "Cases à cocher", checked: grid.listAt(grid.cursor.row, grid.cursor.column)?.check?.kind === "case", action: toggleCheckboxes });

function recentItems(): MenuItem[] {
  const paths = recentFiles();
  if (!paths.length) return [{ label: "Aucun fichier récent", disabled: true }];
  return [
    ...paths.map((path): MenuItem => {
      const { name, folder } = splitPath(path);
      return { label: name, detail: folder, title: path, action: () => void openRecent(path) };
    }),
    SEP,
    { label: "Vider la liste", action: clearRecents },
  ];
}

async function openRecent(path: string) {
  if (await files.exists(path)) return openPath(path);
  forgetRecent(path);
  showError(`« ${splitPath(path).name} » est introuvable. Le fichier a peut-être été déplacé, renommé ou supprimé, ou son disque n'est pas branché.`);
}

const MENUS: { label: string; items: () => MenuItem[] }[] = [
  {
    label: "Fichier",
    items: () => [
      { label: "Nouveau classeur", shortcut: "⌘N", action: newDoc },
      { label: "Ouvrir…", shortcut: "⌘O", action: () => void openFile() },
      { label: "Fichiers récents", submenu: recentItems() },
      SEP,
      { label: "Enregistrer", shortcut: "⌘S", action: () => void saveNow() },
      { label: "Enregistrer sous…", shortcut: "⇧⌘S", action: () => void saveAs() },
      { label: "Renommer…", action: () => void renameDoc() },
      { label: revealLabel, disabled: docs.activeDoc().draft, action: () => void files.reveal(docs.activeDoc().path).catch(showError) },
      { label: "Exporter en Excel (.xlsx)…", action: () => void exportExcel() },
      { label: "Exporter en PDF…", shortcut: "⇧⌘P", action: () => void exportPdf() },
      { label: "Exporter la feuille en CSV…", action: () => void exportCsv() },
      SEP,
      { label: "Imprimer…", shortcut: "⌘P", action: () => void printDoc() },
      SEP,
      { label: "Historique des versions…", action: () => void openHistory() },
      { label: "Sauvegardes de sécurité…", action: () => void openBackups() },
      SEP,
      { label: "Fermer le classeur", shortcut: "⌘W", action: () => (guide.shown ? closeGuide() : void closeDoc()) },
    ],
  },
  {
    label: "Édition",
    items: () => [
      { label: "Annuler", shortcut: "⌘Z", disabled: !book().canUndo(), action: () => undo() },
      { label: "Rétablir", shortcut: "⇧⌘Z", disabled: !book().canRedo(), action: () => undo(true) },
      SEP,
      ...clipboardItems(),
      SEP,
      { label: "Rechercher et remplacer…", shortcut: "⌘F", action: () => finder.open() },
      { label: "Tout sélectionner", shortcut: "⌘A", action: selectAll },
      { label: "Effacer le contenu", shortcut: "⌫", action: () => editor.clear() },
      SEP,
      { label: "Supprimer les lignes", action: () => rowsAction("delete") },
      { label: "Supprimer les colonnes", action: () => columnsAction("delete") },
    ],
  },
  {
    label: "Affichage",
    items: () => {
      const { row, column } = grid.cursor;
      const lines = book().getShowGridLines(grid.sheet);
      return [
        { label: "Feuilles du classeur", shortcut: "⇧⌘O", checked: !$("side-panel").hidden, action: () => showPanel($("side-panel").hidden) },
        { label: "Quadrillage", checked: lines, action: () => grid.change(() => book().setShowGridLines(grid.sheet, !lines)) },
        {
          label: "Figer",
          submenu: [
            { label: "Rien", action: () => freeze(0, 0) },
            { label: "La première ligne", action: () => freeze(1, book().getFrozenColumnsCount(grid.sheet)) },
            { label: "La première colonne", action: () => freeze(book().getFrozenRowsCount(grid.sheet), 1) },
            {
              label: `Jusqu'à la ligne ${row} et la colonne ${columnName(column)}`,
              disabled: row > 50 || column > 20,
              action: () => freeze(row, column),
            },
          ],
        },
        SEP,
        {
          label: "Zoom",
          submenu: zoomItems(),
        },
        { label: "Plein écran", shortcut: isMac ? "⌃⌘F" : "F11", checked: fullscreen, action: () => void toggleFullscreen() },
        SEP,
        {
          label: "Thème",
          submenu: [
            ...THEME_LABELS.map(([value, label]) => ({
              label,
              checked: themeChoice() === value,
              action: () => setTheme(value),
            })),
            SEP,
            { label: "Garder la grille blanche", checked: keepPageLight(), action: () => setKeepPageLight(!keepPageLight()) },
          ],
        },
      ];
    },
  },
  {
    label: "Insertion",
    items: () => [
      ...rowItems().slice(0, 2),
      ...columnItems().slice(0, 2),
      SEP,
      { label: "Feuille", action: () => panel.add() },
      { label: "Table", action: () => newTable() },
      { label: "Tableau de bord", action: newBoard },
      SEP,
      { label: "Graphique…", action: () => void newChart() },
      { label: "Tableau croisé…", action: () => void newPivot() },
      { label: "Somme", action: sum },
      dateItem(),
      ...linkItems().slice(-1),
      noteItem(),
      joinItem(),
      { label: "Liste déroulante…", action: () => void editList() },
      checkboxItem(),
    ],
  },
  {
    label: "Format",
    items: () => [
      { label: "Styles", submenu: styleItems() },
      { label: "Nombre", submenu: numberItems() },
      {
        label: "Texte",
        submenu: [
          { label: "Gras", shortcut: "⌘B", action: () => toggle("font.b") },
          { label: "Italique", shortcut: "⌘I", action: () => toggle("font.i") },
          { label: "Souligné", shortcut: "⌘U", action: () => toggle("font.u") },
          { label: "Barré", shortcut: "⇧⌘X", action: () => toggle("font.strike") },
        ],
      },
      {
        label: "Alignement",
        submenu: [
          { label: "À gauche", action: () => align("left") },
          { label: "Centré", action: () => align("center") },
          { label: "À droite", action: () => align("right") },
          SEP,
          { label: "En haut", action: () => setStyle("alignment.vertical", "top") },
          { label: "Au milieu", action: () => setStyle("alignment.vertical", "center") },
          { label: "En bas", action: () => setStyle("alignment.vertical", "bottom") },
          SEP,
          { label: "Retour à la ligne", checked: !!activeStyle().alignment?.wrap_text, action: wrap },
        ],
      },
      { label: "Bordures", submenu: borderItems() },
      { label: isMerged() ? "Séparer les cellules" : "Fusionner les cellules", action: () => void merge() },
      SEP,
      { label: "Couleurs automatiques…", action: () => void editColors() },
      { label: "Retirer la couleur de remplissage", action: () => setStyle("fill.color", "") },
      { label: "Effacer la mise en forme", shortcut: "⌘\\", action: clearFormat },
    ],
  },
  {
    label: "Données",
    items: () => [
      { label: "Trier de A à Z", action: () => quickSort(false) },
      { label: "Trier de Z à A", action: () => quickSort(true) },
      { label: "Trier la plage…", action: () => void openSort() },
      SEP,
      { label: "Filtre", shortcut: "⇧⌘L", checked: !!grid.filter, action: toggleFilter },
      { label: "Montrer toutes les lignes", disabled: !grid.filter, action: () => refilter(true) },
      { label: "Appliquer de nouveau le filtre", disabled: !grid.filter?.columns.size, action: () => refilter() },
      SEP,
      { label: "Liste déroulante…", action: () => void editList() },
      { label: "Noms des cellules…", action: () => void editNames() },
      { label: "Règle de saisie…", action: () => void editEntryRule() },
      { label: "Tableau croisé…", action: () => void newPivot() },
      { label: "Créer une table avec ce tableau…", action: () => void toTable() },
    ],
  },
  {
    label: "Aide",
    items: () => [
      { label: "Guide de Calc machine", action: () => void showGuide(guide.openStart) },
      { label: "Raccourcis clavier", shortcut: "⌘/", action: showShortcuts },
      { label: "Nouveautés", action: () => void showGuide(guide.openNews) },
      ...(guide.opened ? [{ label: "Fermer le guide", action: closeGuide }] : []),
      SEP,
      { label: "Rechercher des mises à jour…", action: () => void updateApp(true) },
      { label: "Signaler un problème…", action: () => void openReport() },
      SEP,
      { label: "À propos de Calc machine", action: () => void openAbout() },
    ],
  },
];

/** Actions utiles quand le guide est affiché à la place de la grille. */
const WITH_GUIDE = ["Nouveau classeur", "Ouvrir…", "Fermer le classeur", "Feuilles du classeur", "Plein écran", "Thème"];
const withGuide = (items: MenuItem[]) =>
  items.map((item) => (item.separator || WITH_GUIDE.includes(item.label ?? "") ? item : { ...item, submenu: undefined, disabled: true }));

/** Menus d'une table ou d'un tableau de bord : les siens, et ce qui vaut pour tout le classeur. */
const WITH_TABLE = ["Feuilles du classeur", "Plein écran", "Thème", "Annuler", "Rétablir", "Feuille", "Table", "Tableau de bord", "Tableau croisé…"];
function tableMenu(view: { menus: (name: string) => MenuItem[] | null }, label: string, items: MenuItem[]): MenuItem[] {
  const own = view.menus(label);
  if (!own && label !== "Affichage") return items;
  const has = (item: MenuItem) => own?.some((o) => `${o.label}…` === item.label);
  const shared = items.filter((item) => WITH_TABLE.includes(item.label ?? "") && !has(item));
  // Un menu vide ne s'ouvrirait pas.
  if (own && !own.length && !shared.length) return [{ label: "Rien à régler ici", disabled: true }];
  if (label === "Insertion" && view === tableView) own!.push(dateItem());
  return own && shared.length ? (label === "Insertion" ? [...own, SEP, ...shared] : [...shared, ...(own.length ? [SEP, ...own] : [])]) : (own ?? shared);
}

function showShortcuts() {
  openShortcuts(MENUS);
}

setupMenubar(
  $("menubar"),
  MENUS.map((menu) => ({
    ...menu,
    items: () => {
      if (!editor.commit()) return [];
      const view = special();
      if (view && !guide.shown) return tableMenu(view, menu.label, [...menu.items()]);
      return guide.shown && menu.label !== "Aide" ? withGuide(menu.items()) : menu.items();
    },
  })),
);

function selectAll() {
  const { row, column } = grid.cursor;
  grid.select(row, column, { r1: 1, c1: 1, r2: LAST_ROW, c2: LAST_COLUMN }, false);
}

// --- Barre d'outils -------------------------------------------------------------------------------

const ACTIONS: Record<string, (button: HTMLElement) => void> = {
  undo: () => undo(),
  redo: () => undo(true),
  euro: () => setStyle("num_fmt", '#,##0.00" €"'),
  percent: () => setStyle("num_fmt", "0.00%"),
  fewerDecimals: () => setStyle("num_fmt", changeDecimals(activeStyle().num_fmt, -1)),
  moreDecimals: () => setStyle("num_fmt", changeDecimals(activeStyle().num_fmt, 1)),
  numberMenu: (button) => popup(button, numberItems()),
  fontMenu: (button) => popup(button, fontItems()),
  sizeDown: () => setSize(activeStyle().font.sz - 1),
  sizeUp: () => setSize(activeStyle().font.sz + 1),
  bold: () => toggle("font.b"),
  italic: () => toggle("font.i"),
  underline: () => toggle("font.u"),
  borderMenu: (button) => popup(button, borderItems()),
  merge: () => void merge(),
  alignLeft: () => align("left"),
  alignCenter: () => align("center"),
  alignRight: () => align("right"),
  wrap,
  sum,
  filter: toggleFilter,
  chart: () => void newChart(),
  find: () => (finder.shown ? finder.close() : finder.open()),
  clearFormat,
};

document.querySelectorAll<HTMLElement>("#toolbar [data-action]").forEach((button) => {
  // Le clavier reste dans la grille.
  button.addEventListener("mousedown", (e) => e.preventDefault());
  button.addEventListener("click", () => {
    if (button.dataset.action !== "undo" && !editor.commit()) return;
    ACTIONS[button.dataset.action!](button);
  });
});
$<HTMLSelectElement>("zoom").addEventListener("change", (e) => {
  setZoom(Number((e.target as HTMLSelectElement).value));
  editor.focus();
});
$("font-size").addEventListener("focus", () => editor.commit() && $<HTMLInputElement>("font-size").select());
$("font-size").addEventListener("keydown", (e) => {
  if (e.key !== "Enter" && e.key !== "Escape") return;
  e.preventDefault();
  const size = parseFloat($<HTMLInputElement>("font-size").value.replace(",", "."));
  editor.focus();
  if (e.key === "Enter") setSize(size);
  updateToolbar();
});
for (const [id, path] of [["text-color", "font.color"], ["fill-color", "fill.color"]] as const) {
  $(id).addEventListener("change", (e) => {
    if (editor.commit()) setStyle(path, (e.target as HTMLInputElement).value);
    editor.focus();
  });
}
$("doc-new").addEventListener("click", newDoc);
$("file-name").addEventListener("click", () => void renameDoc());
$("file-name").addEventListener("keydown", (e) => {
  if (e.key !== "Enter" && e.key !== " ") return;
  e.preventDefault();
  void renameDoc();
});
$("sheet-add").addEventListener("click", () =>
  popup($("sheet-add"), [
    { label: "Feuille", detail: "Une page libre, pour écrire et calculer où vous voulez", action: () => panel.add() },
    { label: "Table", detail: "Une liste à suivre : contacts, livres, dépenses, tâches", action: () => newTable() },
    { label: "Tableau de bord", detail: "Des totaux, des graphiques et des listes réunis sur une page", action: newBoard },
  ]),
);
$("panel-hide").addEventListener("click", () => showPanel(false));
$("panel-show").addEventListener("click", () => showPanel(true));

/** Dernier raccourci traité par la page. */
let taken = { key: "", time: 0 };

// --- Raccourcis -------------------------------------------------------------------------------------

document.addEventListener("keydown", (e) => {
  const main = isMac ? e.metaKey : e.ctrlKey;
  if (!main || e.altKey || document.querySelector("dialog[open]")) return;
  // ⌃⌘F, pris par le menu du Mac : plein écran, pas la recherche.
  if (isMac && e.ctrlKey) return;
  const key = e.key.toLowerCase();
  // « 0 » se reconnaît à sa place (« à » sur un clavier français), « = » est la
  // touche « + » sans Maj.
  const step = key === "+" || key === "=" ? 1 : key === "-" ? -1 : !e.shiftKey && /^(Digit|Numpad)0$/.test(e.code) ? 0 : null;
  if (step !== null) {
    e.preventDefault();
    closeMenus();
    if (!guide.shown && !special() && editor.commit()) stepZoom(step);
    return;
  }
  const inOther = e.target instanceof HTMLElement && e.target.matches("[contenteditable], input, select");
  const everywhere: Record<string, () => void> = {
    n: newDoc,
    o: () => (e.shiftKey ? showPanel($("side-panel").hidden) : void openFile()),
    s: () => void (e.shiftKey ? saveAs() : saveNow()),
    w: () => (guide.shown ? closeGuide() : void closeDoc()),
    "/": showShortcuts,
    // ⌘/ sur un clavier français : la barre oblique demande Maj.
    ":": showShortcuts,
  };
  if (guide.shown) delete everywhere.s;
  // Sans quoi le navigateur imprimerait la fenêtre.
  everywhere.p = () => (guide.shown ? undefined : void (e.shiftKey ? exportPdf() : printDoc()));
  if (!guide.shown) everywhere.f = () => (boardView.shown ? undefined : tableView.shown ? tableView.focusSearch() : void (editor.commit() && finder.open()));
  const inGrid: Record<string, () => void> = {
    z: () => undo(e.shiftKey),
    y: () => undo(true),
    b: () => toggle("font.b"),
    i: () => toggle("font.i"),
    u: () => toggle("font.u"),
    a: selectAll,
    "\\": clearFormat,
    k: () => void editLink(),
  };
  if (e.shiftKey) inGrid.l = toggleFilter;
  if (e.shiftKey) inGrid.v = () => void pasteFromMenu(true);
  if (special()) for (const k of Object.keys(inGrid)) if (k !== "z" && k !== "y") delete inGrid[k];
  // Dans une table, coller ne reprend jamais la mise en forme.
  if (tableView.shown && e.shiftKey) inGrid.v = () => void tableView.pasteFromMenu();
  let action = everywhere[key];
  if (!action && !editor.editing && !inOther && !guide.shown) action = key === "x" && e.shiftKey && !special() ? () => toggle("font.strike") : inGrid[key];
  if (key === ";" && !editor.editing && !inOther && !guide.shown && (!special() || tableView.takesDate)) action = insertDate;
  if (!action) return;
  e.preventDefault();
  if (e.isTrusted) taken = { key, time: Date.now() };
  closeMenus();
  action();
});

let fullscreen = false;
const readFullscreen = async () => {
  fullscreen = await getCurrentWindow().isFullscreen().catch(() => false);
};
async function toggleFullscreen() {
  await readFullscreen();
  await getCurrentWindow().setFullscreen(!fullscreen).catch(showError);
  await readFullscreen();
}
// Aussi après une sortie demandée au système.
window.addEventListener("resize", () => void readFullscreen());
document.addEventListener("keydown", (e) => {
  if (e.key !== "F11" || isMac) return;
  e.preventDefault();
  void toggleFullscreen();
});

document.addEventListener("keydown", (e) => {
  if (e.key !== "F2" || !e.shiftKey || !ownField() || special() || document.querySelector("dialog[open]")) return;
  e.preventDefault();
  void editNote();
});

document.addEventListener("keydown", (e) => {
  // Échap déjà pris par un menu, une saisie ou une copie : il ne va pas plus loin.
  if (e.key === "Escape" && finder.shown && !document.querySelector("dialog[open]")) finder.close();
});

// --- Démarrage -----------------------------------------------------------------------------------------

docs.onDocsChange(renderDocs);
const failed = await docs.restoreSession();
refresh();
editor.focus();
if (failed.length) showError(`Ces classeurs n'ont pas pu être rouverts : ${failed.join(", ")}`);

// Fichiers glissés sur la fenêtre : joints à la ligne d'une table, ou ouverts si
// ce sont des classeurs.
const dropMark = Object.assign(document.createElement("div"), { className: "drop-mark", hidden: true });
document.body.append(dropMark);
// Sur Mac, la position d'un fichier glissé compte la barre de titre. Sa hauteur
// change en plein écran : elle est relue à chaque fichier qui arrive.
let titleBar = 0;
const measureTitleBar = async () => {
  if (isMac) titleBar = await files.titleBarHeight().catch(() => 0);
};
void measureTitleBar();
/** Seul Windows compte en pixels de l'écran. */
const dropPoint = ({ x, y }: { x: number; y: number }): [number, number] => {
  if (isMac) return [x, y - titleBar];
  const scale = isLinux ? 1 : devicePixelRatio;
  return [x / scale, y / scale];
};
/** Où joindre un fichier déposé : ligne d'une table, ou cellule d'une feuille. */
function dropTarget(at: { x: number; y: number }) {
  if (document.querySelector("dialog[open]") || guide.shown) return null;
  const [x, y] = dropPoint(at);
  if (tableView.shown) return tableView.fileTarget(x, y);
  return special() ? null : grid.fileTarget(x, y);
}

async function dropped(paths: string[], at: { x: number; y: number }) {
  if (!paths.length || document.querySelector("dialog[open]") || !editor.commit()) return;
  // Repérée après la saisie en cours, qui a pu ajouter ou trier des lignes.
  const target = dropTarget(at);
  const from = { doc: docs.activeDoc(), sheet: book().getSelectedSheet() };
  const inTable = tableView.shown;
  const open = async () => {
    for (const path of paths) await openPath(path);
  };
  try {
    if (!target) {
      if (paths.every(files.canOpen)) return await open();
      return showError("Pour joindre un fichier, déposez-le sur une cellule, ou dans une table sur une colonne « Fichiers joints ». Un classeur déposé ailleurs s'ouvre.");
    }
    if (!inTable && paths.every(files.canOpen)) {
      const cell = rangeName({ r1: target.row, c1: target.column, r2: target.row, c2: target.column });
      const answer = await ask(paths.length > 1 ? "Ouvrir ou joindre ces fichiers ?" : `Ouvrir ou joindre « ${splitPath(paths[0]).name} » ?`, `L'ouvrir l'affiche dans un nouvel onglet. Le joindre en garde une copie dans la cellule ${cell}, à consulter.`, [
        ...(paths.every((p) => /\.txt$/i.test(p)) ? [["open", "Ouvrir"], ["join", `Joindre à ${cell}`]] : [["join", `Joindre à ${cell}`], ["open", "Ouvrir"]]) as [string, string][],
      ]);
      if (answer === "open") return await open();
      if (answer !== "join") return;
    }
    const joined = await files.joinPaths(paths);
    // La copie d'un gros fichier laisse le temps de changer de feuille.
    if (docs.activeDoc() !== from.doc || book().getSelectedSheet() !== from.sheet) return showError("Les fichiers n'ont pas été joints : la feuille n'est plus affichée.");
    if (inTable) tableView.attach(target.column, target.row, joined);
    else joinTo(from.sheet, target.row, target.column, joined);
  } catch (error) {
    showError(error);
  }
}

// On revient peut-être du logiciel où l'original a été modifié.
window.addEventListener("focus", () => void recheckOriginals());

void getCurrentWebview().onDragDropEvent(({ payload }) => {
  if (payload.type === "enter") void measureTitleBar();
  const target = payload.type === "over" ? dropTarget(payload.position) : null;
  dropMark.hidden = !target;
  if (target) {
    const { left, top, width, height } = target.box;
    Object.assign(dropMark.style, { left: `${left}px`, top: `${top}px`, width: `${width}px`, height: `${height}px` });
  }
  if (payload.type === "drop") void dropped(payload.paths, payload.position);
});
// Si l'application ne reçoit pas le fichier, il ne doit pas la remplacer.
for (const type of ["dragover", "drop"] as const) {
  window.addEventListener(type, (e) => {
    if (e.dataTransfer?.types.includes("Files")) e.preventDefault();
  });
}

/** Écrit tout, puis quitte. */
async function quit() {
  editor.commit();
  await docs.saveAll();
  const broken = docs.docs.find((doc) => doc.state === "error");
  if (broken) {
    const answer = await ask(
      "Quitter sans enregistrer ?",
      `« ${broken.name} » n'a pas pu être enregistré : ${broken.error}`,
      [
        ["quit", "Quitter quand même"],
        ["", "Rester"],
      ],
    );
    if (answer !== "quit") return;
  }
  await getCurrentWindow().destroy();
}
void getCurrentWindow().onCloseRequested((event) => {
  event.preventDefault();
  void quit();
});

// Menu du Mac : ses raccourcis passent avant la page. Ils y reviennent comme des
// touches, et ce que rien n'a pris vaut pour le champ de saisie en cours.
void listen<string>("menu", ({ payload }) => {
  if (payload === "quitter") return void quit();
  if (payload === "a_propos") return void (document.querySelector("dialog[open]") || openAbout());
  const [key, shiftKey, command] = ({ annuler: ["z", false, "undo"], retablir: ["z", true, "redo"], tout: ["a", false, "selectAll"], fermer: ["w", false, ""] } as Record<string, [string, boolean, string]>)[payload] ?? ["", false, ""];
  // Déjà fait par la page : une seule touche ne doit pas annuler deux fois.
  if (!key || (taken.key === key && Date.now() - taken.time < 300)) return;
  const target = document.activeElement ?? document.body;
  const free = target.dispatchEvent(new KeyboardEvent("keydown", { key, shiftKey, [isMac ? "metaKey" : "ctrlKey"]: true, bubbles: true, cancelable: true }));
  if (free && command) document.execCommand(command);
});

// Un message au démarrage passe avant le guide.
if (!failed.length) await showGuideIfNew();
setTimeout(() => void updateApp(false), 3000);
