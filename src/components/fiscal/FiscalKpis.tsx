import type { ReactNode } from "react";
import { KpiTile, Money, RichText } from "../ui";
import { fmtPct } from "../../utils/format";
import type { RichText as RichParts } from "../../utils/richText";
import type { PerModel } from "./fiscalModel";

interface Props {
  year: string;
  currency: string;
  gross: number;
  /** null : un versé inconnu, « — ». */
  latentTax: number | null;
  /** « PEA 1 103 € · CTO 749 € ». */
  taxByType: RichParts;
  per: PerModel | null;
  /** Ouvre la feuille du foyer (revenus, plafonds). */
  onEditHousehold?: () => void;
  /** Vue profil d'un foyer à plusieurs : impôt évité et plafond PER sont ceux du foyer. */
  householdWide?: boolean;
}

const DASH = <span className="num fisc-dash">—</span>;

/** Les quatre chiffres de la page : sortie, impôt latent, impôt évité, PER restant. */
export function FiscalKpis({ year, currency, gross, latentTax, taxByType, per, onEditHousehold, householdWide }: Props) {
  const fill = (text: string): ReactNode =>
    onEditHousehold ? (
      <button type="button" className="ui-link fisc-inline-link" onClick={onEditHousehold}>
        {text}
      </button>
    ) : (
      text
    );

  let saved: { value: ReactNode; sub: ReactNode; info?: string };
  if (!per) saved = { value: DASH, sub: <>pas de foyer fiscal · {fill("le configurer")}</> };
  else if (!per.complete) saved = { value: DASH, sub: <>revenus du foyer à renseigner · {fill("compléter")}</> };
  else
    saved = {
      value: <Money value={per.taxSaved} currency={currency} />,
      sub: (
        <>
          {householdWide && "foyer · "}
          <Money value={per.deductible} currency={currency} /> versés sur le PER
        </>
      ),
      // Le serveur calcule l'impôt avec et sans les versements (barème, plafonnement du quotient familial, décote).
      info: `Impôt ${per.units.length > 1 ? "de chacun" : "du foyer"} avec et sans les versements déductibles, ${per.tmi != null ? `TMI ${fmtPct(per.tmi, { ratio: true, decimals: 0 })}` : "TMI de chacun"}. Hors contribution sur les hauts revenus.`,
    };

  // Le rappel « plafond non renseigné » ne vit qu'ici, en haut de la page ;
  // la carte PER ne le redit pas.
  let room: { value: ReactNode; sub: ReactNode; info?: string };
  if (!per) room = { value: DASH, sub: "plafond lié au foyer fiscal" };
  // LF 2026 : plus de déduction à 70 ans.
  else if (per.allClosed) room = { value: DASH, sub: "70 ans et plus" };
  else if (per.remaining == null)
    room = {
      value: DASH,
      sub: <>plafond non renseigné · {fill("le renseigner")}</>,
      info: "Sur l'avis d'impôt, rubrique « Plafond épargne retraite ».",
    };
  else
    room = {
      value: <Money value={per.remaining} currency={currency} />,
      // « estimé » reste : verser au-delà du vrai plafond ne déduit rien.
      sub: [householdWide && "foyer", per.ceilingState === "estimated" && "estimé", `avant le 31 déc. ${year}`]
        .filter(Boolean)
        .join(" · "),
    };

  return (
    <div className="ui-grid ui-grid--eqh fisc-kpis">
      <KpiTile
        className="ui-span-3"
        label="Valeur nette de sortie"
        value={latentTax == null ? DASH : <Money value={gross - latentTax} currency={currency} />}
        info="Ce qui resterait si tout était retiré aujourd'hui, impôt latent déduit."
        sub={
          <>
            avant impôt <Money value={gross} currency={currency} />
          </>
        }
      />
      <KpiTile
        className="ui-span-3"
        label="Impôt latent"
        value={latentTax == null ? DASH : <Money value={latentTax} currency={currency} />}
        sub={latentTax == null ? "versé inconnu" : taxByType.length ? <RichText parts={taxByType} currency={currency} /> : "aucun gain imposable"}
      />
      <KpiTile className="ui-span-3" label={`Impôt évité en ${year}`} value={saved.value} sub={saved.sub} info={saved.info} />
      <KpiTile className="ui-span-3" label="PER déductible restant" value={room.value} sub={room.sub} info={room.info} />
    </div>
  );
}
