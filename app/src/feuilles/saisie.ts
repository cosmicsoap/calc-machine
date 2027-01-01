// Saisie dans une cellule et dans la barre de formule.
//
// Une zone de texte invisible, posée sur la cellule active, garde toujours le
// clavier : les accents (^ puis e) et les claviers chinois ou japonais
// fonctionnent dès la première touche. Elle devient visible quand on écrit.

import { closeParentheses, formulaRanges, parseRange, rangeName, typed, type Range, type Workbook } from "../moteur";
import { group } from "../groupe";
import { choices } from "../listes";
import { accepts, boxValue, expected } from "../regles";
import { ChoiceMenu } from "./choix";
import { fontOf, type Grid } from "./grille";

export class Editor {
  readonly cell: HTMLTextAreaElement;
  /** « type » : on vient d'écrire, les flèches valident. « edit » : elles
      déplacent le curseur dans le texte. */
  private mode: "ready" | "type" | "edit" = "ready";
  private row = 1;
  private column = 1;
  private original = "";
  /** Texte de la plage citée à la souris, remplacé tant qu'on la déplace. */
  private pointed: { start: number; end: number } | null = null;
  /** Colonne où revenir avec Entrée après une série de Tab. */
  private tabColumn: number | null = null;
  private readonly menu: ChoiceMenu;

  constructor(
    private readonly grid: Grid,
    private readonly bar: HTMLTextAreaElement,
    private readonly nameBox: HTMLInputElement,
    private readonly book: () => Workbook,
    /** Valeur refusée par une liste ou une règle, ou acceptée malgré elle. */
    private readonly refuse: (text: string, why?: string, kept?: boolean) => void,
  ) {
    this.cell = document.createElement("textarea");
    this.cell.className = "cell-editor";
    this.cell.setAttribute("aria-label", "Cellule");
    this.cell.spellcheck = false;
    this.cell.wrap = "off";
    grid.scroller.parentElement!.append(this.cell);
    this.menu = new ChoiceMenu(grid.scroller.parentElement!, (choice) => this.choose(choice.input));
    this.listen();
  }

  get editing() {
    return this.elsewhere?.shown ? this.elsewhere.editing : this.mode !== "ready";
  }

  focus() {
    if (this.elsewhere?.shown) return this.elsewhere.focus();
    if (this.editing && document.activeElement === this.bar) return;
    this.cell.focus({ preventScroll: true });
    if (!this.editing) this.arm();
  }

  /** Texte d'une espace sélectionnée : la première touche la remplace, et le
      navigateur accepte de copier. */
  private arm() {
    this.cell.value = " ";
    this.cell.select();
  }

  /** Vue affichée à la place de la grille : le clavier va chez elle. */
  elsewhere: { shown: boolean; editing: boolean; focus: () => void; commit: () => boolean } | null = null;

  /** Noms donnés à des cellules. */
  names: { of: (range: Range) => string | undefined; go: (text: string) => void } | null = null;

  /** Suit la cellule active : position, nom, barre de formule. */
  update() {
    if (this.editing) {
      this.place();
      return;
    }
    const { row, column } = this.grid.cursor;
    if (row !== this.row || column !== this.column) this.menu.close();
    this.row = row;
    this.column = column;
    const shown = this.shownRange();
    // Sans effacer ce qu'on y écrit.
    if (document.activeElement !== this.nameBox) this.nameBox.value = this.names?.of(shown) ?? rangeName(shown);
    this.bar.value = this.book().getCellContent(this.grid.sheet, row, column);
    this.place();
    if (document.activeElement === this.cell) this.arm();
  }

  /** Une cellule fusionnée seule porte le nom de sa première cellule. */
  private shownRange(): Range {
    const s = this.grid.selection;
    const m = this.grid.mergedAt(this.row, this.column);
    const alone = m && s.r1 === m.row && s.c1 === m.column && s.r2 === m.row + m.height - 1 && s.c2 === m.column + m.width - 1;
    return alone ? { r1: s.r1, c1: s.c1, r2: s.r1, c2: s.c1 } : s;
  }

  place() {
    const box = this.grid.cellBox(this.row, this.column);
    if (box.hidden) this.menu.close();
    this.menu.place(box, this.grid.scroller);
    const e = this.cell.style;
    const view = this.grid.scroller;
    e.left = `${Math.max(0, Math.min(box.left, view.clientWidth - 20))}px`;
    e.top = `${Math.max(0, Math.min(box.top, view.clientHeight - 20))}px`;
    this.cell.classList.toggle("open", this.editing && !box.hidden);
    if (!this.editing) {
      e.width = "1px";
      e.height = "1px";
      return;
    }
    const { style } = this.book().getCellStyle(this.grid.sheet, this.row, this.column);
    e.font = fontOf(style, this.grid.zoom);
    e.width = `${box.width + 1}px`;
    e.height = `${box.height + 1}px`;
    // Grandit avec le texte, sans sortir de la fenêtre.
    const room = view.clientWidth - box.left - 8;
    if (this.cell.scrollWidth > box.width) e.width = `${Math.max(box.width, Math.min(room, this.cell.scrollWidth + 12))}px`;
    if (this.cell.scrollHeight > box.height + 2) e.height = `${this.cell.scrollHeight + 2}px`;
  }

  /** Ouvre la cellule. `text` : remplace le contenu (sinon, on le modifie). */
  open(text?: string, inBar = false) {
    if (!this.editing && !this.grid.events.mayChange()) return this.grid.events.onSelect();
    if (!this.editing) {
      const { row, column } = this.grid.cursor;
      this.row = row;
      this.column = column;
      this.original = this.book().getCellContent(this.grid.sheet, row, column);
      this.mode = text === undefined ? "edit" : "type";
      const value = text ?? this.original;
      if (this.cell.value !== value) this.cell.value = value;
      if (this.bar.value !== value) this.bar.value = value;
      this.grid.reveal(row, column);
    }
    if (!inBar) {
      this.cell.focus({ preventScroll: true });
      if (text === undefined) this.cell.setSelectionRange(this.cell.value.length, this.cell.value.length);
    }
    this.changed();
  }

  /** Choix de la cellule, si elle a une liste déroulante. */
  private choices() {
    const list = this.grid.listAt(this.row, this.column);
    return list && !list.check && { list, all: choices(this.book(), list) };
  }

  /** Ouvre ou ferme le menu des choix de la cellule active. */
  toggleList() {
    if (this.menu.open) return this.menu.close();
    const found = this.choices();
    if (!found) {
      if (this.grid.hasFilter(this.row, this.column)) this.grid.openFilter(this.column);
      return;
    }
    this.focus();
    this.menu.show(found.all, this.book().getFormattedCellValue(this.grid.sheet, this.row, this.column));
    this.place();
  }

  private choose(input: string) {
    const { row, column } = this;
    this.close();
    this.grid.change(() => this.book().setUserInput(this.grid.sheet, row, column, input));
  }

  /** La saisie filtre les choix de la liste. */
  private suggest() {
    const found = this.cell.value.startsWith("=") ? undefined : this.choices();
    if (found) this.menu.filter(found.all, this.cell.value, found.list.strict);
    else this.menu.close();
  }

  private changed() {
    this.grid.references = formulaRanges(this.cell.value);
    this.grid.draw();
    this.place();
  }

  /** Valide la saisie. Renvoie faux si le moteur la refuse. */
  commit(): boolean {
    if (this.elsewhere?.shown) return this.elsewhere.commit();
    if (!this.editing) return true;
    let text = closeParentheses(this.cell.value);
    const { row, column, original } = this;
    const found = text && text !== original && !text.startsWith("=") ? this.choices() : undefined;
    if (found) {
      const typed = text.trim().toLowerCase();
      const same = found.all.find((c) => c.label.toLowerCase() === typed || c.input.toLowerCase() === typed);
      if (same) text = same.input;
      else if (found.list.strict) {
        this.cancel();
        this.refuse(text);
        return false;
      }
    }
    const check = found || text === original ? undefined : this.grid.listAt(row, column);
    let warning = "";
    if (check?.check?.kind === "case" && text && !text.startsWith("=")) {
      const value = boxValue(text);
      if (value === null) {
        this.cancel();
        this.refuse(text, "Cette cellule est une case à cocher : cliquez dessus, ou écrivez VRAI ou FAUX.");
        return false;
      }
      text = value;
    } else if (check?.check?.kind === "regle" && !accepts(check.check, text)) {
      warning = expected(check.check);
      if (check.strict) {
        this.cancel();
        this.refuse(text, warning);
        return false;
      }
    }
    this.close();
    if (text === original) return true;
    if (this.book().getCellStyle(this.grid.sheet, row, column).style.num_fmt !== "@") text = typed(text);
    let done = true;
    this.grid.change(() => {
      done = false;
      this.book().setUserInput(this.grid.sheet, row, column, text);
      done = true;
    });
    if (warning && done) this.refuse(text, warning, true);
    return done;
  }

  cancel() {
    if (!this.editing) return;
    this.close();
    this.update();
  }

  private close() {
    this.mode = "ready";
    this.menu.close();
    this.pointed = null;
    this.grid.references = [];
    this.cell.classList.remove("open");
    this.cell.focus({ preventScroll: true });
    this.arm();
    this.grid.draw();
  }

  /** Cite une plage cliquée dans la formule en cours. Faux si on n'écrit pas de
      formule à un endroit où une référence convient. */
  point(range: Range, done: boolean): boolean {
    if (!this.editing) return false;
    const field = document.activeElement === this.bar ? this.bar : this.cell;
    const value = field.value;
    const at = this.pointed ?? { start: field.selectionStart, end: field.selectionEnd };
    const before = value.slice(0, at.start).trimEnd();
    if (!value.startsWith("=") || (!this.pointed && !/[=(;:+\-*/^&<>{]$/.test(before))) {
      this.commit();
      return false;
    }
    const name = rangeName(range);
    this.cell.value = this.bar.value = value.slice(0, at.start) + name + value.slice(at.end);
    this.pointed = { start: at.start, end: at.start + name.length };
    field.setSelectionRange(this.pointed.end, this.pointed.end);
    this.changed();
    // Le clic suivant remplace encore la plage ; une touche la garde.
    void done;
    return true;
  }

  private listen() {
    this.cell.addEventListener("input", () => {
      this.pointed = null;
      if (!this.editing) this.open(this.cell.value);
      else {
        this.bar.value = this.cell.value;
        this.changed();
      }
      this.suggest();
      this.place();
    });
    this.bar.addEventListener("focus", () => {
      if (!this.editing) this.open(undefined, true);
      else this.mode = "edit";
    });
    this.bar.addEventListener("input", () => {
      this.pointed = null;
      this.cell.value = this.bar.value;
      this.suggest();
      this.changed();
    });
    for (const field of [this.cell, this.bar]) {
      field.addEventListener("keydown", (e) => this.keydown(e, field));
      field.addEventListener("mousedown", () => {
        if (this.editing) this.mode = "edit";
      });
    }
    this.nameBox.addEventListener("focus", () => this.nameBox.select());
    this.nameBox.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        this.focus();
        this.update();
      }
      if (e.key !== "Enter") return;
      e.preventDefault();
      const range = parseRange(this.nameBox.value);
      this.focus();
      if (range) this.grid.select(range.r1, range.c1, range);
      else {
        const text = this.nameBox.value;
        this.update();
        if (text.trim()) this.names?.go(text);
      }
    });
  }

  private keydown(e: KeyboardEvent, field: HTMLTextAreaElement) {
    // Touche qui compose un caractère : laissée au navigateur.
    if (e.isComposing || e.keyCode === 229) return;
    const stop = () => {
      e.preventDefault();
      e.stopPropagation();
    };
    if (e.altKey && e.key === "ArrowDown" && !this.editing) {
      stop();
      this.toggleList();
      return;
    }
    if (this.menu.open) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        stop();
        this.menu.move(e.key === "ArrowDown" ? 1 : -1);
        return;
      }
      if (e.key === "Escape") {
        stop();
        this.menu.close();
        return;
      }
      const choice = this.menu.current;
      if ((e.key === "Enter" || e.key === "Tab") && !e.altKey && choice) {
        // Le choix surligné devient la saisie, validée comme les autres.
        if (!this.editing) this.open(choice.input);
        this.cell.value = choice.input;
        this.menu.close();
      } else if (!this.editing && e.key.length > 1) this.menu.close();
    }
    if (e.key === "Enter" && e.altKey && this.editing) {
      stop();
      field.setRangeText("\n", field.selectionStart, field.selectionEnd, "end");
      field.dispatchEvent(new Event("input"));
      return;
    }
    if (e.key === "Enter" || e.key === "Tab") {
      stop();
      const from = this.grid.cursor.column;
      if (!this.commit()) return;
      if (e.key === "Tab") {
        this.tabColumn ??= from;
        this.grid.move(0, e.shiftKey ? -1 : 1);
      } else {
        const back = this.tabColumn;
        this.tabColumn = null;
        if (back !== null && !e.shiftKey) this.grid.select(this.grid.nextRow(this.grid.cursor.row), back);
        else this.grid.move(e.shiftKey ? -1 : 1, 0);
      }
      return;
    }
    if (e.key === "Escape") {
      if (this.editing) {
        stop();
        this.cancel();
      } else if (this.grid.copied) {
        stop();
        this.grid.copied = null;
        this.grid.draw();
      }
      return;
    }
    if (this.mode === "edit") {
      this.pointed = null;
      return;
    }
    if (this.mode === "type") {
      if (e.key.startsWith("Arrow") && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey) {
        stop();
        this.tabColumn = null;
        if (this.commit()) this.grid.key(e);
      }
      return;
    }
    if (e.key === " " && !e.metaKey && !e.ctrlKey && !e.altKey && this.grid.toggleBoxes()) stop();
    else if (e.key === "F2" && !e.shiftKey) {
      stop();
      this.open();
    } else if ((e.key === "Delete" || e.key === "Backspace") && !e.metaKey && !e.ctrlKey) {
      stop();
      this.clear();
    } else if (this.grid.key(e)) {
      this.tabColumn = null;
      stop();
    }
  }

  clear() {
    const s = this.grid.selection;
    const clear = () => this.book().rangeClearContents(this.grid.sheet, s.r1, s.c1, s.r2, s.c2);
    // Le lien part avec son texte, et son style avec lui.
    const links = this.grid.linksIn(s);
    this.grid.change(() => {
      if (!links.length) return clear();
      group(this.book(), () => {
        for (const { row, column } of links) this.book().deleteCellLink(this.grid.sheet, row, column);
        clear();
      });
    });
  }
}
