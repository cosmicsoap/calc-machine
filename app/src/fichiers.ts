// Lecture et écriture des fichiers, par les commandes Rust (src-tauri).

import { invoke } from "@tauri-apps/api/core";
import { open, save } from "@tauri-apps/plugin-dialog";

import { timeZone } from "./moteur";

const CALC = { name: "Classeur Calc machine", extensions: ["calc"] };
const EXCEL = { name: "Classeur Excel", extensions: ["xlsx"] };

export const baseName = (path: string) => (path.split(/[\\/]/).pop() ?? path).replace(/\.[^.]+$/, "");

/** Lecture d'un CSV. Ce qui manque est deviné. */
export interface CsvOptions {
  separateur?: string;
  decimale?: string;
  /** Laisse tout en texte. */
  texte?: boolean;
}

export interface CsvPreview {
  separateur: string;
  decimale: string;
  /** Valeur affichée, et si c'est un nombre ou une date. */
  lignes: [string, boolean][][];
  total_lignes: number;
  total_colonnes: number;
}

export const isCsv = (path: string) => /\.(csv|tsv|tab|txt)$/i.test(path);

export const previewCsv = (path: string, choix: CsvOptions) => invoke<CsvPreview>("apercu_csv", { chemin: path, choix });

/** Écrit une feuille en CSV. `shown` : les nombres comme à l'écran. */
export const writeCsv = (path: string, bytes: Uint8Array, sheet: number, separator: string, shown: boolean) =>
  invoke<void>("exporter_csv", bytes, {
    headers: {
      chemin: encodeURIComponent(path),
      feuille: String(sheet),
      separateur: encodeURIComponent(separator),
      affichees: shown ? "1" : "0",
    },
  });

export async function read(path: string, csv?: CsvOptions) {
  const data = await invoke<ArrayBuffer>("ouvrir", { chemin: path, fuseau: timeZone(), csv: csv ?? null });
  const length = new DataView(data).getUint32(0, true);
  const head = JSON.parse(new TextDecoder().decode(new Uint8Array(data, 4, length)));
  return {
    imported: head.importe as boolean,
    lost: head.pertes as string[],
    bytes: new Uint8Array(data, 4 + length),
  };
}

/** `backups` : dossier des sauvegardes de sécurité où garder la copie du jour.
    Renvoie le problème si cette copie n'a pas pu être faite. */
export const write = (path: string, bytes: Uint8Array, backups: string | null = null) =>
  invoke<string | null>("enregistrer", bytes, {
    headers: {
      chemin: encodeURIComponent(path),
      ...(backups === null ? {} : { sauvegardes: encodeURIComponent(backups) }),
    },
  });

/** Sur Mac : hauteur de la barre de titre, sous laquelle commence la page. */
export const titleBarHeight = () => invoke<number>("barre_de_titre");

export const newDraft = () => invoke<string>("nouveau_brouillon");
export const dropDraft = (path: string) => invoke<void>("retirer_brouillon", { chemin: path });
/** Renomme un classeur et ses sauvegardes. Renvoie son nouveau chemin. */
export const rename = (path: string, name: string, backups: string) => invoke<string>("renommer", { chemin: path, nom: name, sauvegardes: backups });
/** Montre le fichier dans son dossier. */
export const reveal = (path: string) => invoke<void>("montrer_fichier", { chemin: path });
export const exists = (path: string) => invoke<boolean>("fichier_present", { chemin: path });

const OPENED = ["calc", "xlsx", "xlsm", "csv", "tsv", "txt"];
export const canOpen = (path: string) => OPENED.some((e) => path.toLowerCase().endsWith(`.${e}`));

export const askOpen = () =>
  open({
    multiple: false,
    filters: [{ name: "Classeurs", extensions: OPENED }],
  });

const withExtension = (path: string | null, extension: string) =>
  path && !path.toLowerCase().endsWith(`.${extension}`) ? `${path}.${extension}` : path;

/** Adresse d'un lien, ouverte par le navigateur ou le logiciel de courriel. */
export const openUrl = (url: string) => invoke<void>("ouvrir_adresse", { adresse: url });

export interface Attachment {
  id: string;
  nom: string;
}

/** Fichiers à joindre à une table, copiés par l'application. */
export async function join(): Promise<Attachment[]> {
  const paths = await open({ multiple: true, title: "Joindre des fichiers" });
  return paths?.length ? joinPaths(paths) : [];
}
export const joinPaths = (paths: string[]) => invoke<Attachment[]>("joindre", { chemins: paths });
export interface Original {
  id: string;
  chemin: string;
  /** Date de sa dernière modification, en millisecondes. */
  quand: number;
}
/** Parmi ces fichiers joints, ceux dont l'original a changé depuis. */
export const changedOriginals = (ids: string[]) => invoke<Original[]>("originaux_changes", { ids });
/** Copie de nouveau l'original. Même `id` si son contenu est le même. */
export const recopyOriginal = (id: string) => invoke<Attachment>("recopier_original", { id });
/** `book` : chemin du classeur, au cas où l'application n'a plus sa copie. */
export const openAttachment = (book: string, { id, nom }: Attachment) => invoke<void>("ouvrir_piece", { classeur: book, id, nom });
/** Chemin d'une copie verrouillée du fichier, à lire par l'application. */
export const attachmentPath = (book: string, { id, nom }: Attachment) => invoke<string>("chemin_piece", { classeur: book, id, nom });
export async function saveAttachment(book: string, { id, nom }: Attachment) {
  const path = await save({ defaultPath: nom });
  if (path) await invoke<void>("copier_piece", { classeur: book, id, chemin: path });
}

export const askSave = async (name: string) =>
  withExtension(await save({ defaultPath: `${name}.calc`, filters: [CALC] }), "calc");

export const askExport = async (name: string) =>
  withExtension(await save({ defaultPath: `${name}.xlsx`, filters: [EXCEL] }), "xlsx");

export const askCsv = async (name: string) =>
  withExtension(await save({ defaultPath: `${name}.csv`, filters: [{ name: "Fichier CSV", extensions: ["csv"] }] }), "csv");

export const askPdf = async (name: string) =>
  withExtension(await save({ defaultPath: `${name}.pdf`, filters: [{ name: "Document PDF", extensions: ["pdf"] }] }), "pdf");

/** Écrit des pages décrites par feuilles/impression.ts. */
export const writePdf = (path: string, pages: object) =>
  invoke<void>("exporter_pdf", new TextEncoder().encode(JSON.stringify(pages)), { headers: { chemin: encodeURIComponent(path) } });
/** Imprime ces pages. Faux si le système ne le fait pas lui-même. */
export const printPages = (pages: object) => invoke<boolean>("imprimer", new TextEncoder().encode(JSON.stringify(pages)));
/** Imprime ce que montre la fenêtre. */
export const printWindow = () => invoke<void>("imprimer_fenetre");
export const showPdf = (path: string) => invoke<void>("ouvrir_pdf", { chemin: path });
