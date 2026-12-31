// Faux canevas : note les tracés au lieu de les dessiner, pour les reporter dans
// un PDF (crates/cm-pdf). Seuls les cadres rectangulaires sont gérés.

import type { Pen } from "./dessin";

type Trace = Record<string, unknown>;

/** Polices employées, communes à toutes les pages. */
export class FontList {
  readonly list: { famille: string; graisse: number; italique: boolean }[] = [];
  private readonly known = new Map<string, { index: number; size: number }>();

  /** Lit une police CSS écrite par `fontOf`. */
  find(css: string) {
    let found = this.known.get(css);
    if (!found) {
      const m = /^(italic )?(\d+) ([\d.]+)px (?:"([^"]*)"|([^,]+))/.exec(css);
      const font = { famille: (m?.[4] ?? m?.[5] ?? "Lexend").trim(), graisse: Number(m?.[2] ?? 400), italique: !!m?.[1] };
      let index = this.list.findIndex((f) => f.famille === font.famille && f.graisse === font.graisse && f.italique === font.italique);
      if (index < 0) index = this.list.push(font) - 1;
      found = { index, size: Number(m?.[3] ?? 16) };
      this.known.set(css, found);
    }
    return found;
  }
}

const round = (n: number) => Math.round(n * 100) / 100;

const STATE = ["font", "fillStyle", "strokeStyle", "lineWidth", "lineCap", "lineJoin", "textBaseline", "textAlign", "globalAlpha", "dash"] as const;

export class Tracer implements Pen {
  readonly traces: Trace[] = [];
  font = "400 16px sans-serif";
  fillStyle = "#000000";
  strokeStyle = "#000000";
  lineWidth = 1;
  lineCap: CanvasLineCap = "butt";
  lineJoin: CanvasLineJoin = "miter";
  textBaseline: CanvasTextBaseline = "alphabetic";
  textAlign: CanvasTextAlign = "left";
  globalAlpha = 1;
  private dash: number[] = [];
  private path: number[][] = [];
  private box: [number, number, number, number] | null = null;
  private readonly stack: { state: Trace; open: number }[] = [];
  private open = 0;

  constructor(
    private readonly fonts: FontList,
    private readonly measure: CanvasRenderingContext2D,
  ) {}

  save() {
    this.stack.push({ state: Object.fromEntries(STATE.map((k) => [k, this[k]])), open: this.open });
    this.open = 0;
  }

  restore() {
    const last = this.stack.pop();
    if (!last) return;
    for (; this.open; this.open--) this.traces.push({ t: "z" });
    this.open = last.open;
    Object.assign(this, last.state);
  }

  /** Échelle, puis déplacement, jusqu'au `restore` suivant. */
  place(scale: number, x: number, y: number) {
    this.traces.push({ t: "m", k: scale, x: round(x), y: round(y) });
    this.open++;
  }

  beginPath() {
    this.path = [];
    this.box = null;
  }

  rect(x: number, y: number, w: number, h: number) {
    this.box = [x, y, w, h];
    this.path.push([x, y, x + w, y, x + w, y + h, x, y + h, x, y]);
  }

  clip() {
    if (!this.box) return;
    const [x, y, l, h] = this.box.map(round);
    this.traces.push({ t: "c", x, y, l, h });
    this.open++;
  }

  moveTo(x: number, y: number) {
    this.path.push([x, y]);
  }

  lineTo(x: number, y: number) {
    const last = this.path.at(-1);
    if (last) last.push(x, y);
    else this.moveTo(x, y);
  }

  arc(x: number, y: number, radius: number, start: number, end: number) {
    const steps = Math.max(2, Math.ceil((Math.abs(end - start) * Math.sqrt(radius + 1)) / 0.7));
    for (let i = 0; i <= steps; i++) {
      const a = start + ((end - start) * i) / steps;
      this.lineTo(x + radius * Math.cos(a), y + radius * Math.sin(a));
    }
  }

  closePath() {
    const last = this.path.at(-1);
    if (last) last.push(last[0], last[1]);
  }

  private alpha() {
    return this.globalAlpha < 1 ? { a: this.globalAlpha } : {};
  }

  fill() {
    this.traces.push({ t: "f", d: this.path.map((p) => p.map(round)), c: this.fillStyle, ...this.alpha() });
  }

  stroke() {
    this.traces.push({
      t: "l",
      d: this.path.map((p) => p.map(round)),
      c: this.strokeStyle,
      e: this.lineWidth,
      ...(this.dash.length ? { g: this.dash } : {}),
      ...(this.lineCap === "round" ? { o: true } : {}),
      ...this.alpha(),
    });
  }

  fillRect(x: number, y: number, w: number, h: number) {
    if (w <= 0 || h <= 0) return;
    this.traces.push({ t: "r", x: round(x), y: round(y), l: round(w), h: round(h), c: this.fillStyle, ...this.alpha() });
  }

  measureText(text: string) {
    this.measure.font = this.font;
    return this.measure.measureText(text);
  }

  fillText(text: string, x: number, y: number) {
    const { index, size } = this.fonts.find(this.font);
    const width = this.textAlign === "left" ? 0 : this.measureText(text).width;
    const left = x - (this.textAlign === "center" ? width / 2 : width);
    const base = this.textBaseline === "middle" ? y + size * 0.35 : y;
    this.traces.push({ t: "x", x: round(left), y: round(base), s: text, p: index, e: round(size), c: this.fillStyle, ...this.alpha() });
  }

  setLineDash(dash: Iterable<number>) {
    this.dash = [...dash];
  }
}
