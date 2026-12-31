// repositories/phase3/metalBookingRepository.ts — Phase 3 Metal Rate Booking Repository (v5.80)
// STEP 11E (FEAT-RATEBOOK-1 v5.70 / FIX-P3-RATEBASIS-1 v5.71):
// Strictly APPEND-ONLY & SYNCHRONOUS. Open quantities and positions are always derived from events
// across ALL FYs (bookings carry across FY close without FY filtering).

import * as Crypto from 'expo-crypto';
import { eq, and, asc, desc, sql } from 'drizzle-orm';
import db, { db as dbNamed } from '@/db/client';
import { metalBookings, metalBookingEvents } from '@/db/schema/phase3_money_truth';
import type {
  BookingPartyType,
  BookingPositionSummary,
  MetalBooking,
  MetalBookingEvent,
  MetalType,
  NewMetalBooking,
  NewMetalBookingEvent,
} from '@/types/phase3/phase3.types';
import { now } from '@/utils/now';

function getDb(customTx?: any): any {
  if (customTx && typeof customTx === 'object' && typeof customTx.select === 'function') {
    return customTx;
  }
  const fallback = dbNamed || db;
  return (fallback as any)?.db ? (fallback as any).db : fallback;
}

export const metalBookingRepository = {
  /**
   * Inserts a new metal_bookings row (APPEND-ONLY).
   */
  insertBooking(tx: any, data: NewMetalBooking): MetalBooking {
    const conn = getDb(tx);
    const record: MetalBooking = {
      id: data.id || Crypto.randomUUID(),
      firmId: data.firmId,
      fyId: data.fyId,
      bookingNumber: data.bookingNumber,
      partyType: data.partyType,
      partyId: data.partyId,
      metal: data.metal,
      fineWeightMg: data.fineWeightMg,
      rateBasis: data.rateBasis,
      ratePaisePerGram: data.ratePaisePerGram,
      taxGroupId: data.taxGroupId ?? null,
      bookingDate: data.bookingDate,
      dueDate: data.dueDate ?? null,
      linkedBookingId: data.linkedBookingId ?? null,
      notes: data.notes ?? null,
      createdAt: data.createdAt || now(),
    };

    conn.insert(metalBookings).values(record).run();
    return record;
  },

  /**
   * Inserts a FULFILLED or CANCELLED booking event (APPEND-ONLY).
   */
  insertEvent(tx: any, data: NewMetalBookingEvent): MetalBookingEvent {
    const conn = getDb(tx);
    const record: MetalBookingEvent = {
      id: data.id || Crypto.randomUUID(),
      firmId: data.firmId,
      bookingId: data.bookingId,
      type: data.type,
      fineWeightMg: data.fineWeightMg,
      saleInvoiceId: data.saleInvoiceId ?? null,
      saleInvoiceItemId: data.saleInvoiceItemId ?? null,
      purchaseInvoiceId: data.purchaseInvoiceId ?? null,
      eventDate: data.eventDate,
      reason: data.reason ?? null,
      createdAt: data.createdAt || now(),
    };

    conn.insert(metalBookingEvents).values(record).run();
    return record;
  },

  /**
   * Fetches a booking by (firmId, id). Returns null if absent or belongs to another firm.
   */
  getById(firmId: string, bookingId: string, customTx?: any): MetalBooking | null {
    if (!firmId || !bookingId) return null;
    const conn = getDb(customTx);
    const row = conn
      .select()
      .from(metalBookings)
      .where(and(eq(metalBookings.firmId, firmId), eq(metalBookings.id, bookingId)))
      .get();
    return (row as MetalBooking) || null;
  },

  /**
   * Lists all bookings for a firm (optionally filtered by partyType / partyId / metal).
   */
  listByFirm(
    firmId: string,
    filters?: { partyType?: BookingPartyType; partyId?: string; metal?: MetalType },
    customTx?: any
  ): MetalBooking[] {
    if (!firmId) return [];
    const conn = getDb(customTx);
    const conditions = [eq(metalBookings.firmId, firmId)];
    if (filters?.partyType) conditions.push(eq(metalBookings.partyType, filters.partyType));
    if (filters?.partyId) conditions.push(eq(metalBookings.partyId, filters.partyId));
    if (filters?.metal) conditions.push(eq(metalBookings.metal, filters.metal));

    return conn
      .select()
      .from(metalBookings)
      .where(and(...conditions))
      .orderBy(desc(metalBookings.createdAt))
      .all() as MetalBooking[];
  },

  /**
   * Lists all supplier bookings covering a specific customer booking.
   */
  listLinkedSupplierBookings(
    firmId: string,
    customerBookingId: string,
    customTx?: any
  ): MetalBooking[] {
    if (!firmId || !customerBookingId) return [];
    const conn = getDb(customTx);
    return conn
      .select()
      .from(metalBookings)
      .where(
        and(
          eq(metalBookings.firmId, firmId),
          eq(metalBookings.partyType, 'SUPPLIER'),
          eq(metalBookings.linkedBookingId, customerBookingId)
        )
      )
      .orderBy(asc(metalBookings.createdAt))
      .all() as MetalBooking[];
  },

  /**
   * Lists all FULFILLED / CANCELLED events for a booking.
   */
  getEventsByBookingId(bookingId: string, customTx?: any): MetalBookingEvent[] {
    if (!bookingId) return [];
    const conn = getDb(customTx);
    return conn
      .select()
      .from(metalBookingEvents)
      .where(eq(metalBookingEvents.bookingId, bookingId))
      .orderBy(asc(metalBookingEvents.createdAt))
      .all() as MetalBookingEvent[];
  },

  /**
   * Returns distinct saleInvoiceIds that fulfilled this booking (used by STEP 11E cash limit check).
   */
  getFulfillingSaleInvoiceIds(firmId: string, bookingId: string, customTx?: any): string[] {
    const conn = getDb(customTx);
    const rows = conn
      .select({ saleInvoiceId: metalBookingEvents.saleInvoiceId })
      .from(metalBookingEvents)
      .where(
        and(
          eq(metalBookingEvents.firmId, firmId),
          eq(metalBookingEvents.bookingId, bookingId),
          eq(metalBookingEvents.type, 'FULFILLED')
        )
      )
      .all();

    const ids = new Set<string>();
    for (const r of rows) {
      if (r.saleInvoiceId) ids.add(r.saleInvoiceId);
    }
    return Array.from(ids);
  },

  /**
   * Derives fulfilledMg, cancelledMg, and openMg for a booking across ALL FYs.
   */
  getEventTotals(
    bookingId: string,
    customTx?: any
  ): { fulfilledMg: number; cancelledMg: number; totalClosedMg: number } {
    const conn = getDb(customTx);
    const row = conn
      .select({
        fulfilledMg: sql<number>`COALESCE(SUM(CASE WHEN ${metalBookingEvents.type} = 'FULFILLED' THEN ${metalBookingEvents.fineWeightMg} ELSE 0 END), 0)`,
        cancelledMg: sql<number>`COALESCE(SUM(CASE WHEN ${metalBookingEvents.type} = 'CANCELLED' THEN ${metalBookingEvents.fineWeightMg} ELSE 0 END), 0)`,
      })
      .from(metalBookingEvents)
      .where(eq(metalBookingEvents.bookingId, bookingId))
      .get();

    const fulfilledMg = Number(row?.fulfilledMg ?? 0);
    const cancelledMg = Number(row?.cancelledMg ?? 0);
    return {
      fulfilledMg,
      cancelledMg,
      totalClosedMg: fulfilledMg + cancelledMg,
    };
  },

  /**
   * Derives remaining open fine weight (mg) for a booking.
   */
  getOpenMg(firmId: string, bookingId: string, customTx?: any): number {
    const booking = this.getById(firmId, bookingId, customTx);
    if (!booking) return 0;
    const { totalClosedMg } = this.getEventTotals(bookingId, customTx);
    return Math.max(0, booking.fineWeightMg - totalClosedMg);
  },

  /**
   * Derives firm-wide open customer, open supplier, and uncovered grams per metal (STEP 11E).
   */
  getPositionSummary(firmId: string, customTx?: any): BookingPositionSummary {
    const allBookings = this.listByFirm(firmId, undefined, customTx);
    const summary: BookingPositionSummary = {
      GOLD: { openCustomerMg: 0, openSupplierMg: 0, uncoveredMg: 0 },
      SILVER: { openCustomerMg: 0, openSupplierMg: 0, uncoveredMg: 0 },
    };

    for (const b of allBookings) {
      const { totalClosedMg } = this.getEventTotals(b.id, customTx);
      const openMg = Math.max(0, b.fineWeightMg - totalClosedMg);
      if (openMg === 0) continue;

      if (b.partyType === 'CUSTOMER') {
        summary[b.metal].openCustomerMg += openMg;
      } else {
        summary[b.metal].openSupplierMg += openMg;
      }
    }

    summary.GOLD.uncoveredMg = summary.GOLD.openCustomerMg - summary.GOLD.openSupplierMg;
    summary.SILVER.uncoveredMg = summary.SILVER.openCustomerMg - summary.SILVER.openSupplierMg;

    return summary;
  },
};
