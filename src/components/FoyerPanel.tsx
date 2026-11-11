import { Link, useInRouterContext } from "react-router-dom";
import type { CeilingStatus, Household, Profile, TaxSaving } from "../types";
import { fmtNumber, fmtPct } from "../utils/format";
import { Card, CardHeader, IconButton, Money } from "./ui";
import { perModel } from "./fiscal/fiscalModel";
import { PerSimulator } from "./fiscal/PerTaxCard";
import "./fiscal/fiscal.css";
import "./FoyerPanel.css";

interface Props {
  household: Household;
  saving: TaxSaving;
  profiles: Profile[];
  currency: string;
  ceiling?: CeilingStatus;
  onEdit?: () => void;
}

/**
 * Le PER vu depuis sa fiche : économie d'impôt de l'année, plafond restant,
 * simulateur, et le lien vers Fiscalité & foyer qui détaille tout. L'économie
 * n'est ni verte ni précédée d'un « − » : c'est une estimation d'impôt, pas
 * une performance.
 */
export function FoyerPanel({ household, saving, profiles, currency, ceiling, onEdit }: Props) {
  const inRouter = useInRouterContext();
  const per = perModel({ tax_savings: [saving], ceiling_status: ceiling ? [ceiling] : [] }, household, profiles);
  const couple = household.declarants.length >= 2;
  const name = (id: string) => profiles.find((p) => p.id === id)?.name ?? id;

  return (
    <Card className="foyer-panel">
      <CardHeader
        level={3}
        title="Économie d'impôt estimée"
        sub={`${household.label} · ${fmtNumber(household.parts)} parts`}
        action={onEdit && <IconButton icon="pencil" variant="ghost" label="Éditer le foyer" onClick={onEdit} />}
      />

      {!saving.complete ? (
        <p className="foyer-panel-hint">À compléter : renseigne le revenu et les parts du foyer.</p>
      ) : saving.total_deductible === 0 ? (
        <p className="foyer-panel-hint">
          Aucun versement déductible enregistré cette année — coche « déductible » en saisissant tes versements PER.
        </p>
      ) : (
        <>
          <Money value={saving.total_saving} currency={currency} size="lg" />
          <p className="foyer-panel-sub">
            via <Money value={saving.total_deductible} currency={currency} /> versés en déductible · TMI{" "}
            {fmtPct(saving.marginal_rate, { ratio: true, decimals: 0 })}
          </p>
          {couple && (
            <ul className="foyer-panel-list">
              {saving.per_declarant.map((d) => (
                <li key={d.profile_id}>
                  <span>{name(d.profile_id)}</span>
                  <span>
                    <Money value={d.deductible} currency={currency} /> → <Money value={d.saving} currency={currency} />
                  </span>
                </li>
              ))}
            </ul>
          )}
        </>
      )}

      {ceiling &&
        (per.mutualized && ceiling.pool_remaining != null ? (
          <p className="foyer-panel-ceiling">
            Plafond restant (foyer) : <Money value={ceiling.pool_remaining} currency={currency} />
          </p>
        ) : (
          per.declarants
            .filter((d) => d.remaining != null || ceiling.per_declarant.find((c) => c.profile_id === d.id)?.mode === "exact")
            .map((d) =>
              d.remaining != null ? (
                <p className="foyer-panel-ceiling" key={d.id}>
                  Plafond restant · {d.name} : <Money value={d.remaining} currency={currency} />
                  {d.estimated && <span className="u-faint"> (estimation)</span>}
                </p>
              ) : (
                <p className="foyer-panel-ceiling foyer-panel-todo" key={d.id}>
                  Plafond {d.name} : à compléter
                </p>
              ),
            )
        ))}

      {saving.complete && <PerSimulator per={per} currency={currency} />}

      {inRouter && (
        <Link className="ui-link foyer-panel-more" to="/fiscalite">
          Tout voir dans Fiscalité &amp; foyer
        </Link>
      )}
    </Card>
  );
}
