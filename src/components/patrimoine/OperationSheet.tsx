import { useEffect, useRef, useState, type FormEvent } from "react";
import { invoke } from "../../invoke-adapter";
import type { Account, PortfolioLine, Position, SearchResult } from "../../types";
import { AmountInput, Button, Callout, Chip, Money, Sheet, Tabs } from "../ui";
import { parseAmount } from "../../utils/parseAmount";
import { todayLocalIso } from "../../utils/dates";
import { fmtNumber } from "../../utils/format";
import { frenchDay } from "../../utils/growth";
import { holdsSecurities } from "../../utils/accountRows";
import {
  failureMessage, fundingOf, inputValue, planBuy, planCash, planNewLine, planReinvest, planSell, round2, settle, type WriteFn,
  type Step,
} from "./operations";

/**
 * « Opération » : une feuille à onglets, un seul formulaire par geste
 * (ux-d10) — Versement · Retrait · Achat · Vente · Dividende / Intérêts ·
 * Correction. Montants en AmountInput (virgule, clavier décimal), Entrée
 * valide. Les espèces sont celles de la dernière saisie : une date antérieure
 * au dernier relevé fausserait les soldes suivants, d'où la borne.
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

export function tabsFor(account: Pick<Account, "envelope_type" | "asset_class">, hasLines: boolean): OpTab[] {
  if (!holdsSecurities(account)) return ["versement", "retrait", "interets", "correction"];
  return hasLines
    ? ["versement", "retrait", "achat", "vente", "dividende", "correction"]
    : ["versement", "retrait", "achat", "correction"];
}

interface Props {
  account: Account;
  /** Espèces actuelles (dernière saisie). */
  cash: number;
  /** Date du dernier relevé : borne basse des dates saisissables. */
  lastDate: string | null;
  lines: PortfolioLine[];
  initialTab?: OpTab;
  initialPositionId?: string;
  currency: string;
  onClose: () => void;
  /** Après écriture (même partielle) : recharger. La feuille attend la fin du
   *  rechargement avant de se fermer (espèces à jour pour l'opération suivante). */
  onDone: () => void | Promise<void>;
  /** Écriture : chez le titulaire en vue foyer (invokeAs) ; `invoke` sinon. */
  run?: WriteFn;
}

const NEW_LINE = "__new__";

export function OperationSheet({ account, cash, lastDate, lines, initialTab, initialPositionId, currency, onClose, onDone, run = invoke }: Props) {
  const today = todayLocalIso();
  const tabs = tabsFor(account, lines.length > 0);
  const [tab, setTab] = useState<OpTab>(initialTab && tabs.includes(initialTab) ? initialTab : tabs[0]);
  const [amount, setAmount] = useState("");
  const [date, setDate] = useState(today);
  const [deductible, setDeductible] = useState(true);
  const [positionId, setPositionId] = useState(initialPositionId ?? lines[0]?.position.id ?? NEW_LINE);
  const [shares, setShares] = useState("");
  const [price, setPrice] = useState("");
  const [deposit, setDeposit] = useState("");
  const [divMode, setDivMode] = useState<"cash" | "reinvest">("cash");
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<SearchResult[]>([]);
  const [pick, setPick] = useState<SearchResult | null>(null);
  // Compte qui n'a encore qu'un solde : ses premières lignes sont déjà détenues (rend10).
  const firstLines = lines.length === 0 && cash > 0;
  const [held, setHeld] = useState(firstLines);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const debounce = useRef<ReturnType<typeof setTimeout> | null>(null);

  const line = lines.find((l) => l.position.id === positionId) ?? null;
  const pos: Position | null = line?.position ?? null;
  const isNew = tab === "achat" && (positionId === NEW_LINE || !pos);

  // Cours pré-rempli, arrondi (ux-m07), à chaque changement de ligne.
  useEffect(() => {
    if ((tab === "achat" || tab === "vente" || tab === "dividende") && line) setPrice(inputValue(line.current_price ?? line.position.avg_cost));
    if (tab === "correction") setAmount(inputValue(cash, 2));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, positionId]);

  useEffect(() => () => { if (debounce.current) clearTimeout(debounce.current); }, []);

  const x = parseAmount(amount);
  const n = parseAmount(shares);
  const p = parseAmount(price);
  const dep = parseAmount(deposit);
  const datedTab = tab === "versement" || tab === "retrait" || tab === "dividende" || tab === "interets" || tab === "correction";
  const dateInvalid = datedTab && (!date || date > today || (lastDate != null && date < lastDate));
  const isPer = account.envelope_type === "per";

  const funding = fundingOf(n, p, cash);
  const paid = !(isNew && held);
  const needsDeposit = tab === "achat" && paid && funding.shortfall > 0;
  const depositValue = needsDeposit && deposit === "" ? inputValue(funding.shortfall, 2) : deposit;
  const depositNum = needsDeposit ? (deposit === "" ? funding.shortfall : dep) : 0;

  let invalid = busy || dateInvalid;
  if (tab === "versement" || tab === "retrait" || tab === "interets") invalid ||= !(x > 0);
  if (tab === "retrait") invalid ||= x > cash + 0.005;
  if (tab === "correction") invalid ||= !Number.isFinite(x) || x < 0;
  if (tab === "dividende") invalid ||= !(x > 0) || (divMode === "reinvest" && (!pos || !(p > 0)));
  if (tab === "achat") invalid ||= !(n > 0) || !(p > 0) || (isNew && !pick) || (needsDeposit && !(depositNum >= funding.shortfall));
  const oversell = tab === "vente" && pos != null && n > pos.shares + 1e-9;
  if (tab === "vente") invalid ||= !pos || !(n > 0) || !(p > 0) || oversell;

  const search = (value: string) => {
    setQuery(value);
    setPick(null);
    if (debounce.current) clearTimeout(debounce.current);
    if (value.trim().length < 2) { setResults([]); return; }
    debounce.current = setTimeout(async () => {
      try { setResults(await invoke<SearchResult[]>("search_ticker", { query: value })); } catch { setResults([]); }
    }, 300);
  };

  function plan(): Step[] {
    const base = { accountId: account.id, cash };
    switch (tab) {
      case "versement": return planCash("versement", { ...base, date, amount: x, deductible: isPer && deductible });
      case "retrait": return planCash("retrait", { ...base, date, amount: x });
      case "interets": return planCash("interets", { ...base, date, amount: x });
      case "correction": return planCash("correction", { ...base, date, amount: x });
      case "dividende": return divMode === "reinvest" && pos ? planReinvest(pos, x, p) : planCash("dividende", { ...base, date, amount: x });
      case "achat":
        return isNew
          ? planNewLine({ ...base, date: today, ticker: pick!.symbol, label: pick!.name, shares: n, price: p, deposit: depositNum, paid })
          : planBuy(pos!, { ...base, date: today, shares: n, price: p, deposit: depositNum });
      case "vente": return planSell(pos!, { ...base, date: today, shares: n, price: p });
    }
  }

  const submit = async (e?: FormEvent) => {
    e?.preventDefault();
    if (invalid) return;
    setBusy(true);
    setError(null);
    const steps = plan();
    const done: Step[] = [];
    for (const s of steps) {
      try {
        const res = await run<Position | undefined>(s.cmd, s.args);
        done.push(s);
        // Ligne crypto : classée crypto d'emblée (au mieux, sans bloquer).
        if (s.cmd === "add_position" && pick?.quote_type === "CRYPTOCURRENCY" && res?.id) {
          try { await run("set_position_asset_class", { positionId: res.id, assetClass: "crypto" }); } catch { /* best effort */ }
        }
      } catch {
        setError(failureMessage(done, s));
        if (done.length > 0) await settle(onDone);
        setBusy(false);
        return;
      }
    }
    await settle(onDone);
    setBusy(false);
    if (tab === "achat" && isNew && held) {
      // Reprise d'un portefeuille : la ligne est là, reste à caler les espèces.
      setNotice("Ligne ajoutée. Indique maintenant les liquidités réelles du compte, telles que ton courtier les affiche.");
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
  const dateField = field(
    "Date",
    <input className="pat-input" type="date" value={date} min={lastDate ?? undefined} max={today} onChange={(e) => setDate(e.target.value)} aria-invalid={dateInvalid || undefined} />,
    lastDate ? `Au plus tôt le ${frenchDay(lastDate, true)} (dernier relevé).` : undefined,
  );
  const amountField = (label: string) =>
    field(label, <AmountInput className="pat-input" value={amount} onChange={(raw) => setAmount(raw)} enterKeyHint="done" data-autofocus placeholder="0,00" />);
  const after = (balance: number) => (
    <div className="pat-sum"><span>{holdsSecurities(account) ? "Liquidités après" : "Solde après"}</span><Money value={balance} currency={currency} decimals={2} /></div>
  );
  const lineSelect = (withNew: boolean) => (
    field("Ligne", (
      <select className="pat-input" value={positionId} onChange={(e) => setPositionId(e.target.value)}>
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
      title="Opération"
      description={account.label}
      dismissible={!busy}
      footer={
        <div className="pat-sheet-foot">
          <Button variant="ghost" onClick={onClose}>Annuler</Button>
          <Button variant="primary" type="submit" form="op-form" disabled={invalid}>{busy ? "…" : `Enregistrer ${title.toLowerCase()}`}</Button>
        </div>
      }
    >
      <Tabs<OpTab>
        className="pat-tabs"
        label="Type d'opération"
        value={tab}
        onChange={(t) => { setTab(t); setError(null); setNotice(null); if (t !== "correction") setAmount(""); }}
        items={tabs.map((t) => ({ value: t, label: TAB_LABEL[t] }))}
      />
      <form id="op-form" className="pat-form" onSubmit={submit} noValidate>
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
              holdsSecurities(account) ? "Liquidités réelles" : "Nouveau solde",
              <AmountInput className="pat-input" value={amount} onChange={(raw) => setAmount(raw)} data-autofocus onFocus={(e) => e.currentTarget.select()} />,
              <>Aujourd'hui : <Money value={cash} currency={currency} decimals={2} />. Une correction n'est pas un versement : l'écart compte comme gain ou perte.</>,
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
              <label className="pat-check"><input type="radio" name="div" checked={divMode === "cash"} onChange={() => setDivMode("cash")} /> Reçu en espèces</label>
              <label className="pat-check"><input type="radio" name="div" checked={divMode === "reinvest"} onChange={() => setDivMode("reinvest")} /> Réinvesti dans une ligne</label>
            </div>
            {divMode === "reinvest" ? (
              <>
                {lineSelect(false)}
                {field("Cours de réinvestissement", <AmountInput className="pat-input" value={price} onChange={(raw) => setPrice(raw)} />)}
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
            {lines.length > 0 && lineSelect(true)}
            {isNew && (
              <>
                {firstLines && (
                  <Callout>
                    Ce compte n'a qu'un solde (<Money value={cash} currency={currency} decimals={2} />). Ajoute les lignes que tu détiens déjà avec leur prix de revient,
                    puis indique les liquidités réelles : le rendement se calculera sur des bases justes.
                  </Callout>
                )}
                {field("Titre", (
                  <input className="pat-input" type="text" autoComplete="off" placeholder="Nom, ISIN ou ticker" value={query} onChange={(e) => search(e.target.value)} data-autofocus />
                ), pick ? `${pick.symbol} · ${pick.name}` : undefined)}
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
                  Ligne déjà détenue (reprise d'un portefeuille, sans toucher aux liquidités)
                </label>
              </>
            )}
            <div className="pat-row2">
              {field("Parts", <AmountInput className="pat-input" value={shares} onChange={(raw) => setShares(raw)} enterKeyHint="next" data-autofocus={!isNew || undefined} placeholder="ex. 12,5" />)}
              {field(isNew && held ? "Prix de revient (PRU)" : "Cours d'achat", <AmountInput className="pat-input" value={price} onChange={(raw) => setPrice(raw)} placeholder="ex. 450,00" />)}
            </div>
            {funding.cost > 0 && (
              <div className="pat-sum"><span>{paid ? "Coût de l'achat" : "Valeur au prix de revient"}</span><Money value={funding.cost} currency={currency} decimals={2} /></div>
            )}
            {needsDeposit && field(
              "Versement préalable",
              <AmountInput className="pat-input" value={depositValue} onChange={(raw) => setDeposit(raw)} />,
              <>Liquidités insuffisantes (<Money value={cash} currency={currency} decimals={2} />) : au moins <Money value={funding.shortfall} currency={currency} decimals={2} /> à verser, le surplus reste en espèces.</>,
            )}
            <p className="pat-field-hint">Les parts sont datées du jour de la saisie.</p>
          </>
        )}
        {tab === "vente" && (
          <>
            {lineSelect(false)}
            <div className="pat-row2">
              {field("Parts vendues", <AmountInput className="pat-input" value={shares} onChange={(raw) => setShares(raw)} enterKeyHint="next" data-autofocus />, pos ? `Détenues : ${fmtNumber(pos.shares, { maxDecimals: 6 })}` : undefined)}
              {field("Cours de vente", <AmountInput className="pat-input" value={price} onChange={(raw) => setPrice(raw)} />)}
            </div>
            {oversell && <p className="pat-field-error">Tu ne détiens que {fmtNumber(pos!.shares, { maxDecimals: 6 })} parts.</p>}
            {n > 0 && p > 0 && !oversell && (
              <div className="pat-sum"><span>Produit de la vente</span><Money value={n * p} currency={currency} decimals={2} /></div>
            )}
            <p className="pat-field-hint">Les parts sont datées du jour de la saisie ; une ligne vendue en entier quitte les positions, son historique reste.</p>
          </>
        )}
        {error && <p className="pat-field-error" role="alert">{error}</p>}
      </form>
    </Sheet>
  );
}
