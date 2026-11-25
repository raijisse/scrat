import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useAppData } from "../../AppDataContext";
import { useScope, useWriteProfile } from "../../ScopeContext";
import type { ValuationTarget } from "../../types";
import { ApiError } from "../../api-error";
import { lastPointDate } from "../../utils/accountRecency";
import { localIsoDate } from "../../utils/dates";
import { decompose } from "../../utils/growth";
import { annualObjectives } from "../../utils/objectives";
import { Button, Callout, enterToNextField, Sheet, useToast } from "../ui";
import { openLayer, unwindLayers, type HistoryLayer } from "../ui/historyLayers";
import { coDeclarantIds, fetchCoOwnerData, type CoOwnerData } from "../patrimoine/coOwners";
import { coOwnerTargets } from "../patrimoine/loanModel";
import {
  buildPointSteps, isAccountStep, monthName, personFirst, pointTitle, stepLabels, withDues, withIncome, type CashStep, type OwnerCtx,
  type PointStep,
} from "./pointModel";
import { saveStep, undoStep, type SavedPart, type SavedStep, type StepValues } from "./pointWrites";
import { PointActions, PointFrame, PointProgress, PointTop, StepMark, type StepState } from "./PointChrome";
import {
  CashForm, incomeOps, incomeViews, initialDraft, isDirty, PortfolioForm, PropertyForm, QuietForm, readDraft, type IncomeChoices,
  type StepDraft,
} from "./PointStepForms";
import { interestDues } from "../../utils/interestDues";
import { isActive } from "../../utils/plans";
import { PlanSheet } from "../patrimoine/PlanSheet";
import { PointIntro } from "./PointIntro";
import { BilanInvite } from "../bilan/BilanInvite";
import { PointRecap, type AnnualLine, type GoalLine } from "./PointRecap";
import { useMemberData } from "./useMemberData";
import { rebaseDraft } from "./pointDues";
import { dueKey, dueReady, dueRow, type DueEdit } from "../home/dueRows";
import { DueCard } from "../home/DueCard";
import { useIsPhone } from "../../platform";
import { STEP_GUARD_MS, stepClock } from "./stepGuard";
import { fmtDate, fmtPct } from "../../utils/format";
import { operationError, writtenToast } from "../../utils/operations";
import { useDeviceOwner } from "../../utils/seenInsights";
import "./Point.css";

type Phase = "intro" | "step" | "saving" | "recap";

interface Before {
  net: number;
  members: Record<string, number>;
  annualPct: number | null;
}

/** Une écriture d'une étape, et la saisie qui l'a produite. Refaite (Retour),
 *  l'étape empile une version ; l'annuler rétablit la précédente. */
interface Version {
  saved: SavedStep;
  draft: StepDraft;
  /** L'étape telle que saisie (échéances comptées) : refaite ou rétablie, elle s'écrit pareil. */
  step: PointStep;
}

/**
 * Faire le point, pas à pas : intro → une étape par compte ou bien → récap.
 * Chaque étape s'écrit à sa validation (rien n'est perdu si l'on quitte en
 * route ; le prochain passage ne propose que ce qui reste). En foyer, les
 * comptes des deux profils s'enchaînent, chacun écrit chez son propriétaire.
 *
 * Historique : chaque étape montrée a son entrée (historyLayers). Retour
 * ramène à l'étape d'avant ; depuis la première, il demande de quitter
 * (confirmation si la saisie n'est pas enregistrée) ; depuis le récap, il
 * quitte. Quitter ramène d'où l'on vient, sans laisser d'entrée du point.
 */
export function PointFlow() {
  const data = useAppData();
  const { accounts, entries, allPositions, portfolios, properties, propertyUpdates, loans, envelopeSummaries, projection, currency, everLoaded, profiles, currentProfile, reload } = data;
  const plans = data.plans ?? [];
  const dueOccurrences = data.dueOccurrences ?? [];
  const isPhone = useIsPhone();
  const { isFoyer, members, scope, summaries } = useScope();
  const { reason } = useWriteProfile();
  // Hors ligne ou lien de partage : rien ne peut s'écrire.
  const offline = reason === "offline" || reason === "lecture";
  const navigate = useNavigate();
  // Arrivé par l'appli (une page derrière) ; « default » : le point est la première page.
  const location = useLocation();
  const fromApp = location.key !== "default";
  const here = location.pathname;
  const toast = useToast();

  const now = useMemo(() => new Date(), []);
  const today = localIsoDate(now);
  const memberOrder = useMemo(() => members.map((m) => m.id), [members]);
  // Foyer : la personne de l'appareil fait d'abord ses comptes (C2).
  const { owner: deviceOwner } = useDeviceOwner();
  const stepOrder = useMemo(() => (isFoyer ? personFirst(memberOrder, deviceOwner) : memberOrder), [isFoyer, memberOrder, deviceOwner]);
  const ctx: OwnerCtx = useMemo(
    () => ({ isFoyer, profileId: scope.kind === "profile" ? scope.id : currentProfile, memberOrder, stepOrder }),
    [isFoyer, scope, currentProfile, memberOrder, stepOrder],
  );
  const names = useCallback((id: string) => profiles.find((p) => p.id === id)?.name ?? id, [profiles]);

  // Les étapes sont figées à l'arrivée : un rechargement en cours de route
  // (cours rafraîchis toutes les minutes) ne doit pas les réordonner.
  const [all, setAll] = useState(false);
  const [steps, setSteps] = useState<PointStep[] | null>(null);
  const [lastPoint, setLastPoint] = useState<string | null>(null);
  const operations = data.operations;
  const dividends = data.dividendsReceived;
  const pointInput = useCallback(
    () => ({
      accounts, entries, positions: allPositions, portfolios, properties, propertyUpdates, loans, envelopeSummaries, projection,
      dues: dueOccurrences,
      programmed: new Set(plans.filter((p) => isActive(p, localIsoDate(now))).map((p) => p.account_id)),
      // Ce qui est arrivé depuis le dernier relevé sans être saisi : intérêts du 31/12 (S2), dividendes (S4).
      interest: interestDues({ accounts, entries, operations }, localIsoDate(now)),
      dividends, operations,
    }),
    [accounts, entries, allPositions, portfolios, properties, propertyUpdates, loans, envelopeSummaries, projection, dueOccurrences, plans, operations, dividends, now],
  );
  useEffect(() => {
    if (!everLoaded || steps) return;
    setSteps(buildPointSteps(pointInput(), ctx, now, all));
    setLastPoint(lastPointDate(entries, propertyUpdates, localIsoDate(now)));
  }, [everLoaded, steps, pointInput, entries, propertyUpdates, ctx, now, all]);

  const [phase, setPhase] = useState<Phase>("intro");
  const [index, setIndex] = useState(0);
  const [drafts, setDrafts] = useState<Record<string, StepDraft>>({});
  // Corrections des échéances comptées dans une étape (cours, parts, frais), par échéance.
  const [dueEdits, setDueEdits] = useState<Record<string, DueEdit>>({});
  const dueCtx = { accounts, positions: allPositions, plans, isFoyer };
  /** L'étape telle que la saisie la voit : ses échéances comptées, corrections comprises (D1). */
  // « Programmer » un versement qui revient (S1) : l'étape dont la feuille est ouverte.
  const [programming, setProgramming] = useState<CashStep | null>(null);
  const accountOf = (id: string) => accounts.find((a) => a.id === id);
  // Revenus attendus (intérêts, dividendes) : décochés ou montant corrigé, par revenu.
  const [incomeChoices, setIncomeChoices] = useState<IncomeChoices>({});
  const shownOf = (s: PointStep, edits = dueEdits, choices = incomeChoices): PointStep =>
    !isAccountStep(s)
      ? s
      : withIncome(withDues(s, (s.dues ?? []).map((d) => dueRow(d, edits[dueKey(d)], dueCtx))), incomeViews(s.income, choices));

  // « Pas cette fois » (ou son annulation) à une étape : cette étape seule
  // repart des données relues, sa saisie garde ce qui a été tapé.
  const [refreshing, setRefreshing] = useState<string | null>(null);
  useEffect(() => {
    if (!refreshing || !steps) return;
    setRefreshing(null);
    // Relue, l'étape a pu rejoindre « Sans mouvement » (plus d'échéance) : on la reprend telle quelle.
    const found = buildPointSteps(pointInput(), ctx, now, true)
      .flatMap((s) => (s.kind === "quiet" ? s.lines : [s]))
      .find((s) => s.key === refreshing);
    const old = steps.find((s) => s.key === refreshing);
    if (!found || !old) return;
    setSteps(steps.map((s) => (s.key === refreshing ? found : s)));
    setDrafts(({ [refreshing]: draft, ...rest }) => {
      const next = rebaseDraft(shownOf(old), shownOf(found), draft);
      return next ? { ...rest, [refreshing]: next } : rest;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- shownOf lit les corrections du moment
  }, [refreshing, steps, pointInput, ctx, now]);
  const [states, setStates] = useState<Record<string, "done" | "skipped">>({});
  // Ce que chaque étape a écrit, version par version (ref : relu juste après
  // l'écriture, avant le rendu). La dernière fait foi.
  const versions = useRef<Record<string, Version[]>>({});
  const [busy, setBusy] = useState(false);
  const writing = useRef(false);
  const [undoing, setUndoing] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // « Quitter » à confirmer, et où il mène (`to` absent : d'où l'on vient) ;
  // null : pas de confirmation ouverte.
  const [quitTo, setQuitTo] = useState<{ to?: string } | null>(null);
  const startedAt = useRef(0);
  const [elapsed, setElapsed] = useState(0);
  const before = useRef<Before | null>(null);
  const [version, setVersion] = useState(0);

  const list = steps ?? [];
  const labels = useMemo(() => stepLabels(list, isFoyer, names), [list, isFoyer, names]);
  const latest = (key: string): Version | undefined => {
    const stack = versions.current[key] ?? [];
    return stack[stack.length - 1];
  };
  const frozen: PointStep | undefined = list[index];
  // Une étape enregistrée se revoit telle qu'elle a été saisie (ses échéances,
  // confirmées depuis, ne sont plus « à confirmer » dans les données relues).
  const step: PointStep | undefined = frozen && (latest(frozen.key)?.step ?? shownOf(frozen));
  const draft = step ? drafts[step.key] ?? initialDraft(step) : undefined;

  // Garde-fou : l'instant où l'étape (ou la phase) est apparue (stepGuard.ts).
  const shownAt = useRef(0);
  useLayoutEffect(() => {
    shownAt.current = stepClock.now();
  }, [phase, index]);
  const tooSoon = () => stepClock.now() - shownAt.current < STEP_GUARD_MS;

  // Vue profil : la copie d'un bien commun chez l'autre déclarant est relevée
  // par la même opération (en foyer, l'étape a déjà les deux copies).
  const coIds = useMemo(
    () => (isFoyer ? [] : coDeclarantIds(data.households ?? [], profiles, ctx.profileId)),
    [isFoyer, data.households, profiles, ctx.profileId],
  );
  const coKey = coIds.join("|");
  const coData = useRef<Promise<CoOwnerData>>(Promise.resolve({}));
  useEffect(() => {
    coData.current = coKey ? fetchCoOwnerData(coKey.split("|")) : Promise.resolve({});
  }, [coKey]);
  const coOwnersOf = async (s: PointStep): Promise<ValuationTarget[] | undefined> =>
    s.kind === "property" && coKey ? coOwnerTargets(s.label, await coData.current) : undefined;
  const write = async (s: PointStep, values: StepValues, replaces?: SavedPart[]) =>
    saveStep(s, values, { current: currentProfile, today, replaces, coOwners: await coOwnersOf(s) });

  const annualPct = useCallback(
    () => annualObjectives({ accounts, entries, account_history: data.accountHistory, projection }, now.getFullYear()).total?.pct ?? null,
    [accounts, entries, data.accountHistory, projection, now],
  );

  // Une entrée d'historique par étape montrée, de la première à la courante.
  const trail = useRef<{ layer: HistoryLayer; index: number }[]>([]);
  const onStepPop = useRef<(id: number) => void>(() => {});
  const pushStep = (i: number) => {
    const layer: HistoryLayer = openLayer(() => onStepPop.current(layer.id));
    trail.current = [...trail.current, { layer, index: i }];
  };
  /** Ferme (sans naviguer) les entrées d'étapes au-dessus de `keep`. */
  const dropSteps = (keep: number) => {
    const gone = trail.current.slice(keep);
    trail.current = trail.current.slice(0, keep);
    for (const t of gone.reverse()) t.layer.close();
  };
  // Quitter la page autrement (palette, changement de périmètre) : les entrées partent avec elle.
  useEffect(() => () => dropSteps(0), []);

  const start = (i = 0) => {
    startedAt.current = startedAt.current || Date.now();
    before.current ??= {
      net: data.netWorth?.total ?? 0,
      members: Object.fromEntries(memberOrder.map((id) => [id, summaries[id]?.net ?? 0])),
      annualPct: annualPct(),
    };
    setIndex(i);
    setError(null);
    setPhase("step");
    pushStep(i);
  };

  /** Montre l'étape `i` : revient à son entrée si elle est dans la pile, sinon en pose une. */
  const showStep = (i: number) => {
    setIndex(i);
    setError(null);
    setPhase("step");
    const at = trail.current.map((t) => t.index).lastIndexOf(i);
    if (at >= 0) dropSteps(at + 1);
    else pushStep(i);
  };

  /**
   * Quitte le point : retire ses entrées d'historique, puis va à `to`, ou
   * revient d'où l'on vient (l'accueil, à la place du point, s'il n'y a rien
   * derrière).
   */
  const leaving = useRef(false);
  const leave = useCallback(
    async (to?: string) => {
      if (leaving.current) return;
      leaving.current = true;
      if (Object.values(versions.current).some((v) => v.length > 0)) void reload();
      trail.current = [];
      await unwindLayers();
      if (to) navigate(to);
      else if (fromApp) navigate(-1);
      else navigate("/", { replace: true });
    },
    [reload, navigate, fromApp],
  );

  const finish = useCallback(async () => {
    setElapsed(Date.now() - startedAt.current);
    if (!Object.values(versions.current).some((v) => v.length > 0)) {
      void leave();
      return;
    }
    setPhase("saving");
    await reload();
    setVersion((v) => v + 1);
    setPhase("recap");
  }, [reload, leave]);

  const advance = (key: string, state: "done" | "skipped") => {
    setStates((s) => ({ ...s, [key]: state }));
    setError(null);
    if (index + 1 < list.length) {
      setIndex(index + 1);
      pushStep(index + 1);
    } else void finish();
  };

  /** « Retour » de l'écran : comme celui du navigateur, l'étape d'avant (ou l'intro). */
  const stepBack = () => {
    dropSteps(Math.max(0, trail.current.length - 1));
    const below = trail.current[trail.current.length - 1];
    setError(null);
    if (below) setIndex(below.index);
    else setPhase("intro");
  };

  /**
   * Défait la dernière écriture de l'étape `key` (`res`). Refaite après un
   * Retour : la version d'avant est réécrite à sa place, en une requête (la
   * défaire entièrement retirait aussi le relevé d'origine). Sinon, l'opération
   * est supprimée. Rend ce qui a été défait, pour le dire.
   */
  const undoVersion = async (key: string, res: SavedStep): Promise<string> => {
    const stack = versions.current[key] ?? [];
    if (latest(key)?.saved !== res) throw new ApiError(409, "Ce relevé a été modifié depuis.");
    const label = labels[list.findIndex((s) => s.key === key)] ?? key;
    const prev: Version | undefined = stack[stack.length - 2];
    if (prev) {
      const back = await write(prev.step, prev.saved.values, res.parts);
      versions.current = { ...versions.current, [key]: [...stack.slice(0, -2), { ...prev, saved: back }] };
      setDrafts((d) => ({ ...d, [key]: prev.draft }));
      return `${label} : relevé précédent rétabli`;
    }
    await undoStep(res);
    const { [key]: _gone, ...rest } = versions.current;
    versions.current = rest;
    setStates(({ [key]: _was, ...others }) => others);
    return `Relevé de ${label} retiré`;
  };

  /** Annuler (toast) : défait l'écriture ; plus rien d'enregistré, on revient à l'étape. */
  const undoFromToast = async (key: string, res: SavedStep): Promise<string> => {
    const said = await undoVersion(key, res);
    if (!latest(key)) showStep(Math.max(0, list.findIndex((s) => s.key === key)));
    return said;
  };

  /** Annuler (une ligne du récap) : défait, relit, et le récap se met à jour. */
  const undoFromRecap = async (key: string) => {
    const res = latest(key)?.saved;
    if (!res || undoing) return;
    setUndoing(key);
    try {
      const said = await undoVersion(key, res);
      await reload();
      setVersion((v) => v + 1);
      toast.show({ message: said });
    } catch (e) {
      toast.show({ message: operationError(e, "Annulation impossible. Réessaie.") });
    } finally {
      setUndoing(null);
    }
  };

  const validate = async () => {
    // Un geste qui suit de trop près l'apparition de l'étape visait l'écran
    // d'avant : il n'enregistre pas une étape jamais vue.
    if (!step || !draft || writing.current || tooSoon()) return;
    const read = readDraft(step, draft, today);
    if (!read) {
      setError("Un montant est illisible : corrige-le pour continuer.");
      return;
    }
    // Les échéances comptées dans la saisie : confirmées avec le relevé (D1).
    const due = !isAccountStep(step) ? [] : (step.dues ?? []).map((d) => dueRow(d, dueEdits[dueKey(d)], dueCtx));
    const waiting = due.find((r) => !dueReady(r));
    if (waiting) {
      setError(`Échéance du ${fmtDate(waiting.due.date)} : ${waiting.error ?? "cours à saisir"}.`);
      return;
    }
    const redo = latest(step.key);
    // Refaite, l'étape renvoie ce qu'elle contenait ; sinon ses échéances et revenus cochés.
    const values: StepValues =
      read.kind === "property" || read.kind === "quiet" || !isAccountStep(step) ? read
      : redo && (redo.saved.values.kind === "cash" || redo.saved.values.kind === "portfolio")
        ? { ...read, confirms: redo.saved.values.confirms, ops: redo.saved.values.ops }
      : {
        ...read,
        confirms: due.map((r) => ({ plan_id: r.due.plan_id, date: r.due.date, overrides: r.sent })),
        ops: incomeOps(step.accountId, incomeViews(step.income, incomeChoices)),
      };
    writing.current = true;
    setBusy(true);
    try {
      const res = await write(step, values, redo?.saved.parts);
      // L'étape enregistrée se revoit sans ses échéances ni revenus à cocher : le relevé les contient.
      const kept: PointStep = isAccountStep(step) ? { ...step, dues: undefined, income: undefined } : step;
      versions.current = { ...versions.current, [step.key]: [...(versions.current[step.key] ?? []), { saved: res, draft, step: kept }] };
      const key = step.key;
      const said = step.kind === "quiet"
        ? `${step.lines.length > 1 ? `${step.lines.length} relevés` : "Relevé"} du ${fmtDate(today)} enregistré${step.lines.length > 1 ? "s" : ""}`
        : `${labels[index]} : relevé du ${fmtDate(today)} enregistré`;
      toast.show(writtenToast(said, () => undoFromToast(key, res), reload));
      advance(key, "done");
    } catch (e) {
      console.error("[scrat] point : écriture refusée", e);
      setError(operationError(e, "Échec de l'enregistrement — réessaie."));
    } finally {
      writing.current = false;
      setBusy(false);
    }
  };

  const dirty = phase === "step" && step && draft ? isDirty(step, draft) && !states[step.key] : false;
  const quit = useCallback((to?: string) => (dirty ? setQuitTo({ to }) : void leave(to)), [dirty, leave]);

  // Retour a dépilé l'entrée d'une étape (relu à chaque rendu : phase et saisie du moment).
  onStepPop.current = (id) => {
    const at = trail.current.findIndex((t) => t.layer.id === id);
    if (at < 0 || leaving.current) return;
    trail.current = trail.current.slice(0, at);
    if (phase !== "step") {
      void leave();
      return;
    }
    const below = trail.current[trail.current.length - 1];
    if (below) {
      setIndex(below.index);
      setError(null);
    } else if (dirty) {
      // Première étape, saisie non enregistrée : on reste, l'étape garde une entrée, on demande.
      pushStep(index);
      setQuitTo({});
    } else void leave();
  };

  // Échap = quitter (confirmation si la saisie en cours n'est pas enregistrée) ; l'intro aussi.
  useEffect(() => {
    if ((phase !== "step" && phase !== "intro") || quitTo != null) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      e.preventDefault();
      if (phase === "intro") void leave();
      else quit();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [phase, quit, quitTo, leave]);

  // Pendant le point, un lien hors du point (barre latérale) passe par « Quitter » :
  // confirmation si la saisie n'est pas enregistrée, et pas d'entrée d'étape laissée derrière.
  useEffect(() => {
    if (phase === "intro") return;
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element | null)?.closest?.("a[href]");
      if (!(a instanceof HTMLAnchorElement) || a.closest(".pt-root") || (a.target && a.target !== "_self")) return;
      // Routes du navigateur (« /x ») ou du mode démo (« #/x »).
      const to = (a.getAttribute("href") ?? "").replace(/^#/, "");
      if (!to.startsWith("/")) return;
      e.preventDefault();
      e.stopPropagation();
      if (to.split(/[?#]/)[0] !== here) quit(to);
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, [phase, quit, here]);

  // Récap : objectifs par personne (foyer : chaque membre relu pour son objectif long terme).
  const memberData = useMemberData(phase === "recap" && isFoyer ? memberOrder : [], version);

  const eyebrow = `${pointTitle(now)} · ${isFoyer ? "foyer" : names(ctx.profileId)}`;
  const nextMonth = monthName(new Date(now.getFullYear(), now.getMonth() + 1, 1));

  if (!everLoaded || !steps) {
    return (
      <PointFrame label="Faire le point">
        <PointTop title="Faire le point" onClose={() => void leave()} />
        <div className="pt-body">
          <p className="pt-lead" role="status">Chargement…</p>
        </div>
      </PointFrame>
    );
  }

  if (phase === "intro") {
    return (
      <PointFrame label="Faire le point">
        <PointIntro
          steps={list}
          eyebrow={eyebrow}
          currency={currency}
          isFoyer={isFoyer}
          memberOrder={memberOrder}
          stepOrder={stepOrder}
          lines={<BilanInvite />}
          names={names}
          offline={offline}
          reader={reason === "lecture"}
          onStart={start}
          onLeave={() => void leave()}
          onRedoAll={() => {
            setAll(true);
            setSteps(null);
          }}
        />
      </PointFrame>
    );
  }

  if (phase === "saving") {
    return (
      <PointFrame label="Faire le point">
        <PointTop title="Récapitulatif" onClose={() => void leave()} />
        <div className="pt-body">
          <p className="pt-lead" role="status">Mise à jour du patrimoine…</p>
        </div>
      </PointFrame>
    );
  }

  if (phase === "recap") {
    const from = lastPoint ?? data.history[0]?.date ?? null;
    const breakdown =
      from && from < today && data.history.length
        ? decompose({ accounts, entries, history: data.history, account_history: data.accountHistory, properties, property_updates: propertyUpdates, loans }, from, today, today)
        : null;
    const savedKeys = new Set(Object.entries(states).filter(([, s]) => s === "done").map(([k]) => k));
    const b0 = before.current;
    const goals: GoalLine[] = [];
    if (isFoyer) {
      for (const id of memberOrder) {
        const t = memberData[id]?.ultimate_target;
        if (!t) continue;
        const saved = breakdown?.perAccount.filter((a) => a.accountId.startsWith(`${id}:`)).reduce((s, a) => s + a.versements, 0);
        goals.push({
          profileId: id,
          name: names(id),
          saved,
          target: t.amount,
          targetDate: t.target_date,
          before: b0?.members[id] ?? 0,
          after: summaries[id]?.net ?? memberData[id]?.net_worth?.total ?? 0,
        });
      }
    } else if (data.ultimateTarget) {
      goals.push({
        target: data.ultimateTarget.amount,
        targetDate: data.ultimateTarget.target_date,
        before: b0?.net ?? 0,
        after: data.netWorth?.total ?? 0,
      });
    }
    const afterAnnual = annualPct();
    const annual: AnnualLine | null = afterAnnual != null ? { year: now.getFullYear(), before: b0?.annualPct ?? null, after: afterAnnual } : null;
    return (
      <PointFrame label="Récapitulatif du point">
        <PointRecap
          eyebrow={eyebrow}
          breakdown={breakdown}
          steps={list.map((s) => latest(s.key)?.step ?? s)}
          savedKeys={savedKeys}
          recorded={Object.fromEntries(Object.entries(versions.current).flatMap(([k, v]) => (v.length ? [[k, v[v.length - 1].saved.values]] : [])))}
          onUndo={(key) => void undoFromRecap(key)}
          undoing={undoing}
          equity={{ properties, property_updates: propertyUpdates, loans }}
          historyStart={data.history[0]?.date}
          elapsedMs={elapsed}
          today={today}
          currency={currency}
          isFoyer={isFoyer}
          memberOrder={memberOrder}
          names={names}
          goals={goals}
          annual={annual}
          hasPer={accounts.some((a) => a.envelope_type === "per")}
          nextMonth={nextMonth}
          onHome={() => void leave()}
        />
      </PointFrame>
    );
  }

  if (!step || !draft) return null;
  const stepStates: StepState[] = list.map((s, i) => (i === index ? "current" : states[s.key] ?? "todo"));
  const setDraft = (d: StepDraft) => setDrafts((all) => ({ ...all, [step.key]: d }));
  // Un revenu coché ou corrigé change le pré-rempli : ce qui n'a pas été tapé le suit.
  const chooseIncome = (next: IncomeChoices) => {
    const fresh = shownOf(frozen!, dueEdits, next);
    setIncomeChoices(next);
    setDrafts(({ [step.key]: d, ...rest }) => {
      const rebased = rebaseDraft(step, fresh, d);
      return rebased ? { ...rest, [step.key]: rebased } : rest;
    });
  };
  const owners = step.owners.map(names).join(" & ");
  // « Sans mouvement », rien de corrigé : un geste valide tout tel quel.
  const quietAsIs = draft.kind === "quiet" && Object.keys(draft.balances).length === 0;
  const sub =
    step.kind === "quiet"
      ? isFoyer ? owners : null
      : step.kind === "property"
      ? step.owners.length > 1
        ? `${owners} · bien commun`
        : isFoyer
          ? owners
          : step.loanCrd != null ? "Valeur estimée" : "Valeur estimée et capital restant dû"
      : [
          isFoyer ? owners : null,
          step.kind === "portfolio" ? "cours du jour" : step.ceilingPct != null ? `${fmtPct(step.ceilingPct, { decimals: 0 })} du plafond` : null,
        ]
          .filter(Boolean)
          .join(" · ");

  return (
    <PointFrame label={pointTitle(now)}>
      <PointTop
        title={pointTitle(now)}
        onClose={() => quit()}
        action={
          <button type="button" className="pt-link" onClick={() => quit()}>
            Plus tard
          </button>
        }
      />
      <PointProgress states={stepStates} />
      {/* Entrée : champ suivant ; seul le dernier champ enregistre (enterToNextField). */}
      <form
        className="pt-body"
        onSubmit={(e) => {
          e.preventDefault();
          if (!busy) void validate();
        }}
        onKeyDown={enterToNextField}
        noValidate
      >
        <div className="pt-stepnav">
          <span className="pt-count num">
            {index + 1} / {list.length}
          </span>
          <span className="pt-stepnav-links">
            <button type="button" className="pt-link pt-link--muted" onClick={stepBack}>
              Retour
            </button>
          </span>
        </div>
        <div className="pt-acct">
          <StepMark step={step} names={names} memberOrder={memberOrder} isFoyer={isFoyer} />
          <div>
            <h2 className="pt-acct-name">{step.label}</h2>
            {sub && <div className="pt-acct-sub">{sub}</div>}
          </div>
        </div>
        {/* Échéances programmées du compte, avant les champs : déjà comptées
            dans la saisie, confirmées avec le relevé (D1). « Pas cette fois »
            l'écrit tout de suite, l'étape repart des données relues. Pas sur
            une étape enregistrée : son relevé les a confirmées. */}
        {states[step.key] !== "done" && isAccountStep(step) && (
          <DueCard
            due={step.dues ?? []}
            accounts={accounts}
            positions={allPositions}
            plans={plans}
            currency={currency}
            isFoyer={isFoyer}
            disabled={offline}
            onDone={async () => {
              await reload();
              setRefreshing(step.key);
            }}
            phone={isPhone}
            className="pt-due"
            included
            edits={dueEdits}
            onEdits={(next) => {
              // Une correction change le pré-rempli : ce qui n'a pas été tapé le suit.
              const old = step;
              const fresh = shownOf(frozen!, next);
              setDueEdits(next);
              setDrafts(({ [old.key]: d, ...rest }) => {
                const rebased = rebaseDraft(old, fresh, d);
                return rebased ? { ...rest, [old.key]: rebased } : rest;
              });
            }}
          />
        )}
        {step.kind === "cash" && draft.kind === "cash" && (
          <CashForm
            step={step}
            draft={draft}
            onDraft={setDraft}
            today={today}
            currency={currency}
            choices={incomeChoices}
            onChoices={chooseIncome}
            onProgram={!offline && step.recurring && !plans.some((p) => p.account_id === step.accountId && isActive(p, today)) ? () => setProgramming(step) : undefined}
          />
        )}
        {step.kind === "portfolio" && draft.kind === "portfolio" && (
          <PortfolioForm step={step} draft={draft} onDraft={setDraft} today={today} currency={currency} choices={incomeChoices} onChoices={chooseIncome} />
        )}
        {step.kind === "property" && draft.kind === "property" && (
          <PropertyForm step={step} draft={draft} onDraft={setDraft} today={today} currency={currency} onLeaveTo={quit} />
        )}
        {step.kind === "quiet" && draft.kind === "quiet" && (
          <QuietForm
            step={step}
            draft={draft}
            onDraft={setDraft}
            today={today}
            currency={currency}
            isFoyer={isFoyer}
            memberOrder={memberOrder}
            names={names}
          />
        )}
        {error && (
          <Callout tone="warn" icon="alert">
            {error}
          </Callout>
        )}
        {/* Soumis par Entrée depuis le dernier champ. */}
        <button type="submit" hidden aria-hidden="true" tabIndex={-1} />
      </form>
      {/* Deux gestes, deux effets : Passer n'écrit rien ; Enregistrer écrit
          exactement les champs affichés (pré-remplis du dernier relevé). */}
      <PointActions>
        <Button variant="secondary" size="lg" disabled={busy} onClick={() => advance(step.key, states[step.key] === "done" ? "done" : "skipped")}>
          Passer
        </Button>
        <Button variant="primary" size="lg" iconEnd="arrow" disabled={busy} onClick={() => void validate()} className="pt-next-btn">
          {busy ? "Enregistrement…" : quietAsIs ? "Rien n'a bougé" : "Enregistrer"}
        </Button>
      </PointActions>
      {/* « 300 € chaque mois · Programmer » : le programme pré-rempli (S1). */}
      {programming?.recurring && accountOf(programming.accountId) && (
        <PlanSheet
          account={accountOf(programming.accountId)!}
          lines={[]}
          currency={currency}
          profileId={programming.profileId}
          initial={{
            kind: "deposit", amount: programming.recurring.amount, day_of_month: programming.recurring.day,
            every_months: programming.recurring.every, start_date: programming.recurring.next,
          }}
          onClose={() => setProgramming(null)}
          onSaved={async () => {
            await reload();
          }}
        />
      )}
      <Sheet
        open={quitTo != null}
        onClose={() => setQuitTo(null)}
        title="Quitter le point ?"
        description="Les comptes validés sont enregistrés ; tu reprendras où tu en étais."
        footer={
          <>
            <Button variant="secondary" onClick={() => setQuitTo(null)}>
              Continuer
            </Button>
            <Button variant="danger" onClick={() => void leave(quitTo?.to)}>
              Quitter
            </Button>
          </>
        }
      >
        <p className="pt-lead">La saisie de cet écran sera perdue.</p>
      </Sheet>
    </PointFrame>
  );
}
