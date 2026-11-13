# Architecture

## Modèle : un serveur, des clients fins

```
 navigateur (ordinateur, téléphone)   app macOS (Tauri, client léger)
              │                                   │
              └──────────── HTTPS ou loopback ────┘
                                │  Authorization: Bearer <code d'accès>
                     ┌──────────▼───────────┐
                     │  scrat-server (Axum) │  ← seule source de vérité
                     │  API /api/* + front  │
                     └──────────┬───────────┘
                                │ fichiers JSON (défaut) ou scrat.db (SCRAT_STORAGE=sqlite)
                         SCRAT_DATA_DIR/
```

- **Un seul processus serveur** (`src-tauri/src/bin/scrat-server.rs`) sert l'API et le front compilé
  (`dist/`). Il lit et écrit le dossier de données : fichiers JSON par défaut, ou une base SQLite
  embarquée `scrat.db` avec `SCRAT_STORAGE=sqlite`. Il n'y a ni serveur de base de données, ni
  synchronisation entre appareils, ni copie locale éditable sur les clients.
- **Tous les clients passent par HTTP.** Le front appelle `invoke("commande", args)` ; sur le web comme
  dans l'app macOS, `web-invoke.ts` traduit chaque commande en appel `web-api.ts` vers le serveur.
- **Une instance = un foyer de confiance** : un code d'accès propriétaire (lecture-écriture sur tous les
  profils) et des liens de partage en lecture seule (`/api/shares`, aujourd'hui valables pour tous les
  profils).

## Données

Disposition du dossier, format versionné, export et restauration : voir
[donnees-et-sauvegarde.md](donnees-et-sauvegarde.md).

- **Profil** = une personne (`profiles.json` + `<id>/data.json`). **Foyer** = unité fiscale qui
  référence des profils (`households.json`).
- Une installation neuve n'a **aucun** profil : l'onboarding crée le premier avec le prénom saisi.
  Le serveur n'écrit jamais rien sur une lecture.
- Le profil ouvert est un choix **par appareil** (localStorage `scrat-current-profile`) ; à défaut, le
  premier profil de l'instance.
- Toute écriture passe par le store (`storage/`) : `ops.rs` décrit les changements dans une unité de
  travail (`Uow`), appliquée tout ou rien et sérialisée par le verrou d'écriture du store ; en JSON,
  écriture atomique (fichier temporaire + renommage), copie `data.json.bak` quotidienne ; en SQLite,
  une transaction (`BEGIN IMMEDIATE` … `COMMIT`), copie `_backups/daily/` quotidienne.
- Le serveur lit `SCRAT_DATA_DIR`, `SCRAT_STORAGE` et `SCRAT_CACHE_DIR` une fois au démarrage et passe
  un `AppCtx` (store, cours, cache des clôtures) aux routes et au tableau de bord : aucun autre code ne
  lit l'environnement ni n'ouvre un fichier de données.
- **Bascule JSON → SQLite** (`storage/migrate.rs`) : import vérifié par `--migrate-storage` seulement
  (JSON en lecture seule, audit des orphelins, une transaction, relecture comparée agrégat par agrégat),
  point de synchronisation base ↔ JSON (empreinte sha256 + compteur d'écritures de la base) qui fait
  refuser au démarrage le mode qui servirait des données périmées, retour sans perte (`--dump-json`),
  copie remise en service par `--restore-db`. Arrêt sur SIGTERM : store fermé, WAL replié. Procédure :
  [runbook-bascule-sqlite.md](runbook-bascule-sqlite.md).

## Backend (`src-tauri/src`)

| Module | Rôle |
|--------|------|
| `web_server.rs` | routes HTTP, authentification (code propriétaire / partage en lecture seule), `/healthz`, démarrage (`SCRAT_BIND`, `SCRAT_PORT`) |
| `storage/` | `model.rs` (modèle, `schema_version`, migrations en mémoire, validation des ids), `store.rs` (trait `Store`, unité de travail `Uow`, `Backend`), `ops.rs` (écritures métier, une fois pour tous les backends), `operations.rs` (opérations atomiques : un geste = une écriture, soldes calculés au moment d'écrire, effets notés pour annuler ou modifier, PRU rejoué dans l'ordre du journal ; routes `/api/operation/{profile}` ; les anciennes routes de saisie décalent aussi les soldes calculés qui suivent et refusent (409) la saisie d'une opération), `loan_ops.rs` (prêts, corrections du restant dû, périodes d'assurance ; bien commun : une copie par profil sous le même id ; routes `/api/loan`, `/api/loan-adjustment`, `/api/loan-insurance`), `property_ops.rs` (propriétaires d'un bien : copies reliées par le libellé normalisé, quote-parts, renommage, propriétaire ajouté ou retiré, en une écriture ; route `/api/property`), `plan_ops.rs` (versements programmés : plan, confirmation d'une échéance = l'opération et l'échéance dans la même écriture, échéance passée ; routes `/api/plans`), `json.rs` (backend JSON, seul à toucher aux fichiers JSON), `sqlite.rs` (backend SQLite, feature `sqlite`, serveur seulement : un `scrat.db`, WAL, une transaction par écriture, copies quotidiennes, `VACUUM INTO`), `audit.rs` (orphelins et doublons, communs à la migration et à la restauration), `migrate.rs` (JSON → SQLite : `Instance`, empreinte, point de synchronisation, import vérifié, ouverture du serveur, `--dump-json`, `--restore-db`, purge), `contract.rs` (tests : les mêmes scénarios sur les deux backends) |
| `cli.rs`, `verify.rs` | choix du stockage au démarrage (`SCRAT_STORAGE=json\|sqlite`, json par défaut) et commandes d'exploitation de `scrat-server` (`--verify-storage`, `--migrate-storage`, `--dump-json`, `--backup-db`, `--restore-db`, `--print-login-url`, `--purge-orphans`) ; le vérificateur compare les agrégats puis les tableaux de bord (`commands::frozen_inputs` + `assemble_dashboard`) des deux stores |
| `ctx.rs` | `AppCtx` : store + cours en direct + cache des clôtures, construit par `scrat-server` |
| `backup.rs` | export d'une instance en un fichier, restauration validée |
| `commands/mod.rs` | `build_dashboard_data` : tout ce que l'écran principal affiche, en un appel (`/api/all/{profil}`) = `gather_inputs` (stockage, cours, caches, écritures du propriétaire) + `assemble_dashboard` (calcul pur sur des entrées figées) |
| `history.rs`, `aggregation.rs`, `projection.rs`, `net_worth.rs`, `allocation.rs` | calculs : courbes journalières, rendements (TRI), projections, patrimoine net, répartition |
| `plans.rs` | versements programmés et DCA, pur : échéances dues (une par mois depuis le début, aucune dans un mois déjà enregistré ni en pause), frais (préréglages datés `src/rules/broker_fees.json`, ou saisis), proposition d'une échéance (clôture du jour ou la dernière avant, parts entières sur PEA, PEA-PME et CTO, fractionnaires ailleurs, reste en espèces) |
| `loans.rs`, `property_equity.rs` | prêts amortis (échéancier, CRD à une date, assurance par périodes, validations) ; CRD et valeur nette d'un bien à une date, seul point d'accès côté serveur (échéancier des prêts du bien, sinon relevés) |
| `envelopes.rs`, `tax.rs`, `exit_tax.rs` | règles fiscales françaises (plafonds, PER, ancienneté, fiscalité de sortie) |
| `quotes.rs`, `price_history.rs` | cours Yahoo Finance (cache 60 s, boucle de fond) et historique des prix |
| `lib.rs`, `commands/offline_cache.rs` | app Tauri (fenêtre, menu) ; ses seules commandes = cache hors ligne du client iOS, aucune donnée lue ni écrite |

Prêts (propriétaire seulement, une écriture par geste ; taux en décimal, 0,035 = 3,5 %) :

| Route | Corps | Rend |
|-------|-------|------|
| `POST /api/loan/{profil}` | `{loan: {label, kind: amortissable\|in_fine, principal, annual_rate, duration_months, start_date, first_payment_date, deferral_months?, deferral_kind?: partiel\|total}, targets: [{profile_id, property_id}], insurance?: [période]}` — `targets` contient un bien du profil ; bien commun : un par copie | le prêt (copie du profil) |
| `PUT` / `DELETE /api/loan/{profil}/{id}` | `{loan: {…}}` / — : dans chaque copie | le prêt / `true` |
| `POST /api/loan-adjustment/{profil}` | `{loan_id, date, outstanding}` (restant dû lu à la banque, date passée) | la correction |
| `DELETE /api/loan-adjustment/{profil}/{id}` | — | `true` |
| `POST /api/loan-insurance/{profil}` | `{loan_id, start_date, label, mode: fixed\|rate_on_crd, monthly?, annual_rate?}` | la période |
| `PUT` / `DELETE /api/loan-insurance/{profil}/{id}` | période sans `loan_id` / — | la période / `true` |

Biens (un bien commun = une copie par profil propriétaire, reliées par le libellé normalisé :
`normalizeLabel` côté front, `property_ops::property_key` côté serveur, même règle — trim, NFD, marques
U+0300–U+036F retirées, minuscules ; parts en fraction, 0,55 = 55 %) :

| Route | Corps | Rend |
|-------|-------|------|
| `POST /api/property/{profil}` | `{label, purchase_price, owners: [{profile_id, share}]}` — le profil en fait partie, une copie chacun ; déjà saisi par des membres du foyer tous listés : rejoint (leurs copies prennent leur part, les autres propriétaires reçoivent une copie complète), sinon 409 « Eva a déjà « Studio » : indique aussi sa part. » ; ancien corps `{label, purchase_price, share}` gardé (app Mac installée) : la copie du profil seule, 409 si le profil a déjà ce libellé normalisé ou si le bien dépasserait 100 % dans le foyer | la copie du profil |
| `GET /api/property/{profil}/{id}` | — | `{label, purchase_price, owners: [{profile_id, property_id, share, statements, loans}], members, modified_at}` (copie du profil, `modified_at` le plus récent des copies ; propriétaire seulement) |
| `PUT /api/property/{profil}/{id}` | comme `POST`, plus `seen: {copies: [{profile_id, property_id}], modified_at}` tel que lu par `GET` (copies ou `modified_at` changés depuis → 409 « Le bien a changé, rouvre la fiche. ») : libellé et prix dans chaque copie s'ils changent, quote-part de chacun ; un nouveau propriétaire reçoit les relevés (ids neufs ; un relevé du journal entre dans son opération, chez chaque profil qui l'enregistre) et les prêts (mêmes ids) du bien du profil ; un co-déclarant retiré perd sa copie, ses relevés et ses prêts, et sa copie quitte les opérations des autres journaux. `detach: true` (« Séparer les biens », homonymes saisis chacun de son côté) : seule la copie du profil est renommée (nouveau libellé normalisé obligatoire, 409 s'il est pris ou si un prêt est commun), aucune autre n'est retirée, chaque relevé commun ne vise plus que la copie de son journal | la copie du profil, `null` s'il n'est plus propriétaire |

Refus : nom vide, prix ≤ 0, aucun propriétaire, part hors de (0, 100 %], total > 100 % (le reste peut
être hors foyer), propriétaire hors du foyer du profil (400) ; un autre bien du même libellé normalisé
chez un membre du foyer, ou deux copies du bien chez un même membre (409).

`/api/all` : `loans: [{loan, adjustments, insurance_periods, view}]` (`view` = `LoanView` : mensualité,
fin, CRD du jour, capital remboursé, intérêts et assurance payés, coût total, échéancier) ;
`property_updates[].crd` = CRD effectif à leur date et `crd_source` (`pret` | `releve`), de même pour
`net_worth.properties[]` au jour du calcul.

Versements programmés (écritures : propriétaire seulement ; une échéance n'est enregistrée que confirmée
ou passée, les dues sont calculées) :

| Route | Corps | Rend |
|-------|-------|------|
| `GET /api/plans/{profil}` | — | `{plans, occurrences, due}` (échéances dues et leur proposition, sur le cache des clôtures) |
| `POST /api/plans/{profil}` | `{account_id, kind: deposit\|buy, amount, day_of_month: 1–28 ou 0 (dernier jour), start_date, end_date?, paused?, position_id? (achat), fees?: {preset?, fixed, pct, min}, label?}` | le plan |
| `PUT` / `DELETE /api/plans/{profil}/{id}` | le plan / — (ses échéances enregistrées partent, ses opérations restent) | le plan / `true` |
| `POST /api/plans/{profil}/{id}/confirm` | `{date, overrides?: {price?, shares?, fees?}}` — la date doit être due | `{occurrence, operation}` |
| `POST /api/plans/{profil}/{id}/skip` | `{date}` | l'échéance passée |
| `POST /api/plans/{profil}/{id}/unskip` | `{date}` — « Annuler » après « Pas cette fois » (404 sans échéance passée, 409 si elle est confirmée) | `true` |
| `POST /api/plan-confirmations/{profil}` | `{items: [{profile_id?, plan_id, date, overrides?}]}` — « Tout confirmer », plusieurs profils en foyer, tout ou rien | `[{occurrence, operation}]` |

Confirmer un achat = un seul `buy` (versement du montant, parts, cours, `fees` réglés avec l'ordre et
comptés dans le PRU, versement PER déduit) ; parts = le plus que le montant paie avec les frais de
l'**ordre exécuté** (barème et plafond PEA sur l'ordre) ; aucune part achetable = un versement seul ;
cours inconnu, ou dernière clôture de plus de 5 jours ouvrés avant l'échéance = à saisir (400). Le front
renvoie cours, parts et frais affichés en `overrides` : ce qui est enregistré est ce qui était montré.
Une échéance avant un solde constaté du compte (relevé, correction, saisie d'avant le journal) ou, pour
un achat, avant le début de l'historique des parts est `covered_by` : déjà comptée, refusée à la
confirmation (400), réglée par « Pas cette fois » ; un relevé le jour même = `statement_same_day`.
Supprimer l'opération confirmée (ou la remplacer) retire l'échéance : elle redevient due ; supprimer
l'achat qui avait ouvert la ligne d'un achat programmé retire le plan avec la ligne (l'audit signale un
plan sans sa ligne). Reprendre un plan en pause le fait repartir du jour. `/api/all` : `plans` et
`due_occurrences` (`[{plan_id, account_id, kind, date, amount, proposal: {position_id?, price,
price_date, shares, fees, cost, remainder}, covered_by?: {kind: statement|shares_history, date?},
statement_same_day?}]`).

## Frontend (`src`)

- `main.tsx` choisit le démarrage (web : code d'accès dans l'URL ou le stockage local ; macOS : URL du
  serveur configurée), puis monte `App.tsx`.
- `AppDataContext.tsx` charge profils et données, gère le profil courant et la vue cumulée multi-profils.
- `command-map.ts` est le manifeste typé des commandes ; `web-invoke.ts` les route vers `web-api.ts`.
  **Règle des couches** : une nouvelle commande = entrée dans `CommandMap` + gestionnaire dans
  `web-invoke.ts` + fonction `web-api.ts` + route `web_server.rs` (+ `WRITES` dans `ios-invoke.ts` si
  elle modifie des données). `src/__tests__/command-wiring.test.ts` invoque chaque commande et vérifie
  que ses requêtes correspondent à une route de `build_router`.
- Écritures des comptes et des biens : `utils/operations.ts` construit les opérations (`Op`) et les envoie
  en **une requête par geste** (`apply_operation`, `update_operation`, `delete_operation`) ; en vue foyer,
  au profil du titulaire, ids locaux. Le journal d'un compte (`utils/accountHistory.ts`) fait une ligne
  par opération, modifiable ou supprimable ; les saisies d'avant le journal sont reconstituées et se
  suppriment par l'ancienne route. Refus du serveur (400/409) montrés tels quels, sauf « espèces
  changées entre-temps » → « recharge la page ». La démo (`demo/demoInvoke.ts`) applique les mêmes
  opérations en mémoire.
- Valeur et CRD d'un bien : **seul point d'accès** `utils/propertyEquity.ts` (`crdAt`, `valueAt`,
  `principalAt`, `currentOf`, `propertyCurve`, `equityAt`, `monthlyRepayments`). Avec un prêt, le CRD
  vient des échéanciers rendus par `/api/all` (`loans[].view`, recalés par les corrections) ; la courbe
  suit `history.rs::equity_series` point pour point, d'où une décomposition sans résidu ; les
  projections remboursent mois par mois jusqu'à la dernière échéance. `src/__tests__/crd-access.test.ts`
  refuse toute autre lecture de `PropertyUpdate.crd` / `PropertySummary.crd`. Le front recalcule un
  échéancier (aperçu du formulaire, démo) avec `utils/loans.ts`, comparé au serveur sur
  `src/utils/__tests__/fixtures/loans.golden.json` (écrit par `src-tauri/tests/loan_golden.rs`).
- Versements programmés : `utils/plans.ts` refait le calcul de `plans.rs` (échéances, barèmes, proposition)
  pour l'aperçu d'une correction et la démo, choisit les préréglages de frais selon le courtier lu dans le
  nom du compte, et envoie chaque geste en **une requête** (`add/update/delete_plan`,
  `confirm_plan_occurrence`, `skip_plan_occurrence`, `unskip_plan_occurrence`, `confirm_plan_occurrences`),
  avec un toast « Annuler » après Confirmer et « Pas cette fois ». Accueil : carte
  « À confirmer » (`components/home/DueCard.tsx`) seulement s'il y a des échéances dues, pastille sur
  l'onglet Accueil ; fiche compte : carte « Programmés » (`PlansCard.tsx`, `PlanSheet.tsx`) dès qu'il y a
  un plan, le premier se programme depuis « Gérer le compte ». Les plans actifs d'un compte remplacent
  son rythme moyen (`withPlans` : moyenne des 12 prochaines échéances, fin comprise ; un achat sans sa
  ligne ne compte pas) dans Objectifs (une puce dit lequel), la carte objectif de la fiche compte et
  l'alerte « livret presque plein ».
- Propriétaires d'un bien (`components/patrimoine/PropertySheets.tsx`, `PropertyOwnersEditor.tsx`,
  règles dans `utils/propertyOwners.ts`) : création et « Modifier le bien » (profil et foyer, depuis la
  copie affichée), une part par membre du foyer, dans l'ordre des profils ; retirer un propriétaire se
  confirme par « Supprimer » (jamais par Entrée ni par le clic qui ouvre la confirmation) ; la fiche renvoie
  ce qu'elle a lu (`seen`) et se relit sur un 409. En vue profil, la fiche bien lit ses propriétaires et
  montre les autres en chips (« Sam · 50 % »), qui ouvrent « Modifier le bien ». Après une écriture qui
  touche d'autres profils (bien, prêt), leurs résumés du sélecteur sont oubliés (`forgetSummaries`).
- Prêts sur la fiche bien (`components/patrimoine/LoansSection.tsx`, `LoanSheets.tsx`) : une carte par
  prêt, échéancier par année, une requête par geste (`add_loan`, `update_loan`, `delete_loan`,
  `add/delete_loan_adjustment`, `add/update/delete_loan_insurance`). Avec un prêt, « Mettre à jour » et
  Faire le point ne demandent que la valeur.
- Les réglages de profils et de données sont des composants autonomes (`components/settings/`).
- Taux des livrets réglementés : `src/rules/regulated_rates.json` (périodes datées, sources), lu par
  `utils/livrets.ts` (taux en vigueur, intérêts par quinzaine, revenus mensuels, livrets de la
  projection). Une révision de taux (1er février, 1er août) = une période de plus dans le JSON.

## Invariants

1. Le serveur ne sème **jamais** de données : ni profil, ni compte d'exemple.
2. Un id de profil est un nom de dossier validé (`validate_profile_id`), jamais un chemin.
3. Un fichier d'un format plus récent que le serveur est refusé, jamais réécrit.
4. Supprimer ou restaurer **déplace** l'existant (`_trash/`, `_backups/`), n'efface rien.
5. Les montants s'affichent via `useMoney()` (mode discret), jamais via un formateur direct.
6. Le passage à SQLite ne modifie jamais les JSON ; une base qui ne redonne pas exactement les JSON
   n'est pas installée ; aucun import au démarrage ; chaque mode refuse de démarrer sur des données
   périmées (json : base avec des écritures absentes des JSON ; sqlite : JSON modifiés depuis la
   synchronisation).
