fn main() {
    // tauri_build ne tourne que pour le build de l'app Tauri ; le binaire serveur
    // headless (--no-default-features) n'en a pas besoin.
    #[cfg(feature = "tauri-app")]
    tauri_build::build();
}
