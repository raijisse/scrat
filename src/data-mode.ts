export type DataMode = "local" | "remote";

/** Desktop Tauri with no remote URL → talk to the bundled Rust backend ("local").
 *  Anything else (a plain browser, or the iOS app which bakes in a remote URL) → "remote" (HTTP). */
export function chooseDataMode(isTauri: boolean, remoteUrl: string): DataMode {
  return isTauri && !remoteUrl ? "local" : "remote";
}
