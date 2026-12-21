// hooks/useAutoBackupTrigger.ts — Phase 1 v8.2 Canonical Hook (FIX-V745-3, FIX-V82-2)
// Mounted by the Dashboard screen ONLY. Uses requestIdleCallback (InteractionManager removed in RN 0.87).

import { useCallback } from 'react';
import { AppState } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { runAutoBackupIfDue } from '@/services/phase1/autoBackupService';

type IdleHost = typeof globalThis & {
  requestIdleCallback?: (cb: () => void) => number;
  cancelIdleCallback?: (id: number) => void;
};

function runWhenIdle(callback: () => void): () => void {
  const host = globalThis as IdleHost;
  if (typeof host.requestIdleCallback === 'function') {
    const handle = host.requestIdleCallback(() => callback());
    return () => {
      if (typeof host.cancelIdleCallback === 'function') {
        cancelIdleCallback(handle);
      }
    };
  }
  const timer = setTimeout(callback, 1);
  return () => clearTimeout(timer);
}

export function useAutoBackupTrigger(): void {
  useFocusEffect(
    useCallback(() => {
      let timer: ReturnType<typeof setTimeout> | null = null;
      let cancelIdle: (() => void) | null = null;

      const arm = (trigger: 'BOOT' | 'RESUME') => {
        if (timer) clearTimeout(timer);
        if (cancelIdle) {
          cancelIdle();
          cancelIdle = null;
        }
        timer = setTimeout(() => {
          cancelIdle = runWhenIdle(() => {
            void runAutoBackupIfDue(trigger);
          });
        }, 3000);
      };

      arm('BOOT');

      const sub = AppState.addEventListener('change', (s) => {
        if (s === 'active') {
          arm('RESUME');
        } else {
          if (timer) {
            clearTimeout(timer);
            timer = null;
          }
          if (cancelIdle) {
            cancelIdle();
            cancelIdle = null;
          }
        }
      });

      return () => {
        sub.remove();
        if (timer) clearTimeout(timer);
        if (cancelIdle) cancelIdle();
      };
    }, [])
  );
}

export default useAutoBackupTrigger;
