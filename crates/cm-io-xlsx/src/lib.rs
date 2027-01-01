//! Lecture et écriture Excel (.xlsx).
//!
//! Le classeur circule sous la forme binaire du moteur IronCalc (« octets »),
//! la même que celle de l'interface. Un fichier ouvert n'est jamais réécrit :
//! l'application travaille sur une copie au format .calc.

mod graphiques;
mod listes;
mod notes;

use std::collections::HashMap;
use std::io::{Cursor, Read};

use ironcalc::export::save_xlsx_to_writer;
use ironcalc::import::load_from_xlsx_bytes;
use ironcalc_base::Model;

/// Police de base de l'application, et celle que le moteur met par défaut.
const POLICE: &str = "Lexend";
const POLICE_MOTEUR: &str = "Inter";

#[derive(Debug, thiserror::Error)]
pub enum Erreur {
    #[error("Ce fichier n'est pas un classeur Excel lisible : {0}")]
    Lecture(String),
    #[error("Le classeur n'a pas pu être converti en Excel : {0}")]
    Ecriture(String),
}

/// Résultat d'un import.
pub struct Import {
    /// Classeur au format du moteur.
    pub octets: Vec<u8>,
    /// Éléments du fichier qui ne sont pas repris, en français.
    pub pertes: Vec<String>,
}

/// Lit un classeur Excel. `nom` : nom donné au classeur.
pub fn importer(contenu: &[u8], nom: &str, fuseau: &str) -> Result<Import, Erreur> {
    let mut modele = load_from_xlsx_bytes(contenu, nom, "fr", fuseau, "fr")
        .map_err(|e| Erreur::Lecture(e.to_string()))?;
    let graphiques = graphiques::reprendre(contenu, &mut modele)?;
    let mut pertes = pertes(contenu, graphiques)?;
    pertes.extend(listes::reprendre(contenu, &mut modele)?);
    notes::reprendre(contenu, &mut modele)?;
    mettre_la_police(&mut modele);
    modele.evaluate();
    Ok(Import {
        octets: modele.to_bytes(),
        pertes,
    })
}

/// Remplace la police la plus employée du classeur par celle de l'application.
/// Les autres, choisies pour un titre par exemple, sont gardées.
fn mettre_la_police(modele: &mut Model) {
    let classeur = &mut modele.workbook;
    let police = |style: i32| {
        let xf = classeur.styles.cell_xfs.get(style as usize)?;
        classeur.styles.fonts.get(xf.font_id as usize)
    };
    let mut nombre: HashMap<&str, usize> = HashMap::new();
    for feuille in &classeur.worksheets {
        for (_, _, cellule) in feuille.sheet_data.cells() {
            if let Some(p) = police(cellule.get_style()) {
                *nombre.entry(p.name.as_str()).or_default() += 1;
            }
        }
    }
    let base = nombre
        .into_iter()
        .max_by_key(|(nom, n)| (*n, *nom))
        .map(|(nom, _)| nom.to_string());
    // Police du style « Normal », celle des cellules vides.
    let normale = police(0).map(|p| p.name.clone());
    for p in &mut classeur.styles.fonts {
        let symboles = p.name.contains("dings") || p.name == "Symbol";
        if !symboles && (Some(&p.name) == base.as_ref() || Some(&p.name) == normale.as_ref()) {
            p.name = POLICE.into();
        }
    }
}

/// Convertit un classeur du moteur en fichier Excel.
pub fn exporter(octets: &[u8]) -> Result<Vec<u8>, Erreur> {
    Ok(convertir(octets, false)?.octets)
}

/// Copie Excel d'un classeur, et réglages de ses tables.
pub struct Copie {
    pub octets: Vec<u8>,
    /// Un texte JSON par table ou par cellule à fichiers joints, écrit par
    /// l'interface.
    pub tables: Vec<String>,
}

/// Copie Excel rangée dans un classeur `.calc` : elle garde en plus les réglages
/// des tables et des tableaux de bord (règles « cm.table », « cm.bord »), et les
/// fichiers joints aux cellules (« cm.fichier »), qui ne serviraient à rien dans Excel.
pub fn exporter_copie(octets: &[u8]) -> Result<Copie, Erreur> {
    convertir(octets, true)
}

fn convertir(octets: &[u8], garder: bool) -> Result<Copie, Erreur> {
    let mut modele = Model::from_bytes(octets, "fr").map_err(Erreur::Ecriture)?;
    let graphiques = graphiques::extraire(&mut modele, garder);
    let validations = listes::extraire(&mut modele)?;
    let notes = notes::extraire(&mut modele);
    let mut tables = Vec::new();
    for f in &mut modele.workbook.worksheets {
        f.conditional_formatting.retain(|r| {
            // Tables, et tableaux de bord, écrits en cellules par l'interface.
            let Some((_, textes)) = ["cm.table", "cm.bord", "cm.fichier"]
                .iter()
                .find_map(|repere| listes::arguments(&r.cf_rule, repere))
            else {
                return true;
            };
            tables.push(textes.concat());
            garder
        });
    }
    for p in &mut modele.workbook.styles.fonts {
        if p.name == POLICE_MOTEUR {
            p.name = POLICE.into();
        }
    }
    modele.evaluate();
    let excel = save_xlsx_to_writer(&modele, Cursor::new(Vec::new()))
        .map(Cursor::into_inner)
        .map_err(|e| Erreur::Ecriture(e.to_string()))?;
    let excel = tailles_par_defaut(excel)?;
    let excel = listes::ecrire(excel, &validations)?;
    let excel = graphiques::ecrire(excel, &modele, &graphiques)?;
    let octets = notes::ecrire(excel, &notes)?;
    Ok(Copie { octets, tables })
}

/// Donne aux lignes et aux colonnes laissées telles quelles la taille qu'elles
/// ont dans l'application. Le moteur ne l'écrit pas, et celle d'Excel est autre.
fn tailles_par_defaut(excel: Vec<u8>) -> Result<Vec<u8>, Erreur> {
    let ecriture = |e: &dyn std::fmt::Display| Erreur::Ecriture(e.to_string());
    let mut archive =
        zip::ZipArchive::new(Cursor::new(excel.as_slice())).map_err(|e| ecriture(&e))?;
    let mut sortie = zip::ZipWriter::new(Cursor::new(Vec::new()));
    for i in 0..archive.len() {
        let mut fichier = archive.by_index(i).map_err(|e| ecriture(&e))?;
        let nom = fichier.name().to_string();
        if !nom.starts_with("xl/worksheets/sheet") {
            drop(fichier);
            let brut = archive.by_index_raw(i).map_err(|e| ecriture(&e))?;
            sortie.raw_copy_file(brut).map_err(|e| ecriture(&e))?;
            continue;
        }
        let mut xml = String::new();
        std::io::Read::read_to_string(&mut fichier, &mut xml).map_err(|e| ecriture(&e))?;
        if !xml.contains("<sheetFormatPr") {
            xml = xml.replacen(
                "</sheetViews>",
                "</sheetViews><sheetFormatPr defaultColWidth=\"10\" defaultRowHeight=\"16\" customHeight=\"1\"/>",
                1,
            );
        }
        sortie
            .start_file(nom, zip::write::SimpleFileOptions::default())
            .map_err(|e| ecriture(&e))?;
        std::io::Write::write_all(&mut sortie, xml.as_bytes()).map_err(|e| ecriture(&e))?;
    }
    Ok(sortie.finish().map_err(|e| ecriture(&e))?.into_inner())
}

/// Éléments d'un fichier Excel que l'application ne reprend pas, hors listes
/// déroulantes et règles de saisie. `repris` : nombre de graphiques repris.
fn pertes(contenu: &[u8], repris: usize) -> Result<Vec<String>, Erreur> {
    let mut archive = zip::ZipArchive::new(Cursor::new(contenu))
        .map_err(|e| Erreur::Lecture(e.to_string()))?;
    let noms: Vec<String> = archive.file_names().map(str::to_string).collect();
    let compter = |debut: &str| {
        noms.iter()
            .filter(|n| n.starts_with(debut) && !n.contains("_rels/") && !n.ends_with('/'))
            .count()
    };
    let mut liste = Vec::new();
    let mut ajouter = |n: usize, un: &str, plusieurs: &str| match n {
        0 => {}
        1 => liste.push(format!("1 {un}")),
        _ => liste.push(format!("{n} {plusieurs}")),
    };
    let graphiques = noms
        .iter()
        .filter(|n| {
            n.strip_prefix("xl/charts/chart")
                .is_some_and(|r| r.ends_with(".xml"))
        })
        .count();
    ajouter(
        graphiques.saturating_sub(repris),
        "graphique d'un type que l'application ne sait pas dessiner",
        "graphiques d'un type que l'application ne sait pas dessiner",
    );
    ajouter(compter("xl/media/"), "image", "images");
    ajouter(
        compter("xl/pivotTables/"),
        "tableau croisé dynamique",
        "tableaux croisés dynamiques",
    );
    ajouter(
        compter("xl/tables/"),
        "tableau structuré (ses cellules sont gardées, les formules qui le citent sont à refaire)",
        "tableaux structurés (leurs cellules sont gardées, les formules qui les citent sont à refaire)",
    );
    if noms.iter().any(|n| n == "xl/vbaProject.bin") {
        liste.push("les macros".into());
    }
    let mut protection = false;
    let mut filtre = false;
    for nom in noms.iter().filter(|n| n.starts_with("xl/worksheets/sheet")) {
        let mut texte = Vec::new();
        archive
            .by_name(nom)
            .map_err(|e| Erreur::Lecture(e.to_string()))?
            .read_to_end(&mut texte)
            .map_err(|e| Erreur::Lecture(e.to_string()))?;
        let texte = String::from_utf8_lossy(&texte);
        protection |= texte.contains("<sheetProtection");
        filtre |= ["<dateGroupItem", "<colorFilter", "<iconFilter"]
            .iter()
            .any(|f| texte.contains(f));
    }
    if filtre {
        liste.push("un filtre par période, par couleur ou par icône (ses lignes masquées le restent : Données > Montrer toutes les lignes)".into());
    }
    if protection {
        liste.push("la protection des feuilles".into());
    }
    Ok(liste)
}
