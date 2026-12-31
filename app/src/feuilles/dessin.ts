// Dessin des cellules d'une feuille : à l'écran (grille.ts) et sur les pages
// d'un PDF (impression.ts).

import { CELL_BOOLEAN, CELL_NUMBER, CELL_TEXT, fontName, type CellStyle, type MergedCell, type Range, type Workbook } from "../moteur";
import type { CfDataBar } from "@ironcalc/wasm";
import { readLists, type List } from "../listes";
import { chartData, readCharts, type Chart, type ChartData } from "../graphiques";
import type { Axis } from "./axe";
import { drawChart, type ChartZone } from "./trace-graphique";

export const PADDING = 5;
/** Un point (Excel) vaut 4/3 de pixel. */
const POINT = 4 / 3;
/** Colonnes relues à gauche, pour les textes qui débordent. */
const OVERFLOW = 8;
/** Place d'une icône de mise en forme conditionnelle. */
const ICON = 15;
/** Côté d'une case à cocher, et place où un clic la coche. */
export const BOX = 14;

/** Contours des icônes d'Excel, autour de leur centre. Les autres sont des ronds. */
const arrow = (angle: number): [number, number][] =>
  ([[0, -6], [5, 0], [2, 0], [2, 6], [-2, 6], [-2, 0], [-5, 0]] as const).map(([x, y]) => [x * Math.cos(angle) - y * Math.sin(angle), x * Math.sin(angle) + y * Math.cos(angle)]);
const up: [number, number][] = [[0, -5], [6, 5], [-6, 5]];
const down: [number, number][] = [[0, 5], [6, -5], [-6, -5]];
const star = Array.from({ length: 10 }, (_, i): [number, number] => {
  const r = i % 2 ? 2.6 : 6.2;
  return [r * Math.sin((i * Math.PI) / 5), -r * Math.cos((i * Math.PI) / 5)];
});
const SHAPES: Record<string, [number, number][]> = {
  ArrowUp: arrow(0),
  ArrowRight: arrow(Math.PI / 2),
  ArrowDown: arrow(Math.PI),
  ArrowAngleUp: arrow(Math.PI / 4),
  ArrowAngleDown: arrow((3 * Math.PI) / 4),
  TriangleUp: up,
  TriangleUpFilled: up,
  ThumbsUp: up,
  TriangleDown: down,
  TriangleDownFilled: down,
  ThumbsDown: down,
  FlatRectangle: [[-6, -2], [6, -2], [6, 2], [-6, 2]],
  Rhombus: [[0, -6], [6, 0], [0, 6], [-6, 0]],
  Flag: [[-5, -6], [6, -3], [-3, 1], [-3, 6], [-5, 6]],
  Check: [[-6, 0], [-4, -2], [-1.5, 1.5], [4, -5], [6, -3], [-1.5, 5]],
  Cross: [[-5, -3], [-3, -5], [0, -2], [3, -5], [5, -3], [2, 0], [5, 3], [3, 5], [0, 2], [-3, 5], [-5, 3], [-2, 0]],
  Exclamation: [[-1.8, -6], [1.8, -6], [1.2, 5], [-1.2, 5]],
  Star: star,
};

export const LIGHT = {
  page: "#ffffff",
  ink: "#17181a",
  grid: "#e0e3e7",
  header: "#eceff2",
  headerInk: "#525b66",
  /** Numéros des lignes gardées par un filtre. */
  kept: "#1155cc",
  headerActive: "#d6dfe8",
  headerFull: "#465a70",
  line: "#cfd5dc",
  accent: "#465a70",
  selection: "rgb(70 90 112 / 0.1)",
};

export type Colors = typeof LIGHT;

/** Mode sombre : couleurs qui donnent, une fois inversées, les gris de
    l'interface sombre au lieu d'un noir pur. */
export const DARK: Colors = {
  ...LIGHT,
  page: "#cdd0d3",
  ink: "#0a0b0c",
  grid: "#b9bdc2",
  header: "#dadde0",
  headerInk: "#3f4650",
  headerActive: "#b3bfcb",
  headerFull: "#33475c",
  line: "#aab0b7",
  accent: "#2f4256",
  selection: "rgb(20 45 75 / 0.16)",
};

/** Partie du contexte d'un canevas dont le dessin se sert. */
export type Pen = Pick<
  CanvasRenderingContext2D,
  | "save" | "restore" | "beginPath" | "closePath" | "rect" | "clip" | "moveTo" | "lineTo" | "arc" | "fill" | "stroke"
  | "fillRect" | "fillText" | "measureText" | "setLineDash"
  | "font" | "fillStyle" | "strokeStyle" | "lineWidth" | "lineCap" | "lineJoin" | "textBaseline" | "globalAlpha"
>;

export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface ShownChart extends Chart {
  values: ChartData;
}

export abstract class Painter<P extends Pen = Pen> {
  protected ctx!: P;
  protected book!: Workbook;
  protected rows!: Axis;
  protected columns!: Axis;
  protected merged: MergedCell[] = [];
  protected charts: ShownChart[] = [];
  protected colors: Colors = LIGHT;
  protected lists: List[] = [];

  abstract get sheet(): number;
  /** Position d'une colonne ou d'une ligne, en pixels à 100 %. */
  protected abstract x(column: number): number;
  protected abstract y(row: number): number;

  /** Sous les textes. */
  protected paintBehind(_part: Range) {}
  /** Boutons par-dessus les cellules, et la place qu'ils prennent au texte. */
  protected paintArrows(_part: Range) {}
  protected buttonWidth(_row: number, _column: number, _type: number) {
    return 0;
  }

  mergedAt(row: number, column: number): MergedCell | undefined {
    return this.merged.find(
      (m) => row >= m.row && row < m.row + m.height && column >= m.column && column < m.column + m.width,
    );
  }

  protected rect(r: Range) {
    const x = this.x(r.c1);
    const y = this.y(r.r1);
    // Une plage à cheval sur les volets figés s'étire avec le défilement.
    const right = Math.max(x, this.x(r.c2) + this.columns.sizeOf(r.c2));
    const bottom = Math.max(y, this.y(r.r2) + this.rows.sizeOf(r.r2));
    return { x, y, w: right - x, h: bottom - y };
  }

  /** Dessine les cellules de `part` dans `box`, et laisse ce cadre en place.
      `first` et `last` : colonnes où un texte peut déborder. */
  protected paintCells(part: Range, box: Box, options: { first: number; last: number; gridLines: boolean }) {
    const { ctx, book, sheet } = this;
    const { left, top, right, bottom } = box;
    ctx.beginPath();
    ctx.rect(left, top, right - left, bottom - top);
    ctx.clip();

    // Quelques colonnes de plus de chaque côté, pour les textes qui débordent.
    const firstColumn = Math.max(options.first, part.c1 - OVERFLOW);
    const lastColumn = Math.min(options.last, part.c2 + 1);
    const width = lastColumn - firstColumn + 1;
    const block = book.getCellsBlock(sheet, part.r1, firstColumn, width, part.r2 - part.r1 + 1);
    const extended = (row: number, column: number) => block.styles[block.style_indices[(row - part.r1) * width + column - firstColumn]];
    const styleOf = (row: number, column: number) => extended(row, column).style;

    if (options.gridLines) {
      ctx.fillStyle = this.colors.grid;
      for (let c = part.c1; c <= part.c2; c++) {
        const size = this.columns.sizeOf(c);
        if (size) ctx.fillRect(this.x(c) + size - 1, top, 1, bottom - top);
      }
      for (let r = part.r1; r <= part.r2; r++) {
        const size = this.rows.sizeOf(r);
        if (size) ctx.fillRect(left, this.y(r) + size - 1, right - left, 1);
      }
    }
    for (const run of block.fills) {
      if (!run.color) continue;
      const x = this.x(run.column);
      const end = run.column + run.width - 1;
      ctx.fillStyle = run.color;
      ctx.fillRect(x - 1, this.y(run.row) - 1, this.x(end) + this.columns.sizeOf(end) - x + 1, this.rows.sizeOf(run.row) + 1);
    }

    // Barres des couleurs automatiques, sous les textes.
    if (block.styles.some((s) => s.data_bar)) {
      for (const { row, column } of block.texts) {
        const bar = column >= part.c1 && column <= part.c2 ? extended(row, column).data_bar : null;
        if (bar) this.paintBar(bar, this.x(column), this.y(row), this.columns.sizeOf(column), this.rows.sizeOf(row));
      }
    }

    this.paintBehind(part);
    const boxes = this.checkboxes(part, block.texts);
    const filled = new Set(block.texts.filter((c) => c.text).map((c) => c.row * 32768 + c.column));
    for (const cell of block.texts) {
      if (!cell.text || boxes.has(cell.row * 32768 + cell.column) || this.mergedAt(cell.row, cell.column)) continue;
      const h = this.rows.sizeOf(cell.row);
      const w = this.columns.sizeOf(cell.column);
      if (!h || !w) continue;
      const { style, icon, data_bar, rating } = extended(cell.row, cell.column);
      const mark = icon ?? rating;
      const marks = icon ? 1 : (rating?.max ?? 0);
      if (mark) this.paintIcons(mark.icon, this.color(mark.color), icon ? 1 : rating!.count, marks, this.x(cell.column), this.y(cell.row), w, h);
      if (!(mark ?? data_bar)?.show_value && (mark ?? data_bar)) continue;
      const taken = marks * ICON;
      const arrow = this.buttonWidth(cell.row, cell.column, cell.cell_type);
      const free = (column: number) =>
        column >= 1 && !filled.has(cell.row * 32768 + column) && !this.mergedAt(cell.row, column);
      this.paintText(cell.text, style, cell.cell_type, cell.color, this.x(cell.column) + taken, this.y(cell.row), w - arrow - taken, h, arrow || taken ? undefined : (room) => {
        // Un texte long déborde sur les cellules vides voisines.
        let before = 0;
        let after = 0;
        for (let c = cell.column + 1; after < room.after && c <= lastColumn && free(c); c++) after += this.columns.sizeOf(c);
        for (let c = cell.column - 1; before < room.before && c >= firstColumn && free(c); c--) before += this.columns.sizeOf(c);
        return { before, after };
      });
    }
    for (let r = part.r1; r <= part.r2; r++) {
      for (let c = part.c1; c <= part.c2; c++) {
        const { border } = styleOf(r, c);
        if (border.top || border.bottom || border.left || border.right) {
          this.paintBorder(border, this.x(c), this.y(r), this.columns.sizeOf(c), this.rows.sizeOf(r));
        }
      }
    }

    this.paintArrows(part);

    for (const m of this.merged) {
      const range = { r1: m.row, c1: m.column, r2: m.row + m.height - 1, c2: m.column + m.width - 1 };
      if (range.r1 > part.r2 || range.r2 < part.r1 || range.c1 > part.c2 || range.c2 < part.c1) continue;
      const { x, y, w, h } = this.rect(range);
      const one = book.getCellsBlock(sheet, m.row, m.column, 1, 1);
      const { style } = one.styles[0];
      ctx.fillStyle = one.fills[0]?.color || this.colors.page;
      ctx.fillRect(x, y, w - 1, h - 1);
      const cell = one.texts[0];
      if (cell?.text) this.paintText(cell.text, style, cell.cell_type, cell.color, x, y, w, h);
      this.paintBorder(style.border, x, y, w, h);
    }
  }

  /** Dessine les cases à cocher. Renvoie leurs cellules : un autre texte reste écrit. */
  private checkboxes(part: Range, texts: { row: number; column: number; text: string; cell_type: number }[]): Set<number> {
    const boxes = new Set<number>();
    const ranges = this.lists.flatMap((l) => (l.check?.kind === "case" ? l.ranges : []));
    if (!ranges.length) return boxes;
    const written = new Map(texts.filter((t) => t.text).map((t) => [t.row * 32768 + t.column, t]));
    const { ctx } = this;
    for (const range of ranges) {
      for (let r = Math.max(part.r1, range.r1); r <= Math.min(part.r2, range.r2); r++) {
        const h = this.rows.sizeOf(r);
        if (!h) continue;
        for (let c = Math.max(part.c1, range.c1); c <= Math.min(part.c2, range.c2); c++) {
          const key = r * 32768 + c;
          const w = this.columns.sizeOf(c);
          const cell = written.get(key);
          if (!w || boxes.has(key) || (cell && cell.cell_type !== CELL_BOOLEAN) || this.mergedAt(r, c)) continue;
          boxes.add(key);
          const side = Math.min(BOX, w - 3, h - 3);
          if (side < 4) continue;
          const x = Math.round(this.x(c) + (w - 1 - side) / 2);
          const y = Math.round(this.y(r) + (h - 1 - side) / 2);
          const on = !!cell && /^(vrai|true)$/i.test(cell.text);
          const corner = 3;
          ctx.beginPath();
          ctx.arc(x + corner, y + corner, corner, Math.PI, 1.5 * Math.PI);
          ctx.arc(x + side - corner, y + corner, corner, 1.5 * Math.PI, 2 * Math.PI);
          ctx.arc(x + side - corner, y + side - corner, corner, 0, 0.5 * Math.PI);
          ctx.arc(x + corner, y + side - corner, corner, 0.5 * Math.PI, Math.PI);
          ctx.closePath();
          ctx.fillStyle = on ? this.colors.accent : this.colors.page;
          ctx.fill();
          ctx.lineWidth = 1.3;
          ctx.strokeStyle = on ? this.colors.accent : "#8b949e";
          ctx.stroke();
          if (!on) continue;
          ctx.lineWidth = 1.8;
          ctx.strokeStyle = this.colors.page;
          ctx.beginPath();
          ctx.moveTo(x + side * 0.22, y + side * 0.52);
          ctx.lineTo(x + side * 0.42, y + side * 0.72);
          ctx.lineTo(x + side * 0.79, y + side * 0.3);
          ctx.stroke();
        }
      }
    }
    return boxes;
  }

  /** Barre d'une cellule, à partir du zéro de sa plage. */
  private paintBar(bar: CfDataBar, x: number, y: number, w: number, h: number) {
    if (w < 8 || h < 8) return;
    const inner = w - 5;
    const [from, to] = [bar.axis_position, bar.value].sort((a, b) => a - b);
    this.ctx.fillStyle = this.color(bar.value < bar.axis_position ? bar.negative_color : bar.positive_color);
    this.ctx.fillRect(x + 2 + from * inner, y + 2, Math.max(1, (to - from) * inner), h - 5);
  }

  /** Icônes des fichiers Excel, en formes simples : `count` pleines sur `max`. */
  private paintIcons(icon: string, color: string, count: number, max: number, x: number, y: number, w: number, h: number) {
    const { ctx } = this;
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, w - 1, h - 1);
    ctx.clip();
    for (let i = 0; i < max; i++) {
      ctx.fillStyle = i < count ? color || "#6b7280" : "#d5d9de";
      const [cx, cy] = [x + PADDING + i * ICON + 6, y + h / 2];
      const points = SHAPES[icon];
      ctx.beginPath();
      if (points) points.forEach(([px, py], n) => (n ? ctx.lineTo(cx + px, cy + py) : ctx.moveTo(cx + px, cy + py)));
      else ctx.arc(cx, cy, 5, 0, 2 * Math.PI);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  }

  protected loadExtras() {
    this.lists = readLists(this.book, this.sheet);
    this.charts = readCharts(this.book, this.sheet).map((chart) => ({ ...chart, values: chartData(this.book, chart) }));
  }

  protected chartBox(chart: Chart) {
    return { x: this.x(chart.column) + chart.dx, y: this.y(chart.row) + chart.dy, w: chart.w, h: chart.h };
  }

  /** Dessine un graphique et son cadre. Renvoie ses zones à survoler. */
  protected paintChart(chart: ShownChart, { x, y, w, h }: { x: number; y: number; w: number; h: number }): ChartZone[] {
    const { ctx } = this;
    const zones = drawChart(ctx, { type: chart.type, title: chart.title, data: chart.values }, x, y, w, h);
    ctx.fillStyle = this.colors.line;
    ctx.fillRect(x, y, w, 1);
    ctx.fillRect(x, y + h - 1, w, 1);
    ctx.fillRect(x, y, 1, h);
    ctx.fillRect(x + w - 1, y, 1, h);
    return zones;
  }

  protected color(color: CellStyle["font"]["color"]) {
    return color === undefined || color === null ? "" : this.book.resolveColor(color);
  }

  protected lines(text: string, style: CellStyle, width: number): string[] {
    const hard = text.split("\n");
    if (!style.alignment?.wrap_text) return hard;
    const out: string[] = [];
    for (const part of hard) {
      let line = "";
      for (const word of part.match(/[^ ]* |[^ ]+$/g) ?? [""]) {
        if (line && this.ctx.measureText((line + word).trimEnd()).width > width) {
          out.push(line.trimEnd());
          line = "";
        }
        line += word;
        // Mot plus long que la cellule : coupé.
        while (line.length > 1 && this.ctx.measureText(line.trimEnd()).width > width) {
          let n = line.length - 1;
          while (n > 1 && this.ctx.measureText(line.slice(0, n)).width > width) n--;
          out.push(line.slice(0, n));
          line = line.slice(n);
        }
      }
      out.push(line);
    }
    return out;
  }

  protected paintText(
    text: string,
    style: CellStyle,
    type: number,
    formatColor: string | undefined,
    x: number,
    y: number,
    w: number,
    h: number,
    spill?: (room: { before: number; after: number }) => { before: number; after: number },
  ) {
    const { ctx } = this;
    ctx.font = fontOf(style);
    const inner = w - 2 * PADDING;
    const lines = this.lines(text, style, inner);
    const widths = lines.map((line) => ctx.measureText(line).width);
    const widest = Math.max(...widths);
    let align = style.alignment?.horizontal ?? "general";
    if (align === "general") align = type === CELL_NUMBER ? "right" : type === CELL_TEXT ? "left" : "center";

    let clip = { before: 0, after: 0 };
    if (widest > inner) {
      if (type === CELL_NUMBER) {
        // Un nombre coupé serait trompeur.
        const hash = ctx.measureText("#").width;
        lines.splice(0, lines.length, "#".repeat(Math.max(1, Math.floor(inner / hash))));
        widths.splice(0, widths.length, lines[0].length * hash);
      } else if (spill && !style.alignment?.wrap_text) {
        const extra = widest - inner;
        clip = spill(
          align === "right"
            ? { before: extra, after: 0 }
            : align === "center"
              ? { before: extra / 2, after: extra / 2 }
              : { before: 0, after: extra },
        );
      }
    }
    ctx.save();
    ctx.beginPath();
    ctx.rect(x - clip.before, y, w + clip.before + clip.after - 1, h - 1);
    ctx.clip();
    // Efface le quadrillage sous un texte qui déborde.
    if (clip.after || clip.before) {
      ctx.fillStyle = this.colors.page;
      const first = x - clip.before;
      const end = align === "right" ? x : Math.min(x + w + clip.after, x + PADDING + widest + 2);
      if (clip.after) ctx.fillRect(x + w - 1, y, Math.max(0, end - x - w + 1), h - 1);
      if (clip.before) ctx.fillRect(first, y, clip.before, h - 1);
    }
    ctx.fillStyle = formatColor || this.color(style.font.color) || this.colors.ink;
    ctx.textBaseline = "alphabetic";
    const step = lineHeight(style);
    const size = style.font.sz * POINT;
    const total = lines.length * step;
    const vertical = style.alignment?.vertical ?? "bottom";
    let ty = vertical === "top" ? y + 3 : vertical === "center" ? y + (h - total) / 2 : y + h - total - 3;
    lines.forEach((line, i) => {
      const tw = widths[i];
      const tx = align === "right" ? x + w - PADDING - tw : align === "center" ? x + (w - tw) / 2 : x + PADDING;
      const base = ty + step / 2 + size * 0.35;
      ctx.fillText(line, tx, base);
      const thick = Math.max(1, size / 14);
      if (style.font.u) ctx.fillRect(tx, base + size * 0.12, tw, thick);
      if (style.font.strike) ctx.fillRect(tx, base - size * 0.28, tw, thick);
      ty += step;
    });
    ctx.restore();
  }

  protected paintBorder(border: CellStyle["border"], x: number, y: number, w: number, h: number) {
    const { ctx } = this;
    const side = (item: typeof border.top, x1: number, y1: number, x2: number, y2: number) => {
      if (!item) return;
      const wide = item.style === "thick" ? 3 : item.style.startsWith("medium") || item.style === "double" ? 2 : 1;
      ctx.strokeStyle = this.color(item.color) || "#000000";
      ctx.lineWidth = wide;
      ctx.setLineDash(item.style === "dotted" ? [1, 2] : item.style.includes("dash") ? [4, 3] : []);
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
      ctx.setLineDash([]);
    };
    const l = x - 0.5;
    const r = x + w - 0.5;
    const t = y - 0.5;
    const b = y + h - 0.5;
    side(border.top, l, t, r, t);
    side(border.bottom, l, b, r, b);
    side(border.left, l, t, l, b);
    side(border.right, r, t, r, b);
  }

}

export const UI_FONT = '-apple-system, BlinkMacSystemFont, "Helvetica Neue", "Segoe UI", sans-serif';

/** Police d'une cellule, au format CSS. Lexend normal est affiché en Light. */
export function fontOf(style: CellStyle, zoom = 1): string {
  const { b, i, sz, name } = style.font;
  const family = fontName(name);
  const weight = b ? 600 : family === "Lexend" ? 300 : 400;
  return `${i ? "italic " : ""}${weight} ${sz * POINT * zoom}px "${family.replace(/"/g, "")}", ${UI_FONT}`;
}

export const lineHeight = (style: CellStyle) => style.font.sz * POINT * 1.25;
