import { useState } from "react";
import { invoke } from "../invoke-adapter";
import { useAppData } from "../AppDataContext";
import { usePrivacy } from "../PrivacyContext";
import { ThemeSwitch } from "../components/ThemeSwitch";
import { useTour } from "../components/tour/TourProvider";
import { getPeer, setPeer, clearPeer } from "../utils/peer";
import { isIOS } from "../platform";
import {
  getStoredFont, setStoredFont, applyFont, FONT_LABELS, type Font,
  getStoredScale, setStoredScale, applyScale, SCALE_LABELS, type UiScale,
} from "../utils/appearance";
import { ProfilesSettings } from "../components/settings/ProfilesSettings";
import { DataSettings } from "../components/settings/DataSettings";
import "./SettingsPage.css";

const CURRENCIES = ["EUR", "USD", "GBP", "CHF", "CAD", "JPY"];
const FONT_ORDER: Font[] = ["space-grotesk", "inter", "manrope", "dm-sans", "ibm-plex-sans"];
const SCALE_ORDER: UiScale[] = ["compact", "normal", "grand"];

export function SettingsPage() {
  const { currency, reload, currentProfile } = useAppData();
  const { hidden, toggle } = usePrivacy();
  const tour = useTour();
  const [font, setFont] = useState<Font>(() => getStoredFont());
  const [scale, setScale] = useState<UiScale>(() => getStoredScale());
  const [srvUrl, setSrvUrl] = useState<string>(() => getPeer()?.url ?? "");
  const [srvToken, setSrvToken] = useState<string>(() => getPeer()?.token ?? "");
  const [srvSaved, setSrvSaved] = useState(false);
  const saveServer = () => {
    const url = srvUrl.trim(); const token = srvToken.trim();
    if (url && token) { setPeer({ url, token }); setSrvSaved(true); }
  };
  const forgetServer = () => { clearPeer(); setSrvUrl(""); setSrvToken(""); setSrvSaved(false); };

  const onFont = (f: Font) => { setFont(f); setStoredFont(f); applyFont(f); };
  const onScale = (s: UiScale) => { setScale(s); setStoredScale(s); applyScale(s); };
  const onCurrency = async (c: string) => { await invoke("set_currency", { currency: c }); await reload(); };

  return (
    <div className="settings-page">
      <h1 className="settings-title">Réglages</h1>

      <section className="settings-card">
        <h2 className="settings-section-title">Apparence</h2>
        <div className="settings-row">
          <span className="settings-label">Thème</span>
          <ThemeSwitch />
        </div>
        <div className="settings-row">
          <label className="settings-label" htmlFor="settings-font">Police</label>
          <select id="settings-font" className="form-input" value={font} onChange={(e) => onFont(e.target.value as Font)}>
            {FONT_ORDER.map((f) => <option key={f} value={f}>{FONT_LABELS[f]}</option>)}
          </select>
        </div>
        <div className="settings-row">
          <span className="settings-label">Taille de l'interface</span>
          <div className="settings-segmented" role="group" aria-label="Taille de l'interface">
            {SCALE_ORDER.map((s) => (
              <button
                key={s}
                type="button"
                className={`settings-seg${scale === s ? " settings-seg-on" : ""}`}
                aria-pressed={scale === s}
                onClick={() => onScale(s)}
              >
                {SCALE_LABELS[s]}
              </button>
            ))}
          </div>
        </div>
      </section>

      <section className="settings-card">
        <h2 className="settings-section-title">Confidentialité</h2>
        <div className="settings-row">
          <span className="settings-label">Masquer les montants</span>
          <button
            type="button"
            role="switch"
            aria-checked={hidden}
            aria-label="Masquer les montants"
            className={`settings-toggle${hidden ? " settings-toggle-on" : ""}`}
            onClick={toggle}
          >
            <span className="settings-toggle-knob" />
          </button>
        </div>
      </section>

      <section className="settings-card">
        <h2 className="settings-section-title">Régional</h2>
        <div className="settings-row">
          <label className="settings-label" htmlFor="settings-currency">Devise</label>
          <select id="settings-currency" className="form-input" value={currency} onChange={(e) => onCurrency(e.target.value)}>
            {CURRENCIES.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </div>
        <p className="settings-hint">Affichage seul — les montants ne sont pas convertis.</p>
      </section>

      {isIOS && (
        <section className="settings-card">
          <h2 className="settings-section-title">Serveur</h2>
          <div className="settings-row">
            <label className="settings-label" htmlFor="settings-server-url">URL du Mac</label>
            <input
              id="settings-server-url" type="text" className="form-input"
              placeholder="https://mac.tail.ts.net"
              value={srvUrl} onChange={(e) => setSrvUrl(e.target.value)} onBlur={saveServer}
            />
          </div>
          <div className="settings-row">
            <label className="settings-label" htmlFor="settings-server-token">Token</label>
            <input
              id="settings-server-token" type="password" className="form-input" autoComplete="off"
              value={srvToken} onChange={(e) => setSrvToken(e.target.value)} onBlur={saveServer}
            />
          </div>
          <div className="settings-row">
            <button type="button" className="settings-seg" onClick={saveServer}>Enregistrer</button>
            <button type="button" className="settings-seg" onClick={forgetServer}>Oublier</button>
          </div>
          {srvSaved && <p className="settings-hint settings-hint-ok">Enregistré ✓ — relance l'app pour recharger.</p>}
        </section>
      )}

      <ProfilesSettings />
      <DataSettings />

      <section className="settings-card">
        <h2 className="settings-section-title">Aide</h2>
        <div className="settings-row">
          <span className="settings-label">Visite guidée</span>
          <button
            type="button"
            className="settings-seg"
            data-tour="settings-replay"
            onClick={() => tour.start(currentProfile)}
          >
            Revoir le tour
          </button>
        </div>
      </section>
    </div>
  );
}
