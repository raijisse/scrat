# Rappels macOS « Faire le point » (slice 2)

> Design figé le 2026-07-02. Suite du slice 1 (`2026-06-30-rituel-saisie-mensuelle-design.md`).
> Le slice 1 a livré le nudge **in-app** ; ce slice ajoute un rappel **OS** qui atteint l'utilisateur
> sans qu'il ait à ouvrir l'app. Front-only côté logique ; le seul Rust est le câblage d'un plugin.

## Objectif

Quand l'utilisateur n'a rien saisi depuis longtemps, lui poster une **notification macOS honnête**
(« Tu n'as pas fait le point depuis X »), sans jamais de faux positif, en réutilisant intégralement
la logique de staleness du slice 1.

## Périmètre

**Dans le slice 2 :**
- Ajout du plugin `tauri-plugin-notification`.
- Un hook `useReviewReminder()` (monté dans `AppShell`) qui, sur l'app Mac uniquement, vérifie la
  staleness périodiquement et poste une notif macOS, throttlée à **1 / 7 jours**.

**Hors slice 2 :**
- Rappels **iOS** (le client léger ne peut pas calculer la staleness en fond ; décision : Mac-only).
- Deep-link du clic vers `/point` (le clic ramène l'app au premier plan ; le nudge in-app y mène).
- Cadence / seuil configurables en UI.
- Coordination inter-appareils (un seul appareil notifie : le Mac).

## Décisions de conception

1. **Mac uniquement.** L'app Mac est *always-on* (`RunAtLoad`, `open /Applications/Ascent.app`) et
   détient les données → une notif macOS pilotée par staleness est fiable et honnête. L'iOS étant un
   client léger sans exécution en fond, il ne peut pas notifier honnêtement → exclu de ce slice.
2. **Front-driven, réutilise le slice 1.** Le hook consomme `computeReviewState` (→ `staleForNudge`,
   `lastReviewDaysSince`) — **aucune ré-écriture Rust** de la règle de staleness. Le seuil (30 j) et la
   définition de la récence restent à une seule source de vérité (`src/utils/accountRecency.ts`).
3. **Throttle hebdomadaire.** Une fois stale, au plus **1 notif / 7 jours** (`REMINDER_THROTTLE_DAYS = 7`),
   via un timestamp `localStorage["scrat-review-notified"]`. Reset implicite : dès qu'on saisit,
   `staleForNudge` repasse `false`.
4. **Gate desktop-Tauri.** `AppShell` rend aussi dans le navigateur web (Tailscale) ; le hook gate en
   interne sur `isTauri && !isIOS` → no-op hors app Mac.

## Architecture — unités

| Unité | Rôle | Fichiers |
|---|---|---|
| **Câblage plugin** (boilerplate) | Enregistrer `tauri-plugin-notification`. | `src-tauri/Cargo.toml`, `src-tauri/src/lib.rs`, `src-tauri/capabilities/default.json`, `package.json` |
| `reviewReminder.ts` | Helpers de throttle purs + le hook `useReviewReminder()`. | create `src/utils/reviewReminder.ts` |
| Montage | `AppShell` appelle `useReviewReminder()` (hook sans rendu). | modify `src/components/AppShell.tsx` |

**Réutilisé du slice 1 :** `computeReviewState`, `formatAgo`, `daysSinceDate`, `REVIEW_THRESHOLD_DAYS`
(tous dans `src/utils/accountRecency.ts`) ; `useAppData` ; `isTauri`/`isIOS` (`src/platform.ts`).
**Plugin JS :** `isPermissionGranted`, `requestPermission`, `sendNotification` (`@tauri-apps/plugin-notification`).

### Câblage Rust (aucune logique métier)
- `Cargo.toml` : `tauri-plugin-notification = "2"`.
- `lib.rs` : `.plugin(tauri_plugin_notification::init())` dans le builder.
- `capabilities/default.json` : ajouter `"notification:default"` aux `permissions`.
- `package.json` : `"@tauri-apps/plugin-notification": "^2"`.

## `useReviewReminder()` — la boucle

Monté une fois dans `AppShell`. À chaque render, range `accounts, entries, allPositions` (de
`useAppData()`) dans une **ref** (évite les closures périmées). Au montage : `setInterval(check, 3_600_000)`
(horaire) + un `check()` immédiat ; nettoie l'intervalle au démontage.

`check()` (calcule `const now = new Date()` **une seule fois** en tête, réutilisé aux étapes 2/3/5) :
1. **Gate** : si `!(isTauri && !isIOS)` → return.
2. **Staleness** : `computeReviewState(ref.accounts, ref.entries, ref.allPositions, now)`.
   Si `!staleForNudge` ou `lastReviewDaysSince == null` → return.
3. **Throttle** : si `isReminderThrottled(now)` → return.
4. **Permission** : `await isPermissionGranted()` ; sinon `await requestPermission()`. Si ≠ `"granted"` → return.
5. **Notifier** : `sendNotification({ title: "Scrat", body: \`Tu n'as pas fait le point depuis ${formatAgo(lastReviewDaysSince)}.\` })`
   puis `recordReminderSent(now)`.

> Timer **horaire dédié** (pas le `setInterval(reload, 60000)` du contexte, qui n'existe que s'il y a
> des portefeuilles) → le check tourne de façon fiable tant que l'app Mac vit. Le throttle 7 j empêche
> tout spam malgré le check horaire.

## Throttle — helpers purs

- `REMINDER_THROTTLE_DAYS = 7`.
- Clé `localStorage` : `"scrat-review-notified"` (ISO `YYYY-MM-DD`). **Distincte** du snooze in-app
  (`"scrat-review-snooze"`) : les deux surfaces sont indépendantes.
- `isReminderThrottled(now: Date): boolean` → `stored != null && daysSinceDate(stored, now) < REMINDER_THROTTLE_DAYS`
  (réutilise `daysSinceDate` du slice 1).
- `recordReminderSent(now: Date): void` → écrit l'ISO du jour.

## Data flow

```
AppShell → useReviewReminder()
  render → ref := { accounts, entries, allPositions } (de useAppData)
  mount  → check() + setInterval(check, 1h)
  check():
    gate isTauri && !isIOS
    → computeReviewState(ref, now).staleForNudge ?
    → !isReminderThrottled(now) ?
    → ensure permission granted ?
    → sendNotification(...) ; recordReminderSent(now)
```

## Cas limites & erreurs
- **Navigateur web / iOS** → hook no-op (gate).
- **Permission refusée** → aucune notif ; le nudge in-app du slice 1 reste la porte de rappel.
- **Pas d'entrées / pas stale** → rien.
- **Throttle persistant** (localStorage survit aux redémarrages de l'app).
- **Limite connue** : le check ne tourne que si le webview de l'app Mac vit (vrai via `RunAtLoad`) ;
  app tuée → pas de notif. Acceptable pour un rappel hebdomadaire.
- `sendNotification`/`requestPermission` sont `await` ; une erreur du plugin est avalée sans crasher le
  render (le check est déclenché hors chemin de rendu, dans l'intervalle/au montage).

## Tests (idiome slice 1 : Vitest + `vi.mock`)

**Helpers throttle (purs) :** jamais envoyé → non throttlé ; envoyé il y a < 7 j → throttlé ; ≥ 7 j → non throttlé.

**Hook `useReviewReminder`** (mock `@tauri-apps/plugin-notification`, `../platform`, `../AppDataContext`) :
- stale + non throttlé + desktop-Tauri + permission accordée → `sendNotification` appelé **1×** + `scrat-review-notified` écrit.
- non stale → `sendNotification` **jamais** appelé.
- throttlé (< 7 j) → `sendNotification` **jamais** appelé.
- iOS **ou** non-Tauri (web) → `sendNotification` **jamais** appelé.
- permission refusée (`requestPermission` → `"denied"`) → `sendNotification` **jamais** appelé.

## Hors scope (rappel)
Pas de rappels iOS, pas de deep-link `/point`, pas de cadence/seuil configurables, pas de coordination
inter-appareils, aucune ré-écriture Rust de la staleness.
