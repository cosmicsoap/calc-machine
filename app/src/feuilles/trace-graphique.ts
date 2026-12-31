// Dessin d'un graphique, à l'écran et dans les PDF.
//
// Couleurs : huit teintes dont l'ordre reste lisible pour les daltoniens. Au-delà
// de huit séries, les suivantes ne sont pas montrées, et la légende le dit.

import type { ChartData, ChartType } from "../graphiques";
import type { Pen } from "./dessin";

export const SERIES_COLORS = ["#257de0", "#f47230", "#00b894", "#f2a600", "#ee7fac", "#008a17", "#6a4ce2", "#ec4647"];
const OTHER = "#9aa3ad";
const INK = "#17181a";
const SOFT = "#525b66";
const GRID = "#e4e7ea";
const AXIS = "#b9c0c7";
const PAGE = "#ffffff";
const FONT = '"Lexend", sans-serif';
const PAD = 14;

/** ChartZone sensible, avec le texte de sa bulle : un titre puis des lignes. */
export interface ChartZone {
  x: number;
  y: number;
  w: number;
  h: number;
  title: string;
  lines: { color: string; name: string; text: string }[];
}

const font = (size: number, weight = 300) => `${weight} ${size}px ${FONT}`;

/** Raccourcit un texte pour tenir dans une largeur. */
function fit(ctx: Pen, text: string, width: number): string {
  if (ctx.measureText(text).width <= width) return text;
  let n = text.length;
  while (n > 1 && ctx.measureText(`${text.slice(0, n)}…`).width > width) n--;
  return `${text.slice(0, n).trimEnd()}…`;
}

function write(ctx: Pen, text: string, x: number, y: number, align: "left" | "center" | "right" = "left") {
  const w = align === "left" ? 0 : ctx.measureText(text).width;
  ctx.fillText(text, align === "center" ? x - w / 2 : x - w, y);
}

/** Bornes et pas ronds : 0, 20, 40… */
export function niceScale(min: number, max: number, count: number) {
  if (min === max) {
    if (min > 0) min = 0;
    else if (max < 0) max = 0;
    else max = 1;
  }
  const rough = (max - min) / Math.max(1, count);
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10].map((n) => n * power).find((n) => n >= rough * 0.999)!;
  const first = Math.floor(min / step + 1e-9) * step;
  const last = Math.ceil(max / step - 1e-9) * step;
  const ticks: number[] = [];
  for (let i = 0; i <= Math.round((last - first) / step); i++) ticks.push(Number((first + i * step).toPrecision(12)));
  return { min: first, max: last, step, ticks };
}

/** Écrit les graduations comme les cellules : pourcentages, euros, dates. */
function tickFormat(format: string, step: number, biggest: number): (n: number) => string {
  const bare = format.replace(/"[^"]*"|\[[^\]]*\]/g, "");
  if (/[dy]/i.test(bare)) return (n) => new Date(Math.round((n - 25569) * 86_400_000)).toLocaleDateString("fr-FR", { timeZone: "UTC", day: "2-digit", month: "2-digit", year: "numeric" });
  const percent = bare.includes("%");
  const unit = percent ? " %" : /€/.test(format) ? " €" : /\$/.test(format) ? " $" : "";
  const compact = !percent && biggest >= 1e5;
  const size = percent ? step * 100 : step;
  const digits = compact ? 1 : Math.max(0, Math.min(6, -Math.floor(Math.log10(size) + 1e-9) + (/^[^1-9]*25/.test(String(size)) && size < 10 ? 1 : 0)));
  const write = new Intl.NumberFormat("fr-FR", { maximumFractionDigits: digits, ...(compact ? { notation: "compact" as const } : {}) });
  return (n) => write.format(percent ? n * 100 : n) + unit;
}

/** Rectangle dont le bout opposé à la base est arrondi. */
function bar(ctx: Pen, x: number, y: number, w: number, h: number, end: "top" | "bottom" | "left" | "right" | "none") {
  if (w <= 0 || h <= 0) return;
  const r = end === "none" ? 0 : Math.min(4, (end === "top" || end === "bottom" ? w : h) / 2, end === "top" || end === "bottom" ? h : w);
  if (r < 1) return ctx.fillRect(x, y, w, h);
  const q = Math.PI / 2;
  const round = { tl: end === "top" || end === "left", tr: end === "top" || end === "right", br: end === "bottom" || end === "right", bl: end === "bottom" || end === "left" };
  ctx.beginPath();
  if (round.tl) ctx.arc(x + r, y + r, r, 2 * q, 3 * q);
  else ctx.moveTo(x, y);
  if (round.tr) ctx.arc(x + w - r, y + r, r, 3 * q, 4 * q);
  else ctx.lineTo(x + w, y);
  if (round.br) ctx.arc(x + w - r, y + h - r, r, 0, q);
  else ctx.lineTo(x + w, y + h);
  if (round.bl) ctx.arc(x + r, y + h - r, r, q, 2 * q);
  else ctx.lineTo(x, y + h);
  ctx.closePath();
  ctx.fill();
}

function dot(ctx: Pen, x: number, y: number, r: number, color: string) {
  for (const [radius, fill] of [[r + 1.5, PAGE], [r, color]] as const) {
    ctx.fillStyle = fill;
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, 2 * Math.PI);
    ctx.fill();
  }
}

export interface Drawing {
  type: ChartType;
  title: string;
  data: ChartData;
}

/** Dessine le graphique dans ce cadre. Renvoie les zones à survoler. */
export function drawChart(ctx: Pen, { type, title, data }: Drawing, x: number, y: number, w: number, h: number): ChartZone[] {
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();
  ctx.fillStyle = PAGE;
  ctx.fillRect(x, y, w, h);
  ctx.textBaseline = "alphabetic";
  const zones: ChartZone[] = [];
  const series = data.series.slice(0, SERIES_COLORS.length);
  const heading = title || (data.series.length === 1 && !/^Série \d+$/.test(data.series[0].name) ? data.series[0].name : "");
  let top = y + PAD;
  if (heading) {
    ctx.font = font(15, 500);
    ctx.fillStyle = INK;
    ctx.fillText(fit(ctx, heading, w - 2 * PAD), x + PAD, top + 12);
    top += 26;
  }
  const area = { x: x + PAD, y: top, w: w - 2 * PAD, h: y + h - PAD - top };
  const full = data.series.some((s) => s.values.some((v) => v !== null));
  if (!full || area.w < 40 || area.h < 40) {
    ctx.font = font(13);
    ctx.fillStyle = SOFT;
    if (!full) write(ctx, fit(ctx, "Aucun nombre dans les données de ce graphique", area.w), area.x + area.w / 2, area.y + area.h / 2, "center");
  } else if (type === "secteurs" || type === "anneau") pie(ctx, type, data, area, zones);
  else {
    if (data.series.length > 1) legend(ctx, series.map((s) => s.name), data.series.length - series.length, area, type === "courbes");
    axes(ctx, type, { ...data, series }, area, zones);
  }
  ctx.restore();
  return zones;
}

type Box = { x: number; y: number; w: number; h: number };

/** Légende au-dessus du tracé, sur une ou deux lignes. Réduit le cadre. */
function legend(ctx: Pen, names: string[], hidden: number, area: Box, line: boolean) {
  ctx.font = font(12);
  let x = area.x;
  let y = area.y + 10;
  const items: [string, string | null][] = names.map((n, i) => [n, SERIES_COLORS[i]]);
  if (hidden) items.push([`${hidden} série${hidden > 1 ? "s" : ""} de plus, non montrée${hidden > 1 ? "s" : ""}`, null]);
  for (const [name, color] of items) {
    const text = fit(ctx, name, Math.min(180, area.w - 20));
    const width = ctx.measureText(text).width + (color ? 16 : 0);
    if (x > area.x && x + width > area.x + area.w) {
      x = area.x;
      y += 18;
    }
    if (color) {
      ctx.fillStyle = color;
      if (line) ctx.fillRect(x, y - 5, 11, 2.5);
      else ctx.fillRect(x, y - 9, 10, 10);
    }
    ctx.fillStyle = SOFT;
    ctx.fillText(text, x + (color ? 16 : 0), y);
    x += width + 16;
  }
  const used = y + 14 - area.y;
  area.y += used;
  area.h -= used;
}

function axes(ctx: Pen, type: ChartType, data: ChartData, area: Box, zones: ChartZone[]) {
  const { series, categories } = data;
  const n = categories.length;
  const flat = type === "barres";
  const stacked = type === "empilees";
  const scatter = type === "points";
  // Étendue des valeurs.
  let min = Infinity;
  let max = -Infinity;
  const add = (v: number) => ((min = Math.min(min, v)), (max = Math.max(max, v)));
  for (let i = 0; i < n; i++) {
    let up = 0;
    let down = 0;
    for (const s of series) {
      const v = s.values[i];
      if (v === null || (scatter && data.xs[i] === null)) continue;
      if (stacked) v > 0 ? (up += v) : (down += v);
      else add(v);
    }
    if (stacked) (add(up), add(down));
  }
  if (min > max) return;
  // Une courbe loin de zéro peut s'en passer ; une barre, jamais.
  const free = (type === "courbes" || scatter) && min > 0 && (max - min) / max < 0.4;
  if (!free) add(0);

  ctx.font = font(11);
  const scale = niceScale(min, max, Math.max(2, Math.floor((flat ? area.w : area.h) / (flat ? 80 : 45))));
  const label = tickFormat(data.format, scale.step, Math.max(Math.abs(scale.min), Math.abs(scale.max)));
  const labels = scale.ticks.map(label);
  const valueW = Math.max(...labels.map((l) => ctx.measureText(l).width));
  const nameW = flat ? Math.min(area.w * 0.35, Math.max(...categories.map((c) => ctx.measureText(c).width))) : 0;
  const left = area.x + (flat ? nameW : valueW) + 8;
  const plot = { x: left, y: area.y + 6, w: area.x + area.w - left - (flat ? 10 : 4), h: area.h - 24 };
  const span = scale.max - scale.min;
  const at = (v: number) => (flat ? plot.x + ((v - scale.min) / span) * plot.w : plot.y + plot.h - ((v - scale.min) / span) * plot.h);
  scale.ticks.forEach((tick, i) => {
    const p = Math.round(at(tick));
    ctx.fillStyle = tick === 0 || (free && i === 0) ? AXIS : GRID;
    if (flat) ctx.fillRect(p, plot.y, 1, plot.h);
    else ctx.fillRect(plot.x, p, plot.w, 1);
    ctx.fillStyle = SOFT;
    if (flat) write(ctx, labels[i], p, plot.y + plot.h + 16, "center");
    else write(ctx, labels[i], plot.x - 8, p + 4, "right");
  });

  const lines = (i: number) =>
    series.flatMap((s, j) => (s.values[i] === null ? [] : [{ color: SERIES_COLORS[j], name: s.name, text: s.texts[i] }]));

  if (scatter) {
    const xs = data.xs.filter((v): v is number => v !== null);
    if (!xs.length) return;
    let low = Math.min(...xs);
    const high = Math.max(...xs);
    if (low > 0 && (high - low) / high >= 0.4) low = 0;
    const xScale = niceScale(low, high, Math.max(2, Math.floor(plot.w / 80)));
    const xLabel = tickFormat("general", xScale.step, Math.max(Math.abs(xScale.min), Math.abs(xScale.max)));
    const px = (v: number) => plot.x + ((v - xScale.min) / (xScale.max - xScale.min)) * plot.w;
    ctx.font = font(11);
    ctx.fillStyle = SOFT;
    for (const tick of xScale.ticks) write(ctx, xLabel(tick), px(tick), plot.y + plot.h + 16, "center");
    series.forEach((s, j) =>
      s.values.forEach((v, i) => {
        const x = data.xs[i];
        if (v === null || x === null) return;
        dot(ctx, px(x), at(v), 4, SERIES_COLORS[j]);
        zones.push({ x: px(x) - 8, y: at(v) - 8, w: 16, h: 16, title: categories[i], lines: [{ color: SERIES_COLORS[j], name: s.name, text: s.texts[i] }] });
      }),
    );
    return;
  }

  // Noms des catégories : un sur deux, sur trois… s'ils se touchent.
  const band = (flat ? plot.h : plot.w) / n;
  const wide = Math.max(...categories.map((c) => ctx.measureText(c).width));
  const every = Math.max(1, Math.ceil(flat ? 14 / band : Math.min(wide + 10, 90) / band));
  const middle = (i: number) => (flat ? plot.y : plot.x) + band * (i + 0.5);
  ctx.fillStyle = SOFT;
  for (let i = 0; i < n; i += every) {
    if (flat) write(ctx, fit(ctx, categories[i], nameW), plot.x - 8, middle(i) + 4, "right");
    else {
      const text = fit(ctx, categories[i], Math.max(24, band * every - 6));
      const half = ctx.measureText(text).width / 2;
      write(ctx, text, Math.max(area.x + half, Math.min(area.x + area.w - half, middle(i))), plot.y + plot.h + 16, "center");
    }
  }

  const zero = at(Math.max(scale.min, Math.min(scale.max, 0)));
  if (type === "courbes" || type === "aires") {
    if (type === "aires") {
      series.forEach((s, j) => {
        ctx.fillStyle = SERIES_COLORS[j];
        ctx.globalAlpha = series.length > 1 ? 0.12 : 0.18;
        for (const run of runs(s.values)) {
          ctx.beginPath();
          ctx.moveTo(middle(run[0]), zero);
          for (const i of run) ctx.lineTo(middle(i), at(s.values[i]!));
          ctx.lineTo(middle(run[run.length - 1]), zero);
          ctx.closePath();
          ctx.fill();
        }
        ctx.globalAlpha = 1;
      });
    }
    ctx.lineWidth = 2;
    ctx.lineCap = ctx.lineJoin = "round";
    series.forEach((s, j) => {
      ctx.strokeStyle = SERIES_COLORS[j];
      for (const run of runs(s.values)) {
        ctx.beginPath();
        run.forEach((i, k) => (k ? ctx.lineTo(middle(i), at(s.values[i]!)) : ctx.moveTo(middle(i), at(s.values[i]!))));
        ctx.stroke();
      }
    });
    ctx.lineCap = "butt";
    ctx.lineJoin = "miter";
    // Points visibles seulement s'ils ont la place ; toujours pour un point seul.
    series.forEach((s, j) => {
      for (const run of runs(s.values)) if (run.length === 1 || band > 26) for (const i of run) dot(ctx, middle(i), at(s.values[i]!), 3.5, SERIES_COLORS[j]);
    });
  } else {
    // 2 px de vide entre deux barres qui se touchent.
    const each = stacked ? 1 : series.length;
    const thick = Math.max(1, Math.min(stacked || each === 1 ? 44 : 24, (band * 0.76) / each));
    const gap = thick > 6 ? 2 : thick > 3 ? 1 : 0;
    for (let i = 0; i < n; i++) {
      let up = 0;
      let down = 0;
      const last = [1, -1].map((sign) => series.map((s) => s.values[i] ?? 0).reduce((k, v, j) => (v * sign > 0 ? j : k), -1));
      series.forEach((s, j) => {
        const v = s.values[i];
        if (!v) return;
        const base = stacked ? (v > 0 ? up : down) : 0;
        if (v > 0) up += v;
        else down += v;
        const a = at(base);
        const b = at(base + v);
        const start = middle(i) - (thick * each) / 2 + (stacked ? 0 : j * thick) + (each > 1 ? gap / 2 : 0);
        const size = thick - (each > 1 ? gap : 0);
        const length = Math.max(1, Math.abs(b - a) - (stacked && base ? gap : 0));
        const end = stacked && j !== last[v > 0 ? 0 : 1] ? "none" : flat ? (v > 0 ? "right" : "left") : v > 0 ? "top" : "bottom";
        ctx.fillStyle = SERIES_COLORS[j];
        if (flat) bar(ctx, v > 0 ? b - length : b, start, length, size, end);
        else bar(ctx, start, v > 0 ? b : b - length, size, length, end);
      });
    }
  }
  // Une bulle par catégorie, avec toutes ses séries.
  for (let i = 0; i < n; i++) {
    const found = lines(i);
    if (!found.length) continue;
    const p = middle(i) - band / 2;
    zones.push(flat ? { x: plot.x, y: p, w: plot.w, h: band, title: categories[i], lines: found } : { x: p, y: plot.y, w: band, h: plot.h, title: categories[i], lines: found });
  }
}

/** Suites de points sans trou. */
function runs(values: (number | null)[]): number[][] {
  const out: number[][] = [];
  values.forEach((v, i) => {
    if (v === null) return;
    const last = out.at(-1);
    if (last && last[last.length - 1] === i - 1) last.push(i);
    else out.push([i]);
  });
  return out;
}

function pie(ctx: Pen, type: ChartType, data: ChartData, area: Box, zones: ChartZone[]) {
  const [s] = data.series;
  let parts = s.values.flatMap((v, i) => (v !== null && v > 0 ? [{ name: data.categories[i], value: v, text: s.texts[i] }] : []));
  const total = parts.reduce((t, p) => t + p.value, 0);
  if (!total) return;
  const most = SERIES_COLORS.length;
  if (parts.length > most) {
    // Trop de parts : les plus petites sont réunies.
    const big = new Set([...parts].sort((a, b) => b.value - a.value).slice(0, most - 1));
    const rest = parts.filter((p) => !big.has(p));
    const value = rest.reduce((t, p) => t + p.value, 0);
    parts = [...parts.filter((p) => big.has(p)), { name: `Autres (${rest.length})`, value, text: value.toLocaleString("fr-FR") }];
  }
  const colors = parts.map((p, i) => (p.name.startsWith("Autres (") && i === most - 1 ? OTHER : SERIES_COLORS[i]));
  const percent = (v: number) => `${((v / total) * 100).toLocaleString("fr-FR", { maximumFractionDigits: v / total < 0.1 ? 1 : 0 })} %`;
  ctx.font = font(12);
  const room = Math.max(...parts.map((p) => ctx.measureText(p.name).width + ctx.measureText(percent(p.value)).width)) + 34;
  const side = Math.min(room, area.w * 0.55);
  const r = Math.max(10, Math.min(area.h / 2, (area.w - side - 24) / 2));
  const cx = area.x + r;
  const cy = area.y + area.h / 2;
  let angle = -Math.PI / 2;
  parts.forEach((p, i) => {
    const next = angle + (p.value / total) * 2 * Math.PI;
    ctx.fillStyle = colors[i];
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.arc(cx, cy, r, angle, next);
    ctx.closePath();
    ctx.fill();
    angle = next;
  });
  // Séparations, puis trou de l'anneau, de la couleur du fond.
  if (parts.length > 1) {
    ctx.strokeStyle = PAGE;
    ctx.lineWidth = 2;
    for (const p of parts) {
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + (r + 1) * Math.cos(angle), cy + (r + 1) * Math.sin(angle));
      ctx.stroke();
      angle += (p.value / total) * 2 * Math.PI;
    }
  }
  if (type === "anneau") {
    ctx.fillStyle = PAGE;
    ctx.beginPath();
    ctx.arc(cx, cy, r * 0.58, 0, 2 * Math.PI);
    ctx.fill();
  }
  const x = cx + r + 24;
  const step = Math.min(22, area.h / parts.length);
  let y = cy - (step * parts.length) / 2 + step / 2 + 4;
  parts.forEach((p, i) => {
    ctx.fillStyle = colors[i];
    ctx.fillRect(x, y - 9, 10, 10);
    const share = percent(p.value);
    ctx.fillStyle = SOFT;
    const end = Math.min(area.x + area.w, x + side);
    const w = ctx.measureText(share).width;
    ctx.fillText(fit(ctx, p.name, end - x - 24 - w), x + 16, y);
    ctx.fillStyle = INK;
    write(ctx, share, end, y, "right");
    zones.push({ x, y: y - step / 2 - 4, w: end - x, h: step, title: p.name, lines: [{ color: colors[i], name: share, text: p.text }] });
    y += step;
  });
  zones.push({ x: cx - r, y: cy - r, w: 2 * r, h: 2 * r, title: s.name, lines: parts.map((p, i) => ({ color: colors[i], name: p.name, text: `${p.text} (${percent(p.value)})` })) });
}
