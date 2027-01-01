// Bulle des fichiers joints à une cellule, au survol.

import { ICONS } from "../commun/icons";
import type { Attachment } from "../fichiers";
import { changedOriginal } from "../originaux";
import type { Grid } from "./grille";

export interface JointCell {
  row: number;
  column: number;
  files: Attachment[];
}

interface Host {
  open: (file: Attachment) => void;
  save: (file: Attachment) => void;
  renew: (cell: JointCell, file: Attachment) => void;
  remove: (cell: JointCell, file: Attachment) => void;
}

/** Le temps d'aller de la cellule à la bulle. */
const LEAVE = 250;

export class JointTip {
  private cell: JointCell | null = null;
  private timer = 0;
  private readonly el = document.createElement("div");

  constructor(
    private readonly grid: Grid,
    private readonly host: Host,
  ) {
    this.el.className = "joint-tip";
    this.el.hidden = true;
    grid.scroller.parentElement!.append(this.el);
    this.el.addEventListener("mouseenter", () => clearTimeout(this.timer));
    this.el.addEventListener("mouseleave", () => this.hover(null));
    this.el.addEventListener("mousedown", (e) => e.preventDefault());
  }

  /** Cellule sous la souris, ou aucune. */
  hover(cell: JointCell | null) {
    clearTimeout(this.timer);
    if (cell && this.cell && cell.row === this.cell.row && cell.column === this.cell.column) return;
    this.timer = window.setTimeout(() => (cell ? this.show(cell) : this.hide()), LEAVE);
  }

  hide() {
    clearTimeout(this.timer);
    this.cell = null;
    this.el.hidden = true;
  }

  show(cell: JointCell) {
    clearTimeout(this.timer);
    this.cell = cell;
    const button = (className: string, content: string, title: string, action: () => void) => {
      const b = Object.assign(document.createElement("button"), { type: "button", className, title });
      if (className === "round") b.innerHTML = content;
      else b.textContent = content;
      if (className === "round") b.ariaLabel = title;
      b.addEventListener("click", () => {
        this.hide();
        action();
      });
      return b;
    };
    this.el.replaceChildren(
      ...cell.files.map((file) => {
        const line = Object.assign(document.createElement("div"), { className: "joint-line" });
        line.append(
          button("link-open", file.nom, "Consulter le fichier", () => this.host.open(file)),
          button("round", ICONS.download, "Enregistrer une copie…", () => this.host.save(file)),
          button("round", ICONS.close, "Retirer le fichier", () => this.host.remove(cell, file)),
        );
        if (changedOriginal(file.id)) {
          const notice = Object.assign(document.createElement("div"), { className: "joint-changed" });
          notice.append("L'original a été modifié", button("joint-renew", "Mettre à jour la copie…", "", () => this.host.renew(cell, file)));
          line.append(notice);
        }
        return line;
      }),
    );
    this.el.hidden = false;
    const box = this.grid.cellBox(cell.row, cell.column);
    const view = this.grid.scroller;
    const below = box.top + box.height;
    // La bulle d'un lien se place dessous : celle-ci passe alors au-dessus.
    const above = !!this.grid.linkAt(cell.row, cell.column) || below + this.el.offsetHeight > view.clientHeight;
    this.el.style.left = `${Math.max(4, Math.min(box.left, view.clientWidth - this.el.offsetWidth - 8))}px`;
    this.el.style.top = `${above ? Math.max(0, box.top - this.el.offsetHeight) : below}px`;
  }
}
