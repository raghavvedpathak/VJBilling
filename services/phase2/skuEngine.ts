// services/phase2/skuEngine.ts — Phase 2 v2.59 Canonical Implementation
// Implements FIX-SKU-PREFIX-1 (v1.34/v1.41), SKU-DEDUP-1 (v1.43), FIX-P2-GENSKU-ENTRYDATE-1 (v2.40),
// FIX-RUN-1 (v2.41), FIX-SKU-FIRMSCOPE-1 (v2.42).
// GAP-I6 (v1.73): formatSKUDisplay() lives strictly in utils/skuDisplay.ts — never in services/.

import { format, parseISO } from 'date-fns';
import { eq, and } from 'drizzle-orm';
import { sequenceCounters, items } from '@/db/schema';
import type { DrizzleTransaction, Design, SequenceCounter, Metal } from '@/types/phase2/phase2.types';
import { now } from '@/utils/now';
import { ERR } from '@/constants/errorCodes';

// 1-word: first 3 characters. 2-word: word1[0] + word2[0:3]. No metal-word skip (v1.41).
export function generateDesignPrefix(designName: string, _metal?: Metal): string {
  const words = designName.trim().toUpperCase().split(/\s+/).filter((w) => w.length > 0);
  if (words.length === 0 || words.length > 2) throw new Error(ERR.DESIGN_NAME_INVALID);

  const [word1, word2] = words;
  if (words.length === 1) {
    return word1.slice(0, 3);
  }
  return word1[0] + word2.slice(0, 3);
}

// Synchronous — MUST run inside an active safeTransaction() callback.
// FIX-P2-GENSKU-ENTRYDATE-1 (v2.40): entryDate (YYYY-MM-DD) is required; derives mmyy & year from it.
// Sequence: Global per firm per month. Key = '{firmId}_{MMYY}'. 4-digit zero-padded.
export function generateSKU(
  tx: DrizzleTransaction,
  design: Design,
  firmId: string,
  entryDate: string
): string {
  const metalCode = design.metal === 'GOLD' ? 'G' : 'S';
  const desPrefix = generateDesignPrefix(design.name, design.metal);

  const targetDate = parseISO(entryDate);
  if (isNaN(targetDate.getTime())) {
    throw new Error(ERR.SKU_GENERATION_FAILED);
  }

  const mmyy = format(targetDate, 'MMyy');
  const counterId = `${firmId}_${mmyy}`;

  const existing = tx
    .select()
    .from(sequenceCounters)
    .where(eq(sequenceCounters.id, counterId))
    .get();

  let nextSeq: number;

  if (!existing) {
    tx.insert(sequenceCounters)
      .values({
        id: counterId,
        firmId,
        month: mmyy,
        year: format(targetDate, 'yyyy'),
        currentSeq: 1,
        lastUsedAt: now(),
      })
      .run();
    nextSeq = 1;
  } else {
    nextSeq = (existing as SequenceCounter).currentSeq + 1;
    tx.update(sequenceCounters)
      .set({ currentSeq: nextSeq, lastUsedAt: now() })
      .where(eq(sequenceCounters.id, counterId))
      .run();
  }

  const seq = String(nextSeq).padStart(4, '0');
  const sku = `${metalCode}${desPrefix}${mmyy}${seq}`;

  // Pre-generation duplicate check with up to 3 retries (SKU-DEDUP-1 v1.43)
  // Scoped strictly to firmId per RED-9 & FIX-SKU-FIRMSCOPE-1 (v2.42)
  const MAX_SKU_RETRIES = 3;
  let candidate = sku;
  let retrySeq = nextSeq;

  for (let attempt = 0; attempt < MAX_SKU_RETRIES; attempt++) {
    const collision = tx
      .select({ id: items.id })
      .from(items)
      .where(and(eq(items.sku, candidate), eq(items.firmId, firmId)))
      .get();

    if (!collision) break;

    retrySeq += 1;
    tx.update(sequenceCounters)
      .set({ currentSeq: retrySeq, lastUsedAt: now() })
      .where(eq(sequenceCounters.id, counterId))
      .run();

    candidate = `${metalCode}${desPrefix}${mmyy}${String(retrySeq).padStart(4, '0')}`;
  }

  const stillExists = tx
    .select({ id: items.id })
    .from(items)
    .where(and(eq(items.sku, candidate), eq(items.firmId, firmId)))
    .get();

  if (stillExists) throw new Error(ERR.SKU_GENERATION_FAILED);

  return candidate;
}

export const skuEngine = {
  generateDesignPrefix,
  generateSKU,
};
