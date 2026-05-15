import { useState } from "react";
import { Outlet } from "react-router-dom";
import { Sidebar } from "./Sidebar";
import { Topbar } from "./Topbar";
import { useAppData } from "../AppDataContext";
import "./AppShell.css";

interface Props {
  onAddClick: () => void;
}

export function AppShell({ onAddClick }: Props) {
  const { profiles, currentProfile, switchProfile, accounts, loading } = useAppData();
  const [sidebarOpen, setSidebarOpen] = useState(false);

  return (
    <div className="appshell">
      <div
        className={`appshell-backdrop${sidebarOpen ? " appshell-backdrop-visible" : ""}`}
        onClick={() => setSidebarOpen(false)}
      />
      <div className={`appshell-sidebar-wrap${sidebarOpen ? " sidebar-open" : ""}`}>
        <Sidebar
          onAddClick={() => { onAddClick(); setSidebarOpen(false); }}
          profiles={profiles}
          currentProfile={currentProfile}
          onProfileSwitch={(id) => { switchProfile(id); setSidebarOpen(false); }}
          accountsCount={accounts.length}
        />
      </div>
      <div className="appshell-main">
        <Topbar onBurgerClick={() => setSidebarOpen(true)} loading={loading} sidebarOpen={sidebarOpen} />
        <main className="appshell-content">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
