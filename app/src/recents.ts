// Derniers fichiers ouverts ou enregistrés, pour le menu Fichier.

const KEY = "cm.recents";
const MAX = 10;

export function recentFiles(): string[] {
  try {
    const list: unknown = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(list) ? list.filter((p): p is string => typeof p === "string").slice(0, MAX) : [];
  } catch {
    return [];
  }
}

function write(list: string[]) {
  try {
    localStorage.setItem(KEY, JSON.stringify(list.slice(0, MAX)));
  } catch {
    /* non bloquant */
  }
}

export const addRecent = (path: string) => write([path, ...recentFiles().filter((p) => p !== path)]);
export const forgetRecent = (path: string) => write(recentFiles().filter((p) => p !== path));
export const renameRecent = (from: string, to: string) => write(recentFiles().filter((p) => p !== to).map((p) => (p === from ? to : p)));
export const clearRecents = () => write([]);

/** Nom avec son extension, qui distingue un classeur de son export, et dossier. */
export function splitPath(path: string) {
  const at = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  return { name: path.slice(at + 1), folder: path.slice(0, at) || path.slice(0, at + 1) };
}
