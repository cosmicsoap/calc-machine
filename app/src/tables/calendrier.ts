// Vue en calendrier : un mois, avec les lignes d'une table à leur date.

import type { Workbook } from "../moteur";
import { cellText, parseDate, rowTitle, type Column, type Table } from "../tables";
import { chip, element } from "./saisie";

/** Lignes montrées dans un jour ; les autres se déplient. */
const SHOWN = 4;

export interface Month {
  book: Workbook;
  table: Table;
  /** Colonne qui place les lignes. */
  column: Column;
  /** Colonne de choix qui les colore. */
  tint?: Column;
  /** Colonnes de date proposées. */
  dates: Column[];
  rows: number[];
  /** Premier jour du mois montré. */
  month: Date;
  /** Jours dépliés, en jj/mm/aaaa. */
  unfolded: Set<string>;
  open: number | null;
}

interface Host {
  show: (month: Date) => void;
  use: (column: Column) => void;
  openRow: (row: number) => void;
  /** Ajoute une ligne à cette date. */
  add: (date: string) => void;
  move: (row: number, date: string) => void;
  unfold: (date: string) => void;
}

export const dayText = (d: Date) => [String(d.getDate()).padStart(2, "0"), String(d.getMonth() + 1).padStart(2, "0"), d.getFullYear()].join("/");

export function drawMonth(root: HTMLElement, state: Month, host: Host) {
  const { book, table, column, tint, rows, month, unfolded } = state;
  const days = new Map<string, number[]>();
  const undated: number[] = [];
  for (const row of rows) {
    const date = parseDate(cellText(book, table, column, row));
    if (!date) undated.push(row);
    else if (days.has(date)) days.get(date)!.push(row);
    else days.set(date, [row]);
  }

  const head = element("div", "cal-head");
  const button = (className: string, label: string, title: string, action: () => void) => {
    const b = element("button", className, label);
    b.type = "button";
    b.title = title;
    b.addEventListener("click", action);
    return b;
  };
  const step = (by: number) => host.show(new Date(month.getFullYear(), month.getMonth() + by, 1));
  const now = new Date();
  head.append(
    button("round", "‹", "Mois précédent", () => step(-1)),
    button("round", "›", "Mois suivant", () => step(1)),
    element("h3", "", month.toLocaleDateString("fr-FR", { month: "long", year: "numeric" })),
    button("small", "Aujourd'hui", "Revenir au mois en cours", () => host.show(new Date(now.getFullYear(), now.getMonth(), 1))),
  );
  if (state.dates.length > 1) {
    const pick = element("select", "cal-column");
    pick.ariaLabel = "Date utilisée";
    pick.append(...state.dates.map((c) => new Option(c.name, String(c.id))));
    pick.value = String(column.id);
    pick.addEventListener("change", () => host.use(state.dates.find((c) => String(c.id) === pick.value)!));
    head.append(pick);
  }

  const item = (row: number) => {
    const b = element("button", "cal-item");
    b.type = "button";
    const title = rowTitle(book, table, row);
    b.title = title;
    b.dataset.row = String(row);
    b.classList.toggle("open", row === state.open);
    const value = tint && cellText(book, table, tint, row);
    const color = value ? chip(tint, value).dataset.tint : undefined;
    if (color !== undefined) b.dataset.tint = color;
    b.append(element("span", "", title));
    b.addEventListener("mousedown", (e) => drag(e, row, b));
    b.addEventListener("click", () => host.openRow(row));
    return b;
  };

  /** Glisse une ligne vers un autre jour. */
  const drag = (start: MouseEvent, row: number, from: HTMLElement) => {
    if (start.button !== 0 || column.formula) return;
    let target: HTMLElement | null = null;
    let moving = false;
    const move = (e: MouseEvent) => {
      if (!moving && Math.hypot(e.clientX - start.clientX, e.clientY - start.clientY) < 5) return;
      e.preventDefault();
      moving = true;
      from.classList.add("moving");
      target?.classList.remove("target");
      target = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>(".cal-day") ?? null;
      if (target && !root.contains(target)) target = null;
      target?.classList.add("target");
    };
    const stop = () => {
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", stop);
      from.classList.remove("moving");
      target?.classList.remove("target");
      if (!moving) return;
      // Le clic qui suit le glissement n'ouvre pas la fiche.
      const swallow = (e: MouseEvent) => (e.stopPropagation(), e.preventDefault());
      window.addEventListener("click", swallow, { capture: true, once: true });
      setTimeout(() => window.removeEventListener("click", swallow, true));
      const date = target?.dataset.date;
      if (date && date !== parseDate(cellText(book, table, column, row))) host.move(row, date);
    };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", stop);
  };

  const grid = element("div", "cal-grid");
  for (const name of ["lun.", "mar.", "mer.", "jeu.", "ven.", "sam.", "dim."]) grid.append(element("div", "cal-name", name));
  // La semaine commence le lundi.
  const offset = (month.getDay() + 6) % 7;
  const count = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  const today = dayText(now);
  for (let i = 0; i < Math.ceil((offset + count) / 7) * 7; i++) {
    const day = new Date(month.getFullYear(), month.getMonth(), 1 - offset + i);
    const date = dayText(day);
    const cell = element("div", "cal-day");
    cell.dataset.date = date;
    cell.classList.toggle("other", day.getMonth() !== month.getMonth());
    cell.classList.toggle("today", date === today);
    const top = element("div", "cal-top");
    top.append(element("span", "cal-number", String(day.getDate())));
    if (!column.formula) top.append(button("cal-add", "+", `Ajouter une ligne le ${date}`, () => host.add(date)));
    cell.append(top);
    const found = days.get(date) ?? [];
    const all = unfolded.has(date) || found.length <= SHOWN;
    cell.append(...found.slice(0, all ? undefined : SHOWN - 1).map(item));
    if (!all) cell.append(button("cal-more", `+ ${found.length - SHOWN + 1} autres`, "Tout montrer", () => host.unfold(date)));
    if (!column.formula) {
      cell.addEventListener("dblclick", (e) => {
        if (!(e.target as HTMLElement).closest("button")) host.add(date);
      });
    }
    grid.append(cell);
  }

  const parts: HTMLElement[] = [head, grid];
  if (undated.length) {
    const block = element("div", "cal-undated");
    block.append(element("h4", "", `Sans date : ${undated.length}`), ...undated.slice(0, 50).map(item));
    if (undated.length > 50) block.append(element("span", "tv-hint", `et ${undated.length - 50} autres`));
    parts.push(block);
  }
  root.replaceChildren(...parts);
}
