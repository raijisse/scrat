<p align="center">
  <img src="public/scrat.png" width="96" alt="">
</p>

<h1 align="center">Scrat</h1>

<p align="center">
  Le suivi de patrimoine <strong>auto-hébergé</strong>, pensé pour l'épargne et la fiscalité françaises.<br>
  Tes chiffres restent chez toi : un serveur, un dossier de données, aucun compte à créer nulle part.
</p>

---

## En bref

Scrat suit ton épargne **en saisie manuelle** : un solde de temps en temps, et l'app calcule le reste.

- **Livrets, PEA, PER, PEE, assurance-vie, CTO, immobilier** : chaque compte avec son enveloppe fiscale.
- **Performance** : rendement par compte et global (TRI), part versée contre part gagnée, courbe du patrimoine.
- **Titres** : positions avec cours Yahoo Finance, plus-values latentes, fiscalité de sortie estimée.
- **Objectifs** : cibles annuelles par compte, objectif long terme, projection avec ou sans intérêts composés.
- **Fiscalité française** : économie d'impôt des versements PER, plafonds, ancienneté des enveloppes.
- **Livrets et revenus** : taux réglementé en vigueur, intérêts de l'année estimés (règle des quinzaines), dividendes et intérêts mois par mois.
- **Foyer** : un profil par personne (le couple, un enfant), foyer fiscal commun, vue cumulée.
- **Mode discret** : un clic masque tous les montants, pour montrer l'app sans dévoiler tes chiffres.
- **Portabilité** : export complet en un fichier, restauration, import d'opérations en CSV.

Interface en français, sur ordinateur comme sur téléphone (page web à ajouter à l'écran d'accueil).

> Captures d'écran : à venir.

## Installation (Docker, 3 commandes)

Il te faut une machine avec [Docker](https://docs.docker.com/get-docker/) : un ordinateur, un NAS,
un Raspberry Pi 4/5 ou un petit serveur.

```bash
git clone <url-du-dépôt> scrat && cd scrat
docker compose up -d --build
docker compose logs scrat | grep "Première connexion"
# → Première connexion : http://localhost:3001/?token=8f3c…
```

Ouvre ce lien **une fois** : le navigateur mémorise ton code d'accès, puis Scrat te demande ton prénom
(et celui de ton/ta conjoint·e si vous suivez votre patrimoine à deux) et t'aide à créer tes comptes.
Le lien ne s'affiche qu'au tout premier démarrage ; le code reste lisible dans `data/config.json`.

La première construction de l'image compile Scrat (quelques minutes, une seule fois par version).

### Mettre à jour

```bash
git pull && docker compose up -d --build
```

Fais un export (Réglages › Données) avant une mise à jour. Si tu reviens ensuite à une version
plus ancienne, Scrat refuse les fichiers écrits par la version plus récente au lieu de les tronquer.

## Accès depuis ton téléphone

Par défaut Scrat n'écoute que sur la machine qui l'héberge (`127.0.0.1:3001`) : rien n'est exposé
sur internet. Pour y accéder depuis ton téléphone, le plus simple est [Tailscale](https://tailscale.com),
un réseau privé entre tes appareils :

```bash
tailscale serve --bg 3001
# → https://<ta-machine>.<ton-tailnet>.ts.net
```

Installe Tailscale sur le téléphone, ouvre cette adresse, puis « Ajouter à l'écran d'accueil ».
Pour que le lien de première connexion affiche directement cette adresse, renseigne
`SCRAT_PUBLIC_URL` dans `compose.yaml`.

Derrière un reverse proxy (Caddy, Traefik, NAS…), sers Scrat en HTTPS uniquement : c'est un outil
financier, et le code d'accès circule dans chaque requête.

Variante avancée, une petite VM joignable seulement via Tailscale :
[docs/deploiement-vm-tailscale.md](docs/deploiement-vm-tailscale.md).

## Sauvegarde et restauration

- **Tout est dans `./data`.** Sauvegarder Scrat = copier ce dossier (Scrat arrêté ou non : chaque
  fichier est écrit de façon atomique).
- **Réglages › Données › Exporter** télécharge un fichier JSON avec tous les profils, comptes,
  opérations et foyers. Il ne contient **ni ton code d'accès ni les liens de partage**.
- **Restaurer** remplace les données du serveur par celles d'un export. Avant d'écrire, Scrat copie
  l'état actuel dans `data/_backups/`. Un profil supprimé part dans `data/_trash/` : rien n'est effacé.

Détails du format et de ce qui est exclu : [docs/donnees-et-sauvegarde.md](docs/donnees-et-sauvegarde.md).

## Importer ton historique (CSV)

Réglages › Données › Importer des opérations. Une ligne par relevé :

```csv
date;compte;versement;solde
31/01/2026;Livret A;100;12 450,30
31/01/2026;PEA;300;8 912,10
```

L'en-tête est facultatif, les colonnes peuvent être dans n'importe quel ordre, le séparateur peut être
`;` ou `,` (avec `,`, mets entre guillemets les montants à virgule). Tu associes ensuite chaque nom de
compte du fichier à un compte de Scrat ; les lignes déjà saisies (même compte, même date, même solde)
sont repérées et ignorées.

## Ce qui sort de ton serveur

Scrat n'envoie **aucune** donnée personnelle et n'a **aucune** télémétrie. Deux appels sortants existent :

| Vers | Quoi | Quand |
|------|------|-------|
| Yahoo Finance (`query1.finance.yahoo.com`) | les **symboles** des titres et devises que tu suis (ex. `CW8.PA`, `EURUSD=X`) et tes recherches de titres | toutes les minutes tant que le serveur tourne (si tu suis des titres), et à l'ouverture de l'app |
| Google Fonts | le téléchargement des polices par ton navigateur | au chargement de la page |

Ni tes montants, ni tes comptes, ni ton nom ne partent avec ces requêtes. L'adresse IP du serveur
(pour Yahoo) et celle de ton navigateur (pour Google Fonts) sont visibles de ces services.

## Accès et partage

Une instance Scrat = **un foyer de confiance**. Le code d'accès (dans `data/config.json`) donne
l'écriture sur tous les profils de l'instance. **Réglages › Partage** crée des liens en **lecture
seule**, chacun limité à un profil ou à un foyer, avec une expiration au choix ; on les copie et on
les révoque au même endroit. Un lien « profil » ne voit pas le foyer fiscal (revenus du conjoint).
Les liens créés avant cette limite ouvrent encore tous les profils : ils sont signalés, à recréer.

## Configuration

| Variable | Défaut | Rôle |
|----------|--------|------|
| `SCRAT_DATA_DIR` | — (obligatoire ; `/data` dans l'image) | dossier des données |
| `SCRAT_BIND` | `127.0.0.1` (`0.0.0.0` dans l'image) | interface d'écoute |
| `SCRAT_PORT` | port de `config.json` (`3001`) | port d'écoute |
| `SCRAT_PUBLIC_URL` | `http://localhost:<port>` | adresse affichée dans le lien de première connexion |
| `SCRAT_CACHE_DIR` | cache système (`/data/cache` dans l'image) | historique des cours (recalculable) |
| `TZ` | `UTC` | fuseau horaire (`Europe/Paris` dans `compose.yaml`) |

`GET /healthz` répond sans code d'accès (supervision) ; l'image Docker l'utilise pour son `HEALTHCHECK`.

## Développement

Prérequis : [Node.js](https://nodejs.org) 22, [Rust](https://rustup.rs) stable.

```bash
npm ci
npm run build                     # le serveur sert ./dist
SCRAT_DATA_DIR=./.dev-data cargo run --manifest-path src-tauri/Cargo.toml \
  --no-default-features --bin scrat-server
# → le lien de première connexion s'affiche (http://localhost:3001/?token=…)
```

Tests :

```bash
npx tsc --noEmit
npm test
cargo test --manifest-path src-tauri/Cargo.toml --no-default-features -- --test-threads=1
```

Conventions : interface en français ; commits au format conventionnel (`feat(…)`, `fix(…)`) ;
un test pour toute logique de calcul. Chaque commande appelée par le
front se câble sur ses couches (`command-map.ts` typé, `web-invoke.ts`, `web-api.ts`, route dans
`web_server.rs`) : `src/__tests__/command-wiring.test.ts` vérifie la cohérence.

Le dossier `src-tauri` contient aussi une app macOS (Tauri) qui n'est qu'un client léger du même
serveur ; le navigateur suffit.

Architecture : [docs/architecture.md](docs/architecture.md).

## Licence

À venir. Tant qu'aucune licence n'est publiée, le code reste sous droit d'auteur, tous droits réservés.
