//! Choix des polices : Lexend est dans l'application, les autres sont celles de
//! l'ordinateur. Un signe absent d'une police est pris dans une autre.

use std::cell::RefCell;
use std::collections::HashMap;
use std::rc::Rc;
use std::sync::Arc;

use fontdb::{Database, Family, Query, Style, Weight, ID};
use krilla::text::{Font, Tag};
use ttf_parser::Face;

const LEXEND: &[u8] = include_bytes!("../../../app/public/polices/Lexend.ttf");

/// Polices proches de celles de l'interface, quand celle demandée manque.
const PROCHES: [&str; 6] = [
    "Helvetica Neue",
    "Segoe UI",
    "Arial",
    "Liberation Sans",
    "DejaVu Sans",
    "Helvetica",
];

pub struct PoliceLue {
    pub krilla: Font,
    /// À pencher pour imiter l'italique.
    pub penchee: bool,
    donnees: Arc<Vec<u8>>,
    rang: u32,
    graisse: u16,
    /// Signes déjà cherchés dans la police.
    connus: RefCell<HashMap<char, bool>>,
}

impl PoliceLue {
    fn new(donnees: Arc<Vec<u8>>, rang: u32, graisse: u16, penchee: bool) -> Option<Self> {
        let face = Face::parse(&donnees, rang).ok()?;
        let krilla = if face.is_variable() {
            let axe = (Tag::new(b"wght"), f32::from(graisse));
            Font::new_variable(donnees.clone().into(), rang, &[axe])
        } else {
            Font::new(donnees.clone().into(), rang)
        }?;
        Some(PoliceLue {
            krilla,
            penchee,
            donnees,
            rang,
            graisse,
            connus: RefCell::default(),
        })
    }

    fn face(&self) -> Option<Face<'_>> {
        let mut face = Face::parse(&self.donnees, self.rang).ok()?;
        face.set_variation(
            ttf_parser::Tag::from_bytes(b"wght"),
            f32::from(self.graisse),
        );
        Some(face)
    }

    /// Largeur d'un texte, pour une taille de 1.
    pub fn largeur(&self, texte: &str) -> f32 {
        let Some(face) = self.face() else {
            return 0.0;
        };
        let total: f32 = texte
            .chars()
            .filter_map(|c| face.glyph_hor_advance(face.glyph_index(c)?))
            .map(f32::from)
            .sum();
        total / f32::from(face.units_per_em())
    }
}

type Cle = (String, u16, bool);

#[derive(Default)]
pub struct Polices {
    systeme: Option<Database>,
    lues: HashMap<Cle, Rc<PoliceLue>>,
    /// Police qui contient ce signe, pour une police demandée.
    signes: HashMap<(Cle, char), Rc<PoliceLue>>,
}

impl Polices {
    /// Les polices de l'ordinateur, cherchées seulement si on en a besoin.
    fn systeme(&mut self) -> &Database {
        self.systeme.get_or_insert_with(|| {
            let mut base = Database::new();
            base.load_system_fonts();
            base
        })
    }

    fn charger(&mut self, id: ID, graisse: u16, italique: bool) -> Option<PoliceLue> {
        let base = self.systeme();
        let droite = base.face(id)?.style == Style::Normal;
        let (donnees, rang) = base.with_face_data(id, |d, rang| (Arc::new(d.to_vec()), rang))?;
        PoliceLue::new(donnees, rang, graisse, italique && droite)
    }

    fn police(&mut self, (famille, graisse, italique): &Cle) -> Rc<PoliceLue> {
        let cle = (famille.clone(), *graisse, *italique);
        if let Some(p) = self.lues.get(&cle) {
            return p.clone();
        }
        let mut lue = None;
        if famille != "Lexend" {
            let mut familles = vec![Family::Name(famille)];
            familles.extend(PROCHES.map(Family::Name));
            let id = self.systeme().query(&Query {
                families: &familles,
                weight: Weight(*graisse),
                style: if *italique {
                    Style::Italic
                } else {
                    Style::Normal
                },
                ..Query::default()
            });
            lue = id.and_then(|id| self.charger(id, *graisse, *italique));
        }
        let lue = lue.unwrap_or_else(|| {
            PoliceLue::new(Arc::new(LEXEND.to_vec()), 0, *graisse, *italique)
                .expect("Lexend est dans l'application")
        });
        let lue = Rc::new(lue);
        self.lues.insert(cle, lue.clone());
        lue
    }

    /// Police de l'ordinateur qui contient ce signe.
    fn autre(&mut self, c: char, cle: &Cle) -> Option<Rc<PoliceLue>> {
        if let Some(p) = self.signes.get(&(cle.clone(), c)) {
            return Some(p.clone());
        }
        // Une police déjà prise pour un signe voisin évite de tout relire.
        let deja = self
            .signes
            .iter()
            .find(|((k, _), p)| k == cle && contient(p, c))
            .map(|(_, p)| p.clone());
        let trouvee = deja.or_else(|| {
            let base = self.systeme();
            let ids: Vec<ID> = base
                .faces()
                .filter(|f| f.style == Style::Normal && (f.weight.0 >= 600) == (cle.1 >= 600))
                .chain(base.faces())
                .map(|f| f.id)
                .collect();
            ids.into_iter().find_map(|id| {
                let present = self.systeme().with_face_data(id, |d, rang| {
                    // Les polices d'images (émojis) ne se dessinent pas toutes.
                    Face::parse(d, rang).is_ok_and(|f| f.glyph_index(c).is_some())
                });
                if present != Some(true) {
                    return None;
                }
                self.charger(id, cle.1, false).map(Rc::new)
            })
        })?;
        self.signes.insert((cle.clone(), c), trouvee.clone());
        Some(trouvee)
    }

    /// Découpe un texte selon les polices qui en contiennent les signes.
    pub fn morceaux<'a>(
        &mut self,
        texte: &'a str,
        famille: &str,
        graisse: u16,
        italique: bool,
    ) -> Vec<(&'a str, Rc<PoliceLue>)> {
        let cle = (famille.to_string(), graisse, italique);
        let base = self.police(&cle);
        let mut morceaux: Vec<(usize, Rc<PoliceLue>)> = Vec::new();
        for (i, c) in texte.char_indices() {
            let police = if c.is_whitespace() || c.is_control() || contient(&base, c) {
                base.clone()
            } else {
                self.autre(c, &cle).unwrap_or_else(|| base.clone())
            };
            if !morceaux.last().is_some_and(|(_, p)| Rc::ptr_eq(p, &police)) {
                morceaux.push((i, police));
            }
        }
        let fins: Vec<usize> = morceaux
            .iter()
            .skip(1)
            .map(|m| m.0)
            .chain([texte.len()])
            .collect();
        morceaux
            .into_iter()
            .zip(fins)
            .map(|((debut, police), fin)| (&texte[debut..fin], police))
            .collect()
    }
}

fn contient(p: &PoliceLue, c: char) -> bool {
    *p.connus
        .borrow_mut()
        .entry(c)
        .or_insert_with(|| p.face().is_some_and(|f| f.glyph_index(c).is_some()))
}
