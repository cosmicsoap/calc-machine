//! Commandes de l'export PDF et de l'impression.

use tauri::ipc::Request;

/// Écrit en PDF les pages décrites dans le corps de la requête. En-tête :
/// chemin.
#[tauri::command(async)]
pub fn exporter_pdf(requete: Request<'_>) -> Result<(), String> {
    let pages = crate::corps(&requete)?;
    let chemin = crate::en_tete(&requete, "chemin").ok_or("Chemin du fichier absent")?;
    let pdf = cm_pdf::ecrire(pages).map_err(|e| e.to_string())?;
    std::fs::write(chemin, pdf).map_err(|e| e.to_string())
}

/// Ouvre un PDF avec le logiciel habituel de l'ordinateur.
#[tauri::command]
pub fn ouvrir_pdf(app: tauri::AppHandle, chemin: String) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;
    let fichier = std::path::Path::new(&chemin);
    let est_pdf = fichier
        .extension()
        .is_some_and(|e| e.eq_ignore_ascii_case("pdf"));
    if !est_pdf || !fichier.is_file() {
        return Err("Ce fichier n'est pas un PDF".into());
    }
    app.opener()
        .open_path(chemin, None::<&str>)
        .map_err(|e| e.to_string())
}

/// Imprime les pages décrites dans le corps de la requête. Faux là où le système
/// ne sait pas imprimer un PDF : l'interface passe alors par
/// [`imprimer_fenetre`].
#[cfg(not(target_os = "macos"))]
#[tauri::command]
pub fn imprimer() -> bool {
    false
}

/// Le PDF est imprimé par PDFKit, et non par la page web, que WebKit découpe
/// selon la zone imprimable de l'imprimante.
#[cfg(target_os = "macos")]
#[tauri::command(async)]
pub fn imprimer(page: tauri::WebviewWindow, requete: Request<'_>) -> Result<bool, String> {
    let pdf = cm_pdf::ecrire(crate::corps(&requete)?).map_err(|e| e.to_string())?;
    let (envoi, reponse) = std::sync::mpsc::channel();
    page.with_webview(move |vue| {
        // SAFETY : la fenêtre est vivante, et on est sur le fil principal.
        let fenetre = unsafe { &*vue.ns_window().cast::<objc2_app_kit::NSWindow>() };
        let _ = envoi.send(imprimer_pdf(&pdf, fenetre));
    })
    .map_err(|e| e.to_string())?;
    reponse
        .recv()
        .map_err(|e| e.to_string())?
        .ok_or_else(|| "La fenêtre d'impression n'a pas pu s'ouvrir".to_string())?;
    Ok(true)
}

/// Papier et sens de la première page, sans marges : le PDF a déjà les siennes.
/// Une copie, pour ne pas changer les réglages communs de l'application.
#[cfg(target_os = "macos")]
fn reglages(
    document: &objc2_pdf_kit::PDFDocument,
) -> Option<objc2::rc::Retained<objc2_app_kit::NSPrintInfo>> {
    use objc2_app_kit::{NSPaperOrientation, NSPrintInfo};
    use objc2_foundation::NSCopying;

    // SAFETY : appels ordinaires d'AppKit et de PDFKit.
    unsafe {
        let papier = document
            .pageAtIndex(0)?
            .boundsForBox(objc2_pdf_kit::PDFDisplayBox::MediaBox)
            .size;
        let reglages = NSPrintInfo::sharedPrintInfo().copy();
        reglages.setOrientation(if papier.width > papier.height {
            NSPaperOrientation::Landscape
        } else {
            NSPaperOrientation::Portrait
        });
        reglages.setPaperSize(papier);
        reglages.setTopMargin(0.0);
        reglages.setBottomMargin(0.0);
        reglages.setLeftMargin(0.0);
        reglages.setRightMargin(0.0);
        Some(reglages)
    }
}

/// Ouvre la fenêtre d'impression sur un PDF, sans attendre sa fermeture.
#[cfg(target_os = "macos")]
fn imprimer_pdf(pdf: &[u8], fenetre: &objc2_app_kit::NSWindow) -> Option<()> {
    use objc2::{AnyThread, MainThreadMarker};
    use objc2_foundation::NSData;
    use objc2_pdf_kit::{PDFDocument, PDFPrintScalingMode};

    let mtm = MainThreadMarker::new()?;
    // SAFETY : appels ordinaires d'AppKit et de PDFKit, sur le fil principal.
    unsafe {
        let document = PDFDocument::initWithData(PDFDocument::alloc(), &NSData::with_bytes(pdf))?;
        let impression = document.printOperationForPrintInfo_scalingMode_autoRotate(
            Some(&*reglages(&document)?),
            PDFPrintScalingMode::PageScaleDownToFit,
            true,
            mtm,
        )?;
        impression.runOperationModalForWindow_delegate_didRunSelector_contextInfo(
            fenetre,
            None,
            None,
            std::ptr::null_mut(),
        );
    }
    Some(())
}

/// Ouvre la fenêtre d'impression sur ce que montre la fenêtre.
#[tauri::command]
pub fn imprimer_fenetre(page: tauri::Webview) -> Result<(), String> {
    page.print().map_err(|e| e.to_string())
}
