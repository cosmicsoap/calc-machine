//! « complet.xlsx » contient des valeurs, une mise en forme conditionnelle, un
//! commentaire, une liste déroulante, un graphique et un tableau structuré.

use ironcalc_base::{DefinedNameEntry, Model};

const COMPLET: &[u8] = include_bytes!("fichiers/complet.xlsx");

#[test]
fn annonce_les_pertes() {
    let import = cm_io_xlsx::importer(COMPLET, "complet", "UTC").unwrap();
    let liste = import.pertes.join(" ; ");
    for attendu in ["1 graphique", "commentaires", "listes déroulantes", "1 tableau structuré"] {
        assert!(liste.contains(attendu), "{attendu} absent de : {liste}");
    }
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
