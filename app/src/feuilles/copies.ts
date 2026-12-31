// Fenêtre Fichier > Sauvegardes de sécurité…

import type { Doc } from "../documents";
import * as backups from "../sauvegardes";

type Ask = (title: string, body: string | HTMLElement[], buttons: [string, string][]) => Promise<string>;

const text = (tag: string, content: string, className = "") =>
  Object.assign(document.createElement(tag), { textContent: content, className });

/** Montre les copies du classeur. Renvoie celle à ouvrir, ou `null`. */
export async function askBackup(ask: Ask, doc: Doc): Promise<{ path: string; label: string } | null> {
  for (;;) {
    const copies = doc.draft ? [] : await backups.listBackups(doc.path);
    const form = document.createElement("div");
    form.className = "list-form backups-form";

    const enabled = document.createElement("label");
    enabled.className = "inline";
    const box = Object.assign(document.createElement("input"), { type: "checkbox", id: "backups-on", checked: backups.backupsOn() });
    box.addEventListener("change", () => backups.setBackupsOn(box.checked));
    enabled.append(box, " Garder une copie par jour de chaque classeur");

    // Un bouton de la fenêtre la ferme et donne sa valeur.
    const button = (value: string, label: string) => {
      const b = document.createElement("button");
      b.value = value;
      b.textContent = label;
      b.className = "small";
      return b;
    };
    const list = document.createElement("ul");
    list.className = "backups-list";
    for (const [i, copy] of copies.entries()) {
      const item = document.createElement("li");
      item.append(
        text("span", backups.dayLabel(copy.jour), "backups-date"),
        text("span", backups.sizeLabel(copy.taille), "backups-size"),
        button(`copy ${i}`, "Ouvrir une copie"),
      );
      list.append(item);
    }
    if (!copies.length) {
      const why = doc.draft
        ? "Ce classeur n'a pas encore de nom : enregistrez-le pour qu'il soit sauvegardé."
        : "Pas encore de copie de ce classeur : la première se fait à la prochaine modification.";
      list.append(text("li", why, "backups-empty"));
    }

    const folder = document.createElement("p");
    folder.className = "backups-folder";
    folder.append("Dossier : ", text("span", await backups.folderPath()));
    const actions = document.createElement("div");
    actions.className = "backups-actions";
    actions.append(button("show", "Montrer le dossier"), button("choose", "Changer de dossier…"));
    if (backups.customFolder()) actions.append(button("reset", "Dossier habituel"));

    form.append(enabled, text("h3", `Copies de « ${doc.name} »`), list);
    if (doc.backupError) form.append(text("p", `La dernière copie n'a pas pu être faite : ${doc.backupError}`, "backups-error"));
    form.append(folder, actions);

    const answer = await ask("Sauvegardes de sécurité", [form], [["", "Fermer"]]);
    if (!answer) return null;
    if (answer === "show") {
      await backups.showFolder();
      return null;
    }
    if (answer === "choose") await backups.chooseFolder();
    if (answer === "reset") backups.resetFolder();
    if (answer.startsWith("copy ")) {
      const copy = copies[Number(answer.slice(5))];
      return { path: copy.chemin, label: backups.dayLabel(copy.jour).toLowerCase() };
    }
  }
}
