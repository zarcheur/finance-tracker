# Finance Tracker v2

A single-owner tracker for Philippine pesos. Review natural-language entries,
filter transactions, explore monthly insights and add transactions offline.
The production app uses PostgreSQL. Demo records are never seeded on launch.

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
use a development database and sign in. Type “bought coffee 95 and paid 20
for jeep” and press Enter. Review the two cards, edit an amount and add both.
Check recent transactions, then press Undo within six seconds. Both rows
should disappear. Save another entry, open its row, delete it and use Undo to restore it.
For an ambiguous entry like “500”, choose a type before adding it.

Never commit .env or local data.
Revoke legacy Sheety access and rotate any reused credentials.

## Deploy v2 on Render Free with Neon PostgreSQL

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

### Install and check offline sync

Open the permanent HTTPS domain online and log in. Use Install app in Chrome
or Edge when offered, or Share → Add to Home Screen in Safari on iPhone.
Open the installed app online once before disconnecting. The service worker
caches the empty entry form and public assets only.

Try airplane mode, reopen the app and save a small test expense. Check the
pending count, reconnect, and keep the app open or reopen it. If the session
has expired, sign in again. Confirm the transaction appears exactly once on
both devices after refresh. Sentence analysis, history and charts require a
connection. Unsynced entries live in IndexedDB in the current browser profile
and can survive logout. Use a trusted device. Sync before clearing site data,
changing domains or uninstalling. Offline entries are not encrypted by the app.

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
tags fixed. Use the short name **2.1** for the wallet release series.

| Tag | Meaning |
| --- | --- |
| `v2.0.0` | Original Render and Neon release of Finance Tracker v2 |
| `v2.1.0-alpha.1` | Wallet models, maintaining balance calculations and removal of transaction suggestions |
| `v2.1.0-alpha.2` | Example of the next development milestone |
| `v2.1.0` | Target for the completed wallet release |
| `v2.1.1` | Example of a compatible bug fix |
| `v2.2.0` | Example of a new compatible feature |
| `v3.0.0` | Example of a breaking change |

Preserve `master` for the original tracker. Test changes on a separate branch
and merge reviewed releases into `v2`. If automatic deploys are enabled, each
push to `v2` starts a deployment. Bump the cache version in `app/static/sw.js`
when changing offline assets. Test with `python -m pytest -q` and
`node --test tests/theme-boot.test.mjs`. Back up PostgreSQL before schema
changes. Startup creates missing tables and does not migrate existing columns.
To roll back code, redeploy a compatible prior release without replacing the
database or signing key.
