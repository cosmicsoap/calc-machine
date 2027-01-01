//! Mesure de la fenêtre, pour placer les fichiers glissés.

/// Hauteur de la barre de titre qui recouvre le haut de la page, sur Mac.
///
/// Tauri y étend la page sous la barre, et compte la position d'un fichier
/// glissé depuis le haut de la fenêtre. WebKit, lui, place la page sous la
/// barre. À retirer quand wry fera la soustraction (wry#1995).
#[cfg(target_os = "macos")]
#[tauri::command(async)]
pub fn barre_de_titre(page: tauri::WebviewWindow) -> Result<f64, String> {
    use objc2_app_kit::{NSView, NSWindow};

    let (envoi, reponse) = std::sync::mpsc::channel();
    page.with_webview(move |vue| {
        // SAFETY : deux objets vivants de la fenêtre, lus sur le fil principal.
        let hauteur = unsafe {
            let fenetre = &*vue.ns_window().cast::<NSWindow>();
            let vue = &*vue.inner().cast::<NSView>();
            vue.frame().size.height - fenetre.contentLayoutRect().size.height
        };
        let _ = envoi.send(hauteur.max(0.0));
    })
    .map_err(|e| e.to_string())?;
    reponse.recv().map_err(|e| e.to_string())
}

#[cfg(not(target_os = "macos"))]
#[tauri::command]
pub fn barre_de_titre() -> f64 {
    0.0
}
