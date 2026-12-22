import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "../../invoke-adapter";
import { useAppData } from "../../AppDataContext";
import { useScope } from "../../ScopeContext";
import { isTauri } from "../../platform";
import { getPeer } from "../../utils/peer";
import { useOffline } from "../../utils/offline";
import { getApiBase } from "../../web-api";
import { fmtDate } from "../../utils/format";
import type { ImportRecord, ShareLink } from "../../types";
import { Button, Card, CardHeader, Field, Tabs } from "../ui";
import { clientConfigs, mcpUrl, type ClientConfig } from "./agentConfig";
import { parseTarget, shareTargets, sortShares, targetLabel } from "./shareModel";
import "./settings-panels.css";

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

function serverBase(): string {
  return (isTauri ? getPeer()?.url : null) ?? window.location.origin;
}

const STEPS = [
  "Glisse le relevé dans la conversation.",
  "Écris « Importe ce relevé dans Scrat ».",
  "Lis le résumé, réponds « go ».",
];
const LOCAL_MODEL = [
  "Le texte du PDF plutôt qu'une image.",
  "Réflexion désactivée.",
  "Gemma 4 12B au moins.",
];

/**
 * Réglages › Agent IA : brancher son agent sur le point d'entrée MCP de Scrat,
 * savoir s'en servir, voir et annuler les derniers imports. Le jeton complet
 * n'est visible qu'à sa création, comme un lien de partage.
 */
export function AgentSettings() {
  const { profiles = [], households = [], accounts = [], currentProfile, reload } = useAppData();
  const { members } = useScope();
  const offline = useOffline();
  const targets = shareTargets(profiles, households);
  const [tokens, setTokens] = useState<ShareLink[] | null>(null);
  const [fresh, setFresh] = useState<ShareLink | null>(null);
  const [target, setTarget] = useState("");
  const [client, setClient] = useState<ClientConfig["id"]>("claude-code");
  const [copied, setCopied] = useState<string | null>(null);
  const [imports, setImports] = useState<(ImportRecord & { profileId: string })[] | null>(null);
  const [importsError, setImportsError] = useState<string | null>(null);
  const [revoking, setRevoking] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const locked = busy || offline;

  const loadTokens = useCallback(async () => {
    try {
      const res = await invoke<unknown>("list_shares");
      setTokens(Array.isArray(res) ? (res as ShareLink[]).filter((s) => s.kind === "agent") : []);
    } catch (e) {
      setError(errorText(e));
    }
  }, []);
  // Profiles of the current view: each member of a household view, else the open profile.
  const viewIds = members.length > 0 ? members.map((m) => m.id) : currentProfile ? [currentProfile] : [];
  const viewKey = viewIds.join("|");
  const importsSeq = useRef(0);
  const loadImports = useCallback(async () => {
    const seq = ++importsSeq.current;
    setImportsError(null);
    const ids = viewKey ? viewKey.split("|") : [];
    const results = await Promise.allSettled(ids.map(async (profileId) => {
      const res = await invoke<unknown>("list_imports", { profileId });
      return (Array.isArray(res) ? (res as ImportRecord[]) : []).map((r) => ({ ...r, profileId }));
    }));
    if (seq !== importsSeq.current) return; // a newer load superseded this one
    const loaded = results.flatMap((r) => (r.status === "fulfilled" ? r.value : []));
    setImports(loaded.sort((a, b) => b.created_at.localeCompare(a.created_at)));
    const failed = results.find((r): r is PromiseRejectedResult => r.status === "rejected");
    if (failed) setImportsError(errorText(failed.reason));
  }, [viewKey]);
  useEffect(() => { void loadTokens(); void loadImports(); }, [loadTokens, loadImports]);

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const chosen = target || (currentProfile ? `p:${currentProfile}` : targets[0]?.value) || "";
  const create = () => run(async () => {
    const created = await invoke<ShareLink>("create_share", {
      label: "Agent IA",
      ...parseTarget(chosen),
      expiresAt: null,
      kind: "agent",
    });
    setFresh(created ?? null);
    await loadTokens();
  });
  const revoke = (id: string) => run(async () => {
    await invoke("revoke_share", { id });
    setRevoking(null);
    setFresh((f) => (f?.id === id ? null : f));
    await loadTokens();
  });
  const undo = async (r: { id: string; profileId: string }) => {
    setBusy(true);
    setImportsError(null);
    try {
      await invoke("undo_import", { id: r.id, profileId: r.profileId });
      await loadImports();
      await reload();
    } catch (e) {
      setImportsError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const copy = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(key);
    } catch {
      setCopied(null);
    }
  };

  const list = tokens ? sortShares(tokens) : [];
  const url = mcpUrl(getApiBase(), serverBase());
  const configs = fresh ? clientConfigs(url, fresh.token) : [];
  const active = configs.find((c) => c.id === client) ?? configs[0];
  const profileName = (id: string) => profiles.find((p) => p.id === id)?.name ?? id;
  const accountName = (id: string) => accounts.find((a) => a.id === id)?.label ?? id;

  return (
    <>
      <Card aria-labelledby="agent-connect-title">
        <CardHeader title={<span id="agent-connect-title">Agent IA · Brancher</span>} />
        {list.length === 0 && !fresh && (
          <form className="set-panel" onSubmit={(e) => { e.preventDefault(); if (!locked) void create(); }}>
            <Field label="Accès" htmlFor="agent-target">
              <select id="agent-target" className="ui-input" value={chosen} onChange={(e) => setTarget(e.target.value)}>
                {targets.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
              </select>
            </Field>
            <span className="set-actions">
              <Button type="submit" variant="primary" disabled={locked || targets.length === 0}>Créer le jeton</Button>
            </span>
          </form>
        )}
        {list.length > 0 && (
          <ul className="profiles-list">
            {list.map((s) => (
              <li key={s.id} className="profiles-row" data-testid={`agent-token-${s.id}`}>
                <div className="profiles-line">
                  <span className="share-main">
                    <span className="share-label">{targetLabel(s, profiles, households)}</span>
                    <span className="share-meta">créé le {fmtDate(s.created_at, "numerique")}</span>
                  </span>
                  <span className="profiles-actions">
                    <Button
                      variant="ghost" className="profiles-danger" disabled={locked}
                      onClick={() => setRevoking(revoking === s.id ? null : s.id)}
                    >
                      Révoquer
                    </Button>
                  </span>
                </div>
                {revoking === s.id && (
                  <div className="set-panel set-panel--danger">
                    <span className="set-actions">
                      <Button variant="danger" disabled={locked} onClick={() => void revoke(s.id)}>Révoquer maintenant</Button>
                      <Button variant="ghost" onClick={() => setRevoking(null)}>Annuler</Button>
                    </span>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
        {list.length > 0 && !fresh && (
          <p className="set-note">{list.length === 1 ? "Révoque-le" : "Révoque-les"} pour en créer un nouveau.</p>
        )}
        {fresh && active && (
          <div className="set-panel">
            <Tabs
              className="agent-tabs"
              label="Client"
              value={active.id}
              onChange={setClient}
              items={configs.map((c) => ({ value: c.id, label: c.label }))}
            />
            {active.where && <p className="set-note">{active.where}</p>}
            <pre className="set-mono agent-snippet" data-testid="agent-snippet">{active.snippet}</pre>
            <span className="set-actions">
              <Button variant="secondary" onClick={() => void copy(active.id, active.snippet)}>
                {copied === active.id ? "Copié" : "Copier"}
              </Button>
            </span>
            {active.extra && (
              <>
                <p className="set-note">{active.extra.where}</p>
                <pre className="set-mono agent-snippet" data-testid="agent-snippet-extra">{active.extra.snippet}</pre>
                <span className="set-actions">
                  <Button variant="secondary" onClick={() => void copy(`${active.id}-extra`, active.extra!.snippet)}>
                    {copied === `${active.id}-extra` ? "Copié" : "Copier"}
                  </Button>
                </span>
              </>
            )}
          </div>
        )}
        <p className="set-note">Ordinateur sur Tailscale. claude.ai, ChatGPT web et mobile : pas encore.</p>
        {offline && <p className="set-note">Hors ligne : le jeton ne peut pas être modifié pour l'instant.</p>}
        {error && <p className="set-error" role="alert">{error}</p>}
      </Card>

      <Card aria-labelledby="agent-use-title">
        <CardHeader title={<span id="agent-use-title">Agent IA · Utiliser</span>} />
        <ol className="agent-steps">{STEPS.map((s) => <li key={s}>{s}</li>)}</ol>
      </Card>

      <Card aria-labelledby="agent-local-title">
        <CardHeader title={<span id="agent-local-title">Agent IA · Modèle local</span>} />
        <ul className="agent-steps">{LOCAL_MODEL.map((s) => <li key={s}>{s}</li>)}</ul>
      </Card>

      <Card aria-labelledby="agent-imports-title">
        <CardHeader title={<span id="agent-imports-title">Agent IA · Derniers imports</span>} />
        {imports && imports.length === 0 && <p className="set-note">Aucun import.</p>}
        {imports && imports.length > 0 && (
          <ul className="profiles-list">
            {imports.map((r) => {
              const n = r.added.length + r.corrected.length;
              return (
                <li
                  key={r.id} data-testid={`import-row-${r.id}`}
                  className={r.undone_at ? "profiles-row is-undone" : "profiles-row"}
                >
                  <div className="profiles-line">
                    <span className="share-main">
                      <span className="share-label">{fmtDate(r.created_at, "numerique")} · {accountName(r.account_id)}</span>
                      <span className="share-meta">{members.length > 1 ? `${profileName(r.profileId)} · ` : ""}{r.source} · {n} opération{n > 1 ? "s" : ""}</span>
                    </span>
                    {!r.undone_at && (
                      <span className="profiles-actions">
                        <Button variant="ghost" disabled={locked} onClick={() => void undo(r)}>Annuler</Button>
                      </span>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        {importsError && <p className="set-error" role="alert">{importsError}</p>}
      </Card>
    </>
  );
}
