import { useState } from "react";
import { Avatar, Callout, Card, CardHeader, Chip, EmptyState, Gauge, Money } from "../ui";
import { ENVELOPE_LABELS } from "../../utils";
import { fmtPct } from "../../utils/format";
import { livretRoom, ofName, type CeilingRow, type Member, type NotOpened } from "./fiscalModel";

interface Props {
  rows: CeilingRow[];
  /** Enveloppes à envisager (notOpened) : une ligne chacune, qu'on peut masquer. */
  suggestions: NotOpened[];
  members: Member[];
  foyer: boolean;
  currency: string;
  className?: string;
}

/** Suggestions masquées, par appareil : une préférence d'affichage. */
const HIDDEN_KEY = "scrat.fiscalite.suggestions.masquees";

function readHidden(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(HIDDEN_KEY) ?? "[]");
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

function writeHidden(keys: string[]) {
  try {
    localStorage.setItem(HIDDEN_KEY, JSON.stringify(keys));
  } catch { /* stockage indisponible : masqué pour la page seulement */ }
}

/** Plafonds de versement des enveloppes réglementées, par compte et par personne. */
export function CeilingsCard({ rows, suggestions, members, foyer, currency, className }: Props) {
  const room = livretRoom(rows);
  const hasLivret = rows.some((r) => r.type === "livret_a" || r.type === "ldds" || r.type === "lep");
  const [hidden, setHidden] = useState(readHidden);
  const keyOf = (m: NotOpened) => `${m.owner}:${m.type}`;
  const shown = suggestions.filter((m) => !hidden.includes(keyOf(m)));
  const hide = (m: NotOpened) => {
    const next = [...hidden, keyOf(m)];
    setHidden(next);
    writeHidden(next);
  };
  return (
    <Card stretch className={className}>
      <CardHeader
        title="Plafonds de versement"
        sub={
          hasLivret && (
            <>
              Livrets : reste <Money value={room} currency={currency} />
            </>
          )
        }
      />
      {rows.length === 0 ? (
        <EmptyState
          compact
          icon="layers"
          title="Aucun livret réglementé ni PEA suivi"
        />
      ) : (
        <ul className="fisc-ceilings">
          {rows.map((r) => {
            const idx = members.findIndex((m) => m.id === r.owner);
            const owner = members[idx];
            const label = r.type === "pea_pme" ? `${r.label} · plafond commun avec le PEA` : r.label;
            return (
              <li key={r.accountId} className="fisc-ceiling">
                <div className="fisc-ceiling-head">
                  {foyer && owner && <Avatar name={owner.name} size={22} variant={idx === 0 ? "solid" : "soft"} />}
                  <span className="fisc-ceiling-name">
                    {label}
                    {foyer && owner && <span className="sr-only"> {ofName(owner.name)}</span>}
                  </span>
                  <span className="fisc-ceiling-meta">
                    {r.basis === "deposits" ? "versements" : "solde"} <Money value={r.used} currency={currency} /> /{" "}
                    <Money value={r.ceiling} currency={currency} />
                  </span>
                  <span className="fisc-ceiling-end">
                    {r.full ? (
                      <Chip variant="warn" size="sm">
                        Plein
                      </Chip>
                    ) : (
                      <>
                        reste <Money value={r.remaining} currency={currency} />
                      </>
                    )}
                  </span>
                </div>
                <Gauge
                  value={r.pct}
                  tone={r.full ? "full" : "accent"}
                  label={`${label}${owner && foyer ? ` ${ofName(owner.name)}` : ""} : ${fmtPct(Math.min(100, r.pct), { decimals: 0 })} du plafond`}
                />
              </li>
            );
          })}
        </ul>
      )}
      {shown.map((m) => (
        <div key={keyOf(m)} className="fisc-ceiling-callout">
          <Callout>
            <b>
              {ENVELOPE_LABELS[m.type]}
              {foyer ? ` ${ofName(m.name)}` : ""}
            </b>{" "}
            : non ouvert
            {m.ceiling != null && (
              <>
                {" "}· plafond <Money value={m.ceiling} currency={currency} />
              </>
            )}{" "}
            <button type="button" className="ui-link fisc-inline-link" onClick={() => hide(m)}>
              Masquer
            </button>
          </Callout>
        </div>
      ))}
    </Card>
  );
}
