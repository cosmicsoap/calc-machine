//! Encodage et découpage du texte.

use crate::Erreur;

/// Windows-1252, de 0x80 à 0x9F. Le reste est identique à Unicode.
const WINDOWS: [char; 32] = [
    '€', '\u{81}', '‚', 'ƒ', '„', '…', '†', '‡', 'ˆ', '‰', 'Š', '‹', 'Œ', '\u{8d}', 'Ž', '\u{8f}',
    '\u{90}', '‘', '’', '“', '”', '•', '–', '—', '˜', '™', 'š', '›', 'œ', '\u{9d}', 'ž', 'Ÿ',
];

/// UTF-8, UTF-16 avec sa marque, sinon l'ancien encodage de Windows.
pub fn decoder(octets: &[u8]) -> Result<String, Erreur> {
    let utf16 = |lire: fn([u8; 2]) -> u16| {
        let mots: Vec<u16> = octets[2..]
            .chunks_exact(2)
            .map(|p| lire([p[0], p[1]]))
            .collect();
        String::from_utf16_lossy(&mots)
    };
    if octets.starts_with(&[0xff, 0xfe]) {
        return Ok(utf16(u16::from_le_bytes));
    }
    if octets.starts_with(&[0xfe, 0xff]) {
        return Ok(utf16(u16::from_be_bytes));
    }
    if octets.contains(&0) {
        return Err(Erreur::PasDuTexte);
    }
    let octets = octets.strip_prefix(&[0xef, 0xbb, 0xbf]).unwrap_or(octets);
    Ok(match std::str::from_utf8(octets) {
        Ok(t) => t.to_string(),
        Err(_) => octets
            .iter()
            .map(|&o| match o {
                0x80..=0x9f => WINDOWS[usize::from(o - 0x80)],
                _ => char::from(o),
            })
            .collect(),
    })
}

/// Séparateur qui donne le plus de lignes de même longueur.
pub fn deviner_separateur(texte: &str, candidats: &[char]) -> char {
    let mut choix = (candidats[0], 0.0);
    for &s in candidats {
        let lignes = decouper(texte, s, 100);
        let longueurs: Vec<usize> = lignes.iter().map(Vec::len).filter(|&n| n > 1).collect();
        let Some(courante) = longueurs
            .iter()
            .copied()
            .max_by_key(|n| (longueurs.iter().filter(|m| *m == n).count(), *n))
        else {
            continue;
        };
        let pareilles = longueurs.iter().filter(|&&n| n == courante).count() as f64;
        let pleines = lignes
            .iter()
            .filter(|l| l.len() > 1 || !l[0].is_empty())
            .count() as f64;
        // La régularité d'abord ; le nombre de colonnes départage.
        let note = pareilles / pleines + (courante.min(50) as f64) / 1000.0;
        if note > choix.1 {
            choix = (s, note);
        }
    }
    choix.0
}

/// Découpe en lignes et en champs, au plus `limite` lignes. Un champ entre
/// guillemets peut contenir le séparateur et des retours à la ligne.
pub fn decouper(texte: &str, separateur: char, limite: usize) -> Vec<Vec<String>> {
    essayer(texte, separateur, limite, true)
        // Guillemet jamais refermé : ce n'en était pas un.
        .or_else(|| essayer(texte, separateur, limite, false))
        .unwrap_or_default()
}

fn essayer(
    texte: &str,
    separateur: char,
    limite: usize,
    guillemets: bool,
) -> Option<Vec<Vec<String>>> {
    let mut lignes = Vec::new();
    let mut ligne = Vec::new();
    let mut champ = String::new();
    let mut lettres = texte.chars().peekable();
    let mut debut = true;
    while let Some(c) = lettres.next() {
        if c == '"' && debut && guillemets {
            loop {
                match lettres.next()? {
                    '"' if lettres.peek() == Some(&'"') => {
                        lettres.next();
                        champ.push('"');
                    }
                    '"' => break,
                    // Retours à la ligne de Windows ramenés à un seul signe.
                    '\r' if lettres.peek() == Some(&'\n') => {}
                    c => champ.push(c),
                }
            }
            debut = false;
        } else if c == separateur {
            ligne.push(std::mem::take(&mut champ));
            debut = true;
        } else if c == '\n' || c == '\r' {
            if c == '\r' && lettres.peek() == Some(&'\n') {
                lettres.next();
            }
            ligne.push(std::mem::take(&mut champ));
            lignes.push(std::mem::take(&mut ligne));
            debut = true;
            if lignes.len() >= limite {
                return Some(lignes);
            }
        } else {
            champ.push(c);
            debut = false;
        }
    }
    if !champ.is_empty() || !ligne.is_empty() {
        ligne.push(champ);
        lignes.push(ligne);
    }
    Some(lignes)
}
