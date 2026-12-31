// Mise en page d'une feuille pour le PDF : coupe la feuille en pages, puis les
// dessine avec le même code qu'à l'écran.

import { LAST_COLUMN, LAST_ROW, type CellStyle, type Range, type Workbook } from "../moteur";
import { usedColumns } from "../tri";
import { Axis } from "./axe";
import { PADDING, Painter, fontOf } from "./dessin";
import { FontList, Tracer } from "./traceur";

/** Dimensions en points (1/72 de pouce), en portrait. */
export const PAPERS: Record<string, [string, number, number]> = {
  a4: ["A4", 595.28, 841.89],
  a3: ["A3", 841.89, 1190.55],
  letter: ["Lettre américaine", 612, 792],
};

export interface PrintOptions {
  paper: string;
  /** Automatique si vide. */
  orientation: "" | "portrait" | "landscape";
  /** Réduit pour tenir en largeur, sur une seule page, ou taille réelle. */
  fit: "width" | "page" | "none";
  gridLines: boolean;
}

const MARGIN = 36;
const FOOTER = 14;
/** Un pixel de l'écran vaut 0,75 point. */
const POINTS = 0.75;

class SheetPrinter extends Painter<Tracer> {
  private ox = 0;
  private oy = 0;
  readonly frozenRows: number;

  constructor(
    book: Workbook,
    readonly sheet: number,
    private readonly measure: CanvasRenderingContext2D,
  ) {
    super();
    this.book = book;
    this.rows = new Axis(book.getRowSizes(sheet), LAST_ROW);
    this.columns = new Axis(book.getColumnSizes(sheet), LAST_COLUMN);
    this.merged = book.getMergedCells(sheet);
    this.frozenRows = book.getFrozenRowsCount(sheet);
    this.loadCharts();
  }

  protected x(column: number) {
    return this.ox + this.columns.start(column);
  }

  protected y(row: number) {
    return this.oy + this.rows.start(row);
  }

  /** Cellules remplies, colorées ou encadrées, et textes qui dépassent. */
  used(): Range | null {
    const { book, sheet } = this;
    const columns = usedColumns(book, sheet);
    let c1 = columns[0] ?? Infinity;
    let c2 = columns.at(-1) ?? 0;
    let r1 = Infinity;
    let r2 = 0;
    for (const c of columns) {
      const rows = book.getRowsWithData(sheet, c);
      r1 = Math.min(r1, rows[0]);
      r2 = Math.max(r2, rows[rows.length - 1]);
    }
    for (const m of this.merged) {
      if (m.row > r2 + 100 || m.column > c2 + 30) continue;
      r2 = Math.max(r2, m.row + m.height - 1);
      c2 = Math.max(c2, m.column + m.width - 1);
    }
    // Couleurs et bordures un peu au-delà du contenu : formulaire à remplir.
    const seen = (style: CellStyle, fill: string) => !!fill || Object.values(style.border).some((b) => b && typeof b === "object");
    for (let more = true; more && r2 < LAST_ROW - 100; ) {
      more = false;
      const top = r2 + 1;
      const width = Math.min(LAST_COLUMN, Math.max(c2, 1) + 20);
      const block = book.getCellsBlock(sheet, top, 1, width, 50);
      const fills = new Map(block.fills.flatMap((f) => (f.color ? Array.from({ length: f.width }, (_, i) => [f.row * 32768 + f.column + i, f.color] as const) : [])));
      block.style_indices.forEach((index, i) => {
        const row = top + Math.floor(i / width);
        const column = 1 + (i % width);
        if (!seen(block.styles[index].style, fills.get(row * 32768 + column) ?? "")) return;
        // Une colonne colorée en entier n'allonge pas la feuille.
        if (block.style_indices[column - 1] === block.style_indices[49 * width + column - 1]) return;
        if (row > r2) more = true;
        r1 = Math.min(r1, row);
        r2 = Math.max(r2, row);
        c1 = Math.min(c1, column);
        c2 = Math.max(c2, column);
      });
    }
    for (const chart of this.charts) {
      r1 = Math.min(r1, chart.row);
      c1 = Math.min(c1, chart.column);
      r2 = Math.max(r2, this.rows.at(this.rows.start(chart.row) + chart.dy + chart.h));
      c2 = Math.max(c2, this.columns.at(this.columns.start(chart.column) + chart.dx + chart.w));
    }
    if (!r2) return null;
    // Texte qui déborde à droite de la dernière colonne.
    let right = this.columns.start(c2 + 1);
    const last = book.getCellsBlock(sheet, r1, Math.max(c1, c2 - 8), c2 - Math.max(c1, c2 - 8) + 1, Math.min(r2 - r1 + 1, 5000));
    for (const cell of last.texts) {
      if (cell.cell_type !== 2 || !this.rows.sizeOf(cell.row) || this.mergedAt(cell.row, cell.column)) continue;
      const { style } = last.styles[last.style_indices[(cell.row - last.row) * last.width + cell.column - last.column]];
      if (style.alignment?.wrap_text || !["general", "left", undefined].includes(style.alignment?.horizontal)) continue;
      if (last.texts.some((o) => o.row === cell.row && o.column > cell.column && o.text)) continue;
      this.measure.font = fontOf(style);
      const width = Math.max(...cell.text.split("\n").map((l) => this.measure.measureText(l).width));
      right = Math.max(right, this.columns.start(cell.column) + width + 2 * PADDING);
    }
    if (right > this.columns.start(c2 + 1)) c2 = this.columns.at(right - 1);
    return { r1: 1, c1: 1, r2, c2 };
  }

  width = (r: Range) => this.columns.start(r.c2 + 1) - this.columns.start(r.c1);
  height = (r: Range) => this.rows.start(r.r2 + 1) - this.rows.start(r.r1);

  /** Coupe une suite de lignes ou de colonnes en morceaux d'au plus `room`. */
  cut(axis: "rows" | "columns", first: number, last: number, room: number): [number, number][] {
    const sizes = this[axis];
    const parts: [number, number][] = [];
    for (let from = first; from <= last; ) {
      // Au moins une ligne par page, même plus haute que la page.
      let to = Math.min(last, Math.max(from, sizes.at(sizes.start(from) + room + 0.01) - 1));
      if (sizes.start(last + 1) - sizes.start(from) <= room + 0.01) to = last;
      // Un graphique à cheval passe entier au morceau suivant, s'il y tient.
      const end = sizes.start(to + 1);
      const split = this.charts.flatMap((chart) => {
        const [cell, offset, size] = axis === "rows" ? [chart.row, chart.dy, chart.h] : [chart.column, chart.dx, chart.w];
        const start = sizes.start(cell) + offset;
        return to < last && cell > from && start < end && start + size > end && offset + size <= room ? [cell] : [];
      });
      if (split.length) to = Math.min(...split) - 1;
      parts.push([from, to]);
      from = to + 1;
    }
    return parts;
  }

  /** Dessine une plage à partir de ce point. */
  paint(ctx: Tracer, range: Range, left: number, top: number, gridLines: boolean) {
    this.ctx = ctx;
    this.ox = left - this.columns.start(range.c1);
    this.oy = top - this.rows.start(range.r1);
    const box = { left, top, right: left + this.width(range), bottom: top + this.height(range) };
    ctx.save();
    // Un trait de plus à droite et en bas pour les bordures.
    this.paintCells(range, { left: left - 1, top: top - 1, right: box.right + 1, bottom: box.bottom + 1 }, { first: 1, last: LAST_COLUMN, gridLines });
    // Sous les graphiques, qui peuvent commencer dans les lignes figées.
    if (gridLines) {
      ctx.fillStyle = this.colors.grid;
      ctx.fillRect(left - 1, top - 1, 1, box.bottom - top + 1);
      ctx.fillRect(left - 1, top - 1, box.right - left + 1, 1);
    }
    for (const chart of this.charts) {
      const at = this.chartBox(chart);
      if (at.x < box.right && at.x + at.w > left && at.y < box.bottom && at.y + at.h > top) this.paintChart(chart, at);
    }
    ctx.restore();
  }
}

export interface PrintJob {
  sheet: number;
  /** La feuille entière si vide. */
  range?: Range;
}

/** Décrit les pages, au format lu par cm-pdf. `null` s'il n'y a rien à montrer. */
export function layOut(book: Workbook, title: string, jobs: PrintJob[], options: PrintOptions) {
  const measure = document.createElement("canvas").getContext("2d")!;
  const fonts = new FontList();
  const pages: { largeur: number; hauteur: number; traces: Tracer["traces"]; pen: Tracer; name: string }[] = [];
  const [, short, long] = PAPERS[options.paper] ?? PAPERS.a4;

  for (const job of jobs) {
    const printer = new SheetPrinter(book, job.sheet, measure);
    const range = job.range ?? printer.used();
    if (!range) continue;
    const w = printer.width(range) + 2;
    const h = printer.height(range) + 2;
    const inside = (landscape: boolean) => ({
      w: ((landscape ? long : short) - 2 * MARGIN) / POINTS,
      h: ((landscape ? short : long) - 2 * MARGIN - FOOTER) / POINTS,
    });
    const scaleFor = (landscape: boolean) => {
      const room = inside(landscape);
      if (options.fit === "none") return 1;
      const wide = Math.min(1, room.w / w);
      return options.fit === "page" ? Math.min(wide, room.h / h) : wide;
    };
    // Paysage si le texte y gagne nettement en taille.
    const landscape = options.orientation ? options.orientation === "landscape" : scaleFor(true) > scaleFor(false) * 1.15 || (options.fit === "none" && w > inside(false).w);
    // Une réduction extrême donnerait un texte invisible et un PDF inutile.
    const scale = Math.max(0.1, scaleFor(landscape));
    const room = inside(landscape);
    const roomW = room.w / scale - 2;
    const roomH = room.h / scale - 2;

    // Les lignes figées reviennent en haut de chaque page.
    const titles = printer.frozenRows && range.r1 <= printer.frozenRows && range.r2 > printer.frozenRows ? { ...range, r2: printer.frozenRows } : null;
    const titlesH = titles ? printer.height(titles) : 0;
    const repeat = titles && titlesH < roomH / 2 ? titles : null;
    const bands = printer
      .cut("rows", repeat ? repeat.r2 + 1 : range.r1, range.r2, roomH - (repeat ? titlesH : 0))
      .filter(([r1, r2]) => printer.height({ ...range, r1, r2 }) > 0);
    const columns = printer.cut("columns", range.c1, range.c2, roomW).filter(([c1, c2]) => printer.width({ ...range, c1, c2 }) > 0);
    const name = book.getWorksheetsProperties()[job.sheet].name;
    // Feuille large : toutes les pages de gauche, puis celles de droite.
    for (const [c1, c2] of columns) {
      for (const [r1, r2] of bands.length ? bands : repeat ? [[0, 0]] : []) {
        const pen = new Tracer(fonts, measure);
        pen.save();
        pen.place(POINTS * scale, MARGIN, MARGIN);
        if (repeat) printer.paint(pen, { ...repeat, c1, c2 }, 1, 1, options.gridLines);
        if (r2) printer.paint(pen, { r1, r2, c1, c2 }, 1, 1 + (repeat ? titlesH : 0), options.gridLines);
        pen.restore();
        pages.push({ largeur: landscape ? long : short, hauteur: landscape ? short : long, traces: pen.traces, pen, name });
      }
    }
  }
  if (!pages.length) return null;
  pages.forEach(({ pen, largeur, hauteur, name }, i) => {
    if (pages.length < 2) return;
    pen.font = '300 8px "Lexend"';
    pen.fillStyle = "#525b66";
    const y = hauteur - MARGIN + 4;
    pen.fillText(name === title ? title : `${title} – ${name}`, MARGIN, y);
    pen.textAlign = "right";
    pen.fillText(`${i + 1} / ${pages.length}`, largeur - MARGIN, y);
  });
  return { titre: title, polices: fonts.list, pages: pages.map(({ largeur, hauteur, traces }) => ({ largeur, hauteur, traces })) };
}
