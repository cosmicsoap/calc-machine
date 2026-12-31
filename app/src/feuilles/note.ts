// Bulle d'une note, au survol de sa cellule, et fenêtre pour l'écrire.

import { MAX_NOTE } from "../notes";
import type { Grid } from "./grille";

const DELAY = 250;

export class NoteTip {
  private key = "";
  private timer = 0;
  private readonly el = document.createElement("div");

  constructor(private readonly grid: Grid) {
    this.el.className = "note-tip";
    this.el.hidden = true;
    grid.scroller.parentElement!.append(this.el);
  }

  /** Note sous la souris, ou aucune. */
  hover(note: { row: number; column: number; text: string } | null) {
    const key = note ? `${note.row},${note.column}` : "";
    if (key === this.key) return;
    this.hide();
    this.key = key;
    if (note) this.timer = window.setTimeout(() => this.show(note), DELAY);
  }

  hide() {
    clearTimeout(this.timer);
    this.key = "";
    this.el.hidden = true;
  }

  private show({ row, column, text }: { row: number; column: number; text: string }) {
    this.el.textContent = text;
    this.el.hidden = false;
    const box = this.grid.cellBox(row, column);
    const view = this.grid.scroller;
    const right = box.left + box.width + 6;
    // À droite de la cellule, ou à gauche s'il n'y a pas la place.
    const left = right + this.el.offsetWidth > view.clientWidth ? box.left - this.el.offsetWidth - 6 : right;
    this.el.style.left = `${Math.max(4, left)}px`;
    this.el.style.top = `${Math.max(4, Math.min(box.top, view.clientHeight - this.el.offsetHeight - 8))}px`;
  }
}

type Ask = (title: string, body: HTMLElement[], buttons: [string, string][]) => Promise<string>;

/** Demande le texte d'une note. Texte vide : la retirer ; null : ne rien changer. */
export async function askNote(ask: Ask, cell: string, text: string): Promise<string | null> {
  const form = document.createElement("div");
  form.className = "list-form";
  form.innerHTML = `<label><span>Note</span><textarea id="note-text" maxlength="${MAX_NOTE}"></textarea></label>`;
  const field = form.querySelector("textarea")!;
  field.value = text;
  const answer = ask(`Note en ${cell}`, [form], [["", "Annuler"], ...(text ? [["remove", "Retirer la note"] as [string, string]] : []), ["ok", text ? "Modifier" : "Ajouter"]]);
  field.focus();
  field.setSelectionRange(text.length, text.length);
  const chosen = await answer;
  return chosen === "ok" ? field.value.trim() : chosen === "remove" ? "" : null;
}
