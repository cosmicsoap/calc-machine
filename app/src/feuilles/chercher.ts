// Barre « Rechercher et remplacer », au-dessus de la grille.

import { isBoard } from "../analyse";
import { isTable } from "../tables";
import { group } from "../groupe";
import type { Workbook } from "../moteur";
import { replaceIn, search, type Match, type Options } from "../recherche";
import { cellKey, type Grid } from "./grille";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

export class FindBar {
  private readonly bar = $("find-bar");
  private readonly input = $<HTMLInputElement>("find-input");
  private readonly by = $<HTMLInputElement>("replace-input");
  private readonly count = $("find-count");
  private matches: Match[] = [];
  private hidden = 0;
  private timer = 0;

  constructor(
    private readonly grid: Grid,
    private readonly book: () => Workbook,
    private readonly events: {
      /** Affiche une autre feuille du classeur. */
      show: (sheet: number) => void;
      /** Valide la saisie en cours. Faux si elle est refusée. */
      leave: () => boolean;
      /** Rend le clavier à la grille. */
      toGrid: () => void;
    },
  ) {
    this.input.addEventListener("input", () => {
      this.refresh();
      this.go(0);
    });
    for (const id of ["find-exact", "find-whole", "find-formulas", "find-all"]) {
      $(id).addEventListener("change", () => {
        this.refresh();
        this.go(0);
      });
    }
    this.bar.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        this.close();
      } else if (e.key === "Enter" && e.target instanceof HTMLInputElement && e.target.type === "text") {
        e.preventDefault();
        if (e.target === this.by) this.replace();
        else this.go(e.shiftKey ? -1 : 1);
      }
    });
    // Un clic sur un bouton laisse le clavier où il était.
    this.bar.addEventListener("mousedown", (e) => {
      if ((e.target as HTMLElement).closest("button")) e.preventDefault();
    });
    this.bar.addEventListener("click", (e) => {
      const action = (e.target as HTMLElement).closest<HTMLElement>("[data-find]")?.dataset.find;
      if (action === "prev") this.go(-1);
      else if (action === "next") this.go(1);
      else if (action === "replace") this.replace();
      else if (action === "replaceAll") this.replaceAll();
      else if (action === "close") this.close();
    });
  }

  get shown() {
    return !this.bar.hidden;
  }

  open() {
    this.bar.hidden = false;
    this.input.focus();
    this.input.select();
    this.refresh();
  }

  close() {
    this.bar.hidden = true;
    this.matches = [];
    this.mark();
    this.events.toGrid();
  }

  /** À appeler quand les cellules ou la feuille affichée changent. */
  update() {
    if (!this.shown) return;
    this.mark();
    clearTimeout(this.timer);
    this.timer = window.setTimeout(() => this.shown && this.refresh(), 150);
  }

  private get options(): Options {
    const on = (id: string) => $<HTMLInputElement>(id).checked;
    return { exact: on("find-exact"), whole: on("find-whole"), formulas: on("find-formulas") };
  }

  private refresh() {
    const book = this.book();
    const all = $<HTMLInputElement>("find-all").checked;
    const sheets = book.getWorksheetsProperties().flatMap((s, i) => (all ? (s.state === "visible" && !isTable(book, i) && !isBoard(book, i) ? [i] : []) : i === this.grid.sheet ? [i] : []));
    const result = search(book, sheets, this.input.value, this.options);
    this.matches = result.found;
    this.hidden = result.hidden;
    this.mark();
    this.showCount();
  }

  /** Surligne les résultats de la feuille affichée. */
  private mark() {
    const { sheet } = this.grid;
    this.grid.found = new Set(this.matches.filter((m) => m.sheet === sheet).map((m) => cellKey(m.row, m.column)));
    this.grid.draw();
  }

  private current() {
    const { row, column } = this.grid.cursor;
    return this.matches.findIndex((m) => m.sheet === this.grid.sheet && m.row === row && m.column === column);
  }

  private showCount(note = "") {
    const n = this.matches.length;
    const at = this.current();
    const parts = [!this.input.value ? "" : !n ? "Aucun résultat" : at >= 0 ? `${at + 1} sur ${n}` : `${n} résultat${n > 1 ? "s" : ""}`];
    if (this.hidden && this.input.value) parts.push(`${this.hidden} masqué${this.hidden > 1 ? "s" : ""}`);
    this.count.title = this.hidden ? "Résultats dans des lignes ou des colonnes masquées, laissés de côté" : "";
    this.count.textContent = note || parts.filter(Boolean).join(", ");
  }

  /** Résultat suivant (1), précédent (-1), ou à partir de la cellule active (0). */
  private go(by: -1 | 0 | 1) {
    if (!this.events.leave()) return;
    const n = this.matches.length;
    if (!n) return this.showCount();
    const { sheet } = this.grid;
    const { row, column } = this.grid.cursor;
    const order = (m: Match) => m.sheet - sheet || m.row - row || m.column - column;
    let at: number;
    if (by < 0) at = this.matches.filter((m) => order(m) < 0).length - 1;
    else at = this.matches.findIndex((m) => (by ? order(m) > 0 : order(m) >= 0));
    if (at < 0) at = by < 0 ? n - 1 : 0;
    const m = this.matches[at];
    if (m.sheet !== sheet) this.events.show(m.sheet);
    this.grid.select(m.row, m.column);
    this.mark();
    this.showCount();
  }

  private replace() {
    if (!this.events.leave()) return;
    const at = this.current();
    if (at < 0) return this.go(0);
    let done = false;
    this.grid.change(() => {
      done = replaceIn(this.book(), this.matches[at], this.input.value, this.by.value, this.options);
    }, () => done);
    this.refresh();
    this.go(1);
    if (!done) this.showCount("Cette cellule ne peut pas être remplacée");
  }

  private replaceAll() {
    if (!this.events.leave() || !this.input.value) return;
    this.refresh();
    const book = this.book();
    let done = 0;
    const total = this.matches.length;
    if (total) {
      this.grid.change(() => group(book, () => {
        for (const m of this.matches) if (replaceIn(book, m, this.input.value, this.by.value, this.options)) done++;
      }), () => done > 0);
    }
    this.refresh();
    const left = total - done;
    if (total) {
      // Clavier dans la grille : ⌘Z annule le remplacement, pas la recherche.
      this.events.toGrid();
      this.showCount(`${done} cellule${done > 1 ? "s" : ""} modifiée${done > 1 ? "s" : ""}${left ? `, ${left} laissée${left > 1 ? "s" : ""} (formules, listes ou format)` : ""}`);
    }
  }
}

