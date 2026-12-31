// Aide : guide intégré, raccourcis clavier, À propos, signalement d'un problème.
// Le guide (docs/guide.md) et les nouveautés (CHANGELOG.md) sont inclus dans
// l'application à la fabrication.

import { invoke } from "@tauri-apps/api/core";
import { getVersion } from "@tauri-apps/api/app";
import { marked } from "marked";

import changelog from "../../../CHANGELOG.md?raw";
import guide from "../../../docs/guide.md?raw";
import lexend from "../../public/polices/OFL-Lexend.txt?raw";
import type { MenuItem } from "./menus";
import { isLinux, isMac, shortcutLabel } from "./platform";

export const PROJECT = "https://github.com/cosmicsoap/calc-machine";
const NEWS = "Nouveautés";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

export const appVersion = () => getVersion().catch(() => "");
const openLink = (url: string) => invoke<void>("ouvrir_lien", { adresse: url });

// --- Guide -------------------------------------------------------------------------

interface Section {
  title: string;
  html: string;
}

/** Découpe un texte Markdown à chaque titre « ## ». */
function sections(markdown: string): Section[] {
  return markdown
    .replace(/\r\n/g, "\n")
    .split(/^## /m)
    .slice(1)
    .map((part) => {
      const end = part.indexOf("\n");
      return { title: part.slice(0, end).trim(), html: marked.parse(part.slice(end + 1), { async: false }) };
    });
}

const escapeHtml = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;");

async function allSections(version: string): Promise<Section[]> {
  const list = sections(guide);
  const licences = list.at(-1)!;
  // Long texte, chargé seulement avec le guide.
  const software = (await import("../../../docs/licences.txt?raw")).default;
  licences.html += `<h3>Lexend</h3><pre>${escapeHtml(lexend)}</pre><h3>Tous les logiciels inclus</h3><pre>${escapeHtml(software)}</pre>`;
  const news = sections(changelog).map((s) => `<h3>${escapeHtml(s.title)}</h3>${s.html}`);
  const intro = version ? `<p>Vous utilisez la version <strong>${escapeHtml(version)}</strong>.</p>` : "";
  list.splice(1, 0, { title: NEWS, html: intro + news.join("") });
  return list;
}

export class Guide {
  /** Onglet ouvert, même si un classeur est affiché à sa place. */
  opened = false;
  shown = false;
  private list: Section[] = [];
  private at = 0;

  /** `onChange` : onglet du guide ouvert, fermé, affiché ou masqué. */
  constructor(private readonly onChange: () => void) {}

  /** Affiche le guide, à la section donnée ou là où on l'avait laissé. */
  async open(title?: string) {
    if (!this.list.length) this.list = await allSections(await appVersion());
    const index = this.list.findIndex((s) => s.title === title);
    if (index >= 0) this.at = index;
    this.opened = true;
    this.toggle(true);
    this.render();
  }

  openNews = () => this.open(NEWS);
  openStart = () => this.open(this.list[0]?.title);

  hide() {
    if (this.shown) this.toggle(false);
  }

  close() {
    this.opened = false;
    this.toggle(false);
  }

  private toggle(on: boolean) {
    this.shown = on;
    document.body.classList.toggle("guide-on", on);
    $("guide-page").hidden = $("guide-panel").hidden = !on;
    // La grille reste en place dessous, sans recevoir le clavier.
    for (const el of $("guide-page").parentElement!.children) if (el.id !== "guide-page") (el as HTMLElement).inert = on;
    this.onChange();
  }

  private render() {
    $("guide-list").replaceChildren(
      ...this.list.map((section, i) => {
        const item = document.createElement("li");
        const row = document.createElement("div");
        row.className = "tab-row";
        row.classList.toggle("active", i === this.at);
        row.tabIndex = 0;
        row.role = "tab";
        row.setAttribute("aria-selected", String(i === this.at));
        const title = document.createElement("span");
        title.className = "tab-title";
        title.textContent = section.title;
        row.append(title);
        const show = (index: number) => {
          this.at = Math.max(0, Math.min(index, this.list.length - 1));
          this.render();
          $("guide-list").querySelector<HTMLElement>(".active")?.focus();
        };
        row.addEventListener("click", () => show(i));
        row.addEventListener("keydown", (e) => {
          const by = { ArrowDown: 1, ArrowUp: -1 }[e.key];
          if (!by) return;
          e.preventDefault();
          show(i + by);
        });
        item.append(row);
        return item;
      }),
    );
    const { title, html } = this.list[this.at];
    const page = $("guide-page");
    page.innerHTML = `<article><h1>${escapeHtml(title)}</h1>${html}</article>`;
    page.scrollTop = 0;
  }
}

// --- Raccourcis clavier -------------------------------------------------------------

type Row = [label: string, shortcut: string];

/** Raccourcis absents des menus. */
const others = (): Row[] => [
  ["Modifier la cellule", "F2"],
  ["Aller à la ligne dans la cellule", isMac ? "⌥↩" : "Alt+Entrée"],
  ["Ouvrir la liste déroulante", isMac ? "⌥↓" : "Alt+↓"],
  ["Aller au bord des données", `${isMac ? "⌘" : "Ctrl"} + flèche`],
  ["Étendre la sélection", `${isMac ? "⇧" : "Maj"} + flèche`],
  ["Première cellule de la feuille", isMac ? "⌘↖" : "Ctrl+Début"],
  ["Dernière cellule remplie", isMac ? "⌘↘" : "Ctrl+Fin"],
];

/** Seuls les raccourcis : certains menus montrent un exemple à cette place. */
const isShortcut = (text: string) => /[⌘⇧⌥⌃⌫]|^F\d+$/.test(text);

const rowsOf = (items: MenuItem[]): Row[] =>
  items.flatMap((item): Row[] => {
    if (item.submenu) return rowsOf(item.submenu);
    return item.shortcut && item.label && isShortcut(item.shortcut) ? [[item.label, item.shortcut]] : [];
  });

export function openShortcuts(menus: { label: string; items: () => MenuItem[] }[]) {
  const dialog = $<HTMLDialogElement>("shortcuts-dialog");
  if (dialog.open) return;
  const groups: [string, Row[]][] = [...menus.map((m): [string, Row[]] => [m.label, rowsOf(m.items())]), ["Dans la grille", others()]];
  $("shortcuts-list").replaceChildren(
    ...groups
      .filter(([, rows]) => rows.length)
      .map(([title, rows]) => {
        const section = document.createElement("section");
        const heading = document.createElement("h3");
        heading.textContent = title;
        const list = document.createElement("dl");
        for (const [label, shortcut] of rows) {
          const row = document.createElement("div");
          row.append(
            Object.assign(document.createElement("dt"), { textContent: label }),
            Object.assign(document.createElement("dd"), { textContent: shortcutLabel(shortcut) }),
          );
          list.append(row);
        }
        section.append(heading, list);
        return section;
      }),
  );
  dialog.showModal();
}

// --- À propos, signaler un problème ---------------------------------------------------

export async function openAbout() {
  const dialog = $<HTMLDialogElement>("about-dialog");
  const version = await appVersion();
  if (dialog.open) return;
  $("about-version").textContent = version && `Version ${version}`;
  dialog.showModal();
}

/** Longueur d'adresse acceptée par le système et par GitHub. */
const MAX_URL = isMac || isLinux ? 7000 : 1900;

export async function openReport() {
  const dialog = $<HTMLDialogElement>("report-dialog");
  const [version, system] = await Promise.all([appVersion(), invoke<string>("systeme").catch(() => "?")]);
  if (dialog.open) return;
  $("report-infos").textContent = `Calc machine ${version || "?"}\n${system}`;
  $("report-status").textContent = "";
  dialog.showModal();
  $("report-text").focus();
}

async function sendReport() {
  const input = $<HTMLTextAreaElement>("report-text");
  const status = $("report-status");
  const text = input.value.trim();
  if (!text) {
    status.textContent = "Décrivez d'abord le problème.";
    input.focus();
    return;
  }
  const first = [...text.split("\n")[0]];
  const title = first.length > 80 ? `${first.slice(0, 79).join("")}…` : first.join("");
  const url = (body: string) => `${PROJECT}/issues/new?${new URLSearchParams({ title, body })}`;
  const full = `${text}\n\n---\n${$("report-infos").textContent}`;
  try {
    if (url(full).length <= MAX_URL) {
      await openLink(url(full));
      input.value = "";
      $<HTMLDialogElement>("report-dialog").close();
    } else {
      // Trop long pour une adresse : passe par le presse-papiers.
      await navigator.clipboard.writeText(full);
      await openLink(url("(Collez ici le texte copié par Calc machine.)"));
      status.textContent = "Texte trop long pour être rempli tout seul : il est copié, collez-le dans la page GitHub.";
    }
  } catch (error) {
    status.textContent = `La page n'a pas pu s'ouvrir : ${String(error)}`;
  }
}

export function setupHelp(guide: Guide) {
  $("report-send").addEventListener("click", () => void sendReport());
  $("about-news").addEventListener("click", () => {
    $<HTMLDialogElement>("about-dialog").close();
    void guide.openNews();
  });
  $("about-licences").addEventListener("click", () => {
    $<HTMLDialogElement>("about-dialog").close();
    void guide.open("Licences");
  });
  $("about-project").addEventListener("click", () => void openLink(PROJECT).catch(console.warn));
}
