//! Sauvegardes de sécurité : une copie par jour de chaque classeur, dans un
//! dossier à part.
//!
//! ```text
//! <dossier des sauvegardes>/
//!   Budget (1a2b3c4d)/         un dossier par classeur (nom et code du chemin)
//!     origine.txt              chemin du classeur
//!     2026-12-17/Budget.calc   copie du jour, remplacée au fil de la journée
//!     2026-12-16/Budget.calc
//! ```
//!
//! L'application enregistre toute seule : avant d'écrire sur un classeur d'un
//! jour précédent, son dernier état est donc gardé à la date de ce jour-là. On
//! garde les 14 derniers jours, puis un jour par mois pendant un an.

use std::collections::BTreeSet;
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};

use chrono::{DateTime, Local};

use crate::{lire, Erreur};

const JOURS: usize = 14;
const MOIS: usize = 12;
/// Délai entre deux copies d'un même jour.
const DELAI: Duration = Duration::from_secs(10 * 60);

#[derive(Debug, Clone, PartialEq)]
pub struct Copie {
    /// AAAA-MM-JJ
    pub jour: String,
    pub chemin: PathBuf,
    pub taille: u64,
}

fn jour(moment: SystemTime) -> String {
    DateTime::<Local>::from(moment)
        .format("%Y-%m-%d")
        .to_string()
}

/// Forme AAAA-MM-JJ, seule autorisée pour effacer un dossier.
fn est_un_jour(nom: &str) -> bool {
    nom.len() == 10
        && nom.bytes().enumerate().all(|(i, c)| match i {
            4 | 7 => c == b'-',
            _ => c.is_ascii_digit(),
        })
}

/// Dossier des copies d'un classeur. Le code distingue deux classeurs de même
/// nom rangés à des endroits différents.
fn dossier(racine: &Path, classeur: &Path) -> PathBuf {
    let nom: String = classeur
        .file_stem()
        .unwrap_or_default()
        .to_string_lossy()
        .chars()
        .take(60)
        .collect();
    // Dossier parent : il existe même si le classeur a été effacé.
    let complet = classeur
        .parent()
        .and_then(|d| d.canonicalize().ok())
        .map_or_else(
            || classeur.to_path_buf(),
            |d| d.join(classeur.file_name().unwrap_or_default()),
        );
    // FNV-1a : doit rester le même d'une version à l'autre.
    let code = complet
        .to_string_lossy()
        .bytes()
        .fold(0x811c_9dc5_u32, |h, o| {
            (h ^ u32::from(o)).wrapping_mul(0x0100_0193)
        });
    racine.join(format!("{} ({code:08x})", nom.trim()))
}

/// À appeler avant d'écrire : garde l'état d'un jour précédent.
pub fn avant(racine: &Path, classeur: &Path) -> Result<(), Erreur> {
    let Ok(infos) = std::fs::metadata(classeur) else {
        return Ok(()); // nouveau fichier
    };
    let date = jour(infos.modified()?);
    if date == jour(SystemTime::now()) {
        return Ok(());
    }
    copier(racine, classeur, &date)
}

/// À appeler après une écriture réussie : copie du jour, au plus toutes les 10
/// minutes.
pub fn apres(racine: &Path, classeur: &Path) -> Result<(), Erreur> {
    let date = jour(SystemTime::now());
    let copie = dossier(racine, classeur)
        .join(&date)
        .join(classeur.file_name().unwrap_or_default());
    let recente = std::fs::metadata(copie)
        .and_then(|m| m.modified())
        .is_ok_and(|m| m.elapsed().is_ok_and(|t| t < DELAI));
    if recente {
        return Ok(());
    }
    copier(racine, classeur, &date)
}

fn copier(racine: &Path, classeur: &Path, date: &str) -> Result<(), Erreur> {
    // Un fichier abîmé ne remplace pas une bonne copie.
    lire(classeur)?;
    let dossier = dossier(racine, classeur);
    let du_jour = dossier.join(date);
    std::fs::create_dir_all(&du_jour)?;
    std::fs::write(
        dossier.join("origine.txt"),
        format!(
            "Sauvegardes de sécurité de Calc machine pour :\n{}\n",
            classeur.display()
        ),
    )?;
    let provisoire = du_jour.join(".copie-en-cours");
    std::fs::write(&provisoire, std::fs::read(classeur)?)?;
    std::fs::rename(
        &provisoire,
        du_jour.join(classeur.file_name().unwrap_or_default()),
    )?;
    let jours = jours(&dossier);
    let gardes = gardes(&jours);
    for j in jours.iter().filter(|j| !gardes.contains(*j)) {
        let _ = std::fs::remove_dir_all(dossier.join(j));
    }
    Ok(())
}

/// Jours présents, du plus récent au plus ancien.
fn jours(dossier: &Path) -> Vec<String> {
    let mut jours: Vec<String> = std::fs::read_dir(dossier)
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|e| e.file_name().into_string().ok())
        .filter(|n| est_un_jour(n))
        .collect();
    jours.sort_by(|a, b| b.cmp(a));
    jours
}

/// Les 14 derniers jours, puis le dernier jour de chacun des 12 mois d'avant.
fn gardes(jours: &[String]) -> BTreeSet<String> {
    let mut gardes: BTreeSet<String> = jours.iter().take(JOURS).cloned().collect();
    let mut mois = BTreeSet::new();
    for j in jours.iter().skip(JOURS) {
        if mois.len() < MOIS && mois.insert(&j[..7]) {
            gardes.insert(j.clone());
        }
    }
    gardes
}

/// Copies d'un classeur, de la plus récente à la plus ancienne.
pub fn lister(racine: &Path, classeur: &Path) -> Vec<Copie> {
    let dossier = dossier(racine, classeur);
    jours(&dossier)
        .into_iter()
        .filter_map(|jour| {
            let chemin = dossier
                .join(&jour)
                .join(classeur.file_name().unwrap_or_default());
            let taille = std::fs::metadata(&chemin).ok()?.len();
            Some(Copie {
                jour,
                chemin,
                taille,
            })
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tests::{classeur, dossier as essai};

    fn dater(fichier: &Path, il_y_a: u64) {
        std::fs::File::options()
            .write(true)
            .open(fichier)
            .unwrap()
            .set_modified(SystemTime::now() - Duration::from_secs(il_y_a))
            .unwrap();
    }

    const JOUR: u64 = 24 * 3600;

    #[test]
    fn garde_l_etat_de_la_veille_et_celui_du_jour() {
        let d = essai("copies");
        let (racine, f) = (d.join("Sauvegardes"), d.join("Budget été.calc"));
        avant(&racine, &f).unwrap(); // rien à garder
        assert!(lister(&racine, &f).is_empty());
        crate::enregistrer(&f, &classeur()).unwrap();
        dater(&f, 3 * JOUR);
        avant(&racine, &f).unwrap();
        crate::enregistrer(&f, &classeur()).unwrap();
        avant(&racine, &f).unwrap(); // déjà modifié aujourd'hui
        apres(&racine, &f).unwrap();
        let copies = lister(&racine, &f);
        assert_eq!(copies.len(), 2);
        assert_eq!(copies[0].jour, jour(SystemTime::now()));
        assert!(lire(&copies[1].chemin).is_ok());

        // Moins de 10 minutes après : pas de nouvelle copie ; ensuite, si.
        let date = |c: &Copie| std::fs::metadata(&c.chemin).unwrap().modified().unwrap();
        dater(&copies[0].chemin, 60);
        let t = date(&copies[0]);
        apres(&racine, &f).unwrap();
        assert_eq!(date(&copies[0]), t);
        dater(&copies[0].chemin, 700);
        apres(&racine, &f).unwrap();
        assert!(date(&copies[0]) > t);

        // Un fichier abîmé ne remplace pas la copie du jour.
        dater(&copies[0].chemin, 700);
        std::fs::write(&f, "abîmé").unwrap();
        assert!(apres(&racine, &f).is_err());
        assert!(lire(&copies[0].chemin).is_ok());
    }

    #[test]
    fn quatorze_jours_puis_un_par_mois() {
        let mut tous: Vec<String> = (1..=12)
            .flat_map(|m| (1..=28).map(move |j| format!("2026-{m:02}-{j:02}")))
            .filter(|j| j.as_str() <= "2026-12-17")
            .collect();
        tous.reverse();
        let g = gardes(&tous);
        assert_eq!(g.len(), 14 + 12);
        for oui in ["2026-12-17", "2026-12-04", "2026-12-03", "2026-01-28"] {
            assert!(g.contains(oui), "{oui}");
        }
        assert!(!g.contains("2026-12-02") && !g.contains("2026-11-27"));
        assert!(est_un_jour("2026-12-17") && !est_un_jour("origine.txt"));
    }
}
