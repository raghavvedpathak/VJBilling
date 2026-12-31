// components/phase4/KarigarGoldReturnModal.tsx
// Phase 4 v1.38 — Karigar Return Modal (STEP 9 / D25 / FIX-P4-KRETURNITEM-1 / FIX-P4-WASTAGE-2 / CHARGES-1)
// Books returns against unbooked JOB_WORK_RETURN inventory items (with typed wastage % & optional charges)
// and/or loose fine metal into Fine Stock (whole-mg conversion — FIX-P4-MGINPUT-1).

import React, { useState, useEffect, useCallback } from 'react';
import {
  View,
  Text,
  Modal,
  ScrollView,
  TouchableOpacity,
  TextInput,
  Alert,
  ActivityIndicator,
  StyleSheet,
} from 'react-native';
import * as Haptics from 'expo-haptics';
import { karigarFlowService } from '@/services/phase4/karigarFlowService';
import { inventorySearchService } from '@/services/phase2/inventorySearchService';
import { resolveFineWeightMg } from '@/utils/purity.constants';
import { formatWeightMg } from '@/utils/calculations';
import { formatRupees, getCurrencySymbol } from '@/utils/currency';
import { formatDate } from '@/utils/formatDate';
import { now } from '@/utils/now';
import { getThemeColors } from '@/constants/theme';
import { getUserFriendlyErrorMessage } from '@/constants/errorMessageMap';
import { appSettingsStore } from '@/store/phase1/appSettingsStore';
import type { Karigar } from '@/types/phase3/phase3.types';
import type { ItemSearchResult } from '@/types/phase2/phase2.types';
import type {
  KarigarIssue,
  Phase4Metal,
  ReturnExistingItemInput,
} from '@/types/phase4/phase4.types';
import { RotateCcw, X, CheckSquare, Square } from 'lucide-react-native';

interface KarigarGoldReturnModalProps {
  visible: boolean;
  onClose: () => void;
  karigar: Karigar | null;
  firmId: string;
  onSuccess: () => void;
}

function parseOptionalRupeesToPaise(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return 0;
  const val = parseFloat(trimmed);
  if (Number.isNaN(val) || val < 0) return null;
  return Math.round(val * 100);
}

export function KarigarGoldReturnModal({
  visible,
  onClose,
  karigar,
  firmId,
  onSuccess,
}: KarigarGoldReturnModalProps) {
  const activeTheme = appSettingsStore((s: any) => s.theme);
  const colors = getThemeColors(activeTheme);
  const isDark = activeTheme === 'dark';

  const [issues, setIssues] = useState<KarigarIssue[]>([]);
  const [loadingIssues, setLoadingIssues] = useState(false);
  const [selectedIssue, setSelectedIssue] = useState<KarigarIssue | null>(null);

  const [returnableItems, setReturnableItems] = useState<ItemSearchResult[]>([]);
  const [loadingItems, setLoadingItems] = useState(false);
  const [selectedItemIds, setSelectedItemIds] = useState<string[]>([]);

  // v1.35 per-item return terms (typed wastage % + optional making, casting, stone charges)
  const [wastagePctText, setWastagePctText] = useState('0');
  const [makingChargesRupees, setMakingChargesRupees] = useState('');
  const [castingChargesRupees, setCastingChargesRupees] = useState('');
  const [stoneChargesRupees, setStoneChargesRupees] = useState('');

  // Loose fine return (into Fine Stock, no wastage/charges)
  const [looseFineGrams, setLooseFineGrams] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  const loadReturnableItems = useCallback(
    async (metal: Phase4Metal) => {
      if (!firmId) return;
      setLoadingItems(true);
      try {
        const items = await inventorySearchService.findItemsForKarigarReturn(firmId, metal);
        setReturnableItems(items || []);
      } catch (e: unknown) {
        console.warn('[KarigarReturnModal] Error loading returnable items:', e);
        setReturnableItems([]);
      } finally {
        setLoadingItems(false);
      }
    },
    [firmId]
  );

  const loadIssues = useCallback(async () => {
    if (!karigar || !firmId) return;
    setLoadingIssues(true);
    try {
      const allIssues = await karigarFlowService.listIssuesByKarigar(firmId, karigar.id);
      const openIssues = (allIssues || []).filter(
        (i) => i.status === 'ISSUED' || i.status === 'PARTIAL_RETURN'
      );
      setIssues(openIssues);
      if (openIssues.length > 0) {
        setSelectedIssue(openIssues[0]);
        setSelectedItemIds([]);
        void loadReturnableItems(openIssues[0].metal);
      } else {
        setSelectedIssue(null);
        setReturnableItems([]);
      }
    } catch (e: unknown) {
      Alert.alert('Load Error', getUserFriendlyErrorMessage(e));
    } finally {
      setLoadingIssues(false);
    }
  }, [firmId, karigar, loadReturnableItems]);

  useEffect(() => {
    if (visible && firmId && karigar) {
      setWastagePctText('0');
      setMakingChargesRupees('');
      setCastingChargesRupees('');
      setStoneChargesRupees('');
      setLooseFineGrams('');
      setSelectedItemIds([]);
      void loadIssues();
    } else {
      setSelectedIssue(null);
      setReturnableItems([]);
      setSelectedItemIds([]);
    }
  }, [visible, firmId, karigar, loadIssues]);

  const handleSelectIssue = (issue: KarigarIssue) => {
    try {
      Haptics.selectionAsync();
    } catch {}
    setSelectedIssue(issue);
    setSelectedItemIds([]);
    void loadReturnableItems(issue.metal);
  };

  const toggleItemSelection = (itemId: string) => {
    try {
      Haptics.selectionAsync();
    } catch {}
    setSelectedItemIds((prev) =>
      prev.includes(itemId) ? prev.filter((id) => id !== itemId) : [...prev, itemId]
    );
  };

  const handleSubmit = async () => {
    if (!karigar || !selectedIssue) {
      Alert.alert('Selection Error', 'Please select an open issue first.');
      return;
    }

    const hasLooseInput = looseFineGrams.trim().length > 0;
    if (selectedItemIds.length === 0 && !hasLooseInput) {
      Alert.alert(
        'Nothing to Return',
        'Select at least one JOB_WORK_RETURN stock item or enter a loose fine metal weight.'
      );
      return;
    }

    // Validate loose fine weight (FIX-P4-MGINPUT-1: whole mg)
    let looseFineMg: number | undefined;
    if (hasLooseInput) {
      const parsedLoose = parseFloat(looseFineGrams);
      if (Number.isNaN(parsedLoose) || parsedLoose <= 0) {
        Alert.alert('Invalid Weight', 'Enter a valid loose fine metal weight in grams.');
        return;
      }
      looseFineMg = Math.round(parsedLoose * 1000);
      if (looseFineMg <= 0) {
        Alert.alert('Invalid Weight', 'Loose fine weight must be at least 1 mg.');
        return;
      }
    }

    // Validate wastage % & optional charges when items are selected
    let itemsPayload: ReturnExistingItemInput[] | undefined;
    if (selectedItemIds.length > 0) {
      const wastagePct = wastagePctText.trim() ? parseFloat(wastagePctText) : 0;
      if (Number.isNaN(wastagePct) || wastagePct < 0 || wastagePct > 100) {
        Alert.alert('Invalid Wastage', 'Wastage percentage must be between 0 and 100.');
        return;
      }

      const makingPaise = parseOptionalRupeesToPaise(makingChargesRupees);
      const castingPaise = parseOptionalRupeesToPaise(castingChargesRupees);
      const stonePaise = parseOptionalRupeesToPaise(stoneChargesRupees);
      if (makingPaise === null || castingPaise === null || stonePaise === null) {
        Alert.alert('Invalid Charges', 'Making, casting, and stone charges must be 0 or greater.');
        return;
      }

      // Attach optional charges once on the first item row (total charges create one LABOUR_PAYABLE row)
      itemsPayload = selectedItemIds.map((itemId, index) => ({
        itemId,
        wastagePct,
        makingChargesPaise: index === 0 ? makingPaise : 0,
        castingChargesPaise: index === 0 ? castingPaise : 0,
        stoneChargesPaise: index === 0 ? stonePaise : 0,
      }));
    }

    setIsSubmitting(true);
    try {
      try {
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      } catch {}
      const result = await karigarFlowService.recordKarigarReturn(
        selectedIssue.id,
        {
          returnDate: now().slice(0, 10),
          ...(itemsPayload ? { items: itemsPayload } : {}),
          ...(looseFineMg !== undefined ? { looseFineMg } : {}),
        },
        firmId
      );

      const balanceLine =
        result.outstandingFineMg < 0
          ? `Karigar Credit: ${formatWeightMg(Math.abs(result.outstandingFineMg))}`
          : `Remaining Outstanding: ${formatWeightMg(result.outstandingFineMg)}`;

      const summaryParts = [
        `Returned Fine: ${formatWeightMg(result.returnedFineMg)}`,
        result.wastageMg > 0 ? `Wastage: ${formatWeightMg(result.wastageMg)}` : null,
        result.chargesPaise > 0 ? `Charges Payable: ${formatRupees(result.chargesPaise)}` : null,
        balanceLine,
      ].filter(Boolean);

      Alert.alert('Return Recorded', summaryParts.join('\n'));
      onSuccess();
      onClose();
    } catch (e: unknown) {
      Alert.alert('Return Failed', getUserFriendlyErrorMessage(e));
    } finally {
      setIsSubmitting(false);
    }
  };

  const currencySymbol = getCurrencySymbol();

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <View style={s.overlay}>
        <View style={[s.box, { backgroundColor: isDark ? '#1C1418' : '#FFFFFF', maxHeight: '90%' }]}>
          <View style={s.header}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <RotateCcw size={20} color="#3B82F6" />
              <Text style={[s.title, { color: colors.vjText }]}>
                Record Return from {karigar?.name}
              </Text>
            </View>
            <TouchableOpacity onPress={onClose}>
              <X size={20} color={colors.vjText} />
            </TouchableOpacity>
          </View>

          <ScrollView showsVerticalScrollIndicator={false}>
            <Text style={[s.hint, { color: colors.vjText }]}>
              Book finished JOB_WORK_RETURN inventory items (with wastage % &amp; optional charges) and/or loose fine metal returned to Fine Stock.
            </Text>

            {loadingIssues ? (
              <View style={{ padding: 24, alignItems: 'center' }}>
                <ActivityIndicator size="small" color={colors.vjAccent} />
                <Text style={{ color: colors.vjText, marginTop: 8, fontSize: 12 }}>
                  Loading open issues...
                </Text>
              </View>
            ) : issues.length === 0 ? (
              <View style={{ padding: 20, alignItems: 'center' }}>
                <Text style={{ color: colors.vjText, opacity: 0.65, fontWeight: '700', textAlign: 'center' }}>
                  No active open issues for this karigar.
                </Text>
              </View>
            ) : (
              <>
                <Text style={[s.label, { color: colors.vjText, marginTop: 10 }]}>
                  1. Select Open Issue
                </Text>
                <ScrollView style={{ maxHeight: 115, marginVertical: 4 }}>
                  {issues.map((iss) => {
                    const isSelected = selectedIssue?.id === iss.id;
                    return (
                      <TouchableOpacity
                        key={iss.id}
                        onPress={() => handleSelectIssue(iss)}
                        style={[
                          s.issueRow,
                          {
                            backgroundColor: isSelected
                              ? isDark
                                ? 'rgba(59, 130, 246, 0.15)'
                                : 'rgba(59, 130, 246, 0.08)'
                              : 'transparent',
                            borderColor: isSelected
                              ? '#3B82F6'
                              : isDark
                                ? 'rgba(255,255,255,0.08)'
                                : 'rgba(0,0,0,0.08)',
                          },
                        ]}
                      >
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                          {isSelected ? (
                            <CheckSquare size={16} color="#3B82F6" />
                          ) : (
                            <Square size={16} color={colors.vjText} style={{ opacity: 0.4 }} />
                          )}
                          <View>
                            <Text style={[s.issueName, { color: colors.vjText }]}>
                              {iss.metal} Issue #{iss.id.slice(0, 8).toUpperCase()} ({iss.status})
                            </Text>
                            <Text style={[s.issueSub, { color: colors.vjText }]}>
                              {formatDate(iss.issueDate || iss.createdAt)} · 100% Fine
                            </Text>
                          </View>
                        </View>
                        <Text style={[s.issueFine, { color: '#3B82F6' }]}>
                          {formatWeightMg(iss.issuedFineWeightMg)}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </ScrollView>

                {/* 2. Returned Inventory Items (JOB_WORK_RETURN) */}
                <Text style={[s.label, { color: colors.vjText, marginTop: 10 }]}>
                  2. Select Returned {selectedIssue?.metal} Stock Items (Optional)
                </Text>
                {loadingItems ? (
                  <ActivityIndicator size="small" color={colors.vjAccent} style={{ marginVertical: 10 }} />
                ) : returnableItems.length === 0 ? (
                  <Text style={{ fontSize: 11, color: colors.vjText, opacity: 0.6, marginVertical: 6 }}>
                    No unbooked JOB_WORK_RETURN {selectedIssue?.metal} items in stock. Add items in Inventory with source JOB_WORK_RETURN, or record a loose fine return below.
                  </Text>
                ) : (
                  <ScrollView style={{ maxHeight: 130, marginVertical: 4 }}>
                    {returnableItems.map((item) => {
                      const isPicked = selectedItemIds.includes(item.itemId);
                      const fineMg = resolveFineWeightMg(
                        item.netWeightMg,
                        item.purityPercent,
                        item.metal
                      ).fineWeightMg;
                      return (
                        <TouchableOpacity
                          key={item.itemId}
                          onPress={() => toggleItemSelection(item.itemId)}
                          style={[
                            s.issueRow,
                            {
                              backgroundColor: isPicked
                                ? isDark
                                  ? 'rgba(16, 185, 129, 0.15)'
                                  : 'rgba(16, 185, 129, 0.08)'
                                : 'transparent',
                              borderColor: isPicked
                                ? '#10B981'
                                : isDark
                                  ? 'rgba(255,255,255,0.08)'
                                  : 'rgba(0,0,0,0.08)',
                            },
                          ]}
                        >
                          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1 }}>
                            {isPicked ? (
                              <CheckSquare size={16} color="#10B981" />
                            ) : (
                              <Square size={16} color={colors.vjText} style={{ opacity: 0.4 }} />
                            )}
                            <View style={{ flex: 1 }}>
                              <Text style={[s.issueName, { color: colors.vjText }]} numberOfLines={1}>
                                {item.sku}
                              </Text>
                              <Text style={[s.issueSub, { color: colors.vjText }]}>
                                Net: {formatWeightMg(item.netWeightMg)} · {item.purityPercent}%
                              </Text>
                            </View>
                          </View>
                          <Text style={[s.issueFine, { color: '#10B981' }]}>
                            {formatWeightMg(fineMg)} Fine
                          </Text>
                        </TouchableOpacity>
                      );
                    })}
                  </ScrollView>
                )}

                {selectedItemIds.length > 0 && (
                  <View style={{ gap: 8, marginTop: 8 }}>
                    <View>
                      <Text style={[s.label, { color: colors.vjText }]}>
                        Wastage % on Item Net Weight (0–100)
                      </Text>
                      <TextInput
                        value={wastagePctText}
                        onChangeText={setWastagePctText}
                        placeholder="0"
                        placeholderTextColor="rgba(150, 150, 150, 0.6)"
                        keyboardType="decimal-pad"
                        style={[
                          s.input,
                          {
                            color: colors.vjText,
                            borderColor: isDark ? 'rgba(255,255,255,0.15)' : 'rgba(0,0,0,0.15)',
                          },
                        ]}
                      />
                    </View>

                    <View style={{ flexDirection: 'row', gap: 8 }}>
                      <View style={{ flex: 1 }}>
                        <Text style={[s.label, { color: colors.vjText }]}>
                          Making ({currencySymbol})
                        </Text>
                        <TextInput
                          value={makingChargesRupees}
                          onChangeText={setMakingChargesRupees}
                          placeholder="0"
                          placeholderTextColor="rgba(150, 150, 150, 0.6)"
                          keyboardType="decimal-pad"
                          style={[
                            s.input,
                            {
                              color: colors.vjText,
                              borderColor: isDark ? 'rgba(255,255,255,0.15)' : 'rgba(0,0,0,0.15)',
                            },
                          ]}
                        />
                      </View>

                      <View style={{ flex: 1 }}>
                        <Text style={[s.label, { color: colors.vjText }]}>
                          Casting ({currencySymbol})
                        </Text>
                        <TextInput
                          value={castingChargesRupees}
                          onChangeText={setCastingChargesRupees}
                          placeholder="0"
                          placeholderTextColor="rgba(150, 150, 150, 0.6)"
                          keyboardType="decimal-pad"
                          style={[
                            s.input,
                            {
                              color: colors.vjText,
                              borderColor: isDark ? 'rgba(255,255,255,0.15)' : 'rgba(0,0,0,0.15)',
                            },
                          ]}
                        />
                      </View>

                      <View style={{ flex: 1 }}>
                        <Text style={[s.label, { color: colors.vjText }]}>
                          Stone ({currencySymbol})
                        </Text>
                        <TextInput
                          value={stoneChargesRupees}
                          onChangeText={setStoneChargesRupees}
                          placeholder="0"
                          placeholderTextColor="rgba(150, 150, 150, 0.6)"
                          keyboardType="decimal-pad"
                          style={[
                            s.input,
                            {
                              color: colors.vjText,
                              borderColor: isDark ? 'rgba(255,255,255,0.15)' : 'rgba(0,0,0,0.15)',
                            },
                          ]}
                        />
                      </View>
                    </View>
                  </View>
                )}

                {/* 3. Loose Fine Metal Return (Optional) */}
                <View style={{ marginTop: 10 }}>
                  <Text style={[s.label, { color: colors.vjText }]}>
                    3. Loose Fine {selectedIssue?.metal} Returned (Grams · Optional)
                  </Text>
                  <TextInput
                    value={looseFineGrams}
                    onChangeText={setLooseFineGrams}
                    placeholder="e.g. 5.000 (goes directly into Fine Stock)"
                    placeholderTextColor="rgba(150, 150, 150, 0.6)"
                    keyboardType="decimal-pad"
                    style={[
                      s.input,
                      {
                        color: colors.vjText,
                        borderColor: isDark ? 'rgba(255,255,255,0.15)' : 'rgba(0,0,0,0.15)',
                      },
                    ]}
                  />
                </View>

                <TouchableOpacity
                  onPress={handleSubmit}
                  disabled={
                    isSubmitting ||
                    !selectedIssue ||
                    (selectedItemIds.length === 0 && !looseFineGrams.trim())
                  }
                  style={[
                    s.submitBtn,
                    {
                      backgroundColor: '#3B82F6',
                      opacity:
                        isSubmitting ||
                        !selectedIssue ||
                        (selectedItemIds.length === 0 && !looseFineGrams.trim())
                          ? 0.6
                          : 1,
                    },
                  ]}
                >
                  {isSubmitting ? (
                    <ActivityIndicator size="small" color="#FFFFFF" />
                  ) : (
                    <Text style={s.submitBtnText}>Record Karigar Return</Text>
                  )}
                </TouchableOpacity>
              </>
            )}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

export const KarigarMetalReturnModal = KarigarGoldReturnModal;

const s = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.65)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  box: {
    width: '100%',
    maxWidth: 500,
    borderRadius: 20,
    padding: 20,
    borderWidth: 1,
    borderColor: 'rgba(59, 130, 246, 0.35)',
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 6,
  },
  title: { fontSize: 16, fontWeight: '900' },
  hint: { fontSize: 11, fontWeight: '600', opacity: 0.65, lineHeight: 15 },
  label: { fontSize: 11.5, fontWeight: '700', opacity: 0.8, marginBottom: 3 },
  issueRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: 8,
    borderRadius: 8,
    borderWidth: 1,
    marginBottom: 4,
  },
  issueName: { fontSize: 12, fontWeight: '800' },
  issueSub: { fontSize: 10.5, fontWeight: '600', opacity: 0.6 },
  issueFine: { fontSize: 12, fontWeight: '900' },
  input: {
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
    fontSize: 13,
    fontWeight: '700',
  },
  submitBtn: {
    paddingVertical: 12,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 12,
  },
  submitBtnText: { color: '#FFFFFF', fontSize: 14, fontWeight: '900' },
});
