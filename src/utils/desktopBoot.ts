import type { Peer } from "./peer";

export type DesktopBoot =
  | { mode: "client"; url: string; token: string }
  | { mode: "setup" };

/** Décide comment booter l'app desktop : client HTTP si un backend est
 *  configuré, sinon écran de configuration (plus de mode local autonome). */
export function chooseDesktopBoot(peer: Peer | null): DesktopBoot {
  if (peer && peer.url && peer.token) {
    return { mode: "client", url: peer.url, token: peer.token };
  }
  return { mode: "setup" };
}
