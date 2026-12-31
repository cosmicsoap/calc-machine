//! Fichiers CSV : du texte, une ligne par ligne du tableau.
//!
//! Rien n'y dit quel est le séparateur, l'encodage ou l'écriture des nombres :
//! ils sont devinés, et l'utilisateur corrige dans la fenêtre d'ouverture. Un
//! fichier français emploie d'habitude « ; » et la virgule décimale, un fichier
//! anglais « , » et le point.

mod texte;
mod valeurs;

use std::collections::HashMap;

use ironcalc_base::cell::CellValue;
use ironcalc_base::cf_types::CfRule;
use ironcalc_base::formatter::lexer::is_likely_date_number_format;
use ironcalc_base::Model;

use valeurs::{Colonne, Valeur};

const LIGNES: usize = 1_048_576;
const COLONNES: usize = 16_384;
/// À égalité, la virgule passe en dernier : elle est aussi dans les phrases et
/// les nombres.
const SEPARATEURS: [char; 4] = [';', '\t', '|', ','];

#[derive(Debug, thiserror::Error)]
pub enum Erreur {
    #[error("Ce fichier ne contient pas du texte")]
    PasDuTexte,
    #[error("Classeur illisible : {0}")]
    Moteur(String),
}

impl From<String> for Erreur {
    fn from(e: String) -> Self {
        Erreur::Moteur(e)
    }
}

/// Choix de lecture. `None` : à deviner.
#[derive(Debug, Clone, Default)]
pub struct Options {
    pub separateur: Option<char>,
    /// Virgule ou point.
    pub decimale: Option<char>,
    /// Laisse tout en texte.
    pub texte: bool,
}

#[derive(Debug)]
pub struct Apercu {
    pub separateur: char,
    pub decimale: char,
    /// Premières lignes, telles qu'elles s'afficheront. Le booléen dit si la
    /// valeur est un nombre, une date ou un booléen.
    pub lignes: Vec<Vec<(String, bool)>>,
    pub total_lignes: usize,
    pub total_colonnes: usize,
}

pub struct Import {
    /// Classeur, sous la forme binaire du moteur.
    pub octets: Vec<u8>,
    pub pertes: Vec<String>,
}

struct Lu {
    separateur: char,
    decimale: char,
    lignes: Vec<Vec<String>>,
    colonnes: usize,
}

fn lire(octets: &[u8], options: &Options) -> Result<Lu, Erreur> {
    let contenu = texte::decoder(octets)?;
    let mut contenu = contenu.as_str();
    let mut annonce = None;
    // Première ligne « sep=; », écrite par certains logiciels pour Excel.
    if let Some(suite) = contenu.strip_prefix("sep=") {
        let mut lettres = suite.chars();
        if let Some(c) = lettres.next() {
            let reste = lettres.as_str();
            if reste.is_empty() || reste.starts_with(['\r', '\n']) {
                annonce = Some(c);
                contenu = reste
                    .strip_prefix("\r\n")
                    .or(reste.strip_prefix(['\r', '\n']))
                    .unwrap_or(reste);
            }
        }
    }
    let separateur = options
        .separateur
        .or(annonce)
        .unwrap_or_else(|| texte::deviner_separateur(contenu, &SEPARATEURS));
    let lignes = texte::decouper(contenu, separateur, usize::MAX);
    let decimale = options
        .decimale
        .unwrap_or_else(|| valeurs::deviner_decimale(&lignes, separateur));
    let colonnes = lignes.iter().map(Vec::len).max().unwrap_or(0);
    Ok(Lu {
        separateur,
        decimale,
        lignes,
        colonnes,
    })
}

/// Le classeur avec au plus `limite` lignes.
fn remplir<'a>(
    lu: &Lu,
    options: &Options,
    nom: &'a str,
    fuseau: &'a str,
    limite: usize,
) -> Result<Model<'a>, Erreur> {
    let mut m = Model::new_empty(nom, "fr", fuseau, "fr")?;
    // Le format des dates se décide sur la colonne entière.
    let types: Vec<Colonne> = (0..lu.colonnes.min(COLONNES))
        .map(|c| Colonne::new(&lu.lignes, c))
        .collect();
    // Un style du moteur par format rencontré.
    let mut styles: HashMap<String, i32> = HashMap::new();
    let mut largeurs = vec![0; types.len()];
    for (l, ligne) in lu.lignes.iter().take(limite.min(LIGNES)).enumerate() {
        for (c, brut) in ligne.iter().take(COLONNES).enumerate() {
            if brut.is_empty() {
                continue;
            }
            let (row, column) = (l as i32 + 1, c as i32 + 1);
            largeurs[c] =
                largeurs[c].max(brut.lines().map(|l| l.chars().count()).max().unwrap_or(0));
            let valeur = if options.texte {
                Valeur::Texte
            } else {
                valeurs::lire(brut, lu.decimale, &types[c])
            };
            match valeur {
                Valeur::Texte => m.update_cell_with_text(0, row, column, brut)?,
                Valeur::Booleen(b) => m.update_cell_with_bool(0, row, column, b)?,
                Valeur::Nombre(n, None) => m.update_cell_with_number(0, row, column, n)?,
                Valeur::Nombre(n, Some(format)) => {
                    let connu = styles.get(&format).copied();
                    m.workbook.worksheet_mut(0)?.set_cell_with_number(
                        row,
                        column,
                        n,
                        connu.unwrap_or(0),
                    )?;
                    if connu.is_none() {
                        let mut style = m.get_style_for_cell(0, row, column)?;
                        style.num_fmt.clone_from(&format);
                        m.set_cell_style(0, row, column, &style)?;
                        if let Some(cellule) = m.workbook.worksheet(0)?.cell(row, column) {
                            styles.insert(format, cellule.get_style());
                        }
                    }
                }
            }
        }
    }
    for (c, n) in largeurs.into_iter().enumerate() {
        if n > 10 {
            m.set_column_width(0, c as i32 + 1, (n as f64 * 8.0 + 14.0).min(320.0))?;
        }
    }
    m.evaluate();
    Ok(m)
}

/// Ce que donnera l'ouverture, sur les premières lignes.
pub fn apercu(octets: &[u8], options: &Options) -> Result<Apercu, Erreur> {
    let lu = lire(octets, options)?;
    let m = remplir(&lu, options, "apercu", "UTC", 8)?;
    let mut lignes = Vec::new();
    for l in 0..lu.lignes.len().min(8) {
        let mut ligne = Vec::new();
        for c in 0..lu.colonnes.min(30) {
            let (row, column) = (l as i32 + 1, c as i32 + 1);
            ligne.push((
                m.get_formatted_cell_value(0, row, column)?,
                !matches!(
                    m.get_cell_value_by_index(0, row, column)?,
                    CellValue::String(_) | CellValue::None
                ),
            ));
        }
        lignes.push(ligne);
    }
    Ok(Apercu {
        separateur: lu.separateur,
        decimale: lu.decimale,
        lignes,
        total_lignes: lu.lignes.len(),
        total_colonnes: lu.colonnes,
    })
}

/// Classeur d'une feuille avec le contenu du fichier.
pub fn importer(
    octets: &[u8],
    nom: &str,
    fuseau: &str,
    options: &Options,
) -> Result<Import, Erreur> {
    let lu = lire(octets, options)?;
    let mut m = remplir(&lu, options, nom, fuseau, LIGNES)?;
    // Même nom que le fichier, comme dans Excel, s'il convient à une feuille.
    let feuille: String = nom
        .chars()
        .filter(|c| !"/\\?*[]:'".contains(*c))
        .take(31)
        .collect();
    let _ = m.rename_sheet_by_index(0, feuille.trim());
    let mut pertes = Vec::new();
    if lu.lignes.len() > LIGNES {
        pertes.push(format!(
            "{} lignes au-delà de la dernière ligne d'une feuille ({LIGNES})",
            lu.lignes.len() - LIGNES
        ));
    }
    if lu.colonnes > COLONNES {
        pertes.push(format!(
            "{} colonnes au-delà de la dernière colonne d'une feuille",
            lu.colonnes - COLONNES
        ));
    }
    Ok(Import {
        octets: m.to_bytes(),
        pertes,
    })
}

/// Écrit une feuille en CSV. `affichees` : les nombres comme à l'écran
/// (« 1 234,50 € ») au lieu de leur valeur complète (« 1234,5 »).
pub fn exporter(
    octets: &[u8],
    feuille: u32,
    separateur: char,
    affichees: bool,
) -> Result<Vec<u8>, Erreur> {
    let mut m = Model::from_bytes(octets, "fr")?;
    m.evaluate();
    // Fichier anglais : le séparateur est la virgule, la décimale le point.
    let point = separateur == ',';
    let f = m.workbook.worksheet(feuille)?;
    let taille = f.dimension();
    // La première colonne d'une table, masquée, ne contient que son nombre de lignes.
    let table = f.conditional_formatting.iter().any(|r| {
        matches!(&r.cf_rule, CfRule::Formula { formula, .. } if formula.contains("\"cm.table\""))
    });
    let premiere = if table { 2 } else { 1 };
    let mut lignes: Vec<Vec<String>> = Vec::new();
    for row in 1..=taille.max_row {
        let mut ligne = Vec::new();
        for column in premiere..=taille.max_column {
            let valeur = m.get_cell_value_by_index(feuille, row, column)?;
            ligne.push(match valeur {
                CellValue::None => String::new(),
                CellValue::Number(n)
                    if !affichees
                        && !is_likely_date_number_format(
                            &m.get_style_for_cell(feuille, row, column)?.num_fmt,
                        ) =>
                {
                    let n = valeurs::ecrire(n);
                    if point {
                        n
                    } else {
                        n.replace('.', ",")
                    }
                }
                CellValue::String(s) => s,
                _ => m.get_formatted_cell_value(feuille, row, column)?,
            });
        }
        while ligne.last().is_some_and(String::is_empty) {
            ligne.pop();
        }
        lignes.push(ligne);
    }
    while lignes.last().is_some_and(Vec::is_empty) {
        lignes.pop();
    }
    let colonnes = lignes.iter().map(Vec::len).max().unwrap_or(0);
    let mut sortie = String::new();
    // Marque sans laquelle Excel lit mal les accents. Les logiciels anglais la
    // prennent parfois pour un morceau du premier titre.
    if !point {
        sortie.push('\u{feff}');
    }
    for ligne in &mut lignes {
        ligne.resize(colonnes, String::new());
        for (i, champ) in ligne.iter().enumerate() {
            if i > 0 {
                sortie.push(separateur);
            }
            if champ.contains([separateur, '"', '\n', '\r']) || champ.trim() != champ {
                sortie.push('"');
                sortie.push_str(&champ.replace('"', "\"\""));
                sortie.push('"');
            } else {
                sortie.push_str(champ);
            }
        }
        sortie.push_str("\r\n");
    }
    Ok(sortie.into_bytes())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ouvrir(contenu: &[u8], options: &Options) -> Model<'static> {
        let import = importer(contenu, "essai", "Europe/Paris", options).unwrap();
        let mut m = Model::from_bytes(&import.octets, "fr").unwrap();
        m.evaluate();
        m
    }

    fn vu(m: &Model, row: i32) -> Vec<String> {
        (1..=8)
            .map(|c| m.get_formatted_cell_value(0, row, c).unwrap())
            .collect::<Vec<_>>()
            .join("|")
            .trim_end_matches('|')
            .split('|')
            .map(String::from)
            .collect()
    }

    fn nombre(m: &Model, row: i32, column: i32) -> f64 {
        match m.get_cell_value_by_index(0, row, column).unwrap() {
            CellValue::Number(n) => n,
            v => panic!("pas un nombre : {v:?}"),
        }
    }

    #[test]
    fn fichier_francais() {
        let f = "Nom;Montant;Date;Code postal;Téléphone;Taux;Payé\r\n\
                 Élodie;1 234,50 €;31/12/2026;01000;+33612345678;12,5 %;VRAI\r\n\
                 \r\n\
                 \"Dupont; \"\"Jo\"\"\r\net fils\";-3,25;1/2/2026 14:30;75011;0612345678;5%;FAUX\r\n";
        // Windows-1252, comme l'écrit Excel en français.
        let ancien: Vec<u8> = f
            .chars()
            .map(|c| if c == '€' { 0x80 } else { c as u32 as u8 })
            .collect();
        for octets in [f.as_bytes().to_vec(), format!("\u{feff}{f}").into(), ancien] {
            let m = ouvrir(&octets, &Options::default());
            assert_eq!(
                vu(&m, 2),
                [
                    "Élodie",
                    "1\u{202f}234,50 €",
                    "31/12/2026",
                    "01000",
                    "+33612345678",
                    "12,5%",
                    "VRAI"
                ]
                .map(String::from),
            );
            assert_eq!(nombre(&m, 2, 2), 1234.5);
            assert_eq!(nombre(&m, 2, 6), 0.125);
            assert_eq!(vu(&m, 3), [""]); // la ligne vide reste
            assert_eq!(vu(&m, 4)[0], "Dupont; \"Jo\"\net fils");
            // Dans une colonne de codes postaux, « 75011 » reste aussi du texte.
            assert_eq!(
                m.get_cell_value_by_index(0, 4, 4).unwrap(),
                CellValue::String("75011".into())
            );
            assert_eq!(vu(&m, 4)[2], "01/02/2026 14:30");
            assert_eq!(m.get_worksheets_properties()[0].name, "essai");
        }
    }

    #[test]
    fn fichier_anglais() {
        let f = "id,price,when,big,iso\n1,\"1,234.50\",12/31/2026,12345678901234567,2026-12-31\n2,0.5,01/02/2026,2,2026-02-01T08:05:00\n";
        let a = apercu(f.as_bytes(), &Options::default()).unwrap();
        assert_eq!((a.separateur, a.decimale), (',', '.'));
        assert_eq!((a.total_lignes, a.total_colonnes), (3, 5));
        let m = ouvrir(f.as_bytes(), &Options::default());
        assert_eq!(nombre(&m, 2, 2), 1234.5);
        // Mois en premier, d'après l'autre date de la colonne.
        assert_eq!(vu(&m, 3)[2], "02/01/2026");
        assert_eq!(vu(&m, 2)[3], "12345678901234567");
        assert_eq!(vu(&m, 2)[4], "31/12/2026");
        assert_eq!(nombre(&m, 2, 3), nombre(&m, 2, 5));
    }

    #[test]
    fn rien_n_est_calcule_ni_devine_a_tort() {
        let f = "=1+1;1.234;3/4;1-2;12E5;-;1,5,6;'x\n";
        let m = ouvrir(f.as_bytes(), &Options::default());
        assert_eq!(
            vu(&m, 1).join(";"),
            "=1+1;1234;3/4;1-2;12E5;-;1,5,6;'x".replace("1234", "1\u{202f}234")
        );
        let m = ouvrir(
            f.as_bytes(),
            &Options {
                texte: true,
                ..Options::default()
            },
        );
        assert_eq!(vu(&m, 1).join(";"), f.trim_end());
        // Guillemet oublié : le reste du fichier n'est pas avalé.
        let m = ouvrir(b"a;b\n\"15 pouces;x\nc;d\n", &Options::default());
        assert_eq!(vu(&m, 3), ["c", "d"].map(String::from));
    }

    #[test]
    fn separateurs_et_encodages() {
        for (f, s) in [
            ("a\tb, c\n1\t2, 3\n", '\t'),
            ("a|b\n1|2\n", '|'),
            ("sep=,\na,b;c;d\n", ','),
            ("seul\nseul\n", ';'),
        ] {
            assert_eq!(
                apercu(f.as_bytes(), &Options::default())
                    .unwrap()
                    .separateur,
                s,
                "{f}"
            );
        }
        let utf16: Vec<u8> = "\u{feff}é;b"
            .encode_utf16()
            .flat_map(u16::to_le_bytes)
            .collect();
        assert_eq!(
            vu(&ouvrir(&utf16, &Options::default()), 1),
            ["é", "b"].map(String::from)
        );
        assert!(apercu(b"PK\x03\x04\0\0\0", &Options::default()).is_err());
        assert_eq!(apercu(b"", &Options::default()).unwrap().total_lignes, 0);
    }

    #[test]
    fn aller_retour() {
        let f = "Nom;Montant;Date;Code\r\n\"a;\"\"b\"\"\";1234,5;31/12/2026;0123\r\n;0,1;;\r\n";
        let i = importer(f.as_bytes(), "x", "UTC", &Options::default()).unwrap();
        let ecrit = |s, a| String::from_utf8(exporter(&i.octets, 0, s, a).unwrap()).unwrap();
        assert_eq!(ecrit(';', false), format!("\u{feff}{f}"));
        assert!(
            ecrit(',', false).contains("\"a;\"\"b\"\"\",1234.5,31/12/2026,0123\r\n"),
            "{}",
            ecrit(',', false)
        );
    }

    /// La première colonne d'une table ne sert qu'à l'application.
    #[test]
    fn exporte_une_table() {
        let i = importer(b"3;Nom\r\n;a\r\n", "x", "UTC", &Options::default()).unwrap();
        let mut m = Model::from_bytes(&i.octets, "fr").unwrap();
        let regle = ironcalc_base::cf_types::CfRuleInput::Formula {
            formula: "=ET(FAUX;\"cm.table\";\"{}\")".into(),
            format: Default::default(),
            stop_if_true: false,
        };
        m.add_conditional_formatting(0, "A1", regle).unwrap();
        let csv = exporter(&m.to_bytes(), 0, ',', false).unwrap();
        assert_eq!(String::from_utf8(csv).unwrap(), "Nom\r\na\r\n");
    }
}
