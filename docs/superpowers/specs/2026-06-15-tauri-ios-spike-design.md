# Scrat → app iOS native (Tauri) — Spike Phase 1 — Design

**Date** : 2026-06-15 · **Statut** : validé (brainstorm) · **Type** : spike de de-risking (pas une feature de prod)

## Contexte & motivation

Le **dernier frein** de Régis à l'usage quotidien de Scrat : l'app exige que son **Mac soit allumé** (Tauri desktop + serveur web port 3001 que l'iPhone consulte). Objectif : une **vraie app iOS** sur l'iPhone, données **synchronisées via iCloud** (sa préférence, local-first).

**Décisions de cadrage (validées en brainstorm)** :
- **Techno = Tauri-iOS**, pas de réécriture SwiftUI. Tauri 2 produit une vraie app iOS installable (conteneur natif + WKWebView + cœur Rust on-device) → réutilise le front React, le moteur Rust (fiscal, perf, Yahoo) et les 329 tests. Régis consulte déjà Scrat dans un webview mobile (port 3001) → pas de régression de rendu, juste une app + offline + calcul on-device.
- **Le vrai blocage ≠ la donnée** (déjà sur iCloud Drive côté Mac : `storage.rs` → `~/Library/Mobile Documents/com~apple~CloudDocs/scrat`) **mais le runtime** (où l'app tourne).
- **Correction iCloud importante** : sur iOS le sandbox n'accède PAS au dossier iCloud Drive général. La voie propre = un **conteneur iCloud applicatif** (`iCloud.com.regisrauzy.scrat`), ce qui imposera au **Mac de migrer** vers ce même conteneur. → c'est la brique de la **Phase 2**.

**Décomposition de l'initiative** (trop gros pour un seul spec) :
1. **Spike (ce doc)** — Phase 1 gratuite (techno) + Phase 2 payante (sync).
2. Robustesse de la sync (conflits iCloud Drive vs CloudKit).
3. Distribution (compte Apple Developer, signing, TestFlight/App Store).
4. (plus tard) multi-utilisateur / partage de profils.

**Contrainte compte** : Régis a un **Apple ID gratuit + un iPhone**. Le compte gratuit a deux limites dures :
- **Entitlements iCloud bridés** → le conteneur iCloud (sync) **n'est pas testable** en gratuit.
- **Signature 7 jours** → l'app expire chaque semaine, réinstall depuis Xcode obligatoire.

→ **L'objectif final (usage quotidien sans Mac + sync) exige le programme payant 99 $/an** (sync iCloud + install persistante TestFlight). Le gratuit ne sert qu'à **de-risker la techno** → d'où le découpage en 2 phases, **Phase 1 gratuite d'abord** (de-risk avant de payer).

## Phase 1 — Objectif (ce spike)

**Une seule question** : *Tauri-iOS fait-il tourner Scrat correctement sur l'iPhone de Régis ?*

Critère = l'app, sideloadée sur son iPhone, est **utilisable** avec les **données démo locales** (stockage sandbox de l'app, pas iCloud) :
- elle **se lance** et le dashboard **s'affiche** ;
- la **navigation** marche (sections, page détail compte, réglages, le tour lot A) ;
- les **graphes recharts** rendent de façon **acceptable** dans le WKWebView iOS (perf/scroll) ;
- un **fetch Yahoo** répond **on-device** (ex. ajout/refresh d'une position) ;
- pas de crash, pas de dépendance desktop-only qui casse le build.

**Hors Phase 1 (→ Phase 2, exige les 99 $)** : conteneur iCloud + sync Mac↔iPhone ; install persistante (TestFlight) ; toute distribution.

## Phase 1 — Méthode

### Préparation du repo (Claude)
Tous ces changements sont **non-bloquants pour le desktop** (les 329 tests + le build Mac restent verts) — sûrs à garder même si iOS s'avère non viable.

1. **`reqwest` portable iOS** : ajouter la feature `rustls-tls` (éviter la galère OpenSSL/native-tls en cross-compile iOS). Vérifier que `yahoo_finance_api` suit (il s'appuie sur reqwest).
2. **Gater le serveur web sur desktop** : `web_server::start(...)` et son `std::thread::spawn` (dans `lib.rs`) sous `#[cfg(desktop)]` — inutile/indésirable sur iOS (limites d'exécution en arrière-plan).
3. **Branche stockage iOS** dans `storage.rs::resolve_base_dir()` : ajouter `#[cfg(target_os = "ios")]` → répertoire **sandbox de l'app** (via l'API de chemin Tauri / `dirs`), pour que l'app ait un dossier de données fonctionnel + démo seedée on-device. (Le conteneur iCloud = Phase 2.)
4. **`tauri ios init`** : génère `src-tauri/gen/apple` (projet Xcode). Vérifier le build aarch64-apple-ios (deps qui compilent).

### Exécution sur device (Régis, dans Xcode — interactif, non automatisable)
5. Ouvrir le projet `gen/apple` dans **Xcode**, sélectionner son **équipe Apple ID gratuite** (signing automatique).
6. iPhone en **Developer Mode**, branché ; **run** sur le device ; **truster** le certificat développeur sur l'iPhone (Réglages → Général → VPN & gestion de l'appareil).
7. Tester les critères de succès ci-dessus.

## Prérequis (machine de Régis)
- **Xcode** installé + composants iOS (et CLI tools).
- **CocoaPods** (souvent requis par `tauri ios`).
- iPhone en **Developer Mode**, câble USB.
- **Apple ID gratuit** ajouté dans Xcode (Settings → Accounts).
- Rust target iOS (`rustup target add aarch64-apple-ios aarch64-apple-ios-sim`).

## Résultats possibles & implications
- ✅ **Succès** → Tauri-iOS validé comme la voie ; on passe à designer la **Phase 2** (conteneur iCloud + migration Mac + TestFlight), ce qui justifie les 99 $.
- ⚠️ **Deps ne compilent pas iOS** (reqwest/TLS, yahoo) → corrections ciblées avant de conclure ; rarement bloquant.
- ⚠️ **Perf WKWebView des graphes inacceptable** → envisager allègement des graphes sur mobile (échantillonnage déjà présent côté « Tout ») avant de remettre Tauri en cause.
- ❌ **Cassé en profondeur / UX inacceptable** → ré-ouvrir l'arbitrage SwiftUI (réécriture) — mais on ne paiera pas les 99 $ avant de le savoir.

## Division du travail
- **Claude** : préparation repo (points 1-4), `tauri ios init`, débogage des deps de compilation.
- **Régis** : signing + run sur device dans Xcode (points 5-7, interactifs), et le verdict sur l'usabilité/perf.

## Notes
- Branche : `spike/tauri-ios`.
- Le `gen/apple` généré sera commité (suivre la convention Tauri ; ajouter au `.gitignore` ce que Tauri recommande — `gen/apple/build`, etc.).
- Aucune donnée perso n'est touchée : la Phase 1 utilise le sandbox de l'app sur le téléphone (démo seedée), pas le `data.json` iCloud du Mac.
