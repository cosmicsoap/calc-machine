// Lecture et écriture des fichiers, par les commandes Rust (src-tauri).

import { invoke } from "@tauri-apps/api/core";
import { open, save } from "@tauri-apps/plugin-dialog";

import { timeZone } from "./moteur";

const CALC = { name: "Classeur Calc machine", extensions: ["calc"] };
const EXCEL = { name: "Classeur Excel", extensions: ["xlsx"] };

export const baseName = (path: string) => (path.split(/[\\/]/).pop() ?? path).replace(/\.[^.]+$/, "");

export async function read(path: string) {
  const data = await invoke<ArrayBuffer>("ouvrir", { chemin: path, fuseau: timeZone() });
  const length = new DataView(data).getUint32(0, true);
  const head = JSON.parse(new TextDecoder().decode(new Uint8Array(data, 4, length)));
  return {
    imported: head.importe as boolean,
    lost: head.pertes as string[],
    bytes: new Uint8Array(data, 4 + length),
  };
}

export const write = (path: string, bytes: Uint8Array) =>
  invoke<void>("enregistrer", bytes, { headers: { chemin: encodeURIComponent(path) } });

export const newDraft = () => invoke<string>("nouveau_brouillon");
export const dropDraft = (path: string) => invoke<void>("retirer_brouillon", { chemin: path });
export const exists = (path: string) => invoke<boolean>("fichier_present", { chemin: path });

export const askOpen = () =>
  open({
    multiple: false,
    filters: [{ name: "Classeurs", extensions: ["calc", "xlsx", "xlsm"] }],
  });

const withExtension = (path: string | null, extension: string) =>
  path && !path.toLowerCase().endsWith(`.${extension}`) ? `${path}.${extension}` : path;

export const askSave = async (name: string) =>
  withExtension(await save({ defaultPath: `${name}.calc`, filters: [CALC] }), "calc");

export const askExport = async (name: string) =>
  withExtension(await save({ defaultPath: `${name}.xlsx`, filters: [EXCEL] }), "xlsx");
