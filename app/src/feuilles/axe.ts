// Positions des lignes ou des colonnes d'une feuille, en pixels à 100 %.
// Seules les tailles différentes de la taille par défaut sont décrites, par
// suites : le calcul reste rapide sur un million de lignes.

import type { AxisSizes } from "../moteur";

export class Axis {
  private readonly size: number;
  private readonly runs: { first: number; last: number; size: number; start: number }[] = [];
  readonly count: number;

  constructor(sizes: AxisSizes, count: number) {
    this.size = sizes.default_size;
    this.count = count;
    let next = 1;
    let start = 0;
    for (const run of [...sizes.runs].sort((a, b) => a.first - b.first)) {
      start += (run.first - next) * this.size;
      this.runs.push({ ...run, start });
      start += (run.last - run.first + 1) * run.size;
      next = run.last + 1;
    }
  }

  /** Dernière suite pour laquelle `test` est vrai (les suites sont triées). */
  private lastRun(test: (run: { first: number; start: number }) => boolean) {
    let low = 0;
    let high = this.runs.length;
    while (low < high) {
      const mid = (low + high) >> 1;
      if (test(this.runs[mid])) low = mid + 1;
      else high = mid;
    }
    return low ? this.runs[low - 1] : undefined;
  }

  sizeOf(index: number): number {
    const run = this.lastRun((r) => r.first <= index);
    return run && index <= run.last ? run.size : this.size;
  }

  /** Position du début de la ligne ou de la colonne (à partir de 1). */
  start(index: number): number {
    const run = this.lastRun((r) => r.first <= index);
    if (!run) return (index - 1) * this.size;
    const inside = Math.min(index, run.last + 1) - run.first;
    return run.start + inside * run.size + Math.max(0, index - run.last - 1) * this.size;
  }

  /** Ligne ou colonne à cette position. */
  at(position: number): number {
    const p = Math.max(0, position);
    const run = this.lastRun((r) => r.start <= p);
    let index: number;
    if (!run) index = 1 + Math.floor(p / this.size);
    else {
      const rest = p - run.start;
      const length = (run.last - run.first + 1) * run.size;
      index = rest < length ? run.first + Math.floor(rest / run.size) : run.last + 1 + Math.floor((rest - length) / this.size);
    }
    return Math.min(this.count, index);
  }
}
