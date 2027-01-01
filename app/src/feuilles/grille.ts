// Grille d'une feuille : dessin sur un canevas, sélection à la souris et au
// clavier. Le défilement est celui du navigateur : un élément vide de la taille
// de la feuille défile, et le canevas reste collé dans la fenêtre.
//
// Les couleurs sont celles du mode clair ; en mode sombre, un filtre CSS inverse
// le canevas, comme la page de Typing Machine.

import {
  CELL_BOOLEAN,
  CELL_NUMBER,
  LAST_COLUMN,
  LAST_ROW,
  columnName,
  type Range,
  type Workbook,
} from "../moteur";
import { group, step, tagged } from "../groupe";
import type { CellLink } from "../liens";
import { fillLists, listAt, type List } from "../listes";
import { noteAt, readNotes, type Note } from "../notes";
import { jointAt, readJoints, type Joint } from "../joints";
import { changedOriginal } from "../originaux";
import type { JointCell } from "./joint";
import { readFilter, usedColumns, type SheetFilter } from "../tri";
import { isMac } from "../commun/platform";
import { Axis } from "./axe";
import { placeChart } from "../graphiques";
import type { ChartZone } from "./trace-graphique";
import { BOX, DARK, LIGHT, PADDING, Painter, type ShownChart, UI_FONT, fontOf, lineHeight } from "./dessin";

/** Un texte ordinaire tient dans une ligne ordinaire (25), sans l'agrandir. */
const ROW_GAP = 5;
export { fontOf, lineHeight };

const HEADER_H = 24;
/** Hauteur maximale d'un élément qui défile, sûre dans tous les navigateurs. */
const MAX_SCROLL = 30_000_000;
/** Largeur de la flèche d'une liste déroulante. */
const ARROW = 18;
/** Largeur du trombone d'un fichier joint. */
const CLIP = 18;

/** Couleurs des plages citées dans la formule en cours. */
export const REFERENCE_COLORS = ["#1155cc", "#c0392b", "#7b3fa0", "#1e7d46", "#b45f06", "#0b7285"];

type Zone =
  | { kind: "corner" | "handle" | "cell" | "list" | "filter" | "box" | "clip" }
  | { kind: "column" | "row" }
  | { kind: "columnEdge" | "rowEdge"; index: number }
  /** Graphique, ou un coin ou un bord de celui qui est choisi : -1, 0 ou 1. */
  | { kind: "chart"; index: number; across: number; down: number };

export type Hit = Zone & { row: number; column: number };

export interface GridEvents {
  /** Sélection changée, à la souris ou au clavier. */
  onSelect: () => void;
  /** Contenu, mise en forme ou tailles modifiés. */
  onChange: () => void;
  /** Faux, avec une explication, si le classeur ne se modifie pas. */
  mayChange: () => boolean;
  onEdit: () => void;
  /** Clic sur la flèche d'une liste déroulante. */
  onList: () => void;
  /** Clic sur le bouton de filtre d'un titre de colonne. */
  onFilter: (column: number) => void;
  /** Lien survolé, ou aucun ; `open` : clic avec ⌘ ou Ctrl. */
  onLink: (link: CellLink | null, open: boolean) => void;
  /** Note de la cellule survolée. */
  onNote: (note: { row: number; column: number; text: string } | null) => void;
  /** Cellule survolée qui a des fichiers joints ; `open` : clic sur son trombone. */
  onJoint: (cell: JointCell | null, open: boolean) => void;
  /** Double-clic sur un graphique. */
  onChart: () => void;
  /** Valeurs survolées dans un graphique. */
  onHover: (zone: ChartZone | null, event: MouseEvent) => void;
  onMenu: (event: MouseEvent, hit: Hit) => void;
  /** Vrai si le clic sert à citer une plage dans la formule en cours. */
  onPoint: (range: Range, done: boolean) => boolean;
  onScroll: () => void;
  onError: (error: unknown) => void;
}

export class Grid extends Painter<CanvasRenderingContext2D> {
  private readonly canvas: HTMLCanvasElement;
  private readonly spacer: HTMLElement;
  private notes: Note[] = [];
  joints: Joint[] = [];
  private links = new Map<number, CellLink>();
  filter: SheetFilter | null = null;
  /** Résultats de la recherche dans cette feuille, surlignés. Clés de `cellKey`. */
  found = new Set<number>();
  private frozenRows = 0;
  private frozenColumns = 0;
  private lastRow = 200;
  private lastColumn = 30;
  private headerW = 46;
  private frame = 0;
  private dpr = 1;
  zoom = 1;
  /** Plages citées par la formule en cours, une couleur chacune. */
  references: Range[] = [];
  /** Plage copiée, entourée de tirets. */
  copied: { sheet: number; range: Range } | null = null;
  /** Place, dans la feuille, du graphique choisi. */
  private chosen: number | null = null;
  /** Rectangle du graphique pendant un déplacement. */
  private moving: { x: number; y: number; w: number; h: number } | null = null;
  private zones = new Map<number, ChartZone[]>();
  private fill: Range | null = null;
  private guide: { axis: "column" | "row"; position: number } | null = null;
  /** Position de défilement de chaque feuille. */
  private readonly scrolls = new WeakMap<Workbook, Map<number, [number, number]>>();
  private shown: { book: Workbook; id: number } | null = null;

  constructor(
    readonly scroller: HTMLElement,
    readonly events: GridEvents,
  ) {
    super();
    this.canvas = document.createElement("canvas");
    this.spacer = document.createElement("div");
    this.spacer.className = "grid-spacer";
    this.spacer.append(this.canvas);
    scroller.append(this.spacer);
    this.ctx = this.canvas.getContext("2d")!;
    scroller.addEventListener("scroll", () => {
      this.growIfNeeded();
      this.events.onScroll();
      this.draw();
    });
    new ResizeObserver(() => {
      this.resizeSpacer();
      this.events.onScroll();
      this.draw();
    }).observe(scroller);
    this.listenMouse();
    new MutationObserver(() => this.draw()).observe(document.documentElement, { attributeFilter: ["data-theme", "class"] });
  }

  // --- État ---------------------------------------------------------------------

  get sheet() {
    return this.book.getSelectedSheet();
  }

  /** Affiche un classeur, ou une autre feuille du même classeur. */
  show(book: Workbook, zoom: number) {
    const id = book.getWorksheetsProperties()[book.getSelectedSheet()].sheet_id;
    const same = this.shown?.book === book && this.shown.id === id;
    if (this.shown && !same) this.keepScroll();
    this.book = book;
    this.zoom = zoom;
    this.shown = { book, id };
    if (!same) {
      this.references = [];
      this.fill = null;
      this.chosen = null;
      const end = this.usedCorner();
      this.lastRow = Math.min(LAST_ROW, Math.max(200, end.row + 100));
      this.lastColumn = Math.min(LAST_COLUMN, Math.max(30, end.column + 10));
    }
    this.reload();
    if (!same) {
      const [left, top] = this.scrolls.get(book)?.get(id) ?? [0, 0];
      this.scroller.scrollLeft = left;
      this.scroller.scrollTop = top;
    }
  }

  private keepScroll() {
    const { book, id } = this.shown!;
    if (!this.scrolls.has(book)) this.scrolls.set(book, new Map());
    this.scrolls.get(book)!.set(id, [this.scroller.scrollLeft, this.scroller.scrollTop]);
  }

  /** Dernière cellule remplie. Le moteur ne la donne qu'en déplaçant la sélection. */
  private usedCorner() {
    const { range, row, column } = this.book.getSelectedView();
    this.book.onNavigateToSheetCorner(true, false);
    const end = this.book.getSelectedView();
    this.book.setSelectedCell(row, column);
    this.book.setSelectedRange(range[0], range[1], range[2], range[3]);
    return end;
  }

  /** Relit les tailles, les fusions et les volets, puis redessine. */
  reload() {
    const sheet = this.sheet;
    this.rows = new Axis(this.book.getRowSizes(sheet), LAST_ROW);
    this.columns = new Axis(this.book.getColumnSizes(sheet), LAST_COLUMN);
    this.merged = this.book.getMergedCells(sheet);
    this.links = new Map(this.book.getLinks(sheet).map((l) => [cellKey(l.row, l.column), l]));
    this.filter = readFilter(this.book, sheet);
    this.frozenRows = this.book.getFrozenRowsCount(sheet);
    this.frozenColumns = this.book.getFrozenColumnsCount(sheet);
    this.loadExtras();
    this.notes = readNotes(this.book, sheet);
    this.joints = readJoints(this.book, sheet);
    if (!this.chart) this.chosen = null;
    for (const c of this.charts) {
      this.lastRow = Math.max(this.lastRow, this.rows.at(this.rows.start(c.row) + c.dy + c.h) + 5);
      this.lastColumn = Math.max(this.lastColumn, this.columns.at(this.columns.start(c.column) + c.dx + c.w) + 2);
    }
    this.resizeSpacer();
    this.draw();
  }

  /** Graphique choisi. */
  get chart() {
    return this.charts.find((c) => c.index === this.chosen) ?? null;
  }

  set chart(chart: ShownChart | null) {
    this.chosen = chart?.index ?? null;
    this.draw();
  }

  /** Choisit le dernier graphique ajouté et le montre. */
  showLastChart() {
    const chart = this.charts.reduce<ShownChart | null>((a, b) => (a && a.id > b.id ? a : b), null);
    if (!chart) return;
    const { x, y, w, h } = this.chartBox(chart);
    const s = this.scroller;
    const right = x + w + 10 - s.clientWidth / this.zoom;
    const bottom = y + h + 10 - s.clientHeight / this.zoom;
    if (right > 0) s.scrollLeft += Math.min(right, x - this.headerW - this.frozenW) * this.zoom;
    if (bottom > 0) s.scrollTop += Math.min(bottom, y - HEADER_H - this.frozenH) * this.zoom;
    this.chart = chart;
  }

  private resizeSpacer() {
    if (!this.rows) return;
    this.headerW = this.lastRow > 99_999 ? 66 : this.lastRow > 9_999 ? 58 : 46;
    const width = (this.headerW + this.columns.start(this.lastColumn + 1)) * this.zoom;
    const height = (HEADER_H + this.rows.start(this.lastRow + 1)) * this.zoom;
    this.spacer.style.width = `${Math.min(MAX_SCROLL, width)}px`;
    this.spacer.style.height = `${Math.min(MAX_SCROLL, height)}px`;
  }

  /** Allonge la feuille quand on approche du bord. */
  private growIfNeeded() {
    const s = this.scroller;
    let grown = false;
    if (s.scrollTop + s.clientHeight * 2 > s.scrollHeight && this.lastRow < LAST_ROW) {
      this.lastRow = Math.min(LAST_ROW, this.lastRow + 200);
      grown = true;
    }
    if (s.scrollLeft + s.clientWidth * 1.5 > s.scrollWidth && this.lastColumn < LAST_COLUMN) {
      this.lastColumn = Math.min(LAST_COLUMN, this.lastColumn + 20);
      grown = true;
    }
    if (grown) this.resizeSpacer();
  }

  // --- Géométrie (pixels à 100 %, depuis le coin du canevas) ----------------------

  private get scrollX() {
    return this.scroller.scrollLeft / this.zoom;
  }

  private get scrollY() {
    return this.scroller.scrollTop / this.zoom;
  }

  protected x(column: number) {
    return this.headerW + this.columns.start(column) - (column > this.frozenColumns ? this.scrollX : 0);
  }

  protected y(row: number) {
    return HEADER_H + this.rows.start(row) - (row > this.frozenRows ? this.scrollY : 0);
  }

  private get frozenW() {
    return this.columns.start(this.frozenColumns + 1);
  }

  private get frozenH() {
    return this.rows.start(this.frozenRows + 1);
  }

  noteAt = (row: number, column: number) => (this.notes.length ? noteAt(this.notes, row, column) : undefined);

  jointAt = (row: number, column: number) => (this.joints.length ? jointAt(this.joints, row, column) : undefined);

  linkAt = (row: number, column: number) => this.links.get(cellKey(row, column));

  /** Liens de la plage, sauf ceux des formules. */
  linksIn = (r: Range) => [...this.links.values()].filter((l) => !l.dynamic && l.row >= r.r1 && l.row <= r.r2 && l.column >= r.c1 && l.column <= r.c2);

  listAt(row: number, column: number): List | undefined {
    return listAt(this.lists, row, column);
  }

  /** Case à cocher de la cellule : cochée ou non, `null` s'il n'y en a pas. */
  boxAt(row: number, column: number): boolean | null {
    if (this.listAt(row, column)?.check?.kind !== "case" || this.mergedAt(row, column)) return null;
    const content = this.book.getCellContent(this.sheet, row, column);
    if (!content) return false;
    // Une formule décide elle-même, et un autre texte reste écrit.
    if (content.startsWith("=") || this.book.getCellType(this.sheet, row, column) !== CELL_BOOLEAN) return null;
    return /^(vrai|true)$/i.test(content);
  }

  /** Coche ou décoche les cases de la sélection, d'après la cellule active. */
  toggleBoxes(): boolean {
    const { row, column } = this.cursor;
    const on = this.boxAt(row, column);
    if (on === null) return false;
    const { sheet, selection: s } = this;
    const cells: [number, number][] = [];
    // Bornée aux cases : la sélection peut couvrir la feuille entière.
    for (const list of this.lists) {
      if (list.check?.kind !== "case") continue;
      for (const r of list.ranges) {
        for (let y = Math.max(s.r1, r.r1); y <= Math.min(s.r2, r.r2); y++) {
          if (!this.rows.sizeOf(y)) continue;
          for (let x = Math.max(s.c1, r.c1); x <= Math.min(s.c2, r.c2); x++) if (this.boxAt(y, x) === on) cells.push([y, x]);
        }
      }
    }
    const write = () => cells.forEach(([y, x]) => this.book.setUserInput(sheet, y, x, on ? "FALSE" : "TRUE"));
    this.change(() => (cells.length > 1 ? group(this.book, write) : write()));
    return true;
  }

  /** Vrai si la cellule montre une flèche : liste, et assez de place. */
  private hasArrow(row: number, column: number) {
    return (
      this.lists.length > 0 &&
      this.columns.sizeOf(column) >= 2.5 * ARROW &&
      this.listAt(row, column)?.check === undefined &&
      !!this.listAt(row, column) &&
      !this.mergedAt(row, column)
    );
  }

  /** Vrai si la cellule est un titre de colonne filtrable. */
  hasFilter(row: number, column: number) {
    const r = this.filter?.range;
    return !!r && row === r.r1 && column >= r.c1 && column <= r.c2 && this.columns.sizeOf(column) >= ARROW + 4;
  }

  /** Rectangle d'une cellule à l'écran, en pixels CSS, pour l'éditeur. */
  cellBox(row: number, column: number) {
    const m = this.mergedAt(row, column);
    const range = m
      ? { r1: m.row, c1: m.column, r2: m.row + m.height - 1, c2: m.column + m.width - 1 }
      : { r1: row, c1: column, r2: row, c2: column };
    const { x, y, w, h } = this.rect(range);
    const z = this.zoom;
    const hidden =
      (column > this.frozenColumns && x + w <= this.headerW + this.frozenW) ||
      (row > this.frozenRows && y + h <= HEADER_H + this.frozenH);
    return { left: x * z, top: y * z, width: w * z, height: h * z, hidden };
  }

  /** Cellule où déposer un fichier, à cet endroit de la fenêtre. */
  fileTarget(x: number, y: number): { row: number; column: number; box: DOMRect } | null {
    const under = document.elementFromPoint(x, y);
    const view = this.scroller.getBoundingClientRect();
    if (!under || !this.scroller.parentElement!.contains(under) || x - view.left >= this.scroller.clientWidth || y - view.top >= this.scroller.clientHeight) return null;
    const hit = this.hit(x, y);
    if (!("row" in hit) || ["chart", "column", "row", "columnEdge", "rowEdge", "corner"].includes(hit.kind)) return null;
    const { row, column } = this.mergedAt(hit.row, hit.column) ?? hit;
    const { left, top, width, height } = this.cellBox(row, column);
    return { row, column, box: new DOMRect(view.left + left, view.top + top, width, height) };
  }

  /** Fait défiler jusqu'à la cellule. */
  reveal(row: number, column: number) {
    if (row + 20 > this.lastRow || column + 5 > this.lastColumn) {
      this.lastRow = Math.min(LAST_ROW, Math.max(this.lastRow, row + 100));
      this.lastColumn = Math.min(LAST_COLUMN, Math.max(this.lastColumn, column + 10));
      this.resizeSpacer();
    }
    const s = this.scroller;
    const z = this.zoom;
    if (column > this.frozenColumns) {
      const left = this.columns.start(column) - this.frozenW;
      const right = this.columns.start(column) + this.columns.sizeOf(column) + this.headerW - s.clientWidth / z;
      if (this.scrollX > left) s.scrollLeft = left * z;
      else if (this.scrollX < right) s.scrollLeft = Math.min(left, right) * z;
    }
    if (row > this.frozenRows) {
      const top = this.rows.start(row) - this.frozenH;
      const bottom = this.rows.start(row) + this.rows.sizeOf(row) + HEADER_H - s.clientHeight / z;
      if (this.scrollY > top) s.scrollTop = top * z;
      else if (this.scrollY < bottom) s.scrollTop = Math.min(top, bottom) * z;
    }
  }

  private hit(clientX: number, clientY: number): Hit {
    const box = this.scroller.getBoundingClientRect();
    const px = (clientX - box.left) / this.zoom;
    const py = (clientY - box.top) / this.zoom;
    const cx = px - this.headerW;
    const cy = py - HEADER_H;
    const column = this.columns.at(cx < this.frozenW ? Math.max(0, cx) : cx + this.scrollX);
    const row = this.rows.at(cy < this.frozenH ? Math.max(0, cy) : cy + this.scrollY);
    const at = { row, column };
    if (cx < 0 && cy < 0) return { kind: "corner", ...at };
    const near = 4 / this.zoom;
    if (cy < 0) {
      const left = this.x(column);
      if (px - left < near && column > 1) return { kind: "columnEdge", index: column - 1, ...at };
      if (left + this.columns.sizeOf(column) - px < near) return { kind: "columnEdge", index: column, ...at };
      return { kind: "column", ...at };
    }
    if (cx < 0) {
      const top = this.y(row);
      if (py - top < near && row > 1) return { kind: "rowEdge", index: row - 1, ...at };
      if (top + this.rows.sizeOf(row) - py < near) return { kind: "rowEdge", index: row, ...at };
      return { kind: "row", ...at };
    }
    const chart = this.chartAt(px, py);
    if (chart) return { ...chart, ...at };
    const s = this.rect(this.selection);
    if (Math.abs(px - s.x - s.w) < 6 / this.zoom && Math.abs(py - s.y - s.h) < 6 / this.zoom) {
      return { kind: "handle", ...at };
    }
    const edge = this.x(column) + this.columns.sizeOf(column);
    if (edge - px < ARROW && this.hasFilter(row, column)) return { kind: "filter", ...at };
    if (edge - px < ARROW && this.hasArrow(row, column)) return { kind: "list", ...at };
    const clip = this.clipBox(row, column);
    if (clip && px >= clip.x && px < clip.x + CLIP) return { kind: "clip", ...at };
    if (this.boxAt(row, column) !== null && Math.abs(px - (edge - this.columns.sizeOf(column) / 2)) < BOX * 0.8) return { kind: "box", ...at };
    return { kind: "cell", ...at };
  }

  /** Partie de la grille où un graphique se voit : une ancre dans les volets
      figés ne défile pas. */
  private chartClip(chart: ShownChart) {
    return {
      left: this.headerW + (chart.column > this.frozenColumns ? this.frozenW : 0),
      top: HEADER_H + (chart.row > this.frozenRows ? this.frozenH : 0),
    };
  }

  private chartAt(px: number, py: number) {
    // Le dernier dessiné est au-dessus.
    for (const chart of [...this.charts].reverse()) {
      const { x, y, w, h } = this.chartBox(chart);
      const clip = this.chartClip(chart);
      const near = chart.index === this.chosen ? 6 / this.zoom : 0;
      if (px < Math.max(clip.left, x - near) || py < Math.max(clip.top, y - near) || px > x + w + near || py > y + h + near) continue;
      const side = (p: number, size: number) => (!near ? 0 : p < near ? -1 : p > size - near ? 1 : 0);
      return { kind: "chart" as const, index: chart.index, across: side(px - x, w), down: side(py - y, h) };
    }
    return null;
  }

  // --- Sélection --------------------------------------------------------------------

  get cursor() {
    const { row, column } = this.book.getSelectedView();
    return { row, column };
  }

  get selection(): Range {
    const [r1, c1, r2, c2] = this.book.getSelectedView().range;
    return { r1: Math.min(r1, r2), c1: Math.min(c1, c2), r2: Math.max(r1, r2), c2: Math.max(c1, c2) };
  }

  /** Agrandit la plage pour ne pas couper une cellule fusionnée. */
  private withMerged(range: Range): Range {
    const r = { ...range };
    if ((r.r1 === 1 && r.r2 === LAST_ROW) || (r.c1 === 1 && r.c2 === LAST_COLUMN)) return r;
    for (let again = true; again; ) {
      again = false;
      for (const m of this.merged) {
        const r2 = m.row + m.height - 1;
        const c2 = m.column + m.width - 1;
        if (m.row > r.r2 || r2 < r.r1 || m.column > r.c2 || c2 < r.c1) continue;
        if (m.row < r.r1 || r2 > r.r2 || m.column < r.c1 || c2 > r.c2) {
          r.r1 = Math.min(r.r1, m.row);
          r.c1 = Math.min(r.c1, m.column);
          r.r2 = Math.max(r.r2, r2);
          r.c2 = Math.max(r.c2, c2);
          again = true;
        }
      }
    }
    return r;
  }

  select(row: number, column: number, range?: Range, reveal = true) {
    const m = this.mergedAt(row, column);
    const r = m?.row ?? row;
    const c = m?.column ?? column;
    const all = this.withMerged(range ?? { r1: r, c1: c, r2: r, c2: c });
    this.chosen = null;
    this.book.setSelectedCell(r, c);
    this.book.setSelectedRange(all.r1, all.c1, all.r2, all.c2);
    if (reveal) this.reveal(r, c);
    this.events.onSelect();
    this.draw();
  }

  /** Étend la sélection de la cellule active jusqu'à cette cellule. */
  extendTo(row: number, column: number, reveal = true) {
    const { row: r, column: c } = this.cursor;
    this.select(
      r,
      c,
      { r1: Math.min(r, row), c1: Math.min(c, column), r2: Math.max(r, row), c2: Math.max(c, column) },
      false,
    );
    if (reveal) this.reveal(row, column);
  }

  private step(axis: Axis, from: number, by: number) {
    let i = from + by;
    while (i >= 1 && i <= axis.count && axis.sizeOf(i) === 0) i += Math.sign(by);
    return i >= 1 && i <= axis.count ? i : from;
  }

  /** Suites de lignes visibles entre deux lignes. */
  visibleRows(first: number, last: number): [number, number][] {
    const runs: [number, number][] = [];
    // Au-delà des lignes connues, rien n'est masqué.
    const end = Math.min(last, Math.max(first, this.lastRow));
    for (let row = first; row <= end; row++) {
      if (this.rows.sizeOf(row) === 0) continue;
      const run = runs.at(-1);
      if (run && run[1] === row - 1) run[1] = row;
      else runs.push([row, row]);
    }
    const run = runs.at(-1);
    if (last > end && run) run[1] === end ? (run[1] = last) : runs.push([end + 1, last]);
    return runs;
  }

  openFilter = (column: number) => this.events.onFilter(column);

  /** Ligne visible suivante. */
  nextRow = (row: number) => this.step(this.rows, row, 1);

  move(dRow: number, dColumn: number, extend = false) {
    const { row, column } = this.cursor;
    if (extend) {
      // Le coin opposé à la cellule active se déplace.
      const s = this.selection;
      const m = this.mergedAt(row, column);
      const bottom = m ? m.row + m.height - 1 : row;
      const right = m ? m.column + m.width - 1 : column;
      const r = s.r2 > bottom ? s.r2 : s.r1;
      const c = s.c2 > right ? s.c2 : s.c1;
      this.extendTo(dRow ? this.step(this.rows, r, dRow) : r, dColumn ? this.step(this.columns, c, dColumn) : c);
      return;
    }
    const m = this.mergedAt(row, column);
    const fromRow = m && dRow > 0 ? m.row + m.height - 1 : row;
    const fromColumn = m && dColumn > 0 ? m.column + m.width - 1 : column;
    this.select(
      dRow ? this.step(this.rows, fromRow, dRow) : row,
      dColumn ? this.step(this.columns, fromColumn, dColumn) : column,
    );
  }

  /** Touches de déplacement. Renvoie vrai si la touche a servi. */
  key(event: KeyboardEvent): boolean {
    const { shiftKey: shift } = event;
    const jump = event.metaKey || event.ctrlKey;
    if (event.altKey) return false;
    const arrows: Record<string, [number, number]> = {
      ArrowUp: [-1, 0],
      ArrowDown: [1, 0],
      ArrowLeft: [0, -1],
      ArrowRight: [0, 1],
    };
    const arrow = arrows[event.key];
    if (arrow && jump) {
      if (shift) this.book.onExpandSelectedRangeToEdge(event.key);
      else this.book.onNavigateToEdgeInDirection(event.key);
      const { row, column } = this.cursor;
      const s = this.selection;
      if (shift) this.reveal(s.r2 > row ? s.r2 : s.r1, s.c2 > column ? s.c2 : s.c1);
      else this.reveal(row, column);
      this.events.onSelect();
      this.draw();
      return true;
    }
    if (arrow) {
      this.move(arrow[0], arrow[1], shift);
      return true;
    }
    const page = Math.max(1, Math.floor((this.scroller.clientHeight / this.zoom - HEADER_H - this.frozenH) / 25) - 1);
    const { row, column } = this.cursor;
    const go = (r: number, c: number) => (shift ? this.extendTo(r, c) : this.select(r, c));
    const s = this.selection;
    const farRow = shift ? (s.r2 > row ? s.r2 : s.r1) : row;
    switch (event.key) {
      case "PageDown":
        go(Math.min(LAST_ROW, farRow + page), column);
        return true;
      case "PageUp":
        go(Math.max(1, farRow - page), column);
        return true;
      case "Home":
        go(jump ? 1 : row, 1);
        return true;
      case "End": {
        const end = this.usedCorner();
        go(jump ? end.row : row, end.column);
        return true;
      }
    }
    return false;
  }

  // --- Souris -------------------------------------------------------------------------

  private listenMouse() {
    const s = this.scroller;
    const inScrollbar = (e: MouseEvent) => {
      const box = s.getBoundingClientRect();
      return e.clientX - box.left >= s.clientWidth || e.clientY - box.top >= s.clientHeight;
    };
    s.addEventListener("mousemove", (e) => {
      if (e.buttons) return;
      const hit = this.hit(e.clientX, e.clientY);
      const { kind } = hit;
      if (hit.kind === "chart") {
        const { across, down } = hit;
        this.events.onLink(null, false);
        this.events.onNote(null);
        this.events.onJoint(null, false);
        s.style.cursor = across && down ? (across === down ? "nwse-resize" : "nesw-resize") : across ? "ew-resize" : down ? "ns-resize" : "default";
        this.events.onHover(this.zoneAt(hit.index, e), e);
        return;
      }
      this.events.onHover(null, e);
      const cell = "row" in hit && "column" in hit && !["column", "row", "columnEdge", "rowEdge", "corner"].includes(kind) ? (this.mergedAt(hit.row, hit.column) ?? hit) : null;
      const note = cell && this.noteAt(cell.row, cell.column);
      this.events.onNote(note ? { row: cell.row, column: cell.column, text: note.text } : null);
      const joint = cell && this.jointAt(cell.row, cell.column);
      this.events.onJoint(joint ? { row: cell.row, column: cell.column, files: joint.files } : null, false);
      this.events.onLink(kind === "cell" ? (this.linkAt(hit.row, hit.column) ?? null) : null, false);
      s.style.cursor =
        kind === "columnEdge" ? "col-resize" : kind === "rowEdge" ? "row-resize" : kind === "handle" ? "crosshair" : kind === "list" || kind === "filter" || kind === "box" || kind === "clip" ? "pointer" : "cell";
    });
    s.addEventListener("mouseleave", (e) => {
      this.events.onHover(null, e);
      this.events.onLink(null, false);
      this.events.onNote(null);
      this.events.onJoint(null, false);
    });
    s.addEventListener("mousedown", (e) => {
      if (e.button !== 0 || inScrollbar(e)) return;
      // Garde le clavier dans l'éditeur.
      e.preventDefault();
      const hit = this.hit(e.clientX, e.clientY);
      const link = hit.kind === "cell" && (isMac ? e.metaKey : e.ctrlKey) ? this.linkAt(hit.row, hit.column) : undefined;
      const clip = hit.kind === "clip" && !e.shiftKey && !this.events.onPoint(this.rangeOf(hit), true) ? (this.mergedAt(hit.row, hit.column) ?? hit) : null;
      if (link) this.events.onLink(link, true);
      else if (clip) {
        this.select(hit.row, hit.column, undefined, false);
        this.events.onJoint({ row: clip.row, column: clip.column, files: this.jointAt(clip.row, clip.column)!.files }, true);
      } else if (hit.kind === "chart") this.dragChart(e, hit);
      else if (hit.kind === "columnEdge" || hit.kind === "rowEdge") this.dragEdge(e, hit.kind, hit.index);
      else if (hit.kind === "handle") this.dragFill();
      else if (hit.kind === "list" && !e.shiftKey && !this.events.onPoint(this.rangeOf(hit), true)) {
        const { row, column } = this.cursor;
        if (row !== hit.row || column !== hit.column) this.select(hit.row, hit.column, undefined, false);
        this.events.onList();
      } else if (hit.kind === "box" && !e.shiftKey && !this.events.onPoint(this.rangeOf(hit), true)) {
        this.select(hit.row, hit.column, undefined, false);
        this.toggleBoxes();
      } else if (hit.kind === "filter" && !e.shiftKey && !this.events.onPoint(this.rangeOf(hit), true)) {
        this.select(hit.row, hit.column, undefined, false);
        // Au relâchement : l'appui fermerait aussitôt la fenêtre du filtre.
        this.drag(() => {}, () => this.events.onFilter(hit.column));
      } else this.dragSelection(e, hit);
    });
    s.addEventListener("dblclick", (e) => {
      if (inScrollbar(e)) return;
      const hit = this.hit(e.clientX, e.clientY);
      if (hit.kind === "chart") this.events.onChart();
      else if (hit.kind === "columnEdge") this.fitColumns(hit.index);
      else if (hit.kind === "rowEdge") this.fitRows(hit.index);
      else if (hit.kind === "cell") this.events.onEdit();
    });
    s.addEventListener("contextmenu", (e) => {
      if (inScrollbar(e)) return;
      e.preventDefault();
      const hit = this.hit(e.clientX, e.clientY);
      if (hit.kind === "chart") {
        this.chosen = hit.index;
        this.draw();
        this.events.onMenu(e, hit);
        return;
      }
      const r = this.selection;
      const inside =
        hit.kind === "column"
          ? r.r2 === LAST_ROW && hit.column >= r.c1 && hit.column <= r.c2
          : hit.kind === "row"
            ? r.c2 === LAST_COLUMN && hit.row >= r.r1 && hit.row <= r.r2
            : hit.row >= r.r1 && hit.row <= r.r2 && hit.column >= r.c1 && hit.column <= r.c2;
      if (!inside) this.selectHit(hit, false);
      this.events.onMenu(e, hit);
    });
  }

  private zoneAt(index: number, e: MouseEvent): ChartZone | null {
    const box = this.scroller.getBoundingClientRect();
    const px = (e.clientX - box.left) / this.zoom;
    const py = (e.clientY - box.top) / this.zoom;
    return this.zones.get(index)?.find((z) => px >= z.x && px <= z.x + z.w && py >= z.y && py <= z.y + z.h) ?? null;
  }

  /** Déplace le graphique, ou le redimensionne par un bord. */
  private dragChart(event: MouseEvent, { index, across, down }: Extract<Hit, { kind: "chart" }>) {
    this.chosen = index;
    this.draw();
    this.events.onHover(null, event);
    const chart = this.chart;
    if (!chart) return;
    // Position dans la feuille, sans le défilement.
    const start = { x: this.columns.start(chart.column) + chart.dx, y: this.rows.start(chart.row) + chart.dy, w: chart.w, h: chart.h };
    const scroll = [this.scrollX, this.scrollY];
    let next = start;
    this.drag(
      (_, e) => {
        const dx = (e.clientX - event.clientX) / this.zoom + (chart.column > this.frozenColumns ? this.scrollX - scroll[0] : 0);
        const dy = (e.clientY - event.clientY) / this.zoom + (chart.row > this.frozenRows ? this.scrollY - scroll[1] : 0);
        if (!this.moving && Math.abs(dx) + Math.abs(dy) < 3) return;
        const w = Math.max(160, start.w + across * dx);
        const h = Math.max(110, start.h + down * dy);
        next = across || down
          ? { w, h, x: across < 0 ? Math.max(0, start.x + start.w - w) : start.x, y: down < 0 ? Math.max(0, start.y + start.h - h) : start.y }
          : { w, h, x: Math.max(0, start.x + dx), y: Math.max(0, start.y + dy) };
        const now = this.chartBox(chart);
        this.moving = { ...next, x: now.x + next.x - start.x, y: now.y + next.y - start.y };
        this.draw();
      },
      () => {
        if (!this.moving) return;
        this.moving = null;
        const column = this.columns.at(next.x);
        const row = this.rows.at(next.y);
        const place = { row, column, dx: next.x - this.columns.start(column), dy: next.y - this.rows.start(row), w: next.w, h: next.h };
        this.change(() => placeChart(this.book, this.sheet, chart, place));
      },
    );
  }

  /** Suit la souris jusqu'au relâchement, et fait défiler au bord. */
  private drag(move: (hit: Hit, event: MouseEvent) => void, end: () => void) {
    let last: MouseEvent | null = null;
    const follow = () => {
      if (!last) return;
      const box = this.scroller.getBoundingClientRect();
      const dx = last.clientX > box.left + this.scroller.clientWidth ? 1 : last.clientX < box.left ? -1 : 0;
      const dy = last.clientY > box.top + this.scroller.clientHeight ? 1 : last.clientY < box.top ? -1 : 0;
      if (dx || dy) this.scroller.scrollBy(dx * 30, dy * 25);
      if (dx || dy) move(this.hitInside(last), last);
    };
    const timer = window.setInterval(follow, 40);
    const onMove = (e: MouseEvent) => {
      last = e;
      move(this.hitInside(e), e);
    };
    const onUp = () => {
      clearInterval(timer);
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      end();
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  }

  private hitInside(e: MouseEvent): Hit {
    const box = this.scroller.getBoundingClientRect();
    return this.hit(
      Math.max(box.left + 1, Math.min(e.clientX, box.left + this.scroller.clientWidth - 2)),
      Math.max(box.top + 1, Math.min(e.clientY, box.top + this.scroller.clientHeight - 2)),
    );
  }

  private rangeOf(hit: Hit): Range {
    const { row, column } = hit;
    if (hit.kind === "corner") return { r1: 1, c1: 1, r2: LAST_ROW, c2: LAST_COLUMN };
    if (hit.kind === "column") return { r1: 1, c1: column, r2: LAST_ROW, c2: column };
    if (hit.kind === "row") return { r1: row, c1: 1, r2: row, c2: LAST_COLUMN };
    return { r1: row, c1: column, r2: row, c2: column };
  }

  private selectHit(hit: Hit, extend: boolean) {
    const range = this.rangeOf(hit);
    if (extend) {
      const { row, column } = this.cursor;
      this.select(row, column, union(this.rangeOf({ ...hit, row, column }), range), false);
    } else this.select(range.r1, range.c1, hit.kind === "cell" || hit.kind === "list" || hit.kind === "filter" || hit.kind === "box" ? undefined : range, false);
  }

  private dragSelection(event: MouseEvent, first: Hit) {
    const { kind } = first;
    const start = this.rangeOf(first);
    // Formule en cours : le clic cite la plage au lieu de changer la sélection.
    if (this.events.onPoint(start, false)) {
      let range = start;
      this.drag(
        (hit) => {
          range = union(start, this.rangeOf({ ...hit, kind } as Hit));
          this.events.onPoint(range, false);
        },
        () => this.events.onPoint(range, true),
      );
      return;
    }
    this.selectHit(first, event.shiftKey);
    const { row, column } = this.cursor;
    const anchor = event.shiftKey ? this.rangeOf({ ...first, row, column }) : start;
    let key = "";
    this.drag(
      (hit) => {
        const range = union(anchor, this.rangeOf({ ...hit, kind } as Hit));
        const next = JSON.stringify(range);
        if (next === key) return;
        key = next;
        this.select(row, column, range, false);
      },
      () => {},
    );
  }

  private dragEdge(event: MouseEvent, kind: "columnEdge" | "rowEdge", index: number) {
    const column = kind === "columnEdge";
    const axis = column ? this.columns : this.rows;
    const from = column ? event.clientX : event.clientY;
    const start = column ? this.x(index) : this.y(index);
    const size = axis.sizeOf(index);
    let next = size;
    this.drag(
      (_, e) => {
        next = Math.max(8, Math.round(size + ((column ? e.clientX : e.clientY) - from) / this.zoom));
        this.guide = { axis: column ? "column" : "row", position: start + next };
        this.draw();
      },
      () => {
        this.guide = null;
        if (next !== size) this.resize(column, index, next);
        else this.draw();
      },
    );
  }

  /** Redimensionne, avec toute la sélection si l'en-tête en fait partie. */
  private resize(column: boolean, index: number, size: number) {
    const s = this.selection;
    const sheet = this.sheet;
    this.adjust(() => {
      if (column) {
        const all = s.r1 === 1 && s.r2 === LAST_ROW && index >= s.c1 && index <= s.c2;
        this.book.setColumnsWidth(sheet, all ? s.c1 : index, all ? s.c2 : index, size);
      } else {
        const all = s.c1 === 1 && s.c2 === LAST_COLUMN && index >= s.r1 && index <= s.r2;
        this.book.setRowsHeight(sheet, all ? s.r1 : index, all ? s.r2 : index, size);
      }
    });
  }

  private dragFill() {
    const source = this.selection;
    this.drag(
      (hit) => {
        const down = Math.max(hit.row - source.r2, source.r1 - hit.row, 0);
        const across = Math.max(hit.column - source.c2, source.c1 - hit.column, 0);
        this.fill =
          !down && !across
            ? null
            : down >= across
              ? { ...source, r1: Math.min(source.r1, hit.row), r2: Math.max(source.r2, hit.row) }
              : { ...source, c1: Math.min(source.c1, hit.column), c2: Math.max(source.c2, hit.column) };
        this.draw();
      },
      () => {
        const target = this.fill;
        this.fill = null;
        if (!target) return this.draw();
        const area = {
          sheet: this.sheet,
          row: source.r1,
          column: source.c1,
          width: source.c2 - source.c1 + 1,
          height: source.r2 - source.r1 + 1,
        };
        const fill = () => {
          if (target.r2 > source.r2) this.book.autoFillRows(area, target.r2);
          else if (target.r1 < source.r1) this.book.autoFillRows(area, target.r1);
          else if (target.c2 > source.c2) this.book.autoFillColumns(area, target.c2);
          else this.book.autoFillColumns(area, target.c1);
        };
        this.change(() =>
          group(this.book, () => {
            fill();
            fillLists(this.book, this.sheet, source, target);
          }),
        );
        this.select(source.r1, source.c1, target, false);
      },
    );
  }

  /** Modifie le classeur, puis relit et redessine la feuille. `changed` : faux
      si l'action n'a finalement rien modifié. */
  change(action: () => void, changed = () => true) {
    if (this.events.mayChange()) this.adjust(action, changed);
  }

  /** Comme `change`, pour ce qui aide à lire : permis même en consultation. */
  adjust(action: () => void, changed = () => true) {
    this.run(() => tagged(this.book, action), changed);
  }

  /** Annule ou rétablit. Renvoie la feuille à montrer. */
  history(redo: boolean): number | null {
    let sheet: number | null = null;
    this.run(() => (sheet = step(this.book, redo)));
    return sheet;
  }

  private run(action: () => void, changed = () => true) {
    try {
      action();
      // Le bouton Filtre de la barre d'outils en dépend.
      this.filter = readFilter(this.book, this.sheet);
      if (changed()) this.events.onChange();
    } catch (error) {
      this.events.onError(error);
    }
    this.reload();
  }

  // --- Ajustement au contenu -----------------------------------------------------------

  fitColumns(index?: number) {
    const s = this.selection;
    const inside = index === undefined || (s.r2 === LAST_ROW && index >= s.c1 && index <= s.c2);
    const from = inside ? s.c1 : index!;
    const to = Math.min(inside ? s.c2 : index!, this.lastColumn);
    const sheet = this.sheet;
    this.adjust(() => {
      for (let c = from; c <= to; c++) {
        let width = 0;
        // Les 2 000 premières lignes remplies suffisent à choisir une largeur.
        for (const row of this.book.getRowsWithData(sheet, c).slice(0, 2000)) {
          const m = this.mergedAt(row, c);
          if (m && m.width > 1) continue;
          this.ctx.font = fontOf(this.book.getCellStyle(sheet, row, c).style);
          for (const line of this.book.getFormattedCellValue(sheet, row, c).split("\n")) {
            width = Math.max(width, this.ctx.measureText(line).width);
          }
        }
        if (width) this.book.setColumnsWidth(sheet, c, c, Math.ceil(width) + 2 * PADDING + 4);
      }
    });
  }

  /** Élargit les colonnes dont un nombre ne tient plus, sur toute la feuille ou
      dans une plage. Sert après un changement de police ou un collage. */
  widenNumbers(range?: Range) {
    const sheet = this.sheet;
    for (let c = range?.c1 ?? 1; c <= Math.min(range?.c2 ?? this.lastColumn, this.lastColumn); c++) {
      const now = this.columns.sizeOf(c);
      if (!now) continue;
      let width = 0;
      for (const row of this.book.getRowsWithData(sheet, c).slice(0, 2000)) {
        if (this.book.getCellType(sheet, row, c) !== CELL_NUMBER || this.mergedAt(row, c)) continue;
        this.ctx.font = fontOf(this.book.getCellStyle(sheet, row, c).style);
        width = Math.max(width, this.ctx.measureText(this.book.getFormattedCellValue(sheet, row, c)).width);
      }
      if (width + 2 * PADDING > now) this.book.setColumnsWidth(sheet, c, c, Math.ceil(width) + 2 * PADDING + 2);
    }
    this.reload();
  }

  /** Élargit les colonnes dont le titre serait caché par le bouton du filtre. */
  widenTitles({ r1, c1, c2 }: Range) {
    for (let c = c1; c <= c2; c++) {
      if (this.mergedAt(r1, c) || !this.columns.sizeOf(c)) continue;
      const { style } = this.book.getCellStyle(this.sheet, r1, c);
      if (style.alignment?.wrap_text) continue;
      this.ctx.font = fontOf(style);
      const width = Math.ceil(this.ctx.measureText(this.book.getFormattedCellValue(this.sheet, r1, c)).width) + ARROW + PADDING + 4;
      // Un titre très long ne doit pas repousser le reste du tableau.
      if (width > this.columns.sizeOf(c) && width < 260) this.book.setColumnsWidth(this.sheet, c, c, width);
    }
  }

  /** `grow` : agrandit seulement, sans réduire une hauteur choisie. */
  fitRows(index?: number, grow = false) {
    const s = this.selection;
    const inside = index === undefined || (s.c2 === LAST_COLUMN && index >= s.r1 && index <= s.r2);
    const from = inside ? s.r1 : index!;
    const to = Math.min(inside ? s.r2 : index!, this.lastRow);
    const sheet = this.sheet;
    this.adjust(() => {
      for (let row = from; row <= to; row++) {
        let height = grow ? this.rows.sizeOf(row) : 25;
        for (const c of this.book.getColumnsWithData(sheet, row)) {
          const m = this.mergedAt(row, c);
          if (m && m.height > 1) continue;
          const { style } = this.book.getCellStyle(sheet, row, c);
          this.ctx.font = fontOf(style);
          const width = this.columns.sizeOf(c) - 2 * PADDING;
          const lines = this.lines(this.book.getFormattedCellValue(sheet, row, c), style, width);
          height = Math.max(height, Math.ceil(lines.length * lineHeight(style)) + ROW_GAP);
        }
        if (height !== this.rows.sizeOf(row)) this.book.setRowsHeight(sheet, row, row, height);
      }
    });
  }

  /** Agrandit, dans toutes les feuilles, les lignes trop basses pour leur texte
      et les colonnes trop étroites pour leurs nombres. */
  growAll() {
    const { book } = this;
    let left = 20000;
    for (let sheet = 0; sheet < book.getWorksheetsProperties().length; sheet++) {
      const merged = book.getMergedCells(sheet);
      for (const c of usedColumns(book, sheet)) {
        let width = 0;
        for (const row of book.getRowsWithData(sheet, c)) {
          if (!left--) return;
          const { style } = book.getCellStyle(sheet, row, c);
          const height = Math.ceil(lineHeight(style)) + ROW_GAP;
          const now = book.getRowHeight(sheet, row);
          // Une ligne masquée le reste.
          if (now && height > now) book.setRowsHeight(sheet, row, row, height);
          if (book.getCellType(sheet, row, c) !== CELL_NUMBER || merged.some((m) => m.row === row && m.column === c)) continue;
          this.ctx.font = fontOf(style);
          width = Math.max(width, this.ctx.measureText(book.getFormattedCellValue(sheet, row, c)).width);
        }
        const now = book.getColumnWidth(sheet, c);
        if (now && width + 2 * PADDING > now) book.setColumnsWidth(sheet, c, c, Math.ceil(width) + 2 * PADDING + 2);
      }
    }
  }

  // --- Dessin ---------------------------------------------------------------------------

  draw() {
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      if (this.rows) this.paint();
    });
  }

  private paint() {
    const { ctx, canvas, scroller, zoom } = this;
    const root = document.documentElement;
    this.colors = root.dataset.theme === "dark" && !root.classList.contains("page-light") ? DARK : LIGHT;
    const w = scroller.clientWidth;
    const h = scroller.clientHeight;
    this.dpr = window.devicePixelRatio || 1;
    const pw = Math.round(w * this.dpr);
    const ph = Math.round(h * this.dpr);
    if (canvas.width !== pw || canvas.height !== ph) {
      canvas.width = pw;
      canvas.height = ph;
      canvas.style.width = `${w}px`;
      canvas.style.height = `${h}px`;
    }
    const W = w / zoom;
    const H = h / zoom;
    ctx.setTransform(this.dpr * zoom, 0, 0, this.dpr * zoom, 0, 0);
    ctx.fillStyle = this.colors.page;
    ctx.fillRect(0, 0, W, H);

    const fx = this.headerW + this.frozenW;
    const fy = HEADER_H + this.frozenH;
    const c0 = this.columns.at(this.scrollX + this.frozenW);
    const c1 = this.columns.at(this.scrollX + W - this.headerW);
    const r0 = this.rows.at(this.scrollY + this.frozenH);
    const r1 = this.rows.at(this.scrollY + H - HEADER_H);
    const { frozenRows: fr, frozenColumns: fc } = this;
    const main = { r1: r0, c1: c0, r2: r1, c2: c1 };
    this.paintPart(main, fx, fy, W, H);
    if (fr) this.paintPart({ ...main, r1: 1, r2: fr }, fx, HEADER_H, W, fy);
    if (fc) this.paintPart({ ...main, c1: 1, c2: fc }, this.headerW, fy, fx, H);
    if (fr && fc) this.paintPart({ r1: 1, c1: 1, r2: fr, c2: fc }, this.headerW, HEADER_H, fx, fy);

    ctx.fillStyle = "#9aa3ad";
    if (fr) ctx.fillRect(0, fy - 1, W, 1.5);
    if (fc) ctx.fillRect(fx - 1, 0, 1.5, H);
    this.paintCharts(W, H);
    this.paintHeaders(main, fx, fy, W, H);
    if (this.guide) {
      ctx.fillStyle = this.colors.accent;
      if (this.guide.axis === "column") ctx.fillRect(this.guide.position - 1, 0, 2, H);
      else ctx.fillRect(0, this.guide.position - 1, W, 2);
    }
  }

  private paintCharts(W: number, H: number) {
    const { ctx } = this;
    this.zones.clear();
    for (const chart of this.charts) {
      const chosen = chart.index === this.chosen;
      const box = (chosen && this.moving) || this.chartBox(chart);
      const { left, top } = this.chartClip(chart);
      if (box.x > W || box.y > H || box.x + box.w < left || box.y + box.h < top) continue;
      ctx.save();
      ctx.beginPath();
      ctx.rect(left, top, W - left, H - top);
      ctx.clip();
      this.zones.set(chart.index, this.paintChart(chart, box));
      if (chosen) {
        ctx.strokeStyle = this.colors.accent;
        ctx.lineWidth = 2;
        ctx.strokeRect(box.x, box.y, box.w, box.h);
        for (const fx of [0, 0.5, 1]) {
          for (const fy of [0, 0.5, 1]) {
            if (fx === 0.5 && fy === 0.5) continue;
            const x = box.x + fx * box.w;
            const y = box.y + fy * box.h;
            ctx.fillStyle = this.colors.page;
            ctx.fillRect(x - 5, y - 5, 10, 10);
            ctx.fillStyle = this.colors.accent;
            ctx.fillRect(x - 3.5, y - 3.5, 7, 7);
          }
        }
      }
      ctx.restore();
    }
  }

  /** Dessine un volet : un quart de la fenêtre quand lignes et colonnes sont figées. */
  private paintPart(part: Range, left: number, top: number, right: number, bottom: number) {
    if (right <= left || bottom <= top) return;
    // Feuille défilée, les colonnes figées et les autres ne sont plus voisines :
    // chaque volet s'arrête alors à la limite.
    const fixed = this.frozenColumns;
    const apart = fixed > 0 && this.scrollX > 0;
    this.ctx.save();
    this.paintCells(part, { left, top, right, bottom }, {
      first: apart && part.c1 > fixed ? fixed + 1 : 1,
      last: apart && part.c2 <= fixed ? part.c2 : LAST_COLUMN,
      gridLines: this.book.getShowGridLines(this.sheet),
    });
    this.paintFilters(part);
    this.paintNotes(part);
    this.paintClips(part);
    this.paintSelection();
    this.ctx.restore();
  }

  /** Surligne les résultats de la recherche. */
  protected override paintBehind(part: Range) {
    if (!this.found.size) return;
    this.ctx.fillStyle = "#ffe08a";
    for (let r = part.r1; r <= part.r2; r++) {
      for (let c = part.c1; c <= part.c2; c++) {
        if (!this.found.has(cellKey(r, c))) continue;
        this.ctx.fillRect(this.x(c), this.y(r), this.columns.sizeOf(c) - 1, this.rows.sizeOf(r) - 1);
      }
    }
  }

  /** Une flèche prend sa place à droite ; un nombre garde toute la largeur. */
  protected override buttonWidth(row: number, column: number, type: number) {
    const button = this.hasFilter(row, column) || (type !== CELL_NUMBER && this.hasArrow(row, column)) ? ARROW - PADDING : 0;
    return button + (type !== CELL_NUMBER && this.jointAt(row, column) ? CLIP : 0);
  }

  /** Place du trombone d'une cellule, à gauche de ses autres boutons. */
  private clipBox(row: number, column: number) {
    const cell = this.mergedAt(row, column) ?? { row, column };
    if (!this.jointAt(cell.row, cell.column)) return null;
    const { x, y, w, h } = this.rect("width" in cell ? { r1: cell.row, r2: cell.row + cell.height - 1, c1: cell.column, c2: cell.column + cell.width - 1 } : { r1: row, r2: row, c1: column, c2: column });
    const button = this.hasFilter(row, column) || this.hasArrow(row, column) ? ARROW : 0;
    return { x: x + w - button - CLIP - 1, y: y + h / 2 };
  }

  /** Un trombone marque les cellules qui ont des fichiers joints. En couleur, il
      dit qu'un original a changé. */
  private paintClips(part: Range) {
    const { ctx } = this;
    for (const { ranges, files } of this.joints) {
      const changed = files.some((f) => changedOriginal(f.id));
      for (const r of ranges) {
        for (let row = Math.max(r.r1, part.r1); row <= Math.min(r.r2, part.r2); row++) {
          if (this.rows.sizeOf(row) < 10) continue;
          for (let c = Math.max(r.c1, part.c1); c <= Math.min(r.c2, part.c2); c++) {
            const box = this.columns.sizeOf(c) >= CLIP && this.clipBox(row, c);
            if (!box) continue;
            const x = box.x + CLIP / 2;
            const { y } = box;
            if (changed) {
              ctx.fillStyle = "#d9822b";
              ctx.beginPath();
              ctx.arc(x, y, 8, 0, 2 * Math.PI);
              ctx.fill();
            }
            ctx.save();
            ctx.translate(x, y);
            ctx.rotate(Math.PI / 5);
            ctx.strokeStyle = changed ? "#ffffff" : this.colors.accent;
            ctx.lineWidth = 1.3;
            ctx.beginPath();
            ctx.moveTo(2.8, -2);
            ctx.lineTo(2.8, 2.6);
            ctx.arc(0, 2.6, 2.8, 0, Math.PI);
            ctx.lineTo(-2.8, -3.4);
            ctx.arc(-0.9, -3.4, 1.9, Math.PI, 2 * Math.PI);
            ctx.lineTo(1, 2);
            ctx.stroke();
            ctx.restore();
          }
        }
      }
    }
  }

  /** Boutons de filtre de la ligne de titres : trois traits, ou un entonnoir
      plein quand la colonne est filtrée. */
  private paintFilters(part: Range) {
    if (!this.filter) return;
    const { ctx } = this;
    const { range, columns } = this.filter;
    if (range.r1 < part.r1 || range.r1 > part.r2) return;
    const h = this.rows.sizeOf(range.r1);
    if (h < 10) return;
    for (let c = Math.max(part.c1, range.c1); c <= Math.min(part.c2, range.c2); c++) {
      if (!this.hasFilter(range.r1, c)) continue;
      const on = columns.has(c);
      const x = this.x(c) + this.columns.sizeOf(c) - ARROW / 2 - 1;
      const y = this.y(range.r1) + h / 2;
      const side = Math.min(ARROW - 2, h - 4);
      ctx.fillStyle = on ? this.colors.accent : this.colors.header;
      ctx.fillRect(x - side / 2, y - side / 2, side, side);
      ctx.fillStyle = on ? this.colors.page : this.colors.headerInk;
      if (on) {
        ctx.beginPath();
        ctx.moveTo(x - 4.5, y - 4);
        ctx.lineTo(x + 4.5, y - 4);
        ctx.lineTo(x + 1.2, y);
        ctx.lineTo(x + 1.2, y + 4);
        ctx.lineTo(x - 1.2, y + 4);
        ctx.lineTo(x - 1.2, y);
        ctx.fill();
      } else {
        ctx.fillRect(x - 4.5, y - 3.5, 9, 1.3);
        ctx.fillRect(x - 3, y - 0.6, 6, 1.3);
        ctx.fillRect(x - 1.5, y + 2.3, 3, 1.3);
      }
    }
  }

  /** Un petit coin marque les cellules qui ont une note. */
  private paintNotes(part: Range) {
    const { ctx } = this;
    ctx.fillStyle = "#d9822b";
    for (const { ranges } of this.notes) {
      for (const r of ranges) {
        for (let row = Math.max(r.r1, part.r1); row <= Math.min(r.r2, part.r2); row++) {
          if (!this.rows.sizeOf(row)) continue;
          for (let c = Math.max(r.c1, part.c1); c <= Math.min(r.c2, part.c2); c++) {
            if (!this.columns.sizeOf(c)) continue;
            const m = this.mergedAt(row, c);
            const box = this.rect(m ? { r1: row, r2: row, c1: c, c2: m.column + m.width - 1 } : { r1: row, r2: row, c1: c, c2: c });
            const x = box.x + box.w - 1;
            ctx.beginPath();
            ctx.moveTo(x - 7, box.y);
            ctx.lineTo(x, box.y);
            ctx.lineTo(x, box.y + 7);
            ctx.fill();
          }
        }
      }
    }
  }

  /** Flèches des cellules à liste déroulante. */
  protected override paintArrows(part: Range) {
    if (!this.lists.length) return;
    const { ctx } = this;
    const at = this.cursor;
    ctx.lineWidth = 1.5;
    ctx.lineCap = ctx.lineJoin = "round";
    for (let r = part.r1; r <= part.r2; r++) {
      const h = this.rows.sizeOf(r);
      if (h < 10) continue;
      for (let c = part.c1; c <= part.c2; c++) {
        if (!this.hasArrow(r, c)) continue;
        const x = this.x(c) + this.columns.sizeOf(c) - ARROW / 2 - 1;
        const y = this.y(r) + h / 2;
        ctx.strokeStyle = r === at.row && c === at.column ? this.colors.accent : "#9aa3ad";
        ctx.beginPath();
        ctx.moveTo(x - 3.5, y - 1.5);
        ctx.lineTo(x, y + 2);
        ctx.lineTo(x + 3.5, y - 1.5);
        ctx.stroke();
      }
    }
    ctx.lineCap = "butt";
    ctx.lineJoin = "miter";
  }

  private outline(range: Range, color: string, width: number, dash: number[] = []) {
    const { ctx } = this;
    const { x, y, w, h } = this.rect(range);
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.setLineDash(dash);
    ctx.strokeRect(x - 0.5, y - 0.5, w, h);
    ctx.setLineDash([]);
  }

  private paintSelection() {
    const { ctx } = this;
    const s = this.selection;
    const { row, column } = this.cursor;
    const m = this.mergedAt(row, column);
    const active = m
      ? { r1: m.row, c1: m.column, r2: m.row + m.height - 1, c2: m.column + m.width - 1 }
      : { r1: row, c1: column, r2: row, c2: column };
    const all = this.rect(s);
    if (JSON.stringify(s) !== JSON.stringify(active)) {
      // La cellule active reste claire au milieu de la plage.
      const a = this.rect(active);
      ctx.fillStyle = this.colors.selection;
      ctx.beginPath();
      ctx.rect(all.x, all.y, all.w, all.h);
      ctx.rect(a.x, a.y, a.w, a.h);
      ctx.fill("evenodd");
      this.outline(s, this.colors.accent, 1);
    }
    this.references.forEach((range, i) => {
      const color = REFERENCE_COLORS[i % REFERENCE_COLORS.length];
      const r = this.rect(range);
      ctx.globalAlpha = 0.08;
      ctx.fillStyle = color;
      ctx.fillRect(r.x, r.y, r.w, r.h);
      ctx.globalAlpha = 1;
      this.outline(range, color, 1.5);
    });
    if (this.copied?.sheet === this.sheet) this.outline(this.copied.range, this.colors.accent, 1.5, [5, 3]);
    if (this.fill) this.outline(this.fill, this.colors.accent, 1, [3, 2]);
    this.outline(active, this.colors.accent, 2);
    ctx.fillStyle = this.colors.page;
    ctx.fillRect(all.x + all.w - 5, all.y + all.h - 5, 9, 9);
    ctx.fillStyle = this.colors.accent;
    ctx.fillRect(all.x + all.w - 4, all.y + all.h - 4, 7, 7);
  }

  private paintHeaders(main: Range, fx: number, fy: number, W: number, H: number) {
    const { ctx, headerW } = this;
    const s = this.selection;
    ctx.textBaseline = "middle";
    ctx.textAlign = "center";
    const fullColumns = s.r1 === 1 && s.r2 === LAST_ROW;
    const fullRows = s.c1 === 1 && s.c2 === LAST_COLUMN;
    const cell = (label: string, x: number, y: number, w: number, h: number, on: boolean, full: boolean, kept = false) => {
      ctx.fillStyle = full ? this.colors.headerFull : on ? this.colors.headerActive : this.colors.header;
      ctx.fillRect(x, y, w, h);
      ctx.fillStyle = this.colors.line;
      ctx.fillRect(x + w - 1, y, 1, h);
      ctx.fillRect(x, y + h - 1, w, 1);
      ctx.fillStyle = full ? this.colors.page : kept ? this.colors.kept : on ? this.colors.ink : this.colors.headerInk;
      ctx.font = `${on || full ? 500 : 400} 12px ${UI_FONT}`;
      ctx.fillText(label, x + w / 2, y + h / 2 + 0.5);
    };
    const strip = (from: number, to: number, columns: boolean, start: number, end: number) => {
      ctx.save();
      ctx.beginPath();
      if (columns) ctx.rect(start, 0, end - start, HEADER_H);
      else ctx.rect(0, start, headerW, end - start);
      ctx.clip();
      for (let i = from; i <= to; i++) {
        const size = (columns ? this.columns : this.rows).sizeOf(i);
        if (!size) continue;
        if (columns) cell(columnName(i), this.x(i), 0, size, HEADER_H, i >= s.c1 && i <= s.c2, fullColumns && i >= s.c1 && i <= s.c2);
        else {
          const kept = !!this.filter?.columns.size && i > this.filter.range.r1 && i <= this.filter.range.r2;
          cell(String(i), 0, this.y(i), headerW, size, i >= s.r1 && i <= s.r2, fullRows && i >= s.r1 && i <= s.r2, kept);
        }
      }
      ctx.restore();
    };
    strip(main.c1, main.c2, true, fx, W);
    strip(main.r1, main.r2, false, fy, H);
    if (this.frozenColumns) strip(1, this.frozenColumns, true, headerW, fx);
    if (this.frozenRows) strip(1, this.frozenRows, false, HEADER_H, fy);
    ctx.textAlign = "left";
    ctx.fillStyle = this.colors.header;
    ctx.fillRect(0, 0, headerW, HEADER_H);
    ctx.fillStyle = this.colors.line;
    ctx.fillRect(headerW - 1, 0, 1, HEADER_H);
    ctx.fillRect(0, HEADER_H - 1, headerW, 1);
  }
}

/** Repère d'une cellule dans un ensemble. */
export const cellKey = (row: number, column: number) => row * 32768 + column;

const union = (a: Range, b: Range): Range => ({
  r1: Math.min(a.r1, b.r1),
  c1: Math.min(a.c1, b.c1),
  r2: Math.max(a.r2, b.r2),
  c2: Math.max(a.c2, b.c2),
});
