#!/usr/bin/env python3
"""Répétition de non-régression d'un binaire scrat-server sur une copie de la prod.

Lance tour à tour deux binaires sur des copies identiques extraites d'une
tarball du dossier de données, joue les mêmes lectures (profils, tableau de
bord de chaque profil, export…) puis la même série d'écritures (saisie,
ligne, relevé de bien, suppressions, renommage, partage, profil créé puis
supprimé, restauration), enregistre réponses et fichiers, puis compare.

    python3 -I deploy/parity-rehearsal.py run <nom> <binaire> <port> \
        --tarball scrat-prod.tgz --price-cache price_history.json --workdir DIR
    python3 -I deploy/parity-rehearsal.py compare <nom A> <nom B> --tarball … --workdir DIR

Ne touche jamais au vrai dossier de données : tout se passe sous --workdir.
Réseau : le serveur est lancé avec HTTPS_PROXY/HTTP_PROXY/ALL_PROXY vers un
port fermé (127.0.0.1:9) — aucun cours en direct ni historique téléchargé,
donc les deux côtés calculent sur les mêmes entrées.

Comparaison : statut, en-têtes utiles et corps de chaque réponse, puis chaque
fichier du dossier de données. Les objets JSON sont comparés clés triées (un
HashMap Rust s'écrit dans un ordre aléatoire à chaque processus) avec les
littéraux numériques tels qu'écrits ; seules sont neutralisées les valeurs
produites pendant la répétition par l'horloge (Utc::now, horodatages des
dossiers de corbeille et de sauvegarde) ou le hasard (Uuid::new_v4), absentes
de la copie. Seule tolérance numérique (≤ 1e-12 relatif) : allocation.total et ses pct,
et net_worth.latent_exit_tax — sommes sur les valeurs d'un HashMap, dont le
dernier chiffre varie d'un processus à l'autre (base contre base aussi).
"""

import json
import os
import re
import shutil
import signal
import subprocess
import sys
import tarfile
import time
import urllib.error
import urllib.request

TARBALL = PRICECACHE = ROOT = None  # fixés par main()
TODAY = time.strftime("%Y-%m-%d")

OPENER = urllib.request.build_opener(urllib.request.ProxyHandler({}))


def http(port, token, method, path, body=None, timeout=300):
    url = f"http://127.0.0.1:{port}{path}"
    data = None if body is None else (body if isinstance(body, bytes) else json.dumps(body).encode())
    req = urllib.request.Request(url, data=data, method=method)
    if token:
        req.add_header("Authorization", f"Bearer {token}")
    if data is not None:
        req.add_header("Content-Type", "application/json")
    try:
        with OPENER.open(req, timeout=timeout) as resp:
            return resp.status, dict(resp.headers), resp.read()
    except urllib.error.HTTPError as e:
        return e.code, dict(e.headers), e.read()


def run(name, binary, port):
    run_dir = f"{ROOT}/run-{name}"
    shutil.rmtree(run_dir, ignore_errors=True)
    os.makedirs(f"{run_dir}/data")
    os.makedirs(f"{run_dir}/cache")
    os.makedirs(f"{run_dir}/out")
    with tarfile.open(TARBALL) as tar:
        tar.extractall(f"{run_dir}/data", filter="tar")
    shutil.copy2(PRICECACHE, f"{run_dir}/cache/price_history.json")
    data_dir = f"{run_dir}/data/scrat"

    dead_proxy = "http://127.0.0.1:9"
    env = {
        "PATH": "/usr/bin:/bin",
        "HOME": run_dir,
        "TZ": "Europe/Paris",
        "SCRAT_DATA_DIR": data_dir,
        "SCRAT_CACHE_DIR": f"{run_dir}/cache",
        "SCRAT_BIND": "127.0.0.1",
        "SCRAT_PORT": str(port),
        "HTTPS_PROXY": dead_proxy, "HTTP_PROXY": dead_proxy, "ALL_PROXY": dead_proxy,
        "https_proxy": dead_proxy, "http_proxy": dead_proxy, "all_proxy": dead_proxy,
    }
    log = open(f"{run_dir}/server.log", "wb")
    proc = subprocess.Popen([binary], env=env, cwd=run_dir, stdout=log, stderr=subprocess.STDOUT)
    try:
        for _ in range(300):
            try:
                st, _, _ = http(port, None, "GET", "/healthz", timeout=2)
                if st == 200:
                    break
            except Exception:
                pass
            time.sleep(0.1)
        else:
            raise SystemExit(f"{name}: /healthz ne répond pas")
        token = json.load(open(f"{data_dir}/config.json"))["web_token"]
        steps = []

        def call(label, method, path, body=None):
            t0 = time.time()
            st, headers, raw = http(port, token, method, path, body)
            keep = {k.lower(): v for k, v in headers.items() if k.lower() in ("content-type", "content-disposition")}
            steps.append({"label": label, "method": method, "path": path, "body": body if not isinstance(body, bytes) else "<bytes>",
                          "status": st, "headers": keep, "response": raw.decode("utf-8"), "seconds": round(time.time() - t0, 2)})
            print(f"[{name}] {label:32s} {method:6s} {path:45s} → {st} ({time.time() - t0:.1f}s)", flush=True)
            try:
                return json.loads(raw)
            except Exception:
                return None

        # --- Lectures --------------------------------------------------------
        profiles = ["eva", "regis", "bianca"]
        call("healthz", "GET", "/healthz")
        call("whoami", "GET", "/api/whoami")
        call("profiles", "GET", "/api/profiles")
        before = {p: call(f"all {p}", "GET", f"/api/all/{p}") for p in profiles}
        for p in profiles:
            for route in ["accounts", "projection", "snapshots", "properties", "net-worth", "badges", "ultimate-target", "currency"]:
                call(f"{route} {p}", "GET", f"/api/{route}/{p}")
        hh = before["eva"]["households"][0]
        call("simulate-per", "GET", f"/api/simulate-per/eva?household_id={hh['id']}&extra=1000")
        call("shares (vide)", "GET", "/api/shares")
        call("quotes", "GET", "/api/quotes")
        export1 = call("export 1", "GET", "/api/export")
        export1_raw = steps[-1]["response"].encode("utf-8")

        # --- Écritures (identiques des deux côtés) ---------------------------
        regis, eva, bianca = before["regis"], before["eva"], before["bianca"]
        cash_r = next(a for a in regis["accounts"] if a["envelope_type"] == "livret_a")
        last_r = sorted([e for e in regis["entries"] if e["account_id"] == cash_r["id"]], key=lambda e: e["date"])[-1]
        inv_r = next(a for a in regis["accounts"] if a["envelope_type"] == "pea")
        prop_e = eva["properties"][0]
        entry_b = bianca["entries"][-1]
        acc_e = eva["accounts"][0]
        dup_e = next(e for e in eva["entries"] if e["account_id"] == acc_e["id"])

        e1 = call("add entry regis", "POST", "/api/entry/regis", {
            "account_id": cash_r["id"], "date": TODAY, "contribution": 150.0,
            "balance": round(last_r["balance"] + 150.0, 2), "deductible": False})
        p1 = call("add position regis", "POST", "/api/position/regis", {
            "account_id": inv_r["id"], "ticker": "ZZTEST.PA", "label": "Ligne test", "shares": 3.0, "avg_cost": 10.0})
        call("update position regis", "PUT", f"/api/position/regis/{p1['id']}", {"shares": 5.0, "avg_cost": 11.5})
        call("add property update eva", "POST", "/api/property-update/eva", {
            "property_id": prop_e["id"], "date": TODAY, "estimated_value": 123456.0, "crd": 65432.1})
        call("delete entry bianca (réelle)", "DELETE", f"/api/entry/bianca/{entry_b['id']}")
        call("delete entry regis (créée)", "DELETE", f"/api/entry/regis/{e1['id']}")
        call("delete position regis", "DELETE", f"/api/position/regis/{p1['id']}")
        call("rename bianca", "PUT", "/api/profiles/bianca", {"name": "Bianca (test)"})
        call("account target eva", "POST", "/api/account-target/eva", {"account_id": acc_e["id"], "target": 4242.0})
        call("account target inconnu", "POST", "/api/account-target/eva", {"account_id": "inconnu", "target": 1.0})
        call("delete entry inconnue", "DELETE", "/api/entry/eva/inconnue")
        call("batch eva (1 doublon)", "POST", "/api/entries/eva", {"entries": [
            {"account_id": dup_e["account_id"], "date": dup_e["date"], "contribution": dup_e["contribution"], "balance": dup_e["balance"]},
            {"account_id": acc_e["id"], "date": TODAY, "contribution": 0.0, "balance": 777.77}]})
        call("upsert foyer", "POST", "/api/household", {"household": hh})
        s1 = call("add share eva", "POST", "/api/shares", {"label": "Test", "profile_id": "eva"})
        call("list shares", "GET", "/api/shares")
        call("delete share", "DELETE", f"/api/shares/{s1['id']}")
        call("add profile zztest", "POST", "/api/profiles", {"id": "zztest", "name": "Profil test", "color": "#123456"})
        call("dup profile eva", "POST", "/api/profiles", {"id": "eva", "name": "Eva bis", "color": "#000"})
        call("add account zztest", "POST", "/api/account/zztest", {
            "label": "Livret test", "envelope_type": "livret_a", "initial_balance": 10.0, "target": 0.0,
            "opening_date": None, "total_deposits": None})
        call("delete profile zztest", "DELETE", "/api/profiles/zztest")
        call("entry compte inconnu", "POST", "/api/entry/regis", {
            "account_id": "inconnu", "date": TODAY, "contribution": 1.0, "balance": 1.0})
        call("rename inconnu", "PUT", "/api/profiles/zzz", {"name": "Z"})
        call("traversal", "GET", "/api/accounts/..%2F..%2Fescaped")
        call("profil inconnu", "GET", "/api/all/zzz")

        call("profiles après", "GET", "/api/profiles")
        for p in profiles:
            call(f"all {p} après", "GET", f"/api/all/{p}")
        call("export 2", "GET", "/api/export")

        # --- Restauration de l'export initial ---------------------------------
        call("import export 1", "POST", "/api/import", export1_raw)
        call("profiles après import", "GET", "/api/profiles")
        for p in profiles:
            call(f"all {p} après import", "GET", f"/api/all/{p}")
        json.dump(steps, open(f"{run_dir}/out/steps.json", "w"), ensure_ascii=False, indent=1)
    finally:
        proc.send_signal(signal.SIGTERM)
        try:
            proc.wait(timeout=10)
        except subprocess.TimeoutExpired:
            proc.kill()
        log.close()
    print(f"[{name}] terminé : {run_dir}")


# ---------------------------------------------------------------------------
# Comparaison
# ---------------------------------------------------------------------------

UUID_RE = re.compile(r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|(?<![0-9a-f])[0-9a-f]{32}(?![0-9a-f])")
TS_RE = re.compile(r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})")
STAMP_RE = re.compile(r"\d{4}-\d{2}-\d{2}_\d{6}")


def original_corpus():
    text = []
    with tarfile.open(TARBALL) as tar:
        for m in tar.getmembers():
            if m.isfile():
                text.append(tar.extractfile(m).read().decode("utf-8", "replace"))
    return "\n".join(text)


class Lit(str):
    """Littéral numérique gardé tel qu'écrit (aucune conversion en flottant)."""


class Obj(list):
    """Objet JSON en paires ordonnées (l'ordre des clés reste observable)."""


def parse(text):
    return json.loads(text, object_pairs_hook=Obj, parse_float=Lit, parse_int=Lit,
                      parse_constant=lambda c: Lit(c))


def emit(v, pretty, sort_keys, indent=0):
    """Réécrit comme serde_json (to_string / to_string_pretty)."""
    pad, pad1 = "  " * indent, "  " * (indent + 1)
    if isinstance(v, Obj):
        items = sorted(v, key=lambda kv: kv[0]) if sort_keys else list(v)
        if not items:
            return "{}"
        if pretty:
            inner = ",\n".join(f"{pad1}{json.dumps(k, ensure_ascii=False)}: {emit(x, True, sort_keys, indent + 1)}" for k, x in items)
            return "{\n" + inner + "\n" + pad + "}"
        return "{" + ",".join(f"{json.dumps(k, ensure_ascii=False)}:{emit(x, False, sort_keys)}" for k, x in items) + "}"
    if isinstance(v, list):
        if not v:
            return "[]"
        if pretty:
            return "[\n" + ",\n".join(pad1 + emit(x, True, sort_keys, indent + 1) for x in v) + "\n" + pad + "]"
        return "[" + ",".join(emit(x, False, sort_keys) for x in v) + "]"
    if isinstance(v, Lit):
        return str(v)
    if v is None:
        return "null"
    if v is True:
        return "true"
    if v is False:
        return "false"
    return json.dumps(v, ensure_ascii=False)


class Neutralizer:
    """Remplace, dans l'ordre d'apparition, les valeurs produites pendant la
    répétition par l'horloge (Utc::now) ou le hasard (Uuid::new_v4) : absentes
    de la copie de prod. Tout le reste est comparé tel quel."""

    def __init__(self, corpus):
        self.corpus = corpus

    def __call__(self, text):
        seen, counts = {}, {"uuid": 0, "ts": 0, "stamp": 0}

        def sub(kind):
            def f(m):
                s = m.group(0)
                if kind != "stamp" and s in self.corpus:
                    return s
                if s not in seen:
                    seen[s] = f"<{kind}#{len([k for k in seen.values() if k.startswith('<' + kind)])}>"
                counts[kind] += 1
                return seen[s]
            return f

        text = UUID_RE.sub(sub("uuid"), text)
        text = TS_RE.sub(sub("ts"), text)
        text = STAMP_RE.sub(sub("stamp"), text)
        return text, counts


def canonical(text, neutralize, pretty):
    """(forme canonique, réécriture fidèle ?, neutralisations) : clés d'objets
    triées (l'ordre d'un HashMap Rust est aléatoire par processus), littéraux
    numériques et chaînes inchangés, valeurs générées neutralisées."""
    tree = parse(text)
    faithful = emit(tree, pretty, False) == text
    canon = emit(tree, pretty, True)
    canon, counts = neutralize(canon)
    return canon, faithful, counts


def key_order_diffs(a, b, path="$"):
    """Chemins des objets dont l'ordre des clés diffère (mêmes clés)."""
    out = []
    if isinstance(a, Obj) and isinstance(b, Obj):
        ka, kb = [k for k, _ in a], [k for k, _ in b]
        if ka != kb and sorted(ka) == sorted(kb):
            out.append(path)
        da, db = dict(a), dict(b)
        for k in da:
            if k in db:
                out.extend(key_order_diffs(da[k], db[k], f"{path}.{k}"))
    elif isinstance(a, list) and isinstance(b, list) and len(a) == len(b):
        for i, (x, y) in enumerate(zip(a, b)):
            out.extend(key_order_diffs(x, y, f"{path}[{i}]"))
    return out


def leaf_diffs(a, b, path="$"):
    """(chemin, a, b) des feuilles différentes (objets comparés par clé)."""
    if isinstance(a, dict) and isinstance(b, dict):
        out = []
        for k in sorted(set(a) | set(b)):
            out.extend(leaf_diffs(a.get(k), b.get(k), f"{path}.{k}"))
        return out
    if isinstance(a, list) and isinstance(b, list) and len(a) == len(b):
        out = []
        for i, (x, y) in enumerate(zip(a, b)):
            out.extend(leaf_diffs(x, y, f"{path}[{i}]"))
        return out
    return [] if a == b and type(a) is type(b) else [(path, a, b)]


def generalize(path):
    return re.sub(r"\[\d+\]", "[*]", re.sub(r"\.(?:[0-9a-f-]{8,}|[A-Za-z0-9_.-]+=X|\d{4}-\d{2}[^.]*)", ".<clé>", path))


def files_of(root):
    out = {}
    for dirpath, _, names in os.walk(root):
        for n in names:
            p = os.path.join(dirpath, n)
            out[os.path.relpath(p, root)] = open(p, "rb").read()
    return out


def compare(a, b):
    neutral = Neutralizer(original_corpus())
    ra, rb = f"{ROOT}/run-{a}", f"{ROOT}/run-{b}"
    report = {"pair": [a, b], "responses": [], "files": [], "summary": {}}
    errors = []

    # Réponses HTTP
    sa = json.load(open(f"{ra}/out/steps.json"))
    sb = json.load(open(f"{rb}/out/steps.json"))
    assert [s["label"] for s in sa] == [s["label"] for s in sb], "séries différentes"
    raw_equal = 0
    order_paths = set()
    neutralized_total = {"uuid": 0, "ts": 0, "stamp": 0}
    for x, y in zip(sa, sb):
        entry = {"label": x["label"], "status": [x["status"], y["status"]]}
        if x["status"] != y["status"]:
            errors.append(f"statut {x['label']} : {x['status']} ≠ {y['status']}")
        hx = dict(x["headers"]); hy = dict(y["headers"])
        if hx != hy:
            errors.append(f"en-têtes {x['label']} : {hx} ≠ {hy}")
        if x["response"] == y["response"]:
            raw_equal += 1
            entry["raw_equal"] = True
        pretty = x["label"].startswith("export")
        try:
            ca, fa, na = canonical(x["response"], neutral, pretty)
            cb, fb, nb = canonical(y["response"], neutral, pretty)
            entry.update({"faithful": [fa, fb], "neutralized": na, "bytes": [len(x["response"]), len(y["response"])]})
            for k in neutralized_total:
                neutralized_total[k] += na[k]
            if ca != cb:
                # Seule tolérance : deux sommes flottantes sur les valeurs d'un
                # HashMap — allocation.total (allocation.rs, by_class.values()
                # .sum(), et les pct qui en dérivent) et net_worth.latent_exit_tax
                # (exit_tax.rs, exit_tax_by_account(..).values().sum()). L'ordre
                # d'addition, donc le dernier chiffre, change d'un processus à
                # l'autre : constaté aussi base contre base.
                diffs = leaf_diffs(json.loads(neutral(x["response"])[0]), json.loads(neutral(y["response"])[0]))
                alloc = re.compile(r"^\$\.(allocation\.(total|slices\[\d+\]\.pct|unclassified\[\d+\]\.pct)|net_worth\.latent_exit_tax)$")
                rel = max((abs(u - v) / max(abs(u), abs(v), 1e-300) for _, u, v in diffs
                           if isinstance(u, float) and isinstance(v, float)), default=0.0)
                if diffs and all(alloc.match(p) for p, _, _ in diffs) and rel <= 1e-12:
                    entry["equal"] = "modulo l'ordre de sommation d'un HashMap"
                    entry["float_order_paths"] = [p for p, _, _ in diffs]
                    entry["max_relative_diff"] = rel
                    report.setdefault("float_order_only", []).append(x["label"])
                else:
                    errors.append(f"réponse {x['label']} différente : {diffs[:5]}")
                    entry["equal"] = False
            else:
                entry["equal"] = True
            for p in key_order_diffs(parse(x["response"]), parse(y["response"])):
                order_paths.add(generalize(p))
        except json.JSONDecodeError:
            entry["equal"] = neutral(x["response"])[0] == neutral(y["response"])[0]
            if not entry["equal"]:
                errors.append(f"réponse texte {x['label']} différente")
        report["responses"].append(entry)

    # Fichiers du dossier de données
    fa_, fb_ = files_of(f"{ra}/data/scrat"), files_of(f"{rb}/data/scrat")
    na_ = {neutral(k)[0]: v for k, v in fa_.items()}
    nb_ = {neutral(k)[0]: v for k, v in fb_.items()}
    if sorted(na_) != sorted(nb_):
        errors.append(f"arborescences différentes : {sorted(set(na_) ^ set(nb_))}")
    file_raw_equal = 0
    for path in sorted(set(na_) & set(nb_)):
        va, vb = na_[path], nb_[path]
        entry = {"path": path, "bytes": [len(va), len(vb)]}
        if va == vb:
            file_raw_equal += 1
            entry["raw_equal"] = True
            entry["equal"] = True
        else:
            try:
                ta, tb = va.decode("utf-8"), vb.decode("utf-8")
                ca, faith_a, nca = canonical(ta, neutral, True)
                cb, faith_b, ncb = canonical(tb, neutral, True)
                entry.update({"faithful": [faith_a, faith_b], "neutralized": nca})
                entry["equal"] = ca == cb and len(va) == len(vb)
                for p in key_order_diffs(parse(ta), parse(tb)):
                    order_paths.add(f"{path} :: {generalize(p)}")
            except (UnicodeDecodeError, json.JSONDecodeError):
                entry["equal"] = False
            if not entry["equal"]:
                errors.append(f"fichier {path} différent")
        report["files"].append(entry)

    report["summary"] = {
        "responses": len(sa), "responses_raw_equal": raw_equal,
        "files": len(na_), "files_raw_equal": file_raw_equal,
        "neutralized_in_responses": neutralized_total,
        "key_order_only_paths": sorted(order_paths),
        "float_order_only_responses": report.get("float_order_only", []),
        "files_canonical_equal_same_size": sum(1 for f in report["files"] if f["equal"] is True),
        "errors": errors,
    }
    out = f"{ROOT}/compare-{a}-vs-{b}.json"
    json.dump(report, open(out, "w"), ensure_ascii=False, indent=1)
    print(json.dumps(report["summary"], ensure_ascii=False, indent=1))
    print(f"→ {out}")
    return 1 if errors else 0


def main():
    import argparse
    global TARBALL, PRICECACHE, ROOT
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[1])
    ap.add_argument("action", choices=["run", "compare"])
    ap.add_argument("args", nargs="+")
    ap.add_argument("--tarball", required=True, help="tarball du dossier de données (racine scrat/)")
    ap.add_argument("--price-cache", help="price_history.json à copier comme cache des cours")
    ap.add_argument("--workdir", required=True, help="dossier de travail (copies, sorties)")
    opts = ap.parse_args()
    TARBALL, PRICECACHE, ROOT = opts.tarball, opts.price_cache, opts.workdir
    os.makedirs(ROOT, exist_ok=True)
    if opts.action == "run":
        name, binary, port = opts.args
        if not PRICECACHE:
            ap.error("--price-cache est requis pour run")
        run(name, os.path.abspath(binary), int(port))
    else:
        a, b = opts.args
        sys.exit(compare(a, b))


if __name__ == "__main__":
    main()
