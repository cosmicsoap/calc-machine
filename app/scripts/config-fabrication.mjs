// Réglages Tauri propres à une fabrication, écrits sur la sortie standard et
// passés à « tauri build --config ». Lit l'environnement :
//
// - VERSION : version de l'application ;
// - TAURI_SIGNING_PRIVATE_KEY : si présente, produit les fichiers de mise à
//   jour signés.

const { VERSION, TAURI_SIGNING_PRIVATE_KEY } = process.env;

const config = {};
if (VERSION) config.version = VERSION;
if (TAURI_SIGNING_PRIVATE_KEY) config.bundle = { createUpdaterArtifacts: true };
else console.error("::warning::Secret TAURI_SIGNING_PRIVATE_KEY absent : pas de fichiers de mise à jour.");
console.log(JSON.stringify(config));
