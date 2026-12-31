//! Export PDF.
//!
//! L'interface met les cellules en page avec le même code qu'à l'écran, et note
//! chaque tracé (rectangle, texte, ligne) au lieu de le dessiner. Ce module
//! reporte ces tracés dans un PDF, où le texte reste du texte : net à toute
//! taille, copiable et cherchable.

mod polices;

use krilla::color::rgb;
use krilla::geom::{Path, PathBuilder, Point, Rect, Transform};
use krilla::metadata::Metadata;
use krilla::num::NormalizedF32;
use krilla::page::PageSettings;
use krilla::paint::{Fill, FillRule, LineCap, LineJoin, Stroke, StrokeDash};
use krilla::surface::Surface;
use krilla::text::TextDirection;
use krilla::Document;
use serde::Deserialize;

use polices::Polices;

#[derive(Debug, thiserror::Error)]
pub enum Erreur {
    #[error("Pages illisibles : {0}")]
    Pages(#[from] serde_json::Error),
    #[error("Le PDF n'a pas pu être écrit : {0}")]
    Ecriture(String),
}

#[derive(Deserialize)]
struct Pages {
    titre: String,
    polices: Vec<Police>,
    pages: Vec<Page>,
}

#[derive(Deserialize)]
struct Police {
    famille: String,
    graisse: u16,
    italique: bool,
}

/// Dimensions en points (1/72 de pouce).
#[derive(Deserialize)]
struct Page {
    largeur: f32,
    hauteur: f32,
    traces: Vec<Trace>,
}

/// Un tracé : une lettre, puis ses valeurs. Les couleurs sont « #rrggbb ».
#[derive(Deserialize)]
#[serde(tag = "t")]
enum Trace {
    /// Échelle et déplacement, jusqu'au `Fin` correspondant.
    #[serde(rename = "m")]
    Echelle { k: f32, x: f32, y: f32 },
    /// Ne dessine que dans ce rectangle, jusqu'au `Fin` correspondant.
    #[serde(rename = "c")]
    Cadre { x: f32, y: f32, l: f32, h: f32 },
    #[serde(rename = "z")]
    Fin,
    #[serde(rename = "r")]
    Rectangle {
        x: f32,
        y: f32,
        l: f32,
        h: f32,
        c: String,
        #[serde(default = "opaque")]
        a: f32,
    },
    /// `p` : police (rang dans `polices`), `e` : taille, `y` : ligne de base.
    #[serde(rename = "x")]
    Texte {
        x: f32,
        y: f32,
        s: String,
        p: usize,
        e: f32,
        c: String,
        #[serde(default = "opaque")]
        a: f32,
    },
    /// Forme pleine : suites de points, chacune fermée.
    #[serde(rename = "f")]
    Forme {
        d: Vec<Vec<f32>>,
        c: String,
        #[serde(default = "opaque")]
        a: f32,
    },
    /// Trait. `g` : tirets, `o` : bouts ronds.
    #[serde(rename = "l")]
    Trait {
        d: Vec<Vec<f32>>,
        c: String,
        e: f32,
        #[serde(default)]
        g: Vec<f32>,
        #[serde(default)]
        o: bool,
        #[serde(default = "opaque")]
        a: f32,
    },
}

fn opaque() -> f32 {
    1.0
}

/// Le PDF des pages décrites en JSON.
pub fn ecrire(json: &[u8]) -> Result<Vec<u8>, Erreur> {
    let pages: Pages = serde_json::from_slice(json)?;
    let mut polices = Polices::default();
    let mut document = Document::new();
    document.set_metadata(
        Metadata::new()
            .title(pages.titre)
            .language("fr-FR".into())
            .creator("Calc machine".into()),
    );
    for page in &pages.pages {
        let taille = PageSettings::from_wh(page.largeur, page.hauteur)
            .ok_or_else(|| Erreur::Ecriture("page sans dimensions".into()))?;
        let mut p = document.start_page_with(taille);
        let mut surface = p.surface();
        let mut ouverts = 0;
        for trace in &page.traces {
            match trace {
                Trace::Echelle { k, x, y } => {
                    surface.push_transform(&Transform::from_row(*k, 0.0, 0.0, *k, *x, *y));
                    ouverts += 1;
                }
                Trace::Cadre { x, y, l, h } => {
                    // Un cadre vide cache tout.
                    let chemin = rectangle(*x, *y, l.max(0.001), h.max(0.001));
                    if let Some(chemin) = chemin {
                        surface.push_clip_path(&chemin, &FillRule::NonZero);
                        ouverts += 1;
                    }
                }
                Trace::Fin if ouverts > 0 => {
                    surface.pop();
                    ouverts -= 1;
                }
                Trace::Fin => {}
                trace => dessiner(&mut surface, trace, &pages.polices, &mut polices),
            }
        }
        for _ in 0..ouverts {
            surface.pop();
        }
        surface.finish();
        p.finish();
    }
    document
        .finish()
        .map_err(|e| Erreur::Ecriture(format!("{e:?}")))
}

fn rectangle(x: f32, y: f32, l: f32, h: f32) -> Option<Path> {
    let mut b = PathBuilder::new();
    b.push_rect(Rect::from_xywh(x, y, l, h)?);
    b.finish()
}

fn chemin(suites: &[Vec<f32>], ferme: bool) -> Option<Path> {
    let mut b = PathBuilder::new();
    for suite in suites {
        for (i, p) in suite.chunks_exact(2).enumerate() {
            if i == 0 {
                b.move_to(p[0], p[1]);
            } else {
                b.line_to(p[0], p[1]);
            }
        }
        if ferme {
            b.close();
        }
    }
    b.finish()
}

fn couleur(texte: &str) -> rgb::Color {
    let n = texte
        .strip_prefix('#')
        .and_then(|t| u32::from_str_radix(t, 16).ok())
        .unwrap_or(0);
    rgb::Color::new((n >> 16) as u8, (n >> 8) as u8, n as u8)
}

fn plein(c: &str, a: f32) -> Fill {
    Fill {
        paint: couleur(c).into(),
        opacity: NormalizedF32::new(a.clamp(0.0, 1.0)).unwrap_or(NormalizedF32::ONE),
        rule: FillRule::NonZero,
    }
}

fn dessiner(surface: &mut Surface, trace: &Trace, demandees: &[Police], polices: &mut Polices) {
    match trace {
        Trace::Rectangle { x, y, l, h, c, a } => {
            if let Some(chemin) = rectangle(*x, *y, *l, *h) {
                surface.set_stroke(None);
                surface.set_fill(Some(plein(c, *a)));
                surface.draw_path(&chemin);
            }
        }
        Trace::Forme { d, c, a } => {
            if let Some(chemin) = chemin(d, true) {
                surface.set_stroke(None);
                surface.set_fill(Some(plein(c, *a)));
                surface.draw_path(&chemin);
            }
        }
        Trace::Trait { d, c, e, g, o, a } => {
            if let Some(chemin) = chemin(d, false) {
                surface.set_fill(None);
                surface.set_stroke(Some(Stroke {
                    paint: couleur(c).into(),
                    width: *e,
                    line_cap: if *o { LineCap::Round } else { LineCap::Butt },
                    line_join: if *o { LineJoin::Round } else { LineJoin::Miter },
                    opacity: NormalizedF32::new(a.clamp(0.0, 1.0)).unwrap_or(NormalizedF32::ONE),
                    dash: (!g.is_empty()).then(|| StrokeDash {
                        array: g.clone(),
                        offset: 0.0,
                    }),
                    ..Default::default()
                }));
                surface.draw_path(&chemin);
                surface.set_stroke(None);
            }
        }
        Trace::Texte {
            x,
            y,
            s,
            p,
            e,
            c,
            a,
        } => {
            let Some(demande) = demandees.get(*p) else {
                return;
            };
            surface.set_stroke(None);
            surface.set_fill(Some(plein(c, *a)));
            let mut x = *x;
            for (morceau, police) in
                polices.morceaux(s, &demande.famille, demande.graisse, demande.italique)
            {
                if police.penchee {
                    // Italique imitée : la police n'en a pas, comme à l'écran.
                    surface.push_transform(&Transform::from_row(
                        1.0,
                        0.0,
                        -0.25,
                        1.0,
                        0.25 * y,
                        0.0,
                    ));
                }
                surface.draw_text(
                    Point::from_xy(x, *y),
                    police.krilla.clone(),
                    *e,
                    morceau,
                    false,
                    TextDirection::Auto,
                );
                if police.penchee {
                    surface.pop();
                }
                if morceau.len() < s.len() {
                    x += police.largeur(morceau) * e;
                }
            }
        }
        Trace::Echelle { .. } | Trace::Cadre { .. } | Trace::Fin => {}
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ecrit_un_pdf() {
        let json = r##"{"titre":"Été","polices":[{"famille":"Lexend","graisse":300,"italique":false},{"famille":"Inconnue","graisse":600,"italique":true}],
            "pages":[{"largeur":595,"hauteur":842,"traces":[
            {"t":"m","k":0.75,"x":30,"y":30},{"t":"c","x":0,"y":0,"l":200,"h":100},
            {"t":"r","x":0,"y":0,"l":90,"h":25,"c":"#ffeeaa"},
            {"t":"x","x":5,"y":18,"s":"Élodie 1 234,50 €","p":0,"e":16,"c":"#17181a"},{"t":"z"},
            {"t":"x","x":5,"y":60,"s":"漢 gras penché ☎","p":1,"e":16,"c":"#c0392b"},
            {"t":"f","d":[[0,0,10,0,10,10]],"c":"#1155cc","a":0.5},
            {"t":"l","d":[[0,50,100,50]],"c":"#000000","e":1,"g":[4,3]},{"t":"z"}]}]}"##;
        let pdf = ecrire(json.as_bytes()).unwrap();
        assert!(pdf.starts_with(b"%PDF-"));
        if let Ok(f) = std::env::var("ESSAI_PDF") {
            std::fs::write(f, pdf).unwrap();
        }
    }
}
