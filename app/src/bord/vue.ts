// Affichage d'un tableau de bord à la place de la grille.

import { BLOCKS, blockTitle, newBlock, readBoard, reader, removeBlock, saveBlock, writeBoard, type Block, type BlockKind, type Board } from "../analyse";
import { ICONS } from "../commun/icons";
import { SEP, popup, type MenuItem } from "../commun/menus";
import type { ChartZone } from "../feuilles/trace-graphique";
import { group } from "../groupe";
import type { Workbook } from "../moteur";
import type { Ask } from "../tables/fenetres";
import { element } from "../tables/saisie";
import { renderContent } from "./contenu";
import { askBlock } from "./fenetre";

interface Host {
  book: () => Workbook;
  change: (action: () => void) => void;
  ask: Ask;
  hover: (zone: ChartZone | null, event: MouseEvent) => void;
  /** Ouvre la fiche d'une ligne dans sa table. */
  open: (sheet: number, row: number) => void;
}

const WIDTHS: [number, string][] = [
  [1, "Un quart"],
  [2, "La moitié"],
  [3, "Trois quarts"],
  [4, "Toute la page"],
];

const DETAILS: Record<BlockKind, string> = {
  croise: "Des totaux par catégorie, en lignes et en colonnes",
  graphique: "Les mêmes totaux, dessinés",
  chiffre: "Un total ou une moyenne, en grand",
  liste: "Les premières lignes d'une table ou d'une vue",
  texte: "Un titre, une explication, un rappel",
};

export class BoardView {
  private board: Board | null = null;
  private readonly page = element("div", "tb-page");

  readonly editing = false;
  readonly commit = () => true;

  constructor(
    private readonly root: HTMLElement,
    private readonly host: Host,
  ) {
    this.root.tabIndex = -1;
    this.root.append(this.page);
  }

  get shown() {
    return !!this.board;
  }

  focus() {
    this.root.focus({ preventScroll: true });
  }

  show() {
    const before = this.board?.sheet;
    const book = this.host.book();
    this.board = readBoard(book, book.getSelectedSheet());
    this.root.hidden = !this.board;
    document.body.classList.toggle("board-on", !!this.board);
    if (!this.board) return this.page.replaceChildren();
    if (before !== this.board.sheet) this.root.scrollTo(0, 0);
    this.draw();
  }

  private draw() {
    const book = this.host.book();
    const { blocks } = this.board!;
    const read = reader(book);
    const add = element("button", "tb-add", blocks.length ? "+ Ajouter un bloc" : "Ajouter un premier bloc");
    add.type = "button";
    add.addEventListener("click", () => popup(add, this.addItems()));
    const parts: HTMLElement[] = blocks.map((block, at) => {
      const card = element("section", `tb-card tb-${block.kind}`);
      card.style.gridColumn = `span ${block.width}`;
      const title = blockTitle(book, block, read);
      card.ariaLabel = title || BLOCKS[block.kind];
      const more = element("button", "tb-more");
      more.type = "button";
      more.title = "Actions sur le bloc";
      more.innerHTML = ICONS.more;
      more.addEventListener("click", () => popup(more, this.blockItems(block, at), { align: "right" }));
      card.append(element("h3", "", title), more, renderContent(book, block, read, { hover: this.host.hover, open: this.host.open }));
      card.addEventListener("contextmenu", (e) => {
        e.preventDefault();
        popup(more, this.blockItems(block, at), { align: "right" });
      });
      card.addEventListener("dblclick", (e) => {
        if (!(e.target as HTMLElement).closest("button, .tb-list")) void this.edit(block);
      });
      return card;
    });
    if (!blocks.length) {
      const empty = element("div", "tb-empty");
      empty.append(
        element("h2", "", "Tableau de bord"),
        element("p", "", "Réunissez ici des totaux, des graphiques et des listes tirés de vos tables et de vos feuilles. Tout se met à jour quand vos données changent."),
      );
      parts.push(empty);
    }
    this.page.replaceChildren(...parts, add);
  }

  private addItems(): MenuItem[] {
    return (Object.keys(BLOCKS) as BlockKind[]).map((kind) => ({ label: BLOCKS[kind], detail: DETAILS[kind], action: () => void this.add(kind) }));
  }

  private blockItems(block: Block, at: number): MenuItem[] {
    const { blocks } = this.board!;
    const move = (to: number) =>
      this.update((list) => {
        list.splice(to, 0, ...list.splice(at, 1));
      });
    return [
      { label: "Modifier…", action: () => void this.edit(block) },
      { label: "Largeur", submenu: WIDTHS.map(([width, label]) => ({ label, checked: block.width === width, action: () => this.update((list) => (list[at].width = width)) })) },
      { label: "Dupliquer", action: () => this.host.change(() => this.save({ ...block, id: 0 })) },
      SEP,
      { label: "Placer avant", disabled: !at, action: () => move(at - 1) },
      { label: "Placer après", disabled: at === blocks.length - 1, action: () => move(at + 1) },
      SEP,
      { label: "Supprimer", action: () => this.host.change(() => group(this.host.book(), () => removeBlock(this.host.book(), this.board!.sheet, block.id))) },
    ];
  }

  private save(block: Block, cells?: Parameters<typeof saveBlock>[3]) {
    const book = this.host.book();
    group(book, () => saveBlock(book, this.board!.sheet, block, cells));
  }

  private update(action: (blocks: Block[]) => void) {
    this.host.change(() => {
      const board = readBoard(this.host.book(), this.board!.sheet)!;
      action(board.blocks);
      writeBoard(this.host.book(), board);
    });
  }

  async add(kind: BlockKind) {
    // Même source que le bloc précédent : on compare souvent les mêmes données.
    const last = [...this.board!.blocks].reverse().find((b) => b.source)?.source;
    await this.edit(newBlock(kind, last), true);
  }

  private async edit(block: Block, last = false) {
    const chosen = await askBlock(this.host.ask, this.host.book(), block, this.board!.sheet);
    if (!chosen) return;
    this.host.change(() => this.save(chosen.block, chosen.cells));
    if (last) this.root.scrollTo(0, this.root.scrollHeight);
  }

  /** Menus propres au tableau de bord. */
  menus(name: string): MenuItem[] | null {
    if (name === "Insertion") return this.addItems();
    return ["Édition", "Format", "Données"].includes(name) ? [] : null;
  }
}
