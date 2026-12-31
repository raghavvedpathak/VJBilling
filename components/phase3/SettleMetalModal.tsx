// components/phase3/SettleMetalModal.tsx — Step 3B / 3C Karigar Settlement & Mixed Payment Modal (v5.80)
// FIX-P3-KMETAL-1 (v5.75): Separate GOLD and SILVER balances (never combined).
// FIX-P3-KCREDIT-1 (v5.74): Negative balance displayed as "Karigar credit" (cannot be settled as money).
// FIX-P3-CASHREG-1 (v5.73): Requires moneyMode + bankAccountId (for BANK/UPI) when cash/labour > 0.
// FIX-P3-MGINPUT-1 (v5.79): Grams converted via Math.round(grams * 1000) before calling services.

import React, { useState, useEffect } from 'react';
import {
  View,
  Text,
  Modal,
  TextInput,
  TouchableOpacity,
  ActivityIndicator,
  Alert,
  StyleSheet,
  ScrollView,
  KeyboardAvoidingView,
  Platform,
} from 'react-native';
import * as Haptics from 'expo-haptics';
import {
  BankAccount,
  Karigar,
  KarigarLedgerEntry,
  MetalType,
  PaymentMode,
} from '@/types/phase3/phase3.types';
import { karigarMasterService } from '@/services/phase3/karigarMasterService';
import { bankAccountService } from '@/services/phase3/bankAccountService';
import { getThemeColors } from '@/constants/theme';
import { appSettingsStore } from '@/store/phase1/appSettingsStore';
import { getUserFriendlyErrorMessage } from '@/constants/errorMessageMap';
import { getCurrencySymbol } from '@/utils/currency';
import { X, Scale, Coins, CheckCircle2 } from 'lucide-react-native';

export interface SettleMetalModalProps {
  visible: boolean;
  onClose: () => void;
  karigar: Karigar | null;
  fineBalances: { GOLD: number; SILVER: number };
  onSuccess: () => void;
}

const PAYMENT_MODES: readonly PaymentMode[] = ['CASH', 'BANK', 'UPI'];

function formatFineLabel(mg: number): string {
  const grams = (Math.abs(mg) / 1000).toFixed(3);
  return mg < 0 ? `Karigar credit: ${grams} g` : `${grams} g`;
}

export function SettleMetalModal({
  visible,
  onClose,
  karigar,
  fineBalances,
  onSuccess,
}: SettleMetalModalProps) {
  const currencySymbol = getCurrencySymbol();
  const activeTheme = appSettingsStore((s: any) => s.theme);
  const colors = getThemeColors(activeTheme);

  const themeColors = {
    surface: '#FFFFFF',
    text: colors.vjText,
    textSecondary: '#64748B',
    background: colors.vjBg,
    primary: colors.vjAccent,
    border: colors.border,
  };

  const [settleGramsText, setSettleGramsText] = useState('');
  const [ratePerGramRupees, setRatePerGramRupees] = useState('');
  const [cashRupeesText, setCashRupeesText] = useState('');
  const [moneyMode, setMoneyMode] = useState<PaymentMode>('CASH');
  const [bankAccounts, setBankAccounts] = useState<BankAccount[]>([]);
  const [selectedBankAccountId, setSelectedBankAccountId] = useState<string | null>(null);
  const [refId, setRefId] = useState('');
  const [metalOutEntries, setMetalOutEntries] = useState<KarigarLedgerEntry[]>([]);
  const [isLoadingEntries, setIsLoadingEntries] = useState(false);
  const [notes, setNotes] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (!visible || !karigar) return;

    setSettleGramsText('');
    setRatePerGramRupees('');
    setCashRupeesText('');
    setMoneyMode('CASH');
    setNotes('');
    setIsLoadingEntries(true);

    Promise.all([
      karigarMasterService.getKarigarLedgerEntries(karigar.firmId, karigar.id),
      bankAccountService.listBankAccounts(karigar.firmId),
    ])
      .then(([entries, banks]) => {
        const issues = entries.filter(
          (e) => e.type === 'METAL_OUT' && (e.metal === 'GOLD' || e.metal === 'SILVER')
        );
        setMetalOutEntries(issues);
        if (issues.length > 0) {
          const latest = issues[issues.length - 1];
          setRefId(latest.id);
          const metalKey = latest.metal as MetalType;
          const avail = Math.max(0, fineBalances[metalKey] ?? 0);
          setSettleGramsText(avail > 0 ? (avail / 1000).toFixed(3) : '');
        } else {
          setRefId('');
        }

        setBankAccounts(banks);
        const defaultBank = banks.find((b) => b.isDefault === 1) ?? banks[0] ?? null;
        setSelectedBankAccountId(defaultBank?.id ?? null);
      })
      .catch((err) => {
        console.warn('[SettleMetalModal] Error loading modal data:', err);
      })
      .finally(() => {
        setIsLoadingEntries(false);
      });
  }, [visible, karigar, fineBalances.GOLD, fineBalances.SILVER]);

  if (!karigar) return null;

  const selectedEntry = metalOutEntries.find((m) => m.id === refId.trim()) ?? null;
  const selectedMetal: MetalType =
    selectedEntry?.metal === 'SILVER' ? 'SILVER' : 'GOLD';
  const selectedMetalBalanceMg = fineBalances[selectedMetal] ?? 0;
  const maxSettleableMg = Math.max(0, selectedMetalBalanceMg);
  const maxSettleableGrams = (maxSettleableMg / 1000).toFixed(3);

  const settleGrams = parseFloat(settleGramsText) || 0;
  const settleMg = Math.round(settleGrams * 1000);
  const rateRupees = parseFloat(ratePerGramRupees) || 0;
  const ratePaise = Math.round(rateRupees * 100);
  const totalAmountPaise = Math.round((settleMg / 1000) * ratePaise);
  const totalRupees = (totalAmountPaise / 100).toLocaleString('en-IN', {
    maximumFractionDigits: 2,
    minimumFractionDigits: 2,
  });

  const cashRupees = parseFloat(cashRupeesText) || 0;
  const cashPaise = Math.round(cashRupees * 100);

  const hasMetal = settleMg > 0;
  const hasCash = cashPaise > 0;
  const isExceeding = hasMetal && settleMg > maxSettleableMg;
  const isValidMetal =
    !hasMetal || (Boolean(selectedEntry) && ratePaise > 0 && !isExceeding);
  const isValidBank =
    !hasCash || moneyMode === 'CASH' || Boolean(selectedBankAccountId);
  const isValid = (hasMetal || hasCash) && isValidMetal && isValidBank;

  const handleSettle = async () => {
    if (!isValid) return;

    setIsSubmitting(true);
    try {
      const paymentDate = new Date().toISOString().slice(0, 10);
      await karigarMasterService.recordKarigarMixedPayment({
        firmId: karigar.firmId,
        karigarId: karigar.id,
        paymentDate,
        fineWeightMg: settleMg,
        moneyAmountPaise: cashPaise,
        ...(hasMetal
          ? {
              ratePaisePerGram: ratePaise,
              linkedMetalEntryId: refId.trim(),
            }
          : {}),
        ...(hasCash
          ? {
              moneyMode,
              bankAccountId: moneyMode === 'CASH' ? null : selectedBankAccountId,
            }
          : {}),
        ...(refId.trim() ? { linkedJobWorkId: refId.trim() } : {}),
        ...(notes.trim() ? { notes: notes.trim() } : {}),
      });

      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      if (hasMetal && hasCash) {
        Alert.alert(
          'Mixed Payment Recorded',
          `Settled ${(settleMg / 1000).toFixed(3)} g fine ${selectedMetal} (${currencySymbol}${totalRupees}) and paid ${currencySymbol}${cashRupees.toLocaleString('en-IN')} (${moneyMode}).`
        );
      } else if (hasMetal) {
        Alert.alert(
          'Settlement Complete',
          `Settled ${(settleMg / 1000).toFixed(3)} g fine ${selectedMetal} into ${currencySymbol}${totalRupees}.`
        );
      } else {
        Alert.alert(
          'Labour Payment Complete',
          `Recorded ${currencySymbol}${cashRupees.toLocaleString('en-IN')} (${moneyMode}) labour payment.`
        );
      }
      onSuccess();
      onClose();
    } catch (err) {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      Alert.alert('Payment Failed', getUserFriendlyErrorMessage(err));
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        style={styles.modalOverlay}
      >
        <View
          style={[
            styles.modalCard,
            { backgroundColor: themeColors.surface, borderColor: themeColors.border },
          ]}
        >
          {/* Header */}
          <View style={styles.header}>
            <View style={{ flex: 1 }}>
              <Text style={[styles.modalTitle, { color: themeColors.text }]}>
                Settle Metal / Pay Labour
              </Text>
              <Text style={[styles.modalSubtitle, { color: themeColors.textSecondary }]}>
                {karigar.name} {karigar.speciality ? `• ${karigar.speciality}` : ''}
              </Text>
            </View>
            <TouchableOpacity
              onPress={onClose}
              style={[styles.closeBtn, { backgroundColor: themeColors.border }]}
            >
              <X size={20} color={themeColors.text} />
            </TouchableOpacity>
          </View>

          <ScrollView style={styles.body} keyboardShouldPersistTaps="handled">
            {/* Separate GOLD & SILVER Outstanding Banners (FIX-P3-KMETAL-1) */}
            <View
              style={[
                styles.balanceBanner,
                { backgroundColor: '#F59E0B15', borderColor: '#F59E0B40' },
              ]}
            >
              <Scale size={20} color="#F59E0B" />
              <View style={{ marginLeft: 12, flex: 1 }}>
                <Text style={styles.bannerLabel}>Outstanding Fine Metal (Per Metal)</Text>
                <Text style={styles.bannerValue}>GOLD: {formatFineLabel(fineBalances.GOLD)}</Text>
                <Text style={styles.bannerSubValue}>
                  SILVER: {formatFineLabel(fineBalances.SILVER)}
                </Text>
              </View>
            </View>

            {/* Linked METAL_OUT Entry Selector */}
            <View style={styles.inputGroup}>
              <Text style={[styles.inputLabel, { color: themeColors.textSecondary }]}>
                Linked Metal Issue (METAL_OUT Voucher) {hasMetal ? '*' : '(Optional)'}
              </Text>
              {isLoadingEntries ? (
                <ActivityIndicator size="small" color={themeColors.primary} style={{ marginVertical: 8 }} />
              ) : metalOutEntries.length > 0 ? (
                <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 6 }}>
                  {metalOutEntries.map((m) => {
                    const isSelected = refId === m.id;
                    return (
                      <TouchableOpacity
                        key={m.id}
                        onPress={() => {
                          setRefId(m.id);
                          const mKey = m.metal === 'SILVER' ? 'SILVER' : 'GOLD';
                          const avail = Math.max(0, fineBalances[mKey] ?? 0);
                          setSettleGramsText(avail > 0 ? (avail / 1000).toFixed(3) : '');
                        }}
                        style={{
                          paddingHorizontal: 10,
                          paddingVertical: 6,
                          borderRadius: 8,
                          marginRight: 8,
                          borderWidth: 1,
                          borderColor: isSelected ? themeColors.primary : themeColors.border,
                          backgroundColor: isSelected
                            ? `${themeColors.primary}20`
                            : themeColors.background,
                        }}
                      >
                        <Text
                          style={{
                            fontSize: 12,
                            fontWeight: isSelected ? '700' : '400',
                            color: isSelected ? themeColors.primary : themeColors.text,
                          }}
                        >
                          {m.metal} {(m.weightMg / 1000).toFixed(2)}g ({m.purityPct}%) —{' '}
                          {m.id.slice(0, 8)}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </ScrollView>
              ) : (
                <Text style={styles.helperWarning}>
                  No METAL_OUT issue entries found for this karigar. You can still record a labour
                  payment below.
                </Text>
              )}
            </View>

            {/* Settle Weight Input */}
            <View style={styles.inputGroup}>
              <View style={styles.labelRow}>
                <Text style={[styles.inputLabel, { color: themeColors.textSecondary, marginBottom: 0 }]}>
                  Fine {selectedMetal} Weight to Settle (Grams)
                </Text>
                <TouchableOpacity
                  onPress={() => setSettleGramsText(maxSettleableGrams)}
                >
                  <Text style={[styles.maxLink, { color: themeColors.primary }]}>
                    Max ({maxSettleableGrams}g)
                  </Text>
                </TouchableOpacity>
              </View>
              <View
                style={[
                  styles.inputBox,
                  {
                    backgroundColor: themeColors.background,
                    borderColor: isExceeding ? '#EF4444' : themeColors.border,
                  },
                ]}
              >
                <TextInput
                  style={[styles.textInput, { color: themeColors.text }]}
                  placeholder="0.000"
                  placeholderTextColor={themeColors.textSecondary}
                  keyboardType="numeric"
                  value={settleGramsText}
                  onChangeText={setSettleGramsText}
                />
                <Text style={[styles.unitText, { color: themeColors.textSecondary }]}>grams</Text>
              </View>
              {isExceeding && (
                <Text style={styles.errorText}>
                  {selectedMetalBalanceMg <= 0
                    ? `No positive ${selectedMetal} balance to settle (use Pay Karigar Metal Credit for credits).`
                    : `Exceeds outstanding ${selectedMetal} balance of ${maxSettleableGrams}g`}
                </Text>
              )}
            </View>

            {/* Bhav Rate Input */}
            <View style={styles.inputGroup}>
              <Text style={[styles.inputLabel, { color: themeColors.textSecondary }]}>
                Agreed Bhav Rate ({currencySymbol} per Gram)
              </Text>
              <View
                style={[
                  styles.inputBox,
                  { backgroundColor: themeColors.background, borderColor: themeColors.border },
                ]}
              >
                <Text style={[styles.currencyPrefix, { color: themeColors.textSecondary }]}>
                  {currencySymbol}
                </Text>
                <TextInput
                  style={[styles.textInput, { color: themeColors.text }]}
                  placeholder="e.g. 7200"
                  placeholderTextColor={themeColors.textSecondary}
                  keyboardType="numeric"
                  value={ratePerGramRupees}
                  onChangeText={setRatePerGramRupees}
                />
                <Text style={[styles.unitText, { color: themeColors.textSecondary }]}>/g</Text>
              </View>
            </View>

            {/* Calculated Payable Box */}
            {hasMetal && (
              <View
                style={[
                  styles.calculatedCard,
                  { backgroundColor: '#10B98115', borderColor: '#10B98140' },
                ]}
              >
                <Coins size={22} color="#10B981" />
                <View style={{ marginLeft: 12, flex: 1 }}>
                  <Text style={styles.calculatedLabel}>
                    Converted {selectedMetal} Settlement Value
                  </Text>
                  <Text style={styles.calculatedAmount}>
                    {currencySymbol} {totalRupees}
                  </Text>
                  <Text style={styles.calculatedSub}>
                    ({(settleMg / 1000).toFixed(3)}g × {currencySymbol}
                    {rateRupees.toLocaleString('en-IN')}/g)
                  </Text>
                </View>
              </View>
            )}

            {/* Additional Cash / Labour Payment (Step 3C) */}
            <View style={styles.inputGroup}>
              <Text style={[styles.inputLabel, { color: themeColors.textSecondary }]}>
                Labour Payment Amount (Optional)
              </Text>
              <View
                style={[
                  styles.inputBox,
                  { backgroundColor: themeColors.background, borderColor: themeColors.border },
                ]}
              >
                <Text style={[styles.currencyPrefix, { color: themeColors.textSecondary }]}>
                  {currencySymbol}
                </Text>
                <TextInput
                  style={[styles.textInput, { color: themeColors.text }]}
                  placeholder="e.g. 2000 (mixed or labour-only payment)"
                  placeholderTextColor={themeColors.textSecondary}
                  keyboardType="numeric"
                  value={cashRupeesText}
                  onChangeText={setCashRupeesText}
                />
              </View>
            </View>

            {/* Payment Mode & Bank Selector (FIX-P3-CASHREG-1) */}
            {hasCash && (
              <View style={styles.inputGroup}>
                <Text style={[styles.inputLabel, { color: themeColors.textSecondary }]}>
                  Payment Mode *
                </Text>
                <View style={styles.modeRow}>
                  {PAYMENT_MODES.map((m) => {
                    const selected = moneyMode === m;
                    return (
                      <TouchableOpacity
                        key={m}
                        onPress={() => setMoneyMode(m)}
                        style={[
                          styles.modePill,
                          {
                            borderColor: selected ? themeColors.primary : themeColors.border,
                            backgroundColor: selected
                              ? `${themeColors.primary}20`
                              : themeColors.background,
                          },
                        ]}
                      >
                        <Text
                          style={{
                            fontSize: 12,
                            fontWeight: selected ? '800' : '600',
                            color: selected ? themeColors.primary : themeColors.text,
                          }}
                        >
                          {m}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>

                {(moneyMode === 'BANK' || moneyMode === 'UPI') && (
                  <View style={{ marginTop: 8 }}>
                    {bankAccounts.length === 0 ? (
                      <Text style={styles.errorText}>
                        Add a firm bank account in Settings before selecting {moneyMode}.
                      </Text>
                    ) : (
                      <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                        {bankAccounts.map((b) => {
                          const selected = selectedBankAccountId === b.id;
                          return (
                            <TouchableOpacity
                              key={b.id}
                              onPress={() => setSelectedBankAccountId(b.id)}
                              style={[
                                styles.bankPill,
                                {
                                  borderColor: selected ? themeColors.primary : themeColors.border,
                                  backgroundColor: selected
                                    ? `${themeColors.primary}20`
                                    : themeColors.background,
                                },
                              ]}
                            >
                              <Text
                                style={{
                                  fontSize: 12,
                                  fontWeight: selected ? '700' : '500',
                                  color: selected ? themeColors.primary : themeColors.text,
                                }}
                              >
                                {b.bankName} (••••{b.accountNumber.slice(-4)})
                              </Text>
                            </TouchableOpacity>
                          );
                        })}
                      </ScrollView>
                    )}
                  </View>
                )}
              </View>
            )}

            {/* Notes */}
            <View style={styles.inputGroup}>
              <Text style={[styles.inputLabel, { color: themeColors.textSecondary }]}>
                Notes (Optional)
              </Text>
              <View
                style={[
                  styles.inputBox,
                  {
                    backgroundColor: themeColors.background,
                    borderColor: themeColors.border,
                    height: 72,
                  },
                ]}
              >
                <TextInput
                  style={[
                    styles.textInput,
                    { color: themeColors.text, height: 60, textAlignVertical: 'top' },
                  ]}
                  placeholder="Payment / settlement notes..."
                  placeholderTextColor={themeColors.textSecondary}
                  multiline
                  value={notes}
                  onChangeText={setNotes}
                />
              </View>
            </View>
          </ScrollView>

          {/* Action Footer */}
          <View style={[styles.footer, { borderTopColor: themeColors.border }]}>
            <TouchableOpacity
              onPress={onClose}
              style={[styles.cancelBtn, { borderColor: themeColors.border }]}
              disabled={isSubmitting}
            >
              <Text style={[styles.cancelBtnText, { color: themeColors.text }]}>Cancel</Text>
            </TouchableOpacity>

            <TouchableOpacity
              onPress={handleSettle}
              style={[
                styles.confirmBtn,
                { backgroundColor: isValid ? themeColors.primary : themeColors.border },
              ]}
              disabled={!isValid || isSubmitting}
            >
              {isSubmitting ? (
                <ActivityIndicator color="#FFFFFF" size="small" />
              ) : (
                <>
                  <CheckCircle2 size={18} color="#FFFFFF" style={{ marginRight: 6 }} />
                  <Text style={styles.confirmBtnText}>
                    {hasMetal && hasCash
                      ? 'Confirm Mixed Payment'
                      : hasMetal
                        ? 'Confirm Settlement'
                        : 'Confirm Labour Payment'}
                  </Text>
                </>
              )}
            </TouchableOpacity>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.6)',
    justifyContent: 'flex-end',
  },
  modalCard: {
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderWidth: 1,
    maxHeight: '90%',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingTop: 18,
    paddingBottom: 14,
  },
  modalTitle: {
    fontSize: 18,
    fontWeight: '700',
  },
  modalSubtitle: {
    fontSize: 13,
    marginTop: 2,
  },
  closeBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    justifyContent: 'center',
    alignItems: 'center',
  },
  body: {
    paddingHorizontal: 20,
    marginBottom: 8,
  },
  balanceBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 14,
    borderRadius: 12,
    borderWidth: 1,
    marginBottom: 16,
  },
  bannerLabel: {
    fontSize: 12,
    color: '#D97706',
    fontWeight: '600',
  },
  bannerValue: {
    fontSize: 15,
    fontWeight: '700',
    color: '#B45309',
    marginTop: 2,
  },
  bannerSubValue: {
    fontSize: 14,
    fontWeight: '600',
    color: '#92400E',
    marginTop: 1,
  },
  helperWarning: {
    fontSize: 12,
    color: '#B45309',
    marginBottom: 4,
  },
  inputGroup: {
    marginBottom: 14,
  },
  labelRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 6,
  },
  inputLabel: {
    fontSize: 13,
    fontWeight: '600',
    marginBottom: 6,
  },
  maxLink: {
    fontSize: 12,
    fontWeight: '700',
  },
  inputBox: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 14,
    height: 48,
  },
  textInput: {
    flex: 1,
    fontSize: 15,
  },
  unitText: {
    fontSize: 13,
    fontWeight: '600',
  },
  currencyPrefix: {
    fontSize: 16,
    fontWeight: '700',
    marginRight: 6,
  },
  errorText: {
    fontSize: 11,
    color: '#EF4444',
    marginTop: 4,
    fontWeight: '500',
  },
  calculatedCard: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 14,
    borderRadius: 12,
    borderWidth: 1,
    marginBottom: 16,
  },
  calculatedLabel: {
    fontSize: 12,
    color: '#059669',
    fontWeight: '600',
  },
  calculatedAmount: {
    fontSize: 20,
    fontWeight: '800',
    color: '#047857',
    marginTop: 2,
  },
  calculatedSub: {
    fontSize: 11,
    color: '#065F46',
    marginTop: 2,
  },
  modeRow: {
    flexDirection: 'row',
    gap: 8,
  },
  modePill: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
  },
  bankPill: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 8,
    borderWidth: 1,
    marginRight: 8,
  },
  footer: {
    flexDirection: 'row',
    paddingHorizontal: 20,
    paddingVertical: 16,
    borderTopWidth: 1,
    gap: 12,
  },
  cancelBtn: {
    flex: 1,
    height: 48,
    borderRadius: 12,
    borderWidth: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  cancelBtnText: {
    fontSize: 14,
    fontWeight: '600',
  },
  confirmBtn: {
    flex: 2,
    height: 48,
    borderRadius: 12,
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
  },
  confirmBtnText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '700',
  },
});
