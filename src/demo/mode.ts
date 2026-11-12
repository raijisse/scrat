/** Build de la démo publique (`npm run build:demo`, soit `vite build --mode demo`).
 *  Constante remplacée à la compilation : hors démo, tout le code qui en dépend
 *  disparaît du bundle (données fictives comprises). */
export const IS_DEMO = import.meta.env.MODE === "demo";
