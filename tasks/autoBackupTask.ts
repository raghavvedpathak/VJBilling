// tasks/autoBackupTask.ts — Phase 1 v8.2 Canonical Background Task Definition
// Implements FIX-V746-1, FIX-V746-2, FIX-V747-2, FIX-V82-8 (unlocks encrypted MMKV before reading AB_KEYS)

import * as TaskManager from 'expo-task-manager';
import * as BackgroundTask from 'expo-background-task';
import '@/services/phase2/inventoryBackupService';
import '@/services/phase2/inventoryRestoreService';
import '@/services/phase3/billingBackupService';
import '@/services/phase3/billingRestoreService';
import '@/services/phase4/goldIntelligenceBackupService';
import '@/services/phase4/goldIntelligenceRestoreService';
import { storage, initEncryptedStorage } from '@/utils/storage';
import { assertCryptoAvailable } from '@/utils/backupCrypto';
import { openDatabase } from '@/db';
import { runAutoBackupIfDue } from '@/services/phase1/autoBackupService';
import { maybeNotifyMissed } from '@/services/phase1/backupNotificationService';
import {
  AB_KEYS,
  AUTO_BACKUP_TASK,
  isInBackupWindow,
  localDay,
} from '@/constants/autoBackup';

TaskManager.defineTask(AUTO_BACKUP_TASK, async () => {
  try {
    // FIX-V82-8: Unlock AES-256 encrypted MMKV before reading AB_KEYS in headless launch
    await initEncryptedStorage();

    if (storage.getString(AB_KEYS.enabled) !== 'true') {
      return BackgroundTask.BackgroundTaskResult.Success;
    }
    const now = new Date();
    if (!isInBackupWindow(now)) {
      await maybeNotifyMissed(now);
      return BackgroundTask.BackgroundTaskResult.Success;
    }
    if (storage.getString(AB_KEYS.lastSuccessDay) === localDay(now)) {
      return BackgroundTask.BackgroundTaskResult.Success;
    }
    await assertCryptoAvailable();
    await openDatabase(); // NO migrate(), NO full bootstrap
    const result = await runAutoBackupIfDue('BACKGROUND');
    if (result === 'FAILED') {
      return BackgroundTask.BackgroundTaskResult.Failed;
    }
    return BackgroundTask.BackgroundTaskResult.Success;
  } catch {
    return BackgroundTask.BackgroundTaskResult.Failed;
  }
});
