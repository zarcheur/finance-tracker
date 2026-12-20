# Finance Tracker 2.4.1

A single-owner tracker for Philippine pesos. Review natural-language entries,
filter transactions, explore monthly insights and add transactions offline.
The production app uses PostgreSQL. Demo records are never seeded on launch.

Before opening an existing 2.3 database, read the [owner migration guide](tools/firebase/MIGRATION.md). For development login, see [Firebase owner sign-in](tools/firebase/README.md).

## Repository guide

| Branch | Purpose |
| --- | --- |
| [`v2`](https://github.com/zarcheur/finance-tracker/tree/v2) | Production. Render deploys this branch. |
| [`development`](https://github.com/zarcheur/finance-tracker/tree/development) | Upcoming changes for testing and review. |
| [`master`](https://github.com/zarcheur/finance-tracker/tree/master) | Original tracker, preserved for reference. |

See [release notes](CHANGELOG.md) for changes by version. For first-time setup,
open **Wallets → New wallet** and follow the [wallet guide](#wallet-setup).

## Reviewing the dashboard

Open **Overview → Customize** to move or hide cards. The transaction composer stays at the top.
The 7-day and 30-day windows end today or on the final day of the selected past month.
Monthly covers the selected month through today. Reports compare the preceding equal-length
period. Balances and bill warnings stay current. The balance chart uses the current set of
active wallets and their opening dates. Income and expense totals include unassigned entries.

In **Insights**, hover over points for daily amounts, or tap a day to see its transactions.
In **Transactions**, switch between Timeline and List without clearing filters. Recently
deleted shows up to 100 recoverable entries. Reverse bill payments in Payables instead.
The question mark beside Review offers example commands. Use your actual wallet names or
aliases. Review all entries before saving. Duplicate checks require a connection.

### Synced preferences

Theme, name, profile emoji, dashboard order and visibility, wallet order,
start page, category emojis, keywords and learned corrections follow your account.
Each tab’s eye setting, Privacy mode and **Hide balances on sign-in** also sync.
System mode uses the device’s color scheme. Time of day uses its local clock.
The sign-in screen uses the last theme on that browser until you sign in.

After upgrading, open the device with your preferred settings first. Each browser
can fill missing settings once. Later edits update only the changed fields.
The last saved edit to a field wins, including the complete keyword map.
Changes appear on sign-in, when returning to the app or within about 30 seconds
in an active tab. Offline changes retry on reconnection. **Settings → Data & sync**
shows the status on this device, last successful sync and a **Sync now** button.

Upgrading from 2.4.0 creates the account preferences and options tables on
startup. No ledger copy is needed. Restoring a ledger backup leaves preferences
unchanged. Text size, compact spacing, auto-lock and trusted devices stay local.

**Privacy mode** hides displayed amounts across the tracker. Press and hold a
masked amount to see it temporarily. Enabling **Hide amounts when leaving this app**
on a device turns on account-wide Privacy mode when that device loses focus.
Turn it off from the sidebar to return to each tab’s eye setting.
Charts, labels and controls remain visible. Forms, descriptions and exports can still
contain amounts. Log out to protect access on a shared computer.

Set a display name in your profile for a time-of-day greeting on Overview (Manila time).
Open an ordinary income or expense and choose **Repeat** to review a copy dated today.
Minimum and maximum peso filters include both endpoints and use the magnitude of adjustments.
**After open payables** in Payables and Balance breakdown deducts outstanding payments
from available funds only to the extent they are not covered by existing reserves.
It excludes future repeats that have not been created. A negative value indicates a shortfall.

### Ledger snapshots

**Settings → Data & sync → Backup and recovery** downloads an unencrypted JSON snapshot including
wallets, transactions, payables, deleted rows and sync receipts. Keep it private.
Finish syncing every device first. Pending offline changes and device preferences are excluded.
Restoring replaces the complete ledger in one database transaction. Save a current backup
before restoring. Restore accepts signed files up to 16 MiB from the same installation
with the same secret key. Key rotation invalidates older signatures. Keep separate
PostgreSQL backups for disaster recovery.

## Run locally

Use Python 3.12 or newer. From the repository root, create a fresh environment
on the first run.

```sh
python -m venv .venv-v2
source .venv-v2/bin/activate
python -m pip install -r requirements.txt -r requirements-dev.txt
```

On Windows PowerShell, activate with `.\.venv-v2\Scripts\Activate.ps1` instead.
In PyCharm select this environment as the interpreter.

Copy `.env.example` to `.env` only if you do not already have one. Keep
`APP_ENV=development` and leave `DATABASE_URL` blank for local SQLite.
Run this once in an interactive terminal to fill the two empty entries
without displaying the password, hash or key. Existing values are preserved.

```sh
python -c "from dotenv import dotenv_values,set_key; from getpass import getpass; from secrets import token_hex; from werkzeug.security import generate_password_hash; env=dotenv_values('.env'); p=getpass('Owner password: '); p or exit('Password required'); env.get('SECRET_KEY') or set_key('.env','SECRET_KEY',token_hex(32)); env.get('APP_PASSWORD_HASH') or set_key('.env','APP_PASSWORD_HASH',generate_password_hash(p))"
```

Start the server from the same directory.

```sh
flask --app app run --debug
```

Open http://127.0.0.1:5000/ locally. Keep debug mode local. The app creates
`instance/finance.db` on first startup. Without an explicit development setting
the app requires PostgreSQL and HTTPS. Use one worker behind one trusted proxy
in production because failed login attempts are tracked in memory.

## Check login and access control

1. Open / while signed out. Expect /login. Try a wrong password, then the
   correct one. Expect an error followed by the protected Finance Tracker page.
2. Refresh and confirm you stay signed in. Log out and revisit / to confirm
   the redirect. Check that HTML has Cache-Control no-store in browser dev tools.
3. From a second terminal run the commands below. Expect 200 with plain text
   ok, 401 with a JSON error, then 403 for a missing CSRF token. Inspect the
   CSP, nosniff and no-referrer headers on all three.
4. With a fresh server, submit five wrong passwords from one IP. The next
   attempt returns 429 until the oldest failure leaves the 15-minute window.

```sh
curl -i http://127.0.0.1:5000/healthz
curl -i http://127.0.0.1:5000/api/transactions
curl -i -X POST http://127.0.0.1:5000/login
```

## Test the composer

Run `python -m pytest -q` for the parser and API tests. For a browser check,
use a development database and sign in. On Home, type “bought coffee 95 and paid 20
for jeep” and press Enter. Review the two cards, edit an amount and add both.
Check recent transactions, then press Undo within six seconds. Both rows
should disappear. Save another entry, open its row, delete it and use Undo to restore it.
For an ambiguous entry like “500”, choose a type before adding it.

Never commit .env or local data.
Revoke legacy Sheety access and rotate any reused credentials.

## Upgrade an existing Render service to 2.4.0

Follow the [Firebase cutover and rollback checklist](tools/firebase/MIGRATION.md)
before updating the production branch. The existing Blueprint alone does not
configure Firebase or migrate records. Keep the v2.3.0 database for rollback.

## Fresh password-only deployment on Render Free with Neon PostgreSQL

The Blueprint in `render.yaml` requests one Free Docker web service in
Singapore. PostgreSQL stays in Neon. This creates a separate v2 service and
leaves any original deployment on `master` alone.

1. In your existing Neon account, select a Free project with a dedicated
   empty database, or create a Free project for Finance Tracker. Prefer
   Singapore when available. From **Connect**, copy the direct PostgreSQL
   connection URI with its TLS options intact. Keep it private.
2. In the activated virtual environment on a trusted computer run
   `python scripts/hash_password.py`. Choose a unique tracker password.
   The helper writes a private, Git-ignored `.env.deploy` file. It refuses to
   overwrite existing values. Keep the password in your password manager.
3. In the Render dashboard choose **New → Blueprint**. Connect the GitHub
   repository `zarcheur/finance-tracker`. Select **v2** as the Blueprint
   branch and use `render.yaml` at the repository root. The default branch
   contains the original app. If an older service is running, check your
   workspace's remaining free hours before deploying another service.
4. Enter the three private values when prompted. Copy values only, without
   the variable names or surrounding quotes. Keep these values stable across
   deployments. Never paste them in chat or commit them to Git.

   | Render variable | Source |
   | --- | --- |
   | DATABASE_URL | Neon connection URI including TLS settings |
   | APP_PASSWORD_HASH | Complete hash from .env.deploy including dollar signs |
   | SECRET_KEY | 64 hexadecimal characters from .env.deploy |

5. Review the proposed resources before applying. Expect exactly one **Free**
   web service with no Render database or disk. Stop if payment or a paid
   resource is required. Check both providers' free allowances and disable
   paid overages. A service or database that sleeps can take time to wake up.
6. After the build passes, open the assigned HTTPS domain. Verify `/healthz`
   returns `ok`, a private window redirects to login, and unauthenticated
   requests to `/api/transactions` return 401. Log in, add a sample record,
   restart the service and confirm the record persists. Verify the same total
   after refreshing a second device. Delete the sample and test CSV export.

If the Blueprint workflow cannot select the branch, create a **Web Service**
from the same repository and select `v2`, Docker, Singapore, Free and
`/healthz`. Leave the start command at the Dockerfile default. Set the three
private variables above plus `APP_ENV=production` and `TIMEZONE=Asia/Manila`.
Use only one deployment method.

### Wallet setup

1. Open **Wallets → New wallet**. Create your own accounts and enter each opening
   balance as of the date you choose. The first liquid wallet becomes the default.
   To switch, edit another liquid wallet and select **Use by default**.
2. **Total funds** adds each liquid wallet’s positive balance above its
   maintaining amount. Restricted funds (such as Beep) and savings have separate
   totals. **All balances** includes all active balances, including negative balances.
   Archive excludes a wallet from totals and preserves its history. The eye
   button masks amounts independently on each tab.
   Select a wallet, expense category or doughnut segment on Home to open its
   transactions for the selected month. Funds always show current balances.
   The comparison uses the whole prior month, including when this month is in progress.
3. Existing transactions begin unassigned. Use **Assign previous transactions**
   to select up to 200 at a time. Leave **Already counted** checked if the opening
   snapshot already includes those transactions. Entries before the opening
   date never change the balance. Changes to the snapshot recalculate balances.
4. Review a sentence like “spent 95 on lunch using GCash” or “Transfer 1000
   from BDO to GCash with 10 fee”. Check the wallet or alias before saving.
   Transfers move money internally. Only fees count as expenses. Edit a fee
   through its transfer. The cash-flow CSV includes fees and omits internal
   transfers, opening balances and adjustments.
5. Use **Reconcile** to enter an actual balance and a reason. Filter Transactions
   by wallet and Adjustment to see or reverse corrections. Wallet insights shows current
   funds and compares wallet payments with the previous month.

### Payables · 2.2 review build

1. Open **Payables → New payable**. Enter the bill or outstanding loan principal,
   due date, payee and category. Choose **One time**, **Monthly** or **Weekly**. For repeats,
   select **No end date** or **End on a date**. A due date on that date is
   included. Set the amount per occurrence, not the total for the entire series.
   On the latest open occurrence use **Edit**, or **Schedule** after funding
   or partial payment, to change the repeat settings.
2. Use **Allocate** to set a wallet’s reserved total. Repeat for another liquid
   wallet, or enter zero to release a hold. Reservations reduce spendable funds
   in that wallet only. They do not create an expense or move money.
3. **Record payment** records money already paid outside the app. For split
   payments, record one amount per wallet. Payments consume that wallet’s
   allocation first and release excess holds as the amount owed falls.
   Bills count as expenses. For a loan only interest and fees count as spending.
4. Use **History → Reverse** to correct payments. Reversing restores balances
   and outstanding debt. Set aside the funds again if needed. Cancelling an
   open obligation keeps payment records and releases remaining holds.
5. The app generates the next occurrence on settlement or when opened on or
   after the due date. Each occurrence starts unfunded. Cancel the latest
   repeating occurrence to stop future repeats. In-app reminders appear
   throughout the final seven days, including three days and one day before
   payment, and stay visible for overdue items. No background service is needed.

Try “Allocate 2000 from BDO for Electricity”, “Pay 500 from BDO for Electricity”
or “Add payable Internet 1500 due 2027-01-15”. Check the wallet, date and
amount in the draft before saving. For repeated names the earliest open
occurrence is suggested. Payables require a connection. Offline manual entries
cannot check balances and do not settle payables.

Only developers who ran the first 2.2 preview against a persistent database
without the end-date column need this one-time migration after backup.
Run `ALTER TABLE payables ADD COLUMN end_on DATE;` before starting the new build.
A fresh database or an upgrade from 2.1 creates the complete table on startup.

### Optional expense entry while locked • development

On a private device with a connection, sign in and open Settings → Account →
Devices & sessions → Remembered browsers. Remember this browser if needed.
Turn on **Save expenses while locked**. Wait for the readiness message and
bookmark `/offline` in the same browser profile. If upgrading, close old tabs
and reopen online to activate the new worker. Test once in airplane mode.

The switch stores only an encryption public key, ledger scope and expiry for
locked capture. Anyone with this browser can queue expenses while enabled.
There is no access to history, balances, wallet names, payments or transfers.
When locked, entries are encrypted on the device and sync as Unassigned
on the next online sign-in to this ledger. To update the wallet balance,
assign the transaction to its wallet and check the opening-balance flag.
A live session still supports the usual manual entry form.

The switch is opt-in per browser and expires with the current remembered
period. Explicit sign-out, forgetting this browser or switching accounts
disables the option locally. Remote changes cannot reach a disconnected
device immediately. Queued entries survive. Keep site data and sign in again
to sync. Never enable this on a shared device.

### Install and check offline sync

Sign in at the permanent HTTPS domain. Use Settings → Data & sync → Install app
when offered, or Share → Add to Home Screen in Safari on iPhone. Open the app
online once before disconnecting. Use a trusted device with Web Crypto and
IndexedDB enabled. The service worker caches only the empty form and public assets.

Try airplane mode, reopen the app and save a small expense. The offline picker
uses wallet emojis and numbers in saved order. Choose Unassigned if unsure.
Wallet IDs, opening dates, default selection and emoji labels are local metadata.
Manual entry supports income, expenses and transfers without balance checks.
History, analysis and charts require a connection. The offline form follows the
Firebase lock deadline. Sign in online again after locking or signing out.

Reconnect and keep the app open or reopen it. Check the pending count and
confirm the transaction appears once. Restore an archived wallet before retrying
its pending entries. A different account cannot sync the original ledger's queue.

**Before upgrading**, sync all pending entries on every device. Older queues have
no owner information and remain in their original plaintext store. A warning
appears if entries remain. Recover those entries with the original version and
account before completing the upgrade. Pre-2.4 local profile names, keywords and
wallet order are not automatically assigned to a new account.

New queued payloads are encrypted in the browser with an ephemeral P-256 key,
HKDF-SHA256 and AES-GCM. Only the server derives the recipient private key.
The ledger, operation and retry ID are bound to each envelope. Batch counts,
timestamps and retry IDs remain visible locally. Display names and keyword rules
use a separate account key. Encryption cannot protect an unlocked session or
a compromised browser. Unsynced entries survive logout and are excluded from
backups. Sync before clearing site data, changing domains, switching auth modes,
changing the owner or rotating `SECRET_KEY`. Losing the original secret can
make pending entries unrecoverable.

### Reorder wallets

Drag a wallet by its heading on touch screens or the card body with a mouse.
Other cards slide into place as you drag. Release to save or press Escape to
cancel. Reduced motion uses immediate placement. The Reorder dialog also has
keyboard-accessible arrows and saves the draft only when you choose Save order.

### Optional legacy import

Download the original Google Sheet as CSV. Keep it outside the repository.
Use the local virtual environment with the intended database configured.
Start the app once to create the schema. Back up the destination first.

```sh
python scripts/import_sheet_csv.py /path/to/sheet.csv --dry-run
python scripts/import_sheet_csv.py /path/to/sheet.csv
```

Review skipped line numbers before the second command. Headers are date,
type, amount, category and description. Dates use MM/DD/YYYY. Duplicate
checks compare date, type, absolute amount and trimmed description, including
duplicates within one file. Compare monthly totals with the original sheet.
The app's own CSV exports use ISO dates. Keep a PostgreSQL backup for full
recovery, including sync receipts and deleted rows.

### Versioning and releases

Use annotated Git tags in the form `vMAJOR.MINOR.PATCH`. Keep building on
`development`. Tag each approved stable release on `v2` and keep published
tags fixed. Publish a GitHub Release from each stable tag with the matching
changelog entry and verify the latest release separately from the Render deployment.

Use patch versions for fixes, minor versions for compatible features and major
versions for breaking changes. Name releases **Finance Tracker X.Y.Z** and tag
them `vX.Y.Z`. A tag with an alpha or beta suffix identifies a test build.

Preserve `master` for the original tracker. Test changes on a separate branch
and merge reviewed releases into `v2`. If automatic deploys are enabled, each
push to `v2` starts a deployment. Bump the cache version in `app/static/sw.js`
when changing offline assets. Test with `python -m pytest -q` and
`node --test tests/theme-boot.test.mjs`. Back up PostgreSQL before schema
changes. Startup creates missing tables and does not migrate existing columns.
To roll back code, redeploy a compatible prior release without replacing the
database or signing key.
