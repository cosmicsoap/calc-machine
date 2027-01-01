//! D'où viennent les fichiers joints, pour signaler qu'un original a changé.
//!
//! Gardé dans le dossier de l'application et jamais dans le classeur : un
//! classeur partagé ne montre pas les dossiers de celui qui l'a fait, et
//! ailleurs la copie jointe se suffit. Une pièce est nommée d'après son
//! contenu, c'est elle qui sert de clé.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::UNIX_EPOCH;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

use crate::pieces::{magasin, Piece};

const MAX: usize = 5000;
static VERROU: Mutex<()> = Mutex::new(());

#[derive(Serialize, Deserialize, Clone, PartialEq, Debug)]
pub struct Origine {
    chemin: PathBuf,
    taille: u64,
    /// Millisecondes depuis 1970.
    modifie: u64,
    /// Rang d'ajout : les plus anciennes sont oubliées d'abord.
    rang: u64,
}

/// Taille et date, lues sans ouvrir le fichier : le Mac ne demande alors pas
/// l'accès à son dossier.
fn etat(chemin: &Path) -> Option<(u64, u64)> {
    let infos = std::fs::metadata(chemin).ok().filter(|i| i.is_file())?;
    let modifie = infos.modified().ok()?.duration_since(UNIX_EPOCH).ok()?;
    Some((infos.len(), modifie.as_millis() as u64))
}

type Origines = BTreeMap<String, Origine>;

fn lire(fichier: &Path) -> Origines {
    std::fs::read(fichier)
        .ok()
        .and_then(|o| serde_json::from_slice(&o).ok())
        .unwrap_or_default()
}

/// Copie un fichier dans le magasin et retient d'où il vient.
fn ajouter(magasin: &Path, liste: &Path, chemin: &Path) -> Result<Piece, String> {
    // Lu avant la copie : un changement fait pendant qu'elle dure se verra.
    let avant = etat(chemin);
    let id = cm_fichier::pieces::ajouter(magasin, chemin).map_err(|e| e.to_string())?;
    if let (Some((taille, modifie)), Ok(chemin)) = (avant, std::path::absolute(chemin)) {
        let _garde = VERROU.lock().unwrap_or_else(|e| e.into_inner());
        let mut origines = lire(liste);
        let rang = origines.values().map(|o| o.rang + 1).max().unwrap_or(0);
        let origine = Origine {
            chemin,
            taille,
            modifie,
            rang,
        };
        origines.insert(id.clone(), origine);
        while origines.len() > MAX {
            let vieille = origines.iter().min_by_key(|(_, o)| o.rang);
            let Some(cle) = vieille.map(|(id, _)| id.clone()) else {
                break;
            };
            origines.remove(&cle);
        }
        // Sans cette liste, le fichier est joint quand même.
        let provisoire = liste.with_extension("en-cours");
        let _ = serde_json::to_vec(&origines)
            .map_err(std::io::Error::other)
            .and_then(|o| std::fs::write(&provisoire, o))
            .and_then(|()| std::fs::rename(&provisoire, liste));
    }
    Ok(Piece {
        id,
        nom: chemin
            .file_name()
            .unwrap_or_default()
            .to_string_lossy()
            .into_owned(),
    })
}

#[derive(Serialize, PartialEq, Debug)]
pub struct Change {
    id: String,
    chemin: PathBuf,
    /// Date de l'original, en millisecondes depuis 1970.
    quand: u64,
}

/// Parmi ces pièces, celles dont l'original a changé. Un original introuvable
/// n'est pas signalé : la copie reste la seule.
fn changees(liste: &Path, ids: Vec<String>) -> Vec<Change> {
    let origines = lire(liste);
    ids.into_iter()
        .filter_map(|id| {
            let origine = origines.get(&id)?;
            let (taille, quand) = etat(&origine.chemin)?;
            ((taille, quand) != (origine.taille, origine.modifie)).then(|| Change {
                chemin: origine.chemin.clone(),
                quand,
                id,
            })
        })
        .collect()
}

fn liste(app: &AppHandle) -> Result<PathBuf, String> {
    let dossier = app.path().app_data_dir().map_err(|e| e.to_string())?;
    Ok(dossier.join("origines.json"))
}

/// Copie des fichiers choisis par l'utilisateur.
#[tauri::command(async)]
pub fn joindre(app: AppHandle, chemins: Vec<String>) -> Result<Vec<Piece>, String> {
    let (magasin, liste) = (magasin(&app)?, liste(&app)?);
    chemins
        .iter()
        .map(|chemin| ajouter(&magasin, &liste, Path::new(chemin)))
        .collect()
}

#[tauri::command(async)]
pub fn originaux_changes(app: AppHandle, ids: Vec<String>) -> Result<Vec<Change>, String> {
    Ok(changees(&liste(&app)?, ids))
}

/// Copie de nouveau l'original d'une pièce. Le nom rendu est le même si son
/// contenu n'a pas changé.
#[tauri::command(async)]
pub fn recopier_original(app: AppHandle, id: String) -> Result<Piece, String> {
    let liste = liste(&app)?;
    let origine = lire(&liste).remove(&id);
    let chemin = origine.map(|o| o.chemin).filter(|c| c.is_file());
    let chemin = chemin.ok_or("L'original est introuvable. La copie jointe reste disponible.")?;
    ajouter(&magasin(&app)?, &liste, &chemin)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn suit_l_original() {
        let d = std::env::temp_dir().join(format!("cm-origines-{}", std::process::id()));
        std::fs::create_dir_all(&d).unwrap();
        let (magasin, liste, f) = (d.join("pieces"), d.join("origines.json"), d.join("cv.txt"));
        std::fs::write(&f, "un").unwrap();
        let piece = ajouter(&magasin, &liste, &f).unwrap();
        assert_eq!(piece.nom, "cv.txt");
        let changees = |id: &str| changees(&liste, vec![id.to_string(), "pj-inconnue".into()]);
        assert!(changees(&piece.id).is_empty());
        std::fs::write(&f, "deux").unwrap();
        assert_eq!(changees(&piece.id)[0].chemin, f);
        let suite = ajouter(&magasin, &liste, &f).unwrap();
        assert_ne!(suite.id, piece.id);
        assert!(changees(&suite.id).is_empty());
        // L'ancienne copie, peut-être dans un autre classeur, reste signalée.
        assert_eq!(changees(&piece.id).len(), 1);
        std::fs::remove_file(&f).unwrap();
        assert!(changees(&piece.id).is_empty());
        std::fs::remove_dir_all(&d).unwrap();
    }
}
