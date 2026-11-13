import { describe, it, expect, vi, beforeEach } from "vitest";
import { useState } from "react";
import { act, render, screen } from "@testing-library/react";
import type { DashboardLoan, Loan, Property, PropertyUpdate } from "../../../types";
import { loanView } from "../../../utils/loans";
import { buildPointSteps, suggestCrd, type PointInput, type PropertyStep } from "../pointModel";
import { initialDraft, PropertyForm, readDraft, type StepDraft } from "../PointStepForms";
import { PointIntro } from "../PointIntro";
import { MemoryRouter } from "react-router-dom";

const invokeMock = vi.fn();
vi.mock("../../../invoke-adapter", () => ({ invoke: (...a: unknown[]) => invokeMock(...a) }));
import { saveStep } from "../pointWrites";

// Faire le point d'un bien à crédit (foyer FICTIF) : la valeur seule est
// demandée, le restant dû vient de l'échéancier et n'est pas envoyé.
const NOW = new Date(2026, 10, 12);
const TODAY = "2026-11-12";
const properties: Property[] = [
  { id: "camille:apt", label: "Appartement Lyon 7e", purchase_price: 298000, share: 0.5 },
  { id: "sam:apt", label: "Appartement Lyon 7e", purchase_price: 298000, share: 0.5 },
];
const propertyUpdates: PropertyUpdate[] = [
  { id: "u1", property_id: "camille:apt", date: "2026-10-01", estimated_value: 322500, crd: 199331.22, crd_source: "pret" },
  { id: "u2", property_id: "sam:apt", date: "2026-10-01", estimated_value: 322500, crd: 199331.22, crd_source: "pret" },
];
const loanOf = (owner: string): DashboardLoan => {
  const loan: Loan = {
    id: `${owner}:pret`, property_id: `${owner}:apt`, label: "Prêt", kind: "amortissable", principal: 244000, annual_rate: 0.015,
    duration_months: 300, start_date: "2021-05-20", first_payment_date: "2021-06-05", deferral_months: 0, deferral_kind: "partiel",
  };
  return { loan, adjustments: [], insurance_periods: [], view: loanView(loan, [], [], TODAY) };
};
const input: PointInput = {
  accounts: [], entries: [], positions: [], portfolios: {}, properties, propertyUpdates, loans: [loanOf("camille"), loanOf("sam")],
};
const ctx = { isFoyer: true, profileId: "camille", memberOrder: ["camille", "sam"] };
const step = buildPointSteps(input, ctx, NOW)[0] as PropertyStep;

function Harness({ onRead }: { onRead: (d: StepDraft) => void }) {
  const [draft, setDraft] = useState(initialDraft(step) as Extract<StepDraft, { kind: "property" }>);
  onRead(draft);
  return <PropertyForm step={step} draft={draft} onDraft={setDraft} today={TODAY} currency="EUR" />;
}

beforeEach(() => {
  invokeMock.mockReset();
  invokeMock.mockResolvedValue([{ id: "op" }]);
});

describe("Faire le point — bien avec un prêt", () => {
  it("le CRD de l'étape est celui de l'échéancier, au jour du point", () => {
    expect(step.kind).toBe("property");
    expect(step.loanCrd).toBe(loanOf("camille").view.crd_today);
    expect(suggestCrd(step)).toBe(step.loanCrd);
  });

  it("seule la valeur est un champ ; le restant dû est affiché, pas demandé", () => {
    let draft!: StepDraft;
    render(<Harness onRead={(d) => (draft = d)} />);
    expect(screen.getByLabelText("Valeur estimée")).toBeInTheDocument();
    expect(screen.queryByLabelText("Capital restant dû")).toBeNull();
    // Seul champ : la touche du clavier dit « OK », pas « Suivant ».
    expect(screen.getByLabelText("Valeur estimée")).toHaveAttribute("enterkeyhint", "done");
    expect(screen.queryByRole("link", { name: "Ajouter le prêt" })).toBeNull();
    expect(screen.getByText("selon ton prêt")).toBeInTheDocument();
    expect(readDraft(step, draft, TODAY)).toEqual({ kind: "property", value: 322500, crd: null });
    // Ce qui part est ce qui est affiché : la valeur pré-remplie, sans CRD.
    expect(readDraft(step, initialDraft(step), TODAY)).toEqual({ kind: "property", value: 322500, crd: null });
  });

  // Passe « moins de texte » : l'intro ne donne que la date ; elle ne promet pas le restant dû.
  it("l'intro ne demande pas le restant dû", () => {
    render(
      <MemoryRouter>
        <PointIntro steps={[step]} eyebrow="" currency="EUR" isFoyer memberOrder={["camille", "sam"]} names={(id) => id} offline={false} onStart={() => {}} onLeave={() => {}} onRedoAll={() => {}} />
      </MemoryRouter>,
    );
    const item = screen.getByText("Appartement Lyon 7e").closest("button")!;
    expect(item).toHaveTextContent("au 1er oct. 2026");
    expect(item).not.toHaveTextContent(/restant dû/);
  });

  it("le relevé part sans CRD : le serveur garde celui de l'échéancier", async () => {
    await act(async () => {
      await saveStep(step, { kind: "property", value: 325000, crd: null }, { current: "camille", today: TODAY });
    });
    expect(invokeMock.mock.calls).toEqual([
      ["apply_operation", {
        profileId: "camille",
        ops: [{
          kind: "property_valuation", date: TODAY, estimated_value: 325000,
          targets: [{ profile_id: "camille", property_id: "apt" }, { profile_id: "sam", property_id: "apt" }],
        }],
      }],
    ]);
  });
});
