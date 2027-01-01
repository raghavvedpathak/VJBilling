// app/billing/karigar-issue.tsx — Phase 4 v1.38 Karigar Fine Metal Issuance Screen
// Replaces KarigarGoldIssueModal with a dedicated TwoToneWrapper + KeyboardAwareScrollView screen.
// STEP 9 / D23 / FIX-P4-FINESTOCK-1: Draws fine metal from Fine Stock at 100% purity.
// FIX-P4-MGINPUT-1: Whole-mg UI conversion (Math.round(grams * 1000)).

import React, { useState, useEffect, useCallback } from 'react';
import {
  View,
  Text,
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
import { metalFlowService } from '@/services/phase4/metalFlowService';
import { formatWeightMg } from '@/utils/calculations';
import { getThemeColors } from '@/constants/theme';
import { getUserFriendlyErrorMessage } from '@/constants/errorMessageMap';
import { useFirmStore } from '@/store/phase1/useFirmStore';
import { appSettingsStore } from '@/store/phase1/appSettingsStore';
import { now } from '@/utils/now';
import type { Karigar } from '@/types/phase3/phase3.types';
import type { Phase4Metal } from '@/types/phase4/phase4.types';
import { Hammer, Sparkles, Scale } from 'lucide-react-native';

export default function KarigarIssueScreen() {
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
  const [loadingParty, setLoadingParty] = useState(true);
  const [selectedMetal, setSelectedMetal] = useState<Phase4Metal>('GOLD');
  const [stockBalanceMg, setStockBalanceMg] = useState<number>(0);
  const [loadingStock, setLoadingStock] = useState(false);

  const [issueWeightGrams, setIssueWeightGrams] = useState('');
  const [notes, setNotes] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  const loadStockBalance = useCallback(
    async (metal: Phase4Metal) => {
      if (!firmId) return;
      setLoadingStock(true);
      try {
        const balance = await metalFlowService.getFineStockBalance(firmId, metal);
        setStockBalanceMg(balance ?? 0);
      } catch (e: unknown) {
        Alert.alert('Load Error', getUserFriendlyErrorMessage(e));
      } finally {
        setLoadingStock(false);
      }
    },
    [firmId]
  );

  useEffect(() => {
    let active = true;
    (async () => {
      if (!firmId || typeof karigarId !== 'string' || !karigarId) {
        setLoadingParty(false);
        return;
      }
      setLoadingParty(true);
      try {
        const row = await karigarMasterService.getKarigarById(firmId, karigarId);
        if (active) setKarigar(row);
      } catch (e: unknown) {
        Alert.alert('Load Error', getUserFriendlyErrorMessage(e));
      } finally {
        if (active) setLoadingParty(false);
      }
      void loadStockBalance('GOLD');
    })();
    return () => {
      active = false;
    };
  }, [firmId, karigarId, loadStockBalance]);

  const handleSelectMetal = (metal: Phase4Metal) => {
    try {
      Haptics.selectionAsync();
    } catch {}
    setSelectedMetal(metal);
    void loadStockBalance(metal);
  };

  const handleSubmit = async () => {
    if (!karigar) {
      Alert.alert('Selection Error', 'Karigar record not found.');
      return;
    }

    const parsedGrams = parseFloat(issueWeightGrams);
    if (Number.isNaN(parsedGrams) || parsedGrams <= 0) {
      Alert.alert('Invalid Weight', 'Please enter a valid fine metal weight in grams.');
      return;
    }

    // FIX-P4-MGINPUT-1 (v1.37): convert grams to whole milligrams before calling service
    const fineWeightMg = Math.round(parsedGrams * 1000);
    if (fineWeightMg <= 0) {
      Alert.alert('Invalid Weight', 'Issued weight must be at least 1 mg.');
      return;
    }

    if (fineWeightMg > stockBalanceMg) {
      Alert.alert(
        'Insufficient Fine Stock',
        `Issued weight (${formatWeightMg(fineWeightMg)}) exceeds available ${selectedMetal} fine stock (${formatWeightMg(stockBalanceMg)}).`
      );
      return;
    }

    setIsSubmitting(true);
    try {
      try {
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      } catch {}
      await karigarFlowService.issueMetalToKarigar(
        {
          karigarId: karigar.id,
          metal: selectedMetal,
          fineWeightMg,
          issueDate: now().slice(0, 10),
          ...(notes.trim() ? { notes: notes.trim() } : {}),
        },
        firmId
      );

      Alert.alert(
        'Fine Metal Issued',
        `${formatWeightMg(fineWeightMg)} fine ${selectedMetal} issued to ${karigar.name}. Deducted from Fine Stock and added to Karigar Ledger.`,
        [{ text: 'OK', onPress: () => router.back() }]
      );
    } catch (e: unknown) {
      Alert.alert('Issue Failed', getUserFriendlyErrorMessage(e));
    } finally {
      setIsSubmitting(false);
    }
  };

  const headerPills = (
    <View style={s.headerPillsContainer}>
      <HeaderPill
        label={karigar ? karigar.name : 'Issue Fine Metal'}
        icon={<Hammer size={12} color={colors.vjBg} />}
      />
      <HeaderPill
        label="100% Fine Stock"
        icon={<Scale size={12} color="#4ADE80" />}
        variant="success"
      />
    </View>
  );

  return (
    <TwoToneWrapper title="Issue Fine Metal" showBack headerContent={headerPills}>
      <View
        style={[
          s.container,
          isTablet && { maxWidth: 740, alignSelf: 'center', width: '100%' },
        ]}
      >
        {loadingParty ? (
          <View style={s.centerBox}>
            <ActivityIndicator size="large" color={colors.vjAccent} />
            <Text style={[s.emptyText, { color: colors.vjText, marginTop: 10 }]}>
              Loading karigar details...
            </Text>
          </View>
        ) : !karigar ? (
          <View style={s.centerBox}>
            <Text style={[s.emptyText, { color: colors.vjText }]}>
              Karigar record not found.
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
                Fine metal is issued from Free Fine Stock at 100% purity. Any amount up to the available balance can be issued to {karigar.name}.
              </Text>

              {/* Metal Selector (GOLD / SILVER) */}
              <View style={s.metalRow}>
                {(['GOLD', 'SILVER'] as const).map((metal) => {
                  const active = selectedMetal === metal;
                  return (
                    <TouchableOpacity
                      key={metal}
                      onPress={() => handleSelectMetal(metal)}
                      style={[
                        s.metalChip,
                        {
                          backgroundColor: active
                            ? colors.vjAccent
                            : isDark
                              ? 'rgba(255,255,255,0.06)'
                              : 'rgba(0,0,0,0.05)',
                          borderColor: active
                            ? colors.vjAccent
                            : isDark
                              ? 'rgba(255,255,255,0.12)'
                              : 'rgba(0,0,0,0.12)',
                        },
                      ]}
                    >
                      <Text style={[s.metalChipText, { color: active ? colors.vjBg : colors.vjText }]}>
                        {metal}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>

              {/* Available Fine Stock Banner */}
              <View
                style={[
                  s.stockBanner,
                  {
                    backgroundColor: isDark ? 'rgba(16, 185, 129, 0.10)' : 'rgba(16, 185, 129, 0.08)',
                    borderColor: 'rgba(16, 185, 129, 0.30)',
                  },
                ]}
              >
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  <Sparkles size={15} color="#10B981" />
                  <Text style={[s.stockLabel, { color: colors.vjText }]}>
                    Available {selectedMetal} Fine Stock
                  </Text>
                </View>
                {loadingStock ? (
                  <ActivityIndicator size="small" color="#10B981" />
                ) : (
                  <Text style={[s.stockValue, { color: stockBalanceMg > 0 ? '#10B981' : '#EF4444' }]}>
                    {formatWeightMg(stockBalanceMg)}
                  </Text>
                )}
              </View>

              {!loadingStock && stockBalanceMg <= 0 ? (
                <View style={{ paddingVertical: 20, alignItems: 'center' }}>
                  <Text style={{ color: '#EF4444', fontWeight: '700', textAlign: 'center', fontSize: 13 }}>
                    No {selectedMetal} fine stock available!
                  </Text>
                  <Text
                    style={{
                      color: colors.vjText,
                      opacity: 0.65,
                      fontSize: 12,
                      textAlign: 'center',
                      marginTop: 6,
                    }}
                  >
                    Receive refined metal from a refinery batch, buy bullion into Fine Stock, or record Opening Fine Stock first.
                  </Text>
                </View>
              ) : (
                <View style={{ gap: 14, marginTop: 16 }}>
                  <View>
                    <Text style={[s.label, { color: colors.vjText }]}>
                      Fine Weight to Issue (Grams · 100% Purity)
                    </Text>
                    <TextInput
                      value={issueWeightGrams}
                      onChangeText={setIssueWeightGrams}
                      placeholder="e.g. 25.500"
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

                  <View>
                    <Text style={[s.label, { color: colors.vjText }]}>
                      Notes / Job Work Instruction (Optional)
                    </Text>
                    <TextInput
                      value={notes}
                      onChangeText={setNotes}
                      placeholder="e.g. Making 2 Bangles 916"
                      placeholderTextColor="rgba(150, 150, 150, 0.6)"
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
              )}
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
                  disabled={isSubmitting || loadingStock || stockBalanceMg <= 0}
                  style={[
                    s.submitBtn,
                    {
                      backgroundColor: '#10B981',
                      opacity: isSubmitting || loadingStock || stockBalanceMg <= 0 ? 0.55 : 1,
                    },
                  ]}
                >
                  {isSubmitting ? (
                    <ActivityIndicator size="small" color="#FFFFFF" />
                  ) : (
                    <Text style={s.submitBtnText}>Confirm Fine {selectedMetal} Issuance</Text>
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
  emptyText: { fontSize: 15, fontWeight: '600' },
  hint: { fontSize: 12, fontWeight: '600', opacity: 0.7, lineHeight: 17 },
  metalRow: { flexDirection: 'row', gap: 10, marginTop: 14 },
  metalChip: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: 'center',
  },
  metalChipText: { fontSize: 13, fontWeight: '800' },
  stockBanner: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderRadius: 12,
    borderWidth: 1,
    marginTop: 14,
  },
  stockLabel: { fontSize: 12.5, fontWeight: '700' },
  stockValue: { fontSize: 15, fontWeight: '900' },
  label: { fontSize: 12.5, fontWeight: '700', opacity: 0.85, marginBottom: 6 },
  input: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 15,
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
