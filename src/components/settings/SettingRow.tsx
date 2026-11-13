import type { ReactNode } from "react";
import { InfoTip } from "../ui";
import "./settings-panels.css";

/** Ligne de réglage : libellé et aide à gauche, contrôle à droite (dessous au téléphone). */
export function SettingRow({
  label, desc, info, htmlFor, children,
}: { label: string; desc?: ReactNode; info?: string; htmlFor?: string; children: ReactNode }) {
  const labelEl = htmlFor ? (
    <label className="set-row-label" htmlFor={htmlFor}>
      {label}
    </label>
  ) : (
    <span className="set-row-label">{label}</span>
  );
  return (
    <div className="set-row">
      <div className="set-row-text">
        {info ? (
          <span className="set-row-label-line">
            {labelEl}
            <InfoTip label={label} text={info} />
          </span>
        ) : (
          labelEl
        )}
        {desc && <p className="set-row-desc">{desc}</p>}
      </div>
      <div className="set-row-control">{children}</div>
    </div>
  );
}
