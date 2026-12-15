# Ledger backend

The Apps Script attached to the ledger Google Sheet. The page is `tools/ledger/` in this repo, and it
reaches this script through the hub with your Google sign-in.

| File | What it is |
|---|---|
| `Code.gs` | The backend: entries, events, audience, plan, settings, sources and categories, links, office display, hub Dashboard and To-do. |
| `Auth.gs` | The hub's shared sign-in check. Same file as in the filament script, never edited per tool. |

## Updating to 3.3 (repeating tasks), about 2 min

Paste `Code.gs` and deploy a **New version**, as below. The Plan tab gets one more column at the end, `repeat`.
Ticking a repeating task anywhere (To-do, Dashboard, Ledger, desk display) keeps a finished copy and moves the task
to its next time. Do this before you set a repeat in the To-do page, otherwise the old script ignores it.

## Updating to 3.2 (To-do tool), about 2 min

1. Open the ledger Sheet, then **Extensions > Apps Script**.
2. **Code.gs**: select all, paste this folder's `Code.gs` over it, save. (`Auth.gs` is unchanged.)
3. **Deploy > Manage deployments**, select the existing web app, press the pencil, set
   **Version: New version**, then **Deploy**. The `/exec` URL stays the same.

The first time the To-do page loads, the script adds ten columns at the end of the **Plan** tab:
`area`, `project`, `priority`, `due`, `note`, `steps`, `status`, `chair`, `sort`, `created`.
Areas and projects are Plan rows too (kind `area` and `project`). A task's `date` is the day you plan to do it,
so planned to-do tasks show on the Dashboard, the desk display and the Ledger's Plan page with no other change.
Tasks without a date stay in the to-do list only. Nothing existing changes; old tasks appear in the to-do list
with priority P2 and no area.

## Updating to 3.1 (Dashboard tool, milestone due dates), about 2 min

1. Open the ledger Sheet, then **Extensions > Apps Script**.
2. **Code.gs**: select all, paste this folder's `Code.gs` over it, save. (`Auth.gs` is unchanged.)
3. **Deploy > Manage deployments**, select the existing web app, press the pencil, set
   **Version: New version**, then **Deploy**. The `/exec` URL stays the same.

3.1 adds `dashboard()`, which the hub's Dashboard tool reads (it has no backend of its own), and lets a
milestone keep a due date in the Plan tab's `date` column. Nothing in the Sheet changes.

## Updating to 3.0 (fees, sources with colours, links), about 3 min

If you already pasted an earlier 3.0, paste and deploy again: the hub's links need `getLinks`.

1. Open the ledger Sheet, then **Extensions > Apps Script**.
2. **Code.gs**: select all, paste this folder's `Code.gs` over it, save. (`Auth.gs` is unchanged.)
3. **Deploy > Manage deployments**, select the existing web app, press the pencil, set
   **Version: New version**, then **Deploy**. The `/exec` URL stays the same.

The first time the page loads after that, the script:

- adds five columns at the end of the **Entries** tab: `source_id`, `original`, `platform_fee`, `payment_fee`, `adjustment`;
- creates a **Labels** tab from your old Setup lists (sources keep the colours they have today) and links each entry to its source or category by name;
- creates an empty **Links** tab for the favourite links shown on the hub's home page.

Nothing is deleted. The old `sources` and `expenseCats` rows on the Settings tab stay but are no longer used.
Existing entries keep their amount as the final amount.

## Adding features later

- A new thing the page needs from the Sheet: add a function to `Code.gs`, add it to `API`, paste, deploy a new version.
- New columns go at the end of a tab in `SHEETS`; `ensureSheets_` adds them to the existing tab.
