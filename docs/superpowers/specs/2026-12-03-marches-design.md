# Marchés v1 : suivre des titres avant d'investir

Conception du 03/12/2026. Régis a tranché l'essentiel (quiz « Portefeuille et watchlist », deux tours de maquettes, échanges du soir) puis : « Va jusqu'à l'implémentation de Marchés pour demain matin, prends les décisions que tu penses justes et on itèrera sur le résultat ». Les décisions marquées **(Claude)** sont les miennes, à revoir avec lui.

Maquette de référence : `scratchpad/watchlist/final/index.html` (maquette A, tour final).

## Pourquoi

Régis veut **suivre un titre quelques semaines ou mois avant d'investir** (quiz W1), dans une vue de type « trading board ». Il veut aussi voir ses lignes détenues au même endroit.

## Ce qui est décidé (Régis)

- **Une page « Marchés »**, jamais dans Patrimoine.
  - **Mac** : la barre latérale devient Accueil, Faire le point, Patrimoine, Marchés, Objectifs, Fiscalité & foyer, Abonnements.
  - **Téléphone** : la barre devient Accueil · Patrimoine · Point (au centre) · Objectifs · Plus. « Plus » ouvre Marchés, Fiscalité & foyer et Abonnements.
  - **Carte Marchés sur l'Accueil**, sous la courbe et juste au-dessus de « À surveiller ». Au plus 4 titres : d'abord ceux dont l'alerte est atteinte, puis ceux qui ont le plus bougé dans la journée. Pour chacun : nom, cours, variation du jour, mini-courbe. En bas, un lien vers Marchés.
- **Une watchlist par personne**, de 20 titres au plus. La vue foyer montre les deux.
- **Une ligne par titre** :
  - le cours, la variation du jour, la mini-courbe sur un an avec le seuil en pointillé, et l'alerte ;
  - pour un titre suivi, « Depuis le suivi » ;
  - pour un titre détenu, la plus-value additionnée sur tous les comptes où il est détenu, et la liste de ces comptes (« PEA · PER »).
- **Page d'un titre**, la même qu'il soit détenu ou suivi :
  - chandeliers avec les moyennes mobiles 20 et 50 jours, la ligne du seuil et celle du prix de revient ;
  - bulle au survol, et périodes 1M / 3M / 6M / 1A ;
  - 4 chiffres : variation sur 1 an, plus haut et plus bas sur 1 an, écart à la MM 50 ;
  - une carte Alerte, et une carte par compte qui détient le titre, avec un lien vers la page du compte qui ouvre la ligne ;
  - une carte Suivi (« Depuis le suivi ») pour un titre suivi.
- **Graphiques** : Recharts, déjà dans Scrat, sans bibliothèque de trading ni logo (quiz Q3).
- **Cours** : Yahoo seulement, pas d'Euronext (quiz Q4).
- **Alerte de seuil**, par personne, « sous » ou « au-dessus de » un prix.
  - **Atteinte**, elle apparaît dans « À surveiller » et suit la règle « une alerte touchée disparaît ».
  - **Sur le Mac**, une notification quand l'app est ouverte. Rien sur iPhone.
- Titres regroupés **par code exact** : un fonds de PER et l'ETF du PEA restent deux titres.

## Décisions prises seul (Claude)

1. **Vue foyer en lecture seule**, comme le reste de Scrat : suivre un titre ou régler une alerte se fait dans la vue d'une personne. Le bouton devient « Choisir le profil ».
2. **Une alerte par personne et par titre**, suivi ou détenu. On la règle depuis la page du titre.
3. **Cours du moment** : le cache de cours existant du serveur, rafraîchi toutes les 60 s, inclut désormais les titres suivis. La variation du jour vient de ce cache.
4. **Chandeliers** : un an de bougies quotidiennes demandé à Yahoo, gardé en mémoire sur le serveur et redemandé une fois par jour par titre. Rien n'est écrit sur disque.
5. **Devise** : celle du titre, telle que Yahoo la donne. La plus-value des lignes détenues reste celle de Scrat (en euros).
6. **« Depuis le suivi »** : variation entre la clôture du jour d'ajout (ou la suivante) et le dernier cours.
7. **Notification Mac** : vérification toutes les 15 minutes quand l'app est ouverte. Une seule notification par alerte et par jour.
8. **Démo** : camille suit 4 titres, sam 2. Les bougies sont générées de façon stable à partir du cours des fixtures, sans appel réseau. Une alerte atteinte pour montrer « À surveiller ».
9. **Liens de partage (lecture)** : ils voient Marchés et les chandeliers, sans écrire.
10. **Accès téléphone** : la feuille « Plus » ne porte que les trois entrées, sans texte. La recherche (palette) propose aussi Marchés.

## Stockage : format 11

- `AppData.watchlist: Vec<WatchItem>`, avec `WatchItem { ticker, label, added_at: NaiveDate, modified_at }`, dans l'ordre d'ajout.
- `AppData.price_alerts: Vec<PriceAlert>`, avec `PriceAlert { ticker, direction: "below" | "above", price, modified_at }`.
- **SQLite** `DDL_V11` : tables `watchlist` (clé : profil + ticker) et `price_alerts` (clé : profil + ticker). Copie « avant-schema-v11 » par le mécanisme existant.

## Routes

| Route | Effet |
|---|---|
| `POST /api/watchlist/{profile}` `{ticker, label}` | Suit un titre. 409 au-delà de 20, 409 si déjà suivi. |
| `DELETE /api/watchlist/{profile}/{ticker}` | Ne plus suivre. L'alerte reste si le titre est détenu, sinon elle part aussi. |
| `PUT /api/price-alerts/{profile}/{ticker}` `{direction, price}` | Règle l'alerte. |
| `DELETE /api/price-alerts/{profile}/{ticker}` | Retire l'alerte. |
| `GET /api/candles?ticker=X` | `{ticker, currency, candles: [{date, open, high, low, close}]}` sur un an. |

`get_all_data` rend `watchlist` et `price_alerts`.

## Non-buts (v1)

- Pas de rendement pondéré par le temps (TTWROR) : il ira sur la page d'un compte, plus tard.
- Pas de notification sur iPhone, pas de surveillance des cours côté serveur pour les alertes.
- Pas d'achat depuis Marchés : on achète depuis la page du compte, comme aujourd'hui.

## Tests attendus

- Stockage : aller-retour JSON et SQLite, mise à niveau d'une base v10.
- Écritures : 20 titres au plus, pas de doublon, alerte valide (prix > 0, sens connu), « ne plus suivre » qui garde l'alerte d'un titre détenu.
- Calculs purs : moyennes mobiles, variation du jour, « Depuis le suivi », statistiques sur un an, regroupement des lignes détenues par titre, ordre de la carte de l'Accueil, alerte atteinte.
- Interface : la page Marchés (vue perso et foyer), la page d'un titre, la barre du téléphone avec « Plus », la barre latérale dans le nouvel ordre, la carte de l'Accueil.
