import { useState, useEffect, useCallback } from "react";
import { invoke } from "@tauri-apps/api/core";
import type { BadgeUnlock, MonthlySnapshot, AccountProjection } from "../types";
import "./BadgesSection.css";

interface BadgeDef {
  id: string;
  label: string;
  description: string;
}

const BADGES: BadgeDef[] = [
  { id: "premier_pas", label: "Premier pas", description: "Premiere entree enregistree" },
  { id: "regulier", label: "Regulier", description: "3 mois consecutifs d'epargne" },
  { id: "machine", label: "Machine", description: "12 mois consecutifs d'epargne" },
  { id: "club_10k", label: "10K Club", description: "10 000 EUR d'epargne totale" },
  { id: "demi_objectif", label: "Demi-objectif", description: "Un compte a atteint 50%" },
  { id: "objectif_atteint", label: "Objectif atteint", description: "Un compte a atteint 100%" },
  { id: "diversifie", label: "Diversifie", description: "Versements sur 3+ comptes" },
  { id: "long_terme", label: "Long terme", description: "Objectif ultime defini" },
];

interface Props {
  snapshots: MonthlySnapshot[];
  perAccount: AccountProjection[];
  totalCurrent: number;
  hasUltimateTarget: boolean;
  entryCount: number;
  onBadgeUnlocked?: () => void;
}

export function BadgesSection({ snapshots, perAccount, totalCurrent, hasUltimateTarget, entryCount, onBadgeUnlocked }: Props) {
  const [badges, setBadges] = useState<Record<string, BadgeUnlock>>({});
  const [collapsed, setCollapsed] = useState(true);

  const loadBadges = useCallback(async () => {
    const b = await invoke<Record<string, BadgeUnlock>>("get_badges");
    setBadges(b);
  }, []);

  useEffect(() => { loadBadges(); }, [loadBadges]);

  // Check and unlock badges (batched sequentially to avoid race conditions)
  useEffect(() => {
    let cancelled = false;
    const run = async () => {
      // Compute streak
      const monthSet = new Set(snapshots.map(s => s.month));
      const months = Array.from(monthSet).sort().reverse();
      let streak = 0;
      for (const month of months) {
        const contrib = snapshots.filter(s => s.month === month).reduce((sum, s) => sum + s.total_contributions, 0);
        if (contrib > 0) streak++;
        else break;
      }

      const accountsWithEntries = new Set(snapshots.filter(s => s.total_contributions > 0).map(s => s.account_id));

      const checks: [string, boolean][] = [
        ["premier_pas", entryCount > 0],
        ["regulier", streak >= 3],
        ["machine", streak >= 12],
        ["club_10k", totalCurrent >= 10000],
        ["demi_objectif", perAccount.some(a => (a.current_balance / a.target) >= 0.5)],
        ["objectif_atteint", perAccount.some(a => (a.current_balance / a.target) >= 1.0)],
        ["diversifie", accountsWithEntries.size >= 3],
        ["long_terme", hasUltimateTarget],
      ];

      const today = new Date().toISOString().split("T")[0];
      let anyUnlocked = false;
      for (const [id, condition] of checks) {
        if (condition && !badges[id]) {
          const unlocked = await invoke<boolean>("unlock_badge", { badgeId: id, date: today });
          if (unlocked) anyUnlocked = true;
        }
      }
      if (anyUnlocked && !cancelled) {
        loadBadges();
        onBadgeUnlocked?.();
      }
    };
    run();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [snapshots, perAccount, totalCurrent, hasUltimateTarget, entryCount]);

  const unlockedCount = Object.keys(badges).length;

  return (
    <div className="badges-section">
      <button className="badges-toggle" onClick={() => setCollapsed(!collapsed)}>
        TROPHEES ({unlockedCount}/{BADGES.length}) {collapsed ? "\u25B8" : "\u25BE"}
      </button>
      {!collapsed && (
        <div className="badges-grid">
          {BADGES.map((def) => {
            const unlock = badges[def.id];
            return (
              <div key={def.id} className={`badge ${unlock ? "badge-unlocked" : "badge-locked"}`}>
                <div className="badge-label">{def.label}</div>
                <div className="badge-desc">{def.description}</div>
                {unlock && (
                  <div className="badge-date">
                    {(() => { const [y, m, d] = unlock.unlocked_at.split("-"); return new Date(+y, +m - 1, +d).toLocaleDateString("fr-FR"); })()}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
