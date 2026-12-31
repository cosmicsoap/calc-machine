// Écrit docs/licences.txt : les logiciels inclus dans l'application (crates Rust
// des trois systèmes et paquets npm) et le texte de leurs licences, affichés
// dans Aide > Guide > Licences. À relancer quand une dépendance change :
//
//     npm run licences

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../..", import.meta.url));
const TARGETS = ["aarch64-apple-darwin", "x86_64-apple-darwin", "x86_64-pc-windows-msvc", "x86_64-unknown-linux-gnu"];

const found = new Map();
const add = (name, version, licence, source, authors, dir) =>
  found.set(`${name} ${version}`, { name, version, licence, source, authors, dir });

for (const target of TARGETS) {
  const out = execFileSync("cargo", ["metadata", "--locked", "--format-version", "1", "--filter-platform", target], {
    cwd: root,
    maxBuffer: 1 << 28,
    stdio: ["ignore", "pipe", "inherit"],
  });
  const { packages, resolve, workspace_members } = JSON.parse(out);
  const byId = new Map(packages.map((p) => [p.id, p]));
  const nodes = new Map(resolve.nodes.map((n) => [n.id, n]));
  const seen = new Set();
  const todo = [...workspace_members];
  while (todo.length) {
    const id = todo.pop();
    if (seen.has(id)) continue;
    seen.add(id);
    const p = byId.get(id);
    if (p.source) add(p.name, p.version, p.license, p.repository ?? "", p.authors, dirname(p.manifest_path));
    // Ni les outils de test ni ceux de fabrication ne sont dans l'application.
    for (const dep of nodes.get(id).deps) if (dep.dep_kinds.some((k) => k.kind === null)) todo.push(dep.pkg);
  }
}

for (const name of Object.keys(JSON.parse(readFileSync(join(root, "app/package.json"), "utf8")).dependencies)) {
  const dir = join(root, "app/node_modules", name);
  const p = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
  add(p.name, p.version, p.license, p.repository?.url ?? "", [], dir);
}

const clean = (text) => text.replace(/\r\n/g, "\n").replace(/[ \t]+$/gm, "").replace(/^\n+/, "").trimEnd();
const key = (text) => text.replace(/\s+/g, " ").toLowerCase();
const isApache = (text) => /Apache License\s+Version 2\.0, January 2004/i.test(text);

/** Textes à reprendre : tous les fichiers de licence et mentions du paquet. */
function textsOf({ dir }) {
  return readdirSync(dir, { withFileTypes: true })
    .filter((f) => f.isFile() && /^(licen[cs]e|copying|copyright|notice|unlicense|third-party)/i.test(f.name) && !/\.(html|spdx|toml|json)$/i.test(f.name))
    .map((f) => clean(readFileSync(join(dir, f.name), "utf8")));
}

const list = [...found.values()].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : a.version < b.version ? -1 : 1));
const texts = new Map();
const missing = [];
let apache = "";
for (const p of list) {
  if (!p.licence) throw new Error(`${p.name} : licence inconnue`);
  const own = textsOf(p);
  if (!own.length) missing.push(p);
  for (const text of own) {
    if (isApache(text) && text.length < 12500) {
      if (text.length > apache.length) apache = text;
      continue;
    }
    const entry = texts.get(key(text)) ?? { text, names: [] };
    entry.names.push(p.name);
    texts.set(key(text), entry);
  }
}
if (!apache) throw new Error("Texte de la licence Apache 2.0 introuvable");

const line = "=".repeat(72);
const out = [
  `LOGICIELS INCLUS (${list.length})`,
  list.map((p) => `${p.name} ${p.version} : ${p.licence}${p.source ? `\n    ${p.source.replace(/^git\+/, "")}` : ""}`).join("\n"),
  `${line}\nApache License 2.0, pour les logiciels ci-dessus qui la citent\n${line}\n\n${apache}`,
  `${line}\nLogiciels livrés sans fichier de licence, avec leurs auteurs\n${line}\n\n${missing
    .map((p) => `${p.name} ${p.version} : ${p.licence}${p.authors.length ? `\n    ${p.authors.join(", ").replace(/ <[^>]*>/g, "")}` : ""}`)
    .join("\n")}`,
  ...[...texts.values()].map(({ text, names }) => `${line}\n${[...new Set(names)].join(", ")}\n${line}\n\n${text}`),
].join("\n\n");
const path = join(root, "docs/licences.txt");
const changed = !existsSync(path) || readFileSync(path, "utf8") !== `${out}\n`;
writeFileSync(path, `${out}\n`);
console.log(`${list.length} logiciels, ${texts.size + 1} textes, ${Math.round(out.length / 1024)} Ko${changed ? "" : ", inchangé"}`);
console.log("Sans fichier :", missing.map((p) => `${p.name} (${p.licence})`).join(", "));
