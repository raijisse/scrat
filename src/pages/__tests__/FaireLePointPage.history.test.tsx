import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { BrowserRouter, Link, Route, Routes, useLocation, useNavigate } from "react-router-dom";

/**
 * Le point et l'historique, sur le vrai routeur (BrowserRouter sur l'historique
 * de jsdom) :
 * - N2 : quitter (✕, « Plus tard », Échap, la fin) ramène d'où l'on vient.
 */

const invokeMock = vi.fn();
vi.mock("../../invoke-adapter", () => ({ invoke: (...a: unknown[]) => invokeMock(...a) }));

let mockData: Record<string, unknown>;
vi.mock("../../AppDataContext", () => ({ useAppData: () => mockData }));
vi.mock("../../ScopeContext", async (orig) => ({
  ...(await orig<typeof import("../../ScopeContext")>()),
  useScope: () => ({ scope: { kind: "profile", id: "camille" }, isFoyer: false, members: [{ id: "camille", name: "Camille", color: "" }], summaries: {} }),
  useWriteProfile: () => ({ canWrite: true, profileId: "camille", reason: null, chooseLabel: "", chooseProfile: () => {} }),
}));
import { FaireLePointPage } from "../FaireLePointPage";
import { stepClock } from "../../components/point/stepGuard";

const reload = vi.fn();

beforeEach(async () => {
  // Les retours lancés par le test d'avant ont fini de passer.
  await act(async () => new Promise((r) => setTimeout(r, 30)));
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 10, 12, 10));
  let clock = 0;
  vi.spyOn(stepClock, "now").mockImplementation(() => (clock += 1000));
  invokeMock.mockReset();
  invokeMock.mockImplementation(async (cmd: string) => (cmd === "apply_operation" ? [{ id: "op-new" }] : true));
  reload.mockReset().mockResolvedValue({});
  mockData = {
    everLoaded: true,
    profiles: [{ id: "camille", name: "Camille", color: "" }],
    currentProfile: "camille",
    currency: "EUR",
    accounts: [
      { id: "livret", label: "Livret A", envelope_type: "livret_a", initial_balance: 0, target: 0, color: "", target_history: {} },
      { id: "ldds", label: "LDDS", envelope_type: "ldds", initial_balance: 0, target: 0, color: "", target_history: {} },
    ],
    entries: [
      { id: "1", account_id: "livret", date: "2026-10-03", balance: 1000, contribution: 0 },
      { id: "2", account_id: "ldds", date: "2026-10-03", balance: 300, contribution: 0 },
    ],
    allPositions: [], portfolios: {}, properties: [], propertyUpdates: [], envelopeSummaries: [],
    projection: null, history: [], accountHistory: {}, netWorth: { total: 1300 }, ultimateTarget: null,
    reload,
  };
});

function Where() {
  const { pathname } = useLocation();
  return <output aria-label="page">{pathname}</output>;
}

function Patrimoine() {
  const navigate = useNavigate();
  return <button onClick={() => navigate("/point")}>Faire le point</button>;
}

/** Accueil → Patrimoine → Point, par le routeur ; la barre latérale reste à côté. */
function renderFromPatrimoine() {
  window.history.replaceState(null, "", "/");
  render(
    <BrowserRouter>
      <Where />
      <nav>
        <Link to="/fiscalite">Fiscalité</Link>
        <Link to="/point">Point</Link>
      </nav>
      <Routes>
        <Route path="/" element={<Link to="/patrimoine">Patrimoine</Link>} />
        <Route path="/patrimoine" element={<Patrimoine />} />
        <Route path="/fiscalite" element={<p>Fiscalité</p>} />
        <Route path="/point" element={<FaireLePointPage />} />
      </Routes>
    </BrowserRouter>,
  );
  fireEvent.click(screen.getByRole("link", { name: "Patrimoine" }));
  fireEvent.click(screen.getByRole("button", { name: "Faire le point" }));
  expect(page()).toBe("/point");
}

const page = () => screen.getByLabelText("page").textContent;
const back = () => act(async () => window.history.back());
const settle = () => act(async () => new Promise((r) => setTimeout(r, 30)));
const start = () => fireEvent.click(screen.getByRole("button", { name: /Commencer/ }));

describe("N2 — quitter le point ramène d'où l'on vient", () => {
  it("✕ sur l'intro : retour à Patrimoine, et Retour mène ensuite à l'accueil (pas au point)", async () => {
    renderFromPatrimoine();
    const length = window.history.length;
    fireEvent.click(screen.getByRole("button", { name: "Quitter le point" }));
    await waitFor(() => expect(page()).toBe("/patrimoine"));
    expect(window.history.length).toBe(length);
    await back();
    await waitFor(() => expect(page()).toBe("/"));
  });

  it("« Plus tard » : retour à Patrimoine", async () => {
    renderFromPatrimoine();
    fireEvent.click(screen.getByRole("button", { name: "Plus tard" }));
    await waitFor(() => expect(page()).toBe("/patrimoine"));
  });

  it("Échap ferme l'intro", async () => {
    renderFromPatrimoine();
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => expect(page()).toBe("/patrimoine"));
  });

  it("point ouvert en premier (rien derrière) : ✕ remplace par l'accueil", async () => {
    window.history.replaceState(null, "", "/point");
    render(
      <BrowserRouter>
        <Where />
        <Routes>
          <Route path="/" element={<p>Accueil</p>} />
          <Route path="/point" element={<FaireLePointPage />} />
        </Routes>
      </BrowserRouter>,
    );
    start();
    fireEvent.click(screen.getByRole("button", { name: "Plus tard" }));
    await waitFor(() => expect(page()).toBe("/"));
    await settle();
    // L'accueil a pris la place du point, à la première entrée du routeur.
    expect(window.history.state?.idx).toBe(0);
    expect(window.history.state?.scratLayer).toBeUndefined();
  });

  it("la fin (« Terminer ») ramène à Patrimoine, sans entrées du point derrière", async () => {
    renderFromPatrimoine();
    start();
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Enregistrer" })));
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Enregistrer" })));
    await waitFor(() => expect(screen.getByText(/Fait en/)).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: "Terminer" }));
    await waitFor(() => expect(page()).toBe("/patrimoine"));
    await back();
    await waitFor(() => expect(page()).toBe("/"));
  });
});
