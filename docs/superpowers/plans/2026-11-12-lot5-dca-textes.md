# Plan — Lot 5 : versements programmés + DCA, passe « moins de texte »

Prérequis : opérations atomiques (C1, C2) et prêt (D1, D2) fusionnés. Critère du lot : moins de saisie
manuelle. Comptes de Régis : BoursoBank (PEA, CTO) et Linxea/Lucya (assurance-vie, PER).

## 1. Versements programmés et DCA

Décisions de Régis (2026-11-12) :
- Le jour venu, Scrat **propose** l'opération et l'utilisateur **confirme d'un geste**. Rien n'est
  enregistré sans confirmation.
- Les frais sont connus : préréglages BoursoBank et Linxea, ou saisie libre.

Modèle (SCHEMA_VERSION et DDL suivants, migration JSON et SQLite en place, comme C1/D1) :

```rust
pub struct RecurringPlan { id, account_id, kind /* deposit | buy */, amount /* € par échéance */,
  day_of_month /* 1–28, ou 0 = dernier jour */, start_date, end_date: Option, paused: bool,
  position_id: Option /* buy */, fees: FeeModel, label, modified_at }
pub struct FeeModel { preset: Option<String>, fixed: f64, pct: f64, min: f64 }
pub struct PlanOccurrence { plan_id, date, status /* confirmed | skipped */, operation_id: Option }
```

- Échéances dues = dates du plan entre `start_date` et aujourd'hui sans occurrence enregistrée.
  Calculées par le serveur, jamais stockées tant qu'elles ne sont pas confirmées ou passées.
- Proposition d'un achat : cours de clôture du jour de l'échéance (sinon dernière clôture connue),
  frais = max(min, fixed + pct × montant). Le nombre de parts est `floor((montant − frais) / cours)`
  sur PEA et CTO (parts entières) et fractionnaire sur assurance-vie et PER. Le reliquat reste en
  espèces.
- Confirmer = un seul `POST /api/operation` (versement + achat), avec l'occurrence liée dans la même
  transaction. Cours, parts et frais restent modifiables avant de confirmer. « Pas cette fois » enregistre
  l'occurrence comme passée.
- Supprimer l'opération confirmée remet l'échéance en proposition.
- Routes : `GET/POST/PUT/DELETE /api/plans/{profile}`, `POST /api/plans/{profile}/{id}/confirm`,
  `POST /api/plans/{profile}/{id}/skip`. Le tableau de bord expose `plans` et `due_occurrences`.
- Préréglages de frais : fichier daté `src/rules/broker_fees.json`, comme `regulated_rates.json`.
  Chaque entrée a une source et une date de relevé. Les ordres sur une assurance-vie et un PER Linxea
  coûtent 0 € (les frais de gestion annuels sont hors du DCA). Grilles BoursoBank à vérifier à la source
  et à dater.

Serveur fait (E1, 12/11, format 4) — précisions par rapport au texte ci-dessus :
- Une échéance par mois : un mois qui a déjà une échéance confirmée ou passée n'est pas reproposé (changer
  le jour du plan ne redemande pas un mois réglé) ; supprimer l'opération confirmée remet la sienne en
  proposition.
- Reprendre un plan en pause le fait repartir du jour : les mois de la pause ne sont pas proposés.
- Préréglages : un barème par tranches avec un plafond (PEA : 0,5 % de l'ordre), évalué sur l'ordre
  exécuté (correctif de la revue, ci-dessous) ; la saisie libre : max(min, fixed + pct × ordre). Retenus, à la source et datés :
  BoursoBank (brochure du 5 octobre 2026 : Découverte, Classic, Trader, Ultimate Trader, ETF
  Boursomarkets à 0 €, Plan d'épargne à 0 €), Linxea Spirit 2, Avenir 2, Spirit PER (0 % sur versement,
  ETF 0,06 % ou 0,1 %), Lucya Cardif et Lucya Cardif PER (0 % sur versement, ETF 0,10 % maximum).
- Un achat confirmé est une seule opération `buy` (versement du montant, `fees` réglés avec l'ordre et
  comptés dans le PRU, versement PER déduit) ; aucune part achetable : un versement seul ; cours inconnu :
  à saisir.

Front fait (E2, 12/11) — précisions par rapport au texte ci-dessous :
- « Tout confirmer » est un geste, donc une requête : `POST /api/plan-confirmations/{profile}` confirme
  les échéances dans la même écriture (plusieurs profils en vue foyer), tout ou rien.
- Accueil : une ligne par échéance (compte, date avec l'année, parts × cours, frais, montant), cours,
  parts et frais corrigeables sur la ligne (les parts suivent le cours comme au serveur) ; cours inconnu :
  à saisir avant de confirmer. Rien pour un lien de partage.
- Fiche compte : pas de carte sans plan (densité) ; le premier se programme depuis « Gérer le compte ».
  Un nouveau plan part du jour (rien de passé n'est proposé). Préréglages : ceux du courtier lu dans le
  nom du compte (BoursoBank, Linxea, Lucya/Cardif), sinon saisie libre (fixe et %).
- Objectifs : compte par compte, les plans actifs remplacent le rythme moyen ; un compte sans plan garde
  le sien. Puce : « Apports : programmés », « programmés + rythme moyen » ou « rythme moyen ».
- Démo : chez Camille, un achat mensuel de 750 € de CW8 sur le PEA (frais saisis) et un versement mensuel
  de 150 € sur l'assurance-vie Linxea, une échéance due chacun à l'ouverture ; export au format 4.

Correctifs de la revue adverse (12/11, branche `step-up/lot5-fix`, base `feat/step-up-communaute` fusionnée) :
- Une échéance avant un solde constaté du compte (relevé, correction, saisie d'avant le journal), ou, pour
  un achat, avant le début de l'historique des parts, est **déjà comptée** (`covered_by`) : la carte dit
  « dans le relevé du … » et n'offre que « Pas cette fois » ; ni la pastille ni « Tout confirmer » ne la
  comptent ; le serveur la refuse (400). Un relevé le jour même de l'échéance est signalé
  (`statement_same_day`, « relevé le même jour »), confirmer reste possible.
- Frais : barème et plafond sur l'**ordre exécuté** (parts × cours), saisie libre comprise ; parts = le
  plus que le montant paie, frais de l'ordre compris (600 € à 350 € en PEA Découverte : 1 part, 1,75 €).
- Supprimer (ou refaire) l'achat qui avait ouvert la ligne d'un achat programmé retire le plan avec la
  ligne, dans la même écriture ; l'audit et `--verify-storage` signalent un plan sans sa ligne.
- Confirmer envoie le cours, les parts et les frais affichés : le serveur enregistre ce qui était montré.
- Une clôture de plus de 5 jours ouvrés avant l'échéance n'est pas proposée (cours à saisir) ; une
  clôture d'un autre jour est datée sur la carte (« cours du … »).
- « Pas cette fois » et Confirmer ont un toast « Annuler » (`POST /api/plans/{profile}/{id}/unskip`,
  suppression de l'opération). Non fait : reprendre un plan en pause repart toujours du jour (un mois
  laissé dû avant la pause n'est plus proposé) ; il faudrait dater la pause dans le modèle.
- Rythme : `withPlans` (moyenne des 12 prochaines échéances, fin comprise ; un achat sans sa ligne ne
  compte pas) sert aussi la carte objectif de la fiche compte et l'alerte « livret presque plein ».
- Textes : « Payé et restant dû · bien entier » et « depuis le … · bien entier » quand la quote-part est
  inférieure à 100 % ; cas de déblocage du PER et « estimé d'après tes relevés » derrière « i ».

Front :
- **Accueil** : carte « À confirmer » si des échéances sont dues, avec une ligne par échéance (compte,
  montant, parts × cours) et les boutons Confirmer et « Pas cette fois ». « Tout confirmer » apparaît dès
  2 échéances. Une pastille sur l'onglet donne le nombre d'échéances.
- **Fiche compte** : section « Programmés » pour ajouter, modifier, mettre en pause et supprimer un plan.
  Le formulaire est court : montant, jour, ligne (achat) et frais (préréglage ou libre).
- **Objectifs** : la projection prend les plans actifs comme apports mensuels quand il y en a ; sinon,
  le rythme moyen.
- **Démo** : un plan DCA mensuel avec une échéance due.

## 2. Passe « moins de texte »

Retour de Régis (2026-11-12) : « il y a trop de texte encore sur l'interface ». Règle par défaut :
aucun texte explicatif visible. Libellé et chiffre suffisent. Un sous-titre ou une aide ne reste que
s'il change une décision ; sinon il passe dans l'icône d'info ou disparaît. États vides et erreurs :
une phrase. Méthode :
1. Inventaire de chaque écran (démo, bureau 1440 et mobile 390) avec captures « avant ».
2. Coupes, avec les mots retirés comptés par écran.
3. Captures « après ».
4. Les tests qui vérifient des textes sont adaptés, pas supprimés.

Les nouveaux écrans des opérations et du prêt sont aussi concernés.

Passe faite (T, 12/11) — 41 écrans et feuilles de la démo, bureau et téléphone : −13 % de mots visibles
(4 958 → 4 322 au bureau, 3 713 → 3 227 au téléphone ; feuille Foyer fiscal 216 → 47, Réglages 154 → 102,
fiche bien 241 → 204, liste Patrimoine 240 → 187). 114 textes relevés : 38 retirés, 14 derrière l'icône
« i », 40 raccourcis, 22 gardés (règle fiscale ou légale, conséquence d'une suppression, effet chez un
co-propriétaire, format exigé).
- `CardHeader`, `Field` (Réglages, foyer) et `SettingRow` ont un prop `info` : l'icône suit le libellé,
  hors du titre ou du `<label>`, qui gardent leur nom accessible.
- Sous-titres de groupe et nom long de l'enveloppe retirés de Patrimoine ; formule de la part nette, coût
  total du prêt, « brut, estimé », hypothèses de projection et définitions du foyer fiscal derrière « i » ;
  états vides réduits à leur titre ; dates de décembre avec l'année.
- Aperçu « Changer d'assurance » : il affichait 0 € pour un prêt enregistré (l'id du prêt écrasait celui
  de l'aperçu, la période n'était plus appliquée) ; corrigé, 13,19 € à 0,08 % sur le prêt de démo.
