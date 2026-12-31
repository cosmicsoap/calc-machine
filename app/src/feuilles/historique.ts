// Fenêtre Fichier > Historique des versions…

import { compareBooks } from "../comparer";
import type { Doc } from "../documents";
import * as files from "../fichiers";
import { readWorkbook } from "../moteur";
import * as backups from "../sauvegardes";

type Ask = (title: string, body: string | HTMLElement[], buttons: [string, string][]) => Promise<string>;

export type HistoryChoice = { action: "open" | "restore"; path: string; label: string } | { action: "settings" };

const text = (tag: string, content: string, className = "") =>
  Object.assign(document.createElement(tag), { textContent: content, className });

const hour = ({ heure }: backups.Backup) => heure.replace(":", " h ");
const label = (copy: backups.Backup) => copy.nom || [backups.dayLabel(copy.jour).toLowerCase(), hour(copy)].filter(Boolean).join(" à ");

/** Montre les versions du classeur et ce qui a changé depuis chacune. */
export async function askHistory(ask: Ask, doc: Doc): Promise<HistoryChoice | null> {
  let copies = doc.draft ? [] : await backups.listBackups(doc.path);
  let chosen: backups.Backup | null = null;
  const form = document.createElement("div");
  form.className = "list-form history-form";
  form.innerHTML = `
    <div class="history-name">
      <input type="text" id="history-name" maxlength="120" autocomplete="off" placeholder="Nom, par exemple « Avant les travaux »" aria-label="Nom de la version" />
      <button type="button" class="small" id="history-keep">Garder la version actuelle</button>
    </div>
    <div class="history-panes">
      <ul class="history-list" role="listbox" aria-label="Versions"></ul>
      <div class="history-detail" aria-live="polite"></div>
    </div>`;
  const list = form.querySelector<HTMLElement>(".history-list")!;
  const detail = form.querySelector<HTMLElement>(".history-detail")!;
  const name = form.querySelector<HTMLInputElement>("#history-name")!;
  const keep = form.querySelector<HTMLButtonElement>("#history-keep")!;
  if (doc.draft) form.querySelector<HTMLElement>(".history-name")!.hidden = true;

  /** Boutons de la fenêtre qui ne valent que pour une version choisie. */
  const enable = () => {
    for (const b of document.querySelectorAll<HTMLButtonElement>('#message-buttons [value="open"], #message-buttons [value="restore"]')) b.disabled = !chosen;
  };
  const fail = (error: unknown) => detail.replaceChildren(text("p", String(error instanceof Error ? error.message : error), "backups-error"));

  const act = (title: string, action: () => Promise<void>) => {
    const button = Object.assign(text("button", title, "small") as HTMLButtonElement, { type: "button" });
    button.addEventListener("click", () => void action().then(refresh).catch(fail));
    return button;
  };

  async function show(copy: backups.Backup) {
    chosen = copy;
    enable();
    for (const item of list.querySelectorAll<HTMLElement>("[role=option]")) {
      item.setAttribute("aria-selected", String(item.dataset.path === copy.chemin));
      item.tabIndex = item.dataset.path === copy.chemin ? 0 : -1;
    }
    detail.replaceChildren(text("p", "Lecture de cette version…", "tv-hint"));
    try {
      const old = readWorkbook((await files.read(copy.chemin)).bytes);
      const changes = compareBooks(old, doc.workbook);
      old.free();
      // Une autre version a été choisie entre-temps.
      if (chosen !== copy) return;
      const parts: HTMLElement[] = [text("h3", changes.length ? "Changé depuis cette version" : "Aucune différence dans les cellules")];
      for (const { sheet, lines, more } of changes) {
        const items = document.createElement("ul");
        items.append(...lines.map((line) => text("li", line)));
        if (more) items.append(text("li", `et ${more} autre${more > 1 ? "s" : ""} changement${more > 1 ? "s" : ""}`, "tv-hint"));
        parts.push(text("h4", sheet), items);
      }
      if (copy.nom) {
        parts.push(
          act("Supprimer cette version", async () => {
            await backups.dropVersion(doc.path, copy.chemin);
            chosen = null;
          }),
        );
      }
      detail.replaceChildren(...parts);
    } catch (error) {
      if (chosen === copy) fail(error);
    }
  }

  async function refresh() {
    if (!doc.draft) copies = await backups.listBackups(doc.path);
    list.replaceChildren();
    let day = "";
    for (const copy of copies) {
      if (copy.jour !== day) list.append(Object.assign(text("li", backups.dayLabel(copy.jour), "history-day"), { role: "presentation" }));
      day = copy.jour;
      const item = text("li", "", copy.nom ? "named" : "");
      item.role = "option";
      item.dataset.path = copy.chemin;
      item.append(text("span", copy.nom || hour(copy) || "Copie du jour"), text("span", copy.nom ? hour(copy) : backups.sizeLabel(copy.taille), "backups-size"));
      item.addEventListener("click", () => void show(copy));
      item.addEventListener("keydown", (e) => {
        if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
        e.preventDefault();
        const next = copies[copies.indexOf(copy) + (e.key === "ArrowDown" ? 1 : -1)];
        if (!next) return;
        void show(next);
        list.querySelector<HTMLElement>('[aria-selected="true"]')?.focus();
      });
      list.append(item);
    }
    const again = copies.find((c) => c.chemin === chosen?.chemin) ?? copies[0];
    if (again) return show(again);
    chosen = null;
    enable();
    list.replaceChildren();
    detail.replaceChildren(
      text(
        "p",
        doc.draft
          ? "Ce classeur n'a pas encore de nom : enregistrez-le pour que ses versions soient gardées."
          : backups.backupsOn()
            ? "Pas encore de version : la première se garde à la prochaine modification."
            : "Les sauvegardes sont arrêtées : seules les versions à qui vous donnez un nom sont gardées.",
        "backups-empty",
      ),
    );
  }

  const save = () => {
    const now = new Date().toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric" });
    void backups
      .nameVersion(doc.path, name.value.trim() || `Version du ${now}`)
      .then(() => ((name.value = ""), (chosen = null), refresh()))
      .catch(fail);
  };
  keep.addEventListener("click", save);
  name.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" || e.isComposing) return;
    // Entrée garde la version, au lieu de valider la fenêtre.
    e.preventDefault();
    e.stopPropagation();
    save();
  });

  const answer = ask(`Versions de « ${doc.name} »`, [form], [
    ["settings", "Réglages"],
    ["", "Fermer"],
    ["open", "Ouvrir une copie"],
    ["restore", "Revenir à cette version"],
  ]);
  enable();
  await refresh().catch(fail);
  const action = await answer;
  // Une fenêtre refermée ne doit pas laisser de bouton inactif.
  if (action === "settings") return { action };
  const picked = chosen as backups.Backup | null;
  return picked && (action === "open" || action === "restore") ? { action, path: picked.chemin, label: label(picked) } : null;
}
