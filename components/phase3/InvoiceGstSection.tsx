// components/phase3/InvoiceGstSection.tsx — Phase 3 Step 5 Whole-Value GST Group Selection UI (v5.80)
// FIX-GST-WHOLEVALUE-1 (v5.55): Single Tax Group picker for the entire taxable value (default "GST 3%").
// Hidden when firm.gstin is absent (BILL_OF_SUPPLY).
// FIX-P3-SYNCTX-2 (v5.73): Calls pure synchronous calculateInvoice(input, taxContext).
// FORBIDDEN: Inline GST arithmetic in UI components.

import React, { useEffect, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  Modal,
  FlatList,
  ActivityIndicator,
} from 'react-native';
import { ChevronDown, Check, Percent, AlertCircle } from 'lucide-react-native';
import { GlassCard } from '@/components/ui/Glass';
import { getThemeColors } from '@/constants/theme';
import {
  TaxGroupWithRates,
  InvoiceCalculation,
  TaxContext,
} from '@/types/phase3/phase3.types';
import { getGroupsWithTTL } from '@/store/phase3/taxGroupStore';
import { accountingTruthService } from '@/services/phase3/accountingTruthService';

export interface InvoiceGstSectionProps {
  firmId: string;
  hasGstin: boolean;
  taxGroupId: string | null;
  onSelectTaxGroup: (id: string) => void;
  error?: string | null | undefined;
  metalValuePaise?: number | undefined;
  makingChargesPaise?: number | undefined;
  stoneAmtPaise?: number | undefined;
  discountPaise?: number | undefined;
  oldMetalDeductionPaise?: number | undefined;
  onCalculationChange?: ((calc: InvoiceCalculation) => void) | undefined;
}

function formatBps(bps: number): string {
  return (bps / 100).toFixed(2).replace(/\.?0+$/, '');
}

function formatOptionLabel(g: TaxGroupWithRates): string {
  return `${g.groupName} (${formatBps(g.cgstRate.rateBps)}% + ${formatBps(g.sgstRate.rateBps)}%)`;
}

export function InvoiceGstSection({
  firmId,
  hasGstin,
  taxGroupId,
  onSelectTaxGroup,
  error,
  metalValuePaise = 0,
  makingChargesPaise = 0,
  stoneAmtPaise = 0,
  discountPaise = 0,
  oldMetalDeductionPaise = 0,
  onCalculationChange,
}: InvoiceGstSectionProps) {
  const theme = getThemeColors();
  const colors = {
    primary: theme.vjAccent,
    text: theme.vjText,
    textSecondary: 'rgba(0,0,0,0.6)',
    border: theme.border,
    background: theme.vjBg,
    cardBackground: 'rgba(255,255,255,0.7)',
    error: '#DC2626',
  };

  const [groups, setGroups] = useState<TaxGroupWithRates[]>([]);
  const [loading, setLoading] = useState(true);
  const [modalVisible, setModalVisible] = useState(false);

  // Load active tax groups from 5-minute TTL cache & default to "GST 3%"
  useEffect(() => {
    let isMounted = true;

    async function loadGroups() {
      try {
        setLoading(true);
        const data = await getGroupsWithTTL(firmId);
        if (!isMounted) return;
        setGroups(data);

        if (!taxGroupId && data.length > 0) {
          const defaultGst3 = data.find((g) => g.groupName === 'GST 3%');
          onSelectTaxGroup(defaultGst3 ? defaultGst3.id : data[0].id);
        }
      } catch (err) {
        console.error('[InvoiceGstSection] Failed to load tax groups:', err);
      } finally {
        if (isMounted) setLoading(false);
      }
    }

    if (firmId && hasGstin) {
      void loadGroups();
    } else {
      setLoading(false);
    }

    return () => {
      isMounted = false;
    };
  }, [firmId, hasGstin]);

  // Live synchronous recalculation via AccountingTruthService (single source of truth)
  useEffect(() => {
    if (!hasGstin || !taxGroupId || !onCalculationChange) return;
    const selectedGroup = groups.find((g) => g.id === taxGroupId);
    if (!selectedGroup) return;

    const taxContext: TaxContext = {
      registered: true,
      taxGroupId: selectedGroup.id,
      cgstBps: selectedGroup.cgstRate.rateBps,
      sgstBps: selectedGroup.sgstRate.rateBps,
    };

    try {
      const result = accountingTruthService.calculateInvoice(
        {
          firmId,
          metalValuePaise,
          makingChargesPaise,
          stoneAmtPaise,
          taxGroupId: selectedGroup.id,
          discountPaise,
          oldMetalDeductionPaise,
        },
        taxContext
      );
      onCalculationChange(result);
    } catch {
      // Parent handles inline validation (e.g. DISCOUNT_EXCEEDS_VALUE)
    }
  }, [
    firmId,
    hasGstin,
    taxGroupId,
    groups,
    metalValuePaise,
    makingChargesPaise,
    stoneAmtPaise,
    discountPaise,
    oldMetalDeductionPaise,
  ]);

  // Unregistered firm -> BILL_OF_SUPPLY; GST section completely hidden.
  if (!hasGstin) {
    return null;
  }

  const selectedGroup = groups.find((g) => g.id === taxGroupId);

  return (
    <GlassCard style={styles.container}>
      <View style={styles.header}>
        <Percent size={18} color={colors.primary} style={{ marginRight: 8 }} />
        <Text style={[styles.headerTitle, { color: colors.text }]}>Tax Group (GST)</Text>
      </View>

      {loading ? (
        <ActivityIndicator size="small" color={colors.primary} style={{ marginVertical: 12 }} />
      ) : (
        <View>
          <Text style={[styles.pickerLabel, { color: colors.textSecondary }]}>
            Tax Group (Applied to whole taxable value)
          </Text>
          <TouchableOpacity
            style={[
              styles.selectButton,
              {
                borderColor: error ? colors.error : colors.border,
                backgroundColor: colors.cardBackground,
              },
            ]}
            onPress={() => setModalVisible(true)}
          >
            <Text
              style={[
                styles.selectValue,
                { color: selectedGroup ? colors.text : colors.textSecondary },
              ]}
              numberOfLines={1}
            >
              {selectedGroup ? formatOptionLabel(selectedGroup) : 'Select Tax Group'}
            </Text>
            <ChevronDown size={16} color={colors.textSecondary} />
          </TouchableOpacity>

          {error ? (
            <View style={styles.inlineErrorRow}>
              <AlertCircle size={12} color={colors.error} style={{ marginRight: 4 }} />
              <Text style={[styles.inlineErrorText, { color: colors.error }]}>{error}</Text>
            </View>
          ) : null}
        </View>
      )}

      <Modal
        visible={modalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setModalVisible(false)}
      >
        <TouchableOpacity
          style={styles.modalOverlay}
          activeOpacity={1}
          onPress={() => setModalVisible(false)}
        >
          <View
            style={[
              styles.modalCard,
              { backgroundColor: colors.background, borderColor: colors.border },
            ]}
          >
            <Text style={[styles.modalTitle, { color: colors.text }]}>Select Tax Group</Text>

            <FlatList
              data={groups}
              keyExtractor={(item) => item.id}
              renderItem={({ item }) => {
                const isSelected = item.id === taxGroupId;
                return (
                  <TouchableOpacity
                    style={[
                      styles.optionRow,
                      {
                        backgroundColor: isSelected ? 'rgba(212,175,55,0.1)' : 'transparent',
                        borderColor: colors.border,
                      },
                    ]}
                    onPress={() => {
                      onSelectTaxGroup(item.id);
                      setModalVisible(false);
                    }}
                  >
                    <Text
                      style={[
                        styles.optionText,
                        {
                          color: isSelected ? colors.primary : colors.text,
                          fontWeight: isSelected ? '700' : '500',
                        },
                      ]}
                    >
                      {formatOptionLabel(item)}
                    </Text>
                    {isSelected && <Check size={18} color={colors.primary} />}
                  </TouchableOpacity>
                );
              }}
            />
          </View>
        </TouchableOpacity>
      </Modal>
    </GlassCard>
  );
}

const styles = StyleSheet.create({
  container: {
    padding: 16,
    borderRadius: 16,
    marginVertical: 8,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 12,
  },
  headerTitle: {
    fontSize: 15,
    fontWeight: '700',
    letterSpacing: 0.3,
  },
  pickerLabel: {
    fontSize: 12,
    fontWeight: '600',
    marginBottom: 6,
  },
  selectButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 10,
    borderWidth: 1,
  },
  selectValue: {
    fontSize: 13,
    fontWeight: '600',
    flex: 1,
    marginRight: 6,
  },
  inlineErrorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 4,
  },
  inlineErrorText: {
    fontSize: 11,
    fontWeight: '500',
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.6)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  modalCard: {
    width: '100%',
    maxHeight: 380,
    borderRadius: 20,
    borderWidth: 1,
    padding: 18,
  },
  modalTitle: {
    fontSize: 16,
    fontWeight: '700',
    marginBottom: 14,
  },
  optionRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 12,
    paddingHorizontal: 12,
    borderRadius: 8,
    marginVertical: 3,
    borderWidth: 0.5,
  },
  optionText: {
    fontSize: 14,
  },
});
