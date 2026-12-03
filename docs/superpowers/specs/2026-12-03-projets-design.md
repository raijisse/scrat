# Projets d'épargne — design

Date : 2026-12-03 · Statut : à valider par Régis · Remplace la version de novembre
(commit `1b9c2af`, interface retirée le 27/11, stockage format 9 gardé)

---

## 1. Intention

Un projet, c'est une somme qu'on veut avoir de côté pour une chose précise : une
montre, un voyage, l'apport d'une maison. Scrat répond à deux questions :

- **combien mettre de côté chaque mois** pour l'avoir à la date choisie ;
- **quand on l'aura** au rythme qu'on s'est fixé.

**Pourquoi refaire.** La version de novembre répartissait seule l'argent du
patrimoine entre les projets (ordre des dates, retrait au moindre impôt) et
intégrait la revente de la maison de Régis. Régis l'a jugée trop propre à son cas :
« des gens auront envie de mettre "montre" simplement ». Scrat doit rester
générique (code possiblement publié en AGPL).

**L'idée retenue (avec Régis, 01→03/12).** C'est l'utilisateur qui décide quel
argent sert à quoi, en le *mettant de côté* : une étiquette posée sur une partie
d'un compte, sans aucun mouvement à la banque. Un euro ne peut porter qu'une
étiquette. C'est exactement le principe des « piggy banks » de Firefly III,
éprouvé par sa communauté ; on y ajoute la réserve, la mise de côté mensuelle et
le foyer.

## 2. Vocabulaire (tel que décidé)

| Mot | Sens |
|---|---|
| **Projet** | Nom, montant cible, date facultative (mois + année). |
| **Mis de côté** (une *part*) | La somme d'un compte réservée à un projet. Un projet peut avoir des parts sur plusieurs comptes. |
| **Mise de côté mensuelle** | Montant ajouté chaque mois à une part, tout seul (versement programmé *virtuel*), dès que l'argent est déclaré. |
| **Réserve** | Somme fixe que l'utilisateur ne veut jamais dépenser, quels que soient les projets (ex. 20 000 € « pour voir venir »). |
| **Disponible** | Ce qui reste au-delà de la réserve et des parts. **Jamais négatif** : à 0, la ligne n'apparaît pas. |

Régis : « si c'est négatif c'est qu'il n'est pas disponible ». Un manque ne
s'affiche donc jamais comme un disponible négatif (voir §5.4).

## 3. Objectifs, non-objectifs, anti-objectifs

**Objectifs**
- Saisir un projet en quelques secondes ; le cas « montre » doit rester trivial.
- Répondre aux deux questions (€/mois pour la date ; date au rythme choisi).
- Empêcher qu'un même euro serve deux projets.
- Protéger la réserve : les projets ne prennent que ce qui la dépasse.
- Fonctionner à deux (foyer).

**Non-objectifs**
- Aucun choix automatique de l'argent par Scrat (c'était la version de novembre).
- Aucune fiscalité de retrait par projet (la page Fiscalité garde « Si tout était
  retiré aujourd'hui »).
- Aucune étape dans « Faire le point » (refusé par Régis).
- Pas de mécanisme de revente d'un bien : on saisit le montant net à épargner.
- Pas d'anticipation des projets dans la projection long terme (§5.7).

**Anti-objectifs (échec même si « ça marche »)**
- Une vue budget, des catégories de dépenses, des flux de trésorerie.
- Du texte explicatif à l'écran ; un chiffre négatif présenté comme disponible.
- Une logique taillée pour la maison de Régis.
- Une part qui change en silence (Scrat signale, l'utilisateur décide).

## 4. Approches

| | Approche | Ce qu'elle implique | Verdict |
|---|---|---|---|
| **1** | **Parts recalculées** | On stocke l'intention (pour chaque part : montant de départ, mensualité, mois de départ). À chaque affichage, Scrat calcule la part prévue à la dernière saisie et la limite à l'argent déclaré (§5.2). Toute modification repart de la part actuelle. | **Choisie par Régis.** Toujours juste après la correction d'un solde ; rien ne tourne sur le serveur ; aucun rejeu des mois passés. Limite : pas d'historique détaillé avant la dernière modification. |
| 2 | Journal mensuel | Le serveur écrit chaque mois « +167 € Montre » ; une prime = une ligne. | Écartée : tâche mensuelle + rattrapage après panne ; une ligne écrite ne suit pas la correction d'un solde passé. |
| 3 | Moteur de novembre + étiquettes | Répartition automatique au moindre impôt, étiquettes par-dessus. | Écartée : Régis veut décider lui-même. |

Même logique que le reste de Scrat (courbes, objectifs) : tout se recalcule depuis
les saisies.

## 5. Comportement

### 5.1 Modèle de données (format SQLite 10)

Migration 9 → 10, avec la copie automatique de la base avant mise à niveau
(mécanisme existant).

- `projects` (reconstruite, SQLite ne sait pas retirer un `NOT NULL`) :
  - `month` devient **facultatif** (projet sans date) ;
  - `keeps_value` reste ; **par défaut 1** (« conservé ») ;
  - ajout `status` (`active` | `done`) et `done_at` ;
  - `shared` reste : 1 = projet du foyer, rangé une seule fois, chez la personne
    qui l'a créé.
  - Les lignes v9 existantes sont gardées telles quelles (`status = active`).
- **Nouvelle table `project_parts`** : `profile_id` = **titulaire du compte**
  (c'est chez lui que la part s'écrit), `project_profile_id` + `project_id` (le
  projet, rangé chez l'autre pour un projet commun créé par lui), `account_id`
  (un compte du titulaire), `base_amount`, `base_month` (« AAAA-MM »),
  `monthly` (≥ 0), `modified_at`. Clé : titulaire + compte + projet (une part
  par compte et par projet).
- Réserve : `profile_settings.project_reserve` (existe déjà en v9), **une par
  personne**.

Écritures : routes `owner` comme aujourd'hui (`require_owner`). Une part s'écrit
depuis la vue de la personne, **sur ses propres comptes seulement** (§5.8).
Câblage sur les 4 couches (cf. mémoire « mobile route wiring ») :
`command-map.ts`, `web-invoke.ts`, `web-api.ts`, route Axum, `ios-invoke.ts`,
`demoInvoke.ts`.

### 5.2 Le calcul (pur, front, remplace `src/utils/projects.ts`)

Règle de Régis (03/12) : « on ne peut pas avoir de l'argent dispo pour un projet
s'il n'est pas déclaré ».

Entrées : valeur actuelle de chaque compte (dernier solde saisi ; titres compris
pour un compte à lignes), mois de sa dernière saisie, projets, parts, réserve.
Aucune écriture, aucun rejeu des mois passés.

1. **Part prévue** = `base_amount` + `monthly` × mois écoulés entre
   `base_month` et le mois de la **dernière saisie du compte** ; jamais plus que
   ce qui manque au projet. Un mois pas encore saisi ne compte pas ; il compte
   dès la saisie suivante (rien ne se perd, aucun faux retard).
2. **Réserve d'abord** : elle se compte sur l'épargne disponible tout de suite
   — livret A, LDDS, LEP (+ livrets génériques, voir §7) — **en groupe**, pas
   compte par compte.
3. **Puis les parts** : l'argent déclaré au-dessus de la réserve va aux parts
   prévues, jamais au-delà. S'il ne suffit pas : le projet à la date la plus
   proche d'abord, projets sans date en dernier, puis ordre de création.
4. Ce qui reste = **disponible** (≥ 0) ; ce qui manque = §5.4.

Exemple : en décembre, Livret A 21 000 €, réserve 20 000 €, montre 1 000 € +
200 €/mois. Rien saisi en janvier → montre 1 000 €, pas de retard. Solde saisi
en février 21 400 € → montre 1 400 €. Saisi à 21 200 € → montre 1 200 €, il
manque 200 €.

Résultats :
- `part` de chaque projet sur chaque compte ; `progress` = somme des parts ;
- **€/mois pour tenir la date** = (cible − parts) ÷ mois restants (arrondi aux
  10 € du dessus, comme l'effort actuel) ;
- **date au rythme choisi** = mois où parts + mensualités atteignent la cible ;
- **retard** : si la date d'arrivée dépasse la date voulue ;
- `disponible` par compte (≥ 0) ; `manque` du groupe (§5.4).

### 5.3 Saisie

- Créer un projet : nom, montant, date facultative, et ses parts (compte +
  montant déjà de côté + mensualité). Scrat **propose** la mensualité qui tient la
  date ; un autre montant donne la date d'arrivée.
- **Une part ne peut pas dépasser ce qui est disponible au-dessus de la réserve**
  au moment de la saisie : saisie refusée, avec le maximum possible
  (« 2 950 € au plus sur ce compte »). C'est la règle qui empêche les doublons.
- Ajouter ou retirer à la main (une prime) et changer la mensualité :
  `base_amount` = part actuelle ± ajustement, `base_month` = mois de la dernière
  saisie du compte.
- Réserve : un montant, réglé dans le bloc Projets.

### 5.4 Quand l'argent manque

L'argent déclaré peut ne pas couvrir la réserve et les parts prévues : retrait,
PEA qui chute, ou moins épargné que prévu.
- aucun disponible négatif ; la réserve reste servie d'abord, puis les projets
  les plus proches ; les plus lointains reçoivent moins (leur date recule) ;
- **« À surveiller »** (moteur `src/utils/alerts.ts`, ton `warn`) :
  « Livrets : il manque 3 050 € pour ta réserve et tes projets » ;
- l'utilisateur décide : réduire un projet ou baisser la réserve ;
- les nouvelles épargnes comblent d'abord le manque.

Signal d'appoint : si le disponible baisse mois après mois, c'est qu'on promet
plus qu'on n'épargne. Le projet le montre par son **retard** (date qui recule).

### 5.5 À la date : « C'est fait ? »

Quand la date du projet est atteinte (ou la cible, pour un projet sans date), sa
carte demande « C'est fait ? ». Deux réponses :
- **Dépensé** → **demande de confirmation**, puis : chaque compte qui porte une
  part reçoit un **retrait** du montant de la part (nouvelle saisie : solde −
  part, versement −part, à la date du jour) ; le projet passe `done` et **sa
  ligne disparaît**. (Régis : « je m'attends à ce que la ligne disparaisse, et le
  compte soit déduit d'autant (avec une demande de confirmation !) ».)
  Projet commun : la confirmation liste les comptes des deux personnes ; chaque
  retrait s'écrit chez le titulaire du compte.
- **Conservé** → les parts sont libérées (l'argent redevient disponible, prêt pour
  d'autres projets) ; le projet passe `done` et sa ligne disparaît.

### 5.6 Où ça vit

- **Objectifs** : un 3ᵉ bloc « Projets », après le long terme et l'année. En tête :
  la réserve. Puis une carte par projet.
- **Page d'un compte** : la répartition, seulement si le compte compte dans la
  réserve ou porte une part.
- **« À surveiller »** : le manque (§5.4) et les projets arrivés à leur date
  (« C'est fait ? »).

Esquisses (texte seul, pas de phrase explicative) :

```
Projets                                   Réserve 20 000 €
┌───────────────────────────────────────────────────────┐
│ Montre                              1 000 / 5 000 €    │
│ ████░░░░░░░░░░░░  déc. 2028 · 167 €/mois               │
├───────────────────────────────────────────────────────┤
│ Maison                              1 950 / 30 000 €   │
│ █░░░░░░░░░░░░░░░  mars 2032 · 400 €/mois               │
│                   521 €/mois pour déc. 2030             │
└───────────────────────────────────────────────────────┘

Livret A                                    22 950 €
  Réserve                                   20 000 €
  Montre                                     1 000 €
  Maison                                     1 950 €
```

### 5.7 Projection long terme et objectif de l'année

- Par défaut l'argent d'un projet est **conservé** : la projection ne change pas.
  Régis : « ça permet de réorienter sur de nouveaux projets si besoin ».
- Un projet **dépensé** devient un vrai retrait le jour où on le confirme : la
  réalité rejoint alors la projection, sans anticipation.
- La mise de côté ne change pas l'épargne de l'année (c'est une étiquette).

### 5.8 Foyer

Décidé avec Régis (03/12) :
- **Chacun met de côté depuis sa vue, sur ses propres comptes.** Personne ne met
  de côté sur le compte de l'autre : même règle que pour toute saisie, faite
  chez le titulaire du compte. Raison : une vue perso ne voit pas ce que l'autre
  a déjà mis de côté sur ses comptes, donc le même euro pourrait porter deux
  étiquettes.
- **Un projet commun se crée une seule fois.** Chaque vue perso le montre avec le
  total et sa propre contribution ; la vue foyer, avec le total.
- La réserve est **par personne**, comptée sur ses propres livrets ; la vue foyer
  additionne.

Comment :
- Le moteur tourne **par personne** (ses comptes, sa réserve, ses parts, projets
  communs compris). Un projet commun additionne les parts des deux.
- Pour ce total, la vue perso lit aussi les données de l'autre membre du foyer
  (un appel `get_all_data` de plus, comme la vue foyer) ; rien ne s'y écrit.
- Les ids préfixés de la vue fusionnée (`mergeProfiles.ts`) s'appliquent aussi aux
  parts.

## 6. Tests attendus

- Moteur : l'exemple de Régis (Livret A 22 950 €, réserve 20 000 €, montre et
  maison) ; mois sans saisie (ni retard ni alerte), puis rattrapage à la saisie
  suivante ; ordre par date ; cible atteinte ; correction d'un solde qui change
  les parts ; manque après une baisse ; projet sans date ; foyer (part refusée sur le compte de l'autre ;
  projet commun vu des deux vues perso avec le même total).
- Saisie : refus au-delà du disponible, avec le maximum.
- « Dépensé » : confirmation, retrait sur chaque compte, projet masqué.
- Migration 9 → 10 : lignes v9 gardées, `month` nul accepté, copie avant migration.
- Routes : écriture refusée hors `owner` ; aller-retour sur les 4 couches.
- Démo (camille/sam) : fixtures à jour, captures uniquement avec ces profils.

## 7. Laissé au constructeur (mes choix, à corriger si besoin)

- **Livrets de la réserve** : livret A, LDDS, LEP, plus les comptes `other` dont
  la classe d'actifs est `cash`. Le PEL n'en fait pas partie (bloqué).
- **« Dépensé » sur un compte à lignes** (PEA, assurance-vie) : si les espèces ne
  couvrent pas la part, Scrat ouvre d'abord « Vendre » au lieu d'inscrire un
  retrait impossible.
- **Projet `done`** : gardé en base, masqué ; pas d'écran « Réalisés » pour l'instant.
- **Retard** : affiché par la date d'arrivée seule, pas par un texte.
- Arrondi des mensualités proposées : aux 10 € du dessus.
- Le moteur vit côté front (comme `goalModel`) ; le serveur ne fait que stocker.
- **Réserve sur un compte** : au plus ce qui reste sur ce compte, et au plus ce
  qui reste à couvrir pour le groupe des livrets.
- **Projet commun** : son nom, son montant et sa date se modifient depuis l'une
  ou l'autre vue perso ; seules les parts restent chez leur titulaire.
