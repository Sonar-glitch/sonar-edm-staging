# MongoDB DB Unification Migration

This script helps migrate core user collections from one database (e.g., `test`) to another (e.g., `sonar`) within the same MongoDB cluster.

- Safe by default (DRY_RUN=true)
- Idempotent (upserts by _id)
- Optional index copy (created after data copy)
- Batched writes
- Optional per-batch transactions (majority)
- Optional preflight backup of target collections
- Post-migration count and sample verification

## Collections migrated by default
- userProfiles
- user_sound_profiles
- userPreferences
- userInteractions
- tasteCollectionProgress
- profile_rebuild_requests

## Run (dry-run)
```powershell
# Windows PowerShell
$env:MONGODB_URI="<your-uri>"
$env:SOURCE_DB="test"
$env:TARGET_DB="sonar"
$env:BACKUP_TARGET_BEFORE="false"
$env:VERIFY_COUNTS="true"
$env:SAMPLE_VERIFY="50"
node scripts/migrate-db.js
```

## Run (execute)
```powershell
# Windows PowerShell
$env:MONGODB_URI="<your-uri>"
$env:SOURCE_DB="test"
$env:TARGET_DB="sonar"
$env:DRY_RUN="false"
$env:MIGRATION_CONFIRM="YES"
$env:USE_TRANSACTIONS="true"
$env:BACKUP_TARGET_BEFORE="true"   # optional safety snapshot
$env:VERIFY_COUNTS="true"
$env:SAMPLE_VERIFY="100"
node scripts/migrate-db.js
```

## Options
- COLLECTIONS: comma-separated custom list
- BATCH_SIZE: default 1000
- COPY_INDEXES: true/false (default true)
- DROP_TARGET: true/false (default false)
- USE_TRANSACTIONS: true/false (default true)
- TX_MAX_RETRIES: number of retries for transient txn errors (default 3)
- BACKUP_TARGET_BEFORE: true/false (default false) — creates `<name>_backup_<ts>` via $out
- VERIFY_COUNTS: true/false (default true)
- SAMPLE_VERIFY: N (default 50) — sample docs checked in target
- MIGRATION_CONFIRM: must be `YES` when DRY_RUN=false

## Post-migration
1) Set `MONGODB_DB=sonar` in your environment
2) Redeploy the app
3) Verify dashboard and onboarding flows

Tip: You can re-run with DRY_RUN=true any time to verify counts.