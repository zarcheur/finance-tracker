# Moving a 2.3 ledger to a Firebase owner

This is a development procedure. Rehearse on synthetic data first. Public
registration remains disabled. Use one approved Firebase user with both
sign-in methods linked to the same UID. The application scopes ORM queries
and explicitly filters raw ledger queries. Composite foreign keys prevent
cross-owner references. Database administrators retain access to all rows.

## Prepare

1. Verify the project and UID against the Firebase Users page. A different
   project or UID produces a different ledger. Password-only mode uses
   a separate local ledger.
2. Sync every device. Pause writes and prevent offline submissions through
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

## Roll back

Before accepting new writes, stop the new app and restore the 2.3.0 build
with the original DATABASE_URL, password hash and secret key. Verify the
recorded totals before reopening access. Keep the destination private.
If new writes or offline entries exist, pause syncing and preserve both
databases and all pending entries. Reconcile the differences before switching
back, as the old database does not receive changes from the new one.
