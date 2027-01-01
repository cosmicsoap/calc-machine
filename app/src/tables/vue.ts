// Affichage d'une table à la place de la grille : ses vues, ses lignes et la
// fiche d'une ligne. Seules les lignes visibles sont dans la page.

import { ICONS } from "../commun/icons";
import { SEP, popup, type MenuItem } from "../commun/menus";
import { parseRows, type Workbook } from "../moteur";
import {
  addColumn,
  attachFiles,
  splitChoices,
  type Attachment,
  addView,
  cellText,
  change,
  changeView,
  columnById,
  columnTotal,
  deleteColumn,
  deleteRows,
  formulaProblem,
  isChecked,
  isLink,
  linkedRows,
  linksTo,
  moveColumn,
  readTable,
  renewFile,
  readTables,
  rowTitle,
  setCells,
  setColumnWidth,
  updateColumn,
  viewRows,
  type Change,
  type Column,
  type Table,
  type View,
} from "../tables";
import { askColumn, askFilters, askName, askSorts, filterText, type Ask } from "./fenetres";
import { drawMonth } from "./calendrier";
import { changedOriginal, checkOriginals } from "../originaux";
import { drawForm } from "./formulaire";
import { askImport } from "./import";
import { CellField, element, newSink, renderValue, type EditResult } from "./saisie";

const ROW = 34;
const HEAD = 36;
const GUTTER = 52;
const MORE = 44;
/** Fiches montrées avant « Montrer plus ». */
const CARDS = 200;

type Line = { kind: "row"; row: number } | { kind: "group"; label: string; rows: number[] } | { kind: "new" };

interface Host {
  book: () => Workbook;
  /** Modifie le classeur, et affiche l'erreur s'il y en a une. */
  change: (action: () => void) => void;
  mayChange: () => boolean;
  /** Affiche une autre feuille. */
  show: (sheet: number) => void;
  ask: Ask;
  files: {
    /** Demande des fichiers à joindre. Vide si on renonce. */
    join: () => Promise<Attachment[]>;
    open: (file: Attachment) => void;
    save: (file: Attachment) => void;
    /** Propose de recopier l'original. `null` si rien n'est à changer. */
    renew: (file: Attachment) => Promise<string | null>;
  };
  /** Demande un fichier et le lit. `null` si on renonce. */
  openSource: () => Promise<{ book: Workbook; name: string } | null>;
}

interface Point {
  line: number;
  column: number;
}

export class TableView {
  private table: Table | null = null;
  private readonly views = new Map<number, number>();
  private lines: Line[] = [];
  private cursor: Point = { line: 0, column: 0 };
  private anchor: Point = { line: 0, column: 0 };
  private readonly folded = new Set<string>();
  /** Lignes modifiées à l'instant : elles restent en vue même si le filtre les
      écarterait. */
  private readonly fresh = new Set<number>();
  private field: { edit: CellField; row: number | null; column: Column } | null = null;
  private sink = newSink();
  private card: number | null = null;
  private cards = CARDS;
  /** Mois montré par le calendrier, et jours dépliés. */
  private month: Date | null = null;
  private readonly unfolded = new Set<string>();
  private drawn = "";

  private readonly bar = element("div", "tv-bar");
  private readonly tabs = element("div", "tv-tabs");
  private readonly tools = element("div", "tv-tools");
  private readonly search = element("input", "tv-search");
  private readonly body = element("div", "tv-body");
  private readonly scroller = element("div", "tv-scroll");
  private readonly canvas = element("div", "tv-canvas");
  private readonly head = element("div", "tv-head");
  private readonly rows = element("div", "tv-rows");
  private readonly gallery = element("div", "tv-gallery");
  private readonly calendar = element("div", "cal");
  private readonly form = element("div", "form-view");
  private readonly side = element("aside", "tv-card");
  private readonly foot = element("div", "tv-foot");

  constructor(
    private readonly root: HTMLElement,
    private readonly host: Host,
  ) {
    this.search.type = "search";
    this.search.placeholder = "Rechercher";
    this.search.ariaLabel = "Rechercher dans la table";
    this.search.addEventListener("input", () => {
      this.fresh.clear();
      this.reload();
    });
    this.search.addEventListener("keydown", (e) => {
      if (e.key !== "Escape" && e.key !== "Enter") return;
      e.preventDefault();
      if (e.key === "Escape" && this.search.value) {
        this.search.value = "";
        this.reload();
      }
      this.focus();
    });
    this.tabs.role = "tablist";
    this.bar.append(this.tabs, this.tools, this.search);
    this.canvas.append(this.head, this.rows);
    this.renewSink();
    this.scroller.append(this.canvas);
    this.body.append(this.scroller, this.gallery, this.calendar, this.form, this.side);
    this.root.append(this.bar, this.body, this.foot);
    this.scroller.addEventListener("scroll", () => this.draw());
    new ResizeObserver(() => this.draw()).observe(this.scroller);
    this.scroller.addEventListener("keydown", (e) => this.key(e));
    this.scroller.addEventListener("mousedown", (e) => this.press(e));
    this.scroller.addEventListener("contextmenu", (e) => this.menu(e));
    for (const type of ["copy", "cut"] as const) {
      document.addEventListener(type, (e) => {
        if (!this.ready) return;
        e.preventDefault();
        e.clipboardData?.setData("text/plain", this.copy());
        if (type === "cut") this.clear();
      });
    }
    document.addEventListener("paste", (e) => {
      if (!this.ready) return;
      e.preventDefault();
      this.paste(e.clipboardData?.getData("text/plain") ?? "");
    });
  }

  get shown() {
    return !!this.table;
  }

  private get book() {
    return this.host.book();
  }

  private get view(): View {
    const { views, id } = this.table!;
    return views.find((v) => v.id === this.views.get(id)) ?? views[0];
  }

  private get columns(): Column[] {
    const { hidden } = this.view;
    return this.table!.columns.filter((c) => !hidden.includes(c.id));
  }

  /** Affiche la feuille choisie si c'est une table. */
  show() {
    const sheet = this.book.getSelectedSheet();
    const before = this.table;
    this.close();
    this.table = readTable(this.book, sheet);
    this.root.hidden = !this.table;
    document.body.classList.toggle("table-on", !!this.table);
    if (!this.table) return;
    if (before?.sheet !== sheet || before.id !== this.table.id) {
      this.cursor = this.anchor = { line: 0, column: 0 };
      this.search.value = "";
      this.fresh.clear();
      this.card = null;
      this.month = null;
      this.scroller.scrollTo(0, 0);
      void this.recheck();
    }
    this.reload();
  }

  /** Relit la table et redessine tout, en gardant la ligne choisie. */
  private reload(row?: number) {
    if (!this.table) return;
    const kept = row ?? this.rowAt(this.cursor.line);
    const moved = this.anchor.line - this.cursor.line;
    this.table = readTable(this.book, this.table.sheet)!;
    const groups = viewRows(this.book, this.table, this.view, this.search.value);
    this.lines = [];
    for (const { label, rows } of groups) {
      if (label !== null) this.lines.push({ kind: "group", label, rows });
      if (label === null || !this.folded.has(this.foldKey(label))) for (const r of rows) this.lines.push({ kind: "row", row: r });
    }
    const seen = new Set(groups.flatMap((g) => g.rows));
    for (const r of this.fresh) if (!seen.has(r) && r <= this.table.rows + 1) this.lines.push({ kind: "row", row: r });
    this.lines.push({ kind: "new" });
    const at = kept ? this.lines.findIndex((l) => l.kind === "row" && l.row === kept) : -1;
    if (at >= 0) this.cursor = { ...this.cursor, line: at };
    this.cursor = this.inside(this.cursor);
    this.anchor = at >= 0 ? this.inside({ line: at + moved, column: this.anchor.column }) : this.cursor;
    if (this.card !== null && this.card > this.table.rows + 1) this.card = null;
    const gallery = this.view.kind === "fiches";
    const calendar = this.view.kind === "calendrier" && !!this.dateColumn;
    const form = this.view.kind === "formulaire";
    this.scroller.hidden = gallery || calendar || form;
    this.form.hidden = !form;
    if (form) this.card = null;
    this.gallery.hidden = !gallery;
    this.calendar.hidden = !calendar;
    this.drawBar();
    this.drawHead();
    this.drawn = "";
    this.draw();
    if (gallery) this.drawGallery();
    if (calendar) this.drawCalendar();
    if (form) this.drawForm();
    this.drawCard();
    this.drawFoot(seen.size);
  }

  private foldKey = (label: string) => `${this.table!.id}/${this.view.id}/${label}`;

  private inside = ({ line, column }: Point): Point => ({
    line: Math.max(0, Math.min(line, this.lines.length - 1)),
    column: Math.max(0, Math.min(column, this.columns.length - 1)),
  });

  private rowAt(line: number): number | null {
    const l = this.lines[line];
    return l?.kind === "row" ? l.row : null;
  }

  /** Modification annulable, puis nouvel affichage. */
  private change(action: () => void, row?: number) {
    this.host.change(() => change(this.book, action));
    this.reload(row);
  }

  private changeView(settings: Partial<View>) {
    this.fresh.clear();
    this.change(() => changeView(this.book, this.table!.sheet, this.view.id, settings));
  }

  // --- Clavier et saisie --------------------------------------------------------------

  focus() {
    if (this.field) this.field.edit.focus();
    else if (this.view.kind === "fiches") this.gallery.focus({ preventScroll: true });
    else if (!this.form.hidden) this.form.querySelector<HTMLElement>("input, select")?.focus({ preventScroll: true });
    else if (!this.calendar.hidden) this.calendar.focus({ preventScroll: true });
    else {
      // Une espace sélectionnée : la première touche la remplace, et le
      // navigateur accepte de copier.
      this.sink.input.focus({ preventScroll: true });
      this.sink.input.value = " ";
      this.sink.input.select();
    }
  }

  /** La grille de la table a le clavier, sans saisie en cours. */
  private get ready() {
    return !this.field && document.activeElement === this.sink.input;
  }

  private renewSink() {
    this.sink.root.remove();
    this.sink = newSink();
    const { input } = this.sink;
    const start = () => {
      if (!this.field) this.edit(undefined, true);
      if (!this.field) this.focus();
    };
    input.addEventListener("compositionstart", start);
    input.addEventListener("input", start, { once: true });
    this.canvas.append(this.sink.root);
    this.placeSink();
  }

  private placeSink() {
    Object.assign(this.sink.root.style, {
      left: `${this.table ? this.left(this.cursor.column) : 0}px`,
      top: `${HEAD + this.cursor.line * ROW}px`,
      width: `${Math.max(this.table ? (this.columns[this.cursor.column]?.width ?? 0) : 0, 120)}px`,
      height: `${ROW}px`,
    });
  }

  focusSearch() {
    this.search.focus();
    this.search.select();
  }

  get editing() {
    return !!this.field;
  }

  /** Valide la saisie en cours. */
  commit(): boolean {
    if (this.field) this.finish(this.field.edit.result());
    return true;
  }

  /** Ferme la saisie sans la valider. */
  private close() {
    const root = this.field?.edit.root;
    this.field = null;
    if (root === this.sink.root) this.renewSink();
    else root?.remove();
  }

  private finish(result: EditResult | null, move?: "down" | "up" | "left" | "right") {
    if (!this.field) return;
    const { column, edit } = this.field;
    const inCard = this.side.contains(edit.root);
    const row = this.field.row ?? this.table!.rows + 2;
    const focused = edit.root.contains(document.activeElement);
    this.close();
    if (result) {
      this.fresh.add(row);
      this.change(() => setCells(this.book, this.table!.sheet, [{ row, column: column.id, ...result }]), inCard ? undefined : row);
    } else if (inCard) this.drawCard();
    if (inCard) {
      if (!focused) return;
      const next = this.side.querySelectorAll<HTMLElement>(".tv-value[tabindex]");
      const at = [...next].findIndex((el) => el.dataset.column === String(column.id));
      next[at + (move === "right" || move === "down" ? 1 : move === "left" || move === "up" ? -1 : 0)]?.focus();
      return;
    }
    if (move) this.move(move === "down" ? 1 : move === "up" ? -1 : 0, move === "right" ? 1 : move === "left" ? -1 : 0);
    if (focused) this.focus();
  }

  /** Ouvre la cellule active. `typed` : la frappe a commencé dans le champ caché. */
  private edit(text?: string, typed = false) {
    const column = this.columns[this.cursor.column];
    const line = this.lines[this.cursor.line];
    if (!column || !line || line.kind === "group" || !this.host.mayChange()) return;
    if (column.formula) return void (typed || this.editColumn(column));
    const row = line.kind === "row" ? line.row : null;
    if (column.type === "case") return typed ? undefined : this.toggle();
    if (column.type === "fichiers") {
      if (typed) return;
      this.reveal();
      this.draw();
      return this.fileMenu(column, row, this.rows.querySelector<HTMLElement>(".tv-cell.active") ?? this.scroller);
    }
    this.close();
    this.anchor = this.cursor;
    this.reveal();
    const edit = new CellField(this.book, this.table!, column, row, { done: (r, move) => this.finish(r, move) }, text, typed ? this.sink : undefined);
    this.placeSink();
    if (!typed) {
      edit.root.style.cssText = this.sink.root.style.cssText;
      this.canvas.append(edit.root);
    }
    this.field = { edit, row, column };
    edit.focus();
    edit.input.addEventListener("blur", () => setTimeout(() => this.field?.edit === edit && document.activeElement !== edit.input && document.hasFocus() && this.commit()));
  }

  /** Case où déposer des fichiers à cet endroit de l'écran. Avec une seule
      colonne de fichiers, toute la ligne y mène. */
  fileTarget(x: number, y: number): { column: number; row: number; box: DOMRect } | null {
    const under = document.elementFromPoint(x, y);
    if (!this.table || !under || !this.root.contains(under)) return null;
    const accepts = (c?: Column) => c?.type === "fichiers" && !c.formula;
    const pick = (all: Column[], here?: Column) => {
      if (accepts(here)) return here;
      const some = all.filter(accepts);
      return some.length === 1 ? some[0] : undefined;
    };
    if (this.side.contains(under)) {
      const id = under.closest(".tv-line")?.querySelector<HTMLElement>("[data-column]")?.dataset.column;
      const column = pick(this.table.columns, this.table.columns.find((c) => String(c.id) === id));
      const value = column && this.side.querySelector(`.tv-value[data-column="${column.id}"]`);
      return value && this.card !== null ? { column: column.id, row: this.card, box: value.getBoundingClientRect() } : null;
    }
    if (!this.canvas.contains(under) || under.closest(".tv-head")) return null;
    const at = this.hit({ clientX: x, clientY: y });
    if (!at || this.lines[at.line].kind === "group") return null;
    const column = pick(this.columns, this.columns[at.column]);
    if (!column) return null;
    const box = this.canvas.getBoundingClientRect();
    const left = this.columns.slice(0, this.columns.indexOf(column)).reduce((sum, c) => sum + c.width, GUTTER);
    return {
      column: column.id,
      row: this.rowAt(at.line) ?? this.table.rows + 2,
      box: new DOMRect(box.left + left, box.top + HEAD + at.line * ROW, column.width, ROW),
    };
  }

  /** Joint des fichiers déjà copiés par l'application. */
  attach(column: number, row: number, files: Attachment[]) {
    this.fresh.add(row);
    this.change(() => attachFiles(this.book, this.table!.sheet, column, row, files), row);
    void this.recheck();
    this.focus();
  }

  /** Clic sur le nom d'un fichier joint, ou sur « + Joindre ». */
  private pressFile(target: HTMLElement, column: Column, row: number | null) {
    if (target.closest(".tv-join")) this.fileItems(column, row).join();
    const mark = target.closest<HTMLElement>(".tv-changed");
    const name = (mark ?? target.closest<HTMLElement>(".tv-file"))?.dataset.name;
    const id = name && column.files?.[name];
    if (!id) return;
    if (mark) void this.renew(column, name);
    else this.host.files.open({ id, nom: name });
  }

  /** Remplace une copie jointe par l'original, qui a changé. */
  private async renew(column: Column, name: string) {
    const { table, book } = this;
    const file = column.files![name];
    const id = await this.host.files.renew({ id: file, nom: name });
    // La réponse a pu attendre : la table est peut-être partie.
    if (!id || this.book !== book || this.table?.id !== table!.id) return this.recheck();
    this.change(() => renewFile(book, this.table!.sheet, column.id, name, id));
    void this.recheck();
  }

  /** Cherche les originaux qui ont changé, et les signale. */
  async recheck() {
    const ids = this.table?.columns.flatMap((c) => Object.values(c.files ?? {})) ?? [];
    if (!(await checkOriginals(ids)) || this.field || !this.table) return;
    this.drawn = "";
    this.draw();
    if (this.card !== null) this.drawCard();
  }

  private fileMenu(column: Column, row: number | null, anchor: HTMLElement) {
    const { items, join } = this.fileItems(column, row);
    if (items.length === 1) join();
    else popup(anchor, items);
  }

  /** Fichiers joints d'une ligne : les ouvrir, les retirer, en ajouter. */
  private fileItems(column: Column, row: number | null) {
    const { sheet, rows } = this.table!;
    const at = row ?? rows + 2;
    const names = row ? splitChoices(cellText(this.book, this.table!, column, row)) : [];
    const join = async () => {
      const files = await this.host.files.join();
      if (!files.length) return;
      this.attach(column.id, at, files);
    };
    const items = names.map((name): MenuItem => {
      const id = column.files?.[name];
      const remove = () => {
        this.fresh.add(at);
        this.change(() => setCells(this.book, sheet, [{ row: at, column: column.id, text: names.filter((n) => n !== name).join(", ") }]), at);
      };
      const open = id ? () => this.host.files.open({ id, nom: name }) : undefined;
      return {
        label: name,
        action: open,
        submenu: [
          ...(id && changedOriginal(id) ? [{ label: "Mettre à jour la copie…", action: () => void this.renew(column, name) }, SEP] : []),
          { label: "Consulter", disabled: !id, action: open },
          { label: "Enregistrer une copie…", disabled: !id, action: () => this.host.files.save({ id: id!, nom: name }) },
          { label: "Retirer", action: remove },
        ],
      };
    });
    const add: MenuItem = { label: "Joindre des fichiers…", action: () => void join() };
    return { items: items.length ? [...items, SEP, add] : [add], join: () => void join() };
  }

  private toggle() {
    const { r1, r2, c1, c2 } = this.selection;
    const columns = this.columns.slice(c1, c2 + 1).filter((c) => c.type === "case" && !c.formula);
    const line = this.lines[this.cursor.line];
    const active = this.columns[this.cursor.column];
    if (!columns.length || active?.type !== "case") return;
    const on = line.kind === "row" && isChecked(this.book, this.table!, active, line.row);
    const changes: Change[] = [];
    for (let l = r1; l <= r2; l++) {
      const row = this.lines[l].kind === "new" ? this.table!.rows + 2 : this.rowAt(l);
      if (row) for (const c of columns) changes.push({ row, column: c.id, text: on ? "" : "oui" });
    }
    this.write(changes);
  }

  private write(changes: Change[]) {
    if (!changes.length) return;
    for (const c of changes.slice(0, 500)) this.fresh.add(c.row);
    this.change(() => setCells(this.book, this.table!.sheet, changes), changes[0].row);
  }

  private get selection() {
    const { cursor: a, anchor: b } = this;
    return { r1: Math.min(a.line, b.line), r2: Math.max(a.line, b.line), c1: Math.min(a.column, b.column), c2: Math.max(a.column, b.column) };
  }

  private get selectedRows(): number[] {
    const { r1, r2 } = this.selection;
    return this.lines.slice(r1, r2 + 1).flatMap((l) => (l.kind === "row" ? [l.row] : []));
  }

  private clear() {
    const { c1, c2 } = this.selection;
    const columns = this.columns.slice(c1, c2 + 1).filter((c) => !c.formula);
    this.write(this.selectedRows.flatMap((row) => columns.map((c) => ({ row, column: c.id, text: "" }))));
  }

  private copy(): string {
    const { c1, c2 } = this.selection;
    const quote = (t: string) => (/[\t\n"]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t);
    return this.selectedRows.map((row) => this.columns.slice(c1, c2 + 1).map((c) => quote(cellText(this.book, this.table!, c, row))).join("\t")).join("\n");
  }

  private paste(text: string) {
    if (!text) return;
    const cells = parseRows(text);
    const { r1, r2, c1, c2 } = this.selection;
    const one = cells.length === 1 && cells[0].length === 1;
    const height = one ? r2 - r1 + 1 : cells.length;
    const width = one ? c2 - c1 + 1 : Math.max(...cells.map((r) => r.length));
    const changes: Change[] = [];
    let next = this.table!.rows + 2;
    for (let i = 0, l = r1; i < height; l++) {
      if (this.lines[l]?.kind === "group") continue;
      const row = this.rowAt(l) ?? next++;
      for (let j = 0; j < width; j++) {
        const column = this.columns[c1 + j];
        const value = one ? cells[0][0] : (cells[i][j] ?? "");
        if (column) changes.push({ row, column: column.id, text: value });
      }
      i++;
    }
    this.write(changes);
  }

  /** La colonne active peut recevoir une date. */
  get takesDate() {
    const column = this.columns[this.cursor.column];
    return !!column && !column.formula && (column.type === "date" || column.type === "texte");
  }

  /** Écrit une date dans la cellule active, ou dans une nouvelle ligne. */
  writeDate(text: string) {
    if (!this.takesDate) return;
    const row = this.rowAt(this.cursor.line) ?? this.table!.rows + 2;
    this.write([{ row, column: this.columns[this.cursor.column].id, text }]);
  }

  async pasteFromMenu() {
    this.focus();
    const text = await navigator.clipboard.readText().catch(() => "");
    this.paste(text);
  }

  private move(lines: number, columns: number, extend = false) {
    let { line, column } = this.cursor;
    column += columns;
    // Tab en bout de ligne passe à la suivante.
    if (!extend && column >= this.columns.length && line < this.lines.length - 1) (column = 0), line++;
    line += lines;
    const step = lines < 0 ? -1 : 1;
    while (this.lines[line]?.kind === "group" && this.lines[line + step]) line += step;
    this.cursor = this.inside({ line, column });
    if (!extend) this.anchor = this.cursor;
    this.reveal();
    this.drawn = "";
    this.draw();
    this.follow();
  }

  /** La fiche ouverte suit la ligne active. */
  private follow() {
    const row = this.rowAt(this.cursor.line);
    if (this.card === null || !row || row === this.card) return;
    this.card = row;
    this.drawCard();
  }

  private key(e: KeyboardEvent) {
    if (!this.ready || !this.table || e.isComposing) return;
    const main = e.metaKey || e.ctrlKey;
    const page = Math.max(1, Math.floor((this.scroller.clientHeight - HEAD) / ROW) - 1);
    const end = this.lines.length;
    const moves: Record<string, [number, number]> = {
      ArrowDown: [main ? end : 1, 0],
      ArrowUp: [main ? -end : -1, 0],
      ArrowLeft: [0, main ? -this.columns.length : -1],
      PageDown: [page, 0],
      PageUp: [-page, 0],
      Home: [main ? -end : 0, -this.columns.length],
    };
    if (e.key === "ArrowRight" || e.key === "End") {
      const right = e.key === "End" || main ? this.columns.length - 1 - this.cursor.column : Math.min(1, this.columns.length - 1 - this.cursor.column);
      this.move(e.key === "End" && main ? end : 0, right, e.shiftKey);
    } else if (moves[e.key]) this.move(...moves[e.key], e.shiftKey);
    else if (e.key === "Tab") this.move(0, e.shiftKey ? -1 : 1);
    else if (e.key === "Enter" && e.shiftKey) this.openCard();
    else if (e.key === "Enter" || e.key === "F2") this.edit();
    else if (e.key === "Delete" || e.key === "Backspace") this.clear();
    else if (e.key === "Escape" && this.card !== null) this.closeCard();
    else if (e.key === " " && this.columns[this.cursor.column]?.type === "case") this.toggle();
    else if (main && e.key.toLowerCase() === "a") {
      this.cursor = { line: 0, column: 0 };
      this.anchor = { line: this.lines.length - 1, column: this.columns.length - 1 };
      this.drawn = "";
      this.draw();
    } else {
      // Un caractère arrive dans le champ caché, qui ouvre la cellule.
      return;
    }
    e.preventDefault();
  }

  // --- Souris ---------------------------------------------------------------------------

  private hit(e: Pick<MouseEvent, "clientX" | "clientY">): Point | null {
    const box = this.canvas.getBoundingClientRect();
    const line = Math.floor((e.clientY - box.top - HEAD) / ROW);
    const x = e.clientX - box.left;
    let column = -1;
    let left = GUTTER;
    for (const c of this.columns) {
      if (x < left) break;
      left += c.width;
      column++;
    }
    if (line < 0 || line >= this.lines.length || x > left) return null;
    return { line, column };
  }

  private press(e: MouseEvent) {
    const target = e.target as HTMLElement;
    // L'ascenseur appartient à la zone elle-même.
    if (target === this.scroller || target.closest(".tv-field, .tv-head")) return;
    e.preventDefault();
    this.commit();
    this.focus();
    const at = this.hit(e);
    if (!at) return;
    const line = this.lines[at.line];
    if (line.kind === "group") {
      const key = this.foldKey(line.label);
      if (!this.folded.delete(key)) this.folded.add(key);
      this.reload();
      return;
    }
    if (e.button === 2 && this.within(at)) return;
    const row = target.closest(".tv-gutter");
    this.cursor = { line: at.line, column: Math.max(0, at.column) };
    if (!e.shiftKey) this.anchor = this.cursor;
    if (row) {
      this.cursor.column = 0;
      this.anchor = { line: this.anchor.line, column: this.columns.length - 1 };
    }
    if (target.closest(".tv-open")) return this.openCard();
    if (target.closest(".tv-check") && e.button === 0) {
      return this.toggle();
    }
    this.drawn = "";
    this.draw();
    this.follow();
    if (e.button) return;
    // Le double-clic sur un nom ne l'ouvre qu'une fois.
    const file = target.closest(".tv-file:not(.invalid), .tv-changed, .tv-join");
    if (file && e.detail > 1) return;
    // « dblclick » se perd quand la ligne a été redessinée entre les deux clics.
    if (e.detail === 2 && !row) return this.edit();
    const drag = (m: MouseEvent) => {
      const to = this.hit(m);
      if (!to || (to.line === this.cursor.line && to.column === this.cursor.column)) return;
      this.cursor = this.inside(row ? { line: to.line, column: 0 } : to);
      this.reveal();
      this.drawn = "";
      this.draw();
    };
    window.addEventListener("mousemove", drag);
    window.addEventListener(
      "mouseup",
      (up) => {
        window.removeEventListener("mousemove", drag);
        // Sélectionner plusieurs cases en partant d'un nom ne l'ouvre pas.
        if (file && !e.shiftKey && Math.hypot(up.clientX - e.clientX, up.clientY - e.clientY) < 5) this.pressFile(target, this.columns[this.cursor.column], this.rowAt(this.cursor.line));
      },
      { once: true },
    );
  }

  private within({ line, column }: Point) {
    const { r1, r2, c1, c2 } = this.selection;
    return line >= r1 && line <= r2 && column >= c1 && column <= c2;
  }

  private menu(e: MouseEvent) {
    if ((e.target as HTMLElement).closest(".tv-field")) return;
    e.preventDefault();
    if ((e.target as HTMLElement).closest(".tv-head")) return;
    const column = this.columns[this.cursor.column];
    const files = column?.type === "fichiers" && !column.formula ? [...this.fileItems(column, this.rowAt(this.cursor.line)).items, SEP] : [];
    this.at(e, [...files, ...this.clipboardItems(), SEP, ...this.rowItems()]);
  }

  private at(e: MouseEvent, items: MenuItem[]) {
    const anchor = element("span");
    anchor.style.cssText = `position:fixed;left:${e.clientX}px;top:${e.clientY}px;`;
    document.body.append(anchor);
    popup(anchor, items);
    anchor.remove();
  }

  // --- Menus -------------------------------------------------------------------------------

  private clipboardItems = (): MenuItem[] => {
    const run = (command: string) => {
      this.focus();
      document.execCommand(command);
    };
    return [
      { label: "Couper", shortcut: "⌘X", action: () => run("cut") },
      { label: "Copier", shortcut: "⌘C", action: () => run("copy") },
      { label: "Coller", shortcut: "⌘V", action: () => void this.pasteFromMenu() },
    ];
  };

  private rowItems = (): MenuItem[] => {
    const rows = this.selectedRows;
    const n = rows.length;
    return [
      { label: "Ouvrir la fiche", shortcut: "⇧↩", disabled: !n, action: () => this.openCard() },
      { label: "Ajouter une ligne", action: () => this.addRow() },
      { label: n > 1 ? `Dupliquer les ${n} lignes` : "Dupliquer la ligne", disabled: !n, action: () => this.duplicate(rows) },
      { label: "Effacer le contenu", shortcut: "⌫", disabled: !n, action: () => this.clear() },
      { label: n > 1 ? `Supprimer les ${n} lignes` : "Supprimer la ligne", disabled: !n, action: () => this.removeRows(rows) },
    ];
  };

  /** Menus de la fenêtre quand une table est affichée. */
  menus(name: string): MenuItem[] | null {
    if (name === "Édition") return [...this.clipboardItems(), SEP, { label: "Rechercher", shortcut: "⌘F", action: () => this.focusSearch() }, SEP, ...this.rowItems().slice(3)];
    if (name === "Insertion") return [{ label: "Ligne", action: () => this.addRow() }, { label: "Colonne…", action: () => void this.newColumn() }, { label: "Vue", submenu: this.newViewItems() }];
    if (name === "Format") return [{ label: "Type et format de la colonne…", disabled: !this.columns.length, action: () => void this.editColumn(this.columns[this.cursor.column]) }];
    if (name === "Données") {
      return [
        { label: "Filtrer…", action: () => void this.filter() },
        { label: "Trier…", action: () => void this.sort() },
        { label: "Regrouper par", submenu: this.groupItems() },
        { label: "Colonnes affichées", submenu: this.hiddenItems() },
        SEP,
        { label: "Importer un fichier dans cette table…", action: () => void this.import() },
      ];
    }
    return null;
  }

  private addRow(date?: string) {
    this.commit();
    const row = this.table!.rows + 2;
    this.fresh.add(row);
    // Une ligne sans valeur : écrire du vide suffit à la créer.
    const column = date ? this.dateColumn : (this.table!.columns.find((c) => !c.formula) ?? this.table!.columns[0]);
    if (!column) return;
    this.change(() => setCells(this.book, this.table!.sheet, [{ row, column: column.id, text: date ?? "" }]), row);
    if (this.scroller.hidden || this.card !== null) {
      this.card = row;
      this.drawCard();
      this.side.querySelector<HTMLElement>(".tv-value[tabindex]")?.focus();
    } else {
      this.cursor.column = 0;
      this.anchor = this.cursor;
      this.reveal();
      this.drawn = "";
      this.draw();
      this.focus();
    }
  }

  private duplicate(rows: number[]) {
    const table = this.table!;
    const changes = rows.flatMap((from, i) =>
      table.columns.flatMap((c): Change[] => {
        if (c.formula) return [];
        const links = isLink(c) ? linkedRows(this.book, table, c, from) : [];
        const text = c.type === "case" ? (isChecked(this.book, table, c, from) ? "oui" : "") : cellText(this.book, table, c, from);
        // Une case vide crée quand même la ligne.
        return [{ row: table.rows + 2 + i, column: c.id, text, links: links.length ? links : undefined }];
      }),
    );
    this.write(changes);
  }

  private removeRows(rows: number[]) {
    this.card = null;
    this.fresh.clear();
    this.change(() => deleteRows(this.book, this.table!.sheet, rows));
    this.anchor = this.cursor;
    this.drawn = "";
    this.draw();
    this.focus();
  }

  private async newColumn(before?: number) {
    this.commit();
    const { sheet } = this.table!;
    const settings = await askColumn(this.host.ask, this.book, sheet, null);
    if (!settings) return;
    this.change(() => addColumn(this.book, sheet, settings, before));
    if (before === undefined) this.scroller.scrollLeft = this.scroller.scrollWidth;
  }

  private async editColumn(column: Column) {
    this.commit();
    const { sheet } = this.table!;
    const settings = await askColumn(this.host.ask, this.book, sheet, column);
    if (settings && column.type === "fichiers" && settings.type !== "fichiers" && Object.keys(column.files ?? {}).length) {
      const answer = await this.host.ask("Retirer les fichiers joints ?", "En changeant de type, la colonne ne garde que les noms des fichiers.", [
        ["", "Annuler"],
        ["yes", "Changer le type"],
      ]);
      if (!answer) return;
    }
    if (settings) this.change(() => updateColumn(this.book, sheet, column.id, settings));
  }

  private async removeColumn(column: Column) {
    const answer = await this.host.ask(`Supprimer la colonne « ${column.name} » ?`, "Ses valeurs seront supprimées. Vous pourrez encore annuler avec Édition > Annuler.", [
      ["", "Garder"],
      ["yes", "Supprimer"],
    ]);
    if (answer) this.change(() => deleteColumn(this.book, this.table!.sheet, column.id));
  }

  private columnItems(column: Column): MenuItem[] {
    const { sorts, group, hidden } = this.view;
    const { sheet } = this.table!;
    const visible = this.columns.map((c) => c.id);
    const at = visible.indexOf(column.id);
    const sorted = sorts.length === 1 && sorts[0].column === column.id ? sorts[0] : null;
    const sort = (descending: boolean) => this.changeView({ sorts: sorted?.descending === descending ? [] : [{ column: column.id, descending }] });
    const move = (by: -1 | 1) => this.change(() => moveColumn(this.book, sheet, column.id, by, visible));
    return [
      { label: "Modifier la colonne…", action: () => void this.editColumn(column) },
      SEP,
      { label: "Tri croissant", checked: sorted?.descending === false, action: () => sort(false) },
      { label: "Tri décroissant", checked: sorted?.descending === true, action: () => sort(true) },
      { label: "Filtrer…", action: () => void this.filter(column.id) },
      { label: "Regrouper", checked: group === column.id, action: () => this.changeView({ group: group === column.id ? null : column.id }) },
      SEP,
      { label: "Insérer une colonne avant…", action: () => void this.newColumn(column.id) },
      { label: "Déplacer à gauche", disabled: at <= 0, action: () => move(-1) },
      { label: "Déplacer à droite", disabled: at >= visible.length - 1, action: () => move(1) },
      { label: "Masquer dans cette vue", disabled: visible.length < 2, action: () => this.changeView({ hidden: [...hidden, column.id] }) },
      SEP,
      { label: "Supprimer la colonne", disabled: this.table!.columns.length < 2, action: () => void this.removeColumn(column) },
    ];
  }

  private async filter(start?: number) {
    this.commit();
    const filters = await askFilters(this.host.ask, this.table!, this.view, start);
    if (filters) this.changeView({ filters });
  }

  private async import() {
    this.commit();
    const source = await this.host.openSource();
    if (!source) return;
    const run = await askImport(this.host.ask, this.book, this.table!, source.book, source.name);
    if (run) {
      this.fresh.clear();
      this.change(run);
    }
    source.book.free();
  }

  private async sort() {
    this.commit();
    const sorts = await askSorts(this.host.ask, this.table!, this.view);
    if (sorts) this.changeView({ sorts });
  }

  private groupItems = (): MenuItem[] => [
    { label: "Aucun regroupement", checked: this.view.group === null, action: () => this.changeView({ group: null }) },
    SEP,
    ...this.table!.columns.map((c) => ({ label: c.name, checked: this.view.group === c.id, action: () => this.changeView({ group: c.id }) })),
  ];

  private hiddenItems = (): MenuItem[] => {
    const { hidden } = this.view;
    return this.table!.columns.map((c) => {
      const off = hidden.includes(c.id);
      return {
        label: c.name,
        checked: !off,
        disabled: !off && this.columns.length < 2,
        action: () => this.changeView({ hidden: off ? hidden.filter((h) => h !== c.id) : [...hidden, c.id] }),
      };
    });
  };

  private newViewItems = (): MenuItem[] => {
    const add = async (kind: View["kind"]) => {
      const name = await askName(this.host.ask, "Nouvelle vue", kind === "fiches" ? "Fiches" : kind === "calendrier" ? "Calendrier" : kind === "formulaire" ? "Formulaire" : `Vue ${this.table!.views.length + 1}`, "Créer");
      if (!name) return;
      const from = kind === this.view.kind ? undefined : this.view;
      let id = 0;
      this.change(() => (id = addView(this.book, this.table!.sheet, name, from, kind)));
      this.openView(id);
    };
    return [
      { label: "Tableau", action: () => void add("table") },
      { label: "Fiches", action: () => void add("fiches") },
      { label: "Calendrier", disabled: !this.table!.columns.some((c) => c.type === "date"), action: () => void add("calendrier") },
      { label: "Formulaire", action: () => void add("formulaire") },
    ];
  };

  private openView(id: number) {
    this.commit();
    this.views.set(this.table!.id, id);
    this.fresh.clear();
    this.cards = CARDS;
    this.month = null;
    this.unfolded.clear();
    this.cursor = this.anchor = { line: 0, column: 0 };
    this.reload();
    this.focus();
  }

  private viewItems(view: View): MenuItem[] {
    const { sheet, views } = this.table!;
    return [
      {
        label: "Renommer…",
        action: async () => {
          const name = await askName(this.host.ask, "Renommer la vue", view.name, "Renommer");
          if (name) this.change(() => changeView(this.book, sheet, view.id, { name }));
        },
      },
      {
        label: "Dupliquer",
        action: () => {
          let id = 0;
          this.change(() => (id = addView(this.book, sheet, `${view.name} (copie)`, view, view.kind)));
          this.openView(id);
        },
      },
      { label: "Supprimer la vue", disabled: views.length < 2, action: () => this.change(() => changeView(this.book, sheet, view.id, null)) },
    ];
  }

  // --- Dessin ----------------------------------------------------------------------------------

  private drawBar() {
    const { view } = this;
    this.tabs.replaceChildren(
      ...this.table!.views.map((v) => {
        const tab = element("button", "tv-tab", v.name);
        tab.type = "button";
        tab.role = "tab";
        tab.ariaSelected = String(v === view);
        tab.title = v === view ? "Actions sur la vue" : v.name;
        tab.addEventListener("click", () => (v === view ? popup(tab, this.viewItems(v)) : this.openView(v.id)));
        tab.addEventListener("contextmenu", (e) => {
          e.preventDefault();
          popup(tab, this.viewItems(v));
        });
        if (v === view) tab.append(element("span", "arrow", "▾"));
        return tab;
      }),
    );
    const add = element("button", "tv-tab add", "+");
    add.type = "button";
    add.title = "Nouvelle vue";
    add.addEventListener("click", () => popup(add, this.newViewItems()));
    this.tabs.append(add);
    const tool = (label: string, on: number, title: string, action: (button: HTMLElement) => void) => {
      const button = element("button", "", on ? `${label} (${on})` : label);
      button.type = "button";
      button.classList.toggle("active", on > 0);
      button.title = title;
      button.addEventListener("mousedown", (e) => e.preventDefault());
      button.addEventListener("click", () => {
        this.commit();
        action(button);
      });
      return button;
    };
    const { filters, sorts, group, hidden } = view;
    const name = (id: number | null) => columnById(this.table!, id)?.name ?? "";
    this.tools.replaceChildren(
      tool("Filtrer", filters.length, filters.map((f) => filterText(this.table!, f)).join(" et ") || "Choisir les lignes montrées", () => void this.filter()),
      tool("Trier", sorts.length, sorts.map((s) => name(s.column)).join(", puis ") || "Choisir l'ordre des lignes", () => void this.sort()),
      tool("Regrouper", group === null ? 0 : 1, group === null ? "Réunir les lignes par valeur" : `Par ${name(group)}`, (b) => popup(b, this.groupItems())),
      tool("Colonnes", 0, hidden.length ? `${hidden.length} masquée${hidden.length > 1 ? "s" : ""}` : "Choisir les colonnes montrées", (b) => popup(b, this.hiddenItems())),
    );
    this.tools.lastElementChild!.classList.toggle("active", hidden.length > 0);
  }

  private left(column: number) {
    return this.columns.slice(0, column).reduce((x, c) => x + c.width, GUTTER);
  }

  private drawHead() {
    const tables = readTables(this.book);
    const { sorts } = this.view;
    const cells = this.columns.map((column) => {
      const cell = element("div", "tv-title");
      cell.style.width = `${column.width}px`;
      const name = element("button", "", column.name);
      name.type = "button";
      name.addEventListener("click", () => {
        this.commit();
        popup(cell, this.columnItems(column));
      });
      cell.addEventListener("contextmenu", (e) => this.at(e, this.columnItems(column)));
      cell.append(name);
      const problem = formulaProblem(tables, this.table!, column);
      if (column.formula) {
        const mark = element("span", problem ? "tv-mark invalid" : "tv-mark", problem ? "⚠" : "fx");
        mark.title = problem || `= ${column.formula}`;
        cell.append(mark);
      }
      const sort = sorts.find((s) => s.column === column.id);
      if (sort) cell.append(element("span", "tv-mark", sort.descending ? "↓" : "↑"));
      const edge = element("span", "tv-edge");
      edge.addEventListener("mousedown", (e) => this.resize(e, column));
      cell.append(edge);
      return cell;
    });
    const start = element("p", "tv-start", "Une table est une liste : chaque ligne est une chose (un contact, un livre, une dépense) et chaque colonne une information sur elle. Cliquez sur « Nouvelle ligne » pour commencer, sur un titre pour changer sa colonne, sur + pour en ajouter une.");
    start.hidden = this.table!.rows > 0;
    this.canvas.querySelector(".tv-start")?.remove();
    this.canvas.append(start);
    const add = element("button", "tv-add", "+");
    add.type = "button";
    add.title = "Ajouter une colonne";
    add.addEventListener("click", () => void this.newColumn());
    this.head.replaceChildren(element("div", "tv-gutter"), ...cells, add);
    this.canvas.style.width = `${this.left(this.columns.length) + MORE}px`;
    this.canvas.style.height = `${HEAD + this.lines.length * ROW + 40}px`;
  }

  private resize(event: MouseEvent, column: Column) {
    event.preventDefault();
    this.commit();
    const start = column.width;
    const move = (e: MouseEvent) => {
      column.width = Math.max(50, Math.min(900, start + e.clientX - event.clientX));
      this.drawHead();
      this.drawn = "";
      this.draw();
    };
    window.addEventListener("mousemove", move);
    window.addEventListener(
      "mouseup",
      () => {
        window.removeEventListener("mousemove", move);
        if (column.width !== start) this.change(() => setColumnWidth(this.book, this.table!.sheet, column.id, column.width));
      },
      { once: true },
    );
  }

  /** Dessine les lignes visibles. */
  private draw() {
    if (!this.table || this.scroller.hidden) return;
    const first = Math.max(0, Math.floor(this.scroller.scrollTop / ROW) - 4);
    const last = Math.min(this.lines.length, first + Math.ceil(this.scroller.clientHeight / ROW) + 9);
    const key = `${first}:${last}`;
    if (key === this.drawn) return;
    this.drawn = key;
    if (!this.field) this.placeSink();
    const { columns, selection: s } = this;
    this.rows.replaceChildren(
      ...this.lines.slice(first, last).map((line, i) => {
        const at = first + i;
        const el = element("div", `tv-row ${line.kind}`);
        el.style.top = `${HEAD + at * ROW}px`;
        const gutter = element("div", "tv-gutter");
        el.append(gutter);
        if (line.kind === "group") {
          const shut = this.folded.has(this.foldKey(line.label));
          gutter.textContent = shut ? "▸" : "▾";
          columns.forEach((column, c) => {
            const cell = element("div", "tv-cell", c ? columnTotal(this.book, this.table!, column, line.rows) : "");
            cell.style.width = `${column.width}px`;
            if (!c) cell.append(element("strong", "", line.label), element("span", "tv-count", ` ${line.rows.length}`));
            else cell.classList.add("number");
            el.append(cell);
          });
          return el;
        }
        if (line.kind === "row") {
          el.classList.toggle("open", line.row === this.card);
          const open = element("button", "tv-open", "⤢");
          open.type = "button";
          open.tabIndex = -1;
          open.title = "Ouvrir la fiche";
          gutter.append(element("span", "", String(line.row - 1)), open);
        } else gutter.textContent = "+";
        columns.forEach((column, c) => {
          const cell = element("div", "tv-cell");
          cell.style.width = `${column.width}px`;
          if (line.kind === "row") renderValue(cell, this.book, this.table!, column, line.row);
          else if (!c) cell.append(element("span", "tv-placeholder", "Nouvelle ligne"));
          const chosen = at >= s.r1 && at <= s.r2 && c >= s.c1 && c <= s.c2;
          cell.classList.toggle("selected", chosen && (s.r1 !== s.r2 || s.c1 !== s.c2));
          cell.classList.toggle("active", at === this.cursor.line && c === this.cursor.column);
          if (column.formula) cell.classList.add("computed");
          el.append(cell);
        });
        return el;
      }),
    );
  }

  /** Fait défiler jusqu'à la cellule active. */
  private reveal() {
    const { scroller: s, cursor } = this;
    const top = cursor.line * ROW;
    if (top < s.scrollTop) s.scrollTop = top;
    else if (top + ROW + HEAD > s.scrollTop + s.clientHeight) s.scrollTop = top + ROW + HEAD - s.clientHeight + 4;
    const left = this.left(cursor.column);
    const width = this.columns[cursor.column]?.width ?? 0;
    if (left - GUTTER < s.scrollLeft) s.scrollLeft = left - GUTTER;
    else if (left + width > s.scrollLeft + s.clientWidth) s.scrollLeft = left + width - s.clientWidth + 4;
  }

  private drawFoot(count: number) {
    const { rows } = this.table!;
    const lines = (n: number) => `${n.toLocaleString("fr-FR")} ligne${n > 1 ? "s" : ""}`;
    const shown = this.lines.flatMap((l) => (l.kind === "row" ? [l.row] : l.kind === "group" ? l.rows : []));
    const totals = this.columns.flatMap((c) => {
      const total = columnTotal(this.book, this.table!, c, [...new Set(shown)]);
      return total ? [`${c.name} : ${total}`] : [];
    });
    this.foot.replaceChildren(element("span", "", count === rows ? lines(rows) : `${lines(count)} sur ${rows.toLocaleString("fr-FR")}`), ...totals.slice(0, 6).map((t) => element("span", "", t)));
  }

  // --- Fiches -------------------------------------------------------------------------------------

  private openCard(row = this.rowAt(this.cursor.line)) {
    this.commit();
    if (!row) return;
    this.card = row;
    this.drawn = "";
    this.draw();
    this.drawCard();
    this.side.querySelector<HTMLElement>(".tv-value[tabindex]")?.focus();
  }

  private closeCard() {
    this.commit();
    this.card = null;
    this.drawCard();
    this.drawn = "";
    this.draw();
    this.focus();
  }

  private editInCard(column: Column, value: HTMLElement, text?: string) {
    if (column.formula || this.field?.column === column) return;
    const row = this.card!;
    if (column.type === "fichiers") return this.fileMenu(column, row, value);
    if (column.type === "case") {
      this.fresh.add(row);
      const on = isChecked(this.book, this.table!, column, row);
      this.change(() => setCells(this.book, this.table!.sheet, [{ row, column: column.id, text: on ? "" : "oui" }]));
      this.side.querySelector<HTMLElement>(`[data-column="${column.id}"]`)?.focus();
      return;
    }
    this.commit();
    // La validation a pu redessiner la fiche.
    const place = value.isConnected ? value : this.side.querySelector<HTMLElement>(`[data-column="${column.id}"]`)!;
    const edit = new CellField(this.book, this.table!, column, row, { done: (r, move) => this.finish(r, move) }, text);
    place.append(edit.root);
    this.field = { edit, row, column };
    edit.focus();
    edit.input.addEventListener("blur", () => setTimeout(() => this.field?.edit === edit && document.activeElement !== edit.input && document.hasFocus() && this.commit()));
  }

  private drawCard() {
    const row = this.card;
    this.side.hidden = row === null;
    if (row === null) return void this.side.replaceChildren();
    const table = this.table!;
    const head = element("div", "tv-card-head");
    const button = (label: string, title: string, action: () => void, disabled = false) => {
      const b = element("button", "round", label);
      b.type = "button";
      b.title = title;
      b.disabled = disabled;
      b.addEventListener("click", action);
      return b;
    };
    const rows = this.lines.flatMap((l) => (l.kind === "row" ? [l.row] : []));
    const at = rows.indexOf(row);
    const go = (to: number) => {
      this.cursor = this.anchor = { ...this.cursor, line: this.lines.findIndex((l) => l.kind === "row" && l.row === rows[to]) };
      this.reveal();
      this.openCard(rows[to]);
    };
    head.append(element("h2", "", rowTitle(this.book, table, row)), button("↑", "Ligne précédente", () => go(at - 1), at <= 0), button("↓", "Ligne suivante", () => go(at + 1), at < 0 || at >= rows.length - 1));
    const close = button("", "Fermer la fiche (Échap)", () => this.closeCard());
    close.innerHTML = ICONS.close;
    head.append(close);
    const fields = table.columns.map((column) => {
      const block = element("div", "tv-line");
      const value = element("div", "tv-value");
      value.dataset.column = String(column.id);
      renderValue(value, this.book, table, column, row);
      if (column.formula) value.classList.add("computed");
      else {
        value.tabIndex = 0;
        value.addEventListener("mousedown", (e) => {
          if ((e.target as HTMLElement).closest(".tv-field")) return;
          e.preventDefault();
          if (e.button === 0 && (e.target as HTMLElement).closest(".tv-file:not(.invalid), .tv-changed")) this.pressFile(e.target as HTMLElement, column, row);
          else this.editInCard(column, value);
        });
        value.addEventListener("keydown", (e) => {
          if (e.target !== value) return;
          if (e.key === "Enter" || (e.key === " " && column.type === "case")) {
            e.preventDefault();
            this.editInCard(column, value);
          } else if (!e.metaKey && !e.ctrlKey && !e.altKey && column.type !== "case" && (e.key.length === 1 || e.key === "Dead")) this.editInCard(column, value, "");
        });
      }
      const label = element("div", "tv-label", column.name);
      block.append(label, value);
      const linked = isLink(column) && !column.formula ? linkedRows(this.book, table, column, row) : [];
      const target = linked.length ? readTables(this.book).find((t) => t.id === column.target) : undefined;
      if (target && column.type === "reference") {
        const go = element("button", "tv-go", "Voir la fiche");
        go.type = "button";
        go.addEventListener("click", () => this.goTo(target, linked[0]));
        label.append(go);
      } else if (target) block.append(this.linkList(target, linked));
      return block;
    });
    const linked = linksTo(this.book, table, row).map(({ table: other, column, rows: found }) => {
      const block = element("div", "tv-line");
      block.append(element("div", "tv-label", `${other.name} (${column.name}) : ${found.length}`));
      const list = this.linkList(other, found, column);
      const add = element("button", "add", "+ Ajouter");
      add.type = "button";
      add.addEventListener("click", () => {
        this.commit();
        const created = other.rows + 2;
        this.change(() => setCells(this.book, other.sheet, [{ row: created, column: column.id, text: "", links: [row] }]));
        this.goTo(other, created);
      });
      list.append(add);
      block.append(list);
      return block;
    });
    const scroll = element("div", "tv-card-body");
    scroll.append(...fields, ...linked);
    const kept = this.side.querySelector(".tv-card-body")?.scrollTop ?? 0;
    this.side.replaceChildren(head, scroll);
    scroll.scrollTop = kept;
    this.side.onkeydown = (e) => {
      if (e.key !== "Escape" || this.field) return;
      e.stopPropagation();
      this.closeCard();
    };
  }

  /** Lignes d'une table, à ouvrir d'un clic. `skip` : colonne à ne pas montrer. */
  private linkList(table: Table, rows: number[], skip?: Column) {
    const list = element("div", "tv-linked");
    const columns = table.columns.filter((c) => c !== skip && c.type !== "case").slice(0, 3);
    for (const r of rows.slice(0, 50)) {
      const item = element("button", "", columns.map((c) => cellText(this.book, table, c, r)).filter(Boolean).join(" · ") || `Ligne ${r - 1}`);
      item.type = "button";
      item.title = "Ouvrir la fiche";
      item.addEventListener("click", () => this.goTo(table, r));
      list.append(item);
    }
    if (rows.length > 50) list.append(element("div", "tv-hint", `et ${rows.length - 50} autres`));
    return list;
  }

  /** Table et vue affichées, pour les résumer. */
  get source() {
    const { id, views } = this.table!;
    const view = this.view;
    return { table: id, ...(view === views[0] ? {} : { view: view.id }) };
  }

  /** Ouvre la fiche d'une ligne de la table affichée. */
  openRow(row: number) {
    if (this.table && row <= this.table.rows + 1) this.goTo(this.table, row);
  }

  /** Affiche une ligne d'une autre table, ou de celle-ci, dans sa fiche. */
  private goTo(table: Table, row: number) {
    this.commit();
    if (table.sheet !== this.table!.sheet) this.host.show(table.sheet);
    this.fresh.add(row);
    this.card = row;
    this.reload(row);
    this.anchor = this.cursor;
    this.reveal();
    this.drawn = "";
    this.draw();
    this.side.querySelector<HTMLElement>(".tv-value[tabindex]")?.focus();
  }

  private drawForm(added = false) {
    const table = this.table!;
    drawForm(
      this.form,
      this.book,
      table,
      this.columns,
      (values) => {
        const row = table.rows + 2;
        this.change(() => setCells(this.book, table.sheet, values.map((v) => ({ row, ...v }))));
        if (this.table!.rows === table.rows) return;
        this.drawForm(true);
        this.focus();
      },
      added,
    );
  }

  /** Colonne qui place les lignes dans le calendrier. */
  private get dateColumn(): Column | undefined {
    const dates = this.table!.columns.filter((c) => c.type === "date");
    return dates.find((c) => c.id === this.view.date) ?? dates[0];
  }

  private drawCalendar() {
    const table = this.table!;
    const now = new Date();
    this.month ??= new Date(now.getFullYear(), now.getMonth(), 1);
    this.calendar.tabIndex = -1;
    drawMonth(
      this.calendar,
      {
        book: this.book,
        table,
        column: this.dateColumn!,
        tint: table.columns.find((c) => c.type === "choix" && c.id === this.view.group) ?? table.columns.find((c) => c.type === "choix"),
        dates: table.columns.filter((c) => c.type === "date"),
        // Les lignes d'un groupe replié restent dans le calendrier.
        rows: [...new Set(this.lines.flatMap((l) => (l.kind === "row" ? [l.row] : l.kind === "group" ? l.rows : [])))],
        month: this.month,
        unfolded: this.unfolded,
        open: this.card,
      },
      {
        show: (month) => {
          this.commit();
          this.month = month;
          this.unfolded.clear();
          this.drawCalendar();
        },
        use: (column) => this.changeView({ date: column.id }),
        openRow: (row) => {
          this.openCard(row);
          this.calendar.querySelector(".cal-item.open")?.classList.remove("open");
          this.calendar.querySelector(`.cal-item[data-row="${row}"]`)?.classList.add("open");
        },
        add: (date) => this.addRow(date),
        move: (row, date) => {
          this.commit();
          this.fresh.add(row);
          this.change(() => setCells(this.book, table.sheet, [{ row, column: this.dateColumn!.id, text: date }]), row);
        },
        unfold: (date) => {
          this.unfolded.add(date);
          this.drawCalendar();
        },
      },
    );
  }

  /** Vue en fiches : une carte par ligne. */
  private drawGallery() {
    const parts: HTMLElement[] = [];
    let left = this.cards;
    let hidden = 0;
    this.gallery.tabIndex = -1;
    for (const line of this.lines) {
      if (line.kind === "group") {
        const title = element("h3", "", line.label);
        title.append(element("span", "tv-count", ` ${line.rows.length}`));
        if (left > 0) parts.push(title);
      } else if (line.kind === "row") {
        if (left-- <= 0) {
          hidden++;
          continue;
        }
        const { row } = line;
        const card = element("button", "tv-tile");
        card.type = "button";
        card.classList.toggle("open", row === this.card);
        card.append(element("strong", "", rowTitle(this.book, this.table!, row)));
        const title = this.table!.columns.find((c) => c.type === "texte") ?? this.table!.columns[0];
        for (const column of this.columns) {
          if (column === title) continue;
          const value = element("span", "tv-value");
          renderValue(value, this.book, this.table!, column, row);
          if (!value.textContent && column.type !== "case") continue;
          const block = element("span", "tv-line");
          block.append(element("span", "tv-label", column.name), value);
          card.append(block);
        }
        card.addEventListener("click", () => {
          this.openCard(row);
          this.gallery.querySelector(".tv-tile.open")?.classList.remove("open");
          card.classList.add("open");
        });
        parts.push(card);
      }
    }
    if (hidden) {
      const more = element("button", "small", `Montrer plus (${hidden})`);
      more.type = "button";
      more.addEventListener("click", () => {
        this.cards += CARDS;
        this.drawGallery();
      });
      parts.push(more);
    }
    const add = element("button", "tv-tile add", "+ Nouvelle fiche");
    add.type = "button";
    add.addEventListener("click", () => this.addRow());
    parts.push(add);
    this.gallery.replaceChildren(...parts);
  }
}
