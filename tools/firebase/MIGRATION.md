# Moving a 2.3 ledger to a Firebase owner

Rehearse on synthetic data before scheduling the production upgrade. Public
registration remains disabled. Use one approved Firebase user with both
sign-in methods linked to the same UID. The application scopes ORM queries
and explicitly filters raw ledger queries. Composite foreign keys prevent
cross-owner references. Database administrators retain access to all rows.

## Render and Neon preflight

- Keep Render on the current v2.3.0 commit until the copy and new settings
  are ready. Disable automatic deployments during cutover. Check Blueprint
  sync separately and avoid changing the running service during preparation.
- In Firebase Authentication, authorize the exact Render hostname and any
  custom hostname. Confirm Google and email/password use the same verified UID.
- Prepare the following settings privately. The existing Blueprint only
  provisions the password-mode defaults. Keep the old configuration for rollback.

| Setting | Value for the new build |
| --- | --- |
| `APP_ENV`, `TIMEZONE` | `production`, `Asia/Manila` |
| `AUTH_MODE` | `firebase` |
| `FIREBASE_PROJECT_ID`, `FIREBASE_API_KEY`, `FIREBASE_APP_ID` | Registered Firebase web app configuration |
| `FIREBASE_AUTH_DOMAIN` | Project ID followed by `.firebaseapp.com` |
| `FIREBASE_OWNER_UID` | Verified user UID used for the copy |
| `DATABASE_URL` | New Neon database URI with TLS |
| `SECRET_KEY` | Stable private application secret, at least 32 hex-encoded bytes |

The legacy password hash is ignored in Firebase mode. Never place the source
connection string or migration credentials in the new web service.

## Prepare

1. Verify the project and UID against the Firebase Users page. A different
   project or UID produces a different ledger. Password-only mode uses
   a separate local ledger.
2. Open each browser profile and installed app online in 2.3.0. Check that
   the pending count reaches zero, then close all old tabs. Older entries
   lack an owner and cannot be automatically imported. Keep site data intact.
   Sync every device. Pause writes and prevent offline submissions through
   the entire cutover. Save a private 2.3 JSON backup and a database backup.
   Record wallet totals, available funds, payables and transaction counts.
3. Prepare a separate empty PostgreSQL database. Keep the old database
   intact. Do not start the new app against either database yet.
4. From the development checkout with Python dependencies installed,
   inject LEGACY_DATABASE_URL (direct source connection, preferably read-only),
   TARGET_DATABASE_URL (direct destination connection with table creation rights),
   FIREBASE_PROJECT_ID and FIREBASE_OWNER_UID into the process environment.
   Keep secrets out of shell history, Git and logs. The CLI reads environment
   variables directly.

## Rehearse and copy

Run from the repository root. The default command verifies all nine tables
and rolls back the destination, including the schema.

```sh
python -m scripts.migrate_owner
```

Compare row counts with the source, including deleted records. Once the
cutover is approved and the source is frozen, commit the verified copy.

```sh
python -m scripts.migrate_owner --apply
```

The script reads a consistent source snapshot, preserves IDs, advances
PostgreSQL sequences and compares all original column values by primary key.
It refuses populated destinations. A failed copy rolls back automatically.
Run the new build privately with AUTH_MODE=firebase, the same Firebase
settings and DATABASE_URL pointing to the destination. Check both sign-ins,
wallets, available funds, payables, deleted entries, reports and CSV exports
before reopening writes. Download a fresh owner-bound backup. Version 2.3
JSON files only work with the original version and signing key.

## Switch and verify

1. Keep writes paused. After approval, promote the reviewed commit to `v2`.
   Stage the new environment settings without deploying the old code against
   the destination. Deploy the reviewed build with the new settings together.
2. Verify the deployed commit, HTTPS, `/healthz` returning `ok`, and an anonymous
   request to `/api/transactions` returning 401. A passing health check alone
   does not establish that the right database was selected. Startup refuses a
   legacy schema or a populated ledger with no rows for the configured owner.
   A new empty database can still start, so compare the recorded totals.
3. Verify both sign-in methods, protected downloads and logout on the real
   hostname. Confirm the same balances and counts as the frozen source.
   Stop on any mismatch. Never restore a 2.3 file into the 2.4 service.
4. After verification, reopen writes, restore the intended deployment policy
   and publish the GitHub release against the verified production commit.
   Retain the original backup and database privately for rollback.

## Roll back

Before accepting new writes, stop the new app and restore the 2.3.0 build
with the original DATABASE_URL, password hash and secret key. Verify the
recorded totals before reopening access. Keep the destination private.
If new writes or offline entries exist, pause syncing and preserve both
databases and all pending entries. Reconcile the differences before switching
back, as the old database does not receive changes from the new one.
