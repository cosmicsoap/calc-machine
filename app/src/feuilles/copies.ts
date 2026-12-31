// Fenêtre Fichier > Sauvegardes de sécurité… : les réglages. Les copies sont
// dans l'historique des versions.

import type { Doc } from "../documents";
import * as backups from "../sauvegardes";

type Ask = (title: string, body: string | HTMLElement[], buttons: [string, string][]) => Promise<string>;

const text = (tag: string, content: string, className = "") =>
  Object.assign(document.createElement(tag), { textContent: content, className });

/** Un bouton de la fenêtre la ferme et donne sa valeur. */
function button(value: string, label: string) {
  const b = document.createElement("button");
  b.value = value;
  b.textContent = label;
  b.className = "small";
  return b;
}

/** Renvoie « history » si on demande à voir les copies. */
export async function askBackups(ask: Ask, doc: Doc): Promise<string> {
  for (;;) {
    const form = document.createElement("div");
    form.className = "list-form backups-form";
    const enabled = document.createElement("label");
    enabled.className = "inline";
    const box = Object.assign(document.createElement("input"), { type: "checkbox", id: "backups-on", checked: backups.backupsOn() });
    box.addEventListener("change", () => backups.setBackupsOn(box.checked));
    enabled.append(box, " Garder des copies de chaque classeur");

    const folder = document.createElement("p");
    folder.className = "backups-folder";
    folder.append("Dossier : ", text("span", await backups.folderPath()));
    const actions = document.createElement("div");
    actions.className = "backups-actions";
    actions.append(button("show", "Montrer le dossier"), button("choose", "Changer de dossier…"));
    if (backups.customFolder()) actions.append(button("reset", "Dossier habituel"));
    form.append(enabled, text("p", "Celles des dernières heures, une par jour pendant deux semaines, puis une par mois pendant un an."));
    if (doc.backupError) form.append(text("p", `La dernière copie n'a pas pu être faite : ${doc.backupError}`, "backups-error"));
    form.append(folder, actions);

    const answer = await ask("Sauvegardes de sécurité", [form], [
      ["history", "Voir les versions"],
      ["", "Fermer"],
    ]);
    if (!answer || answer === "history") return answer;
    if (answer === "show") {
      await backups.showFolder();
      return "";
    }
    if (answer === "choose") await backups.chooseFolder();
    if (answer === "reset") backups.resetFolder();
  }
}
