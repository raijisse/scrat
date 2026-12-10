import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { Hypotheses, Summary, type MemberHypothesis } from "../Hypotheses";
import { PaceRules, type PaceRuleItem } from "../PaceRules";

const invokeMock = vi.fn().mockResolvedValue(true);
vi.mock("../../../invoke-adapter", () => ({ invoke: (...a: unknown[]) => invokeMock(...a) }));

beforeEach(() => invokeMock.mockClear());

const member = (over: Partial<MemberHypothesis> = {}): MemberHypothesis => ({
  id: "camille", name: "Camille", setting: { on: true, rate: 0.04 }, apports: 1113, computed: 1113,
  source: "mixed", hasLivrets: true, writable: true, ...over,
});

function renderHyp(over: Partial<Parameters<typeof Hypotheses>[0]> = {}) {
  const props = {
    members: [member()], isFoyer: false, real: false, onReal: vi.fn(), onRate: vi.fn(), onApports: vi.fn(),
    paceItems: [], onPaceChange: vi.fn(), currency: "EUR", ...over,
  };
  render(<Hypotheses {...props} />);
  return props;
}

const flat = (s: string | null | undefined) => (s ?? "").replace(/[\s  ]+/g, " ").trim();

describe("hypothèses de la projection (lot D, P4)", () => {
  it("repliées derrière une ligne : rendement, apports, euros", () => {
    renderHyp();
    const toggle = screen.getByRole("button", { name: /^Hypothèses/ });
    expect(flat(toggle.textContent)).toBe("Hypothèses : 4,0 %/an · 1 113€/mois · euros courants");
    expect(screen.queryByRole("switch")).toBeNull();
    fireEvent.click(toggle);
    expect(screen.getByRole("switch", { name: "Rendement supposé" })).toBeChecked();
  });

  it("en foyer, chacun son rendement dans la ligne", () => {
    renderHyp({ isFoyer: true, members: [member(), member({ id: "sam", name: "Sam", setting: { on: false, rate: 0.03 }, apports: 755, computed: 755 })] });
    expect(flat(screen.getByRole("button", { name: /^Hypothèses/ }).textContent)).toBe(
      "Hypothèses : Camille 4,0 %/an · Sam Rythme actuel · 1 868€/mois · euros courants",
    );
  });

  it("le rendement : l'interrupteur s'enregistre, le curseur suit le geste puis s'enregistre", () => {
    const p = renderHyp({ members: [member({ setting: { on: false, rate: 0.03 } })] });
    fireEvent.click(screen.getByRole("button", { name: /^Hypothèses/ }));
    fireEvent.click(screen.getByRole("switch", { name: "Rendement supposé" }));
    expect(p.onRate).toHaveBeenCalledWith("camille", { on: true, rate: 0.03 }, true);
  });

  it("le curseur : pendant le geste, puis à la fin", () => {
    const p = renderHyp();
    fireEvent.click(screen.getByRole("button", { name: /^Hypothèses/ }));
    const slider = screen.getByRole("slider", { name: /placements/i });
    fireEvent.change(slider, { target: { value: "5" } });
    expect(p.onRate).toHaveBeenLastCalledWith("camille", { on: true, rate: 0.05 }, false);
    fireEvent.pointerUp(slider);
    expect(p.onRate).toHaveBeenLastCalledWith("camille", { on: true, rate: 0.05 }, true);
    expect(screen.getByRole("button", { name: "Rendement supposé : définition" })).toHaveAttribute(
      "title", "Placements au taux choisi, livrets à leur taux, hors immobilier. Fourchette : ± 2 points.",
    );
  });

  it("des apports supposés, et le retour aux siens", () => {
    const p = renderHyp({ members: [member({ apports: 1500 })] });
    expect(flat(screen.getByRole("button", { name: /^Hypothèses/ }).textContent)).toContain("1 500€/mois");
    fireEvent.click(screen.getByRole("button", { name: /^Hypothèses/ }));
    fireEvent.change(screen.getByLabelText("Apports mensuels supposés"), { target: { value: "1 800" } });
    expect(p.onApports).toHaveBeenLastCalledWith("camille", 1800);
    fireEvent.click(screen.getByRole("button", { name: "Revenir aux versements" }));
    expect(p.onApports).toHaveBeenLastCalledWith("camille", undefined);
  });

  it("euros d'aujourd'hui", () => {
    const p = renderHyp();
    fireEvent.click(screen.getByRole("button", { name: /^Hypothèses/ }));
    fireEvent.click(screen.getByRole("switch", { name: "Euros d'aujourd'hui" }));
    expect(p.onReal).toHaveBeenCalledWith(true);
  });

  it("hors ligne ou lien de partage : rien ne s'écrit", () => {
    renderHyp({ members: [member({ writable: false })] });
    fireEvent.click(screen.getByRole("button", { name: /^Hypothèses/ }));
    expect(screen.getByRole("switch", { name: "Rendement supposé" })).toBeDisabled();
  });
});

describe("hypothèses : feuille au téléphone, colonne à l'ordinateur (30/11)", () => {
  it("à l'ordinateur : une colonne toujours ouverte, sans bouton à déplier", () => {
    renderHyp({ layout: "column" });
    expect(screen.queryByRole("button", { name: /^Hypothèses/ })).toBeNull();
    expect(screen.getByRole("heading", { name: "Hypothèses" })).toBeInTheDocument();
    expect(screen.getByRole("switch", { name: "Rendement supposé" })).toBeChecked();
  });

  it("au téléphone : la ligne ouvre une feuille, avec la phrase de l'objectif en tête", () => {
    renderHyp({ layout: "sheet", preview: <p>Atteint vers juin 2028.</p> });
    expect(screen.queryByText("Atteint vers juin 2028.")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /^Hypothèses/ }));
    expect(screen.getByRole("dialog", { name: "Hypothèses" })).toBeInTheDocument();
    expect(screen.getByText("Atteint vers juin 2028.")).toBeInTheDocument();
    expect(screen.getByRole("switch", { name: "Rendement supposé" })).toBeInTheDocument();
  });

  it("l'effet marché sur 12 mois, à côté du rendement qu'il aide à choisir", () => {
    renderHyp({ layout: "column", implied: 0.068 });
    const row = screen.getByText(/Effet marché sur 12 mois/).closest(".hyp-row")!;
    expect(flat(row.textContent)).toContain("+6,8 %");
    renderHyp({ layout: "column", implied: null });
    expect(screen.getByText(/pas encore 12 mois d'historique/)).toBeInTheDocument();
  });
});

describe("versements annuels et ponctuels (lot D, P3)", () => {
  const item = (over: Partial<PaceRuleItem["pm"]> = {}, profileId?: string): PaceRuleItem => ({
    ...(profileId ? { profileId } : {}),
    accountId: "pee", label: profileId ? "Sam · PEE Amundi" : "PEE Amundi",
    pm: { month: "2026-04", contribution: 1800, excluded: true, auto: true, rule: "yearly", guess: "yearly", manual: false, ...over },
  });

  it("un mois repéré : trois choix, la règle devinée cochée", () => {
    render(<PaceRules items={[item(), item({ month: "2026-05", contribution: 300, excluded: false, auto: false, rule: "monthly", guess: "monthly" })]} currency="EUR" onChange={vi.fn()} />);
    const group = screen.getByRole("tablist", { name: /PEE Amundi · avr\. 2026/ });
    expect(group).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Chaque année" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getAllByRole("tablist")).toHaveLength(1);
  });

  it("un choix à la main s'enregistre, chez le titulaire en foyer", async () => {
    const onChange = vi.fn();
    render(<PaceRules items={[item({}, "sam")]} currency="EUR" onChange={onChange} />);
    fireEvent.click(screen.getByRole("tab", { name: "Une fois" }));
    await waitFor(() =>
      expect(invokeMock).toHaveBeenCalledWith("set_pace_override", { profileId: "sam", accountId: "pee", month: "2026-04", included: false, rule: "once" }),
    );
    await waitFor(() => expect(onChange).toHaveBeenCalled());
  });

  it("un serveur d'avant la règle : écarté = une fois", () => {
    render(<PaceRules items={[item({ rule: undefined, guess: undefined, manual: undefined })]} currency="EUR" onChange={vi.fn()} />);
    expect(screen.getByRole("tab", { name: "Une fois" })).toHaveAttribute("aria-selected", "true");
  });
});

describe("Summary", () => {
  it("renders nothing, without crashing, while the members are not loaded yet", () => {
    const { container } = render(<Summary members={[]} currency="EUR" />);
    expect(container).toBeEmptyDOMElement();
  });
});
