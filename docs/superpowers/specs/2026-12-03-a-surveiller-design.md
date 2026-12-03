# « À surveiller » : moins d'alertes, et une alerte touchée disparaît

Conception courte, 03/12/2026. Décisions de Régis prises dans le quiz « Tri de À surveiller » (registre des décisions, projet `scrat`, ids `scrat~asurv-t1~*`).

## Pourquoi

Régis trouve « À surveiller » trop bavard. Exemple qu'il donne : le rappel PER affiche le plafond restant alors qu'un versement programmé de 200 € part chaque mois. Et une alerte qu'il a touchée ne doit pas rester affichée.

## Ce qui change

### 1. Toute alerte touchée disparaît (G1)

- Aujourd'hui, seules les alertes « pour info » ont un « vu ». Désormais **chaque alerte a une clé de « vu »**.
  - Le mécanisme est celui qui existe déjà (`seenKey`, `useSeenInsights`) : un « vu » par personne de l'appareil, tenu par le serveur.
- L'alerte revient seulement si **la situation change**. Concrètement, la clé de l'alerte change. La partie qui change est donnée par alerte :

| Alerte | Ce qui la fait revenir |
|---|---|
| Rappel PER | Nouvelle année, ou 3 mois de plus sans versement sur le PER |
| Avis d'impôt (plafond PER) | Nouvelle année |
| Livret plein, presque plein, échéances, abattement d'assurance-vie, moins-values du CTO, PEA + PEA-PME | Inchangé : ces alertes ont déjà leur « vu » |
| « N infos à compléter » | Une nouvelle info manquante (la clé contient la liste des infos) |
| Projet : il manque | Le montant manquant change (clé arrondie à 10 €) |
| Projet : « C'est fait ? » | Rien : une fois vue, la carte Projets d'Objectifs garde le bouton |

« Tout voir » liste toujours tout, alertes vues comprises (inchangé).

### 2. Rappel PER (R1)

Le rappel « PER : X € déductibles avant le 31 déc. » et sa variante sans plafond (« PER : verser avant le 31 déc. ») ne sortent que si **les deux conditions** sont remplies pour les PER du foyer fiscal concerné :
- **aucun versement** sur ces PER depuis 3 mois ;
- **aucun versement programmé actif** sur ces PER, c'est-à-dire ni en pause, ni fini, ni encore à venir.

Les autres conditions actuelles restent : du plafond restant, et le dernier trimestre pour la variante sans plafond.

### 3. Alertes retirées ou resserrées

- **Soldes de plus de 2 mois (R5) : retirée.** « Faire le point » s'en charge déjà avec son compteur et sa carte sur l'Accueil.
- **Livret presque plein (R7)** : seulement s'il sera **plein dans les 3 mois** au rythme de ses versements. C'est le rythme déjà calculé : versements programmés, sinon rythme moyen. Sans rythme connu, l'alerte ne sort pas.
- **Échéances PEA 5 ans et assurance-vie 8 ans (R8)** : **3 mois avant**, au lieu de 12, puis au jour J (inchangé).

### 4. Gardées telles quelles (R2, R3, R4, R6)

- Avis d'impôt (plafond PER), une fois par an.
- Abattement d'assurance-vie dès octobre.
- Moins-values du CTO en décembre.
- Livret plein, avec le livret où verser ensuite.

### 5. « N infos à compléter » (R9)

- Les alertes « total versé à compléter », « date d'ouverture à compléter » et « revenus du foyer à compléter » deviennent **une seule alerte** : « N infos à compléter ».
  - Elle reste en ambre et garde le rang de l'actuelle « total versé ».
- Toucher l'alerte ouvre une **feuille « À compléter »**.
  - Une ligne par info, avec le même libellé qu'aujourd'hui (« PEA : date d'ouverture à compléter »).
  - Chaque ligne mène au même champ qu'aujourd'hui.
- Avec une seule info manquante, l'alerte garde son libellé actuel et mène directement au champ, sans feuille.

## Non-buts

- Pas de changement du nombre d'alertes visibles (4 sur ordinateur, 3 sur téléphone).
- Pas de nouvelle alerte. Celle du seuil d'un titre suivi viendra avec Marchés et suivra la règle 1.
- Pas de réglage par alerte (« ne plus jamais me montrer »).

## Contraintes

- Aucun texte explicatif dans l'interface ; dates avec l'année.
- Une alerte n'écrit rien : seul le « vu » est stocké, par le mécanisme existant.
- Tests : une règle = un test dans `src/utils/__tests__/alerts*.test.ts` ; le « vu » partout dans `alerts.lotA.test.ts` ou un nouveau fichier.

## Approches envisagées

1. **Clé de « vu » qui encode la situation (retenue)** : rien de nouveau à stocker ni côté serveur. On ne fait que choisir ce que contient la clé. Le nettoyage existant (`endedSeenKeys`) oublie déjà les clés des situations finies.
2. **« Vu » daté qui expire** : il faudrait stocker une date par « vu », donc changer le format de stockage. Écartée par G1 (Régis veut un retour sur changement, pas sur délai).

## Laissé au constructeur

- La forme exacte de chaque clé, en respectant le tableau ci-dessus.
- Comment la feuille « À compléter » s'ouvre depuis `InsightItem`. Par exemple : un `href` vers une ancre gérée par l'Accueil, ou un rappel `onOpen`.
