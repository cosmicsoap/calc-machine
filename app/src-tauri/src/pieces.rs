//! Fichiers joints aux tables.

use std::path::{Path, PathBuf};

use cm_fichier::pieces;
use serde::Serialize;
use tauri::{AppHandle, Manager};

/// Dossier de l'application où sont copiés les fichiers joints des classeurs
/// ouverts.
pub fn magasin(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?
        .join("pieces"))
}

#[derive(Serialize)]
pub struct Piece {
    id: String,
    nom: String,
}

/// Copie des fichiers choisis par l'utilisateur.
#[tauri::command(async)]
pub fn joindre(app: AppHandle, chemins: Vec<String>) -> Result<Vec<Piece>, String> {
    let magasin = magasin(&app)?;
    chemins
        .iter()
        .map(|chemin| {
            let chemin = Path::new(chemin);
            let id = pieces::ajouter(&magasin, chemin).map_err(|e| e.to_string())?;
            let nom = chemin.file_name().unwrap_or_default().to_string_lossy();
            Ok(Piece {
                id,
                nom: nom.into_owned(),
            })
        })
        .collect()
}

fn lire(app: &AppHandle, classeur: &str, id: &str) -> Result<Vec<u8>, String> {
    pieces::lire(Some(&magasin(app)?), Path::new(classeur), id).map_err(|e| e.to_string())
}

/// Ouvre une copie du fichier avec le logiciel habituel de l'ordinateur.
#[tauri::command(async)]
pub fn ouvrir_piece(
    app: AppHandle,
    classeur: String,
    id: String,
    nom: String,
) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;
    let contenu = lire(&app, &classeur, &id)?;
    let dossier = app
        .path()
        .app_cache_dir()
        .map_err(|e| e.to_string())?
        .join("pieces");
    let chemin = pieces::preparer(&dossier, &id, &nom, &contenu).map_err(|e| e.to_string())?;
    app.opener()
        .open_path(chemin.to_string_lossy(), None::<&str>)
        .map_err(|e| e.to_string())
}

/// Copie le fichier à l'endroit choisi.
#[tauri::command(async)]
pub fn copier_piece(
    app: AppHandle,
    classeur: String,
    id: String,
    chemin: String,
) -> Result<(), String> {
    std::fs::write(chemin, lire(&app, &classeur, &id)?).map_err(|e| e.to_string())
}
