# Scrat over Tailscale — one-time setup

These steps need physical devices and sign-ins; they can't be scripted. The Mac is
the single source of truth — if it sleeps or goes offline, the phones can't sync.

## On the Mac (the server)
1. Install Tailscale and sign in: `tailscale up`. This creates your tailnet.
2. Admin console (https://login.tailscale.com/admin/dns):
   - Enable **MagicDNS**.
   - Enable **HTTPS Certificates**.
3. Find this Mac's name: `tailscale status` -> e.g. `macbook.tailXXXX.ts.net`.
4. Make sure Scrat (the app) is running so the server listens on 127.0.0.1:3001.
5. Run: `./scripts/tailscale-serve.sh`
6. Keep the Mac awake & online: System Settings -> Battery/Energy -> prevent
   automatic sleep, or run `caffeinate -s`. If the Mac sleeps, the phones can't sync.

## On both phones
7. Install the **Tailscale** app from the App Store and sign in.
8. For your partner: in the admin console -> **Users -> Invite**, invite their email
   (free, up to 3 users on the Personal plan).
9. In Safari, open `https://<your-mac>.tailXXXX.ts.net`.
10. Enter the Scrat token once (find it in the Mac app's startup log, printed as
    `http://localhost:3001?token=...`). It's stored afterwards; the URL no longer
    needs `?token=`.

## Verify
- Edit something on your phone -> after a refresh it appears on the other phone, and
  vice-versa.
- Turn off Tailscale on a phone -> the app stops loading (fails closed), confirming
  nothing is reachable outside the tailnet.

## Fallback tiers (in order)
1. Native iOS app (needs an Apple Developer account to install) — built separately (Part 2).
2. Safari web app over this Tailscale URL — full read/write, no dev account needed.
3. iCloud static `dashboard.html` — read-only snapshot, only when the Mac/server is down
   (syncs to the Mac owner's Apple ID only).
