import { describe, it, expect } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import type { DashboardData } from "../../../types";
import camilleJson from "../../../utils/__tests__/fixtures/camille.all.json";
import samJson from "../../../utils/__tests__/fixtures/sam.all.json";
import { mergeProfiles } from "../../../utils/mergeProfiles";
import { apportsSeries, decompose } from "../../../utils/growth";
import { PrivacyProvider, PRIVACY_KEY } from "../../../PrivacyContext";
import { ApportsChart } from "../ApportsChart";
import { GrowthBreakdown } from "../GrowthBreakdown";
import { PointCta } from "../PointCta";

const foyer = (() => {
  const r = mergeProfiles([
    { profileId: "camille", data: camilleJson as unknown as DashboardData },
    { profileId: "sam", data: samJson as unknown as DashboardData },
  ]);
  if (!r.ok) throw new Error("fusion impossible");
  return r.data;
})();
const TODAY = "2026-11-11";
const norm = (s: string | null | undefined) => (s ?? "").replace(/[  ]/g, " ").replace(/(\d)€/g, "$1 €");

describe("ApportsChart", () => {
  const series = apportsSeries(foyer, "2026-01-01", TODAY);
  const events = [{ date: "2026-01-03", label: "3 janv. : LDDS et LEP ajoutés (comptés en apports)" }];

  it("trace la valeur sur les trois couches d'apports, la bande de valorisation et l'annotation ; axe Y lisible", () => {
    const { container } = render(<ApportsChart series={series} events={events} />);
    expect(container.querySelector(".apc-value-line")).not.toBeNull();
    for (const layer of ["base", "epargne", "pret", "ajoutes"]) {
      expect(container.querySelector(`.apc-l-${layer}`)?.getAttribute("d")).toMatch(/^M.* Z$/);
    }
    expect(container.querySelector(".apc-band-gain")?.getAttribute("clip-path")).toMatch(/^url\(#/);
    expect(container.querySelector(".apc-ev-label")?.textContent).toMatch(/LDDS et LEP ajoutés/);
    const names = [...container.querySelectorAll(".apc-lab")].map((t) => t.textContent);
    expect(names).toEqual(expect.arrayContaining(["Épargne versée", "Prêt remboursé", "Comptes ajoutés", "Valorisation"]));
    expect(norm(container.querySelector(".apc-start")?.textContent)).toMatch(/^1er janv\. 2026 · \d/);
    const ys = [...container.querySelectorAll(".apc-y")].map((t) => norm(t.textContent));
    expect(ys.some((y) => /^\d+ k$/.test(y))).toBe(true);
  });

  it("téléphone : ni annotation, ni noms de couches, ni légende (la barre du héros la porte)", () => {
    const { container } = render(<ApportsChart series={series} events={events} compact height={170} />);
    expect(container.querySelector(".apc-ev-label")).toBeNull();
    expect(container.querySelector(".apc-lab")).toBeNull();
    expect(container.querySelector(".apc-legend")).toBeNull();
  });

  it("série sans couches : l'escalier des apports et sa légende", () => {
    const plain = series.map(({ date, value, apports }) => ({ date, value, apports }));
    const { container } = render(<ApportsChart series={plain} compact height={170} />);
    expect(container.querySelector(".apc-apports-line")?.getAttribute("d")).toMatch(/^M/);
    expect(within(container.querySelector(".apc-legend") as HTMLElement).getByText("Apports")).toBeInTheDocument();
  });

  it("se parcourt au clavier : info-bulle date, valeur, apports, valorisation", () => {
    render(<ApportsChart series={series} />);
    const plot = screen.getByRole("group", { name: /Évolution du patrimoine/ });
    fireEvent.keyDown(plot, { key: "End" });
    const tip = document.querySelector(".apc-tip") as HTMLElement;
    expect(tip.textContent).toMatch(/11 novembre 2026/);
    expect(norm(tip.textContent)).toMatch(/Patrimoine251 141 €/);
    fireEvent.keyDown(plot, { key: "Escape" });
    expect(document.querySelector(".apc-tip")).toBeNull();
  });

  it("mode confidentialité : ni échelle, ni montant dans la description", () => {
    localStorage.setItem(PRIVACY_KEY, "hidden");
    try {
      const { container } = render(
        <PrivacyProvider>
          <ApportsChart series={series} />
        </PrivacyProvider>,
      );
      expect(container.querySelector(".apc-y")).toBeNull();
      const label = screen.getByRole("group").getAttribute("aria-label") ?? "";
      expect(label).toContain("•••");
      expect(label).not.toMatch(/251/);
    } finally {
      localStorage.removeItem(PRIVACY_KEY);
    }
  });

  it("rien sous deux points", () => {
    const { container } = render(<ApportsChart series={series.slice(0, 1)} />);
    expect(container.firstChild).toBeNull();
  });
});

describe("GrowthBreakdown", () => {
  const ctx = { accounts: foyer.accounts, properties: foyer.properties, propertyUpdates: foyer.property_updates };

  // Le montant est dans le héros et sur la ligne Total : le titre ne le redit pas.
  it("une baisse : le titre la nomme, le total la chiffre, aucun pied ne le répète en phrase", () => {
    const b = decompose(foyer, "2026-10-11", TODAY);
    const { container } = render(<GrowthBreakdown b={b} period="1M" ctx={ctx} currency="EUR" />);
    expect(norm(container.querySelector(".ui-card-title")?.textContent)).toBe("D'où vient la baisse depuis le 11 octobre 2026 ?");
    expect(screen.getByText("Total")).toBeInTheDocument();
    expect(norm(container.querySelector(".gb-row--total")?.textContent)).toMatch(/^Total-\d+ €$/);
    expect(container.querySelector(".gb-foot")).toBeNull();
    expect(container.querySelector(".ui-card-sub")).toBeNull();
  });

  it("« comptes ajoutés » se définit derrière une icône, une seule fois", () => {
    const b = decompose(foyer, "2026-01-01", TODAY);
    render(<GrowthBreakdown b={b} period="YTD" ctx={ctx} currency="EUR" />);
    const info = screen.getByRole("button", { name: "Comptes ajoutés : définition" });
    expect(info.getAttribute("title")).toMatch(/ce n'est pas un gain/);
    expect(screen.getAllByRole("button", { name: /: définition$/ })).toHaveLength(1);
  });
});

describe("PointCta", () => {
  const summary = { month: "novembre", accounts: 0, properties: 0, total: 0 };
  it("point du mois fait : la carte disparaît (rien à faire, rien à dire)", () => {
    const { container } = render(
      <MemoryRouter>
        <PointCta summary={summary} names={["Camille"]} today={TODAY} />
      </MemoryRouter>,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it("relevés à faire : le titre avec l'année, le compte et le bouton", () => {
    render(
      <MemoryRouter>
        <PointCta summary={{ ...summary, accounts: 2, total: 2 }} names={["Camille"]} today={TODAY} />
      </MemoryRouter>,
    );
    expect(screen.getByRole("heading", { name: "Point de novembre 2026" })).toBeInTheDocument();
    expect(screen.queryByText(/Rituel mensuel/i)).toBeNull();
    expect(screen.getByText("2 relevés à faire")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Commencer/ })).toBeInTheDocument();
  });
});
