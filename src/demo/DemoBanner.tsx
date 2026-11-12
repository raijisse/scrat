/** Bandeau permanent de la démo publique (styles : demo.css, chargé avec la démo). */
export function DemoBanner() {
  return (
    <div className="demo-banner" role="note">
      <span className="demo-banner-dot" aria-hidden="true" />
      Démo — données fictives, rien n'est enregistré
    </div>
  );
}
