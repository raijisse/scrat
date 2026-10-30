/** Horizon de projection en mois ; 0 = désactivée. */
export type ProjectionHorizon = 0 | 12 | 24 | 36 | 60 | 120;

const HORIZONS: { value: ProjectionHorizon; label: string }[] = [
  { value: 0, label: "Off" },
  { value: 12, label: "+1a" },
  { value: 24, label: "+2a" },
  { value: 36, label: "+3a" },
  { value: 60, label: "+5a" },
  { value: 120, label: "+10a" },
];

/** Sélecteur d'horizon de projection — même balisage/classes que PeriodTabs. */
export function ProjectionTabs({
  value,
  onChange,
  disabled,
}: {
  value: ProjectionHorizon;
  onChange: (h: ProjectionHorizon) => void;
  disabled?: boolean;
}) {
  return (
    <div className="period-tabs" role="group" aria-label="Projection">
      {HORIZONS.map((h) => {
        // « Off » reste toujours cliquable : c'est l'état neutre, pas une projection.
        const off = disabled && h.value !== 0;
        return (
        <button
          key={h.value}
          type="button"
          className={h.value === value ? "on" : ""}
          disabled={off}
          title={off ? "Pas assez d'historique" : undefined}
          onClick={() => onChange(h.value)}
        >
          {h.label}
        </button>
        );
      })}
    </div>
  );
}
