#!/usr/bin/env python3
"""Instantané de l'API d'une instance Scrat, et comparaison de deux instantanés.

Sert au contrôle de la bascule JSON → SQLite (docs/runbook-bascule-sqlite.md)
et à sa répétition (deploy/sqlite-rehearsal.sh). Python 3 seul, sans dépendance.

    export SCRAT_TOKEN=…   # code d'accès (scrat-server --print-login-url)
    python3 -I deploy/api-snapshot.py snapshot avant.json [--url http://127.0.0.1:3001]
    python3 -I deploy/api-snapshot.py compare avant.json apres.json
    python3 -I deploy/api-snapshot.py write-then-delete [--url …]   # répétition seulement
    python3 -I deploy/api-snapshot.py write [--url …]               # répétition seulement

snapshot : /healthz, /api/profiles, puis /api/all/<profil> de chaque profil.
compare  : réponses comparées clé par clé (l'ordre des clés d'un HashMap Rust
           n'a pas de sens), tableaux dans l'ordre, nombres exacts. Seules
           tolérances, ≤ 1e-12 en relatif : allocation.total, ses pct et
           net_worth.latent_exit_tax (sommes sur un HashMap : le dernier chiffre
           change d'un processus à l'autre). /healthz.storage est ignoré (il
           change par construction). Code 0 = identiques.
write-then-delete : une saisie à 0 € de versement puis sa suppression, une
           ligne puis sa suppression, sur le premier compte du premier profil —
           l'état doit revenir à l'identique.
write    : une saisie gardée (versement 0, même solde) sur ce même compte.

Cours en direct : deux instantanés pris à des minutes d'écart sur des titres
cotés diffèrent si le marché bouge. Bascule à faire marché fermé (soir,
week-end), ou se fier à `scrat-server --verify-storage --against-db`, qui
calcule les deux côtés sur les mêmes cours.
"""

import argparse
import json
import os
import re
import sys
import time
import urllib.error
import urllib.request

OPENER = urllib.request.build_opener(urllib.request.ProxyHandler({}))
TOLERATED = re.compile(r"^\$\.all\.[^.]+\.(allocation\.(total|slices\[\d+\]\.pct|unclassified\[\d+\]\.pct)|net_worth\.latent_exit_tax)$")
IGNORED = {"$.healthz.storage"}


def http(url, token, method, path, body=None):
    data = None if body is None else json.dumps(body).encode()
    req = urllib.request.Request(url.rstrip("/") + path, data=data, method=method)
    if token:
        req.add_header("Authorization", f"Bearer {token}")
    if data is not None:
        req.add_header("Content-Type", "application/json")
    try:
        with OPENER.open(req, timeout=300) as resp:
            return resp.status, resp.read()
    except urllib.error.HTTPError as e:
        return e.code, e.read()


def get_json(url, token, path):
    status, raw = http(url, token, "GET", path)
    if status != 200:
        raise SystemExit(f"GET {path} → {status} : {raw[:200]!r}")
    return json.loads(raw)


def token_from_env():
    token = os.environ.get("SCRAT_TOKEN", "").strip()
    if not token:
        raise SystemExit("SCRAT_TOKEN absent (scrat-server --print-login-url donne le lien et son token)")
    return token


def snapshot(out, url):
    token = token_from_env()
    shot = {"taken_at": time.strftime("%Y-%m-%dT%H:%M:%S%z"), "healthz": get_json(url, None, "/healthz")}
    shot["profiles"] = get_json(url, token, "/api/profiles")
    shot["all"] = {}
    for p in shot["profiles"]:
        t0 = time.time()
        shot["all"][p["id"]] = get_json(url, token, f"/api/all/{p['id']}")
        print(f"  /api/all/{p['id']} : {time.time() - t0:.1f} s", flush=True)
    with open(out, "w") as f:
        json.dump(shot, f, ensure_ascii=False, indent=1, sort_keys=True)
    print(f"{out} : stockage {shot['healthz'].get('storage', '?')}, {len(shot['profiles'])} profil(s)")


def diffs(a, b, path, out, tolerated):
    if isinstance(a, dict) and isinstance(b, dict):
        for k in sorted(set(a) | set(b)):
            diffs(a.get(k), b.get(k), f"{path}.{k}", out, tolerated)
    elif isinstance(a, list) and isinstance(b, list) and len(a) == len(b):
        for i, (x, y) in enumerate(zip(a, b)):
            diffs(x, y, f"{path}[{i}]", out, tolerated)
    elif path in IGNORED:
        return
    elif isinstance(a, float) and isinstance(b, float) and a != b and TOLERATED.match(path) \
            and abs(a - b) <= 1e-12 * max(abs(a), abs(b)):
        tolerated.append(path)
    elif a != b or type(a) is not type(b):
        if isinstance(a, list) and isinstance(b, list):
            out.append((path, f"{len(a)} élément(s)", f"{len(b)} élément(s)"))
        else:
            out.append((path, a, b))


def compare(left, right):
    a, b = json.load(open(left)), json.load(open(right))
    out, tolerated = [], []
    for key in ("healthz", "profiles", "all"):
        diffs(a.get(key), b.get(key), f"$.{key}", out, tolerated)
    print(f"{left} ({a['healthz'].get('storage')}) ↔ {right} ({b['healthz'].get('storage')})")
    for p in sorted(set(a.get("all", {})) | set(b.get("all", {}))):
        n = sum(1 for d in out if d[0].startswith(f"$.all.{p}."))
        print(f"  /api/all/{p} : {'identique' if n == 0 else f'{n} écart(s)'}")
    for path, x, y in out[:40]:
        print(f"  écart {path} : {json.dumps(x, ensure_ascii=False)[:100]} ≠ {json.dumps(y, ensure_ascii=False)[:100]}")
    if tolerated:
        paths = sorted({re.sub(r"\[\d+\]", "[*]", p) for p in tolerated})
        print(f"  ({len(tolerated)} nombre(s) égaux à 1e-12 près, sommes sur un HashMap : {', '.join(paths)})")
    print("Résultat : " + ("identiques" if not out else f"{len(out)} écart(s)"))
    return 0 if not out else 1


def write_keep(url):
    """Une saisie gardée (versement 0, même solde) : la base a alors une
    écriture que les JSON figés n'ont pas (répétition du retour arrière §7b)."""
    token = token_from_env()
    p = get_json(url, token, "/api/profiles")[0]["id"]
    data = get_json(url, token, f"/api/all/{p}")
    account = data["accounts"][0]
    entries = sorted((e for e in data["entries"] if e["account_id"] == account["id"]), key=lambda e: e["date"])
    balance = entries[-1]["balance"] if entries else account["initial_balance"]
    body = {"account_id": account["id"], "date": time.strftime("%Y-%m-%d"), "contribution": 0.0,
            "balance": balance, "deductible": False}
    status, raw = http(url, token, "POST", f"/api/entry/{p}", body)
    if status != 200:
        raise SystemExit(f"saisie : {status} {raw[:200]!r}")
    print(f"write sur {p}/{account['id']} : saisie {json.loads(raw)['id']} gardée")


def write_then_delete(url):
    token = token_from_env()
    profiles = get_json(url, token, "/api/profiles")
    p = profiles[0]["id"]
    data = get_json(url, token, f"/api/all/{p}")
    account = data["accounts"][0]
    entries = sorted((e for e in data["entries"] if e["account_id"] == account["id"]), key=lambda e: e["date"])
    balance = entries[-1]["balance"] if entries else account["initial_balance"]
    today = time.strftime("%Y-%m-%d")
    steps = []

    def call(label, method, path, body=None, expect=200):
        status, raw = http(url, token, method, path, body)
        steps.append(f"{label} → {status}")
        if status != expect:
            raise SystemExit(f"{label} : {status} {raw[:200]!r}")
        return json.loads(raw) if raw else None

    entry = call("saisie", "POST", f"/api/entry/{p}",
                 {"account_id": account["id"], "date": today, "contribution": 0.0, "balance": balance, "deductible": False})
    after = get_json(url, token, f"/api/all/{p}")
    if not any(e["id"] == entry["id"] for e in after["entries"]):
        raise SystemExit("saisie écrite mais absente de /api/all")
    if call("suppression saisie", "DELETE", f"/api/entry/{p}/{entry['id']}") is not True:
        raise SystemExit("suppression de la saisie sans effet")
    line = call("ligne", "POST", f"/api/position/{p}",
                {"account_id": account["id"], "ticker": "ZZREPET.PA", "label": "Répétition", "shares": 1.0, "avg_cost": 1.0})
    if call("suppression ligne", "DELETE", f"/api/position/{p}/{line['id']}") is not True:
        raise SystemExit("suppression de la ligne sans effet")
    print(f"write-then-delete sur {p}/{account['id']} : " + ", ".join(steps))


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("action", choices=["snapshot", "compare", "write-then-delete", "write"])
    ap.add_argument("files", nargs="*")
    ap.add_argument("--url", default="http://127.0.0.1:3001")
    o = ap.parse_args()
    if o.action == "snapshot":
        if len(o.files) != 1:
            ap.error("snapshot <sortie.json>")
        snapshot(o.files[0], o.url)
    elif o.action == "compare":
        if len(o.files) != 2:
            ap.error("compare <a.json> <b.json>")
        sys.exit(compare(*o.files))
    elif o.action == "write":
        write_keep(o.url)
    else:
        write_then_delete(o.url)


if __name__ == "__main__":
    main()
