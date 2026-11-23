import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { useState } from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { BrowserRouter, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { useStandaloneGestures } from "../useStandaloneGestures";
import { Sheet } from "../../ui/Sheet";

/**
 * Glissé depuis le bord gauche (écran d'accueil) : comme Retour, il ferme
 * d'abord la feuille du dessus (F4) ; sans feuille, il revient à la page d'avant.
 */

const nav = navigator as Navigator & { standalone?: boolean };

function swipeBack() {
  const at = (x: number) => ({ touches: [{ clientX: x, clientY: 300 }] });
  act(() => {
    window.dispatchEvent(Object.assign(new Event("touchstart"), at(4)));
    window.dispatchEvent(Object.assign(new Event("touchmove"), at(120)));
    window.dispatchEvent(new Event("touchend"));
  });
}

function Fiche() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button onClick={() => setOpen(true)}>Opération</button>
      <Sheet open={open} onClose={() => setOpen(false)} title="Opération">
        <input aria-label="Montant" />
      </Sheet>
    </>
  );
}

function Shell() {
  useStandaloneGestures(true, async () => {});
  const { pathname } = useLocation();
  const navigate = useNavigate();
  return (
    <>
      <output aria-label="page">{pathname}</output>
      <button onClick={() => navigate("/fiche")}>Fiche</button>
      <Routes>
        <Route path="/" element={<p>Patrimoine</p>} />
        <Route path="/fiche" element={<Fiche />} />
      </Routes>
    </>
  );
}

beforeEach(() => {
  nav.standalone = true;
  window.history.replaceState(null, "", "/");
});
afterEach(() => {
  delete nav.standalone;
});

describe("glissé-retour maison (écran d'accueil)", () => {
  it("ferme la feuille ouverte et garde la fiche et la saisie de la page", async () => {
    render(<BrowserRouter><Shell /></BrowserRouter>);
    fireEvent.click(screen.getByRole("button", { name: "Fiche" }));
    fireEvent.click(screen.getByRole("button", { name: "Opération" }));
    fireEvent.change(screen.getByLabelText("Montant"), { target: { value: "250" } });

    swipeBack();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getByLabelText("page")).toHaveTextContent("/fiche");

    swipeBack();
    await waitFor(() => expect(screen.getByLabelText("page")).toHaveTextContent("/"));
  });
});
