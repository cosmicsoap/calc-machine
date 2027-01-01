//! Fichiers joints aux tables.
//!
//! Une pièce est nommée d'après son contenu (« pj- » et son empreinte
//! SHA-256). L'interface ne garde que ce nom, dans les réglages de la table.
//! Les contenus sont dans la base du classeur, table `fichiers`, et dans un
//! magasin, dossier de l'application qui sert tant que le classeur est ouvert :
//! annuler un retrait retrouve ainsi le fichier.

use std::collections::BTreeSet;
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};

use rusqlite::{Connection, OpenFlags, OptionalExtension};
use sha2::{Digest, Sha256};

use crate::Erreur;

const DEBUT: &str = "pj-";
const EMPREINTE: usize = 64;
/// Le classeur est réécrit en entier à chaque enregistrement.
pub const TAILLE_MAX: u64 = 50 * 1024 * 1024;
const OUBLI: Duration = Duration::from_secs(30 * 24 * 3600);

/// Vrai pour un nom de pièce, seul accepté comme nom de fichier du magasin.
pub fn est_une_piece(id: &str) -> bool {
    id.strip_prefix(DEBUT).is_some_and(|e| {
        e.len() == EMPREINTE && e.bytes().all(|c| matches!(c, b'0'..=b'9' | b'a'..=b'f'))
    })
}

/// Pièces citées dans les réglages des tables.
pub(crate) fn citees(reglages: &[String]) -> BTreeSet<String> {
    let mut ids = BTreeSet::new();
    for texte in reglages {
        for (i, _) in texte.match_indices(DEBUT) {
            if let Some(id) = texte.get(i..i + DEBUT.len() + EMPREINTE) {
                if est_une_piece(id) {
                    ids.insert(id.to_string());
                }
            }
        }
    }
    ids
}

/// Copie un fichier dans le magasin et renvoie son nom de pièce.
pub fn ajouter(magasin: &Path, fichier: &Path) -> Result<String, Erreur> {
    let nom = || {
        fichier
            .file_name()
            .unwrap_or_default()
            .to_string_lossy()
            .into_owned()
    };
    let infos = std::fs::metadata(fichier)?;
    if !infos.is_file() {
        return Err(Erreur::PasUnFichier(nom()));
    }
    if infos.len() > TAILLE_MAX {
        return Err(Erreur::TropGros(nom(), TAILLE_MAX / 1024 / 1024));
    }
    let contenu = std::fs::read(fichier)?;
    let id = nommer(&contenu);
    ranger(magasin, &id, &contenu)?;
    Ok(id)
}

fn nommer(contenu: &[u8]) -> String {
    let empreinte: String = Sha256::digest(contenu)
        .iter()
        .map(|o| format!("{o:02x}"))
        .collect();
    format!("{DEBUT}{empreinte}")
}

fn ranger(magasin: &Path, id: &str, contenu: &[u8]) -> Result<(), Erreur> {
    std::fs::create_dir_all(magasin)?;
    // Écrit à côté puis renommé : une coupure ne laisse pas une pièce tronquée.
    let provisoire = magasin.join(format!(".{id}.en-cours"));
    std::fs::write(&provisoire, contenu)?;
    Ok(std::fs::rename(provisoire, magasin.join(id))?)
}

/// Contenu d'une pièce, pris dans le magasin, sinon dans le classeur.
pub fn lire(magasin: Option<&Path>, classeur: &Path, id: &str) -> Result<Vec<u8>, Erreur> {
    if !est_une_piece(id) {
        return Err(Erreur::PieceAbsente);
    }
    if let Some(contenu) = magasin.and_then(|m| std::fs::read(m.join(id)).ok()) {
        return Ok(contenu);
    }
    if !classeur.is_file() {
        return Err(Erreur::PieceAbsente);
    }
    let base = Connection::open_with_flags(classeur, OpenFlags::SQLITE_OPEN_READ_ONLY)?;
    if !a_des_pieces(&base)? {
        return Err(Erreur::PieceAbsente);
    }
    base.query_row("SELECT donnees FROM fichiers WHERE id = ?1", [id], |l| {
        l.get(0)
    })
    .optional()?
    .ok_or(Erreur::PieceAbsente)
}

fn a_des_pieces(base: &Connection) -> Result<bool, Erreur> {
    Ok(base
        .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'fichiers'")?
        .exists([])?)
}

/// À l'ouverture d'un classeur : met ses pièces dans le magasin.
pub fn extraire(classeur: &Path, magasin: &Path) -> Result<(), Erreur> {
    let base = Connection::open_with_flags(classeur, OpenFlags::SQLITE_OPEN_READ_ONLY)?;
    if !a_des_pieces(&base)? {
        return Ok(());
    }
    let mut requete = base.prepare("SELECT id, donnees FROM fichiers")?;
    let mut lignes = requete.query([])?;
    while let Some(ligne) = lignes.next()? {
        let id: String = ligne.get(0)?;
        // Un nom inventé écrirait ailleurs que dans le magasin.
        if !est_une_piece(&id) {
            continue;
        }
        let chemin = magasin.join(&id);
        match std::fs::File::options().append(true).open(&chemin) {
            Ok(f) => f.set_modified(SystemTime::now())?,
            Err(_) => ranger(magasin, &id, &ligne.get::<_, Vec<u8>>(1)?)?,
        }
    }
    Ok(())
}

/// Retire du magasin les pièces qui n'ont pas servi depuis un mois. Elles
/// restent dans leurs classeurs.
pub fn nettoyer(magasin: &Path) {
    let Ok(entrees) = std::fs::read_dir(magasin) else {
        return;
    };
    for entree in entrees.flatten() {
        let ancienne = entree
            .metadata()
            .and_then(|m| m.modified())
            .is_ok_and(|m| m.elapsed().is_ok_and(|t| t > OUBLI));
        if ancienne && est_une_piece(&entree.file_name().to_string_lossy()) {
            let _ = std::fs::remove_file(entree.path());
        }
    }
}

/// Extensions ouvertes d'un clic. Un classeur reçu de quelqu'un ne doit pas
/// pouvoir lancer un programme.
const SURS: &[&str] = &[
    "pdf", "png", "jpg", "jpeg", "gif", "webp", "heic", "tif", "tiff", "bmp", "txt", "md", "csv",
    "tsv", "rtf", "doc", "docx", "odt", "xls", "xlsx", "ods", "ppt", "pptx", "odp", "pages",
    "numbers", "key", "epub", "mp3", "m4a", "wav", "ogg", "flac", "mp4", "mov", "webm", "mkv",
    "avi", "zip", "calc", "ics", "vcf", "eml",
];

/// Copie une pièce sous son vrai nom, pour l'ouvrir avec un autre logiciel. La
/// copie est en lecture seule : ce qu'on y changerait n'irait pas dans le
/// classeur, le logiciel doit donc le dire au lieu de l'enregistrer.
pub fn preparer(dossier: &Path, id: &str, nom: &str, contenu: &[u8]) -> Result<PathBuf, Erreur> {
    let nom = Path::new(nom)
        .file_name()
        .ok_or(Erreur::PieceAbsente)?
        .to_string_lossy()
        .replace(['/', '\\', ':'], "_");
    let sure = Path::new(&nom)
        .extension()
        .is_some_and(|e| SURS.contains(&e.to_string_lossy().to_lowercase().as_str()));
    if !sure {
        return Err(Erreur::PasOuvrable(nom));
    }
    if !est_une_piece(id) {
        return Err(Erreur::PieceAbsente);
    }
    let dossier = dossier.join(&id[..DEBUT.len() + 12]);
    std::fs::create_dir_all(&dossier)?;
    let chemin = dossier.join(nom);
    if std::fs::read(&chemin).is_ok_and(|deja| deja == contenu) {
        verrouiller(&chemin, true)?;
        return Ok(chemin);
    }
    if chemin.exists() {
        // Windows n'efface pas un fichier en lecture seule.
        verrouiller(&chemin, false)?;
        std::fs::remove_file(&chemin)?;
    }
    std::fs::write(&chemin, contenu)?;
    verrouiller(&chemin, true)?;
    Ok(chemin)
}

fn verrouiller(chemin: &Path, oui: bool) -> std::io::Result<()> {
    let mut droits = std::fs::metadata(chemin)?.permissions();
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        droits.set_mode(if oui { 0o400 } else { 0o600 });
    }
    #[cfg(not(unix))]
    droits.set_readonly(oui);
    std::fs::set_permissions(chemin, droits)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tests::dossier;
    use ironcalc_base::cf_types::CfRuleInput;
    use ironcalc_base::Model;

    fn classeur(id: &str) -> Vec<u8> {
        let mut m = Model::new_empty("essai", "fr", "UTC", "fr").unwrap();
        // Les réglages sont coupés en morceaux, ici au milieu de l'empreinte.
        let (a, b) = id.split_at(20);
        ajouter_regle(
            &mut m,
            format!("=ET(FAUX;\"cm.table\";\"{{\"\"a.pdf\"\":\"\"{a}\";\"{b}\"\"}}\")"),
        );
        m.to_bytes()
    }

    fn ajouter_regle(m: &mut Model, formula: String) {
        let regle = CfRuleInput::Formula {
            formula,
            format: Default::default(),
            stop_if_true: false,
        };
        m.add_conditional_formatting(0, "A1", regle).unwrap();
    }

    #[test]
    fn suit_le_classeur() {
        let d = dossier("pieces");
        let (magasin, f) = (d.join("magasin"), d.join("a.calc"));
        std::fs::write(d.join("a.pdf"), "contenu").unwrap();
        let id = ajouter(&magasin, &d.join("a.pdf")).unwrap();
        crate::enregistrer_avec(&f, &classeur(&id), Some(&magasin)).unwrap();
        // Magasin perdu : la pièce vient du classeur, et y reste.
        std::fs::remove_dir_all(&magasin).unwrap();
        crate::enregistrer_avec(&f, &classeur(&id), Some(&magasin)).unwrap();
        assert_eq!(lire(None, &f, &id).unwrap(), b"contenu");
        extraire(&f, &magasin).unwrap();
        extraire(&f, &magasin).unwrap();
        let ailleurs = d.join("b.calc");
        crate::enregistrer_avec(&ailleurs, &classeur(&id), Some(&magasin)).unwrap();
        assert_eq!(lire(None, &ailleurs, &id).unwrap(), b"contenu");
        // Pièce retirée : elle quitte le fichier, pas le magasin.
        crate::enregistrer_avec(&f, &crate::tests::classeur(), Some(&magasin)).unwrap();
        assert!(lire(None, &f, &id).is_err());
        assert!(lire(Some(&magasin), &f, &id).is_ok());
        nettoyer(&magasin);
        assert!(magasin.join(&id).exists());
    }

    #[test]
    fn garde_les_fichiers_des_cellules() {
        let d = dossier("cellules");
        let (magasin, f) = (d.join("magasin"), d.join("a.calc"));
        std::fs::write(d.join("a.pdf"), "contenu").unwrap();
        let id = ajouter(&magasin, &d.join("a.pdf")).unwrap();
        let mut m = Model::new_empty("essai", "fr", "UTC", "fr").unwrap();
        ajouter_regle(
            &mut m,
            format!("=ET(FAUX;\"cm.fichier\";\"[{{\"\"id\"\":\"\"{id}\"\",\"\"nom\"\":\"\"a.pdf\"\"}}]\")"),
        );
        crate::enregistrer_avec(&f, &m.to_bytes(), Some(&magasin)).unwrap();
        assert_eq!(lire(None, &f, &id).unwrap(), b"contenu");
    }

    #[test]
    fn n_ouvre_que_des_documents() {
        let d = dossier("ouvrir");
        let id = nommer(b"x");
        let p = preparer(&d, &id, "../../devis été.PDF", b"x").unwrap();
        assert!(p.starts_with(&d) && p.ends_with("devis été.PDF"));
        // En lecture seule, même rouverte ou remise en état.
        let verrou = || std::fs::metadata(&p).unwrap().permissions().readonly();
        assert!(verrou());
        preparer(&d, &id, "devis été.PDF", b"x").unwrap();
        verrouiller(&p, false).unwrap();
        std::fs::write(&p, b"change").unwrap();
        preparer(&d, &id, "devis été.PDF", b"x").unwrap();
        assert!(verrou() && std::fs::read(&p).unwrap() == b"x");
        for nom in ["a.exe", "a.command", "a.html", "sans extension", ".."] {
            assert!(preparer(&d, &id, nom, b"x").is_err(), "{nom}");
        }
        assert!(lire(Some(&d), &d, "../secret").is_err());
    }
}
