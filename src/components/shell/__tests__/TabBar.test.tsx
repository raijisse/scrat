import { describe, it, expect } from "vitest";
import { render, screen, fireEvent, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { TabBar } from "../TabBar";

function Where() {
  return <p data-testid="where">{useLocation().pathname}</p>;
}

const renderAt = (path: string) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="*" element={<><TabBar pointCount={0} /><Where /></>} />
      </Routes>
    </MemoryRouter>,
  );

describe("TabBar", () => {
  it("five entries, Point in the middle, « Plus » last", () => {
    renderAt("/");
    const nav = screen.getByRole("navigation", { name: "Navigation principale" });
    const items = [...nav.children].map((el) => el.textContent);
    expect(items).toEqual(["Accueil", "Patrimoine", "Point", "Objectifs", "Plus"]);
  });

  it("« Plus » opens Marchés, Fiscalité & foyer and Abonnements", () => {
    renderAt("/");
    fireEvent.click(screen.getByRole("button", { name: "Plus" }));
    const sheet = screen.getByRole("dialog", { name: "Plus" });
    expect(within(sheet).getAllByRole("link").map((a) => [a.textContent, a.getAttribute("href")])).toEqual([
      ["Marchés", "/marches"], ["Fiscalité & foyer", "/fiscalite"], ["Abonnements", "/abonnements"],
    ]);
    fireEvent.click(within(sheet).getByRole("link", { name: "Marchés" }));
    expect(screen.getByTestId("where")).toHaveTextContent("/marches");
    expect(screen.queryByRole("dialog", { name: "Plus" })).toBeNull();
  });

  it("« Plus » is active on its pages", () => {
    renderAt("/marches/SU.PA");
    expect(screen.getByRole("button", { name: "Plus" })).toHaveClass("tab-on");
  });
});
