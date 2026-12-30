//! Brouillons : un classeur sans nom est enregistré dès la première saisie dans
//! le dossier de l'application, pour ne rien perdre à la fermeture.

use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use tauri::{AppHandle, Manager};

fn dossier(app: &AppHandle) -> Result<PathBuf, String> {
    let d = app
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?
        .join("brouillons");
    std::fs::create_dir_all(&d).map_err(|e| e.to_string())?;
    Ok(d)
}

/// Chemin d'un nouveau brouillon. Le fichier n'est pas encore créé.
#[tauri::command]
pub fn nouveau_brouillon(app: AppHandle) -> Result<String, String> {
    let n = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|e| e.to_string())?
        .as_nanos();
    Ok(dossier(&app)?
        .join(format!("{n}.calc"))
        .to_string_lossy()
        .into_owned())
}

/// Supprime un brouillon, et rien d'autre : le chemin doit être dans le dossier
/// des brouillons.
#[tauri::command]
pub fn retirer_brouillon(app: AppHandle, chemin: String) -> Result<(), String> {
    let chemin = Path::new(&chemin);
    if chemin.parent() != Some(dossier(&app)?.as_path()) {
        return Err("Ce fichier n'est pas un brouillon".into());
    }
    match std::fs::remove_file(chemin) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e.to_string()),
        _ => Ok(()),
    }
}

#[tauri::command]
pub fn fichier_present(chemin: String) -> bool {
    Path::new(&chemin).is_file()
}
