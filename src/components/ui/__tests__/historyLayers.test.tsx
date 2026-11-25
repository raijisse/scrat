import { describe, it, expect, beforeEach } from "vitest";
import { useState } from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { BrowserRouter, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { Sheet } from "../Sheet";
import { BottomSheet } from "../../mobile/BottomSheet";

/**
 * Retour arrière (F4) : une feuille ouverte pose une entrée d'historique à la
 * même adresse ; Retour la ferme sans quitter la page. Vrai routeur (BrowserRouter
 * sur l'historique de jsdom) : c'est lui qui changerait de page.
 */

const back = () => act(async () => window.history.back());
const marked = () => !!(window.history.state as Record<string, unknown> | null)?.scratLayer;
/** Laisse passer les retours lancés par les feuilles (tour suivant + traversée). */
const settle = () => act(async () => new Promise((r) => setTimeout(r, 30)));

function Path() {
  const { pathname } = useLocation();
  return <output aria-label="page">{pathname}</output>;
}

type Panel = null | "position" | "operation";

/** Une fiche : PositionSheet → OperationSheet (relais), une feuille qui navigue, une qui refuse de se fermer. */
function Fiche() {
  const [panel, setPanel] = useState<Panel>(null);
  const [stacked, setStacked] = useState(false);
  const [guarded, setGuarded] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [refusals, setRefusals] = useState(0);
  const navigate = useNavigate();
  return (
    <>
      <button onClick={() => setPanel("position")}>Position</button>
      <button onClick={() => setGuarded(true)}>Gardée</button>
      <button onClick={() => setDeleting(true)}>Supprimer</button>
      {panel === "position" && (
        <Sheet open onClose={() => setPanel(null)} title="Position">
          <button onClick={() => setPanel("operation")}>Acheter</button>
          <button onClick={() => setStacked(true)}>Détail</button>
          <button
            onClick={() => {
              setPanel(null);
              navigate("/reglages");
            }}
          >
            Réglages
          </button>
        </Sheet>
      )}
      {panel === "operation" && (
        <Sheet open onClose={() => setPanel(null)} title="Opération">
          <input aria-label="Montant" />
        </Sheet>
      )}
      <Sheet open={stacked} onClose={() => setStacked(false)} title="Détail">
        <p>détail</p>
      </Sheet>
      {/* Une feuille dont le parent refuse la première fermeture (une confirmation). */}
      <Sheet
        open={guarded}
        onClose={() => (refusals === 0 ? setRefusals(1) : setGuarded(false))}
        title="Gardée"
      >
        <p>{refusals ? "refusé une fois" : "ouverte"}</p>
      </Sheet>
      {/* Suppression : la navigation part pendant que la feuille est ouverte. */}
      <Sheet open={deleting} onClose={() => setDeleting(false)} title="Supprimer">
        <button onClick={() => navigate("/patrimoine")}>Confirmer</button>
      </Sheet>
    </>
  );
}

function App() {
  return (
    <BrowserRouter>
      <Path />
      <Routes>
        <Route path="/" element={<p>Accueil</p>} />
        <Route path="/fiche" element={<Fiche />} />
        <Route path="/reglages" element={<p>Réglages</p>} />
        <Route path="/patrimoine" element={<p>Patrimoine</p>} />
      </Routes>
      <Links />
    </BrowserRouter>
  );
}

function Links() {
  const navigate = useNavigate();
  return <button onClick={() => navigate("/fiche")}>Aller à la fiche</button>;
}

/** Accueil → fiche (deux entrées du routeur). */
async function onFiche() {
  window.history.replaceState(null, "", "/");
  render(<App />);
  fireEvent.click(screen.getByRole("button", { name: "Aller à la fiche" }));
  expect(screen.getByLabelText("page")).toHaveTextContent("/fiche");
}

beforeEach(async () => {
  await settle();
});

describe("Sheet et historique (F4)", () => {
  it("Retour ferme la feuille et reste sur la fiche ; le Retour suivant quitte la fiche", async () => {
    await onFiche();
    const length = window.history.length;
    fireEvent.click(screen.getByRole("button", { name: "Position" }));
    expect(screen.getByRole("dialog", { name: "Position" })).toBeInTheDocument();
    expect(window.history.length).toBe(length + 1);
    expect(marked()).toBe(true);

    await back();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getByLabelText("page")).toHaveTextContent("/fiche");

    await back();
    await waitFor(() => expect(screen.getByLabelText("page")).toHaveTextContent("/"));
  });

  it("✕, Échap et le voile retirent l'entrée de la feuille sans changer de page", async () => {
    await onFiche();
    const key = window.history.state?.key;
    for (const close of [
      () => fireEvent.click(screen.getByRole("button", { name: "Fermer" })),
      () => fireEvent.keyDown(document, { key: "Escape" }),
      () => fireEvent.click(screen.getByTestId("sheet-scrim")),
    ]) {
      fireEvent.click(screen.getByRole("button", { name: "Position" }));
      expect(marked()).toBe(true);
      close();
      expect(screen.queryByRole("dialog")).toBeNull();
      await settle();
      expect(marked()).toBe(false);
      expect(window.history.state?.key).toBe(key);
      expect(screen.getByLabelText("page")).toHaveTextContent("/fiche");
    }
    // Un seul Retour ramène à l'accueil : aucune entrée fantôme.
    await back();
    await waitFor(() => expect(screen.getByLabelText("page")).toHaveTextContent("/"));
  });

  it("feuilles enchaînées (Position → Opération) : une seule entrée, Retour ferme Opération et reste sur la fiche", async () => {
    await onFiche();
    const length = window.history.length;
    fireEvent.click(screen.getByRole("button", { name: "Position" }));
    fireEvent.click(screen.getByRole("button", { name: "Acheter" }));
    expect(screen.getByRole("dialog", { name: "Opération" })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Montant"), { target: { value: "120" } });
    await settle();
    expect(window.history.length).toBe(length + 1);

    await back();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getByLabelText("page")).toHaveTextContent("/fiche");
    await back();
    await waitFor(() => expect(screen.getByLabelText("page")).toHaveTextContent("/"));
  });

  it("feuilles superposées : Retour ferme celle du dessus d'abord", async () => {
    await onFiche();
    fireEvent.click(screen.getByRole("button", { name: "Position" }));
    fireEvent.click(screen.getByRole("button", { name: "Détail" }));
    expect(screen.getAllByRole("dialog")).toHaveLength(2);

    await back();
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Détail" })).toBeNull());
    expect(screen.getByRole("dialog", { name: "Position" })).toBeInTheDocument();
    await back();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getByLabelText("page")).toHaveTextContent("/fiche");
  });

  it("une feuille qui mène ailleurs (fermer puis naviguer) : un seul Retour revient à la fiche, sans double retour", async () => {
    await onFiche();
    fireEvent.click(screen.getByRole("button", { name: "Position" }));
    fireEvent.click(screen.getByRole("button", { name: "Réglages" }));
    expect(screen.getByLabelText("page")).toHaveTextContent("/reglages");
    await settle();
    expect(screen.getByLabelText("page")).toHaveTextContent("/reglages");

    await back();
    await waitFor(() => expect(screen.getByLabelText("page")).toHaveTextContent("/fiche"));
    expect(marked()).toBe(false);
    expect(screen.queryByRole("dialog")).toBeNull();
    await back();
    await waitFor(() => expect(screen.getByLabelText("page")).toHaveTextContent("/"));
  });

  it("navigation pendant que la feuille est ouverte (suppression) : un seul Retour revient à la fiche", async () => {
    await onFiche();
    fireEvent.click(screen.getByRole("button", { name: "Supprimer" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirmer" }));
    expect(screen.getByLabelText("page")).toHaveTextContent("/patrimoine");
    await settle();

    await back();
    await waitFor(() => expect(screen.getByLabelText("page")).toHaveTextContent("/fiche"));
    await back();
    await waitFor(() => expect(screen.getByLabelText("page")).toHaveTextContent("/"));
  });

  it("un parent qui garde la feuille ouverte : son entrée est reposée, le Retour suivant la ferme", async () => {
    await onFiche();
    fireEvent.click(screen.getByRole("button", { name: "Gardée" }));
    await back();
    await waitFor(() => expect(screen.getByText("refusé une fois")).toBeInTheDocument());
    await settle();
    expect(marked()).toBe(true);
    await back();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getByLabelText("page")).toHaveTextContent("/fiche");
  });

  it("une entrée orpheline (feuille fermée sous une autre) est sautée", async () => {
    await onFiche();
    fireEvent.click(screen.getByRole("button", { name: "Position" }));
    fireEvent.click(screen.getByRole("button", { name: "Détail" }));
    // La feuille du dessous se ferme la première : son entrée reste sous celle du dessus.
    fireEvent.click(screen.getAllByRole("button", { name: "Fermer" })[0]);
    expect(screen.getByRole("dialog", { name: "Détail" })).toBeInTheDocument();
    await settle();
    expect(marked()).toBe(true);
    await back();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await settle();
    expect(screen.getByLabelText("page")).toHaveTextContent("/fiche");
    expect(marked()).toBe(false);
    await back();
    await waitFor(() => expect(screen.getByLabelText("page")).toHaveTextContent("/"));
  });

  it("deux feuilles fermées ensemble : leurs deux entrées partent d'un seul retour", async () => {
    await onFiche();
    const key = window.history.state?.key;
    fireEvent.click(screen.getByRole("button", { name: "Position" }));
    fireEvent.click(screen.getByRole("button", { name: "Détail" }));
    fireEvent.keyDown(document, { key: "Escape" });
    await settle();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(marked()).toBe(false);
    expect(window.history.state?.key).toBe(key);
    await back();
    await waitFor(() => expect(screen.getByLabelText("page")).toHaveTextContent("/"));
  });
});

describe("BottomSheet et historique", () => {
  function Scope() {
    const [open, setOpen] = useState(false);
    return (
      <>
        <button onClick={() => setOpen(true)}>Ouvrir</button>
        <BottomSheet open={open} onClose={() => setOpen(false)} label="Périmètre">
          <p>choix</p>
        </BottomSheet>
      </>
    );
  }

  it("Retour ferme la feuille du bas", async () => {
    render(<Scope />);
    fireEvent.click(screen.getByRole("button", { name: "Ouvrir" }));
    expect(screen.getByRole("dialog", { name: "Périmètre" })).toBeInTheDocument();
    expect(marked()).toBe(true);
    await back();
    await waitFor(() => expect(screen.queryByText("choix")).toBeNull());
  });

  it("le fond la ferme et retire son entrée", async () => {
    render(<Scope />);
    fireEvent.click(screen.getByRole("button", { name: "Ouvrir" }));
    fireEvent.click(screen.getByTestId("sheet-backdrop"));
    await settle();
    expect(marked()).toBe(false);
  });
});
