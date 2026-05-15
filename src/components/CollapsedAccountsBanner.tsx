import type { Account } from "../types";
import "./CollapsedAccountsBanner.css";

interface Props {
  accounts: Account[];
  expanded: boolean;
  onToggle: () => void;
}

export function CollapsedAccountsBanner({ accounts, expanded, onToggle }: Props) {
  if (accounts.length === 0) return null;
  const names = accounts.map((a) => a.label).join(" · ");
  return (
    <button className="collapsed-banner" onClick={onToggle} type="button">
      <span className="collapsed-badge">{accounts.length} ✓</span>
      <span className="collapsed-names">{names} — objectif atteint</span>
      <span className="collapsed-expand">
        {expanded ? "▾ replier" : "▸ déplier"}
      </span>
    </button>
  );
}
