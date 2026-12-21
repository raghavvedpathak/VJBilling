// utils/mmkvKey.ts — Phase 1 v8.2 (FIX-V82-8)
// Keystore-backed 32-character (32-byte ASCII) AES-256 encryption key for react-native-mmkv v4.
// Uses expo-secure-store async API only (FIX-V741-4).

import * as SecureStore from 'expo-secure-store';
import { getRandomBytes } from 'expo-crypto';

const MMKV_KEY_NAME = 'vjbilling_mmkv_key_v1';
const OPTS = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };

// 16 random bytes as 32 lowercase hex characters = exact 32-byte max key length for MMKV AES-256.
export function newMmkvKey(): string {
  return Array.from(getRandomBytes(16), (b) => b.toString(16).padStart(2, '0')).join('');
}

export async function readMmkvKey(): Promise<string | null> {
  const k = await SecureStore.getItemAsync(MMKV_KEY_NAME, OPTS);
  return k !== null && /^[0-9a-f]{32}$/.test(k) ? k : null;
}

export async function storeMmkvKey(key: string): Promise<void> {
  await SecureStore.setItemAsync(MMKV_KEY_NAME, key, OPTS);
}

export async function deleteMmkvKey(): Promise<void> {
  await SecureStore.deleteItemAsync(MMKV_KEY_NAME, OPTS);
}
