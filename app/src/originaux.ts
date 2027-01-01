// Fichiers joints dont l'original, sur cet ordinateur, a changé depuis.

import { changedOriginals, type Original } from "./fichiers";

let changed = new Map<string, Original>();

export const changedOriginal = (id: string) => changed.get(id);

/** Regarde de nouveau ces fichiers. Vrai si l'affichage doit changer. */
export async function checkOriginals(ids: string[]): Promise<boolean> {
  const list = ids.length ? await changedOriginals([...new Set(ids)]).catch(() => []) : [];
  const key = (map: Map<string, Original>) => [...map.keys()].sort().join();
  const before = key(changed);
  changed = new Map(list.map((o) => [o.id, o]));
  return key(changed) !== before;
}
