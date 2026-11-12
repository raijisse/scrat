import type { ReactNode } from "react";
import "./settings-panels.css";

/** Ligne de réglage : libellé et aide à gauche, contrôle à droite (dessous au téléphone). */
export function SettingRow({ label, desc, htmlFor, children }: { label: string; desc?: ReactNode; htmlFor?: string; children: ReactNode }) {
  return (
    <div className="set-row">
      <div className="set-row-text">
        {htmlFor ? (
          <label className="set-row-label" htmlFor={htmlFor}>
            {label}
          </label>
        ) : (
          <span className="set-row-label">{label}</span>
        )}
        {desc && <p className="set-row-desc">{desc}</p>}
      </div>
      <div className="set-row-control">{children}</div>
    </div>
  );
}
