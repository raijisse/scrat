import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useAppData } from "../../AppDataContext";
import { useScope, useWriteProfile } from "../../ScopeContext";
import { lastPointDate } from "../../utils/accountRecency";
import { localIsoDate } from "../../utils/dates";
import { decompose } from "../../utils/growth";
import { annualObjectives } from "../../utils/objectives";
import { Button, Callout, Sheet, useToast } from "../ui";
import {
  buildPointSteps, monthName, pointTitle, stepLabels, type OwnerCtx, type PointStep,
} from "./pointModel";
import { saveStep, undoStep, type SavedStep } from "./pointWrites";
import { PointActions, PointFrame, PointProgress, PointTop, StepMark, type StepState } from "./PointChrome";
import { CashForm, initialDraft, isDirty, PortfolioForm, PropertyForm, readDraft, type StepDraft } from "./PointStepForms";
import { PointIntro } from "./PointIntro";
import { PointRecap, type AnnualLine, type GoalLine } from "./PointRecap";
import { useMemberData } from "./useMemberData";
import { fmtDate, fmtPct } from "../../utils/format";
import { operationError, writtenToast } from "../../utils/operations";
import "./Point.css";

type Phase = "intro" | "step" | "saving" | "recap";

interface Before {
  net: number;
  members: Record<string, number>;
  annualPct: number | null;
}

/**
 * Faire le point, pas à pas : intro → une étape par compte ou bien → récap.
 * Chaque étape s'écrit à sa validation (rien n'est perdu si l'on quitte en
 * route ; le prochain passage ne propose que ce qui reste). En foyer, les
 * comptes des deux profils s'enchaînent, chacun écrit chez son propriétaire.
 */
export function PointFlow() {
  const data = useAppData();
  const { accounts, entries, allPositions, portfolios, properties, propertyUpdates, loans, envelopeSummaries, projection, currency, everLoaded, profiles, currentProfile, reload } = data;
  const { isFoyer, members, scope, summaries } = useScope();
  const { reason } = useWriteProfile();
  // Hors ligne ou lien de partage : rien ne peut s'écrire.
  const offline = reason === "offline" || reason === "lecture";
  const navigate = useNavigate();
  const toast = useToast();

  const now = useMemo(() => new Date(), []);
  const today = localIsoDate(now);
  const memberOrder = useMemo(() => members.map((m) => m.id), [members]);
  const ctx: OwnerCtx = useMemo(
    () => ({ isFoyer, profileId: scope.kind === "profile" ? scope.id : currentProfile, memberOrder }),
    [isFoyer, scope, currentProfile, memberOrder],
  );
  const names = useCallback((id: string) => profiles.find((p) => p.id === id)?.name ?? id, [profiles]);

  // Les étapes sont figées à l'arrivée : un rechargement en cours de route
  // (cours rafraîchis toutes les minutes) ne doit pas les réordonner.
  const [all, setAll] = useState(false);
  const [steps, setSteps] = useState<PointStep[] | null>(null);
  const [lastPoint, setLastPoint] = useState<string | null>(null);
  useEffect(() => {
    if (!everLoaded || steps) return;
    const input = { accounts, entries, positions: allPositions, portfolios, properties, propertyUpdates, loans, envelopeSummaries, projection };
    setSteps(buildPointSteps(input, ctx, now, all));
    setLastPoint(lastPointDate(entries, propertyUpdates, localIsoDate(now)));
  }, [everLoaded, steps, accounts, entries, allPositions, portfolios, properties, propertyUpdates, loans, envelopeSummaries, projection, ctx, now, all]);

  const [phase, setPhase] = useState<Phase>("intro");
  const [index, setIndex] = useState(0);
  const [drafts, setDrafts] = useState<Record<string, StepDraft>>({});
  const [states, setStates] = useState<Record<string, "done" | "skipped">>({});
  // Ce que chaque étape a écrit (ref : relu juste après l'écriture, avant le rendu).
  const saved = useRef<Record<string, SavedStep>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmQuit, setConfirmQuit] = useState(false);
  const startedAt = useRef(0);
  const [elapsed, setElapsed] = useState(0);
  const before = useRef<Before | null>(null);
  const [version, setVersion] = useState(0);

  const list = steps ?? [];
  const step: PointStep | undefined = list[index];
  const draft = step ? drafts[step.key] ?? initialDraft(step) : undefined;

  const annualPct = useCallback(
    () => annualObjectives({ accounts, entries, account_history: data.accountHistory, projection }, now.getFullYear()).total?.pct ?? null,
    [accounts, entries, data.accountHistory, projection, now],
  );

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
  };

  const leave = useCallback(() => {
    if (Object.keys(saved.current).length > 0) void reload();
    navigate("/");
  }, [reload, navigate]);

  const finish = useCallback(async () => {
    setElapsed(Date.now() - startedAt.current);
    if (Object.keys(saved.current).length === 0) {
      navigate("/");
      return;
    }
    setPhase("saving");
    await reload();
    setVersion((v) => v + 1);
    setPhase("recap");
  }, [reload, navigate]);

  const advance = useCallback(
    (key: string, state: "done" | "skipped") => {
      setStates((s) => ({ ...s, [key]: state }));
      setError(null);
      if (index + 1 < list.length) setIndex(index + 1);
      else void finish();
    },
    [index, list.length, finish],
  );

  /** Annuler (toast) : défait l'écriture de l'étape et y revient. */
  const undo = useCallback(
    async (key: string, res: SavedStep) => {
      await undoStep(res);
      // Ne remplace plus rien : l'opération n'existe plus.
      if (saved.current[key] === res) {
        const { [key]: _gone, ...rest } = saved.current;
        saved.current = rest;
      }
      setStates(({ [key]: _was, ...rest }) => rest);
      setIndex(Math.max(0, list.findIndex((s) => s.key === key)));
      setError(null);
      setPhase("step");
    },
    [list],
  );

  const validate = async () => {
    if (!step) return;
    const values = draft ? readDraft(step, draft, today) : null;
    if (!values) {
      setError("Un montant est illisible : corrige-le pour continuer.");
      return;
    }
    setBusy(true);
    try {
      const res = await saveStep(step, values, { current: currentProfile, today, replaces: saved.current[step.key]?.operationIds });
      saved.current = { ...saved.current, [step.key]: res };
      const label = stepLabels(list, isFoyer, names)[index];
      toast.show(writtenToast(`${label} : relevé du ${fmtDate(today)} enregistré`, () => undo(step.key, res), reload));
      advance(step.key, "done");
    } catch (e) {
      console.error("[scrat] point : écriture refusée", e);
      setError(operationError(e, "Échec de l'enregistrement — réessaie."));
    } finally {
      setBusy(false);
    }
  };

  const dirty = phase === "step" && step && draft ? isDirty(step, draft) && !states[step.key] : false;
  const quit = useCallback(() => (dirty ? setConfirmQuit(true) : leave()), [dirty, leave]);

  // Échap = quitter (confirmation si la saisie en cours n'est pas enregistrée).
  useEffect(() => {
    if (phase !== "step" || confirmQuit) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        quit();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [phase, quit, confirmQuit]);

  // Récap : objectifs par personne (foyer : chaque membre relu pour son objectif long terme).
  const memberData = useMemberData(phase === "recap" && isFoyer ? memberOrder : [], version);

  const eyebrow = `${pointTitle(now)} · ${isFoyer ? "foyer" : names(ctx.profileId)}`;
  const nextMonth = monthName(new Date(now.getFullYear(), now.getMonth() + 1, 1));

  if (!everLoaded || !steps) {
    return (
      <PointFrame label="Faire le point">
        <PointTop title="Faire le point" onClose={() => navigate("/")} />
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
          names={names}
          offline={offline}
          reader={reason === "lecture"}
          onStart={start}
          onLeave={leave}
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
        <PointTop title="Récapitulatif" onClose={() => navigate("/")} />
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
          steps={list}
          savedKeys={savedKeys}
          recorded={Object.fromEntries(Object.entries(saved.current).map(([k, s]) => [k, s.values]))}
          equity={{ properties, property_updates: propertyUpdates, loans }}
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
          onHome={() => navigate("/")}
        />
      </PointFrame>
    );
  }

  if (!step || !draft) return null;
  const stepStates: StepState[] = list.map((s, i) => (i === index ? "current" : states[s.key] ?? "todo"));
  const setDraft = (d: StepDraft) => setDrafts((all) => ({ ...all, [step.key]: d }));
  const owners = step.owners.map(names).join(" & ");
  const sub =
    step.kind === "property"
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
        onClose={quit}
        action={
          <button type="button" className="pt-link" onClick={quit}>
            Plus tard
          </button>
        }
      />
      <PointProgress states={stepStates} />
      <form
        className="pt-body"
        onSubmit={(e) => {
          e.preventDefault();
          if (!busy) void validate();
        }}
        noValidate
      >
        <div className="pt-stepnav">
          <span className="pt-count num">
            {index + 1} / {list.length}
          </span>
          <span className="pt-stepnav-links">
            <button type="button" className="pt-link pt-link--muted" onClick={() => (index > 0 ? setIndex(index - 1) : setPhase("intro"))}>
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
        {step.kind === "cash" && draft.kind === "cash" && (
          <CashForm step={step} draft={draft} onDraft={setDraft} today={today} currency={currency} />
        )}
        {step.kind === "portfolio" && draft.kind === "portfolio" && (
          <PortfolioForm step={step} draft={draft} onDraft={setDraft} today={today} currency={currency} />
        )}
        {step.kind === "property" && draft.kind === "property" && (
          <PropertyForm step={step} draft={draft} onDraft={setDraft} today={today} currency={currency} />
        )}
        {error && (
          <Callout tone="warn" icon="alert">
            {error}
          </Callout>
        )}
        {/* Soumis par Entrée depuis n'importe quel champ. */}
        <button type="submit" hidden aria-hidden="true" tabIndex={-1} />
      </form>
      {/* Deux gestes, deux effets : Passer n'écrit rien ; Enregistrer écrit
          exactement les champs affichés (pré-remplis du dernier relevé). */}
      <PointActions>
        <Button variant="secondary" size="lg" disabled={busy} onClick={() => advance(step.key, states[step.key] === "done" ? "done" : "skipped")}>
          Passer
        </Button>
        <Button variant="primary" size="lg" iconEnd="arrow" disabled={busy} onClick={() => void validate()} className="pt-next-btn">
          {busy ? "Enregistrement…" : "Enregistrer"}
        </Button>
      </PointActions>
      <Sheet
        open={confirmQuit}
        onClose={() => setConfirmQuit(false)}
        title="Quitter le point ?"
        description="Les comptes validés sont enregistrés ; tu reprendras où tu en étais."
        footer={
          <>
            <Button variant="secondary" onClick={() => setConfirmQuit(false)}>
              Continuer
            </Button>
            <Button variant="danger" onClick={leave}>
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
