//! Entrée headless pour l'hébergement serveur (Linux/Docker) : démarre le serveur
//! web Axum SANS l'app Tauri. Le répertoire de données DOIT venir de SCRAT_DATA_DIR.

fn main() {
    // Sur un serveur on ne veut jamais le répertoire par défaut : échec bruyant.
    // Une variable vide (`SCRAT_DATA_DIR=""`) doit être traitée comme absente,
    // sinon le serveur persisterait silencieusement dans son cwd (`/app` en
    // conteneur, éphémère) au lieu d'échouer bruyamment.
    let has_dir = matches!(std::env::var("SCRAT_DATA_DIR"), Ok(ref v) if !v.is_empty());
    if !has_dir {
        eprintln!("scrat-server: la variable SCRAT_DATA_DIR est obligatoire");
        std::process::exit(1);
    }

    let cache = scrat_lib::quotes::new_cache();
    // start() spawn le serveur + la boucle de rafraîchissement sur un thread de fond
    // et rend la main immédiatement.
    scrat_lib::web_server::start(cache);

    // Garder le process vivant pour que le thread serveur continue de tourner.
    std::thread::park();
    // Filet : si park() retourne (spurious), boucler.
    loop {
        std::thread::sleep(std::time::Duration::from_secs(3600));
    }
}
