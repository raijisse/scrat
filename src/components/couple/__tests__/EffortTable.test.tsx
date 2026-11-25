import { describe, it, expect } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { EffortTable } from "../EffortTable";
import type { EffortRow } from "../../../utils/effort";

const sp = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ").trim();
const rows: EffortRow[] = [
  { id: "camille", name: "Camille", verse: 6654, pret: 7061, effort: 13715, income: 46000, pct: (13715 / 46000) * 100 },
  { id: "sam", name: "Sam", verse: 7890, pret: 3976, effort: 11866, income: null, pct: null },
];

describe("EffortTable", () => {
  it("une colonne par personne : épargne versée, prêt remboursé, effort", () => {
    render(<EffortTable rows={rows} currency="EUR" />);
    const table = screen.getByRole("table");
    expect(within(table).getAllByRole("columnheader").map((c) => sp(c.textContent))).toEqual(["Poste", "Camille", "Sam"]);
    const line = (label: string) =>
      within(table).getByRole("rowheader", { name: label }).closest("tr")!.querySelectorAll("td");
    expect([...line("Épargne versée")].map((c) => sp(c.textContent))).toEqual(["6 654€", "7 890€"]);
    expect([...line("Prêt remboursé")].map((c) => sp(c.textContent))).toEqual(["7 061€", "3 976€"]);
    expect([...line("Effort")].map((c) => sp(c.textContent))).toEqual(["13 715€", "11 866€"]);
  });

  it("la part des revenus déclarés, quand ils sont connus et sur une année", () => {
    const { rerender } = render(<EffortTable rows={rows} currency="EUR" />);
    expect(screen.queryByText(/des revenus déclarés/)).toBeNull();
    rerender(<EffortTable rows={rows} currency="EUR" showPct />);
    expect(screen.getAllByText(/des revenus déclarés/)).toHaveLength(1);
    expect(sp(screen.getByText(/des revenus déclarés/).textContent)).toBe("30 % des revenus déclarés");
  });

  it("sans prêt, pas de ligne vide ; seul, rien", () => {
    const { container, rerender } = render(<EffortTable rows={rows.map((r) => ({ ...r, pret: 0, effort: r.verse }))} currency="EUR" />);
    expect(screen.queryByText("Prêt remboursé")).toBeNull();
    rerender(<EffortTable rows={[rows[0]]} currency="EUR" />);
    expect(container).toBeEmptyDOMElement();
  });
});
