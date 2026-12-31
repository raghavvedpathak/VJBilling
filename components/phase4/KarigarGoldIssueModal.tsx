// components/phase4/KarigarGoldIssueModal.tsx
// Phase 4 v1.38 — Karigar Fine Metal Issuance Modal (STEP 9 / D23 / FIX-P4-FINESTOCK-1)
// Draws fine metal from Fine Stock by amount at 100% purity (no lot selection).
// Enforces whole-mg UI conversion (FIX-P4-MGINPUT-1) and two-step balance verification (D9).

import React, { useState, useEffect, useCallback } from 'react';
import {
  View,
  Text,
  Modal,
  TouchableOpacity,
  TextInput,
  Alert,
  ActivityIndicator,
  StyleSheet,
} from 'react-native';
import * as Haptics from 'expo-haptics';
import { karigarFlowService } from '@/services/phase4/karigarFlowService';
import { metalFlowService } from '@/services/phase4/metalFlowService';
import { formatWeightMg } from '@/utils/calculations';
import { getThemeColors } from '@/constants/theme';
import { getUserFriendlyErrorMessage } from '@/constants/errorMessageMap';
import { appSettingsStore } from '@/store/phase1/appSettingsStore';
import { now } from '@/utils/now';
import type { Karigar } from '@/types/phase3/phase3.types';
import type { Phase4Metal } from '@/types/phase4/phase4.types';
import { Hammer, X, Sparkles } from 'lucide-react-native';

interface KarigarGoldIssueModalProps {
  visible: boolean;
  onClose: () => void;
  karigar: Karigar | null;
  firmId: string;
  onSuccess: () => void;
}

export function KarigarGoldIssueModal({
  visible,
  onClose,
  karigar,
  firmId,
  onSuccess,
}: KarigarGoldIssueModalProps) {
  const activeTheme = appSettingsStore((s: any) => s.theme);
  const colors = getThemeColors(activeTheme);
  const isDark = activeTheme === 'dark';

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
    if (visible && firmId) {
      setSelectedMetal('GOLD');
      setIssueWeightGrams('');
      setNotes('');
      void loadStockBalance('GOLD');
    } else {
      setIssueWeightGrams('');
      setNotes('');
      setStockBalanceMg(0);
    }
  }, [visible, firmId, loadStockBalance]);

  const handleSelectMetal = (metal: Phase4Metal) => {
    try {
      Haptics.selectionAsync();
    } catch {}
    setSelectedMetal(metal);
    void loadStockBalance(metal);
  };

  const handleSubmit = async () => {
    if (!karigar) {
      Alert.alert('Selection Error', 'Please select a karigar.');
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
        `${formatWeightMg(fineWeightMg)} fine ${selectedMetal} issued to ${karigar.name}. Deducted from Fine Stock and added to Karigar Ledger.`
      );
      onSuccess();
      onClose();
    } catch (e: unknown) {
      Alert.alert('Issue Failed', getUserFriendlyErrorMessage(e));
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <View style={s.overlay}>
        <View style={[s.box, { backgroundColor: isDark ? '#1C1418' : '#FFFFFF' }]}>
          <View style={s.header}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Hammer size={20} color="#10B981" />
              <Text style={[s.title, { color: colors.vjText }]}>
                Issue Fine Metal to {karigar?.name}
              </Text>
            </View>
            <TouchableOpacity onPress={onClose}>
              <X size={20} color={colors.vjText} />
            </TouchableOpacity>
          </View>

          <Text style={[s.hint, { color: colors.vjText }]}>
            Fine metal is issued from Free Fine Stock at 100% purity. Any amount up to the available balance can be issued.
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
            <View style={{ paddingVertical: 14, alignItems: 'center' }}>
              <Text style={{ color: '#EF4444', fontWeight: '700', textAlign: 'center', fontSize: 12.5 }}>
                No {selectedMetal} fine stock available!
              </Text>
              <Text
                style={{
                  color: colors.vjText,
                  opacity: 0.65,
                  fontSize: 11,
                  textAlign: 'center',
                  marginTop: 4,
                }}
              >
                Receive refined metal from a refinery batch, buy bullion into Fine Stock, or record Opening Fine Stock first.
              </Text>
            </View>
          ) : (
            <>
              <View style={{ gap: 10, marginVertical: 10 }}>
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
                        borderColor: isDark ? 'rgba(255,255,255,0.15)' : 'rgba(0,0,0,0.15)',
                      },
                    ]}
                  />
                </View>
              </View>

              <TouchableOpacity
                onPress={handleSubmit}
                disabled={isSubmitting || loadingStock || stockBalanceMg <= 0}
                style={[
                  s.submitBtn,
                  {
                    backgroundColor: '#10B981',
                    opacity: isSubmitting || loadingStock || stockBalanceMg <= 0 ? 0.6 : 1,
                  },
                ]}
              >
                {isSubmitting ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <Text style={s.submitBtnText}>Confirm Fine {selectedMetal} Issuance</Text>
                )}
              </TouchableOpacity>
            </>
          )}
        </View>
      </View>
    </Modal>
  );
}

export const KarigarMetalIssueModal = KarigarGoldIssueModal;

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
    borderColor: 'rgba(212, 175, 55, 0.35)',
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 6,
  },
  title: { fontSize: 16, fontWeight: '900' },
  hint: { fontSize: 11, fontWeight: '600', opacity: 0.65, lineHeight: 15 },
  metalRow: { flexDirection: 'row', gap: 8, marginTop: 12 },
  metalChip: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
  },
  metalChipText: { fontSize: 12, fontWeight: '800' },
  stockBanner: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 10,
    borderWidth: 1,
    marginTop: 10,
  },
  stockLabel: { fontSize: 12, fontWeight: '700' },
  stockValue: { fontSize: 14, fontWeight: '900' },
  label: { fontSize: 11.5, fontWeight: '700', opacity: 0.8, marginBottom: 4 },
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
    marginTop: 6,
  },
  submitBtnText: { color: '#FFFFFF', fontSize: 14, fontWeight: '900' },
});
