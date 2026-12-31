// Sauvegardes de sécurité : réglages et copies d'un classeur. Les copies sont
// faites à chaque enregistrement, voir crates/cm-fichier/src/sauvegardes.rs.

import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";

export interface Backup {
  /** AAAA-MM-JJ */
  jour: string;
  /** HH:MM, vide si elle n'est pas connue. */
  heure: string;
  /** Nom donné à la version, sinon vide. */
  nom: string;
  chemin: string;
  taille: number;
}

const OFF = "cm.backupsOff";
const FOLDER = "cm.backupsFolder";

const folder = () => localStorage.getItem(FOLDER) ?? "";
export const backupsOn = () => !localStorage.getItem(OFF);
export const customFolder = () => !!folder();

/** Dossier des copies, vide pour celui par défaut, `null` si on n'en fait pas. */
export const backupsFolder = () => (backupsOn() ? folder() : null);

export function setBackupsOn(on: boolean) {
  if (on) localStorage.removeItem(OFF);
  else localStorage.setItem(OFF, "1");
}

export const resetFolder = () => localStorage.removeItem(FOLDER);

export async function chooseFolder() {
  const path = await open({ directory: true, multiple: false });
  if (typeof path === "string") localStorage.setItem(FOLDER, path);
}

export const folderPath = () => invoke<string>("dossier_sauvegardes", { dossier: folder() });
export const showFolder = () => invoke<void>("montrer_sauvegardes", { dossier: folder() });
export const listBackups = (path: string) => invoke<Backup[]>("lister_sauvegardes", { dossier: folder(), chemin: path });

/** Garde une version sous un nom : `copy`, ou le classeur enregistré. */
export const nameVersion = (path: string, name: string, copy?: string) => invoke<void>("nommer_version", { dossier: folder(), chemin: path, copie: copy ?? null, nom: name });
export const dropVersion = (path: string, copy: string) => invoke<void>("oublier_version", { dossier: folder(), chemin: path, copie: copy });

/** « Aujourd'hui », « Hier », « Jeudi 17 décembre 2026 ». */
export function dayLabel(day: string, now = new Date()) {
  const [y, m, d] = day.split("-").map(Number);
  const date = new Date(y, m - 1, d);
  const days = Math.round((new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime() - date.getTime()) / 86_400_000);
  if (days === 0) return "Aujourd'hui";
  if (days === 1) return "Hier";
  const text = date.toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  return text[0].toUpperCase() + text.slice(1);
}

export const sizeLabel = (bytes: number) =>
  bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} Ko` : `${(bytes / 1024 / 1024).toFixed(1).replace(".", ",")} Mo`;
