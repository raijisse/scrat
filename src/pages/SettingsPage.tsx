import { useIsPhone } from "../platform";
import { PrivacyToggle } from "../components/PrivacyToggle";
import { PageHeader } from "../components/ui";
import { ProfilesSettings } from "../components/settings/ProfilesSettings";
import { DataSettings } from "../components/settings/DataSettings";
import { ShareSettings } from "../components/settings/ShareSettings";
import { AgentSettings } from "../components/settings/AgentSettings";
import {
  AboutSettings, AppearanceSettings, BenchmarkSettings, CurrencySettings, FoyerSettings, ServerSettings,
} from "../components/settings/SettingsSections";
import { useIsReader } from "../utils/access";
import "./SettingsPage.css";

/**
 * Réglages (/reglages) : sections en cartes du kit. À gauche ce qui concerne
 * les personnes et les données, à droite l'appareil et l'aide. Le masquage des
 * montants est l'œil de l'en-tête (pas de doublon ici). Un lien de partage
 * (lecture seule) ne voit que ce qui touche son appareil.
 */
export function SettingsPage() {
  const isPhone = useIsPhone();
  const reader = useIsReader();
  return (
    <div className="set-page">
      <PageHeader title="Réglages" actions={!isPhone && <PrivacyToggle />} />
      <div className="ui-grid ui-grid--split">
        {!reader && (
          <div className="ui-span-7 ui-stack">
            <ProfilesSettings />
            <FoyerSettings />
            <ShareSettings />
            <AgentSettings />
            <DataSettings />
          </div>
        )}
        <div className={reader ? "ui-span-7 ui-stack" : "ui-span-5 ui-stack"}>
          <AppearanceSettings />
          <BenchmarkSettings />
          {!reader && <CurrencySettings />}
          <ServerSettings />
          <AboutSettings />
        </div>
      </div>
    </div>
  );
}
