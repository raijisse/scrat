import { createContext, useCallback, useContext, useState, type ReactNode } from "react";

export const PRIVACY_KEY = "scrat_privacy";

interface PrivacyState {
  hidden: boolean;
  toggle: () => void;
}

// Valeur par défaut : visible. Permet à usePrivacy()/useMoney() de fonctionner
// hors provider (ex. tests unitaires de composants rendus isolément).
const PrivacyCtx = createContext<PrivacyState>({ hidden: false, toggle: () => {} });

function readStored(): boolean {
  if (typeof localStorage === "undefined") return false;
  return localStorage.getItem(PRIVACY_KEY) === "hidden";
}

export function PrivacyProvider({ children }: { children: ReactNode }) {
  const [hidden, setHidden] = useState<boolean>(() => readStored());

  const toggle = useCallback(() => {
    setHidden((h) => {
      const next = !h;
      localStorage.setItem(PRIVACY_KEY, next ? "hidden" : "visible");
      return next;
    });
  }, []);

  return <PrivacyCtx.Provider value={{ hidden, toggle }}>{children}</PrivacyCtx.Provider>;
}

export function usePrivacy(): PrivacyState {
  return useContext(PrivacyCtx);
}
