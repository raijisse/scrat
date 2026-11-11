import { Fragment } from "react";
import { Avatar, Callout, Card, CardHeader, Chip, EmptyState, Gauge, Money } from "../ui";
import { ENVELOPE_LABELS } from "../../utils";
import { fmtPct } from "../../utils/format";
import { livretRoom, ofName, type CeilingRow, type Member, type NotOpened } from "./fiscalModel";

interface Props {
  rows: CeilingRow[];
  missing: NotOpened[];
  members: Member[];
  foyer: boolean;
  currency: string;
  className?: string;
}

/** Plafonds de versement des enveloppes réglementées, par compte et par personne. */
export function CeilingsCard({ rows, missing, members, foyer, currency, className }: Props) {
  const room = livretRoom(rows);
  const hasLivret = rows.some((r) => r.type === "livret_a" || r.type === "ldds" || r.type === "lep");
  return (
    <Card stretch className={className}>
      <CardHeader
        title="Plafonds de versement"
        sub={
          hasLivret ? (
            <>
              Encore <Money value={room} currency={currency} /> à placer sans impôt sur {foyer ? "les livrets du foyer" : "tes livrets"}.
            </>
          ) : (
            "Le maximum que chaque enveloppe réglementée peut recevoir."
          )
        }
      />
      {rows.length === 0 ? (
        <EmptyState
          compact
          icon="layers"
          title="Aucun livret réglementé ni PEA suivi"
          body="Les plafonds s'affichent dès qu'un Livret A, un LDDS, un LEP, un PEL ou un PEA est ajouté."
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
      {missing.length > 0 && (
        <div className="fisc-ceiling-callout">
          <Callout>
            {missing.length > 1 ? "Pas encore ouverts : " : "Pas encore ouvert : "}
            {missing.map((m, i) => (
              <Fragment key={`${m.owner}:${m.type}`}>
                {i > 0 && (i === missing.length - 1 ? " et " : ", ")}
                <b>
                  {ENVELOPE_LABELS[m.type]}
                  {foyer ? ` ${ofName(m.name)}` : ""}
                </b>
                {m.ceiling != null && (
                  <>
                    {" "}
                    (<Money value={m.ceiling} currency={currency} /> de plafond)
                  </>
                )}
              </Fragment>
            ))}
            . L'assurance-vie n'a pas de plafond de versement.
          </Callout>
        </div>
      )}
    </Card>
  );
}
