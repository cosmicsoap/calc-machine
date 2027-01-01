// Panneau de gauche : feuilles du classeur. Mêmes gestes que les onglets d'un
// document dans Typing Machine.

import { ICONS } from "../commun/icons";
import { SEP, popup, type MenuItem } from "../commun/menus";
import type { Workbook } from "../moteur";
import { isBoard } from "../analyse";
import { change as group, deleteTable, duplicateTable, isTable, newTable, renameTable } from "../tables";

interface PanelEvents {
  book: () => Workbook;
  /** Valide la saisie en cours. Faux : ne pas changer de feuille. */
  leave: () => boolean;
  mayChange: () => boolean;
  /** Feuille affichée changée. */
  onShow: () => void;
  /** Liste, nom ou contenu des feuilles modifié. */
  onChange: () => void;
  onError: (error: unknown) => void;
  confirmDelete: (name: string) => Promise<boolean>;
}

export class SheetPanel {
  constructor(
    private readonly list: HTMLElement,
    private readonly events: PanelEvents,
  ) {}

  private get sheets() {
    return this.events
      .book()
      .getWorksheetsProperties()
      .map((sheet, index) => ({ ...sheet, index }));
  }

  render() {
    const book = this.events.book();
    const active = book.getSelectedSheet();
    this.list.replaceChildren(
      ...this.sheets
        .filter((s) => s.state === "visible")
        .map(({ name, index, color }) => {
          const li = document.createElement("li");
          li.role = "presentation";
          const row = document.createElement("div");
          row.className = "tab-row";
          row.classList.toggle("active", index === active);
          row.role = "tab";
          row.tabIndex = index === active ? 0 : -1;
          row.setAttribute("aria-selected", String(index === active));
          row.dataset.sheet = String(index);
          const icon = document.createElement("span");
          icon.className = "tab-icon";
          icon.innerHTML = isTable(book, index) ? ICONS.records : isBoard(book, index) ? ICONS.board : ICONS.table;
          const title = document.createElement("span");
          title.className = "tab-title";
          title.textContent = name;
          title.title = name;
          row.append(icon, title);
          if (color !== undefined && color !== null) {
            const dot = document.createElement("span");
            dot.className = "sheet-color";
            dot.style.background = book.resolveColor(color);
            row.append(dot);
          }
          const more = document.createElement("button");
          more.type = "button";
          more.className = "more";
          more.title = "Actions sur la feuille";
          more.innerHTML = ICONS.more;
          more.addEventListener("click", (e) => {
            e.stopPropagation();
            this.show(index);
            popup(more, this.menu(index));
          });
          row.append(more);
          row.addEventListener("click", () => this.show(index));
          row.addEventListener("dblclick", () => this.rename(index));
          row.addEventListener("contextmenu", (e) => {
            e.preventDefault();
            this.show(index);
            popup(row, this.menu(index));
          });
          row.addEventListener("keydown", (e) => {
            if (e.target !== row) return;
            const rows = [...this.list.querySelectorAll<HTMLElement>(".tab-row")];
            const at = rows.indexOf(row);
            const next = e.key === "ArrowDown" ? rows[at + 1] : e.key === "ArrowUp" ? rows[at - 1] : null;
            if (next) {
              e.preventDefault();
              const target = next.dataset.sheet;
              this.show(Number(target));
              this.list.querySelector<HTMLElement>(`[data-sheet="${target}"]`)?.focus();
            } else if (e.key === "F2") this.rename(index);
          });
          li.append(row);
          return li;
        }),
    );
  }

  show(index: number) {
    const book = this.events.book();
    if (index === book.getSelectedSheet() || !this.events.leave()) return;
    book.setSelectedSheet(index);
    this.events.onShow();
  }

  private change(action: (book: Workbook) => void) {
    if (!this.events.leave() || !this.events.mayChange()) return;
    try {
      action(this.events.book());
      this.events.onChange();
    } catch (error) {
      this.events.onError(error);
    }
    this.events.onShow();
  }

  add() {
    this.change((book) => {
      book.newSheet();
      book.setSelectedSheet(book.getWorksheetsProperties().length - 1);
    });
  }

  addTable() {
    this.change((book) => group(book, () => newTable(book)));
  }

  rename(index: number) {
    const title = this.list.querySelector<HTMLElement>(`[data-sheet="${index}"] .tab-title`);
    if (!title) return;
    const before = title.textContent ?? "";
    title.contentEditable = "plaintext-only";
    title.focus();
    getSelection()?.selectAllChildren(title);
    let done = false;
    const finish = (keep: boolean) => {
      if (done) return;
      done = true;
      const name = (title.textContent ?? "").trim();
      if (keep && name && name !== before) this.change((book) => (isTable(book, index) ? group(book, () => renameTable(book, index, name)) : book.renameSheet(index, name)));
      else this.render();
    };
    title.addEventListener("blur", () => finish(true));
    title.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.key === "Enter" || e.key === "Escape") {
        e.preventDefault();
        finish(e.key === "Enter");
      }
    });
  }

  menu(index: number): MenuItem[] {
    const visible = this.sheets.filter((s) => s.state === "visible");
    const hidden = this.sheets.filter((s) => s.state !== "visible");
    const at = visible.findIndex((s) => s.index === index);
    const colors: [string, string][] = [
      ["Rouge", "#c0392b"],
      ["Orange", "#d9822b"],
      ["Jaune", "#e3b505"],
      ["Vert", "#1e7d46"],
      ["Bleu", "#1155cc"],
      ["Violet", "#7b3fa0"],
    ];
    const move = (to: number) =>
      this.change((book) => {
        book.moveSheet(index, to);
        book.setSelectedSheet(to);
      });
    return [
      { label: "Renommer", action: () => this.rename(index) },
      { label: "Dupliquer", action: () => this.change((book) => (isTable(book, index) ? group(book, () => duplicateTable(book, index)) : book.duplicateSheet(index))) },
      {
        label: "Couleur",
        submenu: [
          { label: "Aucune", action: () => this.change((book) => book.setSheetColor(index, undefined)) },
          ...colors.map(([label, color]) => ({
            label,
            labelStyle: `color:${color}`,
            action: () => this.change((book) => book.setSheetColor(index, color)),
          })),
        ],
      },
      SEP,
      { label: "Monter", disabled: at <= 0, action: () => move(visible[at - 1].index) },
      { label: "Descendre", disabled: at >= visible.length - 1, action: () => move(visible[at + 1].index) },
      SEP,
      { label: "Masquer", disabled: visible.length < 2, action: () => this.change((book) => book.hideSheet(index)) },
      {
        label: "Afficher une feuille masquée",
        disabled: !hidden.length,
        submenu: hidden.length
          ? hidden.map((s) => ({
              label: s.name,
              action: () =>
                this.change((book) => {
                  book.unhideSheet(s.index);
                  book.setSelectedSheet(s.index);
                }),
            }))
          : undefined,
      },
      {
        label: "Supprimer",
        disabled: visible.length < 2,
        action: async () => {
          if (await this.events.confirmDelete(visible[at].name)) this.change((book) => (isTable(book, index) ? group(book, () => deleteTable(book, index)) : book.deleteSheet(index)));
        },
      },
    ];
  }
}
