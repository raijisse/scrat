import type { DashboardData, Profile } from "../types";
import type { DemoSeed } from "./demoInvoke";

/** Foyer fictif de la démo publique. Les données (fixtures/*.json) sont des
 *  réponses get_all_data du vrai serveur, calculées sur un foyer généré : les
 *  cours y sont figés, la démo n'appelle aucun service extérieur. */
export const DEMO_PROFILES: Profile[] = [
  { id: "camille", name: "Camille", color: "#8b5cf6" },
  { id: "sam", name: "Sam", color: "#06b6d4" },
];

/** Charge les données à part du bundle principal (un chunk par profil). */
export async function loadDemoSeed(): Promise<DemoSeed> {
  const [camille, sam] = await Promise.all([
    import("./fixtures/camille.json"),
    import("./fixtures/sam.json"),
  ]);
  return {
    profiles: DEMO_PROFILES,
    data: {
      camille: camille.default as unknown as DashboardData,
      sam: sam.default as unknown as DashboardData,
    },
  };
}
