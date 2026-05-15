import { useAppData } from "../AppDataContext";
import { BadgesSection } from "../components/BadgesSection";
import "./BadgesPage.css";

export function BadgesPage() {
  const {
    snapshots,
    projection,
    ultimateTarget,
    entries,
  } = useAppData();

  const perAccount = projection?.per_account ?? [];
  const totalCurrent = projection?.total_current ?? 0;
  const hasUltimateTarget = ultimateTarget !== null;
  const entryCount = entries.length;

  return (
    <div className="badges-page">
      <BadgesSection
        snapshots={snapshots}
        perAccount={perAccount}
        totalCurrent={totalCurrent}
        hasUltimateTarget={hasUltimateTarget}
        entryCount={entryCount}
        onBadgeUnlocked={() => {}}
      />
    </div>
  );
}
