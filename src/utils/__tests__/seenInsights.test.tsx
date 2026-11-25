import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { Insight } from "../alerts";

const invokeMock = vi.fn();
let app: Record<string, unknown>;
let scope: { isFoyer: boolean; members: { id: string }[] };
let locked = false;
let reader = false;
vi.mock("../../invoke-adapter", () => ({ invoke: (...a: unknown[]) => invokeMock(...a) }));
vi.mock("../../AppDataContext", () => ({ useAppData: () => app }));
vi.mock("../../ScopeContext", () => ({ useScope: () => scope }));
vi.mock("../offline", () => ({ useWritesLocked: () => locked }));
vi.mock("../access", () => ({ useIsReader: () => reader }));

import { resetSeenInsights, useDeviceOwner, useForgetEndedInsights, useSeenInsights } from "../seenInsights";

const PROFILES = [{ id: "regis", name: "Régis" }, { id: "eva", name: "Eva" }];
const alert = (seenKey?: string): Insight => ({ id: seenKey ?? "per-deadline", tone: "warn", icon: "alert", title: [], body: [], href: "/", seenKey });

/** Serveur simulé : une liste par personne. */
let server: Record<string, Record<string, string>>;

beforeEach(() => {
  localStorage.clear();
  resetSeenInsights();
  locked = false;
  reader = false;
  server = { regis: { "ceiling-full:regis:ldds": "2026-11-01" }, eva: {} };
  invokeMock.mockReset().mockImplementation(async (cmd: string, a: { profileId: string; add?: string[]; remove?: string[] }) => {
    const list = (server[a.profileId] ??= {});
    if (cmd === "mark_insights_seen") {
      for (const k of a.remove ?? []) delete list[k];
      for (const k of a.add ?? []) list[k] ??= "2026-11-24";
    }
    return { seen: { ...list } };
  });
  app = { profiles: PROFILES, profilesLoaded: true, currentProfile: "regis", loadedProfile: "regis", everLoaded: true, loading: false, foyerMissing: [], foyerError: null };
  scope = { isFoyer: false, members: [{ id: "regis" }] };
});

describe("useDeviceOwner", () => {
  it("retient le profil ouvert la première fois, puis ne suit plus les changements de profil", async () => {
    const { result, rerender } = renderHook(() => useDeviceOwner());
    expect(result.current.owner).toBe("regis");
    await waitFor(() => expect(localStorage.getItem("scrat:deviceOwner")).toBe("regis"));
    // Régis regarde le profil d'Eva depuis son téléphone : il reste Régis.
    app = { ...app, currentProfile: "eva" };
    rerender();
    expect(result.current.owner).toBe("regis");
  });

  it("se change dans Réglages ; un profil supprimé est remplacé par le profil ouvert", async () => {
    const { result, rerender } = renderHook(() => useDeviceOwner());
    act(() => result.current.setOwner("eva"));
    expect(result.current.owner).toBe("eva");
    app = { ...app, profiles: [PROFILES[0]] };
    rerender();
    expect(result.current.owner).toBe("regis");
  });
});

describe("useSeenInsights", () => {
  it("lit la liste de la personne de l'appareil, pas celle du profil affiché", async () => {
    localStorage.setItem("scrat:deviceOwner", "regis");
    app = { ...app, currentProfile: "eva" };
    const { result } = renderHook(() => useSeenInsights());
    await waitFor(() => expect(result.current.ready).toBe(true));
    expect(invokeMock).toHaveBeenCalledWith("get_seen_insights", { profileId: "regis" });
    expect([...result.current.seen]).toEqual(["ceiling-full:regis:ldds"]);
  });

  it("ouvrir une alerte de situation la note vue pour cette personne ; une action attendue, non", async () => {
    const { result } = renderHook(() => useSeenInsights());
    await waitFor(() => expect(result.current.ready).toBe(true));
    act(() => result.current.markSeen(alert("ceiling-full:eva:lep")));
    expect(result.current.seen.has("ceiling-full:eva:lep")).toBe(true);
    await waitFor(() => expect(server.regis["ceiling-full:eva:lep"]).toBeDefined());
    expect(server.eva).toEqual({});
    invokeMock.mockClear();
    act(() => result.current.markSeen(alert()));
    expect(invokeMock).not.toHaveBeenCalled();
  });

  it("hors ligne ou sur un lien de partage : rien n'est noté", async () => {
    locked = true;
    const { result } = renderHook(() => useSeenInsights());
    await waitFor(() => expect(result.current.ready).toBe(true));
    invokeMock.mockClear();
    act(() => result.current.markSeen(alert("ceiling-full:regis:lep")));
    expect(invokeMock).not.toHaveBeenCalled();
    reader = true;
    resetSeenInsights();
    const shared = renderHook(() => useSeenInsights());
    await new Promise((r) => setTimeout(r, 0));
    expect(shared.result.current.ready).toBe(false);
    expect(invokeMock).not.toHaveBeenCalled();
  });

  it("liste illisible (ancien serveur, hors ligne) : rien de masqué", async () => {
    invokeMock.mockRejectedValue(new Error("404"));
    const { result } = renderHook(() => useSeenInsights());
    await new Promise((r) => setTimeout(r, 0));
    expect(result.current.seen.size).toBe(0);
    expect(result.current.ready).toBe(false);
  });
});

describe("useForgetEndedInsights", () => {
  const run = (all: Insight[]) =>
    renderHook(() => {
      const s = useSeenInsights();
      useForgetEndedInsights(all, s);
      return s;
    });

  it("oublie un « vu » dont la situation a pris fin : elle se signalera à nouveau", async () => {
    const { result } = run([]);
    await waitFor(() => expect(result.current.seen.size).toBe(0));
    expect(server.regis).toEqual({});
  });

  it("garde un « vu » tant que la situation dure", async () => {
    const { result } = run([alert("ceiling-full:regis:ldds")]);
    await waitFor(() => expect(result.current.ready).toBe(true));
    await new Promise((r) => setTimeout(r, 0));
    expect(server.regis).toEqual({ "ceiling-full:regis:ldds": "2026-11-01" });
  });

  it("n'oublie rien pendant un changement de profil ni sur un foyer incomplet", async () => {
    app = { ...app, currentProfile: "eva", loadedProfile: "regis" };
    localStorage.setItem("scrat:deviceOwner", "regis");
    const switching = run([]);
    await waitFor(() => expect(switching.result.current.ready).toBe(true));
    await new Promise((r) => setTimeout(r, 0));
    expect(server.regis).toEqual({ "ceiling-full:regis:ldds": "2026-11-01" });

    app = { ...app, currentProfile: "regis", foyerMissing: ["regis"] };
    scope = { isFoyer: true, members: [{ id: "regis" }, { id: "eva" }] };
    const partial = run([]);
    await new Promise((r) => setTimeout(r, 0));
    expect(partial.result.current.ready).toBe(true);
    expect(server.regis).toEqual({ "ceiling-full:regis:ldds": "2026-11-01" });
  });
});
