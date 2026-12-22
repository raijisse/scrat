import { useCallback, useEffect, useState } from "react";
import { invoke } from "../../invoke-adapter";
import { useAppData } from "../../AppDataContext";
import { isTauri } from "../../platform";
import { getPeer } from "../../utils/peer";
import { useOffline } from "../../utils/offline";
import type { ShareLink } from "../../types";
import { Button, Card, CardHeader, Chip, Field } from "../ui";
import {
  EXPIRY_CHOICES, expiryIso, expiryLabel, isExpired, isLegacy, parseTarget, shareTargets, shareUrl, sortShares, targetLabel,
  type ExpiryChoice,
} from "./shareModel";
import "./settings-panels.css";

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Adresse du serveur que le lien ouvrira : l'app pointe vers son serveur,
 *  le navigateur EST le serveur. */
function serverBase(): string {
  return (isTauri ? getPeer()?.url : null) ?? window.location.origin;
}

/**
 * Réglages › Partage : des liens en lecture seule, chacun limité à un profil
 * ou à un foyer. Créer (expiration au choix), copier, révoquer. Un lien
 * d'avant le périmètre ouvre tous les profils : signalé, à recréer.
 */
export function ShareSettings() {
  const { profiles = [], households = [] } = useAppData();
  const offline = useOffline();
  const targets = shareTargets(profiles, households);
  const [shares, setShares] = useState<ShareLink[] | null>(null);
  const [creating, setCreating] = useState(false);
  const [label, setLabel] = useState("");
  const [target, setTarget] = useState("");
  const [expiry, setExpiry] = useState<ExpiryChoice>("never");
  const [revoking, setRevoking] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [shown, setShown] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const locked = busy || offline;

  const load = useCallback(async () => {
    try {
      const res = await invoke<unknown>("list_shares");
      setShares(Array.isArray(res) ? (res as ShareLink[]).filter((s) => (s.kind ?? "read") === "read") : []);
    } catch (e) {
      setError(errorText(e));
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const copy = async (s: ShareLink) => {
    const url = shareUrl(serverBase(), s.token);
    try {
      await navigator.clipboard.writeText(url);
      setCopied(s.id);
      setShown(null);
    } catch {
      // presse-papiers indisponible : le lien s'affiche, à sélectionner
      setShown(s.id);
    }
  };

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

  const create = () => run(async () => {
    const chosen = target || targets[0]?.value || "";
    const created = await invoke<ShareLink>("create_share", {
      label: label.trim(),
      ...parseTarget(chosen),
      expiresAt: expiryIso(expiry),
    });
    setCreating(false);
    setLabel("");
    await load();
    if (created) await copy(created);
  });

  const revoke = (id: string) => run(async () => {
    await invoke("revoke_share", { id });
    setRevoking(null);
    await load();
  });

  const list = shares ? sortShares(shares) : [];

  return (
    <Card aria-labelledby="share-settings-title">
      <CardHeader
        title={<span id="share-settings-title">Partage</span>}
        sub="Liens en lecture seule."
        action={!creating && (
          <Button variant="secondary" icon="plus" disabled={locked || targets.length === 0} onClick={() => setCreating(true)}>
            Nouveau lien
          </Button>
        )}
      />

      {creating && (
        <form className="set-panel" onSubmit={(e) => { e.preventDefault(); if (label.trim()) void create(); }}>
          <Field label="Nom" htmlFor="share-label">
            <input
              id="share-label" className="ui-input" type="text" maxLength={60} placeholder="Parents, conseiller…"
              value={label} onChange={(e) => setLabel(e.target.value)} autoFocus
            />
          </Field>
          <Field label="Accès" htmlFor="share-target">
            <select id="share-target" className="ui-input" value={target || targets[0]?.value} onChange={(e) => setTarget(e.target.value)}>
              {targets.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
            </select>
          </Field>
          <Field label="Expire" htmlFor="share-expiry">
            <select id="share-expiry" className="ui-input" value={expiry} onChange={(e) => setExpiry(e.target.value as ExpiryChoice)}>
              {EXPIRY_CHOICES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
            </select>
          </Field>
          <span className="set-actions">
            <Button type="submit" variant="primary" disabled={locked || !label.trim()}>Créer et copier</Button>
            <Button variant="ghost" onClick={() => setCreating(false)}>Annuler</Button>
          </span>
        </form>
      )}

      {shares && list.length === 0 && !creating && <p className="set-note">Aucun lien.</p>}
      {list.length > 0 && (
        <ul className="profiles-list">
          {list.map((s) => {
            const expired = isExpired(s);
            return (
              <li key={s.id} className="profiles-row" data-testid={`share-row-${s.id}`}>
                <div className="profiles-line">
                  <span className="share-main">
                    <span className="share-label">{s.label}</span>
                    <span className="share-meta">
                      {isLegacy(s) ? expiryLabel(s) : `${targetLabel(s, profiles, households)} · ${expiryLabel(s)}`}
                    </span>
                    {isLegacy(s) && (
                      <Chip variant="warn" size="sm" icon="alert" className="share-legacy">
                        accès à tous les profils — à recréer
                      </Chip>
                    )}
                  </span>
                  <span className="profiles-actions">
                    {!expired && (
                      <Button variant="ghost" disabled={busy} onClick={() => void copy(s)}>
                        {copied === s.id ? "Copié" : "Copier le lien"}
                      </Button>
                    )}
                    <Button
                      variant="ghost" className="profiles-danger" disabled={locked}
                      onClick={() => setRevoking(revoking === s.id ? null : s.id)}
                    >
                      Révoquer
                    </Button>
                  </span>
                </div>
                {shown === s.id && <p className="set-mono share-url">{shareUrl(serverBase(), s.token)}</p>}
                {revoking === s.id && (
                  <div className="set-panel set-panel--danger">
                    <p>Le lien « {s.label} » cessera de marcher tout de suite.</p>
                    <span className="set-actions">
                      <Button variant="danger" disabled={locked} onClick={() => void revoke(s.id)}>Révoquer le lien</Button>
                      <Button variant="ghost" onClick={() => setRevoking(null)}>Annuler</Button>
                    </span>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {offline && <p className="set-note">Hors ligne : les liens ne peuvent pas être modifiés pour l'instant.</p>}
      {error && <p className="set-error" role="alert">{error}</p>}
    </Card>
  );
}
