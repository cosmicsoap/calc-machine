//! Commandes des fichiers CSV.

use std::path::Path;

use cm_io_csv::{Import, Options};
use serde::{Deserialize, Serialize};
use tauri::ipc::Request;

/// Choix faits dans la fenêtre d'ouverture. Absent : à deviner.
#[derive(Deserialize)]
pub struct Choix {
    separateur: Option<char>,
    decimale: Option<char>,
    #[serde(default)]
    texte: bool,
}

impl From<&Choix> for Options {
    fn from(c: &Choix) -> Self {
        Options {
            separateur: c.separateur,
            decimale: c.decimale,
            texte: c.texte,
        }
    }
}

#[derive(Serialize)]
pub struct Apercu {
    separateur: char,
    decimale: char,
    lignes: Vec<Vec<(String, bool)>>,
    total_lignes: usize,
    total_colonnes: usize,
}

pub fn importer(fichier: &Path, fuseau: &str, choix: &Choix) -> Result<Import, String> {
    let contenu = std::fs::read(fichier).map_err(|e| e.to_string())?;
    let nom = fichier.file_stem().unwrap_or_default().to_string_lossy();
    cm_io_csv::importer(&contenu, &nom, fuseau, &choix.into()).map_err(|e| e.to_string())
}

#[tauri::command(async)]
pub fn apercu_csv(chemin: String, choix: Choix) -> Result<Apercu, String> {
    let contenu = std::fs::read(chemin).map_err(|e| e.to_string())?;
    let a = cm_io_csv::apercu(&contenu, &(&choix).into()).map_err(|e| e.to_string())?;
    Ok(Apercu {
        separateur: a.separateur,
        decimale: a.decimale,
        lignes: a.lignes,
        total_lignes: a.total_lignes,
        total_colonnes: a.total_colonnes,
    })
}

/// Écrit une feuille du classeur contenu dans le corps de la requête. En-têtes :
/// chemin, feuille, separateur, affichees (« 1 » : nombres comme à l'écran).
#[tauri::command(async)]
pub fn exporter_csv(requete: Request<'_>) -> Result<(), String> {
    let octets = crate::corps(&requete)?;
    let lire = |nom| crate::en_tete(&requete, nom).ok_or(format!("« {nom} » absent"));
    let feuille = lire("feuille")?.parse().map_err(|_| "Feuille inconnue")?;
    let separateur = lire("separateur")?
        .chars()
        .next()
        .ok_or("Séparateur vide")?;
    let csv = cm_io_csv::exporter(octets, feuille, separateur, lire("affichees")? == "1")
        .map_err(|e| e.to_string())?;
    std::fs::write(lire("chemin")?, csv).map_err(|e| e.to_string())
}
