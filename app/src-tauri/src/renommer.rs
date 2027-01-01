//! Fichier > Renommer… et Afficher dans le Finder.

use std::path::{Path, PathBuf};

use tauri::AppHandle;

use crate::sauvegardes::racine;

/// Chemin après renommage : même dossier, même extension. Refuse les noms
/// invalides sous Windows, Mac ou Linux.
fn nouveau_chemin(ancien: &Path, nom: &str) -> Result<PathBuf, String> {
    let ext = ancien
        .extension()
        .map(|e| format!(".{}", e.to_string_lossy()))
        .unwrap_or_default();
    let mut nom = nom.trim();
    // Extension saisie avec le nom : pas doublée.
    let fin = nom.len().saturating_sub(ext.len());
    if nom.is_char_boundary(fin) && nom[fin..].eq_ignore_ascii_case(&ext) {
        nom = &nom[..fin];
    }
    let nom = nom.trim_end_matches(['.', ' ']);
    if nom.is_empty() {
        return Err("Le nom du classeur est vide.".into());
    }
    if nom.starts_with('.')
        || nom
            .chars()
            .any(|c| "/\\:*?\"<>|".contains(c) || c.is_control())
    {
        return Err(
            "Un nom de fichier ne peut pas commencer par un point, ni contenir / \\ : * ? \" < > |"
                .into(),
        );
    }
    Ok(ancien.with_file_name(format!("{nom}{ext}")))
}

/// Renomme le fichier, sans en remplacer un autre.
fn deplacer(ancien: &Path, nom: &str) -> Result<PathBuf, String> {
    let nouveau = nouveau_chemin(ancien, nom)?;
    if nouveau == ancien {
        return Ok(nouveau);
    }
    if !ancien.is_file() {
        return Err(format!("Fichier introuvable : {}", ancien.display()));
    }
    // « budget » → « Budget » : le même fichier sur Mac et Windows.
    let meme =
        || matches!((ancien.canonicalize(), nouveau.canonicalize()), (Ok(a), Ok(b)) if a == b);
    if nouveau.symlink_metadata().is_ok() && !meme() {
        return Err(format!(
            "Un fichier « {} » existe déjà dans ce dossier.",
            nouveau.file_name().unwrap_or_default().to_string_lossy()
        ));
    }
    std::fs::rename(ancien, &nouveau)
        .map_err(|e| format!("Impossible de renommer le fichier : {e}"))?;
    Ok(nouveau)
}

/// Renomme un classeur et ses sauvegardes, et renvoie son nouveau chemin.
#[tauri::command(async)]
pub fn renommer(
    app: AppHandle,
    chemin: String,
    nom: String,
    sauvegardes: String,
) -> Result<String, String> {
    let ancien = Path::new(&chemin);
    let nouveau = deplacer(ancien, &nom)?;
    if let Ok(racine) = racine(&app, &sauvegardes) {
        cm_fichier::sauvegardes::renommer(&racine, ancien, &nouveau);
    }
    Ok(nouveau.to_string_lossy().into_owned())
}

/// Ouvre le dossier d'un fichier et le sélectionne.
#[tauri::command(async)]
pub fn montrer_fichier(app: AppHandle, chemin: String) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;
    if !Path::new(&chemin).exists() {
        return Err(format!("Fichier introuvable : {chemin}"));
    }
    app.opener()
        .reveal_item_in_dir(&chemin)
        .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn noms_acceptes_et_refuses() {
        let chemin = |nom: &str| {
            nouveau_chemin(Path::new("/d/Suivi.calc"), nom)
                .map(|p| p.to_string_lossy().into_owned())
        };
        assert_eq!(chemin(" Été ").unwrap(), "/d/Été.calc");
        assert_eq!(chemin("Suite.CALC").unwrap(), "/d/Suite.calc");
        assert_eq!(chemin("Suivi v1.2").unwrap(), "/d/Suivi v1.2.calc");
        for refuse in ["", "...", ".calc", "a/b", "a\\b", "a:b", "../x", ".cache"] {
            assert!(chemin(refuse).is_err(), "{refuse}");
        }
    }

    #[test]
    fn ne_remplace_jamais_un_autre_fichier() {
        let dir = std::env::temp_dir().join(format!("cm-renommer-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let (a, b) = (dir.join("a.calc"), dir.join("b.calc"));
        std::fs::write(&a, "a").unwrap();
        std::fs::write(&b, "b").unwrap();
        assert!(deplacer(&a, "b").unwrap_err().contains("existe déjà"));
        assert_eq!(std::fs::read_to_string(&b).unwrap(), "b");
        assert_eq!(deplacer(&a, "c").unwrap(), dir.join("c.calc"));
        assert!(!a.exists());
        std::fs::remove_dir_all(dir).unwrap();
    }
}
