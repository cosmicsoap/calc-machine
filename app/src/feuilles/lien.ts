// Bulle d'un lien, au survol de sa cellule, et fenêtre pour l'écrire.

import { ICONS } from "../commun/icons";
import { linkText, parseTarget, type CellLink, type Target } from "../liens";
import type { Workbook } from "../moteur";
import type { Grid } from "./grille";

interface Host {
  open: (link: CellLink) => void;
  edit: (link: CellLink) => void;
  remove: (link: CellLink) => void;
}

/** Le temps d'aller de la cellule à la bulle. */
const LEAVE = 250;

export class LinkTip {
  private link: CellLink | null = null;
  private timer = 0;
  private readonly el = document.createElement("div");

  constructor(
    private readonly grid: Grid,
    private readonly host: Host,
  ) {
    this.el.className = "link-tip";
    this.el.hidden = true;
    grid.scroller.parentElement!.append(this.el);
    this.el.addEventListener("mouseenter", () => clearTimeout(this.timer));
    this.el.addEventListener("mouseleave", () => this.hover(null));
    this.el.addEventListener("mousedown", (e) => e.preventDefault());
  }

  /** Lien sous la souris, ou aucun. */
  hover(link: CellLink | null) {
    clearTimeout(this.timer);
    if (link && this.link && link.row === this.link.row && link.column === this.link.column) return;
    this.timer = window.setTimeout(() => (link ? this.show(link) : this.hide()), LEAVE);
  }

  hide() {
    clearTimeout(this.timer);
    this.link = null;
    this.el.hidden = true;
  }

  private show(link: CellLink) {
    this.link = link;
    const button = (className: string, label: string, title: string, action: (link: CellLink) => void) => {
      const b = Object.assign(document.createElement("button"), { type: "button", className, title });
      if (className === "round") b.innerHTML = label;
      else b.textContent = label;
      b.ariaLabel = title;
      b.addEventListener("click", () => {
        this.hide();
        action(link);
      });
      return b;
    };
    this.el.replaceChildren(button("link-open", linkText(link), link.type === "External" ? "Ouvrir le lien" : "Aller à cet endroit", this.host.open));
    // Un lien écrit par une formule se modifie dans la formule.
    if (!link.dynamic) this.el.append(button("round", ICONS.pencil, "Modifier le lien", this.host.edit), button("round", ICONS.close, "Retirer le lien", this.host.remove));
    this.el.hidden = false;
    const box = this.grid.cellBox(link.row, link.column);
    const view = this.grid.scroller;
    const below = box.top + box.height;
    this.el.style.left = `${Math.max(4, Math.min(box.left, view.clientWidth - this.el.offsetWidth - 8))}px`;
    this.el.style.top = `${below + this.el.offsetHeight > view.clientHeight ? box.top - this.el.offsetHeight : below}px`;
  }
}

type Ask = (title: string, body: HTMLElement[], buttons: [string, string][]) => Promise<string>;

/** Demande le texte et l'adresse d'un lien. */
export async function askLink(ask: Ask, book: Workbook, sheet: number, text: string, link: CellLink | undefined): Promise<"remove" | { text: string; target: Target } | null> {
  const form = document.createElement("div");
  form.className = "list-form";
  form.innerHTML = `
    <label><span>Adresse</span><input type="text" id="link-target" placeholder="https://exemple.fr" autocomplete="off" spellcheck="false" /></label>
    <label><span>Texte affiché</span><input type="text" id="link-text" autocomplete="off" /></label>
    <p class="form-hint">L'adresse d'un site, une adresse de courriel, ou des cellules de ce classeur comme Feuille2!A1.</p>
    <p class="form-error" role="alert" hidden></p>`;
  const target = form.querySelector<HTMLInputElement>("#link-target")!;
  const label = form.querySelector<HTMLInputElement>("#link-text")!;
  const error = form.querySelector<HTMLElement>(".form-error")!;
  target.value = link ? linkText(link) : "";
  label.value = text;
  for (;;) {
    const answer = ask(link ? "Modifier le lien" : "Ajouter un lien", [form], [["", "Annuler"], ...(link ? [["remove", "Retirer le lien"] as [string, string]] : []), ["ok", link ? "Modifier" : "Ajouter"]]);
    target.focus();
    const chosen = await answer;
    if (chosen === "remove") return "remove";
    if (chosen !== "ok") return null;
    const found = parseTarget(book, sheet, target.value);
    if (found) return { text: label.value.trim(), target: found };
    error.hidden = false;
    error.textContent = target.value.trim() ? `« ${target.value.trim()} » n'est ni une adresse, ni des cellules de ce classeur.` : "Écrivez une adresse.";
  }
}
