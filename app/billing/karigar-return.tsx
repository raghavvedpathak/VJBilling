// app/billing/karigar-return.tsx — Phase 4 v1.38 Karigar Return Screen
// Replaces KarigarGoldReturnModal with a dedicated TwoToneWrapper + KeyboardAwareScrollView screen.
// STEP 9 / D25 / FIX-P4-KRETURNITEM-1 / FIX-P4-WASTAGE-2 / CHARGES-1 / FIX-P4-MGINPUT-1.

import React, { useState, useEffect, useCallback } from 'react';
import {
  View,
  Text,
  ScrollView,
  TouchableOpacity,
  TextInput,
  Alert,
  ActivityIndicator,
  StyleSheet,
  useWindowDimensions,
} from 'react-native';
import { KeyboardAwareScrollView } from 'react-native-keyboard-aware-scroll-view';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Haptics from 'expo-haptics';
import { TwoToneWrapper } from '@/components/common/TwoToneWrapper';
import { HeaderPill } from '@/components/ui/Glass';
import { FixedGlassBar } from '@/components/ui/FixedGlassBar';
import { karigarMasterService } from '@/services/phase3/karigarMasterService';
import { karigarFlowService } from '@/services/phase4/karigarFlowService';
import { inventorySearchService } from '@/services/phase2/inventorySearchService';
import { resolveFineWeightMg } from '@/utils/purity.constants';
import { formatWeightMg } from '@/utils/calculations';
import { formatRupees, getCurrencySymbol } from '@/utils/currency';
import { formatDate } from '@/utils/formatDate';
import { now } from '@/utils/now';
import { getThemeColors } from '@/constants/theme';
import { getUserFriendlyErrorMessage } from '@/constants/errorMessageMap';
import { useFirmStore } from '@/store/phase1/useFirmStore';
import { appSettingsStore } from '@/store/phase1/appSettingsStore';
import type { Karigar } from '@/types/phase3/phase3.types';
import type { ItemSearchResult } from '@/types/phase2/phase2.types';
import type {
  KarigarIssue,
  Phase4Metal,
  ReturnExistingItemInput,
} from '@/types/phase4/phase4.types';
import { RotateCcw, CheckSquare, Square, Hammer } from 'lucide-react-native';

function parseOptionalRupeesToPaise(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return 0;
  const val = parseFloat(trimmed);
  if (Number.isNaN(val) || val < 0) return null;
  return Math.round(val * 100);
}

export default function KarigarReturnScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const isTablet = width >= 768 || Math.min(width, height) >= 600;

  const { karigarId, firmId: paramFirmId } = useLocalSearchParams<{
    karigarId?: string;
    firmId?: string;
  }>();
  const { activeFirmId } = useFirmStore();
  const firmId = (typeof paramFirmId === 'string' && paramFirmId) || activeFirmId || '';

  const activeTheme = appSettingsStore((s: any) => s.theme);
  const colors = getThemeColors(activeTheme);
  const isDark = activeTheme === 'dark';

  const [karigar, setKarigar] = useState<Karigar | null>(null);
  const [issues, setIssues] = useState<KarigarIssue[]>([]);
  const [loadingIssues, setLoadingIssues] = useState(true);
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
        console.warn('[KarigarReturnScreen] Error loading returnable items:', e);
        setReturnableItems([]);
      } finally {
        setLoadingItems(false);
      }
    },
    [firmId]
  );

  const loadScreenData = useCallback(async () => {
    if (!firmId || typeof karigarId !== 'string' || !karigarId) {
      setLoadingIssues(false);
      return;
    }

    setLoadingIssues(true);
    try {
      const [karigarRow, allIssues] = await Promise.all([
        karigarMasterService.getKarigarById(firmId, karigarId),
        karigarFlowService.listIssuesByKarigar(firmId, karigarId),
      ]);
      setKarigar(karigarRow);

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
  }, [firmId, karigarId, loadReturnableItems]);

  useEffect(() => {
    void loadScreenData();
  }, [loadScreenData]);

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

      Alert.alert('Return Recorded', summaryParts.join('\n'), [
        { text: 'OK', onPress: () => router.back() },
      ]);
    } catch (e: unknown) {
      Alert.alert('Return Failed', getUserFriendlyErrorMessage(e));
    } finally {
      setIsSubmitting(false);
    }
  };

  const currencySymbol = getCurrencySymbol();

  const headerPills = (
    <View style={s.headerPillsContainer}>
      <HeaderPill
        label={karigar ? karigar.name : 'Karigar Return'}
        icon={<Hammer size={12} color={colors.vjBg} />}
      />
      <HeaderPill
        label="Item & Loose Fine"
        icon={<RotateCcw size={12} color="#60A5FA" />}
      />
    </View>
  );

  return (
    <TwoToneWrapper title="Record Karigar Return" showBack headerContent={headerPills}>
      <View
        style={[
          s.container,
          isTablet && { maxWidth: 740, alignSelf: 'center', width: '100%' },
        ]}
      >
        {loadingIssues ? (
          <View style={s.centerBox}>
            <ActivityIndicator size="large" color={colors.vjAccent} />
            <Text style={{ color: colors.vjText, marginTop: 10, fontSize: 13 }}>
              Loading open issues...
            </Text>
          </View>
        ) : !karigar ? (
          <View style={s.centerBox}>
            <Text style={{ color: colors.vjText, opacity: 0.65, fontWeight: '700' }}>
              Karigar record not found.
            </Text>
          </View>
        ) : issues.length === 0 ? (
          <View style={s.centerBox}>
            <Text style={{ color: colors.vjText, opacity: 0.65, fontWeight: '700', textAlign: 'center' }}>
              No active open issues for {karigar.name}.
            </Text>
          </View>
        ) : (
          <>
            <KeyboardAwareScrollView
              showsVerticalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
              keyboardDismissMode="on-drag"
              enableOnAndroid={true}
              enableAutomaticScroll={true}
              extraScrollHeight={120}
              extraHeight={140}
              contentContainerStyle={{
                paddingTop: 8,
                paddingBottom: Math.max(insets.bottom + 140, 160),
              }}
            >
              <Text style={[s.hint, { color: colors.vjText }]}>
                Book finished JOB_WORK_RETURN inventory items (with wastage % &amp; optional charges) and/or loose fine metal returned to Fine Stock.
              </Text>

              <Text style={[s.label, { color: colors.vjText, marginTop: 12 }]}>
                1. Select Open Issue
              </Text>
              <ScrollView style={{ maxHeight: 140, marginVertical: 4 }} nestedScrollEnabled>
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
                            : isDark
                              ? 'rgba(255,255,255,0.03)'
                              : '#FFFFFF',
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
              <Text style={[s.label, { color: colors.vjText, marginTop: 14 }]}>
                2. Select Returned {selectedIssue?.metal} Stock Items (Optional)
              </Text>
              {loadingItems ? (
                <ActivityIndicator size="small" color={colors.vjAccent} style={{ marginVertical: 10 }} />
              ) : returnableItems.length === 0 ? (
                <Text style={{ fontSize: 12, color: colors.vjText, opacity: 0.65, marginVertical: 6 }}>
                  No unbooked JOB_WORK_RETURN {selectedIssue?.metal} items in stock. Add items in Inventory with source JOB_WORK_RETURN, or record a loose fine return below.
                </Text>
              ) : (
                <ScrollView style={{ maxHeight: 170, marginVertical: 4 }} nestedScrollEnabled>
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
                              : isDark
                                ? 'rgba(255,255,255,0.03)'
                                : '#FFFFFF',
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
                <View style={{ gap: 10, marginTop: 10 }}>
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
                          backgroundColor: isDark ? 'rgba(255,255,255,0.05)' : '#FFFFFF',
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
                            backgroundColor: isDark ? 'rgba(255,255,255,0.05)' : '#FFFFFF',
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
                            backgroundColor: isDark ? 'rgba(255,255,255,0.05)' : '#FFFFFF',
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
                            backgroundColor: isDark ? 'rgba(255,255,255,0.05)' : '#FFFFFF',
                            borderColor: isDark ? 'rgba(255,255,255,0.15)' : 'rgba(0,0,0,0.15)',
                          },
                        ]}
                      />
                    </View>
                  </View>
                </View>
              )}

              {/* 3. Loose Fine Metal Return (Optional) */}
              <View style={{ marginTop: 14 }}>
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
                      backgroundColor: isDark ? 'rgba(255,255,255,0.05)' : '#FFFFFF',
                      borderColor: isDark ? 'rgba(255,255,255,0.15)' : 'rgba(0,0,0,0.15)',
                    },
                  ]}
                />
              </View>
            </KeyboardAwareScrollView>

            <FixedGlassBar>
              <View style={s.footerRow}>
                <TouchableOpacity
                  onPress={() => router.back()}
                  style={[
                    s.cancelBtn,
                    { borderColor: isDark ? 'rgba(255,255,255,0.15)' : 'rgba(0,0,0,0.15)' },
                  ]}
                  disabled={isSubmitting}
                >
                  <Text style={[s.cancelBtnText, { color: colors.vjText }]}>Cancel</Text>
                </TouchableOpacity>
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
                          ? 0.55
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
              </View>
            </FixedGlassBar>
          </>
        )}
      </View>
    </TwoToneWrapper>
  );
}

const s = StyleSheet.create({
  container: { flex: 1, paddingHorizontal: 16 },
  headerPillsContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexWrap: 'wrap',
  },
  centerBox: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingVertical: 64,
  },
  hint: { fontSize: 12, fontWeight: '600', opacity: 0.7, lineHeight: 17 },
  label: { fontSize: 12, fontWeight: '700', opacity: 0.85, marginBottom: 4 },
  issueRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: 10,
    borderRadius: 10,
    borderWidth: 1,
    marginBottom: 6,
  },
  issueName: { fontSize: 12.5, fontWeight: '800' },
  issueSub: { fontSize: 11, fontWeight: '600', opacity: 0.65 },
  issueFine: { fontSize: 12.5, fontWeight: '900' },
  input: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    fontWeight: '700',
  },
  footerRow: { flexDirection: 'row', gap: 12, width: '100%' },
  cancelBtn: {
    flex: 1,
    height: 48,
    borderRadius: 12,
    borderWidth: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  cancelBtnText: { fontSize: 14, fontWeight: '600' },
  submitBtn: {
    flex: 2,
    height: 48,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  submitBtnText: { color: '#FFFFFF', fontSize: 14, fontWeight: '900' },
});
