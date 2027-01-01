//! Sauvegardes de sécurité et historique des versions : une copie par jour de
//! chaque classeur, celles des dernières heures et celles à qui on a donné un
//! nom, dans un dossier à part.
//!
//! ```text
//! <dossier des sauvegardes>/
//!   Budget (1a2b3c4d)/         un dossier par classeur (nom et code du chemin)
//!     origine.txt              chemin du classeur
//!     2026-12-17/Budget.calc   copie du jour, remplacée au fil de la journée
//!     2026-12-16/Budget.calc
//!     heures/2026-12-17 10h42/Budget.calc         copie que celle du jour a remplacée
//!     versions/2026-12-17 10h42m07/Budget.calc    version gardée sous un nom
//!     versions/2026-12-17 10h42m07/nom.txt
//! ```
//!
//! L'application enregistre toute seule : avant d'écrire sur un classeur d'un
//! jour précédent, son dernier état est donc gardé à la date de ce jour-là. On
//! garde les 14 derniers jours, puis un jour par mois pendant un an. Les copies
//! des heures ne sont gardées que pour les deux derniers jours, et pas pour les
//! gros classeurs. Une version nommée reste jusqu'à ce qu'on la supprime.

use std::collections::BTreeSet;
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};

use chrono::{DateTime, Local};

use crate::{lire, Erreur};

const JOURS: usize = 14;
const MOIS: usize = 12;
/// Délai entre deux copies d'un même jour.
const DELAI: Duration = Duration::from_secs(10 * 60);

/// Copies des heures : au plus autant, et pour un classeur de cette taille.
const HEURES: usize = 40;
const TAILLE_HEURES: u64 = 10 * 1024 * 1024;
const FICHIER_NOM: &str = "nom.txt";

#[derive(Debug, Clone, PartialEq)]
pub struct Copie {
    /// AAAA-MM-JJ
    pub jour: String,
    /// HH:MM, vide si elle n'est pas connue.
    pub heure: String,
    /// Nom donné à la version, vide pour les autres copies.
    pub nom: String,
    pub chemin: PathBuf,
    pub taille: u64,
}

fn date(moment: SystemTime, format: &str) -> String {
    DateTime::<Local>::from(moment).format(format).to_string()
}

fn jour(moment: SystemTime) -> String {
    date(moment, "%Y-%m-%d")
}

/// Forme AAAA-MM-JJ, seule autorisée pour effacer un dossier.
fn est_un_jour(nom: &str) -> bool {
    nom.len() == 10
        && nom.bytes().enumerate().all(|(i, c)| match i {
            4 | 7 => c == b'-',
            _ => c.is_ascii_digit(),
        })
}

/// « 2026-12-17 10h42 » ou « 2026-12-17 10h42m07 », seuls dossiers effacés dans
/// `heures` et `versions`.
fn est_un_moment(nom: &str) -> bool {
    let (Some(jour), Some(heure)) = (nom.get(..10), nom.get(10..)) else {
        return false;
    };
    est_un_jour(jour)
        && matches!(heure.len(), 6 | 9)
        && heure.bytes().enumerate().all(|(i, c)| match i {
            0 => c == b' ',
            3 => c == b'h',
            6 => c == b'm',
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
    noter_l_origine(&dossier, classeur)?;
    let copie = du_jour.join(classeur.file_name().unwrap_or_default());
    let provisoire = du_jour.join(".copie-en-cours");
    dupliquer(classeur, &provisoire)?;
    garder_l_heure(&dossier, &copie, date);
    std::fs::rename(&provisoire, &copie)?;
    let jours = jours(&dossier);
    let gardes = gardes(&jours);
    for j in jours.iter().filter(|j| !gardes.contains(*j)) {
        let _ = std::fs::remove_dir_all(dossier.join(j));
    }
    let heures = dossier.join("heures");
    for (i, moment) in moments(&heures).iter().enumerate() {
        if i >= HEURES || !jours.iter().take(2).any(|j| moment.starts_with(j)) {
            let _ = std::fs::remove_dir_all(heures.join(moment));
        }
    }
    Ok(())
}

/// Copie un fichier avec sa date, qui est l'heure de la version.
fn dupliquer(source: &Path, copie: &Path) -> Result<(), Erreur> {
    std::fs::write(copie, std::fs::read(source)?)?;
    let modifie = std::fs::metadata(source)?.modified()?;
    std::fs::File::options()
        .write(true)
        .open(copie)?
        .set_modified(modifie)?;
    Ok(())
}

/// Range la copie du jour dans `heures` avant qu'une autre la remplace. Sans
/// gravité si c'est impossible : la nouvelle copie compte davantage.
fn garder_l_heure(dossier: &Path, copie: &Path, du: &str) {
    let Ok((infos, moment)) = std::fs::metadata(copie).and_then(|m| Ok((m.len(), m.modified()?)))
    else {
        return;
    };
    if infos > TAILLE_HEURES || jour(moment) != du {
        return;
    }
    let heure = dossier.join("heures").join(date(moment, "%Y-%m-%d %Hh%M"));
    if std::fs::create_dir_all(&heure).is_ok() {
        let _ = std::fs::rename(copie, heure.join(copie.file_name().unwrap_or_default()));
    }
}

/// Sous-dossiers dont le nom convient, du plus récent au plus ancien.
fn dossiers(parent: &Path, convient: fn(&str) -> bool) -> Vec<String> {
    let mut noms: Vec<String> = std::fs::read_dir(parent)
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|e| e.file_name().into_string().ok())
        .filter(|n| convient(n))
        .collect();
    noms.sort_by(|a, b| b.cmp(a));
    noms
}

fn jours(dossier: &Path) -> Vec<String> {
    dossiers(dossier, est_un_jour)
}

fn moments(dossier: &Path) -> Vec<String> {
    dossiers(dossier, est_un_moment)
}

/// Garde une version sous un nom : le classeur tel qu'il est enregistré, ou une
/// de ses copies.
pub fn nommer(
    racine: &Path,
    classeur: &Path,
    copie: Option<&Path>,
    nom: &str,
) -> Result<(), Erreur> {
    let source = match copie {
        Some(c) if lister(racine, classeur).iter().any(|v| v.chemin == c) => c,
        Some(_) => return Err(introuvable()),
        None => classeur,
    };
    lire(source)?;
    let versions = dossier(racine, classeur).join("versions");
    let modifie = std::fs::metadata(source)?.modified()?;
    // Deux versions du même instant : la seconde suivante est libre.
    let version = (0..)
        .map(|s| versions.join(date(modifie + Duration::from_secs(s), "%Y-%m-%d %Hh%Mm%S")))
        .find(|d| !d.exists())
        .unwrap_or_default();
    std::fs::create_dir_all(&version)?;
    dupliquer(
        source,
        &version.join(classeur.file_name().unwrap_or_default()),
    )?;
    let nom: String = nom.split_whitespace().collect::<Vec<_>>().join(" ");
    std::fs::write(
        version.join(FICHIER_NOM),
        nom.chars().take(120).collect::<String>(),
    )?;
    Ok(())
}

/// Supprime une version nommée. Les autres copies partent toutes seules.
pub fn oublier(racine: &Path, classeur: &Path, copie: &Path) -> Result<(), Erreur> {
    let versions = dossier(racine, classeur).join("versions");
    let version = moments(&versions)
        .into_iter()
        .map(|m| versions.join(m))
        .find(|d| copie.parent() == Some(d))
        .ok_or_else(introuvable)?;
    Ok(std::fs::remove_dir_all(version)?)
}

fn introuvable() -> Erreur {
    std::io::Error::new(std::io::ErrorKind::NotFound, "cette version n'existe plus").into()
}

/// Fait suivre ses copies à un classeur renommé. Ce qui ne peut pas être
/// déplacé reste à l'ancien nom. Les copies d'un ancien classeur du même nom
/// sont gardées, et passent avant.
pub fn renommer(racine: &Path, ancien: &Path, nouveau: &Path) {
    let (de, vers) = (dossier(racine, ancien), dossier(racine, nouveau));
    let (Some(avant), Some(apres)) = (ancien.file_name(), nouveau.file_name()) else {
        return;
    };
    if de == vers || !de.is_dir() {
        return;
    }
    let deplacer = |genre: &str, noms: Vec<String>| {
        let (de, vers) = (de.join(genre), vers.join(genre));
        for nom in noms {
            let (source, cible) = (de.join(&nom), vers.join(&nom));
            if cible.exists()
                || std::fs::create_dir_all(&vers).is_err()
                || std::fs::rename(&source, &cible).is_err()
            {
                continue;
            }
            let _ = std::fs::rename(cible.join(avant), cible.join(apres));
        }
        let _ = std::fs::remove_dir(&de); // seulement s'il est vide
    };
    deplacer("heures", moments(&de.join("heures")));
    deplacer("versions", moments(&de.join("versions")));
    deplacer("", jours(&de));
    if vers.is_dir() {
        let _ = noter_l_origine(&vers, nouveau);
    }
    if dossiers(&de, |nom| nom != "origine.txt").is_empty() {
        let _ = std::fs::remove_file(de.join("origine.txt"));
        let _ = std::fs::remove_dir(&de);
    }
}

fn noter_l_origine(dossier: &Path, classeur: &Path) -> std::io::Result<()> {
    std::fs::write(
        dossier.join("origine.txt"),
        format!(
            "Sauvegardes de sécurité de Calc machine pour :\n{}\n",
            classeur.display()
        ),
    )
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
    let fichier = classeur.file_name().unwrap_or_default();
    let mut copies: Vec<Copie> = jours(&dossier)
        .into_iter()
        .filter_map(|nom_du_jour| {
            let chemin = dossier.join(&nom_du_jour).join(fichier);
            let infos = std::fs::metadata(&chemin).ok()?;
            // Une ancienne copie peut porter la date du lendemain.
            let moment = infos.modified().ok().filter(|m| jour(*m) == nom_du_jour);
            Some(Copie {
                heure: moment.map_or_else(String::new, |m| date(m, "%H:%M")),
                jour: nom_du_jour,
                nom: String::new(),
                chemin,
                taille: infos.len(),
            })
        })
        .collect();
    for genre in ["heures", "versions"] {
        let parent = dossier.join(genre);
        copies.extend(moments(&parent).into_iter().filter_map(|m| {
            let chemin = parent.join(&m).join(fichier);
            Some(Copie {
                jour: m[..10].to_string(),
                heure: format!("{}:{}", &m[11..13], &m[14..16]),
                nom: std::fs::read_to_string(parent.join(&m).join(FICHIER_NOM)).unwrap_or_default(),
                taille: std::fs::metadata(&chemin).ok()?.len(),
                chemin,
            })
        }));
    }
    copies.sort_by(|a, b| (&b.jour, &b.heure).cmp(&(&a.jour, &a.heure)));
    copies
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
        // La copie remplacée reste, à son heure, si elle est du même jour.
        let ancienne = jour(t - Duration::from_secs(640)) == jour(SystemTime::now());
        assert_eq!(lister(&racine, &f).len(), 2 + usize::from(ancienne));

        // Un fichier abîmé ne remplace pas la copie du jour.
        dater(&copies[0].chemin, 700);
        std::fs::write(&f, "abîmé").unwrap();
        assert!(apres(&racine, &f).is_err());
        assert!(lire(&copies[0].chemin).is_ok());
    }

    #[test]
    fn versions_nommees() {
        let d = essai("versions");
        let (racine, f) = (d.join("Sauvegardes"), d.join("Budget.calc"));
        crate::enregistrer(&f, &classeur()).unwrap();
        nommer(&racine, &f, None, "  Avant\nles travaux ").unwrap();
        nommer(&racine, &f, None, "Deux").unwrap();
        let copies = lister(&racine, &f);
        assert_eq!(copies.len(), 2);
        assert!(copies.iter().any(|c| c.nom == "Avant les travaux"));
        assert_eq!(copies[0].heure.len(), 5);
        nommer(&racine, &f, Some(&copies[0].chemin), "Trois").unwrap();
        assert!(nommer(&racine, &f, Some(&f), "Ailleurs").is_err());
        assert!(oublier(&racine, &f, &f).is_err());
        oublier(&racine, &f, &copies[0].chemin).unwrap();
        assert_eq!(lister(&racine, &f).len(), 2);
        // Les sauvegardes du jour n'y touchent pas.
        apres(&racine, &f).unwrap();
        assert_eq!(lister(&racine, &f).len(), 3);
        for (nom, bon) in [
            ("2026-12-17 10h42", true),
            ("2026-12-17 10h42m07", true),
            ("2026-12-17", false),
            ("2026-12-17 10h4", false),
            ("..", false),
            ("2026-12-17 é0h42", false),
        ] {
            assert_eq!(est_un_moment(nom), bon, "{nom}");
        }
    }

    #[test]
    fn les_copies_suivent_un_classeur_renomme() {
        let d = essai("renommer");
        let (racine, a, b) = (d.join("Sauvegardes"), d.join("A.calc"), d.join("B.calc"));
        crate::enregistrer(&a, &classeur()).unwrap();
        apres(&racine, &a).unwrap();
        nommer(&racine, &a, None, "Avant").unwrap();
        renommer(&racine, &a, &b);
        assert!(lister(&racine, &a).is_empty() && !dossier(&racine, &a).exists());
        let copies = lister(&racine, &b);
        assert_eq!(copies.len(), 2);
        assert!(
            copies.iter().any(|c| c.nom == "Avant")
                && copies.iter().all(|c| lire(&c.chemin).is_ok())
        );
        // « B » a déjà une copie du jour : celle de « A » reste à sa place.
        apres(&racine, &a).unwrap();
        renommer(&racine, &a, &b);
        assert_eq!(
            (lister(&racine, &a).len(), lister(&racine, &b).len()),
            (1, 2)
        );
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
