//! Notes des cellules.
//!
//! Rangées comme les listes déroulantes, dans une règle de mise en forme
//! conditionnelle sans effet par note, que l'interface lit et écrit aussi
//! (app/src/notes.ts) : `AND(FALSE,"cm.note","texte")`. Dans Excel, ce sont des
//! notes, avec le petit cadre jaune que demandent ses anciens formats.

use std::collections::BTreeMap;
use std::fmt::Write as _;
use std::io::{Cursor, Write};

use ironcalc_base::Model;
use roxmltree::Document;
use zip::write::SimpleFileOptions;

use crate::graphiques::{relations, RELATIONS};
use crate::listes::{
    ajouter, arguments, colonne, ecrire_plage, ecriture, feuilles, fin_de, lecture, lire_plage,
    sur, texte, Archive, AVANT_VALIDATIONS,
};
use crate::Erreur;

/// Cellules d'une même note au-delà desquelles une plage n'est plus écrite.
const MAX_CELLULES: usize = 1000;

/// Reprend les notes et les commentaires d'un fichier Excel.
pub fn reprendre(contenu: &[u8], modele: &mut Model) -> Result<(), Erreur> {
    let mut archive = zip::ZipArchive::new(Cursor::new(contenu)).map_err(lecture)?;
    let chemins = feuilles(&mut archive)?;
    for i in 0..modele.workbook.worksheets.len() {
        let f = &mut modele.workbook.worksheets[i];
        // Lues par le moteur, qui n'en fait rien d'autre.
        let mut notes: BTreeMap<String, String> = std::mem::take(&mut f.comments)
            .into_iter()
            .map(|c| (c.cell_ref, c.text))
            .collect();
        let nom = f.name.to_lowercase();
        if let Some((_, chemin)) = chemins.iter().find(|(n, _)| n.to_lowercase() == nom) {
            // Une conversation : sa note ne contient qu'un avertissement.
            notes.extend(conversations(&mut archive, chemin));
        }
        for (cellule, note) in notes {
            let note = note.replace("\r\n", "\n").replace('\r', "\n");
            let note = note.trim();
            let Some(plage) = lire_plage(&cellule) else {
                continue;
            };
            if note.is_empty() {
                continue;
            }
            let texte = format!("\"cm.note\",\"{}\"", note.replace('"', "\"\""));
            ajouter(modele, i as u32, &ecrire_plage(&plage), &texte)?;
        }
    }
    Ok(())
}

/// Messages des conversations d'une feuille, par cellule.
fn conversations(archive: &mut Archive, chemin: &str) -> BTreeMap<String, String> {
    let mut trouvees = BTreeMap::new();
    let (dossier, nom) = chemin.rsplit_once('/').unwrap_or(("", chemin));
    let Ok(liens) = texte(archive, &format!("{dossier}/_rels/{nom}.rels")) else {
        return trouvees;
    };
    let Ok(liens) = Document::parse(&liens) else {
        return trouvees;
    };
    for lien in liens.descendants() {
        let genre = lien.attribute("Type").unwrap_or_default();
        let cible = lien.attribute("Target").unwrap_or_default();
        if !genre.ends_with("/threadedComment") {
            continue;
        }
        let partie = match (cible.strip_prefix('/'), cible.strip_prefix("../")) {
            (Some(absolu), _) => absolu.to_string(),
            (_, Some(voisin)) => format!("xl/{voisin}"),
            _ => format!("{dossier}/{cible}"),
        };
        let Ok(xml) = texte(archive, &partie) else {
            continue;
        };
        let Ok(xml) = Document::parse(&xml) else {
            continue;
        };
        for message in xml
            .descendants()
            .filter(|n| n.tag_name().name() == "threadedComment")
        {
            let Some(cellule) = message.attribute("ref") else {
                continue;
            };
            let texte = message
                .children()
                .find(|n| n.tag_name().name() == "text")
                .and_then(|n| n.text())
                .unwrap_or_default();
            let note: &mut String = trouvees.entry(cellule.to_string()).or_default();
            if !note.is_empty() {
                note.push('\n');
            }
            note.push_str(texte);
        }
    }
    trouvees
}

/// Notes d'une feuille, par ligne puis colonne.
pub struct Notes {
    feuille: usize,
    cellules: BTreeMap<(i32, i32), String>,
}

/// Retire du classeur les règles des notes, à écrire ensuite dans le fichier
/// Excel avec [`ecrire`].
pub fn extraire(modele: &mut Model) -> Vec<Notes> {
    let mut toutes = Vec::new();
    for (feuille, f) in modele.workbook.worksheets.iter_mut().enumerate() {
        let mut regles = Vec::new();
        f.conditional_formatting.retain(|r| {
            let Some((_, textes)) = arguments(&r.cf_rule, "cm.note") else {
                return true;
            };
            regles.push((r.priority, r.range.clone(), textes.concat()));
            false
        });
        // La plus récente l'emporte, comme dans l'interface.
        regles.sort_by_key(|r| std::cmp::Reverse(r.0));
        let mut cellules = BTreeMap::new();
        for (_, plages, note) in regles {
            for p in plages.split_whitespace().filter_map(lire_plage) {
                (p.l1..=p.l2)
                    .flat_map(|l| (p.c1..=p.c2).map(move |c| (l, c)))
                    .take(MAX_CELLULES)
                    .for_each(|cle| {
                        cellules.entry(cle).or_insert_with(|| note.clone());
                    });
            }
        }
        if !cellules.is_empty() {
            toutes.push(Notes { feuille, cellules });
        }
    }
    toutes
}

fn commentaires(cellules: &BTreeMap<(i32, i32), String>) -> String {
    let mut xml = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n<comments xmlns=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\"><authors><author>Calc machine</author></authors><commentList>".to_string();
    for ((l, c), note) in cellules {
        // Un caractère de contrôle rendrait le fichier illisible.
        let note: String = note
            .chars()
            .filter(|c| !c.is_control() || matches!(c, '\n' | '\t'))
            .collect();
        let _ = write!(
            xml,
            "<comment ref=\"{}{l}\" authorId=\"0\"><text><t xml:space=\"preserve\">{}</t></text></comment>",
            colonne(*c),
            sur(&note)
        );
    }
    xml + "</commentList></comments>"
}

/// Cadres des notes : sans eux, Excel ne les montre pas.
fn cadres(numero: usize, cellules: &BTreeMap<(i32, i32), String>) -> String {
    let mut xml = format!("<xml xmlns:v=\"urn:schemas-microsoft-com:vml\" xmlns:o=\"urn:schemas-microsoft-com:office:office\" xmlns:x=\"urn:schemas-microsoft-com:office:excel\"><o:shapelayout v:ext=\"edit\"><o:idmap v:ext=\"edit\" data=\"{numero}\"/></o:shapelayout><v:shapetype id=\"_x0000_t202\" coordsize=\"21600,21600\" o:spt=\"202\" path=\"m,l,21600r21600,l21600,xe\"><v:stroke joinstyle=\"miter\"/><v:path gradientshapeok=\"t\" o:connecttype=\"rect\"/></v:shapetype>");
    for (i, ((l, c), note)) in cellules.iter().enumerate() {
        // Hauteur selon le texte, d'environ 28 lettres par ligne.
        let lignes: usize = note.lines().map(|l| 1 + l.chars().count() / 28).sum();
        let lignes = lignes.clamp(3, 20) as i32;
        let _ = write!(
            xml,
            "<v:shape id=\"_x0000_s{}\" type=\"#_x0000_t202\" style=\"position:absolute;margin-left:60pt;margin-top:2pt;width:150pt;height:{}pt;z-index:{};visibility:hidden\" fillcolor=\"#ffffe1\" o:insetmode=\"auto\"><v:fill color2=\"#ffffe1\"/><v:shadow on=\"t\" color=\"black\" obscured=\"t\"/><v:path o:connecttype=\"none\"/><v:textbox style=\"mso-direction-alt:auto\"><div style=\"text-align:left\"></div></v:textbox><x:ClientData ObjectType=\"Note\"><x:MoveWithCells/><x:SizeWithCells/><x:Anchor>{}, 12, {}, 2, {}, 20, {}, 4</x:Anchor><x:AutoFill>False</x:AutoFill><x:Row>{}</x:Row><x:Column>{}</x:Column></x:ClientData></v:shape>",
            1024 * numero + 1 + i,
            lignes * 14,
            i + 1,
            c,
            (l - 2).max(0),
            c + 2,
            (l - 2).max(0) + lignes,
            l - 1,
            c - 1
        );
    }
    xml + "</xml>"
}

/// Ajoute les notes au fichier Excel, après ses graphiques.
pub fn ecrire(excel: Vec<u8>, toutes: &[Notes]) -> Result<Vec<u8>, Erreur> {
    if toutes.is_empty() {
        return Ok(excel);
    }
    let mut archive = zip::ZipArchive::new(Cursor::new(excel.as_slice())).map_err(ecriture)?;
    let chemins = feuilles(&mut archive)?;
    let mut parties: Vec<(String, String)> = Vec::new();
    let mut types = String::new();
    for (i, notes) in toutes.iter().enumerate() {
        let n = i + 1;
        let Some((_, chemin)) = chemins.get(notes.feuille) else {
            continue;
        };
        parties.push((
            format!("xl/comments{n}.xml"),
            commentaires(&notes.cellules),
        ));
        parties.push((
            format!("xl/drawings/vmlDrawing{n}.vml"),
            cadres(n, &notes.cellules),
        ));
        let _ = write!(types, "<Override PartName=\"/xl/comments{n}.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.comments+xml\"/>");
        let xml = texte(&mut archive, chemin)?;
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
                "drawing",
            ],
        ]
        .concat();
        let fin = fin_de(&xml, &ordre)?;
        parties.push((
            chemin.clone(),
            format!(
                "{}<legacyDrawing xmlns:r=\"{RELATIONS}\" r:id=\"rIdCadres\"/>{}",
                &xml[..fin],
                &xml[fin..]
            ),
        ));
        let (dossier, nom) = chemin.rsplit_once('/').unwrap_or(("", chemin));
        let liens = format!("<Relationship Id=\"rIdCadres\" Type=\"{RELATIONS}/vmlDrawing\" Target=\"/xl/drawings/vmlDrawing{n}.vml\"/><Relationship Id=\"rIdNotes\" Type=\"{RELATIONS}/comments\" Target=\"/xl/comments{n}.xml\"/>");
        let rels = format!("{dossier}/_rels/{nom}.rels");
        let contenu = match texte(&mut archive, &rels) {
            Ok(deja) => deja.replace("</Relationships>", &format!("{liens}</Relationships>")),
            Err(_) => relations(&liens),
        };
        parties.push((rels, contenu));
    }
    // Les types par extension viennent avant les autres.
    let liste = texte(&mut archive, "[Content_Types].xml")?;
    let vml = "<Default Extension=\"vml\" ContentType=\"application/vnd.openxmlformats-officedocument.vmlDrawing\"/>";
    let debut = liste
        .find("<Types")
        .and_then(|d| Some(d + liste[d..].find('>')? + 1))
        .ok_or_else(|| Erreur::Ecriture("types absents".into()))?;
    let liste = format!("{}{vml}{}", &liste[..debut], &liste[debut..]);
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
