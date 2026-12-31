// Menu des choix d'une cellule à liste déroulante. Le clavier reste dans la
// cellule : la saisie filtre, les flèches choisissent, Entrée valide.

import type { Choice } from "../listes";

const fold = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

export class ChoiceMenu {
  private readonly el = document.createElement("div");
  private all: Choice[] = [];
  private shown: Choice[] = [];
  private at = -1;

  constructor(
    parent: HTMLElement,
    private readonly pick: (choice: Choice) => void,
  ) {
    this.el.className = "menu choice-menu";
    this.el.setAttribute("role", "listbox");
    this.el.hidden = true;
    parent.append(this.el);
    // Le clic ne prend pas le clavier à la cellule.
    this.el.addEventListener("mousedown", (e) => {
      e.preventDefault();
      e.stopPropagation();
    });
    this.el.addEventListener("click", (e) => {
      const row = (e.target as HTMLElement).closest<HTMLElement>(".menu-item");
      if (row) this.pick(this.shown[Number(row.dataset.index)]);
    });
  }

  get open() {
    return !this.el.hidden;
  }

  /** Choix surligné, que valide Entrée. */
  get current(): Choice | undefined {
    return this.open ? this.shown[this.at] : undefined;
  }

  /** Ouvre avec tous les choix ; `value` est la valeur actuelle. */
  show(all: Choice[], value: string) {
    this.all = all;
    this.shown = all;
    this.at = all.findIndex((c) => c.label === value);
    this.render(value);
  }

  /** Garde les choix qui contiennent le texte saisi. Le premier est surligné si
      les autres valeurs sont refusées ; sinon Entrée garde le texte écrit. */
  filter(all: Choice[], text: string, strict: boolean) {
    this.all = all;
    const wanted = fold(text.trim());
    const starts = this.all.filter((c) => fold(c.label).startsWith(wanted));
    this.shown = [...starts, ...this.all.filter((c) => !starts.includes(c) && fold(c.label).includes(wanted))];
    this.at = strict && wanted && this.shown.length ? 0 : -1;
    this.render("");
  }

  move(by: number) {
    if (!this.shown.length) return;
    this.at = this.at < 0 ? (by > 0 ? 0 : this.shown.length - 1) : (this.at + by + this.shown.length) % this.shown.length;
    this.mark();
  }

  close() {
    this.el.hidden = true;
  }

  private render(value: string) {
    if (!this.shown.length) return this.close();
    this.el.replaceChildren(
      ...this.shown.map((choice, i) => {
        const row = document.createElement("div");
        row.className = "menu-item";
        row.setAttribute("role", "option");
        row.dataset.index = String(i);
        const check = document.createElement("span");
        check.className = "check";
        check.textContent = value && choice.label === value ? "✓" : "";
        const label = document.createElement("span");
        label.className = "label";
        label.textContent = choice.label;
        row.append(check, label);
        return row;
      }),
    );
    this.el.hidden = false;
    this.mark();
  }

  private mark() {
    [...this.el.children].forEach((row, i) => {
      row.classList.toggle("on", i === this.at);
      row.setAttribute("aria-selected", String(i === this.at));
    });
    this.el.children[this.at]?.scrollIntoView({ block: "nearest" });
  }

  /** Sous la cellule, ou au-dessus s'il manque de place. */
  place(box: { left: number; top: number; width: number; height: number }, view: HTMLElement) {
    if (!this.open) return;
    const s = this.el.style;
    s.minWidth = `${Math.max(140, box.width)}px`;
    const below = view.clientHeight - box.top - box.height - 8;
    const above = box.top - 8;
    const up = below < Math.min(180, this.el.scrollHeight) && above > below;
    s.maxHeight = `${Math.max(80, Math.min(280, up ? above : below))}px`;
    s.left = `${Math.max(4, Math.min(box.left, view.clientWidth - this.el.offsetWidth - 4))}px`;
    s.top = `${up ? box.top - this.el.offsetHeight - 3 : box.top + box.height + 3}px`;
  }
}
