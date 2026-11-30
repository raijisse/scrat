import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import { AnnualTargetCard } from "../AnnualTargetCard";
import { annualObjectives, type PaceTone } from "../../utils/objectives";
import type { Account } from "../../types";

const invokeMock = vi.fn();
vi.mock("../../invoke-adapter", () => ({ invoke: (...a: unknown[]) => invokeMock(...a) }));

const norm = (s: string | null | undefined) => (s ?? "").replace(/\s/g, "");
const acc = (id: string, label: string, target: number): Account =>
  ({ id, label, initial_balance: 0, target, color: "", target_history: {}, envelope_type: "pea" }) as Account;
const accounts = [acc("pea", "PEA", 23000), acc("livret-a", "Livret A", 22250), acc("cto", "CTO", 0)];
const history = {
  pea: [{ date: "2025-12-31", total: 18000 }, { date: "2026-11-10", total: 21000 }],
  "livret-a": [{ date: "2025-12-31", total: 20000 }, { date: "2026-11-10", total: 21000 }],
  cto: [{ date: "2025-12-31", total: 5000 }, { date: "2026-11-10", total: 5500 }],
};
// PEA : 18 000 → 21 000, visé 23 000 (+3 000 / 5 000) ; Livret A : 20 000 → 21 000, visé 22 250 (+1 000 / 2 250).
const entries = [{ id: "e1", account_id: "pea", date: "2026-03-01", contribution: 2000, balance: 20000 }];
const summary = (accs = accounts) => annualObjectives({ accounts: accs, entries, account_history: history }, 2026);
const canWrite = { canWrite: true, reason: null } as const;
const pace = (tone: PaceTone) => ({ expected: 43000, tone });

function card(props: Partial<Parameters<typeof AnnualTargetCard>[0]> = {}) {
  return render(
    <AnnualTargetCard summary={summary()} pace={pace("far")} currency="EUR" year={2026} onChanged={vi.fn()} write={canWrite} {...props} />,
  );
}

beforeEach(() => {
  invokeMock.mockReset();
  invokeMock.mockResolvedValue(undefined);
});

describe("AnnualTargetCard — la tête", () => {
  it("« +X / Y », le reste juste dessous ; ni « prévus », ni base, ni « au total »", () => {
    const { container } = card();
    const text = norm(container.textContent);
    expect(text).toMatch(/Soldevisé.*45250€/);
    expect(text).toMatch(/\+4000\/7250€/);
    expect(text).toMatch(/Reste3250€/);
    expect(text).not.toMatch(/prévus|base|autotal|noncompté|au-delà/);
  });

  it("la couleur de +X suit le rythme : loin, proche, atteint", () => {
    for (const tone of ["far", "near", "ok"] as const) {
      const { container, unmount } = card({ pace: pace(tone) });
      expect(container.querySelector(`.annual-pace--${tone}`)).not.toBeNull();
      unmount();
    }
  });

  it("une barre : la progression vers le prévu, épargne et marché dedans, et d'où elle vient", () => {
    card();
    expect(screen.getByRole("progressbar", { name: "Objectif 2026" })).toHaveAttribute("aria-valuenow", "55");
    expect(screen.getByText("D'où vient la progression")).toBeInTheDocument();
    expect(screen.getByText("Épargne versée")).toBeInTheDocument();
    expect(screen.getByText("Effet marché")).toBeInTheDocument();
  });

  it("objectif atteint : plus de reste", () => {
    const accs = [acc("pea", "PEA", 20000)];
    const { container } = card({ summary: summary(accs), pace: pace("ok") });
    expect(norm(container.textContent)).toMatch(/Objectifatteint/);
    expect(norm(container.textContent)).not.toMatch(/Reste/);
  });
});

describe("AnnualTargetCard — par compte", () => {
  it("une ligne par compte visé : « +a / b », sa barre, la cible ; pas de ligne Total", () => {
    const { container } = card();
    const list = screen.getByRole("list", { name: "Objectifs 2026 par compte" });
    expect(within(list).getByText("PEA")).toBeInTheDocument();
    expect(within(list).queryByText("CTO")).toBeNull();
    expect(screen.getByRole("progressbar", { name: "Objectif 2026 : PEA" })).toHaveAttribute("aria-valuenow", "60");
    expect(norm(list.textContent)).toMatch(/\+3000\/5000€/);
    expect(norm(list.textContent)).toMatch(/visé23000€/);
    expect(norm(container.textContent)).not.toMatch(/Total/);
  });

  it("Modifier : toutes les cibles en saisie (comptes sans cible compris), OK n'écrit que ce qui change", async () => {
    const onChanged = vi.fn();
    card({ onChanged });
    fireEvent.click(screen.getByRole("button", { name: "Modifier" }));
    expect(screen.getByLabelText("Objectif CTO")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Objectif PEA"), { target: { value: "25 000" } });
    fireEvent.click(screen.getByLabelText("Effacer l'objectif Livret A"));
    fireEvent.click(screen.getByRole("button", { name: "OK" }));
    await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(1));
    expect(invokeMock).toHaveBeenCalledWith("set_account_target", { accountId: "pea", target: 25000 });
    expect(invokeMock).toHaveBeenCalledWith("set_account_target", { accountId: "livret-a", target: 0 });
    expect(invokeMock).toHaveBeenCalledTimes(2);
    expect(screen.queryByLabelText("Objectif PEA")).toBeNull();
  });

  it("une saisie illisible n'écrit rien", async () => {
    const onChanged = vi.fn();
    card({ onChanged });
    fireEvent.click(screen.getByRole("button", { name: "Modifier" }));
    fireEvent.change(screen.getByLabelText("Objectif PEA"), { target: { value: "abc" } });
    fireEvent.click(screen.getByRole("button", { name: "OK" }));
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    expect(invokeMock).not.toHaveBeenCalled();
  });

  it("sans objectif : la carte le dit, et Modifier permet d'en fixer", () => {
    card({ summary: summary(accounts.map((a) => ({ ...a, target: 0 }))) });
    expect(screen.getByText("Pas d'objectif cette année")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Modifier" }));
    expect(screen.getByLabelText("Objectif PEA")).toBeInTheDocument();
  });

  it("foyer : un intertitre par personne, l'objectif s'écrit chez le titulaire ; hors ligne, rien à modifier", async () => {
    const foyer = accounts.map((a) => ({ ...a, id: `sam:${a.id}` })) as Account[];
    const s = annualObjectives({ accounts: foyer, entries: [], account_history: { "sam:pea": history.pea, "sam:livret-a": history["livret-a"] } }, 2026);
    const owner = () => ({ name: "Sam", first: false });
    const { rerender } = card({ summary: s, owner, write: { canWrite: false, reason: "foyer" } });
    expect(screen.getByRole("heading", { name: "Sam" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Modifier" }));
    fireEvent.change(screen.getByLabelText("Objectif PEA"), { target: { value: "30 000" } });
    fireEvent.click(screen.getByRole("button", { name: "OK" }));
    await waitFor(() =>
      expect(invokeMock).toHaveBeenCalledWith("set_account_target", { profileId: "sam", accountId: "pea", target: 30000 }),
    );
    rerender(
      <AnnualTargetCard summary={s} pace={pace("far")} currency="EUR" year={2026} onChanged={vi.fn()} owner={owner} write={{ canWrite: false, reason: "offline" }} />,
    );
    expect(screen.queryByRole("button", { name: "Modifier" })).toBeNull();
  });
});
