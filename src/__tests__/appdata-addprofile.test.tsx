import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, act, fireEvent, waitFor } from "@testing-library/react";

vi.mock("../platform", () => ({ isTauri: true, isIOS: false }));
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const invoke = vi.fn<(cmd: string, args?: any) => Promise<any>>();
vi.mock("../invoke-adapter", () => ({ invoke: (...a: unknown[]) => (invoke as any)(...a) }));

import { AppDataProvider, useAppData } from "../AppDataContext";

const BASE_DATA = {
  accounts: [], entries: [], projection: null, snapshots: [], properties: [],
  net_worth: null, ultimate_target: null, currency: "EUR",
};

function defaultImpl(cmd: string, args?: { profileId?: string; id?: string; name?: string; color?: string }) {
  if (cmd === "get_profiles") return Promise.resolve([{ id: "regis", name: "Régis", color: "#7c3aed" }]);
  if (cmd === "get_current_profile") return Promise.resolve("regis");
  if (cmd === "get_all_data") return Promise.resolve(BASE_DATA);
  if (cmd === "add_profile") return Promise.resolve({ id: args!.id, name: args!.name, color: args!.color });
  if (cmd === "set_current_profile") return Promise.resolve(args!.profileId);
  return Promise.resolve(null);
}

// Capture de la fonction addProfile du provider courant, pour pouvoir
// l'appeler directement dans un test et inspecter la promesse retournée
// (ex: vérifier qu'un rejet serveur remonte bien, sans passer par le DOM).
let capturedAddProfile: ((name: string) => Promise<void>) | null = null;

/** Test-only consumer exposing the bits of AppData that addProfile touches,
 *  so the behavior can be driven/asserted through the DOM like a real caller. */
function Probe() {
  const { profiles, currentProfile, addProfile } = useAppData();
  capturedAddProfile = addProfile;
  return (
    <div>
      <div data-testid="current">{currentProfile}</div>
      <ul>
        {profiles.map((p) => <li key={p.id}>{p.name}</li>)}
      </ul>
      <button onClick={() => addProfile("Eva Rauzy")}>add</button>
    </div>
  );
}

beforeEach(() => {
  invoke.mockReset();
  invoke.mockImplementation(defaultImpl);
});

describe("AppDataProvider — addProfile", () => {
  it("creates the profile with a slugified id, switches to it, and lists it", async () => {
    await act(async () => { render(<AppDataProvider><Probe /></AppDataProvider>); });

    await act(async () => { fireEvent.click(screen.getByText("add")); });

    expect(invoke).toHaveBeenCalledWith("add_profile", { id: "eva-rauzy", name: "Eva Rauzy", color: expect.any(String) });
    expect(invoke).toHaveBeenCalledWith("set_current_profile", { profileId: "eva-rauzy" });
    await waitFor(() => expect(screen.getByTestId("current").textContent).toBe("eva-rauzy"));
    expect(screen.getByText("Eva Rauzy")).toBeInTheDocument();
  });

  it("suffixes -2 when the slug already exists among current profiles", async () => {
    invoke.mockImplementation((cmd, args) => {
      if (cmd === "get_profiles") {
        return Promise.resolve([
          { id: "regis", name: "Régis", color: "#7c3aed" },
          { id: "eva-rauzy", name: "Eva Rauzy (ancien test)", color: "#f472b6" },
        ]);
      }
      return defaultImpl(cmd, args);
    });

    await act(async () => { render(<AppDataProvider><Probe /></AppDataProvider>); });
    await act(async () => { fireEvent.click(screen.getByText("add")); });

    expect(invoke).toHaveBeenCalledWith("add_profile", { id: "eva-rauzy-2", name: "Eva Rauzy", color: expect.any(String) });
  });

  it("propagates a server-side rejection (e.g. duplicate id from a cross-device race) instead of swallowing it", async () => {
    // Le client dérive l'id depuis SA propre liste de profils ; un autre
    // appareil peut avoir déjà créé le même id entre-temps. Le serveur
    // (storage::add_profile) rejette alors — ce test vérifie qu'addProfile
    // laisse l'erreur remonter (pas de catch silencieux) et ne met pas à
    // jour l'état local (pas de switchProfile ni d'ajout à la liste).
    invoke.mockImplementation((cmd, args) => {
      if (cmd === "add_profile") return Promise.reject("Un profil avec cet identifiant existe déjà");
      return defaultImpl(cmd, args);
    });

    await act(async () => { render(<AppDataProvider><Probe /></AppDataProvider>); });

    await expect(capturedAddProfile!("Eva Rauzy")).rejects.toBe(
      "Un profil avec cet identifiant existe déjà",
    );

    expect(invoke).not.toHaveBeenCalledWith("set_current_profile", { profileId: "eva-rauzy" });
    expect(screen.queryByText("Eva Rauzy")).not.toBeInTheDocument();
  });
});
