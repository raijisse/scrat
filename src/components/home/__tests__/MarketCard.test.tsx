import { describe, it, expect } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { MarketCard, type MarketCardRow } from "../MarketCard";

const row = (ticker: string, pct: number | null, hit = false): MarketCardRow => ({ ticker, label: ticker, price: 100, pct, hit, candles: [] });

describe("MarketCard (Accueil)", () => {
  it("four stocks at most, hit alerts first then the biggest moves, and a link to Marchés", () => {
    render(<MemoryRouter><MarketCard rows={[row("A", 0.5), row("B", -3), row("C", 1, true), row("D", 2), row("E", null)]} /></MemoryRouter>);
    const list = screen.getByRole("list", { name: "Marchés" });
    expect(within(list).getAllByRole("link").map((a) => a.getAttribute("href"))).toEqual(["/marches/C", "/marches/B", "/marches/D", "/marches/A"]);
    expect(screen.getByRole("link", { name: /^Marchés/ })).toHaveAttribute("href", "/marches");
  });

  it("nothing to show: no card", () => {
    const { container } = render(<MemoryRouter><MarketCard rows={[]} /></MemoryRouter>);
    expect(container).toBeEmptyDOMElement();
  });
});
