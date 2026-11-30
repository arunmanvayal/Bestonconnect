# Bestonconnect backup and recovery

## Two independent safeguards

1. **Admin > Tools > Backup & Recovery:** password-encrypted local business archive for ALL companies owned by the signed-in owner. Includes complete business rows, invoices/items, stock and movements, returns, payments, journals, references, online listings/orders, embedded company logo/payment QR, online-products Storage files, and installed Setup SQL. Database decimal values remain intact. 100 MB archive limit. Excel exports are NOT full backups.
2. **Connected database dashboard + independent daily backup:** native daily database backups/PITR where your plan supports them, plus an encrypted off-site database dump AND Storage file copy. A copy inside the same project alone cannot protect against project deletion or loss of account access.

## Correction to the earlier report

No backup provides a 100% guarantee. Native database backups do not contain Storage object bytes; Storage metadata is not the actual photos. Native daily backups currently apply to Pro/Team/Enterprise, with 7/14/up to 30 days respectively. Free projects should export and keep off-site copies. PITR is an extra paid option, not automatically enabled. Check the actual latest successful timestamp and entitlement in your connected database dashboard: Database > Backups. The app cannot inspect or activate your external database billing or native backups.

Source (checked 2026-11-29): https://supabase.com/docs/guides/platform/backups
PITR: https://supabase.com/docs/guides/platform/manage-your-usage/point-in-time-recovery

## Recommended routine

- Enable/check native daily backups in the connected database dashboard. Consider PITR if losing a day's entries is unacceptable.
- Run the independent backup job nightly on a trusted machine/server that stays on, NOT in a browser tab. Keep at least 30 dated daily copies and 12 month-end copies using storage lifecycle settings. Do not overwrite the only good copy with a corrupted latest copy.
- Keep an off-site encrypted copy in a different provider/account and a local copy on a protected external disk. Optional additional storage in the same database account is a convenience copy, NOT disaster recovery.
- Take a manual archive before imports, stock cleanup or Setup updates. Store its password separately; there is no password recovery.
- Test recovery in a separate project/company monthly. Compare invoice counts, net totals, stock quantities, returns, payments, balanced journals and image availability before relying on a backup.
- Monitor job failures and the latest successful backup timestamp externally. The app does not claim a scheduled job is active merely because this guide is available.

## Local archive recovery

Install Setup 21 once. Sign in using the ORIGINAL owner account. Choose the .bestonbackup file, enter its password, inspect company/date/table counts, select a company to recover, and enter a new recovery company name. Confirm recovery into a separate company. All database rows recover in one transaction; failure rolls back the new company and all its rows. Original records, invoice numbers, stock and ledgers are not overwritten or reposted. Internal relational IDs are remapped, while historical invoice snapshots stay unchanged. Online listings are disabled to prevent publishing duplicated stock. Recovered online order numbers receive a REC prefix to avoid global collisions; original order numbers remain available in the archive. Internal retry receipts receive fresh keys and are not replayed.

Photos upload AFTER the record transaction because file storage is not part of a PostgreSQL transaction. If uploads fail, the interface shows records recovered/photos pending; retry photos without creating another company. Keep the reviewed file and password until complete. The same recovery request key is retained while retrying in the open dialog. Do not start a fresh recovery after a network error without first checking Profile & Companies for the recovered company.

Recovery does not switch your active company or clear unsaved entries. When complete, use Profile & Companies to inspect the recovered company. Exact matching schema required: install matching Setup scripts first; never run optional Setup 17 on recovery data unless you intentionally want to reset all product taxes.

The local archive excludes authentication passwords/accounts, API keys, provider settings, extension/runtime infrastructure, unrelated Storage buckets, project roles/grants, and device-local preferences. Included Setup SQL is a separate reconstruction aid, not an automatically executed restore. If account login or the whole project is lost, use the independent full database + Storage backup process below, not the in-app archive alone.

## Independent full backup job (technical administrator)

Download beston-daily-backup.sh. Install a compatible PostgreSQL client, Python 3, age, and (for off-site upload) rclone on a trusted scheduled runner. Use a direct or session-mode database connection with full backup READ permission, not the transaction pooler or a browser publishable key. The script uses libpq environment variables PGHOST, PGPORT, PGDATABASE, PGUSER, PGPASSWORD and PGSSLMODE=require; keep credentials in the runner's secret manager. Use SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY for Storage export only. Never put these in VITE variables, browser code, logs or a repository.

Set BACKUP_DIR to a private local folder, AGE_RECIPIENT to your age PUBLIC recipient key, and BACKUP_REMOTE to a preconfigured rclone off-site folder (optional). Keep the corresponding PRIVATE decryption key offline. Add the downloaded script to the trusted runner; test it manually once, then schedule it, e.g. cron `0 20 * * * /secure/beston-daily-backup.sh` (20:00 UTC = 01:30 IST). Set failure notifications in the scheduler. Do not paste secret values into cron or commit them.

The script makes a dated custom-format pg_dump including all readable database schemas (including auth rows and Storage metadata), downloads actual files from all Storage buckets through the authenticated Storage API, produces SHA-256 checksums, and age-encrypts the package. It updates a latest-success pointer only after successful local encryption and optional verified off-site upload. It never deletes prior backups. It exits on any missing table/object permission or interrupted transfer rather than calling an incomplete copy successful. It does not export PostgreSQL cluster roles/passwords or provider project configuration; document/recreate those separately. RLS policies/triggers/functions in the dumped schema must be reviewed for the target hosted environment.

Database and Storage do not share a snapshot. Run during a quiet period or temporarily pause uploads/deletions for a fully aligned file copy. Keep immutable product photos and check linked-image availability during recovery. Large projects should use provider-native physical backups and object-store versioning rather than a browser archive.

## Full disaster recovery (technical administrator)

1. Preserve the damaged project, pause writes, and take a final pre-recovery copy if possible. Do not overwrite the only remaining copy.
2. Choose a verified dated backup from BEFORE corruption. Decrypt with `age --decrypt --identity /secure/private-key.txt --output backup.tar BACKUP.tar.age`; unpack into a NEW private directory and run `sha256sum --check checksums.sha256` there.
3. Provision an isolated replacement project. Review dump contents with `pg_restore --list database.dump`. Follow the provider's documented hosted-project migration/restore procedure for public/auth/storage schemas; do not blindly overwrite hosted system schemas or disable RLS. A custom dump is restored with pg_restore, not by pasting it into the SQL Editor. Recreate required roles/extensions/settings and configure authentication email/OAuth, secrets, scheduled jobs, and site URLs separately.
4. Use a reviewed pg_restore invocation against the ISOLATED target, typically `pg_restore --no-owner --no-acl --exit-on-error --single-transaction --dbname="$RECOVERY_DATABASE_URL" database.dump` after resolving hosted-schema compatibility. Preserve/reapply required grants and function ownership; --no-acl intentionally does not restore original grants. Your administrator must verify auth/Storage system compatibility before proceeding.
5. Upload the exported Storage file bytes to matching bucket/path names with the correct public/private bucket settings and owner policies. Metadata rows alone do not restore the files. Update stored Storage URLs if the project domain changes, including invoice snapshots when appropriate, while retaining archived originals.
6. Verify sign-in, every company, invoice/ledger/stock reconciliation, online orders/reservations, photos, logo, QR and private/public permissions. Compare against the backup manifest, not only a screen that appears to load. Test invoice printing.
7. Only after verification reconnect Bestonconnect to the replacement project and resume writes. Retain the old project and dated backups until the recovery is confirmed.
