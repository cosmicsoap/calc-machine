// Mise à jour automatique depuis les versions publiées sur GitHub.
//
// Vérification au lancement, sans message en cas d'échec ou d'absence de
// connexion, et à la demande (Aide > Rechercher des mises à jour…). Après
// accord : enregistrement, téléchargement, vérification de la signature,
// installation, redémarrage.

import { relaunch } from "@tauri-apps/plugin-process";
import { check } from "@tauri-apps/plugin-updater";

let running = false;

export async function checkForUpdates(options: {
  /** Vrai si la recherche est lancée depuis le menu. */
  manual: boolean;
  ask: (title: string, text: string, buttons: [string, string][]) => Promise<string>;
  /** Enregistre tous les classeurs. Faux : l'installation est abandonnée. */
  save: () => Promise<boolean>;
  /** Avancement, affiché à côté du nom du classeur ; vide à la fin. */
  status: (text: string) => void;
}) {
  if (running) return;
  running = true;
  const { manual, ask, save, status } = options;
  let accepted = false;
  try {
    const update = await check();
    if (!update) {
      if (manual) await ask("Calc machine est à jour", "Vous avez la dernière version.", [["", "OK"]]);
      return;
    }
    const answer = await ask(
      "Une nouvelle version est disponible",
      `La version ${update.version} de Calc machine peut être installée maintenant. Vos classeurs seront enregistrés et l'application redémarrera.`,
      [
        ["", "Plus tard"],
        ["install", "Installer"],
      ],
    );
    if (answer !== "install") return;
    accepted = true;
    let total = 0;
    let received = 0;
    await update.download((event) => {
      if (event.event === "Started") total = event.data.contentLength ?? 0;
      else if (event.event === "Progress") {
        received += event.data.chunkLength;
        status(`Téléchargement de la mise à jour…${total ? ` ${Math.round((received / total) * 100)} %` : ""}`);
      }
    });
    // Après le téléchargement : on a pu continuer à écrire pendant ce temps.
    if (!(await save())) return;
    status("Installation de la mise à jour…");
    await update.install();
    await relaunch();
  } catch (error) {
    // Au lancement, une recherche qui échoue reste silencieuse.
    if (manual || accepted) {
      await ask("Mise à jour impossible", `La mise à jour n'a pas pu être ${accepted ? "installée" : "recherchée"} : ${String(error)}`, [["", "OK"]]);
    } else console.warn("Mise à jour :", error);
  } finally {
    status("");
    running = false;
  }
}
