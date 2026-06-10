# Woob Aggregation Spike Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans (recommended for this plan — it is INTERACTIVE: the user must enter Keychain passwords and approve 2FA on his phone between steps) or superpowers:subagent-driven-development. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Empirically validate that woob retrieves account lists + balances for the household's real banks (boursorama, bp, spirica, humanis), and produce a GO/NO-GO report for the Scrat aggregation sidecar.

**Architecture:** Phase 1 = woob CLI against each module with Keychain-backed credentials, observations recorded in a grid. Phase 2 (if ≥1 module OK) = a PEP 723 script using woob as a library, emitting per-backend JSON. Everything lives in `~/Documents/perso/woob-spike/`, outside the Scrat repo.

**Tech Stack:** woob 3.7 (uv tool, Python 3.12 pinned), macOS Keychain (`security`), uv PEP 723 script.

**Spec:** `docs/superpowers/specs/2026-06-11-woob-spike-design.md` (in the Scrat repo).

**TDD note:** Phase 1 tests live banking sites — no unit tests possible; the "test" is the observation grid. Phase 2's JSON shaping is a pure function tested via the script's `--selftest` flag (no live access needed).

**⚠️ ACTION RÉGIS markers:** steps the user must do himself (passwords, 2FA, balance plausibility checks). The executor STOPS and asks at each one.

---

### Task 1: Workspace + woob install

**Files:**
- Create: `~/Documents/perso/woob-spike/rapport.md` (skeleton)

- [ ] **Step 1: Install woob with pinned Python**

```bash
uv tool install --python 3.12 woob
woob --version
```

Expected: `woob v3.7` (or 3.x). If `uv tool install` fails on 3.12, retry with `--python 3.11`. Record the exact version in the rapport.

- [ ] **Step 2: Create the workspace and rapport skeleton**

```bash
mkdir -p ~/Documents/perso/woob-spike
```

Write `~/Documents/perso/woob-spike/rapport.md`:

```markdown
# Spike woob — rapport

**Date** : 2026-06-11 · **woob** : <version> · **Python** : 3.12 (uv tool)
**Spec** : scrat/docs/superpowers/specs/2026-06-11-woob-spike-design.md

## Grille de résultats

| Module | Statut | Nb comptes | Soldes plausibles | 2FA (type, fréquence) | Durée | Notes |
|---|---|---|---|---|---|---|
| boursorama | | | | | | |
| spirica | | | | | | |
| humanis | | | | | | |
| bp | | | | | | |

## Trous de couverture connus

- **Natixis Interépargne** (PEE Régis) : aucun module woob — la famille
  S2E (esalia/capeasi/bnppere) couvre d'autres teneurs de compte.
- **Revolut** : banque DSP2 avec API officielle → rail Enable Banking
  (spike séparé), pas un trou woob.

## Friction 2FA constatée

(par établissement, rempli en phase 1)

## Phase 2 — extraction programmatique

(JSON d'exemple soldes masqués, rempli en phase 2)

## Reco GO/NO-GO

(remplie à la fin)
```

- [ ] **Step 3: Initialize the spike workspace as a git repo and commit**

```bash
cd ~/Documents/perso/woob-spike && git init -q && git add rapport.md && git commit -q -m "chore: spike workspace + report skeleton"
```

---

### Task 2: Keychain entries + backends config

**Files:**
- Create: `~/.config/woob/backends` (mode 600)

- [ ] **Step 1: ⚠️ ACTION RÉGIS — create the 4 Keychain entries**

The user runs these himself (the trailing `-w` with no value prompts for the password, masked). Suggest he uses the `!` prefix to run them in-session, or a separate terminal:

```bash
security add-generic-password -s woob-boursorama -a "<login boursorama>" -w
security add-generic-password -s woob-bp         -a "<login banque postale>" -w
security add-generic-password -s woob-spirica    -a "<login linxea/spirica>" -w
security add-generic-password -s woob-humanis    -a "<login malakoff humanis (Eva)>" -w
```

He replaces each `-a` value with the real login (logins are NOT secret-grade; they end up in the backends file).

- [ ] **Step 2: Verify Keychain reads work WITHOUT printing secrets**

```bash
for s in woob-boursorama woob-bp woob-spirica woob-humanis; do
  security find-generic-password -s "$s" -w >/dev/null 2>&1 && echo "$s: OK" || echo "$s: MANQUANT"
done
```

Expected: 4× OK. macOS may pop a Keychain permission dialog on first read — ⚠️ ACTION RÉGIS: click "Toujours autoriser" for `security`.

- [ ] **Step 3: Write the backends file**

Ask the user for the 4 logins (or read them: `security find-generic-password -s woob-<module> | grep "acct"`). Write `~/.config/woob/backends`:

```ini
[boursorama]
_module = boursorama
login = <login>
password = `security find-generic-password -s woob-boursorama -w`

[bp]
_module = bp
login = <login>
password = `security find-generic-password -s woob-bp -w`

[spirica]
_module = spirica
login = <login>
password = `security find-generic-password -s woob-spirica -w`

[humanis]
_module = humanis
login = <login>
password = `security find-generic-password -s woob-humanis -w`
```

Then:

```bash
chmod 600 ~/.config/woob/backends
```

Note: some modules require extra config keys (e.g. `website`, `birthday`). Do NOT guess — if a module errors with a missing-key message in Task 3, read the module's config schema (`woob config edit <backend>` or the module's `module.py` CONFIG block in the woob source) and add exactly what it asks, asking the user for the value.

- [ ] **Step 4: Confirm no plaintext secret on disk**

```bash
grep -c "security find-generic-password" ~/.config/woob/backends   # expected: 4
ls -l ~/.config/woob/backends                                       # expected: -rw-------
```

---

### Task 3: Phase 1 — test each module (most-likely-first order)

No files; results go into `rapport.md`'s grid after EACH module.

For each module in this order: **boursorama → spirica → humanis → bp**

- [ ] **Step 1: Run the listing (max 2 attempts per module per session — anti-fraud rule from the spec)**

```bash
time woob bank ls -b <module> 2>&1 | tee /tmp/woob-<module>.log
```

⚠️ ACTION RÉGIS pendant l'exécution : si une validation 2FA arrive sur son téléphone (notification app bancaire, SMS), il la valide et DIT À L'EXÉCUTEUR ce qui a été demandé (type exact) — ça va dans la colonne 2FA.

- [ ] **Step 2: Interpret the outcome**

- Accounts + balances printed → status **OK**. ⚠️ ACTION RÉGIS: confirms balances look right (plausibility only — real amounts NEVER go in the rapport).
- Error mentioning a missing config value → add the key per Task 2 Step 3 note, retry (counts as attempt 2).
- `BrowserIncorrectPassword` → ⚠️ ACTION RÉGIS verifies the Keychain entry; do not retry blindly.
- Other error → one debug run: `woob bank ls -b <module> -d 2>&1 | tail -80` to qualify (site changed / 2FA not handled / module broken). Qualify, do NOT attempt to patch the module (out of spike scope).

- [ ] **Step 3: Record in the grid immediately** (statut, nb comptes, plausible oui/non, 2FA type+moment, durée `time`, note d'erreur qualifiée), commit the rapport:

```bash
cd ~/Documents/perso/woob-spike && git add rapport.md && git commit -q -m "spike: result for <module>"
```

- [ ] **Step 4: After ALL modules — purge debug logs (they can contain session tokens)**

```bash
rm -f /tmp/woob-*.log
```

---

### Task 4: Phase 2 — fetch_balances.py (only if ≥1 module OK)

**Files:**
- Create: `~/Documents/perso/woob-spike/fetch_balances.py`

- [ ] **Step 1: Write the script**

```python
# /// script
# requires-python = ">=3.11,<3.13"
# dependencies = ["woob==3.7"]
# ///
"""Spike: dump account balances from validated woob backends as JSON.

Usage:
    uv run fetch_balances.py boursorama spirica          # backends to fetch
    uv run fetch_balances.py --selftest                  # offline shaping test
"""
import argparse
import json
import sys
from datetime import datetime, timezone


def serialize_account(acc):
    return {
        "id": acc.id,
        "label": acc.label,
        "balance": float(acc.balance) if acc.balance is not None else None,
        "type": str(acc.type) if getattr(acc, "type", None) else None,
    }


def build_report(fetched_at, backend_results):
    """Pure shaping: (iso timestamp, list of per-backend dicts) -> report dict."""
    return {"fetched_at": fetched_at, "backends": backend_results}


def selftest():
    class FakeAcc:
        id, label, balance, type = "x1", "Livret A", 100.5, "savings"

    res = build_report(
        "2026-06-11T00:00:00+00:00",
        [
            {"name": "fake", "status": "ok", "accounts": [serialize_account(FakeAcc())]},
            {"name": "broken", "status": "error", "error": "Boom"},
        ],
    )
    assert res["backends"][0]["accounts"][0]["balance"] == 100.5
    assert res["backends"][0]["accounts"][0]["label"] == "Livret A"
    assert res["backends"][1]["status"] == "error"
    assert "fetched_at" in res
    print("selftest OK")


def fetch(names):
    from woob.core import Woob

    w = Woob()
    w.load_backends(names=names)
    results = []
    for name in names:
        backend = w.backend_instances.get(name)
        if backend is None:
            results.append({"name": name, "status": "error", "error": "backend not loaded"})
            continue
        try:
            accounts = [serialize_account(a) for a in backend.iter_accounts()]
            results.append({"name": name, "status": "ok", "accounts": accounts})
        except Exception as e:  # spike: qualify, never crash the other backends
            results.append({"name": name, "status": "error", "error": f"{type(e).__name__}: {e}"})
    return results


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("backends", nargs="*", help="backend names to fetch")
    parser.add_argument("--selftest", action="store_true")
    parser.add_argument("--out", help="write JSON to file instead of stdout")
    args = parser.parse_args()

    if args.selftest:
        selftest()
        return

    if not args.backends:
        parser.error("give at least one backend name (or --selftest)")

    report = build_report(datetime.now(timezone.utc).isoformat(), fetch(args.backends))
    out = json.dumps(report, indent=2, ensure_ascii=False)
    if args.out:
        with open(args.out, "w") as f:
            f.write(out)
    else:
        print(out)


if __name__ == "__main__":
    main()
```

API note: `Woob().load_backends(names=[...])` + `backend.iter_accounts()` is the woob 3.x library path. If `load_backends` rejects the `names` kwarg on the installed version, check `python -c "from woob.core import Woob; help(Woob.load_backends)"` and adapt the call (the parameter has also been spelled `backend_names` historically) — report which one worked.

- [ ] **Step 2: Run the offline selftest first**

```bash
cd ~/Documents/perso/woob-spike && uv run fetch_balances.py --selftest
```

Expected: `selftest OK`. (Network-free: proves the shaping logic before touching banks.)

- [ ] **Step 3: Live run on validated backends only** (⚠️ ACTION RÉGIS: 2FA possible again)

```bash
uv run fetch_balances.py <validated backends> --out /tmp/balances.json
python3 -c "import json; d=json.load(open('/tmp/balances.json')); print([(b['name'], b['status'], len(b.get('accounts',[]))) for b in d['backends']])"
```

Expected: each validated backend `('name', 'ok', N)` with N ≥ 1.

- [ ] **Step 4: Mask balances and paste the example into rapport.md**

```bash
python3 -c "
import json
d = json.load(open('/tmp/balances.json'))
for b in d['backends']:
    for a in b.get('accounts', []):
        a['balance'] = 0.0
print(json.dumps(d, indent=2, ensure_ascii=False))
"
```

Paste the output into the rapport's "Phase 2" section, then `rm /tmp/balances.json`.

- [ ] **Step 5: Commit**

```bash
cd ~/Documents/perso/woob-spike && git add fetch_balances.py rapport.md && git commit -q -m "spike: phase 2 JSON extraction"
```

---

### Task 5: Rapport final + GO/NO-GO

- [ ] **Step 1: Fill the "Reco GO/NO-GO" section** based on the grid: GO conditions (e.g. "GO pour un sidecar refresh-manuel : boursorama + spirica OK, SCA à chaque session sur X"), NO-GO triggers (0 module OK), and the explicit next steps from the spec (spike Enable Banking; design sidecar). ⚠️ ACTION RÉGIS: validates the reco.

- [ ] **Step 2: Final commit + update the Scrat-side memory note**

```bash
cd ~/Documents/perso/woob-spike && git add rapport.md && git commit -q -m "spike: final report and GO/NO-GO"
```

Report back the grid + reco verbatim so the session can update the project memory.

---

## Self-review notes

- Spec coverage: workspace/env (T1), Keychain + backends 600 + no-plaintext check (T2), phase 1 grid with max-2-attempts and debug-log purge (T3), phase 2 lib script with per-backend isolation + masked JSON (T4), rapport + GO/NO-GO (T5). Natixis/Revolut holes pre-filled in the rapport skeleton (T1).
- TDD adaptation documented in header (live-site spike); the only unit-testable logic (JSON shaping) has an offline selftest run BEFORE any live call.
- The two known API uncertainties (module extra config keys, `load_backends` kwarg) have explicit in-plan resolution procedures instead of guesses.
