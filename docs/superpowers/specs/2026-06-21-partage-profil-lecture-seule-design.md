# Spec — Partage de profil en lecture seule

- **Date** : 2026-06-21
- **Statut** : design validé en brainstorming, prêt pour le plan d'implémentation
- **Branche** : `feat/readonly-profile-sharing` (depuis `main`)

## 1. Contexte & objectif

Scrat est local-first : un serveur (Mac) sert l'app web via Tailscale, et des clients Tauri
(desktop/iOS) partagent le même front React + un backend Rust. Une **sync pair-à-pair
bidirectionnelle** existe déjà (`sync_now` + `/api/sync` + `merge_store`, read-write symétrique).

**Besoin** : permettre à un proche (typiquement un **conjoint en gestion financière transparente**)
de **consulter** les finances de l'utilisateur **en lecture seule**. Aujourd'hui il n'existe aucun
mode lecture seule ni mécanisme de partage — la sync existante est read-write des deux côtés, donc
inadaptée telle quelle.

La feature doit être **iso web / iOS** (front partagé + serveur Rust partagé).

## 2. Périmètre

**Dans le périmètre (v1)**
- Génération, listing et **révocation** de **liens de partage en lecture seule** (tokens *capability*
  multi-destinataires — approche C).
- **Enforcement read-only côté serveur** : un token capability peut lire, jamais écrire.
- **Côté conjoint avec l'app Scrat** : ajouter un partage reçu → apparaît comme un **profil distant
  read-only** dans son sélecteur de profils, données chargées **en direct** depuis le serveur de
  l'émetteur, avec **cache "dernier état connu"** en secours.
- **Côté conjoint avec un simple navigateur** : ouvrir le lien → l'app web de l'émetteur en mode
  lecture seule (chemin "gratuit" sur le même token).
- **Accès privé via Tailscale** (pas d'exposition publique).

**Hors périmètre (explicitement)**
- UI générale de **création/gestion de profils** (séparée ; backend `add_profile` déjà présent).
- **Mint d'un lien depuis l'app iOS** (l'iOS parle à son backend local, pas au serveur hôte) → la
  gestion des liens se fait depuis le **client web connecté au Mac** ou l'**app desktop**. Évolution v2.
- **Copie locale gérée par l'utilisateur (pull-only, option 2b)** comme modèle principal — on a choisi
  le **live + cache de secours automatique**. Le cache (§4.2) persiste néanmoins les données au repos
  (cf. §7) ; ce n'est pas un « profil copie » géré par l'utilisateur, juste un dernier-état-connu
  effacé au retrait du partage.
- Partage d'un **sous-ensemble** des données : on partage **tout le dataset** du profil émetteur.
- Hachage des tokens au repos (durcissement noté en §7).

## 3. Décisions de design validées

| Sujet | Décision |
|---|---|
| Mécanisme de partage | **Tokens capability** multi-destinataires, révocables, expiration optionnelle (approche C) |
| Exposition réseau | **Privé via Tailscale** (le token read-only restreint en lecture à l'intérieur) |
| Périmètre des données | **Tout le dataset** du profil émetteur |
| Expérience conjoint (app) | **Profil distant read-only** dans le sélecteur, données **live** |
| Résilience hors-ligne | **Cache "dernier état connu"** + bandeau "périmé" ; "indisponible" si jamais fetché |
| Expérience conjoint (navigateur) | **Lien web** ouvrant l'app de l'émetteur en read-only (même token) |
| Création de profil | **Hors périmètre** |

## 4. Architecture

### 4.1 — Tokens capability & enforcement serveur (émetteur)

**Modèle** (nouveau fichier global `shares.json`, dans le data-dir → respecte le guard
`SCRAT_DATA_DIR` / `SCRAT_ALLOW_DEFAULT_DIR`) :

```
ShareToken {
  id:         string          // court, pour révoquer / référencer
  token:      string          // secret long aléatoire (le porteur du lien)
  label:      string          // "Marie", "Conjoint"…
  created_at: timestamp (RFC3339)
  expires_at: timestamp | null   // null = pas d'expiration
}
```

Le `token` est stocké **en clair** (Mac personnel de confiance, accès déjà clos par Tailscale →
lien re-copiable depuis la liste). *Cf. §7 pour le hachage en durcissement futur.*

**Middleware d'auth du `web_server` Axum** — chaque requête porte un Bearer :
1. = token **owner** (read-write actuel) → scope `owner` (accès complet).
2. = token capability **non expiré** de `shares.json` → scope `read-only`.
3. sinon → **401**.

**Règles d'accès par route** :
- **Routes mutantes** (POST/PUT/DELETE de données, commandes d'écriture, `/api/sync`) → exigent
  `owner` ; `read-only` → **403**.
- **Routes de lecture** (GET store / données) → `read-only` + `owner` OK.
- **Routes de gestion des partages** → **`owner` uniquement**.
- Token capability dont `expires_at < now` → **401** (expiré).

**Endpoints de gestion** (owner only) :
- `POST /api/shares { label, expires_at? }` → génère le token, persiste dans `shares.json`,
  renvoie le `ShareToken` (avec le token en clair pour reconstruire le lien).
- `GET /api/shares` → liste les partages (label, dates, id ; token inclus pour re-copie du lien).
- `DELETE /api/shares/:id` → révoque (le token ne valide plus → 401 aux requêtes suivantes).

### 4.2 — Côté destinataire : profil distant read-only (app Scrat)

**Idée clé** : consulter un profil partagé = l'app du conjoint agit comme un **client HTTP
read-only du serveur de l'émetteur**, surfacé comme un profil. On réutilise l'**API HTTP existante**
(celle du web) + le token capability.

- **Entrée "profil distant"** stockée côté destinataire (à côté de ses profils locaux, p. ex. une
  liste `remote_shares` ou des entrées profil flaguées) :
  `{ id, label, color, readonly: true, remote: { url, token } }`. Apparaît dans le **sélecteur de
  profils**, badgée « lecture seule ».
- **Ajout** : le conjoint colle le **lien** reçu ; l'app parse `url + token`, fait un **read de
  validation**, et crée l'entrée.
- **Routage des données** : quand un profil distant est actif, l'**`invoke-adapter`** route les
  **lectures vers le serveur de l'émetteur** (HTTP `GET` + `Authorization: Bearer <token>`) au lieu
  du backend local. Aucune écriture n'est émise (UI read-only) — et serait refusée 403 de toute façon.
- **Mode read-only de l'UI** : profil distant actif → **flag global `read-only`** → toutes les
  actions d'édition (ajout/édition/suppression, écritures de réglages, contrôles de sync) sont
  **masquées/désactivées**. Montants affichés en clair (finances transparentes ; le conjoint peut
  activer son propre mode privacy localement).
- **Cache "dernier état connu"** : à chaque fetch réussi, copie locale conservée (par profil distant).
  - Serveur joignable → données live (et on rafraîchit le cache).
  - Serveur injoignable + cache présent → **réaffiche le cache** + bandeau « données du <date>,
    serveur injoignable ».
  - Serveur injoignable + jamais fetché → **« indisponible »**.
  - **401 (révoqué/expiré)** → état « accès révoqué » + **purge du cache** (best-effort côté app).
- **Retrait** : supprime l'entrée locale **et son cache** (n'affecte pas les données de l'émetteur).

### 4.3 — Côté destinataire : lien web (conjoint sans app)

Le **même lien** `https://<mac-tailscale>/?share=<token>` ouvert dans un **navigateur** charge l'app
web de l'émetteur **sur son origine** (pas de CORS), lit `?share=<token>`, l'utilise comme Bearer pour
tous les appels API → le serveur sert en lecture seule (403 sur écritures) → l'UI passe en mode
read-only. Aucune app à installer.

### 4.4 — Frontière "hôte" & iso web/iOS

Les tokens capability vivent sur le **serveur hôte** (le Mac qui sert le lien au conjoint via
Tailscale). La **gestion des liens** (créer/lister/révoquer) se fait donc depuis un client connecté à
ce serveur : **client web** (connecté au Mac) ou **app desktop** (serveur local). L'**app iOS owner**
ne mint pas de lien en v1 (elle parle à son backend local) — évolution v2. La **consultation** est, elle,
iso : profil distant dans l'app (iOS/desktop) ou lien web dans le navigateur, tous deux sur le même token.

## 5. Modèle de données — récapitulatif

- **Émetteur (serveur/Mac)** : `shares.json` (global) — liste de `ShareToken`.
- **Destinataire (app)** : entrées **profil distant** `{ id, label, color, readonly, remote:{url,token} }`
  + un **cache par profil distant** (dernier store fetché + timestamp).

## 6. Data-flow

```
Émetteur (Réglages, client web→Mac / desktop)
   └─ POST /api/shares {label:"Marie"} ─► serveur: mint token + shares.json ─► lien
        https://mac.tail.ts.net/?share=<token>
   └─ envoie le lien hors-bande (message, etc.)

Conjoint — navigateur :
   ouvre le lien ─► app web de l'émetteur, ?share=<token> ─► Bearer sur tous les appels
   ─► serveur: read OK / write 403 ─► UI read-only

Conjoint — app Scrat (iOS/desktop) :
   colle le lien ─► crée profil distant {url, token} ─► sélection du profil
   ─► invoke-adapter route les GET vers le serveur de l'émetteur (Bearer)
   ─► live + maj cache ; injoignable ─► cache + bandeau ; UI read-only

Révocation :
   DELETE /api/shares/:id ─► token → 401 ─► app: "accès révoqué" + purge cache
```

## 7. Sécurité

- Chaque token capability est un **secret porteur** : généré **aléatoire et long**, **révocable**,
  **expiration optionnelle**. Accès réseau **clos par Tailscale** (pas d'exposition publique en v1).
- **Owner-only** pour mint/lister/révoquer (token read-write requis).
- **Défense en profondeur** : enforcement read-only **côté serveur** (403) en plus du masquage UI —
  un token capality ne peut jamais écrire même si l'UI laissait passer un bouton.
- Le **cache « dernier état connu »** persiste les données financières de l'émetteur **au repos sur
  l'appareil du destinataire** — contrepartie assumée du mode live (vs « live pur » qui ne gardait
  rien). Effacé au **retrait du partage** et sur **401**. Jugé acceptable pour des conjoints en
  finances transparentes ; à reconsidérer pour des destinataires moins fiables.
- La **révocation** coupe l'accès **futur** ; les données déjà consultées/cachées ne peuvent pas être
  "déconsultées" (limite inhérente à tout partage). L'app honnête purge son cache sur 401.
- **Durcissement futur** (hors v1) : stocker un **hash** du token plutôt que le clair (le lien ne
  serait alors affiché qu'une fois à la création).

## 8. Tests

**Rust (`web_server` / `storage` / shares)**
- Token capability → `GET` store 200 ; `POST`/`PUT`/`DELETE` → **403**.
- Token owner → écritures 200.
- Token capability **expiré** → 401 ; **révoqué** (supprimé) → 401.
- Endpoints de gestion (`POST/GET/DELETE /api/shares`) → **403** avec un token read-only ; OK avec owner.
- Persistance `shares.json` (création/listing/suppression) en respectant le guard data-dir.

**Front (Vitest)**
- Flag `read-only` → actions d'édition masquées/désactivées (un test par famille d'action clé).
- `invoke-adapter` route vers le serveur distant quand un profil distant est actif ; backend local sinon.
- Coller un lien valide → crée le profil distant badgé ; lien invalide → erreur claire.
- **Fallback cache** : fetch échoue + cache → dernier état + bandeau ; jamais fetché + échec →
  « indisponible » ; 401 → « accès révoqué » + cache purgé.
- Retrait d'un partage → entrée + cache supprimés.

## 9. Phasage (pour le plan d'implémentation)

1. **Ph1 — Émetteur/serveur** : modèle `ShareToken` + `shares.json` + middleware scope (owner/read-only)
   + enforcement 403 sur mutations + endpoints `POST/GET/DELETE /api/shares`. Tests Rust.
2. **Ph2 — Destinataire/app** : entrée profil distant + routage `invoke-adapter` vers serveur distant +
   mode read-only UI + cache dernier-état-connu + gestion injoignable/révoqué. Tests front.
3. **Ph3 — UX & polish** : Réglages « Partage en lecture seule » (créer/lister/copier/révoquer/expiration)
   côté émetteur ; « Ajouter un partage » côté destinataire ; chemin **lien web navigateur** (lecture
   `?share=` + mode read-only). Tests front.

## 10. Évolutions futures (hors v1)

- **Durcissement read-only "zéro écriture" (résidus Ph1)** : deux écritures *one-shot* d'infra restent
  atteignables par un GET read-only sur un data-dir non encore initialisé — la migration d'enveloppes
  dans `load_data()` et la création par défaut de `profiles.json` dans `load_profiles()`. Sans impact
  sur un serveur peuplé (déjà migré/initialisé par l'owner) et **aucune donnée financière** concernée ;
  à rendre scope-aware (variante de lecture non-persistante) si on veut une garantie stricte. *(Les
  écritures de `get_all_data` — snapshots, seed, cache prix, dashboard HTML — sont déjà gardées `Owner`.)*
- **Mint d'un lien depuis l'app iOS** (via appel au serveur hôte).
- **Copie locale persistée pull-only** (option 2b) en alternative/complément au live.
- **Hachage des tokens au repos**.
- UI générale de **création/gestion de profils**.
- Partage **par profil** spécifique (si multi-profil émetteur).
