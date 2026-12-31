// components/phase3/InvoicePreviewModal.tsx — Phase 3 Invoice Preview Gate (v5.80)
// LOCKED UX CONTRACT (STEP 7A): UI MUST display previewInvoice() output BEFORE postInvoice().
// Displays whole-value single-group GST, discount BEFORE GST, old metal AFTER GST,
// round-off, per-line calculated amounts, and OLD_METAL_EXCESS refund notice.

import React from 'react';
import {
  View,
  Text,
  Modal,
  ScrollView,
  TouchableOpacity,
  StyleSheet,
  ActivityIndicator,
} from 'react-native';
import { FileCheck, X, ShieldCheck } from 'lucide-react-native';
import type { SaleInvoiceWithItems, InvoiceCalculation } from '@/types/phase3/phase3.types';
import { formatPaiseToRupees, getCurrencySymbol } from '@/utils/currency';

export interface InvoicePreviewModalProps {
  visible: boolean;
  invoice: SaleInvoiceWithItems | null;
  customerName?: string | undefined;
  customerMobile?: string | undefined;
  calculation: InvoiceCalculation | null;
  onClose: () => void;
  onConfirmPost: () => void;
  isPosting?: boolean | undefined;
}

function formatBps(bps: number): string {
  return (bps / 100).toFixed(2).replace(/\.?0+$/, '');
}

export const InvoicePreviewModal: React.FC<InvoicePreviewModalProps> = ({
  visible,
  invoice,
  customerName,
  customerMobile,
  calculation,
  onClose,
  onConfirmPost,
  isPosting = false,
}) => {
  if (!visible || !invoice) return null;

  const invoiceType = calculation?.invoiceType ?? invoice.invoiceType ?? 'TAX_INVOICE';
  const isBillOfSupply = invoiceType === 'BILL_OF_SUPPLY';
  const typeLabel = isBillOfSupply ? 'BILL OF SUPPLY' : 'TAX INVOICE';
  const currencySymbol = getCurrencySymbol();

  const hasSilverLine = invoice.items.some((it) => it.metal === 'SILVER');
  const metalValuePaise =
    calculation?.metalValuePaise ??
    invoice.items.reduce((sum, it) => sum + (it.metalValuePaise ?? 0), 0);
  const makingChargesPaise = calculation?.makingChargesPaise ?? invoice.makingChargesPaise ?? 0;
  const stoneAmtPaise = calculation?.stoneAmtPaise ?? invoice.stoneAmtPaise ?? 0;
  const grossValuePaise =
    calculation?.grossValuePaise ?? metalValuePaise + makingChargesPaise + stoneAmtPaise;
  const discountPaise = calculation?.discountPaise ?? invoice.discountPaise ?? 0;
  const taxableValuePaise =
    calculation?.taxableValuePaise ?? invoice.taxableValuePaise ?? Math.max(0, grossValuePaise - discountPaise);
  const cgstPaise = calculation?.cgstPaise ?? invoice.cgstPaise ?? 0;
  const sgstPaise = calculation?.sgstPaise ?? invoice.sgstPaise ?? 0;
  const totalGstPaise = calculation?.totalGstPaise ?? cgstPaise + sgstPaise;
  const invoiceTotalPaise = calculation?.invoiceTotalPaise ?? taxableValuePaise + totalGstPaise;
  const oldMetalDeductionPaise =
    calculation?.oldMetalDeductionPaise ?? invoice.oldMetalDeductionPaise ?? 0;
  const roundOffPaise = calculation?.roundOffPaise ?? invoice.roundOffPaise ?? 0;
  const netPayablePaise = calculation?.netPayablePaise ?? invoice.netPayablePaise ?? 0;
  const isOldMetalExcess =
    calculation?.excessType === 'OLD_METAL_EXCESS' || netPayablePaise < 0;

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <View style={styles.overlay}>
        <View style={styles.modalCard}>
          {/* Header */}
          <View style={styles.header}>
            <View style={styles.headerTitleRow}>
              <FileCheck size={20} color="#D97706" />
              <Text style={styles.headerTitle}>Invoice Preview</Text>
              <View
                style={[
                  styles.typeBadge,
                  isBillOfSupply ? styles.typeBadgeSupply : styles.typeBadgeTax,
                ]}
              >
                <Text
                  style={[
                    styles.typeBadgeText,
                    isBillOfSupply ? styles.typeBadgeSupplyText : styles.typeBadgeTaxText,
                  ]}
                >
                  {typeLabel}
                </Text>
              </View>
            </View>
            <TouchableOpacity onPress={onClose} disabled={isPosting} style={styles.closeBtn}>
              <X size={20} color="#64748B" />
            </TouchableOpacity>
          </View>

          <ScrollView style={styles.scrollContent} showsVerticalScrollIndicator={false}>
            {/* Customer & Rate Details */}
            <View style={styles.sectionCard}>
              <Text style={styles.sectionLabel}>CUSTOMER DETAILS</Text>
              <Text
                style={[
                  styles.customerName,
                  !invoice.customerId && !customerName ? { color: '#DC2626' } : null,
                ]}
              >
                {customerName || (invoice.customerId ? 'Selected Customer' : 'Customer Required')}
              </Text>
              {customerMobile ? (
                <Text style={styles.customerSub}>Mobile: {customerMobile}</Text>
              ) : null}
              <Text style={styles.customerSub}>Date: {invoice.invoiceDate}</Text>
              <Text style={styles.customerSub}>
                Gold Rate: {currencySymbol}
                {((invoice.metalRatePaisePerGram || 0) / 100).toFixed(2)} /g
                {invoice.isManualRate ? ' (Manual Override)' : ' (Daily Rate)'}
              </Text>
              {hasSilverLine && invoice.silverRatePaisePerGram ? (
                <Text style={styles.customerSub}>
                  Silver Rate: {currencySymbol}
                  {(invoice.silverRatePaisePerGram / 100).toFixed(2)} /g
                </Text>
              ) : null}
            </View>

            {/* Line Items */}
            <View style={styles.sectionCard}>
              <Text style={styles.sectionLabel}>ITEMS BREAKDOWN ({invoice.items.length})</Text>
              {invoice.items.map((item, idx) => {
                const lineCalc = calculation?.lines?.[idx];
                const isLoose = item.lineType === 'LOOSE_LOT';
                const weightDisplay = isLoose
                  ? `${item.qtySold ?? 1} pcs / ${((item.weightSoldMg ?? 0) / 1000).toFixed(3)} g`
                  : `${((item.netWeightMg ?? item.grossWeightMg ?? 0) / 1000).toFixed(3)} g (${item.sku || item.huid || 'No SKU'})`;

                const lineMetal = lineCalc?.metalValuePaise ?? item.metalValuePaise;
                const lineMaking = lineCalc?.makingChargesPaise ?? item.makingChargesPaise;
                const lineStone = lineCalc?.stoneAmountPaise ?? item.stoneAmountPaise;
                const lineTotal = lineCalc?.lineTotalPaise ?? item.lineTotalPaise;

                return (
                  <View key={item.id || idx} style={styles.itemRow}>
                    <View style={styles.itemColLeft}>
                      <Text style={styles.itemNameText}>{item.itemName}</Text>
                      <Text style={styles.itemMetaText}>
                        {weightDisplay} · {item.metal}
                      </Text>
                      {item.bookingId && item.bookedFineMg > 0 ? (
                        <Text style={styles.bookingMetaText}>
                          Booked: {(item.bookedFineMg / 1000).toFixed(3)} g fine
                        </Text>
                      ) : null}
                    </View>
                    <View style={styles.itemColRight}>
                      <Text style={styles.itemTotalText}>{formatPaiseToRupees(lineTotal)}</Text>
                      <Text style={styles.itemSubText}>
                        Metal: {formatPaiseToRupees(lineMetal)} + Making:{' '}
                        {formatPaiseToRupees(lineMaking)}
                        {lineStone > 0 ? ` + Stone: ${formatPaiseToRupees(lineStone)}` : ''}
                      </Text>
                    </View>
                  </View>
                );
              })}
            </View>

            {/* Accounting Summary (Exact STEP 8 Order) */}
            <View style={styles.sectionCard}>
              <Text style={styles.sectionLabel}>FINANCIAL SUMMARY</Text>

              <View style={styles.calcRow}>
                <Text style={styles.calcLabel}>Metal Value</Text>
                <Text style={styles.calcValue}>{formatPaiseToRupees(metalValuePaise)}</Text>
              </View>

              <View style={styles.calcRow}>
                <Text style={styles.calcLabel}>Making Charges</Text>
                <Text style={styles.calcValue}>{formatPaiseToRupees(makingChargesPaise)}</Text>
              </View>

              {stoneAmtPaise > 0 && (
                <View style={styles.calcRow}>
                  <Text style={styles.calcLabel}>Stone Charges (Taxable)</Text>
                  <Text style={styles.calcValue}>{formatPaiseToRupees(stoneAmtPaise)}</Text>
                </View>
              )}

              {discountPaise > 0 && (
                <>
                  <View style={[styles.calcRow, styles.calcRowSub]}>
                    <Text style={styles.calcLabel}>Gross Value</Text>
                    <Text style={styles.calcValue}>{formatPaiseToRupees(grossValuePaise)}</Text>
                  </View>
                  <View style={styles.calcRow}>
                    <Text style={[styles.calcLabel, { color: '#059669' }]}>
                      Discount (Before GST)
                    </Text>
                    <Text style={[styles.calcValue, { color: '#059669' }]}>
                      - {formatPaiseToRupees(discountPaise)}
                    </Text>
                  </View>
                </>
              )}

              <View style={[styles.calcRow, styles.calcRowSub]}>
                <Text style={styles.calcLabelBold}>Taxable Value</Text>
                <Text style={styles.calcValueBold}>{formatPaiseToRupees(taxableValuePaise)}</Text>
              </View>

              {!isBillOfSupply && (
                <>
                  <View style={styles.calcRow}>
                    <Text style={styles.calcLabel}>
                      CGST ({formatBps(calculation?.cgstBps ?? 0)}%)
                    </Text>
                    <Text style={styles.calcValue}>{formatPaiseToRupees(cgstPaise)}</Text>
                  </View>

                  <View style={styles.calcRow}>
                    <Text style={styles.calcLabel}>
                      SGST ({formatBps(calculation?.sgstBps ?? 0)}%)
                    </Text>
                    <Text style={styles.calcValue}>{formatPaiseToRupees(sgstPaise)}</Text>
                  </View>

                  <View style={[styles.calcRow, styles.calcRowSub]}>
                    <Text style={styles.calcLabelBold}>Invoice Total (Incl. GST)</Text>
                    <Text style={styles.calcValueBold}>
                      {formatPaiseToRupees(invoiceTotalPaise)}
                    </Text>
                  </View>
                </>
              )}

              {oldMetalDeductionPaise > 0 && (
                <View style={styles.calcRow}>
                  <Text style={[styles.calcLabel, { color: '#059669' }]}>
                    Old Metal Exchange (After GST)
                  </Text>
                  <Text style={[styles.calcValue, { color: '#059669' }]}>
                    - {formatPaiseToRupees(oldMetalDeductionPaise)}
                  </Text>
                </View>
              )}

              {roundOffPaise !== 0 && (
                <View style={styles.calcRow}>
                  <Text style={styles.calcLabel}>Round Off</Text>
                  <Text style={styles.calcValue}>
                    {roundOffPaise < 0 ? '- ' : '+ '}
                    {formatPaiseToRupees(Math.abs(roundOffPaise))}
                  </Text>
                </View>
              )}

              <View style={[styles.calcRow, styles.netRow]}>
                <Text style={styles.netLabel}>
                  {isOldMetalExcess ? 'REFUNDABLE EXCESS' : 'NET PAYABLE'}
                </Text>
                <Text style={[styles.netValue, isOldMetalExcess ? { color: '#059669' } : null]}>
                  {isOldMetalExcess
                    ? formatPaiseToRupees(Math.abs(netPayablePaise))
                    : formatPaiseToRupees(netPayablePaise)}
                </Text>
              </View>

              {isOldMetalExcess && (
                <Text style={styles.excessHint}>
                  Old metal value exceeds invoice total. Choose Pay Now or Pay Later before posting.
                </Text>
              )}
            </View>

            {/* Immutability Notice */}
            <View style={styles.warningBox}>
              <ShieldCheck size={16} color="#B45309" style={{ marginRight: 8, marginTop: 2 }} />
              <Text style={styles.warningText}>
                Review all quantities, purities, weights, discounts, and GST carefully. After
                confirmation, items transition atomically and the invoice becomes strictly
                immutable.
              </Text>
            </View>
          </ScrollView>

          {/* Footer Actions */}
          <View style={styles.footer}>
            <TouchableOpacity
              style={styles.cancelButton}
              onPress={onClose}
              disabled={isPosting}
              activeOpacity={0.7}
            >
              <Text style={styles.cancelButtonText}>Back to Edit</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.confirmButton, isPosting && styles.confirmButtonDisabled]}
              onPress={onConfirmPost}
              disabled={isPosting}
              activeOpacity={0.7}
            >
              {isPosting ? (
                <ActivityIndicator size="small" color="#FFFFFF" />
              ) : (
                <Text style={styles.confirmButtonText}>Confirm & Post Invoice</Text>
              )}
            </TouchableOpacity>
          </View>
        </View>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.65)',
    justifyContent: 'center',
    padding: 16,
  },
  modalCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    maxHeight: '90%',
    overflow: 'hidden',
    shadowColor: '#000',
    shadowOpacity: 0.2,
    shadowOffset: { width: 0, height: 10 },
    shadowRadius: 20,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingVertical: 16,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
  },
  headerTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  headerTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: '#0F172A',
  },
  typeBadge: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 6,
  },
  typeBadgeTax: {
    backgroundColor: '#EFF6FF',
  },
  typeBadgeTaxText: {
    color: '#2563EB',
  },
  typeBadgeSupply: {
    backgroundColor: '#F3F4F6',
  },
  typeBadgeText: {
    fontSize: 10,
    fontWeight: '800',
  },
  typeBadgeSupplyText: {
    color: '#4B5563',
  },
  closeBtn: {
    padding: 6,
  },
  scrollContent: {
    padding: 16,
  },
  sectionCard: {
    backgroundColor: '#F8FAFC',
    borderRadius: 12,
    padding: 14,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  sectionLabel: {
    fontSize: 11,
    fontWeight: '800',
    color: '#64748B',
    letterSpacing: 0.8,
    marginBottom: 8,
  },
  customerName: {
    fontSize: 16,
    fontWeight: '800',
    color: '#0F172A',
  },
  customerSub: {
    fontSize: 12,
    color: '#475569',
    marginTop: 2,
    fontWeight: '500',
  },
  itemRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
  },
  itemColLeft: {
    flex: 1,
    paddingRight: 8,
  },
  itemColRight: {
    alignItems: 'flex-end',
  },
  itemNameText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#1E293B',
  },
  itemMetaText: {
    fontSize: 11,
    color: '#64748B',
    marginTop: 1,
  },
  bookingMetaText: {
    fontSize: 10.5,
    color: '#2563EB',
    fontWeight: '700',
    marginTop: 2,
  },
  itemTotalText: {
    fontSize: 13,
    fontWeight: '800',
    color: '#0F172A',
  },
  itemSubText: {
    fontSize: 10,
    color: '#94A3B8',
    marginTop: 1,
    textAlign: 'right',
  },
  calcRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 4,
  },
  calcRowSub: {
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
    marginTop: 4,
    paddingTop: 6,
  },
  calcLabel: {
    fontSize: 12,
    color: '#475569',
    fontWeight: '500',
  },
  calcValue: {
    fontSize: 12,
    color: '#0F172A',
    fontWeight: '700',
  },
  calcLabelBold: {
    fontSize: 12,
    color: '#0F172A',
    fontWeight: '700',
  },
  calcValueBold: {
    fontSize: 12,
    color: '#0F172A',
    fontWeight: '800',
  },
  netRow: {
    marginTop: 10,
    paddingTop: 10,
    borderTopWidth: 2,
    borderTopColor: '#CBD5E1',
    alignItems: 'center',
  },
  netLabel: {
    fontSize: 14,
    fontWeight: '900',
    color: '#0F172A',
    letterSpacing: 0.6,
  },
  netValue: {
    fontSize: 18,
    fontWeight: '900',
    color: '#D97706',
  },
  excessHint: {
    fontSize: 11,
    color: '#047857',
    fontWeight: '600',
    marginTop: 6,
  },
  warningBox: {
    flexDirection: 'row',
    backgroundColor: '#FFFBEB',
    borderWidth: 1,
    borderColor: '#FDE68A',
    borderRadius: 10,
    padding: 12,
    marginBottom: 8,
  },
  warningText: {
    flex: 1,
    fontSize: 11,
    color: '#92400E',
    lineHeight: 16,
    fontWeight: '500',
  },
  footer: {
    flexDirection: 'row',
    gap: 12,
    padding: 16,
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
    backgroundColor: '#FFFFFF',
  },
  cancelButton: {
    flex: 1,
    height: 48,
    borderWidth: 1.5,
    borderColor: '#CBD5E1',
    borderRadius: 12,
    justifyContent: 'center',
    alignItems: 'center',
  },
  cancelButtonText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#475569',
  },
  confirmButton: {
    flex: 2,
    height: 48,
    backgroundColor: '#D97706',
    borderRadius: 12,
    justifyContent: 'center',
    alignItems: 'center',
    shadowColor: '#D97706',
    shadowOpacity: 0.3,
    shadowOffset: { width: 0, height: 4 },
    shadowRadius: 8,
  },
  confirmButtonDisabled: {
    backgroundColor: '#94A3B8',
  },
  confirmButtonText: {
    fontSize: 14,
    fontWeight: '900',
    color: '#FFFFFF',
    letterSpacing: 0.4,
  },
});
