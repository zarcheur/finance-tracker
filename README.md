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

## Deploy v2 on Railway with Neon PostgreSQL

Use the Free plans only. Check the current allowances and billing settings in
both dashboards before deployment. Stop if payment is required. Free usage can
run out, and a sleeping service or database may take time to wake up. Do not
enable paid overages or use an uptime ping to keep the service awake.

1. In Neon create a dedicated Free project and database. Choose a region close
   to the Railway service if available. Copy the PostgreSQL connection URI from
   Connect. Preserve its TLS options, including `sslmode=require`. Use a direct
   connection for this single-worker app.
2. On a trusted computer, from this checkout with the virtual environment active,
   run `python scripts/hash_password.py`. Choose a unique password and store it in
   your password manager. The helper creates a private, Git-ignored `.env.deploy`
   file with the password hash and a random signing key. It refuses to overwrite
   an existing file. Keep these values private and stable across deployments.
3. Create an empty Railway project on Free. Add one web service and connect
   `zarcheur/finance-tracker` on branch **v2**. Check the source branch before
   deploying. Keep the service root at the repository root. Do not create a
   Railway database. Railway uses `railway.toml` and the Dockerfile, including
   one Gunicorn worker, four threads, the assigned port and `/healthz`.
4. In the service Variables editor set the following values individually.
   Copy the complete password hash including its dollar signs. Keep the raw
   password off the server. Do not include quotes or commit a variables file.

   | Variable | Value |
   | --- | --- |
   | APP_ENV | production |
   | DATABASE_URL | Neon connection URI |
   | APP_PASSWORD_HASH | Hash from .env.deploy |
   | SECRET_KEY | Signing key from .env.deploy |
   | TIMEZONE | Asia/Manila |

5. Use one replica. Enable sleeping if available. Deploy and check for a
   successful health check. Generate a Railway HTTPS domain under Networking.
   Open the domain in a private window and verify the login screen appears.
   An unauthenticated visit to `/api/transactions` must return 401.
6. Log in, add a test transaction, restart the web service and confirm the row
   still exists. Sign in on a second device, refresh, and verify the same total.
   Delete the sample record. Check the CSV exports and save backups securely.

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

### Future releases

Preserve `master` for the original tracker. Test changes on a separate branch
and merge reviewed releases into `v2`. If automatic deploys are enabled, each
push to `v2` starts a deployment. Bump the cache version in `app/static/sw.js`
when changing offline assets. Test with `python -m pytest -q` and
`node --test tests/theme-boot.test.mjs`. Back up PostgreSQL before schema
changes. Startup creates missing tables and does not migrate existing columns.
To roll back code, redeploy a compatible prior release without replacing the
database or signing key.
