//! Reconnaît les nombres et les dates. Dans le doute, le texte est gardé tel
//! quel : « 01000 » est un code postal, « 3/4 » n'est pas une date.

use chrono::{NaiveDate, NaiveTime, Timelike};

pub enum Valeur {
    Texte,
    Booleen(bool),
    /// Avec son format d'affichage, si ce n'est pas le format automatique.
    Nombre(f64, Option<String>),
}

/// Ce qui se décide sur une colonne entière.
pub struct Colonne {
    mois_en_premier: bool,
    /// Contient « 01000 » : les autres nombres entiers sont aussi des codes.
    codes: bool,
}

impl Colonne {
    pub fn new(lignes: &[Vec<String>], colonne: usize) -> Self {
        let (mut jour, mut mois, mut codes) = (false, false, false);
        for texte in lignes.iter().filter_map(|l| l.get(colonne)) {
            let texte = texte.trim();
            codes |= entier(texte) && texte.len() > 1 && texte.starts_with('0');
            if let Some(([a, b, _], false)) = morceaux(date_et_heure(texte).0) {
                jour |= a > 12;
                mois |= b > 12;
            }
        }
        Colonne {
            mois_en_premier: mois && !jour,
            codes,
        }
    }
}

fn entier(t: &str) -> bool {
    !t.is_empty() && t.bytes().all(|o| o.is_ascii_digit())
}

const ESPACES: [char; 3] = [' ', '\u{a0}', '\u{202f}'];

/// Virgule ou point, d'après les nombres sans ambiguïté du fichier.
pub fn deviner_decimale(lignes: &[Vec<String>], separateur: char) -> char {
    let (mut virgules, mut points) = (0, 0);
    for champ in lignes.iter().flatten() {
        let t = champ.trim_end_matches(['€', '%', ' ', '\u{a0}', '\u{202f}']);
        if !t.ends_with(|c: char| c.is_ascii_digit())
            || t.chars()
                .any(|c| !c.is_ascii_digit() && !",.-+".contains(c) && !ESPACES.contains(&c))
        {
            continue;
        }
        let Some(i) = t.rfind([',', '.']) else {
            continue;
        };
        let signe = t.as_bytes()[i];
        // « 1.234 » peut être 1234 ; « 12.05.2026 » est une date.
        let seul = t.matches([',', '.']).count() == 1;
        let mixte = t.contains(',') && t.contains('.');
        if (seul && t.len() - i - 1 != 3) || (mixte && t.matches(signe as char).count() == 1) {
            if signe == b',' {
                virgules += 1;
            } else {
                points += 1;
            }
        }
    }
    match virgules.cmp(&points) {
        std::cmp::Ordering::Greater => ',',
        std::cmp::Ordering::Less => '.',
        std::cmp::Ordering::Equal if separateur == ',' => '.',
        std::cmp::Ordering::Equal => ',',
    }
}

pub fn lire(brut: &str, decimale: char, colonne: &Colonne) -> Valeur {
    let t = brut.trim();
    match t {
        "VRAI" | "TRUE" | "true" | "True" => return Valeur::Booleen(true),
        "FAUX" | "FALSE" | "false" | "False" => return Valeur::Booleen(false),
        _ => {}
    }
    if !t.contains(|c: char| c.is_ascii_digit()) || t.len() > 40 || (colonne.codes && entier(t)) {
        return Valeur::Texte;
    }
    nombre(t, decimale)
        .or_else(|| date(t, colonne))
        .map_or(Valeur::Texte, |(n, f)| Valeur::Nombre(n, f))
}

fn nombre(t: &str, decimale: char) -> Option<(f64, Option<String>)> {
    let (corps, unite) = match t.strip_suffix(['€', '%']) {
        Some(corps) => (corps.trim_end_matches(ESPACES), t.chars().last()),
        None => (t, None),
    };
    let (negatif, corps) = match corps.strip_prefix(['-', '\u{2212}']) {
        Some(c) => (true, c),
        None => (false, corps),
    };
    // « 1.5E-05 », mais pas la référence « 12E5 ».
    let (corps, exposant) = match corps.split_once(['E', 'e']) {
        Some((c, e)) if unite.is_none() && (c.contains(decimale) || e.starts_with(['-', '+'])) => {
            (c, e.parse::<i32>().ok()?)
        }
        Some(_) => return None,
        None => (corps, 0),
    };
    let (entier, decimales) = corps.split_once(decimale).unwrap_or((corps, ""));
    if corps.ends_with(decimale) || !decimales.bytes().all(|o| o.is_ascii_digit()) {
        return None;
    }
    // Milliers séparés par des espaces, ou par l'autre signe.
    let autre = if decimale == ',' { '.' } else { ',' };
    let groupes: Vec<&str> = entier
        .split(|c| ESPACES.contains(&c) || c == autre)
        .collect();
    if groupes
        .iter()
        .any(|g| g.is_empty() || !g.bytes().all(|o| o.is_ascii_digit()))
        || (groupes.len() > 1
            && (groupes[0].len() > 3 || groupes[1..].iter().any(|g| g.len() != 3)))
    {
        return None;
    }
    let chiffres = groupes.concat();
    // Zéro en tête : un code. Au-delà de 15 chiffres, un nombre perd les
    // derniers.
    if (chiffres.len() > 1 && chiffres.starts_with('0')) || chiffres.len() > 15 {
        return None;
    }
    let mut n: f64 = format!("{chiffres}.{decimales}0e{exposant}").parse().ok()?;
    if negatif {
        n = -n;
    }
    let zeros = match decimales.len() {
        0 => String::new(),
        d => format!(".{}", "0".repeat(d.min(10))),
    };
    let base = if groupes.len() > 1 || unite == Some('€') {
        format!("#,##0{zeros}")
    } else {
        format!("0{zeros}")
    };
    Some(match unite {
        Some('%') => (ecrire(n / 100.0).parse().ok()?, Some(format!("{base}%"))),
        Some(_) => (n, Some(format!("{base}\" €\""))),
        None if groupes.len() > 1 => (n, Some(base)),
        None => (n, None),
    })
}

/// « 31/12/2026 14:30 » : la date, puis l'heure.
fn date_et_heure(t: &str) -> (&str, Option<&str>) {
    match t.split_once([' ', 'T']) {
        Some((d, h)) => (d, Some(h.trim())),
        None => (t, None),
    }
}

/// Les trois nombres d'une date, et si l'année vient en premier.
fn morceaux(t: &str) -> Option<([u32; 3], bool)> {
    let signe = t.chars().find(|c| !c.is_ascii_digit())?;
    if !"/-.".contains(signe) {
        return None;
    }
    let parts: Vec<&str> = t.split(signe).collect();
    let [a, b, c] = parts[..] else {
        return None;
    };
    if parts
        .iter()
        .any(|p| p.is_empty() || !p.bytes().all(|o| o.is_ascii_digit()))
    {
        return None;
    }
    let annee = a.len() == 4;
    let forme = if annee {
        b.len() <= 2 && c.len() <= 2
    } else {
        // Année sur deux chiffres : seulement avec des barres, car « 1.2.10 »
        // est un numéro de version.
        a.len() <= 2 && b.len() <= 2 && (c.len() == 4 || (c.len() == 2 && signe == '/'))
    };
    let n = |p: &str| p.parse::<u32>().ok();
    forme.then_some(([n(a)?, n(b)?, n(c)?], annee))
}

fn date(t: &str, colonne: &Colonne) -> Option<(f64, Option<String>)> {
    if let Some((h, format)) = heure(t) {
        return Some((h, Some(format.into())));
    }
    let (jour, h) = date_et_heure(t);
    let ([a, b, c], annee_en_premier) = morceaux(jour)?;
    let (annee, mois, jour) = if annee_en_premier {
        (a, b, c)
    } else if colonne.mois_en_premier {
        (c, a, b)
    } else {
        (c, b, a)
    };
    let annee = match annee {
        0..=49 => annee + 2000,
        50..=99 => annee + 1900,
        // Avant 1900, Excel ne connaît pas de dates.
        100..=1899 => return None,
        _ => annee,
    };
    let date = NaiveDate::from_ymd_opt(annee as i32, mois, jour)?;
    let jours = (date - NaiveDate::from_ymd_opt(1899, 12, 30)?).num_days() as f64;
    Some(match h {
        None => (jours, Some("dd/mm/yyyy".into())),
        Some(h) => {
            let (h, format) = heure(h)?;
            (jours + h, Some(format!("dd/mm/yyyy {format}")))
        }
    })
}

fn heure(t: &str) -> Option<(f64, &'static str)> {
    let (h, format) = if let Ok(h) = NaiveTime::parse_from_str(t, "%H:%M") {
        (h, "hh:mm")
    } else {
        (
            NaiveTime::parse_from_str(t, "%H:%M:%S%.f").ok()?,
            "hh:mm:ss",
        )
    };
    Some((f64::from(h.num_seconds_from_midnight()) / 86_400.0, format))
}

/// Nombre à 15 chiffres significatifs, comme Excel : 0,1 + 0,2 donne « 0.3 ».
pub fn ecrire(n: f64) -> String {
    let arrondi: f64 = format!("{n:.14e}").parse().unwrap_or(n);
    if arrondi != 0.0 && !(1e-7..1e21).contains(&arrondi.abs()) {
        return format!("{arrondi:E}");
    }
    arrondi.to_string()
}
