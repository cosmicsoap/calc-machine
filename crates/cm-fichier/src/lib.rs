//! Format .calc : une base SQLite.
//!
//! ```text
//! infos(cle, valeur)      format, moteur (version d'IronCalc)
//! contenus(nom, donnees)  « classeur »      forme binaire du moteur, relue telle quelle
//!                         « classeur.xlsx » même classeur en Excel
//! fichiers(id, donnees)   fichiers joints aux tables, s'il y en a (format 2)
//! ```
//!
//! La forme binaire est propre à une version du moteur. La copie Excel rend le
//! fichier lisible par une autre version d'IronCalc, par un autre moteur ou par
//! un autre logiciel.

pub mod pieces;
pub mod sauvegardes;

use std::path::{Path, PathBuf};

use ironcalc_base::Model;
use rusqlite::{params, Connection, OpenFlags, OptionalExtension};

/// Version du format. À augmenter quand un ancien Calc machine ne saurait plus
/// lire le fichier.
pub const FORMAT: u32 = 2;
/// Format d'un classeur sans fichier joint, que les versions précédentes lisent.
const SANS_PIECES: u32 = 1;
/// Version d'IronCalc, fixée dans le Cargo.toml du workspace.
pub const MOTEUR: &str = "ironcalc 0.10.0";
/// Identifiant SQLite du format (« CalM »).
const APPLICATION: u32 = 0x4361_6c4d;

#[derive(Debug, thiserror::Error)]
pub enum Erreur {
    #[error("Fichier .calc illisible : {0}")]
    Base(#[from] rusqlite::Error),
    #[error("{0}")]
    Disque(#[from] std::io::Error),
    #[error("Ce fichier n'est pas un classeur Calc machine")]
    PasUnClasseur,
    #[error("Ce fichier vient d'une version plus récente de Calc machine (format {0})")]
    TropRecent(u32),
    #[error("{0}")]
    Excel(#[from] cm_io_xlsx::Erreur),
    #[error("Ce fichier joint est introuvable")]
    PieceAbsente,
    #[error("« {0} » n'est pas un fichier")]
    PasUnFichier(String),
    #[error("« {0} » dépasse {1} Mo : gardez-le à part, et notez son emplacement dans la table")]
    TropGros(String, u64),
    #[error("« {0} » n'est pas un document courant. Enregistrez-le d'abord, puis ouvrez-le vous-même si vous lui faites confiance")]
    PasOuvrable(String),
    #[error("Classeur illisible : {0}")]
    Moteur(String),
}

/// Enregistre le classeur. Le fichier est écrit à côté, relu, puis mis à la
/// place de l'ancien : une coupure ne laisse pas de fichier à moitié écrit.
pub fn enregistrer(chemin: &Path, octets: &[u8]) -> Result<(), Erreur> {
    enregistrer_avec(chemin, octets, None)
}

/// Enregistre le classeur et ses fichiers joints, pris dans le magasin ou dans
/// la version précédente du fichier.
pub fn enregistrer_avec(
    chemin: &Path,
    octets: &[u8],
    magasin: Option<&Path>,
) -> Result<(), Erreur> {
    let provisoire = voisin(chemin);
    let _ = std::fs::remove_file(&provisoire);
    let resultat = ecrire(&provisoire, octets, |id| pieces::lire(magasin, chemin, id))
        .and_then(|()| lire(&provisoire).map(|_| ()))
        .and_then(|()| {
            // Ouvert en écriture : Windows refuse la synchronisation d'un
            // fichier ouvert en lecture seule.
            std::fs::File::options()
                .write(true)
                .open(&provisoire)?
                .sync_all()?;
            Ok(std::fs::rename(&provisoire, chemin)?)
        });
    if resultat.is_err() {
        let _ = std::fs::remove_file(&provisoire);
    }
    resultat
}

fn voisin(chemin: &Path) -> PathBuf {
    let nom = chemin.file_name().unwrap_or_default().to_string_lossy();
    chemin.with_file_name(format!(".{nom}.en-cours"))
}

fn ecrire(
    chemin: &Path,
    octets: &[u8],
    piece: impl Fn(&str) -> Result<Vec<u8>, Erreur>,
) -> Result<(), Erreur> {
    let copie = cm_io_xlsx::exporter_copie(octets)?;
    let excel = copie.octets;
    let pieces = pieces::citees(&copie.tables);
    let mut base = Connection::open(chemin)?;
    base.pragma_update(None, "application_id", APPLICATION)?;
    base.pragma_update(
        None,
        "user_version",
        if pieces.is_empty() {
            SANS_PIECES
        } else {
            FORMAT
        },
    )?;
    let t = base.transaction()?;
    t.execute_batch(
        "CREATE TABLE infos (cle TEXT PRIMARY KEY, valeur TEXT NOT NULL);
         CREATE TABLE contenus (nom TEXT PRIMARY KEY, donnees BLOB NOT NULL);",
    )?;
    t.execute("INSERT INTO infos VALUES ('moteur', ?1)", [MOTEUR])?;
    for (nom, donnees) in [("classeur", octets), ("classeur.xlsx", excel.as_slice())] {
        t.execute(
            "INSERT INTO contenus VALUES (?1, ?2)",
            params![nom, donnees],
        )?;
    }
    if !pieces.is_empty() {
        t.execute_batch("CREATE TABLE fichiers (id TEXT PRIMARY KEY, donnees BLOB NOT NULL);")?;
    }
    for id in &pieces {
        match piece(id) {
            Ok(donnees) => {
                t.execute("INSERT INTO fichiers VALUES (?1, ?2)", params![id, donnees])?;
            }
            // Déjà perdue : le reste du classeur doit quand même être enregistré.
            Err(Erreur::PieceAbsente) => {}
            Err(e) => return Err(e),
        }
    }
    t.commit()?;
    base.close().map_err(|(_, e)| e)?;
    Ok(())
}

/// Lit un classeur, au format du moteur.
pub fn lire(chemin: &Path) -> Result<Vec<u8>, Erreur> {
    let base = Connection::open_with_flags(chemin, OpenFlags::SQLITE_OPEN_READ_ONLY)?;
    let id: u32 = base.pragma_query_value(None, "application_id", |l| l.get(0))?;
    if id != APPLICATION {
        return Err(Erreur::PasUnClasseur);
    }
    let format: u32 = base.pragma_query_value(None, "user_version", |l| l.get(0))?;
    if format > FORMAT {
        return Err(Erreur::TropRecent(format));
    }
    let moteur: Option<String> = base
        .query_row("SELECT valeur FROM infos WHERE cle = 'moteur'", [], |l| {
            l.get(0)
        })
        .optional()?;
    if moteur.as_deref() == Some(MOTEUR) {
        let octets: Vec<u8> = contenu(&base, "classeur")?;
        if Model::from_bytes(&octets, "fr").is_ok() {
            return Ok(octets);
        }
    }
    // Autre version du moteur, ou forme binaire abîmée : on repart de l'Excel.
    let excel = contenu(&base, "classeur.xlsx")?;
    Ok(cm_io_xlsx::importer(&excel, "classeur", "UTC")?.octets)
}

fn contenu(base: &Connection, nom: &str) -> Result<Vec<u8>, Erreur> {
    base.query_row("SELECT donnees FROM contenus WHERE nom = ?1", [nom], |l| {
        l.get(0)
    })
    .optional()?
    .ok_or(Erreur::PasUnClasseur)
}

#[cfg(test)]
mod tests {
    use super::*;

    pub(crate) fn classeur() -> Vec<u8> {
        let mut m = Model::new_empty("essai", "fr", "Europe/Paris", "fr").unwrap();
        m.set_user_input(0, 1, 1, "1,5".into()).unwrap();
        m.set_user_input(0, 2, 1, "=SOMME(A1;2)".into()).unwrap();
        m.evaluate();
        m.to_bytes()
    }

    fn valeur(octets: &[u8], ligne: i32) -> String {
        let mut m = Model::from_bytes(octets, "fr").unwrap();
        m.evaluate();
        m.get_formatted_cell_value(0, ligne, 1).unwrap()
    }

    pub(crate) fn dossier(nom: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("cm-fichier-{nom}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn aller_retour() {
        let f = dossier("aller").join("Budget été.calc");
        enregistrer(&f, &classeur()).unwrap();
        enregistrer(&f, &classeur()).unwrap(); // remplace l'ancien
        assert_eq!(valeur(&lire(&f).unwrap(), 2), "3,5");
        assert_eq!(std::fs::read_dir(f.parent().unwrap()).unwrap().count(), 1);
    }

    #[test]
    fn autre_version_du_moteur() {
        let f = dossier("moteur").join("a.calc");
        enregistrer(&f, &classeur()).unwrap();
        let base = Connection::open(&f).unwrap();
        base.execute("UPDATE infos SET valeur = 'ironcalc 0.9'", [])
            .unwrap();
        base.execute(
            "UPDATE contenus SET donnees = x'00' WHERE nom = 'classeur'",
            [],
        )
        .unwrap();
        drop(base);
        assert_eq!(valeur(&lire(&f).unwrap(), 2), "3,5");
    }

    #[test]
    fn echec_sans_degat() {
        let f = dossier("echec").join("a.calc");
        enregistrer(&f, &classeur()).unwrap();
        assert!(enregistrer(&f, b"n'importe quoi").is_err());
        assert_eq!(valeur(&lire(&f).unwrap(), 2), "3,5");
    }

    #[test]
    fn refuse_un_autre_fichier() {
        let f = dossier("autre").join("a.calc");
        std::fs::write(&f, "du texte").unwrap();
        assert!(lire(&f).is_err());
    }
}
