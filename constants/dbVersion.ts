// constants/dbVersion.ts
// Three-part schemaVersion alignment (Phase 4 v1.38 STEP 21, FIX-P4-BACKUP-4 / FIX-P4-SCHEMAVER-1):
// Matches 0006 migration (schema_version.current_version = 11) and BackupEnvelope.schemaVersion = 11.
export const SCHEMA_VERSION = 11;

export const BACKUP_SCHEMA_VERSION = 11;
