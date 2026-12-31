//! Range un classeur du moteur dans un fichier `.calc` :
//! `cargo run -p cm-fichier --example ranger -- classeur.bin classeur.calc`

fn main() {
    let mut arguments = std::env::args_os().skip(1);
    let (Some(source), Some(cible)) = (arguments.next(), arguments.next()) else {
        panic!("Il faut la source et la cible");
    };
    let octets = std::fs::read(source).unwrap();
    cm_fichier::enregistrer(cible.as_ref(), &octets).unwrap();
}
