// components/phase3/RateConfigModal.tsx — Phase 3 Daily Metal Rates Configuration Modal (v5.80)
// STEP RE + FIX-P3-SILVERRATE-1 (silver rate per kg must be a multiple of ₹10).
// All preview arithmetic runs in integer paise matching rateEngineService.getCurrentRates().

import React, { useState, useEffect, useCallback } from 'react';
import {
  View,
  Text,
  Modal,
  TextInput,
  TouchableOpacity,
  ScrollView,
  Alert,
  ActivityIndicator,
} from 'react-native';
import * as Haptics from 'expo-haptics';
import { GlassCard, GlassButton } from '@/components/ui/Glass';
import { rateEngineService } from '@/services/phase3/rateEngineService';
import { RateEngineOutput } from '@/types/phase3/phase3.types';
import { Coins, X } from 'lucide-react-native';
import { getUserFriendlyErrorMessage } from '@/constants/errorMessageMap';
import { getCurrencySymbol } from '@/utils/currency';

export interface RateConfigModalProps {
  visible: boolean;
  firmId: string;
  onClose: () => void;
  onSaved?: ((rates: RateEngineOutput) => void) | undefined;
}

const WHOLE_RUPEE_REGEX = /^\d+$/;

function parseStrictPositiveInt(raw: string): number | null {
  const trimmed = raw.trim();
  if (!WHOLE_RUPEE_REGEX.test(trimmed)) return null;
  const val = Number(trimmed);
  return Number.isSafeInteger(val) && val > 0 ? val : null;
}

function formatPaiseShort(paise: number): string {
  const rupees = paise / 100;
  return Number.isInteger(rupees) ? rupees.toLocaleString('en-IN') : rupees.toFixed(2);
}

export function RateConfigModal({ visible, firmId, onClose, onSaved }: RateConfigModalProps) {
  const currencySymbol = getCurrencySymbol();
  const [gold24Rupees, setGold24Rupees] = useState('');
  const [gold22Rupees, setGold22Rupees] = useState('');
  const [goldCashRupees, setGoldCashRupees] = useState('');
  const [silverCashRupees, setSilverCashRupees] = useState('');
  const [inlineError, setInlineError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [isLoading, setIsLoading] = useState(false);

  const loadCurrentRates = useCallback(async () => {
    setIsLoading(true);
    setInlineError(null);
    try {
      const current = await rateEngineService.getCurrentRates(firmId);
      if (current) {
        setGold24Rupees(String(Math.round((current.gold24BasePerGramPaise * 10) / 100)));
        setGold22Rupees(String(Math.round((current.gold22BasePerGramPaise * 10) / 100)));
        setGoldCashRupees(String(Math.round((current.goldCashPerGramPaise * 10) / 100)));
        setSilverCashRupees(String(Math.round((current.silverCashPerGramPaise * 1000) / 100)));
      }
    } catch (e) {
      console.warn('[RateConfigModal] Failed to load current rates:', e);
    } finally {
      setIsLoading(false);
    }
  }, [firmId]);

  useEffect(() => {
    if (visible && firmId) {
      void loadCurrentRates();
    }
  }, [visible, firmId, loadCurrentRates]);

  // Paise-accurate real-time preview (mirrors rateEngineService denominator table)
  const g24Num = parseStrictPositiveInt(gold24Rupees) ?? 0;
  const g24PerGramPaise = Math.round((g24Num * 100) / 10);
  const g24GstPaise = Math.round((g24PerGramPaise * 3) / 100);
  const g24WithGstPaise = g24PerGramPaise + g24GstPaise;

  const g22Num = parseStrictPositiveInt(gold22Rupees) ?? 0;
  const g22PerGramPaise = Math.round((g22Num * 100) / 10);
  const g22GstPaise = Math.round((g22PerGramPaise * 3) / 100);
  const g22WithGstPaise = g22PerGramPaise + g22GstPaise;

  const gCashNum = parseStrictPositiveInt(goldCashRupees) ?? 0;
  const gCashPerGramPaise = Math.round((gCashNum * 100) / 10);

  const sCashNum = parseStrictPositiveInt(silverCashRupees) ?? 0;
  const sCashNotMultipleOf10 = sCashNum > 0 && sCashNum % 10 !== 0;
  const sCashPerGramPaise = Math.round((sCashNum * 100) / 1000);
  const sCashPer10gPaise = Math.round((sCashNum * 100) / 100);

  const handleSave = async () => {
    setInlineError(null);
    const g24 = parseStrictPositiveInt(gold24Rupees);
    const g22 = parseStrictPositiveInt(gold22Rupees);
    const gCash = parseStrictPositiveInt(goldCashRupees);
    const sCash = parseStrictPositiveInt(silverCashRupees);

    if (!g24 || !g22 || !gCash || !sCash) {
      setInlineError(
        `All four rates must be positive whole rupees (e.g. ${currencySymbol}60000).`
      );
      return;
    }
    if (sCash % 10 !== 0) {
      setInlineError(
        `Silver rate per KG must be a multiple of ${currencySymbol}10 (e.g. 75000, 75010).`
      );
      return;
    }

    setIsSaving(true);
    try {
      await rateEngineService.saveRates(firmId, {
        gold24BasePer10g_rupees: g24,
        gold22BasePer10g_rupees: g22,
        goldCashPer10g_rupees: gCash,
        silverCashPerKg_rupees: sCash,
      });

      try {
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      } catch {}
      const updated = await rateEngineService.getCurrentRates(firmId);
      if (updated && onSaved) {
        onSaved(updated);
      }
      onClose();
    } catch (e) {
      Alert.alert('Error', getUserFriendlyErrorMessage(e));
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View className="flex-1 bg-black/60 justify-end">
        <View className="bg-vj-bg rounded-t-3xl p-6 border-t border-white/50 shadow-2xl max-h-[90%]">
          <View className="flex-row justify-between items-center mb-4">
            <View className="flex-row items-center gap-2">
              <View className="p-2 bg-amber-500/15 rounded-xl border border-amber-500/30">
                <Coins size={20} color="#D97706" />
              </View>
              <Text className="text-xl font-black text-vj-text tracking-tight">
                Daily Metal Rates
              </Text>
            </View>
            <TouchableOpacity onPress={onClose} className="p-2 bg-black/5 rounded-full">
              <X size={18} color="#6B7280" />
            </TouchableOpacity>
          </View>

          <Text className="text-xs text-vj-text/60 mb-4 font-semibold">
            Enter today&apos;s base rates in whole rupees. All values are stored in integer paise
            and snapshotted per line when an invoice is posted.
          </Text>

          {isLoading ? (
            <View className="py-12 items-center">
              <ActivityIndicator size="large" color="#D4AF37" />
            </View>
          ) : (
            <ScrollView showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
              {/* GOLD 24K */}
              <GlassCard className="p-3.5 mb-3">
                <Text className="text-xs font-black text-amber-800 uppercase tracking-wider mb-1">
                  Gold 24K Base Rate (per 10g)
                </Text>
                <View className="flex-row items-center bg-white/70 rounded-xl px-3 py-1 border border-black/10 mb-2">
                  <Text className="text-base font-black text-vj-text mr-1.5">{currencySymbol}</Text>
                  <TextInput
                    value={gold24Rupees}
                    onChangeText={(t) => {
                      setGold24Rupees(t);
                      setInlineError(null);
                    }}
                    keyboardType="number-pad"
                    placeholder="e.g. 60000"
                    className="flex-1 text-base font-bold text-vj-text py-2"
                  />
                </View>
                {g24Num > 0 && (
                  <View className="flex-row justify-between bg-amber-50/60 p-2 rounded-lg border border-amber-200/50">
                    <Text className="text-[11px] font-medium text-amber-900">
                      Base:{' '}
                      <Text className="font-bold">
                        {currencySymbol}
                        {formatPaiseShort(g24PerGramPaise)}/g
                      </Text>
                    </Text>
                    <Text className="text-[11px] font-medium text-amber-900">
                      GST (3%):{' '}
                      <Text className="font-bold">
                        {currencySymbol}
                        {formatPaiseShort(g24GstPaise)}/g
                      </Text>
                    </Text>
                    <Text className="text-[11px] font-black text-amber-900">
                      Total: {currencySymbol}
                      {formatPaiseShort(g24WithGstPaise)}/g
                    </Text>
                  </View>
                )}
              </GlassCard>

              {/* GOLD 22K */}
              <GlassCard className="p-3.5 mb-3">
                <Text className="text-xs font-black text-amber-800 uppercase tracking-wider mb-1">
                  Gold 22K Base Rate (per 10g)
                </Text>
                <View className="flex-row items-center bg-white/70 rounded-xl px-3 py-1 border border-black/10 mb-2">
                  <Text className="text-base font-black text-vj-text mr-1.5">{currencySymbol}</Text>
                  <TextInput
                    value={gold22Rupees}
                    onChangeText={(t) => {
                      setGold22Rupees(t);
                      setInlineError(null);
                    }}
                    keyboardType="number-pad"
                    placeholder="e.g. 58000"
                    className="flex-1 text-base font-bold text-vj-text py-2"
                  />
                </View>
                {g22Num > 0 && (
                  <View className="flex-row justify-between bg-amber-50/60 p-2 rounded-lg border border-amber-200/50">
                    <Text className="text-[11px] font-medium text-amber-900">
                      Base:{' '}
                      <Text className="font-bold">
                        {currencySymbol}
                        {formatPaiseShort(g22PerGramPaise)}/g
                      </Text>
                    </Text>
                    <Text className="text-[11px] font-medium text-amber-900">
                      GST (3%):{' '}
                      <Text className="font-bold">
                        {currencySymbol}
                        {formatPaiseShort(g22GstPaise)}/g
                      </Text>
                    </Text>
                    <Text className="text-[11px] font-black text-amber-900">
                      Total: {currencySymbol}
                      {formatPaiseShort(g22WithGstPaise)}/g
                    </Text>
                  </View>
                )}
              </GlassCard>

              {/* GOLD CASH */}
              <GlassCard className="p-3.5 mb-3">
                <Text className="text-xs font-black text-amber-800 uppercase tracking-wider mb-1">
                  Gold Cash Rate (per 10g — No GST)
                </Text>
                <View className="flex-row items-center bg-white/70 rounded-xl px-3 py-1 border border-black/10 mb-2">
                  <Text className="text-base font-black text-vj-text mr-1.5">{currencySymbol}</Text>
                  <TextInput
                    value={goldCashRupees}
                    onChangeText={(t) => {
                      setGoldCashRupees(t);
                      setInlineError(null);
                    }}
                    keyboardType="number-pad"
                    placeholder="e.g. 59800"
                    className="flex-1 text-base font-bold text-vj-text py-2"
                  />
                </View>
                {gCashNum > 0 && (
                  <View className="bg-amber-50/60 p-2 rounded-lg border border-amber-200/50">
                    <Text className="text-[11px] font-bold text-amber-900">
                      Cash Rate: {currencySymbol}
                      {formatPaiseShort(gCashPerGramPaise)}/g
                    </Text>
                  </View>
                )}
              </GlassCard>

              {/* SILVER CASH (multiple of ₹10 — FIX-P3-SILVERRATE-1) */}
              <GlassCard className="p-3.5 mb-4">
                <Text className="text-xs font-black text-gray-800 uppercase tracking-wider mb-1">
                  Silver Cash Rate (per KG — Multiples of {currencySymbol}10)
                </Text>
                <View className="flex-row items-center bg-white/70 rounded-xl px-3 py-1 border border-black/10 mb-2">
                  <Text className="text-base font-black text-vj-text mr-1.5">{currencySymbol}</Text>
                  <TextInput
                    value={silverCashRupees}
                    onChangeText={(t) => {
                      setSilverCashRupees(t);
                      setInlineError(null);
                    }}
                    keyboardType="number-pad"
                    placeholder="e.g. 75000"
                    className="flex-1 text-base font-bold text-vj-text py-2"
                  />
                </View>
                {sCashNotMultipleOf10 && (
                  <Text className="text-[11px] font-bold text-red-600 mb-1.5">
                    Must be a multiple of {currencySymbol}10 per KG (e.g. 75000, 75010).
                  </Text>
                )}
                {sCashNum > 0 && !sCashNotMultipleOf10 && (
                  <View className="flex-row justify-between bg-gray-100/80 p-2 rounded-lg border border-gray-200">
                    <Text className="text-[11px] font-bold text-gray-800">
                      Per gram: {currencySymbol}
                      {formatPaiseShort(sCashPerGramPaise)}/g
                    </Text>
                    <Text className="text-[11px] font-bold text-gray-800">
                      Per 10g: {currencySymbol}
                      {formatPaiseShort(sCashPer10gPaise)}
                    </Text>
                  </View>
                )}
              </GlassCard>

              {inlineError && (
                <Text className="text-xs font-bold text-red-600 mb-3 px-1">{inlineError}</Text>
              )}

              <View className="flex-row gap-2.5 mb-6">
                <View className="flex-1">
                  <GlassButton
                    title="Cancel"
                    variant="secondary"
                    onPress={onClose}
                    disabled={isSaving}
                  />
                </View>
                <View className="flex-1">
                  <GlassButton
                    title={isSaving ? 'Saving...' : 'Save Rates'}
                    variant="primary"
                    onPress={handleSave}
                    disabled={isSaving || sCashNotMultipleOf10}
                  />
                </View>
              </View>
            </ScrollView>
          )}
        </View>
      </View>
    </Modal>
  );
}
