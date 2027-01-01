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
    pub id: String,
    pub nom: String,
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
    let chemin = chemin_piece(app.clone(), classeur, id, nom)?;
    app.opener()
        .open_path(chemin, None::<&str>)
        .map_err(|e| e.to_string())
}

/// Prépare une copie verrouillée du fichier, et renvoie son chemin.
#[tauri::command(async)]
pub fn chemin_piece(
    app: AppHandle,
    classeur: String,
    id: String,
    nom: String,
) -> Result<String, String> {
    let contenu = lire(&app, &classeur, &id)?;
    let dossier = app
        .path()
        .app_cache_dir()
        .map_err(|e| e.to_string())?
        .join("pieces");
    let chemin = pieces::preparer(&dossier, &id, &nom, &contenu).map_err(|e| e.to_string())?;
    Ok(chemin.to_string_lossy().into_owned())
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
