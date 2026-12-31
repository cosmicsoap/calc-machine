//! Graphiques.
//!
//! Comme les listes déroulantes, ils sont rangés dans des règles de mise en forme
//! conditionnelle sans effet, que l'interface lit et écrit aussi
//! (app/src/graphiques.ts) :
//!
//! ```text
//! AND(FALSE,"cm.graphique",id,dx,dy,w,h,drapeaux,"type","titre")   cellule où il est posé
//! AND(FALSE,"cm.donnees",id)                                       plages des données
//! ```
//!
//! `dx`, `dy`, `w`, `h` : écart avec le coin de la cellule et taille, en pixels.
//! `drapeaux` : 1 si la première ligne contient des titres, 2 si la première
//! colonne contient des noms, 4 s'il y a une série par ligne.

use std::collections::{HashMap, HashSet};
use std::fmt::Write as _;
use std::io::{Cursor, Write as _};

use ironcalc_base::cell::CellValue;
use ironcalc_base::Model;
use roxmltree::{Document, Node};
use zip::write::SimpleFileOptions;

use crate::listes::{
    ajouter, arguments, colonne, ecrire_plage, ecriture, feuilles, fin_de, lecture, lire_plage,
    lire_source, noms_definis, texte, Archive, Plage, Source, AVANT_VALIDATIONS,
};
use crate::Erreur;

/// Unités d'Excel par pixel de l'application. Une colonne de 9 pixels y devient
/// un caractère (7 pixels d'Excel), une ligne de 25 pixels 16 points : un
/// graphique suit les mêmes proportions pour couvrir les mêmes cellules.
const EMU_L: f64 = 9525.0 * 7.0 / 9.0;
const EMU_H: f64 = 12700.0 * 16.0 / 25.0;
const MAX_POINTS: i32 = 5000;
/// Couleurs de l'interface, dans le même ordre (app/src/feuilles/trace-graphique.ts).
const COULEURS: [&str; 8] = [
    "257DE0", "F47230", "00B894", "F2A600", "EE7FAC", "008A17", "6A4CE2", "EC4647",
];
pub(crate) const RELATIONS: &str = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

// --- Lecture -------------------------------------------------------------------------------

struct Lu {
    genre: &'static str,
    titre: String,
    feuille: u32,
    plages: Vec<Plage>,
    drapeaux: u8,
}

fn fils<'a, 'i>(n: Node<'a, 'i>, nom: &'static str) -> Option<Node<'a, 'i>> {
    n.children().find(|c| c.tag_name().name() == nom)
}

fn valeur<'a>(n: Node<'a, '_>, nom: &'static str) -> Option<&'a str> {
    fils(n, nom)?.attribute("val")
}

/// Textes contenus dans les éléments de ce nom.
fn textes(n: Node, nom: &str) -> String {
    n.descendants()
        .filter(|d| d.tag_name().name() == nom)
        .filter_map(|d| d.text())
        .collect()
}

/// Fichiers liés à une partie du classeur : identifiant et chemin.
fn liens(archive: &mut Archive, partie: &str) -> HashMap<String, String> {
    let (dossier, nom) = partie.rsplit_once('/').unwrap_or(("", partie));
    let Ok(xml) = texte(archive, &format!("{dossier}/_rels/{nom}.rels")) else {
        return HashMap::new();
    };
    let Ok(xml) = Document::parse(&xml) else {
        return HashMap::new();
    };
    xml.descendants()
        .filter_map(|n| {
            let cible = n.attribute("Target")?;
            let mut chemin: Vec<&str> = match cible.strip_prefix('/') {
                Some(_) => Vec::new(),
                None => dossier.split('/').collect(),
            };
            for p in cible.split('/').filter(|p| !p.is_empty() && *p != ".") {
                match p {
                    ".." => {
                        chemin.pop();
                    }
                    _ => chemin.push(p),
                }
            }
            Some((n.attribute("Id")?.to_string(), chemin.join("/")))
        })
        .collect()
}

/// Reprend les graphiques simples d'un fichier Excel. Renvoie leur nombre.
pub fn reprendre(contenu: &[u8], modele: &mut Model) -> Result<usize, Erreur> {
    let mut archive = zip::ZipArchive::new(Cursor::new(contenu)).map_err(lecture)?;
    if !archive.file_names().any(|n| n.starts_with("xl/drawings/")) {
        return Ok(0);
    }
    let noms = noms_definis(&texte(&mut archive, "xl/workbook.xml")?);
    let index: HashMap<String, u32> = modele
        .workbook
        .worksheets
        .iter()
        .enumerate()
        .map(|(i, f)| (f.name.to_lowercase(), i as u32))
        .collect();
    // La copie d'un .calc garde les repères des tableaux de bord : à éviter.
    let premier = modele
        .workbook
        .worksheets
        .iter()
        .flat_map(|f| &f.conditional_formatting)
        .filter_map(|r| arguments(&r.cf_rule, "cm.donnees")?.0.first().copied())
        .max()
        .unwrap_or(0);
    let mut id = premier;
    for (nom, chemin) in feuilles(&mut archive)? {
        let Some(&feuille) = index.get(&nom.to_lowercase()) else {
            continue;
        };
        let dessins = liens(&mut archive, &chemin);
        let mut dessins: Vec<&String> = dessins
            .values()
            .filter(|c| c.starts_with("xl/drawings/") && c.ends_with(".xml"))
            .collect();
        dessins.sort();
        for dessin in dessins {
            let cibles = liens(&mut archive, dessin);
            let Ok(xml) = texte(&mut archive, dessin) else {
                continue;
            };
            let Ok(xml) = Document::parse(&xml) else {
                continue;
            };
            for ancre in xml.root_element().children().filter(Node::is_element) {
                let Some(graphique) = ancre
                    .descendants()
                    .find(|n| n.tag_name().name() == "chart")
                    .and_then(|n| n.attributes().find(|a| a.name() == "id"))
                    .and_then(|a| cibles.get(a.value()))
                else {
                    continue;
                };
                let Ok(xml) = texte(&mut archive, graphique) else {
                    continue;
                };
                let Ok(xml) = Document::parse(&xml) else {
                    continue;
                };
                let Some(lu) = lire(&xml, feuille, &index, &noms) else {
                    continue;
                };
                let Some((plage, [dx, dy, w, h])) = place(modele, feuille, ancre) else {
                    continue;
                };
                id += 1;
                let plages: Vec<String> = lu.plages.iter().map(ecrire_plage).collect();
                ajouter(
                    modele,
                    lu.feuille,
                    &plages.join(" "),
                    &format!("\"cm.donnees\",{id}"),
                )?;
                let titre: String = lu.titre.split_whitespace().collect::<Vec<_>>().join(" ");
                let titre: String = titre.chars().take(200).collect();
                ajouter(
                    modele,
                    feuille,
                    &ecrire_plage(&plage),
                    &format!(
                        "\"cm.graphique\",{id},{dx},{dy},{w},{h},{},\"{}\",\"{}\"",
                        lu.drapeaux,
                        lu.genre,
                        titre.replace('"', "\"\"")
                    ),
                )?;
            }
        }
    }
    Ok(id - premier)
}

/// Cellule où le graphique est posé, puis décalage et taille en pixels.
fn place(modele: &Model, feuille: u32, ancre: Node) -> Option<(Plage, [u32; 4])> {
    let largeur = |c| modele.get_column_width(feuille, c).unwrap_or(90.0);
    let hauteur = |l| modele.get_row_height(feuille, l).unwrap_or(25.0);
    let nombre = |n: Node, nom| fils(n, nom)?.text()?.trim().parse::<f64>().ok();
    // Ligne, colonne et décalages, limités à la cellule.
    let coin = |n: Node| -> Option<(i32, i32, f64, f64)> {
        let c = nombre(n, "col")? as i32 + 1;
        let l = nombre(n, "row")? as i32 + 1;
        let dx = (nombre(n, "colOff").unwrap_or(0.0) / EMU_L).clamp(0.0, largeur(c));
        let dy = (nombre(n, "rowOff").unwrap_or(0.0) / EMU_H).clamp(0.0, hauteur(l));
        Some((l, c, dx, dy))
    };
    let taille = |n: Node| {
        let t = |nom, emu: f64| Some(n.attribute(nom)?.parse::<f64>().ok()? / emu);
        Some((t("cx", EMU_L)?, t("cy", EMU_H)?))
    };
    let (l, c, dx, dy) = match fils(ancre, "from") {
        Some(n) => coin(n)?,
        None => {
            // Position absolue : cherche la cellule.
            let n = fils(ancre, "pos")?;
            let t = |nom, emu: f64| {
                Some((n.attribute(nom)?.parse::<f64>().ok()? / emu).clamp(0.0, 1e5))
            };
            let (mut x, mut y, mut l, mut c) = (t("x", EMU_L)?, t("y", EMU_H)?, 1, 1);
            while x >= largeur(c).max(1.0) {
                x -= largeur(c).max(1.0);
                c += 1;
            }
            while y >= hauteur(l).max(1.0) {
                y -= hauteur(l).max(1.0);
                l += 1;
            }
            (l, c, x, y)
        }
    };
    let (w, h) = match fils(ancre, "to") {
        Some(n) => {
            let (l2, c2, dx2, dy2) = coin(n)?;
            if l2 - l > 10_000 {
                return None;
            }
            (
                (c..c2).map(largeur).sum::<f64>() - dx + dx2,
                (l..l2).map(hauteur).sum::<f64>() - dy + dy2,
            )
        }
        None => taille(fils(ancre, "ext")?)?,
    };
    let px = |n: f64| n.round().clamp(0.0, 20_000.0) as u32;
    let plage = Plage {
        l1: l,
        c1: c,
        l2: l,
        c2: c,
    };
    Some((plage, [px(dx), px(dy), px(w).max(160), px(h).max(110)]))
}

/// Lit un graphique, s'il a un seul type et des données alignées.
fn lire(
    xml: &Document,
    feuille: u32,
    index: &HashMap<String, u32>,
    noms: &HashMap<String, String>,
) -> Option<Lu> {
    let graphique = fils(xml.root_element(), "chart")?;
    let trace = fils(graphique, "plotArea")?;
    let mut groupes = trace
        .children()
        .filter(|n| n.tag_name().name().ends_with("Chart"));
    let groupe = groupes.next()?;
    if groupes.next().is_some() {
        return None;
    }
    let empile = match valeur(groupe, "grouping") {
        Some("stacked") => true,
        Some("percentStacked") => return None,
        _ => false,
    };
    let genre = match groupe.tag_name().name() {
        "barChart" | "bar3DChart" if empile => "empilees",
        "barChart" | "bar3DChart" if valeur(groupe, "barDir") == Some("bar") => "barres",
        "barChart" | "bar3DChart" => "colonnes",
        "lineChart" | "line3DChart" if !empile => "courbes",
        "areaChart" | "area3DChart" if !empile => "aires",
        "pieChart" | "pie3DChart" => "secteurs",
        "doughnutChart" => "anneau",
        "scatterChart" => "points",
        _ => return None,
    };

    let mut feuille_donnees = None;
    // Plage citée par une partie de série. Toutes dans la même feuille.
    let mut plage = |serie: Node, noms_possibles: &[&'static str]| -> Option<Option<Plage>> {
        let Some(partie) = noms_possibles.iter().find_map(|n| fils(serie, n)) else {
            return Some(None);
        };
        let Some(f) = partie.descendants().find(|n| n.tag_name().name() == "f") else {
            return Some(None);
        };
        match lire_source(f.text()?, feuille, index, noms)? {
            Source::Plage(f, p) if *feuille_donnees.get_or_insert(f) == f => Some(Some(p)),
            _ => None,
        }
    };
    let (mut valeurs, mut titres, mut categories) = (Vec::new(), Vec::new(), Vec::new());
    let mut nom = String::new();
    for serie in groupe.children().filter(|n| n.tag_name().name() == "ser") {
        valeurs.push(plage(serie, &["val", "yVal"])??);
        titres.push(plage(serie, &["tx"])?);
        categories.push(plage(serie, &["cat", "xVal"])?);
        if let Some(tx) = fils(serie, "tx") {
            nom = textes(tx, "v");
        }
    }
    let premiere = *valeurs.first()?;
    let categorie = categories[0];
    if categories.iter().any(|c| *c != categorie) {
        return None;
    }
    // Tout est lu comme si les séries étaient en colonnes.
    let tourner = |p: Plage| Plage {
        l1: p.c1,
        c1: p.l1,
        l2: p.c2,
        c2: p.l2,
    };
    let en_ligne = premiere.l1 == premiere.l2
        && (premiere.c1 != premiere.c2 || categorie.is_some_and(|c| c.l1 != premiere.l1));
    let sens = |p: Plage| if en_ligne { tourner(p) } else { p };
    let (l1, l2) = (sens(premiere).l1, sens(premiere).l2);
    let droite = |p: &Plage| p.c1 == p.c2 && (p.l1, p.l2) == (l1, l2);
    let mut colonnes: Vec<Plage> = Vec::new();
    if let Some(c) = categorie {
        colonnes.push(sens(c));
    }
    colonnes.extend(valeurs.iter().map(|v| sens(*v)));
    if !colonnes.iter().all(droite) {
        return None;
    }
    // Titres juste au-dessus des valeurs ; un nom écrit à la main sert de titre.
    let avec_titres = titres.iter().any(Option::is_some);
    if avec_titres {
        for (t, v) in titres.iter().zip(&valeurs) {
            let (t, v) = (sens((*t)?), sens(*v));
            if (t.l1, t.l2, t.c1, t.c2) != (l1 - 1, l1 - 1, v.c1, v.c1) {
                return None;
            }
        }
        for c in &mut colonnes {
            c.l1 -= 1;
        }
    } else if !nom.is_empty() && valeurs.len() > 1 {
        return None;
    }
    let mut titre = fils(graphique, "title").map_or(String::new(), |t| {
        let riche = textes(t, "t");
        if riche.is_empty() {
            textes(t, "v")
        } else {
            riche
        }
    });
    if titre.is_empty() && !avec_titres {
        titre = nom;
    }
    // Colonnes voisines réunies.
    let mut plages: Vec<Plage> = Vec::new();
    for c in colonnes {
        match plages.last_mut() {
            Some(p) if p.c2 + 1 == c.c1 => p.c2 = c.c1,
            _ => plages.push(c),
        }
    }
    let premiers = [avec_titres, categorie.is_some()];
    let [ligne, col] = if en_ligne {
        [premiers[1], premiers[0]]
    } else {
        premiers
    };
    Some(Lu {
        genre,
        titre,
        feuille: feuille_donnees?,
        plages: plages.into_iter().map(sens).collect(),
        drapeaux: u8::from(ligne) + 2 * u8::from(col) + 4 * u8::from(en_ligne),
    })
}

// --- Écriture ------------------------------------------------------------------------------

/// Graphique à écrire dans une feuille Excel.
pub struct Graphique {
    feuille: usize,
    ancre: Plage,
    place: [usize; 4],
    drapeaux: usize,
    genre: String,
    titre: String,
    /// Feuille des données, son nom et les plages.
    donnees: (usize, String, Vec<Plage>),
}

/// Retire du classeur les règles des graphiques, à écrire ensuite avec
/// [`ecrire`]. `garder` : laisse les repères des tableaux de bord.
pub fn extraire(modele: &mut Model, garder: bool) -> Vec<Graphique> {
    let dessines: HashSet<usize> = modele
        .workbook
        .worksheets
        .iter()
        .flat_map(|f| &f.conditional_formatting)
        .filter_map(|r| arguments(&r.cf_rule, "cm.graphique")?.0.first().copied())
        .collect();
    let mut donnees: Vec<(usize, usize, String, Vec<Plage>)> = Vec::new();
    let mut trouves = Vec::new();
    for (i, f) in modele.workbook.worksheets.iter_mut().enumerate() {
        let nom = f.name.replace('\'', "''");
        f.conditional_formatting.retain(|r| {
            let plages = || -> Vec<Plage> { r.range.split(' ').filter_map(lire_plage).collect() };
            if let Some((nombres, _)) = arguments(&r.cf_rule, "cm.donnees") {
                let Some(&id) = nombres.first() else {
                    return false;
                };
                donnees.push((id, i, nom.clone(), plages()));
                return garder && !dessines.contains(&id);
            }
            if let Some((nombres, textes)) = arguments(&r.cf_rule, "cm.graphique") {
                if let (Some(&ancre), &[id, dx, dy, w, h, drapeaux, ..]) =
                    (plages().first(), &nombres[..])
                {
                    trouves.push((i, ancre, id, [dx, dy, w, h], drapeaux, textes));
                }
                return false;
            }
            true
        });
    }
    trouves
        .into_iter()
        .filter_map(|(feuille, ancre, id, place, drapeaux, textes)| {
            // Une feuille dupliquée garde ses propres données.
            let (_, i, nom, plages) = donnees
                .iter()
                .filter(|d| d.0 == id && !d.3.is_empty())
                .min_by_key(|d| d.1 != feuille)?;
            let mut textes = textes.into_iter();
            Some(Graphique {
                feuille,
                ancre,
                place,
                drapeaux,
                genre: textes.next().unwrap_or_default(),
                titre: textes.next().unwrap_or_default(),
                donnees: (*i, nom.clone(), plages.clone()),
            })
        })
        .collect()
}

/// Une suite de cellules citée par Excel, avec les valeurs du moment.
struct Suite {
    formule: String,
    valeurs: Vec<CellValue>,
    affichees: Vec<String>,
}

type Case = Option<(i32, i32)>;

fn suite(modele: &Model, feuille: usize, nom: &str, cases: &[Case]) -> Suite {
    let mut plages: Vec<Plage> = Vec::new();
    for &(l, c) in cases.iter().flatten() {
        match plages.last_mut() {
            Some(p) if p.c1 == c && p.c2 == c && p.l2 + 1 == l => p.l2 = l,
            Some(p) if p.l1 == l && p.l2 == l && p.c2 + 1 == c => p.c2 = c,
            _ => plages.push(Plage {
                l1: l,
                c1: c,
                l2: l,
                c2: c,
            }),
        }
    }
    let citees: Vec<String> = plages
        .iter()
        .map(|p| {
            let debut = format!("'{nom}'!${}${}", colonne(p.c1), p.l1);
            if (p.l1, p.c1) == (p.l2, p.c2) {
                debut
            } else {
                format!("{debut}:${}${}", colonne(p.c2), p.l2)
            }
        })
        .collect();
    let formule = match &citees[..] {
        [une] => une.clone(),
        plusieurs => format!("({})", plusieurs.join(",")),
    };
    let lire = |case: &Case| {
        let (l, c) = (*case)?;
        modele.get_cell_value_by_index(feuille as u32, l, c).ok()
    };
    let montrer = |case: &Case| {
        let (l, c) = (*case)?;
        modele.get_formatted_cell_value(feuille as u32, l, c).ok()
    };
    Suite {
        formule,
        valeurs: cases
            .iter()
            .map(|c| lire(c).unwrap_or(CellValue::None))
            .collect(),
        affichees: cases
            .iter()
            .map(|c| montrer(c).unwrap_or_default())
            .collect(),
    }
}

/// Séries d'un graphique : (titre, valeurs), et catégories.
fn series(modele: &Model, g: &Graphique) -> (Option<Suite>, Vec<(Option<Suite>, Suite)>) {
    let (feuille, nom, plages) = &g.donnees;
    let fin = modele.workbook.worksheets[*feuille].dimension();
    let empilees = plages
        .iter()
        .all(|p| (p.c1, p.c2) == (plages[0].c1, plages[0].c2));
    // Même tableau que l'interface : plages côte à côte, ou l'une sous l'autre.
    let mut tableau: Vec<Vec<Case>> = Vec::new();
    for p in plages {
        let l2 = p.l2.min(fin.max_row.max(p.l1)).min(p.l1 + MAX_POINTS - 1);
        let c2 = p.c2.min(fin.max_column.max(p.c1)).min(p.c1 + MAX_POINTS - 1);
        let lignes = (p.l1..=l2).map(|l| (p.c1..=c2).map(|c| Some((l, c))).collect::<Vec<_>>());
        if empilees {
            tableau.extend(lignes);
        } else {
            let avant = tableau.first().map_or(0, Vec::len);
            for (i, ligne) in lignes.enumerate() {
                if tableau.len() <= i {
                    tableau.push(vec![None; avant]);
                }
                tableau[i].extend(ligne);
            }
            let large = tableau.iter().map(Vec::len).max().unwrap_or(0);
            tableau.iter_mut().for_each(|l| l.resize(large, None));
        }
    }
    let (ligne, col) = (g.drapeaux & 1 != 0, g.drapeaux & 2 != 0);
    let en_ligne = g.drapeaux & 4 != 0;
    if en_ligne {
        let large = tableau[0].len();
        tableau = (0..large)
            .map(|j| tableau.iter().map(|l| l[j]).collect())
            .collect();
    }
    let (titres, noms) = if en_ligne { (col, ligne) } else { (ligne, col) };
    let debut = usize::from(titres);
    let lire = |j: usize| {
        let cases: Vec<Case> = tableau.iter().skip(debut).map(|l| l[j]).collect();
        suite(modele, *feuille, nom, &cases)
    };
    let categories = noms.then(|| lire(0));
    let toutes = (usize::from(noms)..tableau[0].len())
        .map(|j| {
            let titre = titres.then(|| suite(modele, *feuille, nom, &tableau[0][j..=j]));
            (titre, lire(j))
        })
        .collect();
    (categories, toutes)
}

fn sur(t: &str) -> String {
    t.chars()
        .filter(|c| !c.is_control())
        .collect::<String>()
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
}

fn en_nombres(s: &Suite) -> String {
    let mut x = format!(
        "<c:numRef><c:f>{}</c:f><c:numCache><c:formatCode>General</c:formatCode><c:ptCount val=\"{}\"/>",
        sur(&s.formule),
        s.valeurs.len()
    );
    for (i, v) in s.valeurs.iter().enumerate() {
        if let CellValue::Number(n) = v {
            let _ = write!(x, "<c:pt idx=\"{i}\"><c:v>{n}</c:v></c:pt>");
        }
    }
    x + "</c:numCache></c:numRef>"
}

fn en_textes(s: &Suite) -> String {
    let mut x = format!(
        "<c:strRef><c:f>{}</c:f><c:strCache><c:ptCount val=\"{}\"/>",
        sur(&s.formule),
        s.affichees.len()
    );
    for (i, t) in s.affichees.iter().enumerate() {
        let _ = write!(x, "<c:pt idx=\"{i}\"><c:v>{}</c:v></c:pt>", sur(t));
    }
    x + "</c:strCache></c:strRef>"
}

fn xml(modele: &Model, g: &Graphique) -> String {
    let (categories, series) = series(modele, g);
    let genre = g.genre.as_str();
    let rond = matches!(genre, "secteurs" | "anneau");
    let plein = |c: &str| format!("<a:solidFill><a:srgbClr val=\"{c}\"/></a:solidFill>");
    let mut x = format!(
        "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n<c:chartSpace xmlns:c=\"http://schemas.openxmlformats.org/drawingml/2006/chart\" xmlns:a=\"http://schemas.openxmlformats.org/drawingml/2006/main\" xmlns:r=\"{RELATIONS}\"><c:roundedCorners val=\"0\"/><c:chart>"
    );
    if g.titre.is_empty() {
        // Une série seule donne son nom au graphique, comme dans l'application.
        let seule = series.len() == 1 && series[0].0.is_some();
        let _ = write!(x, "<c:autoTitleDeleted val=\"{}\"/>", u8::from(!seule));
    } else {
        let _ = write!(
            x,
            "<c:title><c:tx><c:rich><a:bodyPr/><a:p><a:pPr><a:defRPr sz=\"1400\" b=\"0\"/></a:pPr><a:r><a:rPr lang=\"fr-FR\" sz=\"1400\" b=\"0\"/><a:t>{}</a:t></a:r></a:p></c:rich></c:tx><c:overlay val=\"0\"/></c:title><c:autoTitleDeleted val=\"0\"/>",
            sur(&g.titre)
        );
    }
    x.push_str("<c:plotArea><c:layout/>");
    let (balise, tete) = match genre {
        "empilees" => ("barChart", "<c:barDir val=\"col\"/><c:grouping val=\"stacked\"/><c:varyColors val=\"0\"/>"),
        "barres" => ("barChart", "<c:barDir val=\"bar\"/><c:grouping val=\"clustered\"/><c:varyColors val=\"0\"/>"),
        "courbes" => ("lineChart", "<c:grouping val=\"standard\"/><c:varyColors val=\"0\"/>"),
        "aires" => ("areaChart", "<c:grouping val=\"standard\"/><c:varyColors val=\"0\"/>"),
        "secteurs" => ("pieChart", "<c:varyColors val=\"1\"/>"),
        "anneau" => ("doughnutChart", "<c:varyColors val=\"1\"/>"),
        "points" => ("scatterChart", "<c:scatterStyle val=\"lineMarker\"/><c:varyColors val=\"0\"/>"),
        _ => ("barChart", "<c:barDir val=\"col\"/><c:grouping val=\"clustered\"/><c:varyColors val=\"0\"/>"),
    };
    let _ = write!(x, "<c:{balise}>{tete}");
    let gardees = if rond { 1 } else { series.len() };
    for (i, (titre, valeurs)) in series.iter().take(gardees).enumerate() {
        let _ = write!(x, "<c:ser><c:idx val=\"{i}\"/><c:order val=\"{i}\"/>");
        if let Some(t) = titre {
            let _ = write!(x, "<c:tx>{}</c:tx>", en_textes(t));
        }
        let couleur = COULEURS.get(i).copied();
        match (genre, couleur) {
            ("secteurs" | "anneau", _) => {
                for (p, c) in COULEURS.iter().enumerate().take(valeurs.valeurs.len()) {
                    let _ = write!(
                        x,
                        "<c:dPt><c:idx val=\"{p}\"/><c:bubble3D val=\"0\"/><c:spPr>{}<a:ln w=\"19050\">{}</a:ln></c:spPr></c:dPt>",
                        plein(c),
                        plein("FFFFFF")
                    );
                }
            }
            ("courbes", Some(c)) => {
                let _ = write!(x, "<c:spPr><a:ln w=\"19050\" cap=\"rnd\">{}<a:round/></a:ln></c:spPr><c:marker><c:symbol val=\"none\"/></c:marker>", plein(c));
            }
            ("aires", Some(c)) => {
                let _ = write!(x, "<c:spPr><a:solidFill><a:srgbClr val=\"{c}\"><a:alpha val=\"18000\"/></a:srgbClr></a:solidFill><a:ln w=\"19050\">{}</a:ln></c:spPr>", plein(c));
            }
            ("points", c) => {
                x.push_str("<c:spPr><a:ln w=\"19050\"><a:noFill/></a:ln></c:spPr><c:marker><c:symbol val=\"circle\"/><c:size val=\"7\"/>");
                if let Some(c) = c {
                    let _ = write!(x, "<c:spPr>{}</c:spPr>", plein(c));
                }
                x.push_str("</c:marker>");
            }
            ("courbes" | "aires", None) => {}
            (_, Some(c)) => {
                let _ = write!(
                    x,
                    "<c:spPr>{}</c:spPr><c:invertIfNegative val=\"0\"/>",
                    plein(c)
                );
            }
            (_, None) => x.push_str("<c:invertIfNegative val=\"0\"/>"),
        }
        let (cat, val) = if genre == "points" {
            ("xVal", "yVal")
        } else {
            ("cat", "val")
        };
        if let Some(c) = &categories {
            let c = if genre == "points" {
                en_nombres(c)
            } else {
                en_textes(c)
            };
            let _ = write!(x, "<c:{cat}>{c}</c:{cat}>");
        }
        let _ = write!(x, "<c:{val}>{}</c:{val}>", en_nombres(valeurs));
        if matches!(genre, "courbes" | "points") {
            x.push_str("<c:smooth val=\"0\"/>");
        }
        x.push_str("</c:ser>");
    }
    x.push_str(match genre {
        "empilees" => "<c:gapWidth val=\"60\"/><c:overlap val=\"100\"/>",
        "courbes" => "<c:marker val=\"1\"/>",
        "secteurs" => "<c:firstSliceAng val=\"0\"/>",
        "anneau" => "<c:firstSliceAng val=\"0\"/><c:holeSize val=\"58\"/>",
        "aires" | "points" => "",
        _ => "<c:gapWidth val=\"60\"/>",
    });
    if !rond {
        x.push_str("<c:axId val=\"1001\"/><c:axId val=\"1002\"/>");
    }
    let _ = write!(x, "</c:{balise}>");
    if !rond {
        let couche = genre == "barres";
        let ligne = |c: &str| format!("<c:spPr><a:ln w=\"9525\">{}</a:ln></c:spPr>", plein(c));
        let axe = |balise: &str, id: u32, autre: u32, cote: &str, valeurs: bool| {
            // Barres couchées : première catégorie en haut, valeurs en bas.
            let sens = if couche && !valeurs {
                "maxMin"
            } else {
                "minMax"
            };
            let croise = if couche && valeurs { "max" } else { "autoZero" };
            let etiquettes = if couche && valeurs { "nextTo" } else { "low" };
            format!(
                "<c:{balise}><c:axId val=\"{id}\"/><c:scaling><c:orientation val=\"{sens}\"/></c:scaling><c:delete val=\"0\"/><c:axPos val=\"{cote}\"/>{}<c:numFmt formatCode=\"General\" sourceLinked=\"1\"/><c:majorTickMark val=\"none\"/><c:minorTickMark val=\"none\"/><c:tickLblPos val=\"{etiquettes}\"/>{}<c:crossAx val=\"{autre}\"/><c:crosses val=\"{croise}\"/></c:{balise}>",
                if valeurs { format!("<c:majorGridlines>{}</c:majorGridlines>", ligne("E4E7EA")) } else { String::new() },
                ligne("B9C0C7"),
            )
        };
        let (bas, gauche) = if couche { ("l", "b") } else { ("b", "l") };
        let noms = if genre == "points" { "valAx" } else { "catAx" };
        x.push_str(&axe(noms, 1001, 1002, bas, false));
        x.push_str(&axe("valAx", 1002, 1001, gauche, true));
    }
    x.push_str("</c:plotArea>");
    if rond || series.len() > 1 {
        let cote = if rond { "r" } else { "t" };
        let _ = write!(
            x,
            "<c:legend><c:legendPos val=\"{cote}\"/><c:overlay val=\"0\"/></c:legend>"
        );
    }
    x + "<c:plotVisOnly val=\"0\"/><c:dispBlanksAs val=\"gap\"/></c:chart></c:chartSpace>"
}

/// Ajoute les graphiques au fichier Excel produit par le moteur.
pub fn ecrire(excel: Vec<u8>, modele: &Model, tous: &[Graphique]) -> Result<Vec<u8>, Erreur> {
    if tous.is_empty() {
        return Ok(excel);
    }
    let mut archive = zip::ZipArchive::new(Cursor::new(excel.as_slice())).map_err(ecriture)?;
    let chemins = feuilles(&mut archive)?;
    // Fichiers à ajouter ou à remplacer.
    let mut parties: Vec<(String, String)> = Vec::new();
    let mut types = String::new();
    let mut numero = 0;
    let concernees: Vec<usize> = {
        let vues: HashSet<usize> = tous.iter().map(|g| g.feuille).collect();
        (0..chemins.len()).filter(|i| vues.contains(i)).collect()
    };
    for (d, feuille) in concernees.into_iter().enumerate() {
        let d = d + 1;
        let mut dessin = format!("<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n<xdr:wsDr xmlns:xdr=\"http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing\" xmlns:a=\"http://schemas.openxmlformats.org/drawingml/2006/main\" xmlns:r=\"{RELATIONS}\">");
        let mut liens_dessin = String::new();
        let siens = tous.iter().filter(|g| g.feuille == feuille);
        for (i, g) in siens.enumerate() {
            numero += 1;
            let r = i + 1;
            let x = |n: usize| (n as f64 * EMU_L).round();
            let y = |n: usize| (n as f64 * EMU_H).round();
            let [dx, dy, w, h] = g.place;
            let _ = write!(
                dessin,
                "<xdr:oneCellAnchor><xdr:from><xdr:col>{}</xdr:col><xdr:colOff>{}</xdr:colOff><xdr:row>{}</xdr:row><xdr:rowOff>{}</xdr:rowOff></xdr:from><xdr:ext cx=\"{}\" cy=\"{}\"/><xdr:graphicFrame macro=\"\"><xdr:nvGraphicFramePr><xdr:cNvPr id=\"{}\" name=\"Graphique {r}\"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr><xdr:xfrm><a:off x=\"0\" y=\"0\"/><a:ext cx=\"0\" cy=\"0\"/></xdr:xfrm><a:graphic><a:graphicData uri=\"http://schemas.openxmlformats.org/drawingml/2006/chart\"><c:chart xmlns:c=\"http://schemas.openxmlformats.org/drawingml/2006/chart\" r:id=\"rId{r}\"/></a:graphicData></a:graphic></xdr:graphicFrame><xdr:clientData/></xdr:oneCellAnchor>",
                g.ancre.c1 - 1, x(dx), g.ancre.l1 - 1, y(dy), x(w), y(h), r + 1
            );
            let _ = write!(liens_dessin, "<Relationship Id=\"rId{r}\" Type=\"{RELATIONS}/chart\" Target=\"../charts/chart{numero}.xml\"/>");
            let _ = write!(types, "<Override PartName=\"/xl/charts/chart{numero}.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.drawingml.chart+xml\"/>");
            parties.push((format!("xl/charts/chart{numero}.xml"), xml(modele, g)));
        }
        dessin.push_str("</xdr:wsDr>");
        let _ = write!(types, "<Override PartName=\"/xl/drawings/drawing{d}.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.drawing+xml\"/>");
        parties.push((format!("xl/drawings/drawing{d}.xml"), dessin));
        parties.push((
            format!("xl/drawings/_rels/drawing{d}.xml.rels"),
            relations(&liens_dessin),
        ));

        let chemin = &chemins[feuille].1;
        let feuille_xml = texte(&mut archive, chemin)?;
        let ordre = [
            &AVANT_VALIDATIONS[..],
            &[
                "dataValidations",
                "hyperlinks",
                "printOptions",
                "pageMargins",
                "pageSetup",
                "headerFooter",
                "rowBreaks",
                "colBreaks",
                "customProperties",
                "cellWatches",
                "ignoredErrors",
                "smartTags",
            ],
        ]
        .concat();
        let fin = fin_de(&feuille_xml, &ordre)?;
        parties.push((
            chemin.clone(),
            format!(
                "{}<drawing xmlns:r=\"{RELATIONS}\" r:id=\"rIdGraphiques\"/>{}",
                &feuille_xml[..fin],
                &feuille_xml[fin..]
            ),
        ));
        let (dossier, nom) = chemin.rsplit_once('/').unwrap_or(("", chemin));
        let lien = format!("<Relationship Id=\"rIdGraphiques\" Type=\"{RELATIONS}/drawing\" Target=\"/xl/drawings/drawing{d}.xml\"/>");
        let rels = format!("{dossier}/_rels/{nom}.rels");
        let contenu = match texte(&mut archive, &rels) {
            Ok(deja) => deja.replace("</Relationships>", &format!("{lien}</Relationships>")),
            Err(_) => relations(&lien),
        };
        parties.push((rels, contenu));
    }
    let liste = texte(&mut archive, "[Content_Types].xml")?;
    parties.push((
        "[Content_Types].xml".into(),
        liste.replace("</Types>", &format!("{types}</Types>")),
    ));

    let mut sortie = zip::ZipWriter::new(Cursor::new(Vec::new()));
    for i in 0..archive.len() {
        let fichier = archive.by_index_raw(i).map_err(ecriture)?;
        if !parties.iter().any(|(nom, _)| nom == fichier.name()) {
            sortie.raw_copy_file(fichier).map_err(ecriture)?;
        }
    }
    for (nom, contenu) in parties {
        sortie
            .start_file(nom, SimpleFileOptions::default())
            .map_err(ecriture)?;
        sortie.write_all(contenu.as_bytes()).map_err(ecriture)?;
    }
    Ok(sortie.finish().map_err(ecriture)?.into_inner())
}

pub(crate) fn relations(liens: &str) -> String {
    format!("<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\">{liens}</Relationships>")
}
