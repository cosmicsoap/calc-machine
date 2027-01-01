//! Application Tauri : commandes appelées par l'interface.
//!
//! Le classeur circule en binaire (forme du moteur IronCalc), sans passer par
//! JSON : corps brut de la requête à l'enregistrement, réponse brute à
//! l'ouverture.

mod brouillons;
mod csv;
mod fenetre;
mod pdf;
mod pieces;
mod sauvegardes;

use std::path::Path;

use serde::Serialize;
use tauri::ipc::{InvokeBody, Request, Response};
use tauri::Emitter;

/// En-tête de la réponse d'ouverture.
#[derive(Serialize)]
struct Ouverture {
    /// Vrai pour un fichier Excel ou CSV : l'interface en fait une copie .calc.
    importe: bool,
    /// Ce qui n'est pas repris du fichier d'origine.
    pertes: Vec<String>,
}

fn est_excel(chemin: &Path) -> bool {
    chemin
        .extension()
        .is_some_and(|e| e.eq_ignore_ascii_case("xlsx") || e.eq_ignore_ascii_case("xlsm"))
}

/// Ouvre un .calc, un fichier Excel ou CSV. Réponse : longueur de l'en-tête JSON
/// (4 octets, petit-boutiste), en-tête, puis classeur.
#[tauri::command(async)]
fn ouvrir(
    app: tauri::AppHandle,
    chemin: String,
    fuseau: String,
    csv: Option<csv::Choix>,
) -> Result<Response, String> {
    let fichier = Path::new(&chemin);
    let (entete, octets) = if est_excel(fichier) {
        let contenu = std::fs::read(fichier).map_err(|e| e.to_string())?;
        let nom = fichier.file_stem().unwrap_or_default().to_string_lossy();
        let import = cm_io_xlsx::importer(&contenu, &nom, &fuseau).map_err(|e| e.to_string())?;
        (
            Ouverture {
                importe: true,
                pertes: import.pertes,
            },
            import.octets,
        )
    } else if let Some(choix) = csv {
        let import = csv::importer(fichier, &fuseau, &choix)?;
        (
            Ouverture {
                importe: true,
                pertes: import.pertes,
            },
            import.octets,
        )
    } else {
        let octets = cm_fichier::lire(fichier).map_err(|e| e.to_string())?;
        cm_fichier::pieces::extraire(fichier, &pieces::magasin(&app)?)
            .map_err(|e| e.to_string())?;
        (
            Ouverture {
                importe: false,
                pertes: Vec::new(),
            },
            octets,
        )
    };
    let entete = serde_json::to_vec(&entete).map_err(|e| e.to_string())?;
    let mut reponse = (entete.len() as u32).to_le_bytes().to_vec();
    reponse.extend(entete);
    reponse.extend(octets);
    Ok(Response::new(reponse))
}

/// Texte d'un en-tête de la requête, encodé comme une adresse web.
fn en_tete(requete: &Request<'_>, nom: &str) -> Option<String> {
    requete
        .headers()
        .get(nom)
        .and_then(|v| v.to_str().ok())
        .and_then(decoder)
}

fn corps<'a>(requete: &'a Request<'_>) -> Result<&'a [u8], String> {
    match requete.body() {
        InvokeBody::Raw(octets) => Ok(octets),
        InvokeBody::Json(_) => Err("Classeur absent de la demande".into()),
    }
}

/// Enregistre le classeur du corps de la requête. L'extension du chemin
/// (en-tête « chemin ») décide du format. Avec l'en-tête « sauvegardes »
/// (dossier, vide pour celui par défaut), garde aussi la copie du jour ; si
/// elle échoue, l'enregistrement est fait et le problème est renvoyé.
#[tauri::command(async)]
fn enregistrer(app: tauri::AppHandle, requete: Request<'_>) -> Result<Option<String>, String> {
    let octets = corps(&requete)?;
    let chemin = en_tete(&requete, "chemin").ok_or("Chemin du fichier absent")?;
    let chemin = Path::new(&chemin);
    if est_excel(chemin) {
        let excel = cm_io_xlsx::exporter(octets).map_err(|e| e.to_string())?;
        std::fs::write(chemin, excel).map_err(|e| e.to_string())?;
        return Ok(None);
    }
    let magasin = pieces::magasin(&app)?;
    let ecrire =
        || cm_fichier::enregistrer_avec(chemin, octets, Some(&magasin)).map_err(|e| e.to_string());
    let Some(dossier) = en_tete(&requete, "sauvegardes") else {
        ecrire()?;
        return Ok(None);
    };
    let racine = sauvegardes::racine(&app, &dossier);
    let copier = |quand: fn(&Path, &Path) -> Result<(), cm_fichier::Erreur>| {
        let racine = racine.as_ref().map_err(Clone::clone)?;
        quand(racine, chemin).map_err(|e| e.to_string())
    };
    let avant = copier(cm_fichier::sauvegardes::avant);
    ecrire()?;
    let apres = copier(cm_fichier::sauvegardes::apres);
    Ok(avant.and(apres).err())
}

/// Page du projet, seule adresse que l'interface peut ouvrir.
const PROJET: &str = "https://github.com/cosmicsoap/calc-machine";

/// Ouvre une page du projet dans le navigateur.
#[tauri::command]
fn ouvrir_lien(app: tauri::AppHandle, adresse: String) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;
    let du_projet = adresse
        .strip_prefix(PROJET)
        .is_some_and(|suite| suite.is_empty() || suite.starts_with('/'));
    if !du_projet {
        return Err("Adresse refusée".into());
    }
    app.opener()
        .open_url(adresse, None::<&str>)
        .map_err(|e| e.to_string())
}

/// Ouvre l'adresse d'un lien écrit dans un classeur. Un classeur reçu de
/// quelqu'un ne doit pas pouvoir lancer un programme ou ouvrir un fichier.
#[tauri::command]
fn ouvrir_adresse(app: tauri::AppHandle, adresse: String) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;
    if !adresse_sure(&adresse) {
        return Err("Seuls les sites, les adresses de courriel et les numéros de téléphone s'ouvrent depuis une cellule.".into());
    }
    app.opener()
        .open_url(adresse, None::<&str>)
        .map_err(|e| e.to_string())
}

fn adresse_sure(adresse: &str) -> bool {
    adresse
        .parse::<tauri::Url>()
        .is_ok_and(|a| matches!(a.scheme(), "http" | "https" | "mailto" | "tel"))
}

/// Système et processeur, pour signaler un problème.
#[tauri::command]
fn systeme() -> String {
    format!("{} ({})", std::env::consts::OS, std::env::consts::ARCH)
}

/// Décode un texte produit par encodeURIComponent.
fn decoder(texte: &str) -> Option<String> {
    let mut octets = Vec::with_capacity(texte.len());
    let mut reste = texte.bytes();
    while let Some(o) = reste.next() {
        if o == b'%' {
            let paire = [reste.next()?, reste.next()?];
            octets.push(u8::from_str_radix(std::str::from_utf8(&paire).ok()?, 16).ok()?);
        } else {
            octets.push(o);
        }
    }
    String::from_utf8(octets).ok()
}

/// Menu du Mac, en français. Annuler, Tout sélectionner, Fermer et Quitter sont
/// envoyés à l'interface (événement « menu ») : ceux du système agiraient sur le
/// champ caché de la grille, ou fermeraient la fenêtre sans rien enregistrer.
fn menu_mac(app: &tauri::AppHandle) -> tauri::Result<tauri::menu::Menu<tauri::Wry>> {
    use tauri::menu::{Menu, MenuItem, PredefinedMenuItem as Systeme, Submenu};
    let sep = || Systeme::separator(app);
    let action =
        |id: &str, nom: &str, touche: Option<&str>| MenuItem::with_id(app, id, nom, true, touche);
    Menu::with_items(
        app,
        &[
            &Submenu::with_items(
                app,
                "Calc machine",
                true,
                &[
                    &action("a_propos", "À propos de Calc machine", None)?,
                    &sep()?,
                    &Systeme::services(app, Some("Services"))?,
                    &sep()?,
                    &Systeme::hide(app, Some("Masquer Calc machine"))?,
                    &Systeme::hide_others(app, Some("Masquer les autres"))?,
                    &sep()?,
                    &action("quitter", "Quitter Calc machine", Some("Cmd+Q"))?,
                ],
            )?,
            &Submenu::with_items(
                app,
                "Fichier",
                true,
                &[&action("fermer", "Fermer le classeur", Some("Cmd+W"))?],
            )?,
            &Submenu::with_items(
                app,
                "Édition",
                true,
                &[
                    &action("annuler", "Annuler", Some("Cmd+Z"))?,
                    &action("retablir", "Rétablir", Some("Cmd+Shift+Z"))?,
                    &sep()?,
                    &Systeme::cut(app, Some("Couper"))?,
                    &Systeme::copy(app, Some("Copier"))?,
                    &Systeme::paste(app, Some("Coller"))?,
                    &action("tout", "Tout sélectionner", Some("Cmd+A"))?,
                ],
            )?,
            &Submenu::with_items(
                app,
                "Présentation",
                true,
                &[&Systeme::fullscreen(app, Some("Plein écran"))?],
            )?,
            &Submenu::with_items(
                app,
                "Fenêtre",
                true,
                &[
                    &Systeme::minimize(app, Some("Placer dans le Dock"))?,
                    &Systeme::maximize(app, Some("Réduire/agrandir"))?,
                ],
            )?,
        ],
    )
}

/// La fenêtre n'affiche que l'application : un fichier ou un site ouvert à sa
/// place la rendrait inutilisable.
fn est_l_application(adresse: &tauri::Url) -> bool {
    match adresse.scheme() {
        "http" | "https" => matches!(adresse.host_str(), Some("tauri.localhost" | "localhost")),
        "file" => false,
        _ => true,
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(
            tauri::plugin::Builder::<_, ()>::new("garde")
                .on_navigation(|_, adresse| est_l_application(adresse))
                .build(),
        )
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .on_menu_event(|app, evenement| {
            let _ = app.emit("menu", evenement.id().as_ref());
        })
        .setup(|app| {
            if cfg!(target_os = "macos") {
                // Sans lui, celui de Tauri reste : l'application démarre quand même.
                let _ = menu_mac(app.handle()).and_then(|menu| app.set_menu(menu));
            }
            #[cfg(target_os = "macos")]
            {
                // Provisoire : compare la mesure avec un vrai clic dans la page.
                let page = tauri::Manager::get_webview_window(app, "main").unwrap();
                std::thread::spawn(move || {
                    let dormir = |s| std::thread::sleep(std::time::Duration::from_secs(s));
                    dormir(8);
                    let barre = fenetre::barre_de_titre(page.clone());
                    println!("barre_de_titre {barre:?} dehors {:?} dedans {:?} echelle {:?}", page.outer_size(), page.inner_size(), page.scale_factor());
                    let _ = page.eval("document.title='x';fetch('http://127.0.0.1:9/').catch(()=>0);window.__TAURI_INTERNALS__.invoke('plugin:window|set_title',{value:JSON.stringify([innerHeight,outerHeight,document.querySelector('.menubar').getBoundingClientRect().top])})");
                    dormir(2);
                    println!("page {:?}", page.title());
                    std::process::exit(0);
                });
            }
            if let Ok(magasin) = pieces::magasin(app.handle()) {
                cm_fichier::pieces::nettoyer(&magasin);
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            ouvrir,
            enregistrer,
            ouvrir_lien,
            ouvrir_adresse,
            systeme,
            fenetre::barre_de_titre,
            brouillons::nouveau_brouillon,
            brouillons::retirer_brouillon,
            brouillons::fichier_present,
            csv::apercu_csv,
            csv::exporter_csv,
            pdf::exporter_pdf,
            pdf::ouvrir_pdf,
            pieces::joindre,
            pieces::ouvrir_piece,
            pieces::copier_piece,
            sauvegardes::dossier_sauvegardes,
            sauvegardes::lister_sauvegardes,
            sauvegardes::montrer_sauvegardes,
            sauvegardes::nommer_version,
            sauvegardes::oublier_version,
        ])
        .run(tauri::generate_context!())
        .expect("Calc machine n'a pas pu démarrer");
}

#[cfg(test)]
mod tests {
    use super::{adresse_sure, decoder, est_l_application};

    #[test]
    fn seules_les_adresses_sures_s_ouvrent() {
        assert!(adresse_sure("https://exemple.fr/offre?id=1"));
        assert!(adresse_sure("mailto:moi@exemple.fr"));
        assert!(!adresse_sure("file:///Applications/Calculette.app"));
        assert!(!adresse_sure("smb://serveur/partage"));
        assert!(!adresse_sure("/etc/passwd"));
    }

    #[test]
    fn la_fenetre_garde_l_application() {
        let garde = |adresse: &str| est_l_application(&adresse.parse().unwrap());
        assert!(garde("tauri://localhost/"));
        assert!(garde("http://tauri.localhost/"));
        assert!(garde("about:blank"));
        assert!(!garde("file:///Users/moi/contrat.pdf"));
        assert!(!garde("https://example.com/"));
    }

    #[test]
    fn decode_les_chemins() {
        assert_eq!(
            decoder("%2FUsers%2Fmoi%2FBudget%20%C3%A9t%C3%A9.calc").as_deref(),
            Some("/Users/moi/Budget été.calc")
        );
        assert_eq!(decoder("%2"), None);
    }
}
