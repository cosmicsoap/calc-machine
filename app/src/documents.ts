// Classeurs ouverts et enregistrement automatique.
//
// Chaque classeur a toujours un fichier : celui choisi par l'utilisateur, ou un
// brouillon dans le dossier de l'application. Une saisie est écrite sur le
// disque moins d'une seconde plus tard.

import * as files from "./fichiers";
import { addRecent, recentFiles, renameRecent } from "./recents";
import { backupsFolder } from "./sauvegardes";
import { newWorkbook, readWorkbook, type Workbook } from "./moteur";

export interface Doc {
  id: number;
  name: string;
  /** Vide tant qu'un nouveau classeur n'a rien reçu. */
  path: string;
  draft: boolean;
  /** Nom du fichier Excel ou CSV dont ce brouillon est la copie. */
  from: string;
  /** Fichier joint affiché en consultation, jamais enregistré. Vide sinon. */
  viewing: string;
  workbook: Workbook;
  zoom: number;
  state: "saved" | "saving" | "error";
  error: string;
  /** Pourquoi la dernière sauvegarde de sécurité n'a pas été faite. */
  backupError: string;
  /** Compte les modifications ; `savedVersion` est la dernière écrite. */
  version: number;
  savedVersion: number;
  timer: number;
  writing: Promise<void> | null;
}

const DELAY = 700;
const SESSION = "cm.session";

export const docs: Doc[] = [];
let active: Doc;
let nextId = 1;
let notify = () => {};

export const activeDoc = () => active;
export const onDocsChange = (callback: () => void) => (notify = callback);

function add(name: string, path: string, draft: boolean, workbook: Workbook, from = ""): Doc {
  const doc: Doc = {
    id: nextId++,
    name,
    path,
    draft,
    from,
    viewing: "",
    workbook,
    zoom: 1,
    state: "saved",
    error: "",
    backupError: "",
    version: 0,
    savedVersion: 0,
    timer: 0,
    writing: null,
  };
  docs.push(doc);
  return doc;
}

export function activate(doc: Doc) {
  active = doc;
  remember();
  notify();
}

export function newDoc(): Doc {
  const names = new Set(docs.map((d) => d.name));
  let name = "Sans titre";
  for (let n = 2; names.has(name); n++) name = `Sans titre ${n}`;
  const doc = add(name, "", true, newWorkbook(name));
  activate(doc);
  return doc;
}

const isUntouched = (doc: Doc) => doc.draft && !doc.path && doc.version === 0;

/** Ouvre un fichier. Renvoie ce qui n'a pas été repris d'un fichier Excel ou CSV. */
export async function openPath(path: string, csv?: files.CsvOptions): Promise<{ doc: Doc; imported: boolean; lost: string[] }> {
  const already = docs.find((d) => d.path === path);
  if (already) {
    addRecent(path);
    activate(already);
    return { doc: already, imported: false, lost: [] };
  }
  const blank = docs.length === 1 && isUntouched(docs[0]) ? docs[0] : null;
  const { imported, lost, bytes } = await files.read(path, csv);
  const name = files.baseName(path);
  // Excel, CSV : on travaille sur une copie, l'original n'est jamais réécrit.
  const doc = add(name, imported ? "" : path, imported, readWorkbook(bytes), imported ? path.split(/[\\/]/).pop()! : "");
  addRecent(path);
  if (blank) remove(blank);
  activate(doc);
  if (imported) changed(doc);
  return { doc, imported, lost };
}

/** Affiche un fichier joint dans un onglet, sans rien enregistrer. */
export async function view({ id, nom }: files.Attachment, path: string) {
  const already = docs.find((d) => d.viewing === id);
  if (already) {
    activate(already);
    return { imported: false, lost: [] };
  }
  const { imported, lost, bytes } = await files.read(path, files.isCsv(path) ? {} : undefined);
  const doc = add(files.baseName(nom), "", true, readWorkbook(bytes), nom);
  doc.viewing = id;
  activate(doc);
  return { imported, lost };
}

/** Ouvre une copie de `path` comme un nouveau classeur, à enregistrer ailleurs. */
export async function openCopy(path: string, name: string) {
  const { bytes } = await files.read(path);
  const doc = add(name, "", true, readWorkbook(bytes));
  activate(doc);
  changed(doc);
}

/** Remplace le contenu du classeur par celui d'une de ses versions. */
export async function restore(doc: Doc, path: string) {
  const { bytes } = await files.read(path);
  const old = doc.workbook;
  // Même feuille qu'avant, si cette version l'avait déjà.
  const shown = old.getWorksheetsProperties()[old.getSelectedSheet()]?.sheet_id;
  doc.workbook = readWorkbook(bytes);
  old.free();
  const sheets = doc.workbook.getWorksheetsProperties();
  const at = sheets.findIndex((s) => s.sheet_id === shown && s.state === "visible");
  if (at >= 0) doc.workbook.setSelectedSheet(at);
  changed(doc);
}

/** Vide l'historique d'annulation, après des ajustements faits à l'ouverture. */
export function clearHistory(doc: Doc = active) {
  const old = doc.workbook;
  doc.workbook = readWorkbook(old.toBytes());
  old.free();
}

/** À appeler après chaque modification d'un classeur. */
export function changed(doc: Doc = active) {
  doc.version++;
  if (doc.viewing) {
    doc.savedVersion = doc.version;
    return notify();
  }
  doc.state = "saving";
  clearTimeout(doc.timer);
  doc.timer = window.setTimeout(() => void save(doc), DELAY);
  notify();
}

/** Écrit le classeur s'il a changé. Une seule écriture à la fois par classeur. */
export async function save(doc: Doc = active): Promise<void> {
  clearTimeout(doc.timer);
  while (doc.writing) await doc.writing;
  if (doc.savedVersion === doc.version) return;
  doc.writing = write(doc).finally(() => (doc.writing = null));
  await doc.writing;
}

async function write(doc: Doc) {
  const version = doc.version;
  try {
    if (!doc.path) {
      doc.path = await files.newDraft();
      remember();
    }
    doc.backupError = (await files.write(doc.path, doc.workbook.toBytes(), doc.draft ? null : backupsFolder())) ?? "";
    doc.savedVersion = version;
    doc.state = doc.version === version ? "saved" : "saving";
  } catch (error) {
    doc.state = "error";
    doc.error = String(error);
  }
  notify();
}

/** Enregistre sous un nouveau nom. Le brouillon est retiré une fois écrit. */
export async function saveAs(doc: Doc, path: string) {
  clearTimeout(doc.timer);
  while (doc.writing) await doc.writing;
  const version = doc.version;
  const backupError = (await files.write(path, doc.workbook.toBytes(), backupsFolder())) ?? "";
  const draft = doc.draft ? doc.path : "";
  Object.assign(doc, { backupError, path, draft: false, from: "", viewing: "", name: files.baseName(path), savedVersion: version, state: "saved" });
  addRecent(path);
  remember();
  notify();
  if (doc.version !== version) changed(doc);
  if (draft) await files.dropDraft(draft).catch(() => {});
}

/** Renomme le fichier, sur place. Rien ne s'écrit sous l'ancien nom pendant ce temps. */
export async function rename(doc: Doc, name: string) {
  await save(doc);
  while (doc.writing) await doc.writing;
  if (doc.state === "error") throw new Error(doc.error);
  const old = doc.path;
  const run = files.rename(old, name, backupsFolder() ?? "").then((path) => {
    Object.assign(doc, { path, name: files.baseName(path) });
    renameRecent(old, path);
    remember();
  });
  doc.writing = run.catch(() => {}).finally(() => (doc.writing = null));
  await run;
  notify();
}

export const saveAll = () => Promise.all(docs.map((doc) => save(doc)));

function remove(doc: Doc) {
  clearTimeout(doc.timer);
  docs.splice(docs.indexOf(doc), 1);
  doc.workbook.free();
}

/** Ferme un classeur. `discard` : supprime aussi son brouillon. */
export async function closeDoc(doc: Doc, discard: boolean) {
  if (discard) {
    clearTimeout(doc.timer);
    while (doc.writing) await doc.writing;
    if (doc.draft && doc.path) await files.dropDraft(doc.path).catch(() => {});
  } else {
    await save(doc);
    if (doc.state === "error") throw new Error(doc.error);
  }
  const index = docs.indexOf(doc);
  if (doc === active) {
    const next = docs[index + 1] ?? docs[index - 1];
    if (next) active = next;
    else newDoc();
  }
  remove(doc);
  remember();
  notify();
}

export const canCloseSilently = (doc: Doc) => !doc.draft || doc.version === 0 || !!doc.viewing;

function remember() {
  const list = docs.filter((d) => d.path).map(({ path, name, draft, from }) => ({ path, name, draft, from }));
  try {
    localStorage.setItem(SESSION, JSON.stringify({ list, active: active?.path }));
  } catch {
    /* non bloquant */
  }
}

/** Rouvre les classeurs de la dernière fois. Renvoie ceux qui ont échoué. */
export async function restoreSession(): Promise<string[]> {
  const failed: string[] = [];
  let session: { list: { path: string; name: string; draft: boolean; from?: string }[]; active?: string } = { list: [] };
  try {
    session = JSON.parse(localStorage.getItem(SESSION) ?? "") ?? session;
  } catch {
    /* première ouverture */
  }
  for (const { path, name, draft, from } of session.list) {
    try {
      if (!(await files.exists(path))) continue;
      const { bytes } = await files.read(path);
      const doc = add(name, path, draft, readWorkbook(bytes), from);
      if (draft) doc.version = doc.savedVersion = 1;
      else if (!recentFiles().length) addRecent(path);
    } catch {
      failed.push(path);
    }
  }
  const doc = docs.find((d) => d.path === session.active) ?? docs[0];
  if (doc) activate(doc);
  else newDoc();
  return failed;
}
