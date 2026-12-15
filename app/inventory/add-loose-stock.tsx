// app/inventory/add-loose-stock.tsx — Phase 2 v2.59 Canonical Screen
// Aligned with FEAT-LOOSE-STOCK-1 (v2.23/v2.28), FIX-EFFPRICE-PURITYROUND-1 (v2.14),
// FIX-LOOSE-CATEGORY-1 (v2.38: required categoryId, pre-filled & locked on existing lot),
// FIX-LOOSE-HSN-1 (v2.42), and CURRENCY-DISPLAY-RULE (v1.54).

import React, { useState, useMemo, useCallback, useEffect } from 'react';
import {
  View,
  Text,
  Alert,
  Modal,
  StyleSheet,
  TouchableOpacity,
  ActivityIndicator,
  useWindowDimensions,
} from 'react-native';
import { KeyboardAwareScrollView } from 'react-native-keyboard-aware-scroll-view';
import { useRouter, useFocusEffect } from 'expo-router';
import * as Haptics from 'expo-haptics';
import { TwoToneWrapper } from '@/components/common/TwoToneWrapper';
import {
  GlassCard,
  GlassInput,
  GlassButton,
  GlassPickerInput,
  FixedGlassBar,
  fixedBarStyles,
} from '@/components/ui/Glass';
import { GlassPickerModal, GlassPickerOption } from '@/components/ui/GlassPickerModal';
import { useFirmStore } from '@/store/phase1/useFirmStore';
import { useMastersSyncStore } from '@/store/phase2/mastersSyncStore';
import { appSettingsStore } from '@/store/phase1/appSettingsStore';
import { designRepository } from '@/repositories/phase2/designRepository';
import { categoryRepository } from '@/repositories/phase2/categoryRepository';
import { looseStockLotRepository } from '@/repositories/phase2/looseStockLotRepository';
import { looseStockService } from '@/services/phase2/looseStockService';
import { getUserFriendlyErrorMessage } from '@/constants/errorMessageMap';
import {
  getPurityPresets,
  gramsToMg,
  parseCleanFloat,
  type PurityPreset,
  getCurrencySymbol,
  rupeesToPaise,
  percentToKarat,
  computeEffectivePricePerGram,
} from '@/utils/calculations';
import { JewelryMonogramEmblem } from '@/utils/jewelryIcons';
import { Layers, Scale, Banknote, CheckCircle, Plus, Sparkles, Lock } from 'lucide-react-native';
import type { Category, Design, AddLooseStockInput } from '@/types/phase2/phase2.types';
import { getThemeColors } from '@/constants/theme';

export default function AddLooseStockScreen() {
  const router = useRouter();
  const { width } = useWindowDimensions();
  const isTablet = width >= 768;
  const { activeFirmId } = useFirmStore();
  const activeTheme = appSettingsStore((s: any) => s.theme);
  const isDark = activeTheme === 'dark';
  const colors = getThemeColors(activeTheme);

  const [designs, setDesigns] = useState<Design[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [selectedDesign, setSelectedDesign] = useState<Design | null>(null);
  const [selectedCategory, setSelectedCategory] = useState<Category | null>(null);
  const [categoryLocked, setCategoryLocked] = useState(false);
  const [selectedPurity, setSelectedPurity] = useState<PurityPreset | null>(null);

  const [pieceCount, setPieceCount] = useState('1');
  const [weightGrams, setWeightGrams] = useState('');
  const [ratePerGram, setRatePerGram] = useState('');
  const [wastagePercent, setWastagePercent] = useState('');
  const [hsnCode, setHsnCode] = useState('7113');

  const [loading, setLoading] = useState(false);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  const [pickerModal, setPickerModal] = useState<{
    visible: boolean;
    title: string;
    placeholder?: string;
    options: GlassPickerOption[];
    selectedId: string | null;
    onSelect: (option: GlassPickerOption | null) => void;
  }>({
    visible: false,
    title: '',
    options: [],
    selectedId: null,
    onSelect: () => {},
  });

  const designVersion = useMastersSyncStore((s) => s.designVersion);
  const categoryVersion = useMastersSyncStore((s) => s.categoryVersion);

  const fetchMasters = useCallback(async () => {
    if (!activeFirmId) return;
    try {
      const [designRows, categoryRows] = await Promise.all([
        designRepository.findByFirmId(activeFirmId),
        categoryRepository.findByFirmId(activeFirmId),
      ]);

      const looseOnly = (designRows || [])
        .filter((d) => d.isActive === 1 && d.stockType === 'LOOSE')
        .sort((a, b) =>
          a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true })
        );
      setDesigns(looseOnly);

      const activeCategories = (categoryRows || [])
        .filter((c) => c.isActive === 1)
        .sort((a, b) =>
          a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true })
        );
      setCategories(activeCategories);
    } catch (e) {
      console.error('[AddLooseStockScreen] Failed to fetch masters:', e);
    }
  }, [activeFirmId]);

  useEffect(() => {
    void fetchMasters();
  }, [fetchMasters, designVersion, categoryVersion]);

  useFocusEffect(
    useCallback(() => {
      void fetchMasters();
    }, [fetchMasters])
  );

  // FIX-LOOSE-CATEGORY-1 (v2.38): Pre-fill and lock categoryId when a lot already exists for (design, purity)
  useEffect(() => {
    let active = true;
    const syncExistingLotCategory = async () => {
      if (!activeFirmId || !selectedDesign || !selectedPurity) {
        if (active) setCategoryLocked(false);
        return;
      }
      try {
        const purityPct = parseCleanFloat(selectedPurity.val);
        const existingLot = await looseStockLotRepository.getByDesignAndPurity(
          selectedDesign.id,
          purityPct,
          activeFirmId
        );
        if (!active) return;

        if (existingLot?.categoryId) {
          const matchedCat = categories.find((c) => c.id === existingLot.categoryId) ?? null;
          if (matchedCat) {
            setSelectedCategory(matchedCat);
            setCategoryLocked(true);
            return;
          }
        }
        setCategoryLocked(false);
      } catch {
        if (active) setCategoryLocked(false);
      }
    };

    void syncExistingLotCategory();
    return () => {
      active = false;
    };
  }, [activeFirmId, selectedDesign, selectedPurity, categories]);

  const availablePurityPresets = useMemo(() => {
    return getPurityPresets(selectedDesign ? selectedDesign.metal : 'GOLD');
  }, [selectedDesign]);

  const previewData = useMemo(() => {
    const w = parseCleanFloat(weightGrams);
    const pcs = parseInt(pieceCount.trim(), 10) || 0;
    const r = parseCleanFloat(ratePerGram);
    const wast = parseCleanFloat(wastagePercent);

    const avgWeightGrams = pcs > 0 && w > 0 ? w / pcs : 0;

    let effPricePerGram = r;
    if (r > 0 && selectedPurity && selectedDesign) {
      const pPct = parseCleanFloat(selectedPurity.val);
      effPricePerGram = computeEffectivePricePerGram(r, pPct, wast, selectedDesign.metal);
    }

    const totalRupees = w * effPricePerGram;

    return {
      avgWeightGrams: avgWeightGrams.toFixed(3),
      effectivePricePerGram: effPricePerGram,
      totalValueRupees: totalRupees,
      hasCalculatedRate: r > 0 && selectedPurity !== null,
    };
  }, [weightGrams, pieceCount, ratePerGram, wastagePercent, selectedPurity, selectedDesign]);

  const handleSubmit = async () => {
    try {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    } catch {}
    if (!activeFirmId) {
      Alert.alert('Error', 'No active firm selected.');
      return;
    }
    if (!selectedDesign) {
      Alert.alert('Validation Error', 'Please select a Loose Stock Design.');
      return;
    }
    if (!selectedCategory) {
      Alert.alert('Validation Error', 'Please select a Category.');
      return;
    }
    if (!selectedPurity) {
      Alert.alert('Validation Error', 'Please select a Purity Grade.');
      return;
    }

    if (!/^\d+$/.test(pieceCount.trim()) || parseInt(pieceCount.trim(), 10) <= 0) {
      Alert.alert('Validation Error', 'Piece count must be a valid whole number of at least 1.');
      return;
    }
    const pcsVal = parseInt(pieceCount.trim(), 10);
    const wtGramsVal = parseCleanFloat(weightGrams);

    if (isNaN(wtGramsVal) || wtGramsVal <= 0) {
      Alert.alert('Validation Error', 'Total weight must be greater than 0.');
      return;
    }

    const totalWeightMg = gramsToMg(wtGramsVal);
    const purityPct = parseCleanFloat(selectedPurity.val);
    const resolvedKarat =
      selectedDesign.metal === 'SILVER'
        ? 0
        : (selectedPurity.karat ?? percentToKarat(purityPct) ?? 0);

    const input: AddLooseStockInput = {
      designId: selectedDesign.id,
      categoryId: selectedCategory.id,
      purityPercent: purityPct,
      purityKarat: resolvedKarat,
      pieceCount: pcsVal,
      totalWeightMg,
      hsnCode: hsnCode.trim() || '7113',
    };

    if (ratePerGram.trim()) {
      const parsedRate = parseCleanFloat(ratePerGram);
      if (isNaN(parsedRate) || parsedRate < 0) {
        Alert.alert('Validation Error', 'Invalid Rate Per Gram.');
        return;
      }
      const ratePaise = rupeesToPaise(parsedRate);
      if (typeof ratePaise === 'number') {
        input.purchaseRatePaise = ratePaise;
      }
    }

    if (wastagePercent.trim()) {
      const parsedWastage = parseCleanFloat(wastagePercent);
      if (isNaN(parsedWastage) || parsedWastage < 0) {
        Alert.alert('Validation Error', 'Invalid Wastage Percentage.');
        return;
      }
      input.wastagePercent = parsedWastage;
    }

    setLoading(true);
    try {
      await looseStockService.addLooseStock(input, activeFirmId);
      setSuccessMessage('Loose stock successfully added to inventory pool.');
    } catch (e: unknown) {
      Alert.alert('Error', getUserFriendlyErrorMessage(e));
    } finally {
      setLoading(false);
    }
  };

  return (
    <TwoToneWrapper title="Add Loose Stock" showBack>
      <KeyboardAwareScrollView
        contentContainerStyle={{
          paddingTop: 24,
          paddingBottom: 190,
          paddingHorizontal: 16,
          ...(isTablet ? { maxWidth: 740, alignSelf: 'center', width: '100%' } : {}),
        }}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        enableOnAndroid={true}
        enableAutomaticScroll={true}
        extraScrollHeight={120}
        extraHeight={140}
      >
        <GlassCard style={{ marginBottom: 16 }}>
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              marginBottom: 16,
            }}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Layers size={20} color="#D4AF37" />
              <Text style={{ fontSize: 18, fontWeight: '700', color: colors.vjText }}>
                Design &amp; Fineness
              </Text>
            </View>
            <View
              style={{
                backgroundColor: 'rgba(212, 175, 55, 0.12)',
                paddingHorizontal: 8,
                paddingVertical: 3,
                borderRadius: 6,
                borderWidth: 1,
                borderColor: 'rgba(212, 175, 55, 0.25)',
              }}
            >
              <Text
                style={{ fontSize: 11, fontWeight: '800', color: '#D4AF37', letterSpacing: 0.5 }}
              >
                LOOSE POOL
              </Text>
            </View>
          </View>

          {selectedDesign && (
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 12,
                backgroundColor: isDark ? 'rgba(212, 175, 55, 0.08)' : 'rgba(212, 175, 55, 0.05)',
                padding: 10,
                borderRadius: 12,
                marginBottom: 14,
                borderWidth: 1,
                borderColor: 'rgba(212, 175, 55, 0.2)',
              }}
            >
              <JewelryMonogramEmblem
                designName={selectedDesign.name}
                categoryName={selectedCategory?.name ?? selectedDesign.name}
                metal={selectedDesign.metal}
                size={34}
              />
              <View style={{ flex: 1 }}>
                <Text
                  style={{ fontSize: 14, fontWeight: '700', color: colors.vjText }}
                  numberOfLines={1}
                >
                  {selectedDesign.name}
                </Text>
                <Text
                  style={{
                    fontSize: 11,
                    color: isDark ? 'rgba(255,255,255,0.6)' : 'rgba(92,22,35,0.6)',
                  }}
                >
                  {selectedDesign.metal} • Code: {selectedDesign.code}
                </Text>
              </View>
            </View>
          )}

          <GlassPickerInput
            label="Loose Stock Design *"
            placeholder="Select a loose design..."
            selectedLabel={selectedDesign ? selectedDesign.name : null}
            selectedSublabel={
              selectedDesign ? `${selectedDesign.metal} • Code: ${selectedDesign.code}` : null
            }
            onPress={() => {
              if (designs.length === 0) {
                Alert.alert(
                  'No Loose Designs',
                  'No designs with Stock Type "LOOSE" were found. Please configure a loose stock design in Design Master first.'
                );
                return;
              }
              setPickerModal({
                visible: true,
                title: 'Select Loose Design',
                placeholder: 'Search design...',
                selectedId: selectedDesign?.id || null,
                options: designs.map((d) => ({
                  id: d.id,
                  label: d.name,
                  sublabel: `${d.metal} • ${d.code}`,
                })),
                onSelect: (opt) => {
                  if (!opt) {
                    setSelectedDesign(null);
                    setSelectedPurity(null);
                    setCategoryLocked(false);
                    return;
                  }
                  const sel = designs.find((d) => d.id === opt.id);
                  if (sel) {
                    setSelectedDesign(sel);
                    setSelectedPurity(null);
                    setCategoryLocked(false);
                    if (sel.defaultHsn) setHsnCode(sel.defaultHsn);
                  }
                },
              });
            }}
          />

          <GlassPickerInput
            label="Purity Grade *"
            placeholder={selectedDesign ? 'Select purity grade...' : 'Select a design first'}
            selectedLabel={selectedPurity ? selectedPurity.label : null}
            selectedSublabel={selectedPurity ? `${selectedPurity.val}% Fineness` : null}
            onPress={() => {
              if (!selectedDesign) {
                Alert.alert('Required', 'Please select a Loose Design first.');
                return;
              }
              setPickerModal({
                visible: true,
                title: `Select ${selectedDesign.metal} Purity`,
                placeholder: 'Search purity...',
                selectedId: selectedPurity?.id || null,
                options: availablePurityPresets.map((p) => ({
                  id: p.id,
                  label: p.label,
                  sublabel: `${p.val}% Fineness`,
                })),
                onSelect: (opt) => {
                  if (!opt) return setSelectedPurity(null);
                  const sel = availablePurityPresets.find((p) => p.id === opt.id);
                  if (sel) setSelectedPurity(sel);
                },
              });
            }}
          />

          {/* FIX-LOOSE-CATEGORY-1 (v2.38): Required Category selector, locked on merge into existing lot */}
          <GlassPickerInput
            label={categoryLocked ? 'Category * (Locked to Existing Lot)' : 'Category *'}
            placeholder="Select a category..."
            selectedLabel={selectedCategory ? selectedCategory.name : null}
            selectedSublabel={
              selectedCategory
                ? categoryLocked
                  ? `${selectedCategory.code} • Existing pool category`
                  : `Code: ${selectedCategory.code}`
                : null
            }
            onPress={() => {
              if (categoryLocked) {
                Alert.alert(
                  'Category Locked',
                  'This design + purity pool is already assigned to this category. New stock will merge into the existing pool.'
                );
                return;
              }
              if (categories.length === 0) {
                Alert.alert(
                  'No Categories',
                  'Please create at least one category in Category Master first.'
                );
                return;
              }
              setPickerModal({
                visible: true,
                title: 'Select Category',
                placeholder: 'Search category...',
                selectedId: selectedCategory?.id || null,
                options: categories.map((c) => ({
                  id: c.id,
                  label: c.name,
                  sublabel: c.code,
                })),
                onSelect: (opt) => {
                  if (!opt) return setSelectedCategory(null);
                  const sel = categories.find((c) => c.id === opt.id);
                  if (sel) setSelectedCategory(sel);
                },
              });
            }}
          />
          {categoryLocked && (
            <View style={s.lockedHintRow}>
              <Lock size={11} color="#D4AF37" />
              <Text style={[s.lockedHintText, { color: colors.vjText }]}>
                Existing lot found — category pre-filled and locked for pool merge.
              </Text>
            </View>
          )}

          <GlassInput
            label="HSN Code *"
            placeholder="e.g. 7113"
            value={hsnCode}
            onChangeText={setHsnCode}
            keyboardType="number-pad"
          />
        </GlassCard>

        <GlassCard style={{ marginBottom: 16 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 16 }}>
            <Scale size={20} color="#D4AF37" />
            <Text style={{ fontSize: 18, fontWeight: '700', color: colors.vjText }}>
              Stock Metrics
            </Text>
          </View>

          <View style={{ flexDirection: 'row', gap: 12 }}>
            <View style={{ flex: 1 }}>
              <GlassInput
                label="Piece Count *"
                placeholder="e.g. 20"
                keyboardType="number-pad"
                value={pieceCount}
                onChangeText={setPieceCount}
                unit="pcs"
              />
            </View>
            <View style={{ flex: 1 }}>
              <GlassInput
                label="Total Weight *"
                placeholder="0.000"
                keyboardType="decimal-pad"
                value={weightGrams}
                onChangeText={setWeightGrams}
                unit="g"
              />
            </View>
          </View>

          <View
            style={{
              backgroundColor: isDark ? 'rgba(212,175,55,0.1)' : 'rgba(212,175,55,0.08)',
              padding: 14,
              borderRadius: 12,
              marginTop: 6,
              borderWidth: 1,
              borderColor: 'rgba(212, 175, 55, 0.22)',
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
            }}
          >
            <Text style={{ fontSize: 12, color: colors.vjText, fontWeight: '600' }}>
              Average Piece Weight:
            </Text>
            <Text
              style={{
                fontFamily: 'monospace',
                fontWeight: '800',
                fontSize: 14,
                color: '#D4AF37',
              }}
            >
              {previewData.avgWeightGrams} g
            </Text>
          </View>
        </GlassCard>

        <GlassCard style={{ marginBottom: 24 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 16 }}>
            <Banknote size={20} color="#D4AF37" />
            <Text style={{ fontSize: 18, fontWeight: '700', color: colors.vjText }}>
              Costing &amp; Valuation (Optional)
            </Text>
          </View>

          <View style={{ flexDirection: 'row', gap: 12 }}>
            <View style={{ flex: 1.2 }}>
              <GlassInput
                label="Rate / g"
                placeholder="e.g. 6800"
                keyboardType="decimal-pad"
                value={ratePerGram}
                onChangeText={setRatePerGram}
                unit={`${getCurrencySymbol()}/g`}
              />
            </View>
            <View style={{ flex: 0.8 }}>
              <GlassInput
                label="Wastage"
                placeholder="0.00"
                keyboardType="decimal-pad"
                value={wastagePercent}
                onChangeText={setWastagePercent}
                unit="%"
              />
            </View>
          </View>

          <View
            style={{
              backgroundColor: isDark ? '#1C1418' : colors.vjText,
              padding: 16,
              borderRadius: 14,
              marginTop: 8,
              borderWidth: 1,
              borderColor: 'rgba(212, 175, 55, 0.3)',
            }}
          >
            <View
              style={{
                flexDirection: 'row',
                justifyContent: 'space-between',
                alignItems: 'center',
                marginBottom: 4,
              }}
            >
              <Text
                style={{
                  fontSize: 12,
                  color: 'rgba(255,255,255,0.7)',
                  textTransform: 'uppercase',
                  fontWeight: '700',
                }}
              >
                Estimated Lot Value
              </Text>
              {previewData.hasCalculatedRate && (
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                  <Sparkles size={11} color="#D4AF37" />
                  <Text style={{ fontSize: 11, color: '#D4AF37', fontWeight: '700' }}>
                    Eff: {getCurrencySymbol()}
                    {previewData.effectivePricePerGram.toFixed(2)}/g
                  </Text>
                </View>
              )}
            </View>
            <Text
              style={{
                fontSize: 28,
                fontWeight: '800',
                color: '#FCFBF8',
                fontFamily: 'monospace',
              }}
            >
              {getCurrencySymbol()}
              {previewData.totalValueRupees.toLocaleString('en-IN', {
                minimumFractionDigits: 2,
                maximumFractionDigits: 2,
              })}
            </Text>
          </View>
        </GlassCard>

        <View style={{ height: 40 }} />
      </KeyboardAwareScrollView>

      <FixedGlassBar>
        <TouchableOpacity
          style={fixedBarStyles.pillSecondaryBtn}
          onPress={() => router.back()}
          disabled={loading}
        >
          <Text style={fixedBarStyles.pillSecondaryText}>Cancel</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={fixedBarStyles.pillPrimaryBtn}
          onPress={handleSubmit}
          disabled={loading}
        >
          {loading ? (
            <ActivityIndicator color="#fff" size="small" />
          ) : (
            <>
              <Plus size={18} color="#fff" />
              <Text style={fixedBarStyles.pillPrimaryText}>Add to Pool</Text>
            </>
          )}
        </TouchableOpacity>
      </FixedGlassBar>

      <Modal visible={!!successMessage} transparent animationType="fade">
        <View style={s.modalOverlayCenter}>
          <View
            style={[
              s.successModalContent,
              {
                backgroundColor: isDark ? '#23181C' : '#FCFBF8',
                borderColor: isDark ? 'rgba(212, 175, 55, 0.25)' : 'rgba(255,255,255,0.5)',
              },
            ]}
          >
            <View style={s.successIconContainer}>
              <CheckCircle size={56} color="#10B981" />
            </View>
            <Text style={[s.successTitle, { color: colors.vjText }]}>Added to Pool</Text>
            <Text
              style={[
                s.successSubtitle,
                { color: isDark ? 'rgba(255,255,255,0.65)' : 'rgba(92,22,35,0.6)' },
              ]}
            >
              {successMessage}
            </Text>

            <View style={{ width: '100%', marginTop: 16 }}>
              <GlassButton
                title="Done"
                onPress={() => {
                  setSuccessMessage(null);
                  router.back();
                }}
              />
            </View>
          </View>
        </View>
      </Modal>

      <GlassPickerModal
        visible={pickerModal.visible}
        title={pickerModal.title}
        placeholder={pickerModal.placeholder}
        options={pickerModal.options}
        selectedId={pickerModal.selectedId}
        onClose={() => setPickerModal((p) => ({ ...p, visible: false }))}
        onSelect={pickerModal.onSelect}
      />
    </TwoToneWrapper>
  );
}

const s = StyleSheet.create({
  lockedHintRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: -6,
    marginBottom: 12,
    paddingHorizontal: 4,
  },
  lockedHintText: {
    fontSize: 11,
    fontWeight: '600',
    opacity: 0.7,
  },
  modalOverlayCenter: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.6)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  successModalContent: {
    backgroundColor: '#FCFBF8',
    width: '100%',
    maxWidth: 400,
    borderRadius: 24,
    padding: 32,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.5)',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.25,
    shadowRadius: 20,
    elevation: 10,
  },
  successIconContainer: {
    marginBottom: 16,
    backgroundColor: 'rgba(16, 185, 129, 0.1)',
    padding: 16,
    borderRadius: 50,
  },
  successTitle: {
    fontSize: 24,
    fontWeight: '800',
    marginBottom: 8,
  },
  successSubtitle: {
    fontSize: 14,
    textAlign: 'center',
    marginBottom: 24,
  },
});
