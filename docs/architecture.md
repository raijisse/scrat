# Architecture — données, sync, profils & partage

> Référence du modèle de données et de synchronisation de Scrat. Écrite pour figer le
> design (v1) après que plusieurs bugs aient révélé des ambiguïtés. À tenir à jour.

> **⚠️ MÀJ 2026-06-22 — la sync multi-maître iOS est en cours de REMPLACEMENT.** Elle a corrompu
> des données (comptes supprimés via tombstones propagés, doublons, reverts). Décision : **l'app iOS
> devient un client léger du Mac** (online : lit/écrit directement le serveur Mac ; offline : cache
> lecture seule). **Le Mac devient la source de vérité unique** ; plus de store local iOS ni de merge.
> Détail : `docs/superpowers/specs/2026-06-22-ios-thin-client-design.md`. La section
> « Appareils & synchronisation » ci-dessous décrit le modèle **en voie de retrait**.

## Modèle v1 : foyer partagé unique

Scrat v1 = **un foyer, géré par un utilisateur (Régis), sur plusieurs de ses appareils**.
Les personnes du foyer (Régis, Eva) sont des **profils** dans **un store unique**.
**Eva consulte en lecture seule** ; elle n'édite pas et n'a pas d'appareil autonome dans ce modèle.
(Le modèle multi-utilisateur autonome — Eva avec son propre store éditable — est la **v2**, voir §Futur.)

## Données (storage Rust)

- **Fichiers globaux** (un jeu par installation, dans le data-dir gardé par
  `SCRAT_DATA_DIR` (tests) / `SCRAT_ALLOW_DEFAULT_DIR` (app) — cf. [[storage-data-dir-guard]]) :
  - `config.json` — `web_token` (token **owner** read-write du serveur).
  - `profiles.json` — liste des profils (`Profile { id, name, color }`).
  - `households.json` — foyers fiscaux, référencent des profils via leurs déclarants.
  - `shares.json` — **tokens de partage read-only** (capability ; cf. §Partage).
  - cache `price_history`.
- **Par profil** : `<profil>/data.json` — comptes, opérations, biens, positions, snapshots, objectifs.
- Un **profil** = une personne. Un **foyer** = unité fiscale référençant des profils.

## Appareils & synchronisation

- Chaque appareil de l'utilisateur (Mac, iPhone) porte une **copie complète** du store.
- **Sync = pair-à-pair, bidirectionnelle, multi-maître** (`sync.rs` + `commands/sync.rs` + `web_server` `/api/sync`) :
  `sync_now` POST le store local au pair `…/api/sync` → le pair **fusionne** (`merge_store` :
  union par `id` + *last-write-wins* sur `modified_at` + tombstones pour les suppressions) →
  **persiste** → renvoie le store fusionné → l'appelant **l'adopte**. Les deux côtés convergent.
- Configuré dans **Réglages → Synchronisation** : *URL du pair* (= **origine** du serveur, voir invariant 1) + *token*.
  La sync se déclenche au bouton « Synchroniser » et au passage au premier plan.
- Sur **web**, la sync est un no-op : le client web parle déjà en direct au serveur du Mac.

## Source de vérité

- **Pas de source unique** : modèle **éventuellement cohérent** (CRDT-light).
- **Le Mac (serveur Axum *always-on*, joignable via Tailscale) est le hub *de facto*** — toujours
  présent pour que les autres appareils et le web s'y synchronisent — **mais pas autoritaire** :
  il fusionne comme n'importe quel pair.
- **Limite connue** : deux éditions concurrentes du *même* enregistrement → le dernier écrit gagne
  (perte silencieuse possible). Acceptable pour **un éditeur unique** sur ses appareils ; à revoir
  en multi-utilisateur (v2).

## Profils & personnes

- Régis + Eva = profils du **store partagé**. Sur les appareils de Régis, la sync ramène **tous**
  les profils (c'est tout *son* foyer) — **comportement voulu**, pas un bug.
- **Eva consulte via le partage read-only** (ci-dessous), **pas via la sync**. Elle n'a pas de
  store autonome en v1.

## Partage en lecture seule (feature)

- **Tokens capability** (`shares.json`) : liens read-only **révocables**, **expiration optionnelle**,
  **scopables par profil** (`profile_id` nul = tout le dataset ; renseigné = un seul profil → le
  destinataire ne voit que ce profil). *(Le `profile_id` arrive en Ph2 ; Ph1 = tokens globaux.)*
- **Enforcement côté serveur** : un token capability **lit** (GET) mais **ne mute jamais** (403) ;
  expiré/révoqué → 401 ; les écritures paresseuses des GET sont gardées owner-only ; la **gestion**
  des tokens (`/api/shares`) est **owner-only**.
- **Consommation** : soit un **lien web** read-only (le conjoint ouvre l'URL), soit un **profil
  distant read-only** dans son app (live + cache, Ph2).
- Détail : `docs/superpowers/specs/2026-06-21-partage-profil-lecture-seule-design.md`.

## Invariants / règles (issus des pièges rencontrés)

1. **URL du pair = origine** (scheme + host + port), jamais un path. `setPeer` la normalise
   (sinon `sync_now` construirait `…/settings/api/sync` → 404).
2. **Onboarding / démo** — règle pour ne pas polluer le store synchronisé :
   - Appareil **neuf SANS pair configuré** (vraie 1ʳᵉ install) → **seed démo + onboarding**
     (pas de sync → pas de propagation).
   - Appareil **avec un pair configuré mais vide** (2ᵉ appareil pas encore synchronisé) →
     écran **« Synchronise pour récupérer tes données »**, **PAS** de démo (sinon la démo
     remonterait par sync et polluerait le store partagé).
   - Appareil **avec données** → onboarding/tour basés sur l'existant.
   - Le **tour ne doit jamais faire d'écran blanc** si un compte ciblé manque → skip propre.
3. **Ne jamais semer de données dans un profil qui se synchronise** — ça se propage au store partagé.

## Futur — v2, multi-utilisateur autonome (modèle B)

Eva devient une **utilisatrice autonome** : son propre store (sa propre source de vérité), son
appareil éditable, partage **sélectif** inter-utilisateurs. Implique : identité par utilisateur,
stores séparés, scoping de la sync par personne, résolution de conflits au-delà du last-write-wins.
**Hors v1** — « chaque chose en son temps ».
