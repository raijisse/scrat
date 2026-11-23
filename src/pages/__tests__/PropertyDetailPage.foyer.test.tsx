import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, act } from "@testing-library/react";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import type { DashboardData, Profile } from "../../types";
import camilleJson from "../../utils/__tests__/fixtures/camille.all.json";
import samJson from "../../utils/__tests__/fixtures/sam.all.json";
import { mergeProfiles } from "../../utils/mergeProfiles";
import { ScopeContext, type ScopeValue } from "../../ScopeContext";
import { ToastProvider } from "../../components/ui";

// Foyer FICTIF de démo : l'appartement commun de Camille et Sam, vu en foyer.
// N6 : « Mettre à jour » écrit chez le titulaire de la copie affichée, sans
// basculer l'appareil sur son profil (avant : bouton « Profil de Camille »).
const camille = camilleJson as unknown as DashboardData;
const sam = samJson as unknown as DashboardData;
const profiles: Profile[] = [{ id: "camille", name: "Camille", color: "" }, { id: "sam", name: "Sam", color: "" }];
const merged = mergeProfiles([{ profileId: "camille", data: camille }, { profileId: "sam", data: sam }]);
if (!merged.ok) throw new Error("fusion");
const foyerData = merged.data;

const invokeMock = vi.fn();
vi.mock("../../invoke-adapter", () => ({ invoke: (...a: unknown[]) => invokeMock(...a) }));
const reload = vi.fn();
const app = {
  properties: foyerData.properties, propertyUpdates: foyerData.property_updates, netWorth: foyerData.net_worth, loans: foyerData.loans ?? [],
  currency: "EUR", currentProfile: "camille", profiles, households: camille.households, reload,
};
vi.mock("../../AppDataContext", () => ({ useAppData: () => app }));

import { PropertyDetailPage } from "../PropertyDetailPage";

const scope: ScopeValue = {
  scope: { kind: "foyer", householdId: "foyer-demo" }, isFoyer: true, household: null, members: profiles, foyers: [],
  setScope: vi.fn(), summaries: {}, loadSummaries: vi.fn(), forgetSummaries: vi.fn(), chooserOpen: false, openChooser: vi.fn(), closeChooser: vi.fn(),
};
const local = camille.properties[0].id;

beforeEach(() => {
  invokeMock.mockReset();
  invokeMock.mockImplementation(async (cmd: string, args?: { profileId?: string }) => {
    if (cmd === "get_all_data" && args?.profileId === "sam") return sam;
    return cmd === "apply_operation" ? [{ id: "op-new" }] : true;
  });
  reload.mockReset();
  vi.mocked(scope.setScope).mockReset();
});

describe("Fiche bien — vue foyer", () => {
  it("« Mettre à jour » écrit chez le titulaire de la copie (id local), chaque copie visée, sans quitter le foyer", async () => {
    render(
      <ToastProvider>
        <ScopeContext.Provider value={scope}>
          <MemoryRouter initialEntries={[`/patrimoine/biens/camille:${local}`]}>
            <Routes>
              <Route path="/patrimoine/biens/:propertyId" element={<PropertyDetailPage />} />
            </Routes>
          </MemoryRouter>
        </ScopeContext.Provider>
      </ToastProvider>,
    );
    expect(screen.queryByRole("button", { name: /Profil de/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Mettre à jour" }));
    const sheet = screen.getByRole("dialog", { name: "Mettre à jour le bien" });
    await act(async () => {});
    await act(async () => { fireEvent.submit(sheet.querySelector("form")!); });
    const writes = invokeMock.mock.calls.filter(([c]) => c === "apply_operation");
    expect(writes).toHaveLength(1);
    expect(writes[0][1].profileId).toBe("camille");
    expect(writes[0][1].ops[0].targets).toEqual([
      { profile_id: "camille", property_id: local },
      { profile_id: "sam", property_id: sam.properties[0].id },
    ]);
    expect(scope.setScope).not.toHaveBeenCalled();
  });
});
