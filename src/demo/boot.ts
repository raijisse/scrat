import { createDemoInvoke } from "./demoInvoke";
import { loadDemoSeed } from "./seed";
import "./demo.css";

/** Backend en mémoire de la démo, prêt à passer à setInvokeImpl(). */
export async function loadDemoInvoke() {
  document.documentElement.classList.add("demo");
  return createDemoInvoke(await loadDemoSeed());
}
