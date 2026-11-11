import { useState } from "react";
import { Link } from "react-router-dom";
import { invoke } from "../../invoke-adapter";
import { useAppData } from "../../AppDataContext";
import { joinNames, useScope, useWriteProfile } from "../../ScopeContext";
import { isTauri } from "../../platform";
import { getPeer } from "../../utils/peer";
import { useOffline } from "../../utils/offline";
import { useTheme, type Theme } from "../../utils/theme";
import { applyScale, getStoredScale, setStoredScale, SCALE_LABELS, type UiScale } from "../../utils/appearance";
import { fmtNumber } from "../../utils/format";
import { version } from "../../../package.json";
import { HouseholdModal } from "../HouseholdModal";
import { ServerSetup } from "../ServerSetup";
import { useTour } from "../tour/TourProvider";
import { Button, Card, CardHeader, Segmented } from "../ui";
import { SettingRow } from "./SettingRow";
import "./settings-panels.css";

const CURRENCIES = ["EUR", "USD", "GBP", "CHF", "CAD", "JPY"];
const SCALE_ORDER: UiScale[] = ["compact", "normal", "grand"];

/** Thème et taille du texte : propres à cet appareil. */
export function AppearanceSettings() {
  const [theme, setTheme] = useTheme();
  const [scale, setScale] = useState<UiScale>(() => getStoredScale());
  const onScale = (s: UiScale) => {
    setScale(s);
    setStoredScale(s);
    applyScale(s);
  };
  return (
    <Card>
      <CardHeader title="Apparence" sub="Propre à cet appareil." />
      <SettingRow label="Thème">
        <Segmented<Theme>
          variant="ui"
          block
          label="Thème"
          value={theme}
          onChange={setTheme}
          options={[
            { value: "halo", label: "Clair" },
            { value: "geek", label: "Sombre" },
          ]}
        />
      </SettingRow>
      <SettingRow label="Taille de l'interface" desc="Agrandit ou resserre tout l'écran.">
        <Segmented<UiScale>
          variant="ui"
          block
          label="Taille de l'interface"
          value={scale}
          onChange={onScale}
          options={SCALE_ORDER.map((s) => ({ value: s, label: SCALE_LABELS[s] }))}
        />
      </SettingRow>
    </Card>
  );
}

/**
 * Devise du profil. Les titres cotés dans une autre devise y sont convertis au
 * cours du jour ; les soldes saisis, eux, restent tels quels. En vue foyer,
 * l'écriture vise un profil : « Choisir le profil ».
 */
export function CurrencySettings() {
  const { currency, reload } = useAppData();
  const write = useWriteProfile();
  const [error, setError] = useState<string | null>(null);
  const onCurrency = async (c: string) => {
    setError(null);
    try {
      await invoke("set_currency", { currency: c });
      await reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  return (
    <Card>
      <CardHeader title="Devise" sub="Celle dans laquelle ce profil est affiché." />
      <SettingRow
        label="Devise du profil"
        htmlFor="settings-currency"
        desc="Les cours des titres cotés dans une autre devise sont convertis. Les soldes que tu saisis ne le sont pas : changer de devise ne recalcule pas tes montants."
      >
        {write.reason === "foyer" ? (
          <Button variant="secondary" onClick={() => write.chooseProfile()}>
            {write.chooseLabel}
          </Button>
        ) : (
          <select
            id="settings-currency"
            className="fld-input set-select"
            value={currency}
            disabled={!write.canWrite}
            onChange={(e) => void onCurrency(e.target.value)}
          >
            {CURRENCIES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        )}
      </SettingRow>
      {write.reason === "foyer" && (
        <p className="set-note">Le foyer additionne ses profils : ils doivent partager la même devise.</p>
      )}
      {error && (
        <p className="fld-error" role="alert">
          {error}
        </p>
      )}
    </Card>
  );
}

/** Le foyer fiscal en une ligne, et le chemin vers la page qui le détaille. */
export function FoyerSettings() {
  const { households, profiles, currentProfile, reload } = useAppData();
  const { scope, household: scoped } = useScope();
  const offline = useOffline();
  const [editing, setEditing] = useState(false);
  const pid = scope.kind === "profile" ? scope.id : currentProfile;
  const household = scoped ?? households.find((h) => h.declarants.some((d) => d.profile_id === pid)) ?? null;
  const name = (id: string) => profiles.find((p) => p.id === id)?.name ?? id;
  return (
    <Card>
      <CardHeader title="Foyer fiscal" sub="Les personnes qui déclarent leurs revenus ensemble." />
      {household ? (
        <p className="set-lead">
          <b>{household.label}</b> · {joinNames(household.declarants.map((d) => name(d.profile_id)))} ·{" "}
          {fmtNumber(household.parts)} parts
        </p>
      ) : (
        <p className="set-lead">
          Aucun foyer configuré. Il sert à estimer ton taux marginal d'imposition (TMI) et l'impôt économisé par tes
          versements PER.
        </p>
      )}
      <div className="set-actions">
        <Link className="btn-secondary ui-btn" to="/fiscalite">
          Ouvrir Fiscalité &amp; foyer
        </Link>
        <Button variant="ghost" icon="users" disabled={offline} onClick={() => setEditing(true)}>
          {household ? "Modifier" : "Configurer"}
        </Button>
      </div>
      {editing && (
        <HouseholdModal
          profiles={profiles}
          household={household}
          preselect={pid ? [pid] : []}
          onClose={() => setEditing(false)}
          onSaved={() => void reload()}
        />
      )}
    </Card>
  );
}

/**
 * Serveur. Dans l'app (Mac ou iPhone), l'adresse et le code d'accès se
 * changent ici ; dans le navigateur, le serveur est le site lui-même et on
 * peut seulement se déconnecter de cet appareil.
 */
export function ServerSettings() {
  const [open, setOpen] = useState(false);
  const peer = isTauri ? getPeer() : null;
  const logout = () => {
    void import("../../web-api").then((api) => {
      api.clearToken();
      window.location.href = "/";
    });
  };
  return (
    <Card>
      <CardHeader title="Serveur" sub="Là où vivent tes données." />
      {isTauri ? (
        <SettingRow label="Adresse" desc={peer ? peer.url : "Serveur intégré à cette app."}>
          <Button variant="secondary" onClick={() => setOpen(true)}>
            Changer de serveur
          </Button>
        </SettingRow>
      ) : (
        <SettingRow
          label="Connexion"
          desc={
            <>
              Cet appareil est connecté à <span className="set-mono">{window.location.host}</span> avec un code d'accès.
            </>
          }
        >
          <Button variant="secondary" onClick={logout}>
            Se déconnecter
          </Button>
        </SettingRow>
      )}
      {open && <ServerSetup asModal onClose={() => setOpen(false)} />}
    </Card>
  );
}

/** Aide et version. */
export function AboutSettings() {
  const tour = useTour();
  const { currentProfile } = useAppData();
  return (
    <Card>
      <CardHeader title="Aide" />
      <SettingRow label="Visite guidée" desc="Les cinq pages de Scrat en une minute.">
        <Button variant="secondary" data-tour="settings-replay" onClick={() => tour.start(currentProfile)}>
          Revoir la visite
        </Button>
      </SettingRow>
      <SettingRow label="Version">
        <span className="set-mono">Scrat {version}</span>
      </SettingRow>
    </Card>
  );
}
