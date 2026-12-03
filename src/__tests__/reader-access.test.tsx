import { describe, it, expect, afterEach } from "vitest";
import { act, render, renderHook } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { TabBar } from "../components/shell/TabBar";
import { useWriteProfile } from "../ScopeContext";
import { useReadOnly, useWritesLocked, setOffline } from "../utils/offline";
import { OWNER_ACCESS, setAccess } from "../utils/access";

/** Un lien de partage ne peut rien écrire : le front le dit partout où
 *  l'on écrit (useWriteProfile, useReadOnly), foyer compris. */
describe("lien de partage → lecture seule", () => {
  afterEach(() => {
    setAccess(OWNER_ACCESS);
    setOffline(false);
  });

  it("propriétaire : écriture possible", () => {
    const { result } = renderHook(() => ({ w: useWriteProfile(), ro: useReadOnly(), locked: useWritesLocked() }));
    expect(result.current.w.canWrite).toBe(true);
    expect(result.current.w.blocked).toBe(false);
    expect(result.current.ro).toBe(false);
    expect(result.current.locked).toBe(false);
  });

  it("lien de partage : rien ne s'écrit, raison « lecture »", () => {
    const { result } = renderHook(() => ({ w: useWriteProfile(), ro: useReadOnly(), locked: useWritesLocked() }));
    act(() => setAccess({ owner: false, profileIds: ["eva"], householdId: null }));
    expect(result.current.w.canWrite).toBe(false);
    expect(result.current.w.reason).toBe("lecture");
    expect(result.current.w.blocked).toBe(true);
    expect(result.current.ro).toBe(true);
    expect(result.current.locked).toBe(true);
  });

  it("lien de partage : pas d'onglet « Point » (rien à saisir)", () => {
    const tabs = () => render(<MemoryRouter><TabBar pointCount={3} /></MemoryRouter>);
    const owner = tabs();
    expect(owner.queryByRole("link", { name: /Faire le point/ })).not.toBeNull();
    owner.unmount();
    setAccess({ owner: false, profileIds: ["eva"], householdId: null });
    const reader = tabs();
    expect(reader.queryByRole("link", { name: /Faire le point/ })).toBeNull();
    // Accueil, Patrimoine, Objectifs, et « Plus » (Marchés, Fiscalité & foyer, Abonnements).
    expect(reader.getAllByRole("link")).toHaveLength(3);
    expect(reader.getByRole("button", { name: "Plus" })).toBeInTheDocument();
  });

  it("hors ligne : bloqué aussi, raison « offline »", () => {
    const { result } = renderHook(() => useWriteProfile());
    act(() => setOffline(true));
    expect(result.current.reason).toBe("offline");
    expect(result.current.blocked).toBe(true);
  });
});
