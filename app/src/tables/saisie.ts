// Contenu et saisie d'une valeur de table, dans la grille ou dans une fiche.

import { writtenUrl } from "../liens";
import { changedOriginal } from "../originaux";
import type { Workbook } from "../moteur";
import { cellInput, cellText, isChecked, isInvalid, isLink, linkChoices, linkedRows, parseDate, splitChoices, type Column, type Table } from "../tables";
import { compareText } from "../tri";

const plain = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

export function element<K extends keyof HTMLElementTagNameMap>(tag: K, className = "", text = ""): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text) el.textContent = text;
  return el;
}

/** Pastille d'un choix. Sa couleur suit sa place dans la liste des choix. */
export function chip(column: Column, value: string) {
  const el = element("span", "tv-chip", value);
  el.dataset.tint = String(Math.max(0, column.options?.indexOf(value) ?? 0) % 8);
  return el;
}

/** Remplit un élément avec la valeur d'une cellule. */
/** Nom d'un fichier joint. Un clic l'ouvre, sauf s'il n'a été qu'écrit. */
function fileChip(column: Column, name: string) {
  const known = !!column.files?.[name];
  const el = element("span", known ? "tv-chip tv-file" : "tv-chip tv-file invalid", name);
  el.title = known ? `Consulter « ${name} »` : "Ce nom a été écrit : aucun fichier n'est joint";
  el.dataset.name = name;
  if (!known || !changedOriginal(column.files![name])) return [el];
  const mark = element("span", "tv-changed", "↻");
  mark.dataset.name = name;
  mark.title = "L'original a été modifié. Cliquez pour mettre à jour la copie.";
  return [el, mark];
}

export function renderValue(el: HTMLElement, book: Workbook, table: Table, column: Column, row: number) {
  const text = cellText(book, table, column, row);
  el.classList.toggle("invalid", isInvalid(book, table, column, row));
  el.classList.toggle("number", column.type === "nombre");
  el.title = el.classList.contains("invalid") && !column.formula ? "Cette valeur ne correspond pas au type de la colonne" : text;
  if (column.type === "case") {
    const on = isChecked(book, table, column, row);
    const box = element("span", "tv-check", on ? "✓" : "");
    box.role = "checkbox";
    box.ariaChecked = String(on);
    el.title = "";
    el.replaceChildren(box);
  } else if (column.type === "choix" && text) el.replaceChildren(chip(column, text));
  else if (column.type === "choixMultiples" && text) el.replaceChildren(...splitChoices(text).map((v) => chip(column, v)));
  else if (column.type === "fichiers" && text) el.replaceChildren(...splitChoices(text).flatMap((name) => fileChip(column, name)));
  else if (column.type === "fichiers" && !column.formula) el.replaceChildren(element("span", "tv-join", "+ Joindre"));
  else if (isLink(column) && text && !el.classList.contains("invalid")) el.replaceChildren(element("span", "tv-link", text));
  else {
    el.replaceChildren(element("span", "tv-text", text));
    const url = column.type === "texte" ? writtenUrl(text) : null;
    if (url) {
      const open = element("button", "tv-url", "↗");
      open.type = "button";
      open.tabIndex = -1;
      open.dataset.url = url;
      open.title = open.ariaLabel = "Ouvrir le lien";
      el.append(open);
    }
  }
}

export interface EditResult {
  text: string;
  links?: number[];
}

interface Option {
  label: string;
  link?: number;
}

/** Champ caché sous la cellule active : il a le clavier, et devient le champ de
    saisie dès le premier caractère, accent composé compris. */
export interface Sink {
  root: HTMLElement;
  input: HTMLTextAreaElement;
}

export function newSink(): Sink {
  const root = element("div", "tv-field idle");
  const input = element("textarea");
  input.rows = 1;
  input.wrap = "off";
  input.autocomplete = "off";
  input.ariaLabel = "Cellule";
  root.append(input);
  return { root, input };
}

/** Champ de saisie d'une cellule, avec sa liste ou son calendrier. */
export class CellField {
  readonly root: HTMLElement;
  readonly input: HTMLTextAreaElement;
  private readonly list = element("div", "menu tv-list");
  private options: Option[] = [];
  private shown: Option[] = [];
  private at = -1;
  private month = new Date();
  private link: number | undefined;
  /** Lignes liées d'une colonne à plusieurs liens. Le champ sert alors à chercher. */
  private links: Set<number> | null = null;
  private relinked = false;
  private readonly original: string;

  constructor(
    book: Workbook,
    table: Table,
    private readonly column: Column,
    row: number | null,
    private readonly events: {
      /** `move` : sens du déplacement après la validation. */
      done: (result: EditResult | null, move?: "down" | "up" | "left" | "right") => void;
    },
    text?: string,
    /** Champ caché où la frappe a déjà commencé. */
    private readonly sink?: Sink,
  ) {
    ({ root: this.root, input: this.input } = sink ?? newSink());
    this.root.classList.remove("idle");
    this.original = row ? cellInput(book, table, column, row) : "";
    this.input.spellcheck = column.type === "texte";
    if (!sink) this.input.value = text ?? this.original;
    this.input.ariaLabel = column.name;
    this.root.append(this.list);
    if (column.type === "references") {
      this.links = new Set(row ? linkedRows(book, table, column, row) : []);
      // Un texte à corriger reste dans le champ.
      if (this.links.size && !sink) this.input.value = text ?? "";
      this.input.placeholder = this.original || "Rechercher";
    }
    if (isLink(column)) this.options = linkChoices(book, column).map(({ row: link, label }) => ({ label, link })).sort((a, b) => compareText(a.label, b.label));
    // Les lignes déjà liées d'abord.
    if (this.links?.size) this.options = [...this.options.filter((o) => this.links!.has(o.link!)), ...this.options.filter((o) => !this.links!.has(o.link!))];
    if (column.type === "choix" || column.type === "choixMultiples") this.options = (column.options ?? []).map((label) => ({ label }));
    const day = parseDate(this.input.value);
    if (day) this.month = new Date(Number(day.slice(6)), Number(day.slice(3, 5)) - 1, 1);
    this.input.addEventListener("input", () => {
      this.at = -1;
      this.link = undefined;
      this.show(true);
    });
    this.input.addEventListener("keydown", (e) => this.key(e));
    this.list.addEventListener("mousedown", (e) => e.preventDefault());
    this.show(text !== undefined || !!sink);
  }

  private get multiple() {
    return this.column.type === "choixMultiples" || !!this.links;
  }

  focus() {
    if (!this.sink) {
      this.input.focus({ preventScroll: true });
      this.input.setSelectionRange(this.input.value.length, this.input.value.length);
      if (this.options.length && !this.multiple) this.input.select();
    }
    // La liste s'ouvre au-dessus quand la place manque en dessous.
    const box = this.root.getBoundingClientRect();
    const room = this.root.closest(".tv-scroll, .tv-card")?.getBoundingClientRect() ?? { top: 0, bottom: window.innerHeight };
    // Une liste filtrée peut regagner toute sa hauteur ; un calendrier ne change pas.
    const needed = this.list.classList.contains("tv-calendar") ? this.list.offsetHeight + 6 : 226;
    const below = room.bottom - box.bottom;
    const above = box.top - room.top;
    const up = below < needed && above > below;
    this.root.classList.toggle("up", up);
    // Fenêtre trop basse des deux côtés : la liste sort du cadre du tableau.
    if (Math.max(below, above) < needed) {
      const top = up ? Math.max(4, box.top - needed + 3) : Math.min(box.bottom + 3, window.innerHeight - needed);
      this.list.style.cssText = `position:fixed;left:${box.left}px;top:${top}px;bottom:auto;min-width:${box.width}px;`;
    }
  }

  /** Valeur saisie, `null` si rien n'a changé. */
  result(): EditResult | null {
    const text = this.input.value;
    // Une recherche laissée en plan ne remplace pas des liens.
    if (this.relinked) return { text: "", links: [...this.links!] };
    if (this.links?.size) return null;
    if (this.link) return { text, links: [this.link] };
    return text === this.original ? null : { text };
  }

  private show(typing: boolean) {
    const { type } = this.column;
    if (type === "date") return this.showCalendar();
    if (!["choix", "choixMultiples", "reference", "references"].includes(type)) {
      this.list.hidden = true;
      return;
    }
    const chosen = this.multiple && !this.links ? splitChoices(this.input.value) : [];
    const last = this.multiple && !this.links ? (this.input.value.split(",").at(-1) ?? "").trim() : this.input.value.trim();
    // Une valeur entière est affichée avec tous les autres choix.
    const whole = !typing || this.options.some((o) => o.label === last);
    this.shown = whole ? this.options : this.options.filter((o) => plain(o.label).includes(plain(last)));
    const rows = this.shown.slice(0, 200).map((option, i) => {
      const row = element("button", "menu-item");
      row.type = "button";
      row.tabIndex = -1;
      row.classList.toggle("on", i === this.at);
      const on = this.links ? this.links.has(option.link!) : this.multiple ? chosen.includes(option.label) : option.label === this.original;
      row.append(element("span", "check", on ? "✓" : ""), isLink(this.column) ? element("span", "label", option.label) : chip(this.column, option.label));
      row.addEventListener("click", () => this.choose(option));
      return row;
    });
    if (!whole && last && !isLink(this.column)) {
      const add = element("div", "tv-hint", `Entrée ajoute « ${last} » aux choix`);
      rows.push(add as unknown as HTMLButtonElement);
    } else if (!rows.length) rows.push(element("div", "tv-hint", isLink(this.column) ? "Aucune ligne à lier" : "Écrivez un premier choix") as unknown as HTMLButtonElement);
    this.list.hidden = false;
    this.list.replaceChildren(...rows);
    this.list.querySelector(".on")?.scrollIntoView({ block: "nearest" });
  }

  private choose(option: Option) {
    if (!this.multiple) {
      this.input.value = option.label;
      this.link = option.link;
      this.events.done(this.result());
      return;
    }
    if (this.links) {
      if (!this.links.delete(option.link!)) this.links.add(option.link!);
      this.relinked = true;
      this.input.value = "";
      this.show(false);
      return;
    }
    // Retire le début de mot tapé, puis ajoute ou retire le choix.
    const known = new Set(this.options.map((o) => o.label));
    const values = splitChoices(this.input.value).filter((v) => known.has(v));
    const at = values.indexOf(option.label);
    if (at < 0) values.push(option.label);
    else values.splice(at, 1);
    this.input.value = values.join(", ");
    this.show(false);
  }

  private showCalendar() {
    const typed = parseDate(this.input.value);
    const year = this.month.getFullYear();
    const month = this.month.getMonth();
    const head = element("div", "tv-month");
    const step = (label: string, title: string, by: number) => {
      const button = element("button", "", label);
      button.type = "button";
      button.tabIndex = -1;
      button.title = title;
      button.addEventListener("click", () => {
        this.month = new Date(year, month + by, 1);
        this.showCalendar();
      });
      return button;
    };
    head.append(step("‹", "Mois précédent", -1), element("span", "", this.month.toLocaleDateString("fr-FR", { month: "long", year: "numeric" })), step("›", "Mois suivant", 1));
    const days = element("div", "tv-days");
    for (const name of ["L", "M", "M", "J", "V", "S", "D"]) days.append(element("span", "", name));
    const shift = (new Date(year, month, 1).getDay() + 6) % 7;
    for (let i = 0; i < 42; i++) {
      const day = new Date(year, month, 1 - shift + i);
      const text = day.toLocaleDateString("fr-FR", { day: "2-digit", month: "2-digit", year: "numeric" });
      const button = element("button", "", String(day.getDate()));
      button.type = "button";
      button.tabIndex = -1;
      button.title = text;
      button.classList.toggle("other", day.getMonth() !== month);
      button.classList.toggle("on", text === typed);
      button.classList.toggle("today", day.toDateString() === new Date().toDateString());
      button.addEventListener("click", () => {
        this.input.value = text;
        this.events.done(this.result());
      });
      days.append(button);
    }
    this.list.hidden = false;
    this.list.classList.add("tv-calendar");
    this.list.replaceChildren(head, days);
  }

  private key(e: KeyboardEvent) {
    if (e.isComposing) return;
    e.stopPropagation();
    if (e.key === "Escape") {
      e.preventDefault();
      this.events.done(null);
    } else if (e.key === "Enter" || e.key === "Tab") {
      e.preventDefault();
      let option: Option | undefined = this.shown[this.at];
      // Le début d'un nom suffit s'il ne laisse qu'une ligne.
      if (this.links && !option && this.input.value.trim() && this.shown.length === 1) option = this.shown[0];
      if (option && e.key === "Enter" && this.multiple) {
        this.at = -1;
        return this.choose(option);
      }
      if (option && !this.links) {
        this.input.value = option.label;
        this.link = option.link;
      } else if (this.column.type === "reference" && this.input.value.trim()) {
        // Le début d'un nom suffit s'il ne laisse qu'une ligne.
        const typed = plain(this.input.value.trim());
        const exact = this.options.filter((o) => plain(o.label) === typed);
        const found = exact.length ? exact : this.shown;
        if (this.input.value !== this.original && (found.length === 1 || exact.length)) {
          this.input.value = found[0].label;
          this.link = found[0].link;
        }
      }
      const move = e.key === "Tab" ? (e.shiftKey ? "left" : "right") : e.shiftKey ? "up" : "down";
      this.events.done(this.result(), move);
    } else if ((e.key === "ArrowDown" || e.key === "ArrowUp") && this.shown.length) {
      e.preventDefault();
      const n = Math.min(this.shown.length, 200);
      this.at = this.at < 0 && e.key === "ArrowUp" ? n - 1 : (this.at + (e.key === "ArrowDown" ? 1 : -1) + n) % n;
      this.show(true);
    }
  }
}
