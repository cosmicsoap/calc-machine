# Calc machine

Tableur de bureau hors ligne, avec l'interface de Typing Machine.

Télécharger : [dernière version](https://github.com/cosmicsoap/calc-machine/releases/latest)
pour Mac, Windows et Linux.

- `crates/cm-fichier` : format `.calc` (SQLite), écriture sûre puis relecture, fichiers joints, sauvegardes
- `crates/cm-io-csv` : lecture (séparateur, encodage et nombres devinés) et écriture CSV
- `crates/cm-pdf` : écriture en PDF des pages dessinées par l'interface
- `crates/cm-io-xlsx` : ouverture et export Excel, liste de ce qui n'est pas repris
- `app/src-tauri` : application Tauri 2
- `app/src` : interface TypeScript sans framework ; `moteur.ts` est le seul module qui parle à IronCalc
- `app/src/tables.ts` et `app/src/tables/` : tables typées. Une table est une feuille ordinaire du moteur ; ses réglages sont dans une règle conditionnelle sans effet (`cm.table`) en A1
- `app/src/analyse.ts` et `app/src/bord/` : tableaux croisés et tableaux de bord. Un tableau de bord est une feuille vide ; ses blocs sont dans une règle sans effet (`cm.bord`) en A1, et ne deviennent des cellules qu'à l'export
- `app/src/comparer.ts` et `app/src/feuilles/historique.ts` : historique des versions ; les copies sont faites par `crates/cm-fichier/src/sauvegardes.rs`
- `app/tests` : tests d'interface

Les versions Rust et npm d'IronCalc doivent rester identiques : elles
s'échangent le classeur sous forme binaire.

## Lancer

    cd app
    npm install
    npm run tauri dev

## Tester

    cargo test
    cd app && npx vite build && npm test

Classeur d'essai, à compléter à chaque nouveauté :

    cd app && node scripts/classeur-essai.mjs "/chemin/Essai Calc machine.calc"

## Fabriquer les applications

Onglet « Actions » du dépôt, « Applications », « Run workflow ». Les fichiers
Mac, Windows et Linux arrivent dans la release « Dernière version », et les
applications déjà installées proposent la mise à jour à leur lancement suivant.

Avant chaque publication, décrire les changements dans `CHANGELOG.md` : il est
affiché dans l'application, comme `docs/guide.md`.

Les mises à jour sont signées par la clé du secret `TAURI_SIGNING_PRIVATE_KEY`
(clé publique dans `tauri.conf.json`). Si cette clé est perdue, les applications
installées ne peuvent plus se mettre à jour toutes seules.

## Licences des logiciels inclus

Elles sont affichées dans Aide > Guide > Licences. Après un changement de
dépendance, refaire la liste :

    cd app && npm run licences
