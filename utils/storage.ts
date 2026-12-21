// utils/storage.ts — Phase 1 v8.2 (FIX-V733-10, FIX-V7411-4, FIX-V742-6, FIX-V82-8)
// Encrypted MMKV v4 Nitro storage wrapper (AES-256, Keystore-backed key) + Zustand persist adapter.
// Existing plaintext MMKV installs are migrated in-place via mmkv.encrypt() on first boot.
// In-memory fallback is restricted to Jest tests only.

import { createJSONStorage, type StateStorage } from 'zustand/middleware';
import { newMmkvKey, readMmkvKey, storeMmkvKey, deleteMmkvKey } from '@/utils/mmkvKey';

export interface StorageService extends StateStorage {
  getString: (key: string) => string | undefined;
  set: (key: string, value: boolean | string | number) => void;
  delete: (key: string) => void;
  getBoolean: (key: string) => boolean;
  getNumber: (key: string) => number | undefined;
  contains: (key: string) => boolean;
  clearAll: () => void;
  getAllKeys: () => string[];

  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
  removeItem: (key: string) => void;
}

const isTestEnv =
  typeof process !== 'undefined' &&
  (process.env?.NODE_ENV === 'test' || process.env?.JEST_WORKER_ID !== undefined);

const DEFAULT_MMKV_ID = 'mmkv.default';

let _mmkv: any = null;
let _ready = false;
let _initPromise: Promise<void> | null = null;
const _testStore: Record<string, string> = { vjbilling_device_id: 'test-device-123' };

function removeNativeKey(mmkv: any, key: string): void {
  if (typeof mmkv.remove === 'function') {
    mmkv.remove(key);
  } else if (typeof mmkv.delete === 'function') {
    mmkv.delete(key);
  }
}

async function rehydratePersistedStores(): Promise<void> {
  const loaders = [
    () => require('@/store/phase1/appSettingsStore').appSettingsStore,
    () => require('@/store/phase1/useFirmStore').useFirmStore,
    () => require('@/store/phase1/safeModeStore').safeModeStore,
    () => require('@/store/phase1/leaseStore').leaseStore,
  ];
  for (const load of loaders) {
    try {
      const store = load();
      await store?.persist?.rehydrate?.();
    } catch {}
  }
}

/**
 * FIX-V82-8: Opens or upgrades the default MMKV instance with AES-256 encryption.
 * Must be awaited in app/_layout.tsx (before PIN Gate) and in tasks/autoBackupTask.ts.
 */
export async function initEncryptedStorage(): Promise<void> {
  if (_ready) return;
  if (_initPromise) return _initPromise;

  _initPromise = (async () => {
    if (isTestEnv) {
      _ready = true;
      return;
    }

    const mmkvModule = require('react-native-mmkv');
    const createInstance = (config?: Record<string, unknown>) =>
      typeof mmkvModule.createMMKV === 'function'
        ? mmkvModule.createMMKV(config)
        : new mmkvModule.MMKV(config);

    const existingKey = await readMmkvKey();

    if (existingKey) {
      // Encrypted install: open default MMKV instance with Keystore AES-256 key
      _mmkv = createInstance({
        id: DEFAULT_MMKV_ID,
        encryptionKey: existingKey,
        encryptionType: 'AES-256',
      });
    } else {
      // First-time install OR upgrade from plaintext v8.1: open default instance and encrypt in place
      const instance = createInstance({ id: DEFAULT_MMKV_ID });
      const freshKey = newMmkvKey();

      await storeMmkvKey(freshKey);
      try {
        if (typeof instance.encrypt === 'function') {
          instance.encrypt(freshKey, 'AES-256');
        } else if (typeof instance.recrypt === 'function') {
          instance.recrypt(freshKey);
        }
      } catch (err) {
        await deleteMmkvKey().catch(() => {});
        throw err;
      }
      _mmkv = instance;
    }

    _ready = true;
    await rehydratePersistedStores();
  })().finally(() => {
    _initPromise = null;
  });

  return _initPromise;
}

export function isEncryptedStorageReady(): boolean {
  return _ready || isTestEnv;
}

export function resetStorageRuntimeState(): void {
  _mmkv = null;
  _ready = false;
  _initPromise = null;
}

function getActiveBackend(): any | null {
  if (isTestEnv) return null;
  return _mmkv;
}

const storageInstance: StorageService = {
  getString: (key) => {
    if (isTestEnv) return _testStore[key];
    const m = getActiveBackend();
    return m ? m.getString(key) : undefined;
  },
  set: (key, value) => {
    if (isTestEnv) {
      _testStore[key] = String(value);
      return;
    }
    const m = getActiveBackend();
    if (!m) {
      throw new Error('STORAGE_NOT_INITIALIZED: initEncryptedStorage() must complete before writing');
    }
    m.set(key, value);
  },
  delete: (key) => {
    if (isTestEnv) {
      delete _testStore[key];
      return;
    }
    const m = getActiveBackend();
    if (m) removeNativeKey(m, key);
  },
  getBoolean: (key) => {
    if (isTestEnv) return _testStore[key] === 'true';
    const m = getActiveBackend();
    return m ? (m.getBoolean(key) ?? false) : false;
  },
  getNumber: (key) => {
    if (isTestEnv) return _testStore[key] !== undefined ? Number(_testStore[key]) : undefined;
    const m = getActiveBackend();
    return m ? m.getNumber(key) : undefined;
  },
  contains: (key) => {
    if (isTestEnv) return key in _testStore;
    const m = getActiveBackend();
    if (!m) return false;
    return typeof m.contains === 'function' ? m.contains(key) : m.getString(key) !== undefined;
  },
  clearAll: () => {
    if (isTestEnv) {
      Object.keys(_testStore).forEach((k) => delete _testStore[k]);
      return;
    }
    const m = getActiveBackend();
    if (m && typeof m.clearAll === 'function') m.clearAll();
  },
  getAllKeys: () => {
    if (isTestEnv) return Object.keys(_testStore);
    const m = getActiveBackend();
    return m && typeof m.getAllKeys === 'function' ? m.getAllKeys() : [];
  },

  // Zustand StateStorage Contract
  getItem: (name) => {
    if (isTestEnv) return _testStore[name] ?? null;
    const m = getActiveBackend();
    return m ? (m.getString(name) ?? null) : null;
  },
  setItem: (name, value) => {
    if (isTestEnv) {
      _testStore[name] = value;
      return;
    }
    const m = getActiveBackend();
    if (m) m.set(name, value);
  },
  removeItem: (name) => {
    if (isTestEnv) {
      delete _testStore[name];
      return;
    }
    const m = getActiveBackend();
    if (m) removeNativeKey(m, name);
  },
};

export const storage = storageInstance;
export { storageInstance };

// FIX-V7411-4 & FIX-V742-6: Canonical Zustand persist storage adapter
export const persistStorage = createJSONStorage(() => storageInstance);

export default storageInstance;
