//! Commandes des sauvegardes de sécurité. Les copies elles-mêmes sont faites à
//! l'enregistrement, voir cm_fichier::sauvegardes.

use std::path::{Path, PathBuf};

use serde::Serialize;
use tauri::{AppHandle, Manager};

#[derive(Serialize)]
pub struct Copie {
    jour: String,
    heure: String,
    nom: String,
    chemin: String,
    taille: u64,
}

/// Dossier choisi, sinon « Documents/Calc machine/Sauvegardes ».
pub fn racine(app: &AppHandle, choisi: &str) -> Result<PathBuf, String> {
    if !choisi.is_empty() {
        return Ok(choisi.into());
    }
    let documents = app
        .path()
        .document_dir()
        .or_else(|_| app.path().home_dir())
        .map_err(|e| e.to_string())?;
    Ok(documents.join("Calc machine").join("Sauvegardes"))
}

#[tauri::command]
pub fn dossier_sauvegardes(app: AppHandle, dossier: String) -> Result<String, String> {
    Ok(racine(&app, &dossier)?.to_string_lossy().into_owned())
}

#[tauri::command(async)]
pub fn lister_sauvegardes(
    app: AppHandle,
    dossier: String,
    chemin: String,
) -> Result<Vec<Copie>, String> {
    let racine = racine(&app, &dossier)?;
    Ok(cm_fichier::sauvegardes::lister(&racine, Path::new(&chemin))
        .into_iter()
        .map(|c| Copie {
            jour: c.jour,
            heure: c.heure,
            nom: c.nom,
            chemin: c.chemin.to_string_lossy().into_owned(),
            taille: c.taille,
        })
        .collect())
}

/// Garde une version sous un nom : le classeur enregistré, ou une de ses copies.
#[tauri::command(async)]
pub fn nommer_version(
    app: AppHandle,
    dossier: String,
    chemin: String,
    copie: Option<String>,
    nom: String,
) -> Result<(), String> {
    let racine = racine(&app, &dossier)?;
    cm_fichier::sauvegardes::nommer(
        &racine,
        Path::new(&chemin),
        copie.as_deref().map(Path::new),
        &nom,
    )
    .map_err(|e| e.to_string())
}

#[tauri::command(async)]
pub fn oublier_version(
    app: AppHandle,
    dossier: String,
    chemin: String,
    copie: String,
) -> Result<(), String> {
    let racine = racine(&app, &dossier)?;
    cm_fichier::sauvegardes::oublier(&racine, Path::new(&chemin), Path::new(&copie))
        .map_err(|e| e.to_string())
}

/// Montre le dossier dans le Finder ou l'Explorateur.
#[tauri::command]
pub fn montrer_sauvegardes(app: AppHandle, dossier: String) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;
    let racine = racine(&app, &dossier)?;
    std::fs::create_dir_all(&racine).map_err(|e| e.to_string())?;
    app.opener()
        .open_path(racine.to_string_lossy(), None::<&str>)
        .map_err(|e| e.to_string())
}
