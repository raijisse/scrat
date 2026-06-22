# Spec — iOS en client léger (thin client du Mac)

- **Date** : 2026-06-22
- **Statut** : design validé en brainstorming, prêt pour le plan d'implémentation
- **Contexte** : remplace le modèle iOS « store local + sync multi-maître » (cause de pertes de
  données, doublons, reverts — cf. la session du 2026-06-22 et `docs/architecture.md`).

## 1. Objectif & décision

L'app iOS (Tauri) avait un **store local + une sync pair-à-pair multi-maître** (LWW + tombstones).
Ce modèle a corrompu des données (comptes supprimés via tombstones propagés, opérations dupliquées,
modifs annulées). Décision : **l'app iOS devient un client léger du Mac** — exactement comme le
client web, qui n'a aucun de ces bugs (pas de store local, pas de merge ; il lit/écrit l'unique base
sur le Mac).

- **En ligne (Mac joignable)** : lectures **et écritures** vont directement au serveur du Mac via
  HTTP/Tailscale. **Source de vérité unique = le Mac.**
- **Hors ligne (Mac injoignable)** : **cache lecture seule** (dernier état connu), éditions désactivées.
- **Pas de sync multi-maître, pas de store local éditable, pas de file d'attente offline.**

## 2. Principe : l'iOS réutilise le chemin web

`main.tsx` choisit l'implémentation d'`invoke` :
- **Tauri desktop (Mac)** : `setInvokeImpl(invoke)` → backend Rust local (inchangé ; le Mac reste
  l'hôte de la base + le serveur Axum).
- **Web** : `setInvokeImpl(switch cmd → api.* )` via `./web-api` (HTTP same-origin vers le serveur Mac).
- **Tauri iOS (nouveau)** : `setInvokeImpl(switch cmd → api.*)` via `./web-api`, **mais pointé sur
  l'URL du Mac** (cross-origin) + token. C'est le **même** chemin que le web, base URL configurable.

Concrètement, **l'app iOS = le client web dans un wrapper natif**. Son backend Rust n'est plus
sollicité pour les données.

### Détection iOS vs desktop
`isTauri` est vrai pour les deux (desktop + iOS). On distingue via la plateforme (ex.
`@tauri-apps/plugin-os` `platform() === 'ios'`, ou un flag de build). En iOS → chemin web-api distant ;
en desktop → invoke Rust local.

## 3. Composants & fichiers

- **`src/main.tsx`** — brancher la 3e voie : si Tauri **iOS**, importer `./web-api`, configurer sa
  base URL sur l'URL du Mac, et poser le `setInvokeImpl(switch → api.*)` (le même bloc que le web,
  factorisé). Si Tauri **desktop**, inchangé (invoke Rust).
- **`src/web-api.ts`** — rendre la **base URL configurable** (actuellement same-origin `API=""`).
  Sur iOS : `API = <url du Mac>`. Le token et la gestion 401 existent déjà (réutilisés).
- **Couche cache offline** (nouveau, frontend) — un wrapper autour de l'impl HTTP :
  - sur **succès** d'une lecture (`get_all_data`, `get_profiles`), mémorise la réponse (localStorage,
    clé par profil) ;
  - sur **échec réseau** d'une lecture, renvoie le cache + lève un flag global **`offline`** ;
  - sur une **écriture** alors qu'`offline` → rejet (l'UI est déjà en lecture seule).
- **Mode lecture seule de l'UI** — `offline` actif → bandeau « hors-ligne, lecture seule » + actions
  d'édition masquées/désactivées. *(Réutilise/anticipe le même mécanisme read-only que le partage
  lecture seule — un seul flag UI `readOnly`.)*
- **Serveur Axum (`src-tauri/src/web_server.rs`)** — ajouter une **couche CORS** autorisant l'origine
  du webview Tauri iOS (à déterminer empiriquement ; ex. `tauri://localhost` / `http://tauri.localhost`).
  Les routes API sont déjà **token-gated** + **Tailscale-only**, donc un CORS permissif sur l'API est
  acceptable (préflight `OPTIONS` + `Access-Control-Allow-*`). Approche **(A)** retenue (vs proxy Rust).
- **Config serveur iOS** — l'iOS a besoin de l'**URL du Mac + token**. Réutiliser la config « pair »
  existante (`src/utils/peer.ts`, `{url, token}`, déjà normalisée à l'origine). Premier lancement sans
  config → écran de **setup** (saisir URL + token, comme le login web + un champ URL).

### Retraits (ce qui tue la classe de bugs)
- **`commands::sync::sync_now`** + la **sync au premier plan** (`src/App.tsx` `visibilitychange`) +
  la section **Réglages → Synchronisation** → **supprimés/remplacés** par la config « Serveur ».
- L'usage du **store local Rust sur iOS** disparaît (l'iOS ne fait plus d'`invoke` data → Rust local).
  Les commandes Rust restent (desktop les utilise) mais ne sont plus appelées par l'iOS.
- L'**onboarding démo + SyncPrompt** sur iOS n'a plus lieu d'être : l'iOS affiche les données du Mac
  (setup serveur, pas d'onboarding démo). L'onboarding démo reste pour une **vraie 1ʳᵉ install
  desktop** (no peer).

## 4. Data-flow

```
iOS en ligne :  webview --HTTP (base=URL Mac, Bearer token)--> serveur Mac (Axum)
                lecture + écriture sur l'UNIQUE base du Mac. Réponses lues mises en cache.

iOS hors ligne : fetch échoue --> cache (dernier get_all_data/profiles) + flag offline
                 --> UI en lecture seule (bandeau), éditions bloquées.

Desktop (Mac) : inchangé — invoke Rust local sur la base locale.
Web           : inchangé — HTTP same-origin sur la base du Mac.
```

## 5. Erreurs & cas limites
- **Mac injoignable** (sommeil, hors tailnet) : lecture → cache + read-only ; jamais fetché → écran
  « indisponible, configure/atteins ton Mac ». Écriture → bloquée (read-only).
- **401** (token invalide/changé) : réutiliser le handler web (`scrat-unauthorized` → ré-auth/setup).
- **CORS préflight échoue** : symptôme = toutes les requêtes échouent même Mac up → vérifier l'origine
  autorisée. (À tester en premier dans le plan.)

## 6. Tests
- **Rust** : la couche CORS répond aux `OPTIONS` préflight + ajoute les en-têtes sur les routes API,
  sans casser l'auth token existante (les tests `web_server::tests` restent verts).
- **Front** :
  - la couche cache : succès → mémorise ; échec réseau → renvoie le cache + flag `offline` ; jamais
    fetché + échec → état « indisponible » ; écriture en `offline` → rejet.
  - le mode read-only : `offline` → actions d'édition masquées.
  - le routage iOS : en mode iOS, `invoke` part vers la base distante (URL Mac), pas vers Rust local.

## 7. Migration / nettoyage
- **Données existantes** : le store local iOS devient inutile (l'iOS lit le Mac). Les doublons
  d'opérations PER côté Mac (constatés ce jour) → **nettoyage one-shot séparé** (dédup) avant/pendant.
- **App iOS installée** : à rebuilder + réinstaller (cf. `ios-signing` mémoire). Au 1er lancement
  thin-client → setup serveur (URL Mac + token).

## 8. Phasage (pour le plan)
1. **Ph1 — serveur** : couche CORS sur Axum (origine Tauri iOS) + tests.
2. **Ph2 — front thin-client** : base URL configurable dans `web-api` ; `main.tsx` 3e voie iOS
   (impl HTTP distante) ; setup serveur iOS (URL+token) ; couche cache offline + mode read-only ; tests.
3. **Ph3 — retraits** : enlever `sync_now`/foreground-sync/section sync UI ; neutraliser
   l'onboarding démo iOS ; nettoyage doublons. Tests.

## 9. Hors périmètre / futur
- **Édition hors-ligne avec file d'attente** (offline queue) — **explicitement exclu** (réintroduirait
  la sync/merge). Décision : offline = lecture seule.
- **Migration vers SQLite** (intégrité référentielle) — chantier séparé, orthogonal au thin-client.
- Multi-utilisateur autonome (Eva éditrice sur son appareil) — v2 (cf. `docs/architecture.md`).
