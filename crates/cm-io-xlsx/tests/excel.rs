//! « complet.xlsx » contient des valeurs, une mise en forme conditionnelle, un
//! commentaire, une liste déroulante, un graphique et un tableau structuré.

use ironcalc_base::{DefinedNameEntry, Model};

const COMPLET: &[u8] = include_bytes!("fichiers/complet.xlsx");

#[test]
fn annonce_les_pertes() {
    let import = cm_io_xlsx::importer(COMPLET, "complet", "UTC").unwrap();
    let liste = import.pertes.join(" ; ");
    assert!(liste.contains("1 tableau structuré"), "{liste}");
    assert!(!liste.contains("commentaire"), "{liste}");
    let notes = regles(&import.octets, 0);
    assert!(notes.iter().any(|r| r.1.contains("\"cm.note\"")), "{notes:?}");
    assert!(!liste.contains("graphique"), "{liste}");
}

#[test]
fn garde_les_valeurs_et_les_formules() {
    let import = cm_io_xlsx::importer(COMPLET, "complet", "UTC").unwrap();
    let mut m = Model::from_bytes(&import.octets, "fr").unwrap();
    assert_eq!(m.get_formatted_cell_value(0, 2, 1).unwrap(), "Lyon");
    m.set_user_input(0, 5, 2, "=SOMME(B2:B3)".into()).unwrap();
    m.evaluate();
    let excel = cm_io_xlsx::exporter(&m.to_bytes()).unwrap();
    let relu = cm_io_xlsx::importer(&excel, "relu", "UTC").unwrap();
    let m = Model::from_bytes(&relu.octets, "fr").unwrap();
    assert_eq!(m.get_formatted_cell_value(0, 5, 2).unwrap(), "8");
    assert!(relu.pertes.is_empty(), "{:?}", relu.pertes);
}

/// Principe des futures tables : une feuille masquée par table et un nom par
/// colonne, utilisable dans les formules des feuilles.
#[test]
fn une_feuille_lit_une_table() {
    let mut m = Model::new_empty("t", "fr", "UTC", "fr").unwrap();
    m.add_sheet("Factures").unwrap();
    m.set_user_input(1, 2, 1, "10".into()).unwrap();
    m.set_user_input(1, 3, 1, "20".into()).unwrap();
    m.new_defined_name(DefinedNameEntry {
        name: "Factures.Montant".into(),
        formula: "Factures!$A$2:$A$1000".into(),
        ..Default::default()
    })
    .unwrap();
    m.set_user_input(0, 1, 1, "=SOMME(Factures.Montant)".into())
        .unwrap();
    m.evaluate();
    assert_eq!(m.get_formatted_cell_value(0, 1, 1).unwrap(), "30");
}

#[test]
fn refuse_un_fichier_quelconque() {
    assert!(cm_io_xlsx::importer(b"bonjour", "x", "UTC").is_err());
}

const LISTES: &[u8] = include_bytes!("fichiers/listes.xlsx");

fn regles(octets: &[u8], feuille: u32) -> Vec<(String, String)> {
    let m = Model::from_bytes(octets, "fr").unwrap();
    let mut liste: Vec<_> = m
        .get_conditional_formatting_list(feuille)
        .unwrap()
        .into_iter()
        .filter_map(|r| match r.cf_rule {
            ironcalc_base::cf_types::CfRule::Formula { formula, .. } => Some((r.range, formula)),
            _ => None,
        })
        .collect();
    liste.sort();
    liste
}

/// Une plage d'une autre feuille, des valeurs écrites, un nom défini, une source
/// calculée (non reprise) et une règle sur des nombres (non reprise).
#[test]
fn reprend_les_listes_deroulantes() {
    let import = cm_io_xlsx::importer(LISTES, "listes", "UTC").unwrap();
    let pertes = import.pertes.join(" ; ");
    assert!(pertes.contains("1 liste déroulante dont"), "{pertes}");
    assert!(!pertes.contains("règles de saisie"), "{pertes}");
    let suivi = regles(&import.octets, 0);
    assert_eq!(suivi.len(), 4, "{suivi:?}");
    // La colonne entière est réduite aux lignes utiles.
    assert_eq!(suivi[0].0, "B2:B5007");
    assert!(suivi[0].1.contains("\"cm.liste\";1;1"), "{suivi:?}");
    assert_eq!(suivi[1].0, "C2:C9 E2:E9");
    assert!(suivi[1].1.contains("\"cm.liste\";0;0;\"oui\";\"non\""), "{suivi:?}");
    assert_eq!(regles(&import.octets, 1).len(), 2);

    // Aller-retour : redevenues des validations Excel, puis relues.
    let excel = cm_io_xlsx::exporter(&import.octets).unwrap();
    let relu = cm_io_xlsx::importer(&excel, "relu", "UTC").unwrap();
    assert!(relu.pertes.is_empty(), "{:?}", relu.pertes);
    assert_eq!(regles(&relu.octets, 0), suivi);
    assert_eq!(regles(&relu.octets, 1), regles(&import.octets, 1));
}

#[test]
fn exporte_les_listes_longues_ou_avec_virgules() {
    let mut m = Model::new_empty("t", "fr", "UTC", "fr").unwrap();
    m.add_conditional_formatting(
        0,
        "A1:A3",
        ironcalc_base::cf_types::CfRuleInput::Formula {
            formula: "=ET(FAUX;\"cm.liste\";1;0;\"a, b\";\"<c> \"\"d\"\"\")".into(),
            format: Default::default(),
            stop_if_true: false,
        },
    )
    .unwrap();
    let excel = cm_io_xlsx::exporter(&m.to_bytes()).unwrap();
    let relu = cm_io_xlsx::importer(&excel, "relu", "UTC").unwrap();
    let m = Model::from_bytes(&relu.octets, "fr").unwrap();
    assert_eq!(m.get_formatted_cell_value(1, 1, 1).unwrap(), "a, b");
    assert_eq!(m.get_formatted_cell_value(1, 2, 1).unwrap(), "<c> \"d\"");
    assert_eq!(regles(&relu.octets, 1)[0].0, "A1:A2");
}

/// Les réglages d'une table ou d'un tableau de bord restent dans la copie d'un
/// classeur `.calc`, pas dans un export.
#[test]
fn garde_les_tables_dans_la_copie() {
    let mut m = Model::new_empty("t", "fr", "UTC", "fr").unwrap();
    let texte = "{\"\"nom\"\":\"\"é\"\"}".repeat(20);
    for (plage, suite) in [
        ("A1", format!("\"cm.table\";\"{texte}\"")),
        ("A1", format!("\"cm.bord\";\"{texte}\"")),
        ("B2:C9", "\"cm.donnees\";7".into()),
    ] {
        m.add_conditional_formatting(
            0,
            plage,
            ironcalc_base::cf_types::CfRuleInput::Formula {
                formula: format!("=ET(FAUX;{suite})"),
                format: Default::default(),
                stop_if_true: false,
            },
        )
        .unwrap();
    }
    let relire = |excel: Vec<u8>| cm_io_xlsx::importer(&excel, "relu", "UTC").unwrap().octets;
    let copie = relire(cm_io_xlsx::exporter_copie(&m.to_bytes()).unwrap().octets);
    assert!(regles(&copie, 0)[0].1.contains(&texte));
    assert_eq!(regles(&copie, 0).len(), 3);
    assert_eq!(regles(&copie, 0), regles(&m.to_bytes(), 0));
    let export = relire(cm_io_xlsx::exporter(&m.to_bytes()).unwrap());
    assert!(regles(&export, 0).is_empty());
}

/// La police la plus employée devient Lexend, celle du titre reste.
#[test]
fn met_la_police_de_base() {
    let import = cm_io_xlsx::importer(LISTES, "listes", "UTC").unwrap();
    let m = Model::from_bytes(&import.octets, "fr").unwrap();
    let police = |l, c| m.get_style_for_cell(0, l, c).unwrap().font.name;
    assert_eq!(police(3, 1), "Lexend");
    assert_eq!(police(50, 9), "Lexend");
    assert_eq!(police(1, 1), "Georgia");
}

/// Un filtre par valeurs est repris et gardé à l'export ; un filtre par période,
/// que le moteur ne connaît pas, est annoncé.
#[test]
fn reprend_les_filtres() {
    let fichier = include_bytes!("fichiers/filtres.xlsx");
    let import = cm_io_xlsx::importer(fichier, "filtres", "UTC").unwrap();
    assert!(import.pertes.join(";").contains("filtre par période"));
    let excel = cm_io_xlsx::exporter(&import.octets).unwrap();
    let relu = cm_io_xlsx::importer(&excel, "relu", "UTC").unwrap();
    assert!(relu.pertes.is_empty(), "{:?}", relu.pertes);
    for octets in [import.octets, relu.octets] {
        let m = Model::from_bytes(&octets, "fr").unwrap();
        let filtre = m.get_auto_filter(0).unwrap().unwrap();
        assert_eq!((filtre.range.as_str(), filtre.columns.len()), ("A1:C4", 1));
        assert!(m.is_row_hidden(0, 3).unwrap());
        assert!(m.get_auto_filter(1).unwrap().unwrap().columns.is_empty());
        assert!(m.is_row_hidden(1, 3).unwrap());
    }
}

const GRAPHIQUES: &[u8] = include_bytes!("fichiers/graphiques.xlsx");

/// Six graphiques simples sont repris ; un radar et un graphique à deux types,
/// non. Un aller-retour ne change rien.
#[test]
fn reprend_et_exporte_les_graphiques() {
    let import = cm_io_xlsx::importer(GRAPHIQUES, "g", "UTC").unwrap();
    assert!(
        import.pertes.join(";").contains("2 graphiques"),
        "{:?}",
        import.pertes
    );
    let donnees: Vec<String> = regles(&import.octets, 0)
        .into_iter()
        .map(|(plage, _)| plage)
        .collect();
    for attendu in ["A1:C5", "A1:A5 D1:D5", "A1:B5 D1:D5", "A1:D3", "A1:B5", "B1:C5"] {
        assert!(donnees.iter().any(|p| p == attendu), "{attendu} : {donnees:?}");
    }
    let graphiques = regles(&import.octets, 1);
    let contient = |t: &str| graphiques.iter().any(|(_, f)| f.replace(';', ",").contains(t));
    for attendu in [
        ",3,\"colonnes\",\"Ventes & <coûts>\"",
        ",3,\"barres\",\"\"",
        ",3,\"empilees\",\"Empilé \"\"x\"\"\"",
        ",7,\"courbes\",\"Par ligne\"",
        ",3,\"secteurs\",\"Parts\"",
        ",3,\"points\",\"\"",
    ] {
        assert!(contient(attendu), "{attendu} : {graphiques:?}");
    }

    let excel = cm_io_xlsx::exporter(&import.octets).unwrap();
    if let Ok(chemin) = std::env::var("CM_EXPORT") {
        std::fs::write(chemin, &excel).unwrap();
    }
    let relu = cm_io_xlsx::importer(&excel, "relu", "UTC").unwrap();
    assert!(relu.pertes.is_empty(), "{:?}", relu.pertes);
    for feuille in [0, 1] {
        assert_eq!(regles(&relu.octets, feuille), regles(&import.octets, feuille));
    }
}

/// Liens écrits puis relus dans un fichier Excel.
#[test]
fn garde_les_liens() {
    use ironcalc_base::types::Link;
    let mut m = Model::new_empty("t", "fr", "UTC", "fr").unwrap();
    m.set_user_input(0, 1, 1, "https://exemple.fr/offre".into())
        .unwrap();
    m.set_user_input(0, 2, 1, "voir".into()).unwrap();
    let lien = Link::External {
        target: "https://exemple.org".into(),
        tooltip: None,
    };
    m.set_cell_link(0, 2, 1, lien).unwrap();
    let excel = cm_io_xlsx::exporter(&m.to_bytes()).unwrap();
    let relu = cm_io_xlsx::importer(&excel, "relu", "UTC").unwrap();
    let m = Model::from_bytes(&relu.octets, "fr").unwrap();
    let liens = format!("{:?}", m.get_links(0).unwrap());
    assert!(liens.contains("https://exemple.fr/offre"), "{liens}");
    assert!(liens.contains("https://exemple.org"), "{liens}");
}

#[test]
fn garde_les_couleurs_automatiques() {
    use ironcalc_base::cf_types::{CfRule, CfRuleInput};
    use ironcalc_base::types::Dxf;
    let mut m = Model::new_empty("t", "fr", "UTC", "fr").unwrap();
    let formule = "=ET(ESTNUM($B2);$B2>=AUJOURDHUI();$B2<=AUJOURDHUI()+7)";
    m.add_conditional_formatting(
        0,
        "A2:D90",
        CfRuleInput::Formula {
            formula: formule.into(),
            format: Dxf::default(),
            stop_if_true: false,
        },
    )
    .unwrap();
    let excel = cm_io_xlsx::exporter(&m.to_bytes()).unwrap();
    let mut archive = zip::ZipArchive::new(std::io::Cursor::new(&excel)).unwrap();
    let mut xml = String::new();
    std::io::Read::read_to_string(
        &mut archive.by_name("xl/worksheets/sheet1.xml").unwrap(),
        &mut xml,
    )
    .unwrap();
    // Excel attend les noms anglais des fonctions.
    assert!(xml.contains("AND(ISNUMBER($B2),"), "{xml}");
    let relu = cm_io_xlsx::importer(&excel, "relu", "UTC").unwrap();
    let m = Model::from_bytes(&relu.octets, "fr").unwrap();
    let regle = &m.workbook.worksheets[0].conditional_formatting[0];
    assert_eq!(regle.range, "A2:D90");
    assert!(matches!(&regle.cf_rule, CfRule::Formula { formula, .. } if formula.contains("$B2")));
}

#[test]
fn garde_les_cases_et_les_regles_de_saisie() {
    use ironcalc_base::cf_types::{CfRule, CfRuleInput};
    use ironcalc_base::types::Dxf;
    let regles = [
        ("A2:A9", "1;0;\"cm:case\""),
        ("B2:B9", "1;0;\"cm:regle\";\"nombre\";\"entre\";\"1.5\";\"10\";\"De \"\"1,5\"\" à <10>\""),
        ("C2:C9", "0;0;\"cm:regle\";\"date\";\"auMoins\";\"46023\";\"\";\"\""),
        ("D2:D9", "1;0;\"cm:regle\";\"entier\";\"tout\";\"\";\"\";\"\""),
        ("E2", "1;0;\"cm:regle\";\"longueur\";\"auPlus\";\"40\";\"\";\"\""),
        ("F2", "1;0;\"cm:regle\";\"date\";\"tout\";\"\";\"\";\"\""),
    ];
    let mut m = Model::new_empty("t", "fr", "UTC", "fr").unwrap();
    for (plage, arguments) in regles {
        m.add_conditional_formatting(
            0,
            plage,
            CfRuleInput::Formula {
                formula: format!("=ET(FAUX;\"cm.liste\";{arguments})"),
                format: Dxf::default(),
                stop_if_true: false,
            },
        )
        .unwrap();
    }
    let excel = cm_io_xlsx::exporter(&m.to_bytes()).unwrap();
    if let Ok(chemin) = std::env::var("CM_ECRIRE") {
        std::fs::write(chemin, &excel).unwrap();
    }
    let relu = cm_io_xlsx::importer(&excel, "relu", "UTC").unwrap();
    assert!(relu.pertes.is_empty(), "{:?}", relu.pertes);
    let m = Model::from_bytes(&relu.octets, "fr").unwrap();
    let mut lues: Vec<(String, String)> = m
        .get_conditional_formatting_list(0)
        .unwrap()
        .into_iter()
        .filter_map(|r| match r.cf_rule {
            CfRule::Formula { formula, .. } => Some((r.range, formula)),
            _ => None,
        })
        .collect();
    lues.sort();
    for ((plage, formule), attendu) in lues.iter().zip(regles) {
        assert_eq!(plage, attendu.0);
        assert!(formule.ends_with(&format!("{})", attendu.1)), "{formule}");
    }
    assert_eq!(lues.len(), regles.len());
}

#[test]
fn garde_les_notes() {
    use ironcalc_base::cf_types::CfRuleInput;
    use ironcalc_base::types::Dxf;
    let mut m = Model::new_empty("t", "fr", "UTC", "fr").unwrap();
    m.set_user_input(0, 1, 1, "https://exemple.fr".into())
        .unwrap();
    for (plage, note) in [
        ("B5", "ancienne"),
        ("B5", "Rappeler <lundi> & \"\"demander\"\"\nle salaire"),
        ("A1", "vu ; à revoir, 3 fois"),
    ] {
        let regle = CfRuleInput::Formula {
            formula: format!("=ET(FAUX;\"cm.note\";\"{note}\")"),
            format: Dxf::default(),
            stop_if_true: false,
        };
        m.add_conditional_formatting(0, plage, regle).unwrap();
    }
    let excel = cm_io_xlsx::exporter(&m.to_bytes()).unwrap();
    if let Ok(chemin) = std::env::var("CM_ECRIRE") {
        std::fs::write(chemin, &excel).unwrap();
    }
    let relu = cm_io_xlsx::importer(&excel, "relu", "UTC").unwrap();
    assert!(relu.pertes.is_empty(), "{:?}", relu.pertes);
    let mut lues = regles(&relu.octets, 0);
    lues.sort();
    assert_eq!(lues.len(), 2, "{lues:?}");
    assert_eq!(lues[0].0, "A1");
    assert!(lues[0].1.contains("\"cm.note\";\"vu ; à revoir, 3 fois\""));
    assert_eq!(lues[1].0, "B5");
    assert!(
        lues[1]
            .1
            .contains("\"Rappeler <lundi> & \"\"demander\"\"\nle salaire\""),
        "{lues:?}"
    );
}

#[test]
fn garde_les_styles() {
    let mut m = Model::new_empty("essai", "fr", "Europe/Paris", "fr").unwrap();
    let mut style = m.get_named_style("normal").unwrap();
    style.font.b = true;
    let tout = ironcalc_base::types::StyleIncludes::default();
    m.create_named_style("Total", &style, tout).unwrap();
    m.set_user_input(0, 2, 2, "12".into()).unwrap();
    m.set_cell_style_by_name(0, 2, 2, "Total").unwrap();
    let excel = cm_io_xlsx::exporter(&m.to_bytes()).unwrap();
    let repris = cm_io_xlsx::importer(&excel, "essai", "Europe/Paris").unwrap();
    let mut m = Model::from_bytes(&repris.octets, "fr").unwrap();
    assert_eq!(m.get_cell_named_style(0, 2, 2).unwrap(), "Total");
    // Le modifier change encore la cellule.
    style.font.sz = 20;
    m.update_named_style("Total", "Total", &style, tout)
        .unwrap();
    let lu = m.get_style_for_cell(0, 2, 2).unwrap();
    assert!(lu.font.b && lu.font.sz == 20);
}
