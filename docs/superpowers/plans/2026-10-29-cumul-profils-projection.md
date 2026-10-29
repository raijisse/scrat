# Cumul de profils + projection du patrimoine — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Consulter plusieurs profils additionnés (accueil + pages de section, lecture seule, regroupé par type d'enveloppe) et prolonger la courbe de patrimoine de l'accueil en pointillé sur un horizon choisi.

**Architecture:** 100 % front. Le front charge le `DashboardData` de chaque profil de la sélection via `get_all_data({profileId})` (API HTTP déjà adressable par profil), les fusionne dans un module pur (`mergeProfiles`), et les pages lisent le résultat fusionné comme aujourd'hui. La sélection vit dans un store module-level (comme `utils/offline.ts`) pour que `useReadOnly()` puisse la lire. La projection est une fonction pure (pente des moindres carrés sur 12 mois) rendue sur un axe X devenu temporel.

**Tech Stack:** React 18 + TypeScript, Recharts, framer-motion, Vitest + Testing Library. Aucun changement Rust.

**Spec:** `docs/superpowers/specs/2026-10-29-cumul-profils-projection-design.md`

## Global Constraints

- Travailler dans le worktree `/Users/regisrauzy/Documents/perso/scrat-cumul-projection`, branche `feat/cumul-projection`. Jamais de commit sur `main`, ni merge ni push.
- Première action : `npm ci` dans le worktree (pas de `node_modules`).
- Tests : `npx vitest run <fichier>` ; typage : `npx tsc --noEmit`.
- Tout montant affiché passe par `useMoney()` / `<Money>` (mode confidentialité), jamais `formatCurrency()` direct.
- Tout accès `localStorage` dans du code neuf est entouré de try/catch.
- Charte Scrat : tokens CSS existants (`--violet`, `--text-*`, `--bg*`, `--section-*`), aucune couleur en dur, aucun DS externe. Copie UI en français.
- Aucun changement backend : ni `src-tauri/`, ni `web-api.ts` (sauf lecture).
- Ids préfixés en cumul : `<profileId>:<id>`.
- Clés localStorage : `scrat.cumul.extra` (JSON `string[]`), `scrat.projection.horizon` (nombre de mois).
- Horizons : `0` (Off), `12`, `24`, `36`, `60`, `120` mois ; libellés `Off`, `+1a`, `+2a`, `+3a`, `+5a`, `+10a`.
- Projection : fenêtre 12 mois, minimum 3 mois d'historique, 1 point/mois, plancher 0, aucun taux de rendement appliqué.

## Review Focus

1. **Comptes à ids identiques entre profils** (`pea`, `livret-a` semés par défaut) → les deux soldes apparaissent et s'additionnent, rien n'est écrasé. Test : Task 1 `préfixe les ids — deux comptes "pea" restent distincts`.
2. **Profil sans donnée hors ligne pendant un cumul** → total sans ce profil + bandeau qui le nomme, jamais d'échec silencieux ni de total faux. Test : Task 4 `exclut un profil dont le fetch échoue et le signale`.
3. **Profil supprimé encore dans `scrat.cumul.extra`** → ignoré au démarrage, pas de fetch 404 en boucle. Test : Task 4 `ignore les ids inconnus du store`.
4. **Changer de profil courant pendant un cumul** → le cumul se vide, on revient en mode normal éditable. Test : Task 4 `switchProfile vide le cumul`.
5. **Historique très irrégulier (un seul point dans les 12 derniers mois, ou trous)** → pas de pente absurde : < 3 mois d'étendue → `null`. Test : Task 7 `renvoie null si l'étendue < 3 mois même avec beaucoup de points`.

---

### Task 1: Fusion pure de plusieurs `DashboardData`

**Files:**
- Create: `src/utils/stepHold.ts`, `src/utils/mergeProfiles.ts`
- Test: `src/utils/__tests__/stepHold.test.ts`, `src/utils/__tests__/mergeProfiles.test.ts`

**Interfaces:**
- Produces:
  - `sumStepHold(series: DailyPoint[][]): DailyPoint[]` — union triée des dates ; à chaque date, somme des dernières valeurs connues (≤ date) de chaque série, 0 avant son premier point.
  - `type ProfilePart = { profileId: string; data: DashboardData }`
  - `type MergeResult = { ok: true; data: DashboardData } | { ok: false; reason: "currency"; profileId: string; currency: string }`
  - `mergeProfiles(parts: ProfilePart[]): MergeResult` — `parts[0]` = profil courant (référence pour devise et champs non fusionnés).
  - `normalizeLabel(s: string): string` — trim, minuscules, sans accents (NFD + retrait 0x0300–0x036F, même technique que `utils/profileId.ts`).

- [ ] **Step 1: `npm ci` dans le worktree, puis tests `sumStepHold`**

```ts
it("somme en step-hold sur l'union des dates", () => {
  const a = [{ date: "2026-01-01", total: 100 }, { date: "2026-01-03", total: 120 }];
  const b = [{ date: "2026-01-02", total: 50 }];
  expect(sumStepHold([a, b])).toEqual([
    { date: "2026-01-01", total: 100 },
    { date: "2026-01-02", total: 150 },
    { date: "2026-01-03", total: 170 },
  ]);
});
it("liste vide → []", () => expect(sumStepHold([])).toEqual([]));
```

- [ ] **Step 2: Run, verify FAIL** — `npx vitest run src/utils/__tests__/stepHold.test.ts` → module introuvable.
- [ ] **Step 3: Implémenter `sumStepHold`** (merge de curseurs triés, O(n)).
- [ ] **Step 4: Tests `mergeProfiles`** — fabrique `fixture(profileId, overrides)` d'un `DashboardData` minimal valide. Cas (noms exacts) :
  - `préfixe les ids — deux comptes "pea" restent distincts` : deux profils avec un compte `id:"pea"` (soldes 1000 et 2000 via `projection.per_account`) → `data.accounts.map(a=>a.id)` = `["regis:pea","eva:pea"]`, `projection.per_account` idem préfixés, `projection.total_current` = 3000, `account_history` clés `regis:pea` / `eva:pea`, `snapshots[].account_id` préfixés.
  - `history en step-hold` : délègue à `sumStepHold`.
  - `net_worth sommé` : `total_savings`, `total_equity`, `total`, `latent_exit_tax` additionnés.
  - `fusionne un bien de même libellé normalisé` : `"Appart Toulouse"` share 0.5 equity 100k chez regis, `" appart toulouse "` share 0.5 equity 100k chez eva → une seule entrée, `share` 1, `equity` 200k ; `estimated_value`/`crd` = ceux du profil dont `property_updates` pour ce bien a la date max.
  - `bien présent chez un seul profil reste seul avec sa quote-part`.
  - `allocation : montants sommés par classe, pct recalculé` : `stocks` 60 + 40, `cash` 100 → `stocks.pct` = 0.5 (même unité que l'existant — vérifier dans `types.ts`/backend si pct ∈ [0,1] ou [0,100] et garder la même).
  - `period_perf : gain_eur sommé, gain_pct = Σgain/Σbase, annualisé null` : regis gain 100 pct 10 (base 1000), eva gain 50 pct 5 (base 1000) → gain_eur 150, gain_pct 7.5, `return_annualized` null ; période `null` chez tous → `null` ; pct 0 ou null chez un profil → exclu du ratio.
  - `refuse des devises différentes` : regis EUR, eva USD → `{ ok:false, reason:"currency", profileId:"eva", currency:"USD" }`.
  - `concatène dividends_received, entries, positions` (ids/`account_id` préfixés).
  - `un seul profil → données inchangées à l'exception des préfixes` (pas de cas spécial : mergeProfiles n'est appelé qu'en cumul, mais doit rester correct).
- [ ] **Step 5: Run, verify FAIL.**
- [ ] **Step 6: Implémenter `mergeProfiles`.** Préfixer d'abord chaque partie (fonction interne `prefixPart(part)`), puis fusionner selon la table de la spec §« Règles de fusion ». Champs non fusionnés (`ultimate_target`, `households`, `tax_savings`, `badges`, `projection_interest_*`, `ceiling_status`) = ceux de `parts[0]`. `projection.total_target` = somme ; `estimated_target_date` = null.
- [ ] **Step 7: Run, verify PASS** + `npx tsc --noEmit`.
- [ ] **Step 8: Commit** `feat(cumul): fusion pure de plusieurs DashboardData`.

### Task 2: Agrégation des lignes de compte par type

**Files:**
- Modify: `src/utils/accountRows.ts`, `src/components/AccountRow.tsx`, `src/components/AccountRowGroup.tsx`
- Test: `src/utils/__tests__/accountRows.aggregate.test.ts`, `src/components/__tests__/AccountRowGroup.test.tsx`

**Interfaces:**
- Consumes: `sumStepHold`, `normalizeLabel` (Task 1) ; `ENVELOPE_LABELS`, `sidebarSection` (`src/utils.ts`).
- Produces:
  - `aggregateRows(rows: AccountRowData[], histories: Record<string, DailyPoint[]>): { rows: AccountRowData[]; histories: Record<string, DailyPoint[]> }`
  - `AccountRowProps.linkless?: boolean` et `AccountRowGroup` prop `linkless?: boolean` (propagée).

- [ ] **Step 1: Tests `aggregateRows`** :
  - `regroupe par envelope_type` : 2 PEA (1000, 2000) + 1 AV → 2 lignes ; ligne PEA : `account.id` = `agg:pea`, `account.label` = `"PEA"`, `currentBalance` 3000, `ownerName` = `"2 comptes"`, `gainEur`/`lifetimeVersed` sommés, `progressPct` 0, `account.target` 0.
  - `other et crypto regroupés par libellé normalisé` : deux `other` « Compte courant » / « compte courant » → 1 ligne libellé `"Compte courant"` (libellé du premier) ; un `other` « Livret Jeune » → ligne séparée ; deux comptes `asset_class:"crypto"` « Binance » → 1 ligne. Clé : `agg:label:<normalisé>`.
  - `une seule ligne dans le groupe → ownerName vide` (pas de « 1 compte »).
  - `histories : sparkline = somme step-hold des historiques du groupe`, indexée par le nouvel id `agg:…`.
  - `ordre conservé : ordre de première apparition`.
- [ ] **Step 2: Run, verify FAIL.**
- [ ] **Step 3: Implémenter `aggregateRows`** dans `accountRows.ts`. La ligne synthétique réutilise le `account` du premier membre (`{...first.account, id, label, target: 0}`) pour garder `envelope_type`/`asset_class` (couleur de section, catégorie).
- [ ] **Step 4: Test composant** `AccountRowGroup` : `linkless` → clic sur le libellé ne navigue pas (MemoryRouter + route sonde `/comptes/:id` qui rend `"DETAIL"` ; `queryByText("DETAIL")` null) ; le libellé n'est plus un `<button>` (rendre un `<span className="account-row-name">`) ; sans `linkless`, comportement actuel inchangé.
- [ ] **Step 5: Implémenter** `linkless` dans `AccountRow` (pas de `onClick` sur la ligne, pas de `layoutId`) et le propager depuis `AccountRowGroup`.
- [ ] **Step 6: Run** les deux fichiers de test + `src/components/__tests__/AccountRow.test.tsx` → PASS.
- [ ] **Step 7: Commit** `feat(cumul): agrégation des lignes de compte par type d'enveloppe`.

### Task 3: `get_all_data` adressable par profil côté front

**Files:**
- Modify: `src/command-map.ts`, `src/web-invoke.ts`, `src/ios-invoke.ts`
- Test: `src/__tests__/web-invoke.test.ts` (créer ou étendre l'existant si présent), `src/__tests__/ios-invoke.test.ts` (idem)

**Interfaces:**
- Produces: `invoke<DashboardData>("get_all_data", { profileId: "eva" })` ; sans argument = profil courant (inchangé).

- [ ] **Step 1: Tests** :
  - web : `get_all_data avec profileId appelle api.getAllData("eva")` ; `sans argument appelle api.getAllData(<courant>)`.
  - ios : `écrit le cache sous le scope du profileId demandé` (spy `writeCache` → appelé avec `("eva","get_all_data",…)`) ; `offline : relit le cache du profileId demandé` (fetch rejette `TypeError` → `readCache("eva","get_all_data")`).
- [ ] **Step 2: Run, verify FAIL.**
- [ ] **Step 3: Implémenter** : `CommandMap.get_all_data: { profileId?: string } | undefined` ; handler web `(args) => api.getAllData(args?.profileId ?? _currentProfile)` ; dans ios-invoke, `scopeFor(cmd, args?.profileId ?? currentProfile())` aux deux endroits (write + read).
- [ ] **Step 4: Run** les tests + `npx tsc --noEmit` → PASS.
- [ ] **Step 5: Commit** `feat(cumul): get_all_data accepte un profileId (web + iOS, cache par profil)`.

### Task 4: Store de sélection + chargement cumulé dans `AppDataContext`

**Files:**
- Create: `src/utils/cumulStore.ts`
- Modify: `src/utils/offline.ts` (`useReadOnly`), `src/AppDataContext.tsx`
- Test: `src/utils/__tests__/cumulStore.test.ts`, `src/__tests__/appdata-cumul.test.tsx`

**Interfaces:**
- Consumes: `mergeProfiles` (Task 1), `get_all_data({profileId})` (Task 3).
- Produces:
  - `cumulStore.ts` : `getExtraProfiles(): string[]`, `setExtraProfiles(ids: string[]): void` (persiste `scrat.cumul.extra`, notifie), `subscribeCumul(cb): () => void`, `useExtraProfiles(): string[]`, `useIsCumul(): boolean`. Init depuis localStorage (try/catch, JSON invalide → `[]`).
  - `useReadOnly()` = `useOffline() || useIsCumul()`.
  - Contexte : `isCumul: boolean`, `cumulProfiles: string[]` (courant + extras, ordre : courant d'abord), `toggleProfileInCumul(id: string): void` (no-op si `id === currentProfile`), `exitCumul(): void`, `cumulMissing: string[]` (ids exclus faute de données), `cumulError: string | null`.

- [ ] **Step 1: Tests store** : persistance + relecture ; JSON corrompu → `[]` ; `localStorage.setItem` qui lève → pas d'exception, état mémoire à jour.
- [ ] **Step 2: Tests contexte** (pattern de `src/__tests__/appdata-foreground.test.tsx`, `invoke` mocké) :
  - `en cumul, charge chaque profil et expose les données fusionnées` : profils regis+eva, extras `["eva"]` → `invoke` appelé avec `("get_all_data",{profileId:"regis"})` et `{profileId:"eva"}` ; `netWorth.total` = somme.
  - `exclut un profil dont le fetch échoue et le signale` : eva rejette → `cumulMissing` = `["eva"]`, total = regis seul.
  - `devise différente → retire le profil du cumul et pose cumulError` : message exact `Cumul impossible : Eva est en USD` (nom tiré de `profiles`).
  - `ignore les ids inconnus du store` : extras `["fantome"]` → aucun fetch pour `fantome`, `isCumul` false, store nettoyé.
  - `switchProfile vide le cumul`.
  - `toggleProfileInCumul(courant) est sans effet`.
  - `useReadOnly vrai en cumul`.
- [ ] **Step 3: Run, verify FAIL.**
- [ ] **Step 4: Implémenter.** Dans `reload` : si extras valides non vides → `Promise.allSettled` des fetchs (courant + extras), parts réussies → `mergeProfiles` ; sinon chemin actuel inchangé. Les setters existants reçoivent `merged.data`. Les effets « nouvelle année » et jalons ne tournent **pas** en cumul. `reload` se relance quand `useExtraProfiles()` change. Le nettoyage des ids inconnus se fait une fois `profiles` chargé.
- [ ] **Step 5: Run** les deux nouveaux fichiers + `src/__tests__/appdata-foreground.test.tsx` → PASS ; `npx tsc --noEmit`.
- [ ] **Step 6: Commit** `feat(cumul): sélection multi-profils et chargement fusionné`.

### Task 5: Sélection dans la barre latérale et la feuille iOS

**Files:**
- Modify: `src/components/Sidebar.tsx`, `src/components/Sidebar.css`, `src/components/AppShell.tsx`, `src/components/mobile/ProfileSheet.tsx`, `src/components/mobile/ProfileSheet.css`
- Test: `src/components/__tests__/Sidebar.test.tsx`, `src/components/mobile/__tests__/ProfileSheet.test.tsx` (créer si absent)

**Interfaces:**
- Consumes: contexte Task 4.
- Produces: `Sidebar` props `cumulProfiles?: string[]`, `onToggleCumul?: (id: string) => void`.

- [ ] **Step 1: Tests Sidebar** :
  - `clic sur le nom → onProfileSwitch(id), pas onToggleCumul`.
  - `case "Cumuler Eva" → onToggleCumul("eva")` (`getByRole("checkbox",{name:"Cumuler Eva"})`).
  - `⌘-clic sur le nom → onToggleCumul, pas onProfileSwitch` (`fireEvent.click(btn,{metaKey:true})`).
  - `case du profil courant cochée et désactivée`.
  - `profils de cumulProfiles marqués` (classe `sidebar-profile-cumul`).
- [ ] **Step 2: Run, verify FAIL.**
- [ ] **Step 3: Implémenter.** Ligne = `<div className="sidebar-profile-row">` contenant le `<button>` existant + `<input type="checkbox" aria-label={`Cumuler ${p.name}`}>` (pas d'interactif imbriqué). Case visible au survol / focus / quand cochée (CSS). Câbler dans `AppShell` depuis le contexte.
- [ ] **Step 4: Même logique dans `ProfileSheet`** (case toujours visible sur mobile, pas de survol) + test `tap sur la case → toggleProfileInCumul, la feuille reste ouverte`.
- [ ] **Step 5: Run** les tests → PASS.
- [ ] **Step 6: Commit** `feat(cumul): cases de cumul dans la barre latérale et la feuille de profils`.

### Task 6: Bandeau, pages en cumul, gardes de routes

**Files:**
- Create: `src/components/CumulBanner.tsx` (+ `.css`), `src/components/CumulGate.tsx`
- Modify: `src/components/AppShell.tsx`, `src/components/mobile/MobileShell.tsx`, `src/App.tsx`, `src/pages/InvestissementsPage.tsx`, `src/pages/LivretsPage.tsx`, `src/pages/CryptoPage.tsx`, `src/pages/ImmobilierPage.tsx`, `src/pages/DashboardPage.tsx`, `src/components/Hero.tsx`
- Test: `src/components/__tests__/CumulBanner.test.tsx`, `src/components/__tests__/CumulGate.test.tsx`, `src/pages/__tests__/InvestissementsPage.cumul.test.tsx`, `src/pages/__tests__/DashboardPage.cumul.test.tsx`

**Interfaces:**
- Consumes: Tasks 2, 4.
- Produces: `<CumulGate>{children}</CumulGate>` ; `Hero` prop `showAnnual?: boolean` (défaut `true`).

Copie exacte :
- Bandeau : `{noms joints par " + "} · vue cumulée, lecture seule` + bouton `Revenir à {nom du courant}` (→ `exitCumul`). Si `cumulMissing` non vide, ajout : `· données de {noms} indisponibles hors ligne`. `cumulError` affiché dans le bandeau (ou seul si le cumul est retombé à un profil) avec bouton fermer.
- Garde : `Vue cumulée — sélectionne un seul profil pour accéder à cette page` + bouton `Revenir à {nom du courant}`.

- [ ] **Step 1: Tests** :
  - `CumulBanner` : rien hors cumul ; texte exact en cumul ; clic bouton → `exitCumul` ; mention des profils manquants.
  - `CumulGate` : enfants rendus hors cumul ; message exact en cumul.
  - `InvestissementsPage` en cumul : une ligne `PEA` avec « 2 comptes », aucune navigation au clic, bouton `+ Nouveau compte` désactivé.
  - `DashboardPage` en cumul : pas de `UltimateTargetCard` (texte de la carte absent), pas de bloc « Vers l'objectif annuel », pas de `EnvelopeTypingBanner` ni `MonthlyReviewNudge`.
- [ ] **Step 2: Run, verify FAIL.**
- [ ] **Step 3: Implémenter.** Bandeau monté à côté de `<OfflineBanner />` dans les deux shells. `App.tsx` : envelopper `ComptesDetailPage`, `ObjectifsPage`, `FaireLePointPage`, `SettingsPage` dans `CumulGate`. Pages Investissements / Livrets / Crypto : en cumul, `aggregateRows(rows, accountHistory)` puis `groupRowsByCategory`, `linkless`. Immobilier : en cumul, formulaire / bouton « nouveau bien » masqués (les boutons d'édition sont déjà désactivés par `useReadOnly`). Dashboard : masquages listés ci-dessus, `showAnnual={!isCumul}`.
- [ ] **Step 4: Run** les nouveaux tests + suites existantes des pages touchées (`npx vitest run src/pages src/components`) → PASS.
- [ ] **Step 5: Commit** `feat(cumul): bandeau, pages agrégées en lecture seule, gardes de routes`.

### Task 7: Projection linéaire pure

**Files:**
- Modify: `src/utils/projections.ts`
- Test: `src/utils/__tests__/projections.linear.test.ts`

**Interfaces:**
- Produces: `projectLinear(history: DailyPoint[], horizonMonths: number, today?: Date): { points: DailyPoint[]; monthlyRate: number } | null`
  - `null` si `horizonMonths <= 0` ou étendue des données dans la fenêtre [today − 12 mois, today] < 3 mois (90 jours).
  - `monthlyRate` = pente des moindres carrés (€/jour sur les points de la fenêtre) × 30.4375.
  - `points` : premier = dernier point de `history` (date + valeur exactes, pour la jonction), puis un point par mois (même jour du mois, borné à la fin de mois) jusqu'à `horizonMonths`, valeur = `max(0, last + monthlyRate × mois)`.

- [ ] **Step 1: Tests** (dates fixes, `today = new Date(2026, 9, 29)`) :
  - `pente exacte sur une droite` : 13 points mensuels de 10 000 à 22 000 (+1000/mois) → `monthlyRate` ≈ 1000 (`toBeCloseTo(1000, -1)`), `points.length` = horizon + 1, `points[12].total` ≈ last + 12 000.
  - `ignore les points de plus de 12 mois`.
  - `renvoie null si l'étendue < 3 mois même avec beaucoup de points` (60 points journaliers sur 2 mois).
  - `historique entre 3 et 12 mois utilisé tel quel`.
  - `rythme négatif → courbe descend, plancher 0`.
  - `horizon 0 → null`.
  - `démarre exactement sur le dernier point`.
- [ ] **Step 2: Run, verify FAIL.**
- [ ] **Step 3: Implémenter.**
- [ ] **Step 4: Run → PASS.**
- [ ] **Step 5: Commit** `feat(projection): projection linéaire sur le rythme des 12 derniers mois`.

### Task 8: Axe temporel + tracé projeté dans `NetWorthAreaChart`

**Files:**
- Modify: `src/utils/chartSeries.ts`, `src/components/NetWorthAreaChart.tsx`, `src/components/NetWorthAreaChart.css`
- Test: `src/utils/__tests__/chartSeries.test.ts` (étendre), `src/components/__tests__/NetWorthAreaChart.test.tsx` (étendre)

**Interfaces:**
- Produces:
  - `ChartPoint` gagne `t: number` (timestamp ms, minuit local) ; `buildChartPoints` le remplit.
  - `NetWorthPoint = { t: number; label: string; value?: number; projected?: number }`.
  - `withProjection(past: ChartPoint[], projection: DailyPoint[] | null): NetWorthPoint[]` (dans `chartSeries.ts`) : passé tel quel (`value`) ; si projection, le dernier point passé reçoit aussi `projected = value` (jonction), puis les points futurs avec `projected` seul et un `label` « mois année ».
  - `NetWorthAreaChart` props inchangées sauf `data: NetWorthPoint[]` ; dessine `value` (aire existante) et `projected` (ligne `strokeDasharray="4 4"`, sans remplissage, `var(--violet)`) ; `ReferenceLine` verticale à la jonction si `projected` présent ; `XAxis dataKey="t" type="number" scale="time" domain={["dataMin","dataMax"]}`, `hide` en mode `background`, ticks formatés depuis `t`.
  - Infobulle : sur un point projeté, suffixe ` · projeté`.

- [ ] **Step 1: Tests** : `buildChartPoints` pose `t` ; `withProjection` (jonction, labels, null → passé inchangé) ; composant : rend un `path` en pointillé (`[stroke-dasharray]`) seulement quand des points `projected` existent (Recharts sous jsdom : se contenter de vérifier la présence/absence d'éléments par sélecteur ; sinon couvrir par la vérif visuelle Task 10).
- [ ] **Step 2: Run, verify FAIL.**
- [ ] **Step 3: Implémenter.** `downsample` et `sliceByDate` ne bougent pas (ils travaillent sur le passé avant `withProjection`). Le point final marqué reste le dernier point **passé** (pas le dernier point projeté).
- [ ] **Step 4: Run** `src/utils/__tests__/chartSeries.test.ts`, `src/components/__tests__/NetWorthAreaChart.test.tsx`, `src/pages` → PASS.
- [ ] **Step 5: Commit** `feat(projection): axe temporel et tracé projeté en pointillé`.

### Task 9: Sélecteur d'horizon + branchement accueil

**Files:**
- Create: `src/components/ProjectionTabs.tsx`
- Modify: `src/components/Hero.tsx`, `src/components/Hero.css`, `src/pages/DashboardPage.tsx`
- Test: `src/components/__tests__/ProjectionTabs.test.tsx`, `src/components/__tests__/Hero.test.tsx` (étendre), `src/pages/__tests__/DashboardPage.projection.test.tsx`

**Interfaces:**
- Consumes: `projectLinear` (Task 7), `withProjection` (Task 8).
- Produces:
  - `type ProjectionHorizon = 0 | 12 | 24 | 36 | 60 | 120` ; `ProjectionTabs({ value, onChange, disabled }: { value: ProjectionHorizon; onChange: (h: ProjectionHorizon) => void; disabled?: boolean })`, `role="group"` `aria-label="Projection"`, mêmes classes que `PeriodTabs` ; `disabled` → boutons désactivés, `title="Pas assez d'historique"`.
  - `Hero` props `projectionTabs?: ReactNode` (rendu dans `.hero-period-tabs` après `periodTabs`) et `projectionText?: string` (ligne `.hero-projection` sous la perf).
- Copie exacte de la ligne : `≈ {money(valeur finale)} en {mois année} · rythme {+/-}{money(|monthlyRate|)}/mois` (mois année via `toLocaleDateString("fr-FR",{month:"long",year:"numeric"})`).

- [ ] **Step 1: Tests** :
  - `ProjectionTabs` : 6 boutons libellés exactement `Off +1a +2a +3a +5a +10a` ; clic `+5a` → `onChange(60)` ; `disabled`.
  - `DashboardPage` : défaut Off (pas de `.hero-projection`) ; `scrat.projection.horizon = "60"` en localStorage → ligne affichée avec « ≈ » ; historique < 3 mois → onglets désactivés ; marche en cumul (contexte mocké `isCumul`).
  - `Hero` : `projectionText` rendu ; masqué par le mode confidentialité comme les autres montants (le texte est construit avec `useMoney`, cf. `Hero.privacy.test.tsx`).
- [ ] **Step 2: Run, verify FAIL.**
- [ ] **Step 3: Implémenter.** État `horizon` dans `DashboardPage` initialisé depuis `scrat.projection.horizon` (try/catch, valeur hors liste → 0), persisté à chaque changement. `projectLinear(history, horizon)` en `useMemo`. Passer `withProjection(chartData, proj?.points ?? null)` au graphe.
- [ ] **Step 4: Run** `npx vitest run src/components src/pages` + `npx tsc --noEmit` → PASS.
- [ ] **Step 5: Commit** `feat(projection): sélecteur d'horizon sur l'accueil`.

### Task 10: Vérification visuelle et suites complètes

**Files:** aucun fichier produit (captures dans le scratchpad).

- [ ] **Step 1: Suites complètes** : `npm test` (vitest) et `npx tsc --noEmit` → tout vert. Le Rust n'est pas touché ; lancer `cargo test` dans `src-tauri/` quand même → vert (même compte qu'avant).
- [ ] **Step 2: Vérif visuelle headless** selon la mémoire « visual verification harness » (playwright-core, attendre le `d` du path Recharts, mesurer avec `getBoundingClientRect`) : accueil avec projection `+5a` (pointillé visible, repère « aujourd'hui », futur ≈ 5/6 de la largeur avec onglet passé `1A`), en 1280 px et 375 px, thèmes clair et sombre ; onglets d'horizon sans débordement horizontal à 375 px ; bandeau de cumul et page Actions & Fonds agrégée.
- [ ] **Step 3: Corriger** ce que la vérif révèle, re-run, commit `fix(...)` si besoin.
