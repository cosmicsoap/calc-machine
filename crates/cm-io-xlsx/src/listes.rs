//! Listes déroulantes.
//!
//! Le moteur ne les connaît pas. Elles sont rangées dans des règles de mise en
//! forme conditionnelle sans effet : leurs plages suivent ainsi les lignes et les
//! colonnes insérées, l'annulation et la copie d'une feuille.
//!
//! ```text
//! AND(FALSE,"cm.liste",refuse,source,"valeur 1","valeur 2")   cellules à liste
//! AND(FALSE,"cm.source",source)                               plage des valeurs
//! ```
//!
//! Une case à cocher ou une règle de saisie s'écrit comme une liste, avec un
//! premier choix particulier (app/src/regles.ts) :
//!
//! ```text
//! AND(FALSE,"cm.liste",1,0,"cm:case")
//! AND(FALSE,"cm.liste",refuse,0,"cm:regle","nombre","entre","1","10","message")
//! ```
//!
//! `refuse` : 1 si les autres valeurs sont refusées. `source` : numéro de la
//! plage des valeurs, 0 si elles sont dans la règle. L'interface lit et écrit ces
//! mêmes règles (app/src/listes.ts). À l'export, elles redeviennent des
//! validations Excel.

use std::collections::HashMap;
use std::io::{Cursor, Read, Write};

use ironcalc_base::cf_types::{CfRule, CfRuleInput};
use ironcalc_base::types::{Dxf, SheetState};
use ironcalc_base::Model;
use roxmltree::{Document, Node};
use zip::write::SimpleFileOptions;

use crate::Erreur;

const DERNIERE_LIGNE: i32 = 1_048_576;
/// Lignes vides gardées sous la dernière ligne remplie. Une règle sur une
/// colonne entière ralentirait chaque saisie.
const MARGE: i32 = 5_000;
/// Longueur maximale d'une liste écrite dans la validation elle-même.
const MAX_TEXTE: usize = 255;

pub(crate) type Archive<'a> = zip::ZipArchive<Cursor<&'a [u8]>>;

#[derive(Clone, Copy, PartialEq, Debug)]
pub(crate) struct Plage {
    pub l1: i32,
    pub c1: i32,
    pub l2: i32,
    pub c2: i32,
}

pub(crate) enum Source {
    Valeurs(Vec<String>),
    Plage(u32, Plage),
}

pub(crate) fn lecture(e: impl ToString) -> Erreur {
    Erreur::Lecture(e.to_string())
}

pub(crate) fn ecriture(e: impl ToString) -> Erreur {
    Erreur::Ecriture(e.to_string())
}

pub(crate) fn texte(archive: &mut Archive, nom: &str) -> Result<String, Erreur> {
    let mut octets = Vec::new();
    archive
        .by_name(nom)
        .map_err(lecture)?
        .read_to_end(&mut octets)
        .map_err(lecture)?;
    Ok(String::from_utf8_lossy(&octets).into_owned())
}

/// Nom et fichier de chaque feuille.
pub(crate) fn feuilles(archive: &mut Archive) -> Result<Vec<(String, String)>, Erreur> {
    let classeur = texte(archive, "xl/workbook.xml")?;
    let liens = texte(archive, "xl/_rels/workbook.xml.rels")?;
    let liens = Document::parse(&liens).map_err(lecture)?;
    let cibles: HashMap<&str, &str> = liens
        .descendants()
        .filter_map(|n| Some((n.attribute("Id")?, n.attribute("Target")?)))
        .collect();
    let classeur = Document::parse(&classeur).map_err(lecture)?;
    Ok(classeur
        .descendants()
        .filter(|n| n.tag_name().name() == "sheet")
        .filter_map(|n| {
            let id = n.attributes().find(|a| a.name() == "id")?.value();
            let cible = cibles.get(id)?;
            let chemin = match cible.strip_prefix('/') {
                Some(absolu) => absolu.to_string(),
                None => format!("xl/{cible}"),
            };
            Some((n.attribute("name")?.to_string(), chemin))
        })
        .collect())
}

/// Reprend les listes déroulantes d'un fichier Excel dans le classeur lu par le
/// moteur. Renvoie ce qui n'a pas pu être repris.
pub fn reprendre(contenu: &[u8], modele: &mut Model) -> Result<Vec<String>, Erreur> {
    let mut archive = zip::ZipArchive::new(Cursor::new(contenu)).map_err(lecture)?;
    let classeur = texte(&mut archive, "xl/workbook.xml")?;
    let noms = noms_definis(&classeur);
    let index: HashMap<String, u32> = modele
        .workbook
        .worksheets
        .iter()
        .enumerate()
        .map(|(i, f)| (f.name.to_lowercase(), i as u32))
        .collect();
    let mut sources: Vec<(u32, Plage)> = Vec::new();
    let (mut ignorees, mut autres) = (0, false);

    for (nom, chemin) in feuilles(&mut archive)? {
        let Some(&feuille) = index.get(&nom.to_lowercase()) else {
            continue;
        };
        let xml = texte(&mut archive, &chemin)?;
        if !xml.contains("dataValidation") {
            continue;
        }
        let fin = modele.workbook.worksheets[feuille as usize]
            .dimension()
            .max_row
            + MARGE;
        let xml = Document::parse(&xml).map_err(lecture)?;
        for regle in xml
            .descendants()
            .filter(|n| n.tag_name().name() == "dataValidation")
        {
            match regle.attribute("type") {
                None | Some("none") => continue,
                Some(_) => {}
            }
            let plages: Vec<Plage> = regle
                .attribute("sqref")
                .map(str::to_string)
                .or_else(|| enfant(&regle, "sqref"))
                .unwrap_or_default()
                .split_whitespace()
                .filter_map(lire_plage)
                .filter(|p| p.l1 <= fin)
                .map(|p| Plage {
                    l2: p.l2.min(fin),
                    ..p
                })
                .collect();
            if plages.is_empty() {
                continue;
            }
            let formule = enfant(&regle, "formula1").unwrap_or_default();
            let source = if regle.attribute("type") == Some("list") {
                let Some(source) = lire_source(&formule, feuille, &index, &noms) else {
                    ignorees += 1;
                    continue;
                };
                source
            } else {
                let Some(valeurs) = lire_regle(&regle) else {
                    autres = true;
                    continue;
                };
                Source::Valeurs(valeurs)
            };
            let refuse = regle
                .attribute("showErrorMessage")
                .is_some_and(|v| v == "1" || v == "true")
                && regle.attribute("errorStyle").is_none_or(|s| s == "stop");
            let (numero, valeurs) = match source {
                Source::Valeurs(v) => (0, v),
                Source::Plage(f, p) => {
                    let position = sources.iter().position(|s| *s == (f, p));
                    let i = position.unwrap_or_else(|| {
                        sources.push((f, p));
                        sources.len() - 1
                    });
                    (i + 1, Vec::new())
                }
            };
            let mut arguments = format!("\"cm.liste\",{},{numero}", u8::from(refuse));
            for v in valeurs {
                arguments.push_str(&format!(",\"{}\"", v.replace('"', "\"\"")));
            }
            let cellules: Vec<String> = plages.iter().map(ecrire_plage).collect();
            ajouter(modele, feuille, &cellules.join(" "), &arguments)?;
        }
    }
    for (i, (feuille, plage)) in sources.iter().enumerate() {
        let arguments = format!("\"cm.source\",{}", i + 1);
        ajouter(modele, *feuille, &ecrire_plage(plage), &arguments)?;
    }

    let mut pertes = Vec::new();
    match ignorees {
        0 => {}
        1 => pertes.push("1 liste déroulante dont les choix sont calculés par une formule".into()),
        n => pertes.push(format!(
            "{n} listes déroulantes dont les choix sont calculés par une formule"
        )),
    }
    if autres {
        pertes.push("les règles de saisie calculées par une formule".into());
    }
    Ok(pertes)
}

/// Type et comparaison dans une validation Excel et dans l'interface.
const TYPES: [(&str, &str); 4] = [
    ("decimal", "nombre"),
    ("whole", "entier"),
    ("date", "date"),
    ("textLength", "longueur"),
];
const COMPARAISONS: [(&str, &str); 8] = [
    ("between", "entre"),
    ("notBetween", "hors"),
    ("equal", "egal"),
    ("notEqual", "different"),
    ("greaterThan", "plus"),
    ("greaterThanOrEqual", "auMoins"),
    ("lessThan", "moins"),
    ("lessThanOrEqual", "auPlus"),
];
/// Excel n'a pas de règle « n'importe quel nombre » : elle s'écrit avec ces limites.
const SANS_LIMITE: [&str; 2] = ["-1000000000000", "1000000000000"];
const DATES: [&str; 2] = ["0", "2958465"];

fn limites(genre: &str) -> [&'static str; 2] {
    match genre {
        "date" => DATES,
        "longueur" => ["0", SANS_LIMITE[1]],
        _ => SANS_LIMITE,
    }
}

/// Règle de saisie d'une validation Excel, si ses limites sont des nombres.
fn lire_regle(regle: &Node) -> Option<Vec<String>> {
    let genre = regle.attribute("type")?;
    let a = enfant(regle, "formula1").unwrap_or_default();
    if genre == "custom" {
        let a = a.trim_start_matches('=').to_uppercase();
        return a
            .starts_with("ISLOGICAL(")
            .then(|| vec!["cm:case".to_string()]);
    }
    let genre = TYPES.iter().find(|t| t.0 == genre)?.1;
    let comparaison = regle.attribute("operator").unwrap_or("between");
    let comparaison = COMPARAISONS.iter().find(|c| c.0 == comparaison)?.1;
    let deux = matches!(comparaison, "entre" | "hors");
    let b = if deux {
        enfant(regle, "formula2").unwrap_or_default()
    } else {
        String::new()
    };
    let nombre = |t: &str| t.parse::<f64>().is_ok_and(f64::is_finite);
    if !nombre(&a) || (deux && !nombre(&b)) {
        return None;
    }
    let message = regle.attribute("error").unwrap_or_default().trim();
    let (comparaison, a, b) = if comparaison == "entre" && [a.as_str(), &b] == limites(genre) {
        ("tout", String::new(), String::new())
    } else {
        (comparaison, a, b)
    };
    Some(vec![
        "cm:regle".into(),
        genre.into(),
        comparaison.into(),
        a,
        b,
        message.into(),
    ])
}

/// Attributs et formules d'une validation Excel, pour une règle de l'interface.
fn ecrire_regle(textes: &[String], plage: &str) -> Option<(String, Vec<String>)> {
    if textes[0] == "cm:case" {
        let premiere = lire_plage(plage.split_whitespace().next()?)?;
        let cellule = format!("{}{}", colonne(premiere.c1), premiere.l1);
        return Some((
            "type=\"custom\" error=\"VRAI ou FAUX\"".into(),
            vec![format!("ISLOGICAL({cellule})")],
        ));
    }
    let genre = TYPES.iter().find(|t| Some(t.1) == textes.get(1).map(String::as_str))?;
    let choisie = textes.get(2)?;
    let (comparaison, formules) = if choisie == "tout" {
        ("between", limites(genre.1).map(String::from).to_vec())
    } else {
        let c = COMPARAISONS.iter().find(|c| c.1 == choisie)?.0;
        let formules = textes[3..].iter().take(2).filter(|t| !t.is_empty());
        (c, formules.cloned().collect())
    };
    let mut attributs = format!("type=\"{}\" operator=\"{comparaison}\"", genre.0);
    if let Some(message) = textes.get(5).filter(|m| !m.is_empty()) {
        attributs.push_str(&format!(" error=\"{}\"", sur(message).replace('"', "&quot;")));
    }
    Some((attributs, formules))
}

pub(crate) fn sur(t: &str) -> String {
    t.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
}

/// Ajoute une règle sans effet. Le moteur attend la langue du classeur.
pub(crate) fn ajouter(
    modele: &mut Model,
    feuille: u32,
    plage: &str,
    arguments: &str,
) -> Result<(), Erreur> {
    // Les virgules hors des textes séparent les arguments ; en français, « ; ».
    let mut dans_texte = false;
    let arguments: String = arguments
        .chars()
        .map(|c| match c {
            '"' => {
                dans_texte = !dans_texte;
                c
            }
            ',' if !dans_texte => ';',
            _ => c,
        })
        .collect();
    modele
        .add_conditional_formatting(
            feuille,
            plage,
            CfRuleInput::Formula {
                formula: format!("=ET(FAUX;{arguments})"),
                format: Dxf::default(),
                stop_if_true: false,
            },
        )
        .map_err(Erreur::Lecture)?;
    Ok(())
}

fn enfant(noeud: &Node, nom: &str) -> Option<String> {
    let n = noeud.children().find(|n| n.tag_name().name() == nom)?;
    // Validations récentes : <x14:formula1><xm:f>…</xm:f></x14:formula1>.
    Some(
        n.descendants()
            .filter(|d| d.is_text())
            .filter_map(|d| d.text())
            .collect::<String>()
            .trim()
            .to_string(),
    )
}

pub(crate) fn noms_definis(classeur: &str) -> HashMap<String, String> {
    let Ok(xml) = Document::parse(classeur) else {
        return HashMap::new();
    };
    xml.descendants()
        .filter(|n| n.tag_name().name() == "definedName")
        .filter_map(|n| Some((n.attribute("name")?.to_lowercase(), n.text()?.to_string())))
        .collect()
}

pub(crate) fn lire_source(
    formule: &str,
    feuille: u32,
    index: &HashMap<String, u32>,
    noms: &HashMap<String, String>,
) -> Option<Source> {
    let formule = formule.trim().trim_start_matches('=');
    if let Some(liste) = formule
        .strip_prefix('"')
        .and_then(|f| f.strip_suffix('"'))
    {
        let valeurs = liste
            .replace("\"\"", "\"")
            .split(',')
            .map(|v| v.trim().to_string())
            .filter(|v| !v.is_empty())
            .collect();
        return Some(Source::Valeurs(valeurs));
    }
    let formule = noms
        .get(&formule.to_lowercase())
        .map_or(formule, String::as_str);
    let (feuille, plage) = match formule.rsplit_once('!') {
        Some((nom, plage)) => {
            let nom = nom
                .strip_prefix('\'')
                .and_then(|n| n.strip_suffix('\''))
                .unwrap_or(nom)
                .replace("''", "'");
            (*index.get(&nom.to_lowercase())?, plage)
        }
        None => (feuille, formule),
    };
    Some(Source::Plage(feuille, lire_plage(plage)?))
}

/// Lit « A2 », « $A$2:$A$9 » ou « A:A ».
pub(crate) fn lire_plage(texte: &str) -> Option<Plage> {
    let coin = |t: &str| -> Option<(Option<i32>, i32)> {
        let t = t.replace('$', "");
        let n = t.find(|c: char| c.is_ascii_digit()).unwrap_or(t.len());
        let (lettres, chiffres) = t.split_at(n);
        if lettres.is_empty() || lettres.len() > 3 {
            return None;
        }
        let mut colonne = 0;
        for c in lettres.chars() {
            if !c.is_ascii_alphabetic() {
                return None;
            }
            colonne = colonne * 26 + (c.to_ascii_uppercase() as i32 - 64);
        }
        let ligne = match chiffres {
            "" => None,
            c => Some(c.parse().ok()?),
        };
        Some((ligne, colonne))
    };
    let (a, b) = texte.split_once(':').unwrap_or((texte, texte));
    let ((l1, c1), (l2, c2)) = (coin(a)?, coin(b)?);
    if !texte.contains(':') && l1.is_none() {
        return None;
    }
    Some(Plage {
        l1: l1.unwrap_or(1),
        c1,
        l2: l2.unwrap_or(DERNIERE_LIGNE),
        c2,
    })
}

pub(crate) fn colonne(mut n: i32) -> String {
    let mut nom = String::new();
    while n > 0 {
        nom.insert(0, (b'A' + ((n - 1) % 26) as u8) as char);
        n = (n - 1) / 26;
    }
    nom
}

pub(crate) fn ecrire_plage(p: &Plage) -> String {
    let debut = format!("{}{}", colonne(p.c1), p.l1);
    if (p.l1, p.c1) == (p.l2, p.c2) {
        return debut;
    }
    format!("{debut}:{}{}", colonne(p.c2), p.l2)
}

/// Arguments d'une règle qui commence par ce repère : nombres puis textes.
pub(crate) fn arguments(regle: &CfRule, repere: &str) -> Option<(Vec<usize>, Vec<String>)> {
    let CfRule::Formula { formula, .. } = regle else {
        return None;
    };
    let suite = &formula[formula.find(&format!("\"{repere}\""))? + repere.len() + 2..];
    let (mut nombres, mut textes) = (Vec::new(), Vec::new());
    let mut lettres = suite.chars().peekable();
    while let Some(c) = lettres.next() {
        if c == '"' {
            let mut t = String::new();
            while let Some(c) = lettres.next() {
                if c != '"' {
                    t.push(c);
                } else if lettres.peek() == Some(&'"') {
                    lettres.next();
                    t.push('"');
                } else {
                    break;
                }
            }
            textes.push(t);
        } else if let Some(mut n) = c.to_digit(10) {
            while let Some(d) = lettres.peek().and_then(|c| c.to_digit(10)) {
                n = n * 10 + d;
                lettres.next();
            }
            nombres.push(n as usize);
        }
    }
    Some((nombres, textes))
}

/// Validation à écrire dans une feuille Excel.
pub struct Validation {
    feuille: usize,
    plage: String,
    refuse: bool,
    attributs: String,
    formules: Vec<String>,
}

/// Retire du classeur les règles des listes, à écrire ensuite dans le fichier
/// Excel avec [`ecrire`].
pub fn extraire(modele: &mut Model) -> Result<Vec<Validation>, Erreur> {
    let mut sources: HashMap<usize, String> = HashMap::new();
    let mut listes = Vec::new();
    for (i, f) in modele.workbook.worksheets.iter_mut().enumerate() {
        let nom = f.name.replace('\'', "''");
        f.conditional_formatting.retain(|r| {
            if let Some((nombres, _)) = arguments(&r.cf_rule, "cm.source") {
                if let (Some(&n), Some(p)) = (nombres.first(), lire_plage(&r.range)) {
                    sources.entry(n).or_insert_with(|| {
                        let (a, b) = (colonne(p.c1), colonne(p.c2));
                        format!("'{nom}'!${a}${}:${b}${}", p.l1, p.l2)
                    });
                }
                return false;
            }
            if let Some((nombres, textes)) = arguments(&r.cf_rule, "cm.liste") {
                listes.push((i, r.range.clone(), nombres, textes));
                return false;
            }
            true
        });
    }
    let mut validations = Vec::new();
    // Listes qu'Excel ne sait pas écrire dans la validation : une colonne
    // chacune, dans une feuille masquée.
    let mut longues: Vec<Vec<String>> = Vec::new();
    let mut feuille_longues = "Listes Calc machine".to_string();
    while modele
        .workbook
        .worksheets
        .iter()
        .any(|f| f.name.eq_ignore_ascii_case(&feuille_longues))
    {
        feuille_longues.push_str(" 2");
    }
    for (feuille, plage, nombres, textes) in listes {
        let numero = nombres.get(1).copied().unwrap_or(0);
        let refuse = nombres.first() == Some(&1);
        if textes.first().is_some_and(|t| t == "cm:case" || t == "cm:regle") {
            if let Some((attributs, formules)) = ecrire_regle(&textes, &plage) {
                validations.push(Validation {
                    feuille,
                    plage,
                    refuse,
                    attributs,
                    formules,
                });
            }
            continue;
        }
        let formule = if numero > 0 {
            match sources.get(&numero) {
                Some(s) => s.clone(),
                None => continue,
            }
        } else {
            let liste = textes.join(",");
            if textes.iter().any(|t| t.contains(',')) || liste.chars().count() > MAX_TEXTE {
                longues.push(textes);
                let c = colonne(longues.len() as i32);
                let n = longues[longues.len() - 1].len();
                format!("'{feuille_longues}'!${c}$1:${c}${n}")
            } else {
                format!("\"{}\"", liste.replace('"', "\"\""))
            }
        };
        validations.push(Validation {
            feuille,
            plage,
            refuse,
            attributs: "type=\"list\"".into(),
            formules: vec![formule],
        });
    }
    if !longues.is_empty() {
        modele.add_sheet(&feuille_longues).map_err(ecriture)?;
        let i = modele.workbook.worksheets.len() - 1;
        for (c, textes) in longues.iter().enumerate() {
            for (l, t) in textes.iter().enumerate() {
                modele
                    .update_cell_with_text(i as u32, l as i32 + 1, c as i32 + 1, t)
                    .map_err(ecriture)?;
            }
        }
        modele.workbook.worksheets[i].state = SheetState::Hidden;
    }
    Ok(validations)
}

/// Ajoute les validations au fichier Excel produit par le moteur.
pub fn ecrire(excel: Vec<u8>, validations: &[Validation]) -> Result<Vec<u8>, Erreur> {
    if validations.is_empty() {
        return Ok(excel);
    }
    let mut archive = zip::ZipArchive::new(Cursor::new(excel.as_slice())).map_err(ecriture)?;
    let chemins = feuilles(&mut archive)?;
    let mut sortie = zip::ZipWriter::new(Cursor::new(Vec::new()));
    for i in 0..archive.len() {
        let fichier = archive.by_index_raw(i).map_err(ecriture)?;
        let nom = fichier.name().to_string();
        let feuille = chemins.iter().position(|(_, c)| *c == nom);
        let regles: Vec<&Validation> = validations
            .iter()
            .filter(|v| Some(v.feuille) == feuille)
            .collect();
        if regles.is_empty() {
            sortie.raw_copy_file(fichier).map_err(ecriture)?;
            continue;
        }
        drop(fichier);
        let xml = inserer(&texte(&mut archive, &nom)?, &regles)?;
        sortie
            .start_file(nom, SimpleFileOptions::default())
            .map_err(ecriture)?;
        sortie.write_all(xml.as_bytes()).map_err(ecriture)?;
    }
    Ok(sortie.finish().map_err(ecriture)?.into_inner())
}

/// Excel impose l'ordre des éléments d'une feuille : les validations suivent ceux-ci.
pub(crate) const AVANT_VALIDATIONS: [&str; 12] = [
    "sheetData",
    "sheetCalcPr",
    "sheetProtection",
    "protectedRanges",
    "scenarios",
    "autoFilter",
    "sortState",
    "dataConsolidate",
    "customSheetViews",
    "mergeCells",
    "phoneticPr",
    "conditionalFormatting",
];

/// Fin du dernier de ces éléments dans une feuille.
pub(crate) fn fin_de(xml: &str, elements: &[&str]) -> Result<usize, Erreur> {
    let document = Document::parse(xml).map_err(ecriture)?;
    document
        .root_element()
        .children()
        .filter(|n| elements.contains(&n.tag_name().name()))
        .map(|n| n.range().end)
        .max()
        .ok_or_else(|| Erreur::Ecriture("feuille sans données".into()))
}

fn inserer(xml: &str, regles: &[&Validation]) -> Result<String, Erreur> {
    let position = fin_de(xml, &AVANT_VALIDATIONS)?;
    let mut bloc = format!("<dataValidations count=\"{}\">", regles.len());
    for r in regles {
        // Une règle qui prévient seulement montre aussi son message.
        let previent = !r.refuse && !r.attributs.contains("\"list\"");
        bloc.push_str(&format!(
            "<dataValidation {}{} allowBlank=\"1\" showErrorMessage=\"{}\" sqref=\"{}\">",
            r.attributs,
            if previent {
                " errorStyle=\"warning\""
            } else {
                ""
            },
            u8::from(r.refuse || previent),
            r.plage,
        ));
        for (i, f) in r.formules.iter().enumerate() {
            let n = i + 1;
            bloc.push_str(&format!("<formula{n}>{}</formula{n}>", sur(f)));
        }
        bloc.push_str("</dataValidation>");
    }
    bloc.push_str("</dataValidations>");
    Ok(format!("{}{bloc}{}", &xml[..position], &xml[position..]))
}
