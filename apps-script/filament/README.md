# Filament Manager backend

The Apps Script attached to the filament Google Sheet. The page is `tools/filament/` in this repo,
and it reaches this script through the hub with your Google sign-in, so the old secret key is gone.

| File | What it is |
|---|---|
| `Code.gs` | The backend: reading and saving the tabs, conflict checks, log, backups, sheet menu. |
| `Migration.gs` | The one-time v2 → v3 move. Unchanged. |
| `Auth.gs` | The hub's shared sign-in check. Same file as in the Ledger's script, never edited per tool. |

The page can call only `load`, `apply` and `history` (the `API` table in `Code.gs`).

## Switching from the secret key to Google sign-in (once, about 5 min)

1. Open the filament Sheet, then **Extensions > Apps Script**.
2. **Code.gs**: select all, paste this folder's `Code.gs` over it, save.
3. **+ > Script**, name it `Auth`, paste `Auth.gs`, save. (Leave `Migration.gs` as it is.)
4. You can delete the `Index` HTML file from the project. The app now lives in the hub.
5. **Project Settings > Script Properties**: add `OAUTH_CLIENT_ID` and `ALLOWED_EMAILS`, with the same values as in the Ledger's script.
6. Back in the editor, choose `setup` in the function list and press **Run**. Allow access when asked
   (it now needs "connect to an external service", to check sign-ins with Google). The log should show
   both settings as set. `setup` also deletes the old `FM_KEY` property.
7. **Deploy > Manage deployments**, select the existing web app, press the pencil, set
   **Version: New version**, keep **Execute as: Me** and **Who has access: Anyone**, then **Deploy**.
   The `/exec` URL stays the same, so nothing else changes.

Then open RH3D Tools: the **Filament** tile should show a green dot.

## Labels

New QR labels point to the hub page (`…/tools/filament/?s=<spool>`). Labels printed before still work:
scanning them in the app finds the spool, and opening one with the phone camera shows a button that
leads to the same spool in the hub. If Settings > Labels > "App link for QR codes" still holds the old
`script.google.com` link, clear that field.

## Adding features later

- A new thing the page needs from the Sheet: add a function to `Code.gs`, add it to `API`, paste, deploy a new version.
- New tabs or columns: add them to `TABLES` in `Code.gs`; a missing tab is created on first save.
- The page files are described at the top of `tools/filament/index.html`.
