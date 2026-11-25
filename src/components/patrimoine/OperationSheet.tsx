import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { invoke } from "../../invoke-adapter";
import type { Account, Op, OperationRecord, PortfolioLine, Position, SearchResult } from "../../types";
import { AmountInput, Button, Callout, Chip, enterToNextField, Money, Sheet, Tabs, useToast } from "../ui";
import { parseAmount } from "../../utils/parseAmount";
import { todayLocalIso } from "../../utils/dates";
import { fmtDate, fmtNumber } from "../../utils/format";
import { frenchDay } from "../../utils/growth";
import { cashLabel, hasEuroFund } from "../../utils/cash";
import { asIsin } from "../../utils/isin";
import { holdsSecurities } from "../../utils/accountRows";
import {
  applyOps, buyOp, cashOp, coverageStart, deleteCreated, fundingOf, inputValue, operationError, reinvestOp, round2, sellOp, settle, updateOp,
  writtenToast,
} from "../../utils/operations";
import "./OperationSheet.css";

/**
 * « Opération » : une feuille à onglets, un seul formulaire par geste
 * (ux-d10) — Versement · Retrait · Achat · Vente · Dividende / Intérêts ·
 * Correction. Un geste = une opération envoyée en une requête ; le serveur
 * calcule les soldes. Montants en AmountInput (virgule, clavier décimal),
 * Entrée valide. Ouverte sur une opération du journal, elle la modifie.
 */

export type OpTab = "versement" | "retrait" | "achat" | "vente" | "dividende" | "interets" | "correction";

const TAB_LABEL: Record<OpTab, string> = {
  versement: "Versement",
  retrait: "Retrait",
  achat: "Achat",
  vente: "Vente",
  dividende: "Dividende",
  interets: "Intérêts",
  correction: "Correction",
};

/** Accord de « enregistré » avec le libellé de l'onglet (la vente, les intérêts). */
const AGREE: Record<OpTab, "" | "e" | "s"> = {
  versement: "", retrait: "", achat: "", vente: "e", dividende: "", interets: "s", correction: "e",
};

const EDIT_TITLE: Record<OpTab, string> = {
  versement: "Modifier le versement",
  retrait: "Modifier le retrait",
  achat: "Modifier l'achat",
  vente: "Modifier la vente",
  dividende: "Modifier le dividende",
  interets: "Modifier les intérêts",
  correction: "Modifier la correction",
};

/** L'onglet qui modifie une opération du journal (null : pas par cette feuille). */
export function tabOfOperation(kind: OperationRecord["kind"]): OpTab | null {
  switch (kind) {
    case "deposit": return "versement";
    case "withdrawal": return "retrait";
    case "interest": return "interets";
    case "dividend": return "dividende";
    case "correction": return "correction";
    case "buy": return "achat";
    case "sell": return "vente";
    default: return null;
  }
}

export function tabsFor(account: Pick<Account, "envelope_type" | "asset_class">, hasLines: boolean): OpTab[] {
  if (!holdsSecurities(account)) return ["versement", "retrait", "interets", "correction"];
  return hasLines
    ? ["versement", "retrait", "achat", "vente", "dividende", "correction"]
    : ["versement", "retrait", "achat", "correction"];
}

export interface Editing {
  record: OperationRecord;
  /** Ce que l'opération a fait aux espèces : les aperçus partent d'avant elle. */
  cashDelta: number;
}

interface Props {
  account: Account;
  /** Espèces actuelles (dernière saisie). */
  cash: number;
  /** Dernier solde constaté : un mouvement d'espèces ne peut pas le précéder. */
  lastDate: string | null;
  lines: PortfolioLine[];
  initialTab?: OpTab;
  initialPositionId?: string;
  currency: string;
  onClose: () => void;
  /** Après écriture : recharger. La feuille attend la fin du rechargement
   *  avant de se fermer (espèces à jour pour l'opération suivante). */
  onDone: () => void | Promise<void>;
  /** Titulaire du compte en vue foyer ; profil courant sinon. */
  profileId?: string;
  /** Opération du journal à modifier : onglet et ligne figés. */
  editing?: Editing;
}

const NEW_LINE = "__new__";

/** Place factice d'une ligne sans cotation choisie par son ISIN. */
const MANUAL_EXCHANGE = "manuel";

/** Champs d'une opération du journal, pour pré-remplir sa modification. */
function prefill(req: Op | undefined) {
  const r = req as Partial<Record<string, unknown>> | undefined;
  const num = (k: string) => (typeof r?.[k] === "number" ? (r[k] as number) : null);
  const reinvest = req?.kind === "dividend" ? req.reinvest : undefined;
  return {
    amount: req?.kind === "correction" ? inputValue(req.balance, 2) : inputValue(num("amount"), 2),
    date: typeof r?.date === "string" ? (r.date as string) : null,
    deductible: req?.kind === "deposit" ? !!req.deductible : true,
    shares: inputValue(num("shares"), 6),
    price: inputValue(reinvest?.price ?? num("price"), 4),
    deposit: req?.kind === "buy" && (req.deposit ?? 0) > 0 ? inputValue(req.deposit, 2) : "",
    divMode: (reinvest ? "reinvest" : "cash") as "cash" | "reinvest",
    held: req?.kind === "buy" ? req.paid === false : null,
  };
}

/** La ligne visée par une opération du journal (ids de la vue courante). */
function lineOfRecord(record: OperationRecord | undefined): string | null {
  const e = record?.effects.find((x) => x.type === "shares" || x.type === "position_created");
  return e && "position_id" in e ? e.position_id : null;
}

export function OperationSheet({
  account, cash: cashNow, lastDate, lines, initialTab, initialPositionId, currency, onClose, onDone, profileId, editing,
}: Props) {
  const today = todayLocalIso();
  const record = editing?.record;
  const editTab = record ? tabOfOperation(record.kind) : null;
  const tabs = editTab ? [editTab] : tabsFor(account, lines.length > 0);
  const init = prefill(record?.request);
  // En modification, les espèces d'avant l'opération : aperçus et bornes en partent.
  const cash = editing ? round2(cashNow - editing.cashDelta) : cashNow;
  const [tab, setTab] = useState<OpTab>(editTab ?? (initialTab && tabs.includes(initialTab) ? initialTab : tabs[0]));
  const [amount, setAmount] = useState(init.amount);
  const [date, setDate] = useState(init.date ?? today);
  const [deductible, setDeductible] = useState(init.deductible);
  const [positionId, setPositionId] = useState(lineOfRecord(record) ?? initialPositionId ?? lines[0]?.position.id ?? NEW_LINE);
  const [shares, setShares] = useState(init.shares);
  const [price, setPrice] = useState(init.price);
  const [deposit, setDeposit] = useState(init.deposit);
  const [divMode, setDivMode] = useState<"cash" | "reinvest">(init.divMode);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<SearchResult[]>([]);
  const [pick, setPick] = useState<SearchResult | null>(null);
  // Recherche aboutie (résultats ou rien) : un ISIN sans cotation se propose alors.
  const [searched, setSearched] = useState("");
  // Ligne sans cotation (UC absente de Yahoo) : ticker = son ISIN, nom saisi.
  const [manualName, setManualName] = useState("");
  // Compte qui n'a encore qu'un solde : ses premières lignes sont déjà détenues (rend10).
  const firstLines = lines.length === 0 && cash > 0;
  const [held, setHeld] = useState(init.held ?? firstLines);
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const debounce = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Onglet et ligne déjà pré-remplis : une modification part de l'opération,
  // et le double effet du StrictMode ne doit pas écraser la saisie.
  const prefilled = useRef(record ? `${tab}|${positionId}` : "");

  const line = lines.find((l) => l.position.id === positionId) ?? null;
  const pos: Position | null = line?.position ?? null;
  const isNew = tab === "achat" && !record && (positionId === NEW_LINE || !pos);
  // Un ISIN que la recherche ne connaît pas : une ligne sans cotation (UC).
  const unquoted = asIsin(query);

  // Cours pré-rempli, arrondi (ux-m07), à chaque changement de ligne.
  useEffect(() => {
    const key = `${tab}|${positionId}`;
    if (key === prefilled.current) return;
    prefilled.current = key;
    if ((tab === "achat" || tab === "vente" || tab === "dividende") && line) setPrice(inputValue(line.current_price ?? line.position.avg_cost));
    if (tab === "correction") setAmount(inputValue(cash, 2));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, positionId]);

  useEffect(() => () => { if (debounce.current) clearTimeout(debounce.current); }, []);

  // Onglet choisi : le focus va à son champ principal (audit S6 ; il restait
  // sur l'onglet). En effet de mise en page, dans le geste : le clavier s'ouvre.
  const formRef = useRef<HTMLFormElement>(null);
  const focusMain = useRef(false);
  useLayoutEffect(() => {
    if (!focusMain.current) return;
    focusMain.current = false;
    const el = formRef.current?.querySelector<HTMLElement>("[data-autofocus]");
    el?.focus();
    if (el instanceof HTMLInputElement) el.select();
  }, [tab]);

  const x = parseAmount(amount);
  const n = parseAmount(shares);
  const p = parseAmount(price);
  const dep = parseAmount(deposit);
  const isPer = account.envelope_type === "per";
  // « Liquidités » seulement à côté de lignes détenues ; sinon « Solde », comme le point (audit S2).
  const cashBeside = lines.some((l) => l.position.shares > 0);
  // « Fonds euros » sur une assurance-vie ou un PER (cashLabel).
  const cashName = cashLabel(account.envelope_type);
  const cashLow = cashLabel(account.envelope_type, { lower: true });

  // Titres (achat, vente, réinvestissement) : datés à partir du début de
  // l'historique des parts ; avant le dernier relevé, les parts seules bougent.
  const titles = tab === "achat" || tab === "vente" || (tab === "dividende" && divMode === "reinvest");
  const hasLines = lines.length > 0;
  const coverage = hasLines ? coverageStart(lines.map((l) => l.position)) : null;
  const sharesOnlyToday = titles && hasLines && coverage === null;
  const opDate = sharesOnlyToday ? today : date;
  const minDate = titles ? coverage : lastDate;
  const dateInvalid = !opDate || opDate > today || (minDate != null && opDate < minDate);
  const beforeReading = titles && lastDate != null && opDate < lastDate;

  const funding = fundingOf(n, p, cash);
  const paid = !(tab === "achat" && (isNew ? held : init.held === true));
  const needsDeposit = tab === "achat" && paid && !beforeReading && funding.shortfall > 0;
  const depositValue = needsDeposit && deposit === "" ? inputValue(funding.shortfall, 2) : deposit;
  const depositNum = needsDeposit ? (deposit === "" ? funding.shortfall : dep) : 0;
  const soldBefore = record?.request.kind === "sell" ? record.request.shares : 0;
  const heldShares = (pos?.shares ?? 0) + soldBefore;

  let invalid = busy || dateInvalid;
  if (tab === "versement" || tab === "retrait" || tab === "interets") invalid ||= !(x > 0);
  if (tab === "retrait") invalid ||= x > cash + 0.005;
  if (tab === "correction") invalid ||= !Number.isFinite(x) || x < 0;
  if (tab === "dividende") invalid ||= !(x > 0) || (divMode === "reinvest" && (!pos || !(p > 0)));
  if (tab === "achat") invalid ||= !(n > 0) || !(p > 0) || (isNew && !pick) || (needsDeposit && !(depositNum >= funding.shortfall));
  const oversell = tab === "vente" && pos != null && n > heldShares + 1e-9;
  if (tab === "vente") invalid ||= !pos || !(n > 0) || !(p > 0) || oversell;

  const search = (value: string) => {
    setQuery(value);
    setPick(null);
    setSearched("");
    if (debounce.current) clearTimeout(debounce.current);
    if (value.trim().length < 2) { setResults([]); return; }
    debounce.current = setTimeout(async () => {
      try { setResults(await invoke<SearchResult[]>("search_ticker", { query: value })); } catch { setResults([]); }
      setSearched(value);
    }, 300);
  };

  function build(): Op {
    const base = { accountId: account.id, date: opDate };
    switch (tab) {
      case "versement": return cashOp("versement", { ...base, amount: x, deductible: isPer && deductible });
      case "retrait": return cashOp("retrait", { ...base, amount: x });
      case "interets": return cashOp("interets", { ...base, amount: x });
      case "correction": return cashOp("correction", { ...base, amount: x });
      case "dividende":
        return divMode === "reinvest" && pos
          ? reinvestOp({ ...base, positionId: pos.id, amount: x, price: p })
          : cashOp("dividende", { ...base, amount: x });
      case "achat":
        return isNew
          ? buyOp({
              ...base, shares: n, price: p, deposit: depositNum, paid,
              // Ligne crypto : classée crypto d'emblée, dans la même requête.
              newLine: {
                ticker: pick!.symbol,
                label: pick!.exchange === MANUAL_EXCHANGE ? manualName.trim() || pick!.symbol : pick!.name,
                assetClass: pick!.quote_type === "CRYPTOCURRENCY" ? "crypto" : undefined,
              },
            })
          : buyOp({ ...base, positionId: pos!.id, shares: n, price: p, deposit: depositNum, paid });
      case "vente": return sellOp({ ...base, positionId: pos!.id, shares: n, price: p });
    }
  }

  /** Une modification rejoue la demande d'origine : la ligne (nouvelle ou
   *  détenue) et le règlement restent ceux de l'opération. */
  function edited(req: Op, next: Op): Op {
    if (req.kind === "buy" && next.kind === "buy") {
      return { ...req, date: next.date, shares: next.shares, price: next.price, deposit: req.paid === false ? 0 : next.deposit };
    }
    if (req.kind === "dividend" && next.kind === "dividend" && req.reinvest) {
      return { ...req, date: next.date, amount: next.amount, reinvest: { ...req.reinvest, price: next.reinvest?.price ?? req.reinvest.price } };
    }
    return next;
  }

  const submit = async (e?: FormEvent) => {
    e?.preventDefault();
    if (invalid) return;
    setBusy(true);
    setError(null);
    try {
      const op = build();
      const what = `${TAB_LABEL[tab]} du ${fmtDate(op.kind === "position_fix" ? today : op.date)}`;
      if (record) {
        await updateOp(record.id, edited(record.request, op), { profileId, expectedCash: cashNow });
        toast.show(writtenToast(`${what} modifié${AGREE[tab]}`, () => updateOp(record.id, record.request, { profileId }), onDone));
      } else {
        const created = await applyOps([op], { profileId, expectedCash: cashNow });
        toast.show(writtenToast(`${what} enregistré${AGREE[tab]}`, () => deleteCreated(created, { profileId }), onDone));
      }
    } catch (err) {
      setError(operationError(err));
      setBusy(false);
      return;
    }
    await settle(onDone);
    setBusy(false);
    if (tab === "achat" && isNew && held) {
      // Reprise d'un portefeuille : la ligne est là, reste à caler les espèces.
      setNotice(`Ligne ajoutée : indique maintenant ${hasEuroFund(account.envelope_type) ? "le fonds euros réel" : "les liquidités réelles"}.`);
      setPick(null); setQuery(""); setShares(""); setPrice("");
      setTab("correction");
      setAmount(inputValue(cash, 2));
      return;
    }
    onClose();
  };

  const field = (label: string, input: React.ReactNode, hint?: React.ReactNode) => (
    <label className="pat-field">
      <span>{label}</span>
      {input}
      {hint && <span className="pat-field-hint">{hint}</span>}
    </label>
  );
  const dateHint = titles
    ? sharesOnlyToday
      ? "Historique des parts incomplet : datée du jour."
      : beforeReading
        ? `Avant le dernier relevé (le ${frenchDay(lastDate!)}) : parts seules, ${cashLow} inchangé${hasEuroFund(account.envelope_type) ? "" : "es"}.`
        : coverage ? `Au plus tôt le ${frenchDay(coverage)}.` : undefined
    : lastDate ? `Au plus tôt le ${frenchDay(lastDate)}.` : undefined;
  const dateField = field(
    "Date",
    <input
      className="ui-input" type="date" value={opDate} min={minDate ?? undefined} max={today}
      onChange={(e) => setDate(e.target.value)} aria-invalid={dateInvalid || undefined} disabled={sharesOnlyToday}
    />,
    dateHint,
  );
  const amountField = (label: string) =>
    field(label, <AmountInput className="ui-input" value={amount} onChange={(raw) => setAmount(raw)} enterKeyHint="next" data-autofocus placeholder="0,00" />);
  const after = (balance: number) => (
    <div className="pat-sum"><span>{cashBeside ? `${cashName} après` : "Solde après"}</span><Money value={balance} currency={currency} decimals={2} /></div>
  );
  const lineSelect = (withNew: boolean) => (
    field("Ligne", (
      <select className="ui-input" value={positionId} onChange={(e) => setPositionId(e.target.value)} disabled={!!record}>
        {lines.map((l) => <option key={l.position.id} value={l.position.id}>{l.position.ticker} — {l.position.label}</option>)}
        {withNew && <option value={NEW_LINE}>Nouvelle ligne…</option>}
      </select>
    ))
  );

  const title = TAB_LABEL[tab];
  return (
    <Sheet
      open
      onClose={onClose}
      title={record ? EDIT_TITLE[tab] : "Opération"}
      description={account.label}
      dismissible={!busy}
      footer={
        <div className="pat-sheet-foot">
          <Button variant="ghost" onClick={onClose}>Annuler</Button>
          <Button variant="primary" type="submit" form="op-form" disabled={invalid}>{busy ? "…" : `Enregistrer ${title.toLowerCase()}`}</Button>
        </div>
      }
    >
      {!record && (
        // Un onglet cliqué (ou activé par Entrée) passe la main à son montant ;
        // les flèches, elles, restent dans les onglets.
        <div className="pat-op-tabs" onClickCapture={() => { focusMain.current = true; }}>
          <Tabs<OpTab>
            className={tabs.length > 4 ? "pat-tabs pat-op-tabs--grid" : "pat-tabs"}
            label="Type d'opération"
            value={tab}
            onChange={(t) => {
              setTab(t);
              setError(null);
              setNotice(null);
              // La correction part des espèces actuelles, déjà là quand le focus y arrive.
              setAmount(t === "correction" ? inputValue(cash, 2) : "");
            }}
            items={tabs.map((t) => ({ value: t, label: TAB_LABEL[t] }))}
          />
        </div>
      )}
      <form id="op-form" ref={formRef} className="pat-form" onSubmit={submit} onKeyDown={enterToNextField} noValidate>
        {notice && <Callout icon="checkc">{notice}</Callout>}

        {tab === "versement" && (
          <>
            {amountField("Montant versé")}
            {dateField}
            {isPer && (
              <label className="pat-check">
                <input type="checkbox" checked={deductible} onChange={(e) => setDeductible(e.target.checked)} />
                Versement déductible du revenu imposable
              </label>
            )}
            {x > 0 && after(round2(cash + x))}
          </>
        )}
        {tab === "retrait" && (
          <>
            {amountField("Montant retiré")}
            {dateField}
            {x > 0 && after(round2(cash - x))}
            {x > cash + 0.005 && <p className="pat-field-error">Le retrait dépasse les espèces disponibles (<Money value={cash} currency={currency} decimals={2} />).</p>}
          </>
        )}
        {tab === "interets" && (
          <>
            {amountField("Intérêts crédités")}
            {dateField}
            {x > 0 && after(round2(cash + x))}
          </>
        )}
        {tab === "correction" && (
          <>
            {field(
              cashBeside ? (hasEuroFund(account.envelope_type) ? "Fonds euros réel" : "Liquidités réelles") : "Nouveau solde",
              <AmountInput className="ui-input" value={amount} onChange={(raw) => setAmount(raw)} enterKeyHint="next" data-autofocus onFocus={(e) => e.currentTarget.select()} />,
              <>{record ? "Avant : " : "Aujourd'hui : "}<Money value={cash} currency={currency} decimals={2} /> · l'écart compte comme gain ou perte.</>,
            )}
            {dateField}
            {Number.isFinite(x) && Math.abs(x - cash) >= 0.005 && (
              <Chip variant="neutral" num>
                <Money value={x - cash} currency={currency} decimals={2} signed /> d'écart
              </Chip>
            )}
          </>
        )}
        {tab === "dividende" && (
          <>
            {amountField("Montant du dividende")}
            <div className="pat-field" role="radiogroup" aria-label="Destination">
              <span>Destination</span>
              <label className="pat-check"><input type="radio" name="div" checked={divMode === "cash"} disabled={!!record} onChange={() => setDivMode("cash")} /> Reçu en espèces</label>
              <label className="pat-check"><input type="radio" name="div" checked={divMode === "reinvest"} disabled={!!record} onChange={() => setDivMode("reinvest")} /> Réinvesti dans une ligne</label>
            </div>
            {divMode === "reinvest" ? (
              <>
                {lineSelect(false)}
                {field("Cours de réinvestissement", <AmountInput className="ui-input" value={price} onChange={(raw) => setPrice(raw)} enterKeyHint="next" />)}
                {dateField}
              </>
            ) : (
              <>
                {dateField}
                {x > 0 && after(round2(cash + x))}
              </>
            )}
          </>
        )}
        {tab === "achat" && (
          <>
            {lines.length > 0 && lineSelect(!record)}
            {isNew && (
              <>
                {firstLines && (
                  <Callout>
                    Ajoute tes lignes avec leur prix de revient, puis {hasEuroFund(account.envelope_type) ? "le fonds euros réel" : "les liquidités réelles"}.
                  </Callout>
                )}
                {field("Titre", (
                  <input className="ui-input" type="text" autoComplete="off" enterKeyHint="next" placeholder="Nom, ISIN ou ticker" value={query} onChange={(e) => search(e.target.value)} data-autofocus />
                ), pick ? `${pick.symbol} · ${pick.name}` : undefined)}
                {!pick && results.length === 0 && searched === query && unquoted && (
                  <ul className="pat-results" role="listbox" aria-label="Résultats">
                    <li>
                      <button
                        type="button"
                        role="option"
                        aria-selected={false}
                        onClick={() => {
                          setPick({ symbol: unquoted, name: unquoted, exchange: MANUAL_EXCHANGE, quote_type: "MUTUALFUND" });
                          setQuery(unquoted);
                        }}
                      >
                        <b>{unquoted}</b><span>Sans cotation</span><small>ISIN</small>
                      </button>
                    </li>
                  </ul>
                )}
                {pick?.exchange === MANUAL_EXCHANGE && field("Nom du support", (
                  <input className="ui-input" type="text" autoComplete="off" enterKeyHint="next" placeholder={pick.symbol} value={manualName} onChange={(e) => setManualName(e.target.value)} />
                ))}
                {!pick && results.length > 0 && (
                  <ul className="pat-results" role="listbox" aria-label="Résultats">
                    {results.slice(0, 8).map((r) => (
                      <li key={r.symbol}>
                        <button type="button" role="option" aria-selected={false} onClick={() => { setPick(r); setQuery(`${r.symbol} — ${r.name}`); setResults([]); }}>
                          <b>{r.symbol}</b><span>{r.name}</span><small>{r.exchange}</small>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
                <label className="pat-check">
                  <input type="checkbox" checked={held} onChange={(e) => setHeld(e.target.checked)} />
                  Ligne déjà détenue (sans toucher {hasEuroFund(account.envelope_type) ? "au fonds euros" : "aux liquidités"})
                </label>
              </>
            )}
            <div className="pat-row2">
              {field("Parts", <AmountInput className="ui-input" value={shares} onChange={(raw) => setShares(raw)} enterKeyHint="next" data-autofocus={!isNew || undefined} placeholder="ex. 12,5" />)}
              {field(!paid ? "Prix de revient (PRU)" : "Cours d'achat", <AmountInput className="ui-input" value={price} onChange={(raw) => setPrice(raw)} enterKeyHint="next" placeholder="ex. 450,00" />)}
            </div>
            {dateField}
            {funding.cost > 0 && (
              <div className="pat-sum"><span>{paid && !beforeReading ? "Coût de l'achat" : "Valeur au prix de revient"}</span><Money value={funding.cost} currency={currency} decimals={2} /></div>
            )}
            {needsDeposit && field(
              "Versement préalable",
              <AmountInput className="ui-input" value={depositValue} onChange={(raw) => setDeposit(raw)} />,
              <>{hasEuroFund(account.envelope_type) ? "Fonds euros insuffisant" : "Liquidités insuffisantes"} (<Money value={cash} currency={currency} decimals={2} />) : au moins <Money value={funding.shortfall} currency={currency} decimals={2} /> à verser, le surplus reste en espèces.</>,
            )}
          </>
        )}
        {tab === "vente" && (
          <>
            {lineSelect(false)}
            <div className="pat-row2">
              {field("Parts vendues", <AmountInput className="ui-input" value={shares} onChange={(raw) => setShares(raw)} enterKeyHint="next" data-autofocus />, pos ? `Détenues : ${fmtNumber(heldShares, { maxDecimals: 6 })}` : undefined)}
              {field("Cours de vente", <AmountInput className="ui-input" value={price} onChange={(raw) => setPrice(raw)} enterKeyHint="next" />)}
            </div>
            {dateField}
            {oversell && <p className="pat-field-error">Tu ne détiens que {fmtNumber(heldShares, { maxDecimals: 6 })} parts.</p>}
            {n > 0 && p > 0 && !oversell && (
              <div className="pat-sum"><span>Produit de la vente</span><Money value={n * p} currency={currency} decimals={2} /></div>
            )}
          </>
        )}
        {error && <p className="pat-field-error" role="alert">{error}</p>}
      </form>
    </Sheet>
  );
}
