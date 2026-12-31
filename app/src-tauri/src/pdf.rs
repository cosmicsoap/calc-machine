//! Commandes de l'export PDF.

use tauri::ipc::Request;

/// Écrit en PDF les pages décrites dans le corps de la requête. En-tête :
/// chemin.
#[tauri::command(async)]
pub fn exporter_pdf(requete: Request<'_>) -> Result<(), String> {
    let pages = crate::corps(&requete)?;
    let chemin = crate::en_tete(&requete, "chemin").ok_or("Chemin du fichier absent")?;
    let pdf = cm_pdf::ecrire(pages).map_err(|e| e.to_string())?;
    std::fs::write(chemin, pdf).map_err(|e| e.to_string())
}

/// Ouvre un PDF avec le logiciel habituel de l'ordinateur.
#[tauri::command]
pub fn ouvrir_pdf(app: tauri::AppHandle, chemin: String) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;
    let fichier = std::path::Path::new(&chemin);
    let est_pdf = fichier
        .extension()
        .is_some_and(|e| e.eq_ignore_ascii_case("pdf"));
    if !est_pdf || !fichier.is_file() {
        return Err("Ce fichier n'est pas un PDF".into());
    }
    app.opener()
        .open_path(chemin, None::<&str>)
        .map_err(|e| e.to_string())
}
