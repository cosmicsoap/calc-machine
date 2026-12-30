# Calc machine

Tableur de bureau hors ligne, avec l'interface de Typing Machine. Prototype.

- `crates/cm-fichier` : format `.calc` (SQLite), écriture sûre puis relecture
- `crates/cm-io-xlsx` : ouverture et export Excel, liste de ce qui n'est pas repris
- `app/src-tauri` : application Tauri 2
- `app/src` : interface TypeScript sans framework ; `moteur.ts` est le seul module qui parle à IronCalc
- `app/tests` : tests d'interface

Les versions Rust et npm d'IronCalc doivent rester identiques : elles
s'échangent le classeur sous forme binaire.

## Lancer

    cd app
    npm install
    npm run tauri dev

## Tester

    cargo test
    cd app && npx vite build && node tests/interface.mjs

## Fabriquer les applications

Onglet « Actions » du dépôt, « Applications », « Run workflow ». Les fichiers
Mac, Windows et Linux arrivent dans la release « Prototype ».
