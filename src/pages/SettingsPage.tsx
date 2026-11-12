import { useIsPhone } from "../platform";
import { PrivacyToggle } from "../components/PrivacyToggle";
import { PageHeader } from "../components/ui";
import { ProfilesSettings } from "../components/settings/ProfilesSettings";
import { DataSettings } from "../components/settings/DataSettings";
import {
  AboutSettings, AppearanceSettings, BenchmarkSettings, CurrencySettings, FoyerSettings, ServerSettings,
} from "../components/settings/SettingsSections";
import "./SettingsPage.css";

/**
 * Réglages (/reglages) : sections en cartes du kit. À gauche ce qui concerne
 * les personnes et les données, à droite l'appareil et l'aide. Le masquage des
 * montants est l'œil de l'en-tête (pas de doublon ici).
 */
export function SettingsPage() {
  const isPhone = useIsPhone();
  return (
    <div className="set-page">
      <PageHeader title="Réglages" actions={!isPhone && <PrivacyToggle />} />
      <div className="ui-grid ui-grid--split">
        <div className="ui-span-7 ui-stack">
          <ProfilesSettings />
          <FoyerSettings />
          <DataSettings />
        </div>
        <div className="ui-span-5 ui-stack">
          <AppearanceSettings />
          <BenchmarkSettings />
          <CurrencySettings />
          <ServerSettings />
          <AboutSettings />
        </div>
      </div>
    </div>
  );
}
