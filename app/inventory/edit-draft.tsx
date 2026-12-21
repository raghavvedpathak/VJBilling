// app/inventory/edit-draft.tsx — Phase 2 v2.59 Canonical Screen
// Aligned with Step 6.5, FIX-EFFPRICE-GATE-1 (v2.01), FIX-SILVER-PURITY-1 (v1.46),
// GAP-P2-SIZE-EDIT-1 (v1.78), FEAT-ITEM-CORRECTION-1 (v1.88 / FIX-V189-RETIRE-1),
// and FIX-UPDATEITEM-PURITY-1 (v2.41).

import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  ActivityIndicator,
  Modal,
  useWindowDimensions,
} from 'react-native';
import { KeyboardAwareScrollView } from 'react-native-keyboard-aware-scroll-view';
import { useLocalSearchParams, useRouter } from 'expo-router';
import * as Haptics from 'expo-haptics';
import { TwoToneWrapper } from '@/components/common/TwoToneWrapper';
import { useFirmStore } from '@/store/phase1/useFirmStore';
import { itemRepository } from '@/repositories/phase2/itemRepository';
import { itemService } from '@/services/phase2/itemService';
import { getUserFriendlyErrorMessage } from '@/constants/errorMessageMap';
import { 
  formatSKUDisplay, 
  percentToKarat, 
  formatKaratBadge,
  resolveFineWeightMg, 
  computeFineGoldChargedMg, 
  computeEffectivePricePerGram,
  computeVaultTruthGrams,
  computeCostTruthGrams,
  computeWastageGoldGrams,
  computeAbsoluteTotalCostRupees,
  rupeesToPaise,
  getCurrencySymbol,
  getPurityPresets,
  isPresetMatchingPurity,
  parseCleanFloat,
} from '@/utils/calculations';
import { JewelryMonogramEmblem } from '@/utils/jewelryIcons';
import { Edit3, Save, Calculator, CheckCircle, Package, Trash2, ShieldCheck, Scale, Layers } from 'lucide-react-native';
import { GlassButton, GlassPickerInput, GlassInput, FixedGlassBar, fixedBarStyles, HeaderPill, GlassCard } from '@/components/ui/Glass';
import { GlassPickerModal, GlassPickerOption } from '@/components/ui/GlassPickerModal';
import { appSettingsStore } from '@/store/phase1/appSettingsStore';
import { COLORS, getThemeColors } from '@/constants/theme';
import type { Item } from '@/types/phase2/phase2.types';

export default function EditDraftScreen() {
  const router = useRouter();
  const { width } = useWindowDimensions();
  const isTablet = width >= 768;
  const { activeFirmId } = useFirmStore();
  const params = useLocalSearchParams<{ itemId: string }>();
  const itemId = Array.isArray(params.itemId) ? params.itemId[0] : params.itemId;

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [sku, setSku] = useState('');
  const [initialItem, setInitialItem] = useState<Item | null>(null);
  const [initialHuid, setInitialHuid] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [deleteReason, setDeleteReason] = useState('');
  const [isDeleting, setIsDeleting] = useState(false);

  // Form State
  const [grossG, setGrossG] = useState('');
  const [stoneG, setStoneG] = useState('');
  const [beadsG, setBeadsG] = useState('');
  
  const [purityPercent, setPurityPercent] = useState('');
  const [wastagePercent, setWastagePercent] = useState('');

  const [purchaseRate, setPurchaseRate] = useState('');
  const [makingCharge, setMakingCharge] = useState('');
  const [stoneCost, setStoneCost] = useState('');

  const [sizeValue, setSizeValue] = useState('');
  const [sizeUnit, setSizeUnit] = useState<'INCH' | 'MM' | 'CM' | 'RING_SIZE' | ''>('');

  const [location, setLocation] = useState('');
  const [huid, setHuid] = useState('');
  const [metal, setMetal] = useState<'GOLD' | 'SILVER'>('GOLD');
  const [reason] = useState('Draft modification before activation');

  const activeTheme = appSettingsStore((s: any) => s.theme);
  const isDark = activeTheme === 'dark';
  const colors = getThemeColors(activeTheme);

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

  useEffect(() => {
    let active = true;
    const loadItem = async () => {
      if (!activeFirmId || !itemId) return;
      setLoading(true);
      try {
        const item = await itemRepository.getById(activeFirmId, itemId);
        
        if (active && item) {
          if (item.status !== 'DRAFT') {
            setErrorMessage('Only DRAFT items can be edited here.');
            return;
          }
          setInitialItem(item);
          setSku(formatSKUDisplay(item.sku));
          setInitialHuid(item.huid || null);
          
          setGrossG((item.grossWeightMg / 1000).toString());
          setStoneG((item.stoneWeightMg / 1000).toString());
          setBeadsG((item.beadsWeightMg / 1000).toString());
          setPurityPercent(item.purityPercent.toString());
          setWastagePercent((item.wastagePercent || 0).toString());
          setPurchaseRate(item.purchaseRatePaise ? (item.purchaseRatePaise / 100).toString() : '');
          setMakingCharge(item.makingChargePaise ? (item.makingChargePaise / 100).toString() : '');
          setStoneCost(item.stoneCostPaise ? (item.stoneCostPaise / 100).toString() : '');
          setSizeValue(item.sizeValue !== null && item.sizeValue !== undefined ? item.sizeValue.toString() : '');
          setSizeUnit((item.sizeUnit as 'INCH' | 'MM' | 'CM' | 'RING_SIZE') || '');
          setLocation(item.location || '');
          setHuid(item.huid || '');
          setMetal(item.metal);
        } else if (active) {
          setErrorMessage('Failed to load item details.');
        }
      } catch (error: any) {
        console.error('[EditDraft] Failed to load item:', error);
        if (active) setErrorMessage('Failed to load item details.');
      } finally {
        if (active) setLoading(false);
      }
    };
    loadItem();
    return () => { active = false; };
  }, [itemId, activeFirmId]);

  const liveWastageSeparation = useMemo(() => {
    const gross = parseCleanFloat(grossG);
    const stone = parseCleanFloat(stoneG);
    const beads = parseCleanFloat(beadsG);
    const purity = parseCleanFloat(purityPercent);
    const wastage = parseCleanFloat(wastagePercent);
    const rate = parseCleanFloat(purchaseRate);
    const making = parseCleanFloat(makingCharge);
    const stoneC = parseCleanFloat(stoneCost);

    const netWeightG = Math.max(0, gross - stone - beads);
    const netWeightMg = Math.round(netWeightG * 1000);
    const { fineWeightMg } = resolveFineWeightMg(netWeightMg, purity, metal);
    const vaultTruth = computeVaultTruthGrams(fineWeightMg);

    const fineGoldChargedMg = computeFineGoldChargedMg(netWeightMg, purity, wastage, metal);
    const costTruth = computeCostTruthGrams(fineGoldChargedMg, fineWeightMg);
    const wastageMetal = computeWastageGoldGrams(costTruth, vaultTruth);
    
    const effectivePricePerGram = computeEffectivePricePerGram(rate, purity, wastage, metal);
    const absoluteTotalCost = computeAbsoluteTotalCostRupees(netWeightG, effectivePricePerGram, making, stoneC);
    const metalCostRupees = netWeightG * effectivePricePerGram;

    const hasRateData = rate > 0 && netWeightG > 0;
    const hasCostData = (rate > 0 || making > 0 || stoneC > 0) && netWeightG > 0;

    const finParts: string[] = [];
    if (rate > 0) finParts.push(`Metal: ${getCurrencySymbol()}${metalCostRupees.toLocaleString('en-IN', { maximumFractionDigits: 0 })}`);
    if (making > 0) finParts.push(`Labour: ${getCurrencySymbol()}${making.toLocaleString('en-IN')}`);
    if (stoneC > 0) finParts.push(`Stone: ${getCurrencySymbol()}${stoneC.toLocaleString('en-IN')}`);
    const financialBreakdownText = finParts.length > 0 ? finParts.join(' + ') : 'Base Metal Cost';

    let weightBreakdownText = `Gross: ${gross.toFixed(3)}g`;
    if (stone > 0 || beads > 0) {
      const deductions: string[] = [];
      if (stone > 0) deductions.push(`Stone: ${stone.toFixed(3)}g`);
      if (beads > 0) deductions.push(`Beads: ${beads.toFixed(3)}g`);
      weightBreakdownText = `Gross: ${gross.toFixed(3)}g - ${deductions.join(' - ')}`;
    }

    return {
      isValid: netWeightG > 0 && purity > 0,
      netWeight: netWeightG.toFixed(3) + ' g',
      weightBreakdown: weightBreakdownText,
      purityRaw: purity,
      wastageRaw: wastage,
      totalTouch: (purity + wastage).toFixed(2) + '%',
      vaultTruth: vaultTruth.toFixed(3) + ' g',
      wastageMetal: wastageMetal.toFixed(3) + ' g',
      costTruth: costTruth.toFixed(3) + ' g',
      hasRateData,
      hasCostData,
      financialBreakdown: financialBreakdownText,
      pricePerGram: effectivePricePerGram,
      totalAmount: absoluteTotalCost,
    };
  }, [grossG, stoneG, beadsG, purityPercent, wastagePercent, purchaseRate, makingCharge, stoneCost, metal]);

  const computedKarat = useMemo(() => {
    return formatKaratBadge(purityPercent, metal || 'GOLD') || '';
  }, [purityPercent, metal]);

  const handleOpenDiscard = useCallback(() => {
    setDeleteReason('');
    setShowDeleteModal(true);
  }, []);

  // FIX-V189-RETIRE-1: Routes draft deletion through canonical itemService.deleteItem() with reason
  const handleConfirmDelete = useCallback(async () => {
    if (!activeFirmId || !itemId) return;
    const trimmed = deleteReason.trim();
    if (!trimmed) {
      setErrorMessage('Please enter a reason to delete this draft item.');
      return;
    }

    setIsDeleting(true);
    try {
      try {
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
      } catch {}
      await itemService.deleteItem(itemId, activeFirmId, trimmed);
      setShowDeleteModal(false);
      router.back();
    } catch (err: unknown) {
      setShowDeleteModal(false);
      setErrorMessage(getUserFriendlyErrorMessage(err));
    } finally {
      setIsDeleting(false);
    }
  }, [activeFirmId, itemId, deleteReason, router]);

  const handleSave = async () => {
    if (!activeFirmId || !itemId || !initialItem) return;

    const parsedGross = parseCleanFloat(grossG);
    const parsedStone = parseCleanFloat(stoneG);
    const parsedBeads = parseCleanFloat(beadsG);
    const parsedPurity = parseCleanFloat(purityPercent);
    const parsedWastage = parseCleanFloat(wastagePercent);

    if (parsedGross <= 0) {
      setErrorMessage('Gross weight must be greater than 0.');
      return;
    }
    if (parsedStone + parsedBeads >= parsedGross) {
      setErrorMessage('Net weight (Gross - Stone - Beads) must be greater than 0.');
      return;
    }
    if (parsedPurity <= 0 || parsedPurity > 100) {
      setErrorMessage('Purity must be between 0.01% and 100%.');
      return;
    }

    const hasSizeVal = sizeValue.trim() !== '';
    const hasSizeUnit = sizeUnit.trim() !== '';
    if ((hasSizeVal && !hasSizeUnit) || (!hasSizeVal && hasSizeUnit)) {
      setErrorMessage('Size Value and Size Unit must both be specified together, or both left blank.');
      return;
    }

    const parsedSizeVal = hasSizeVal ? parseCleanFloat(sizeValue) : null;
    if (parsedSizeVal !== null && parsedSizeVal <= 0) {
      setErrorMessage('Size value must be greater than 0.');
      return;
    }

    let huidUpper: string | null = null;
    if (huid.trim()) {
      huidUpper = huid.trim().toUpperCase();
      if (!/^[A-Z0-9]{6}$/.test(huidUpper)) {
        setErrorMessage('BIS HUID must be exactly 6 alphanumeric characters.');
        return;
      }
    }

    try { Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium); } catch {}
    setSaving(true);
    try {
      const newGrossMg = Math.round(parsedGross * 1000);
      const newStoneMg = Math.round(parsedStone * 1000);
      const newBeadsMg = Math.round(parsedBeads * 1000);
      
      const newPurityKarat = metal === 'GOLD' ? (percentToKarat(parsedPurity) || 0) : 0;
      const newRatePaise = purchaseRate.trim() ? rupeesToPaise(parseCleanFloat(purchaseRate)) : null;
      const newMakingPaise = makingCharge.trim() ? rupeesToPaise(parseCleanFloat(makingCharge)) : null;
      const newStoneCostPaise = stoneCost.trim() ? rupeesToPaise(parseCleanFloat(stoneCost)) : null;
      const parsedSizeUnit: 'INCH' | 'MM' | 'CM' | 'RING_SIZE' | null = 
        hasSizeUnit && sizeUnit !== '' ? (sizeUnit as 'INCH' | 'MM' | 'CM' | 'RING_SIZE') : null;

      const weightsChanged =
        newGrossMg !== initialItem.grossWeightMg ||
        newStoneMg !== initialItem.stoneWeightMg ||
        newBeadsMg !== initialItem.beadsWeightMg ||
        parsedWastage !== (initialItem.wastagePercent || 0);

      // 1. Update non-weight attributes (also recomputes purity-derived fields per FIX-UPDATEITEM-PURITY-1)
      await itemService.updateItem(
        itemId, 
        activeFirmId, 
        {
          purityPercent: parsedPurity,
          purityKarat: newPurityKarat,
          purchaseRatePaise: newRatePaise,
          makingChargePaise: newMakingPaise,
          stoneCostPaise: newStoneCostPaise,
          location: location.trim() || null,
          sizeValue: parsedSizeVal,
          sizeUnit: parsedSizeUnit,
        },
        reason
      );

      // 2. Call adjustWeight() ONLY when physical weights or wastage changed
      if (weightsChanged) {
        await itemService.adjustWeight(
          itemId,
          activeFirmId,
          newGrossMg,
          newStoneMg,
          newBeadsMg,
          reason,
          parsedWastage
        );
      }

      // 3. HUID assignment / correction branch (FEAT-ITEM-CORRECTION-1 v1.88)
      if (huidUpper && huidUpper !== initialHuid) {
        if (!initialHuid) {
          await itemService.addHUID(itemId, activeFirmId, huidUpper);
        } else {
          await itemService.correctHUID(itemId, activeFirmId, huidUpper, reason);
        }
      }

      setSuccessMessage('Draft details updated successfully.');
    } catch (error: unknown) {
      setErrorMessage(getUserFriendlyErrorMessage(error));
    } finally {
      setSaving(false);
    }
  };

  const draftHeaderPills = (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginTop: 4 }}>
      <HeaderPill icon={<Edit3 size={12} color={colors.vjBg} />} label={sku || 'Draft Item'} />
      <HeaderPill icon={<Package size={12} color="#D97706" />} label="DRAFT CORRECTION" variant="warning" />
    </View>
  );

  return (
    <TwoToneWrapper title="Edit Draft" showBack headerContent={draftHeaderPills}>
      <View style={{ flex: 1 }}>
        {loading ? (
          <View style={s.center}>
            <ActivityIndicator size="large" color={colors.vjAccent} />
          </View>
        ) : (
          <KeyboardAwareScrollView 
            showsVerticalScrollIndicator={false} 
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
            enableOnAndroid={true}
            enableAutomaticScroll={true}
            extraScrollHeight={120}
            extraHeight={140}
            contentContainerStyle={{
              paddingBottom: 220,
              paddingTop: 16,
              paddingHorizontal: 16,
              ...(isTablet ? { maxWidth: 740, alignSelf: 'center', width: '100%' } : {}),
            }}
          >
            {/* ITEM SUMMARY BANNER */}
            {initialItem && (
              <View style={[
                s.itemBanner,
                {
                  backgroundColor: isDark ? 'rgba(212, 175, 55, 0.08)' : 'rgba(212, 175, 55, 0.05)',
                  borderColor: isDark ? 'rgba(212, 175, 55, 0.25)' : 'rgba(212, 175, 55, 0.2)',
                }
              ]}>
                <JewelryMonogramEmblem
                  metal={initialItem.metal}
                  size={42}
                />
                <View style={{ flex: 1 }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                    <Text style={[s.bannerSku, { color: colors.vjText }]}>{sku}</Text>
                    <View style={[
                      s.metalBadge,
                      {
                        backgroundColor: initialItem.metal === 'GOLD' ? `${COLORS.bullionGold}20` : `${COLORS.bullionSilver}20`,
                        borderColor: initialItem.metal === 'GOLD' ? COLORS.bullionGold : COLORS.bullionSilver,
                      }
                    ]}>
                      <Text style={[
                        s.metalBadgeText,
                        { color: initialItem.metal === 'GOLD' ? COLORS.bullionGold : (isDark ? '#E5E7EB' : '#4B5563') }
                      ]}>
                        {initialItem.metal}
                      </Text>
                    </View>
                  </View>
                  <Text style={[s.bannerPurity, { color: isDark ? 'rgba(255,255,255,0.65)' : 'rgba(92,22,35,0.65)' }]}>
                    Initial Purity: {initialItem.purityPercent}% Fineness • {formatSKUDisplay(initialItem.sku)}
                  </Text>
                </View>
              </View>
            )}

            {/* SECTION 1: WEIGHTS */}
            <View style={[
              s.card,
              {
                backgroundColor: isDark ? 'rgba(28, 20, 24, 0.96)' : '#fff',
                borderColor: isDark ? 'rgba(212, 175, 55, 0.22)' : `${colors.vjAccent}25`,
              }
            ]}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 14 }}>
                <Scale size={18} color="#D4AF37" />
                <Text style={[s.sectionTitle, { color: colors.vjText, marginBottom: 0 }]}>Weights</Text>
              </View>

              <View style={s.row}>
                <View style={[s.inputGroup, { flex: 1, paddingRight: 4 }]}>
                  <GlassInput 
                    label="Gross Wt *"
                    value={grossG} 
                    onChangeText={setGrossG} 
                    keyboardType="decimal-pad"
                    unit="g"
                  />
                </View>
                <View style={[s.inputGroup, { flex: 1, paddingHorizontal: 4 }]}>
                  <GlassInput 
                    label="Stone Wt"
                    value={stoneG} 
                    onChangeText={setStoneG} 
                    keyboardType="decimal-pad"
                    unit="g"
                  />
                </View>
                <View style={[s.inputGroup, { flex: 1, paddingLeft: 4 }]}>
                  <GlassInput 
                    label="Beads Wt"
                    value={beadsG} 
                    onChangeText={setBeadsG} 
                    keyboardType="decimal-pad"
                    unit="g"
                  />
                </View>
              </View>
            </View>

            {/* SECTION 2: PURITY & FINANCIALS */}
            <View style={[
              s.card,
              {
                backgroundColor: isDark ? 'rgba(28, 20, 24, 0.96)' : '#fff',
                borderColor: isDark ? 'rgba(212, 175, 55, 0.22)' : `${colors.vjAccent}25`,
              }
            ]}>
              <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <Layers size={18} color="#D4AF37" />
                  <Text style={[s.sectionTitle, { color: colors.vjText, marginBottom: 0 }]}>Purity & Fineness</Text>
                </View>
                {computedKarat ? (
                  <View style={{
                    backgroundColor: 'rgba(212,175,55,0.18)',
                    paddingHorizontal: 8,
                    paddingVertical: 3,
                    borderRadius: 6,
                    borderWidth: 1,
                    borderColor: 'rgba(212,175,55,0.3)',
                  }}>
                    <Text style={{ fontSize: 11, fontWeight: '800', color: '#D4AF37' }}>{computedKarat}</Text>
                  </View>
                ) : null}
              </View>

              <View style={s.row}>
                <View style={[s.inputGroup, { flex: 1, paddingRight: 6 }]}>
                  <GlassInput 
                    label="Purity % *"
                    value={purityPercent} 
                    onChangeText={setPurityPercent} 
                    keyboardType="decimal-pad"
                    unit="%"
                  />
                </View>
                <View style={[s.inputGroup, { flex: 1, paddingLeft: 6 }]}>
                  <GlassInput 
                    label="Wastage %"
                    value={wastagePercent} 
                    onChangeText={setWastagePercent} 
                    keyboardType="decimal-pad"
                    unit="%"
                  />
                </View>
              </View>

              {/* Hallmark Purity Presets */}
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 2, marginBottom: 14 }}>
                {getPurityPresets(metal || 'GOLD').map((preset) => {
                  const isSelected = isPresetMatchingPurity(purityPercent, preset.val);
                  return (
                    <TouchableOpacity
                      key={preset.id}
                      onPress={() => {
                        try { Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light); } catch {}
                        setPurityPercent(preset.val);
                      }}
                      style={{
                        backgroundColor: isSelected ? '#D4AF37' : (isDark ? 'rgba(212,175,55,0.14)' : 'rgba(212,175,55,0.09)'),
                        paddingHorizontal: 10,
                        paddingVertical: 5,
                        borderRadius: 8,
                        borderWidth: 1,
                        borderColor: isSelected ? '#D4AF37' : (isDark ? 'rgba(212,175,55,0.25)' : 'rgba(212,175,55,0.18)'),
                      }}
                    >
                      <Text style={{
                        fontSize: 11,
                        fontWeight: '700',
                        color: isSelected ? '#FFF' : colors.vjText,
                      }}>
                        {preset.label}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>

              <View style={s.row}>
                <View style={[s.inputGroup, { flex: 1, paddingRight: 4 }]}>
                  <GlassInput 
                    label="Rate / g"
                    value={purchaseRate} 
                    onChangeText={setPurchaseRate} 
                    keyboardType="decimal-pad"
                    unit={`${getCurrencySymbol()}/g`}
                  />
                </View>
                <View style={[s.inputGroup, { flex: 1, paddingHorizontal: 4 }]}>
                  <GlassInput 
                    label="Labour"
                    value={makingCharge} 
                    onChangeText={setMakingCharge} 
                    keyboardType="decimal-pad"
                    unit={getCurrencySymbol()}
                  />
                </View>
                <View style={[s.inputGroup, { flex: 1, paddingLeft: 4 }]}>
                  <GlassInput 
                    label="Stone Cost"
                    value={stoneCost} 
                    onChangeText={setStoneCost} 
                    keyboardType="decimal-pad"
                    unit={getCurrencySymbol()}
                  />
                </View>
              </View>
            </View>

            {/* SECTION 3: TRACKING & SIZING */}
            <View style={[
              s.card,
              {
                backgroundColor: isDark ? 'rgba(28, 20, 24, 0.96)' : '#fff',
                borderColor: isDark ? 'rgba(212, 175, 55, 0.22)' : `${colors.vjAccent}25`,
              }
            ]}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 14 }}>
                <ShieldCheck size={18} color="#D4AF37" />
                <Text style={[s.sectionTitle, { color: colors.vjText, marginBottom: 0 }]}>Tracking & Sizing</Text>
              </View>

              <View style={s.row}>
                <View style={[s.inputGroup, { flex: 1, paddingRight: 6 }]}>
                  <GlassInput 
                    label="Showroom Location"
                    placeholder="e.g. TRAY-A1"
                    value={location} 
                    onChangeText={setLocation} 
                    autoCapitalize="characters" 
                  />
                </View>
                <View style={[s.inputGroup, { flex: 1, paddingLeft: 6 }]}>
                  <GlassInput 
                    label="BIS HUID"
                    placeholder="6 characters"
                    value={huid} 
                    onChangeText={(t) => setHuid(t.toUpperCase())} 
                    autoCapitalize="characters" 
                    maxLength={6} 
                  />
                </View>
              </View>

              <View style={[s.row, { marginTop: 4 }]}>
                <View style={[s.inputGroup, { flex: 1, paddingRight: 6 }]}>
                  <GlassInput 
                    label="Size Value"
                    value={sizeValue} 
                    onChangeText={setSizeValue} 
                    keyboardType="decimal-pad" 
                    placeholder="e.g. 2.4" 
                  />
                </View>
                <View style={[s.inputGroup, { flex: 1, paddingLeft: 6 }]}>
                  <GlassPickerInput
                    label="Size Unit"
                    placeholder="Select Unit..."
                    selectedLabel={
                      sizeUnit
                        ? { INCH: 'Inches (INCH)', MM: 'Millimeters (MM)', CM: 'Centimeters (CM)', RING_SIZE: 'Ring Size' }[sizeUnit] || sizeUnit
                        : null
                    }
                    onPress={() => {
                      setPickerModal({
                        visible: true,
                        title: 'Select Size Unit',
                        placeholder: 'Search unit...',
                        selectedId: sizeUnit || null,
                        options: [
                          { id: 'INCH', label: 'Inches (INCH)' },
                          { id: 'MM', label: 'Millimeters (MM)' },
                          { id: 'CM', label: 'Centimeters (CM)' },
                          { id: 'RING_SIZE', label: 'Ring Size' },
                        ],
                        onSelect: (opt) => {
                          if (!opt) return setSizeUnit('');
                          setSizeUnit(opt.id as 'INCH' | 'MM' | 'CM' | 'RING_SIZE');
                        },
                      });
                    }}
                  />
                </View>
              </View>
            </View>

            {/* Live Cost Preview */}
            {liveWastageSeparation.isValid && (
              <View style={{ marginBottom: 16, marginTop: 4 }}>
                <GlassCard style={{
                  backgroundColor: isDark ? 'rgba(28, 20, 24, 0.98)' : 'rgba(252,251,248, 0.98)',
                  borderColor: '#D4AF37',
                  borderWidth: 1.5,
                  padding: 16,
                  borderRadius: 16,
                }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12, paddingBottom: 10, borderBottomWidth: 1, borderBottomColor: isDark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.05)' }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                      <View style={{ width: 28, height: 28, borderRadius: 8, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(245, 158, 11, 0.15)', borderWidth: 1, borderColor: 'rgba(245, 158, 11, 0.3)' }}>
                        <Calculator size={16} color="#D4AF37" />
                      </View>
                      <View>
                        <Text style={{ fontSize: 12, fontWeight: '900', textTransform: 'uppercase', letterSpacing: 0.8, color: colors.vjAccent }}>Live Cost Breakdown</Text>
                        <Text style={{ fontSize: 10, color: `${colors.vjText}80`, fontWeight: '600' }}>Real-Time Inventory Accounting</Text>
                      </View>
                    </View>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 8, paddingVertical: 4, borderRadius: 999, backgroundColor: 'rgba(16, 185, 129, 0.1)', borderWidth: 1, borderColor: 'rgba(16, 185, 129, 0.2)' }}>
                      <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: '#10B981' }} />
                      <Text style={{ fontSize: 9, fontWeight: '900', color: '#047857', letterSpacing: 0.8 }}>LIVE</Text>
                    </View>
                  </View>

                  <View style={{ flexDirection: 'row', gap: 10, marginBottom: 12 }}>
                    <View style={{ flex: 1, padding: 10, borderRadius: 12, backgroundColor: isDark ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.02)', borderWidth: 1, borderColor: isDark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.05)' }}>
                      <Text style={{ fontSize: 10, fontWeight: '700', color: `${colors.vjText}80`, textTransform: 'uppercase', letterSpacing: 0.5 }}>Net Weight</Text>
                      <Text style={{ fontSize: 16, fontWeight: '900', color: colors.vjText, fontFamily: 'monospace', marginTop: 2 }}>{liveWastageSeparation.netWeight}</Text>
                      <Text style={{ fontSize: 9, color: `${colors.vjText}90`, fontWeight: '600', marginTop: 2 }} numberOfLines={1}>
                        {liveWastageSeparation.weightBreakdown}
                      </Text>
                    </View>

                    <View style={{ flex: 1, padding: 10, borderRadius: 12, backgroundColor: isDark ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.02)', borderWidth: 1, borderColor: isDark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.05)' }}>
                      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                        <Text style={{ fontSize: 10, fontWeight: '700', color: `${colors.vjText}80`, textTransform: 'uppercase', letterSpacing: 0.5 }}>Total Touch</Text>
                        <Text style={{ fontSize: 12, fontWeight: '900', color: colors.vjAccent, fontFamily: 'monospace' }}>{liveWastageSeparation.totalTouch}</Text>
                      </View>
                      <View style={{ marginTop: 4, backgroundColor: `${colors.vjAccent}15`, paddingHorizontal: 6, paddingVertical: 2, borderRadius: 4, alignSelf: 'flex-start' }}>
                        <Text style={{ fontSize: 9, fontWeight: '900', color: colors.vjAccent, fontFamily: 'monospace' }}>
                          {liveWastageSeparation.purityRaw}% Purity + {liveWastageSeparation.wastageRaw}% Wastage
                        </Text>
                      </View>
                    </View>
                  </View>

                  <View style={{ marginBottom: 12, padding: 12, borderRadius: 16, backgroundColor: isDark ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.02)', borderWidth: 1, borderColor: isDark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.05)' }}>
                    <Text style={{ fontSize: 10, fontWeight: '900', textTransform: 'uppercase', letterSpacing: 0.8, color: `${colors.vjText}99`, marginBottom: 8 }}>
                      Fine Metal Accounting ({metal})
                    </Text>
                    
                    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 4 }}>
                      <View style={{ flex: 1, padding: 8, borderRadius: 12, backgroundColor: 'rgba(16, 185, 129, 0.1)', borderWidth: 1, borderColor: 'rgba(16, 185, 129, 0.2)', alignItems: 'center' }}>
                        <Text style={{ fontSize: 9, fontWeight: '900', color: '#047857', textTransform: 'uppercase' }}>Vault Fine</Text>
                        <Text style={{ fontSize: 12, fontWeight: '900', color: '#047857', fontFamily: 'monospace', marginTop: 2 }}>{liveWastageSeparation.vaultTruth}</Text>
                        <Text style={{ fontSize: 8, fontWeight: '600', color: 'rgba(4, 120, 87, 0.7)', marginTop: 2 }}>Physical</Text>
                      </View>

                      <Text style={{ fontSize: 12, fontWeight: '900', color: `${colors.vjText}60` }}>+</Text>

                      <View style={{ flex: 1, padding: 8, borderRadius: 12, backgroundColor: 'rgba(239, 68, 68, 0.1)', borderWidth: 1, borderColor: 'rgba(239, 68, 68, 0.2)', alignItems: 'center' }}>
                        <Text style={{ fontSize: 9, fontWeight: '900', color: '#B91C1C', textTransform: 'uppercase' }}>Wastage</Text>
                        <Text style={{ fontSize: 12, fontWeight: '900', color: '#B91C1C', fontFamily: 'monospace', marginTop: 2 }}>{liveWastageSeparation.wastageMetal}</Text>
                        <Text style={{ fontSize: 8, fontWeight: '600', color: 'rgba(185, 28, 28, 0.7)', marginTop: 2 }}>Supplier</Text>
                      </View>

                      <Text style={{ fontSize: 12, fontWeight: '900', color: `${colors.vjText}60` }}>=</Text>

                      <View style={{ flex: 1, padding: 8, borderRadius: 12, backgroundColor: 'rgba(212, 175, 55, 0.15)', borderWidth: 1, borderColor: 'rgba(212, 175, 55, 0.3)', alignItems: 'center' }}>
                        <Text style={{ fontSize: 9, fontWeight: '900', color: '#92400E', textTransform: 'uppercase' }}>Billed Fine</Text>
                        <Text style={{ fontSize: 12, fontWeight: '900', color: '#92400E', fontFamily: 'monospace', marginTop: 2 }}>{liveWastageSeparation.costTruth}</Text>
                        <Text style={{ fontSize: 8, fontWeight: '600', color: 'rgba(146, 64, 14, 0.7)', marginTop: 2 }}>Cost Truth</Text>
                      </View>
                    </View>
                  </View>

                  {liveWastageSeparation.hasCostData && (
                    <View style={{ padding: 12, borderRadius: 16, backgroundColor: isDark ? 'rgba(212, 175, 55, 0.15)' : 'rgba(212, 175, 55, 0.1)', borderWidth: 1, borderColor: 'rgba(212, 175, 55, 0.3)' }}>
                      {liveWastageSeparation.hasRateData && (
                        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingBottom: 6, borderBottomWidth: 1, borderBottomColor: 'rgba(212, 175, 55, 0.15)' }}>
                          <Text style={{ fontSize: 11, color: `${colors.vjText}B0`, fontWeight: '700' }}>Effective Price / g:</Text>
                          <Text style={{ fontSize: 12, fontWeight: '900', color: colors.vjText, fontFamily: 'monospace' }}>
                            {getCurrencySymbol()} {liveWastageSeparation.pricePerGram.toLocaleString('en-IN', { maximumFractionDigits: 2 })}
                          </Text>
                        </View>
                      )}
                      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingTop: 8 }}>
                        <View style={{ flex: 1, paddingRight: 8 }}>
                          <Text style={{ fontSize: 12, fontWeight: '900', color: colors.vjText, textTransform: 'uppercase', letterSpacing: 0.5 }}>EST. Total Cost</Text>
                          <Text style={{ fontSize: 10, color: `${colors.vjText}99`, fontWeight: '600', marginTop: 2 }}>
                            {liveWastageSeparation.financialBreakdown}
                          </Text>
                        </View>
                        <Text style={{ fontSize: 18, fontWeight: '900', fontFamily: 'monospace', color: isDark ? '#D4AF37' : '#92400E' }}>
                          {getCurrencySymbol()} {liveWastageSeparation.totalAmount.toLocaleString('en-IN', { maximumFractionDigits: 2 })}
                        </Text>
                      </View>
                    </View>
                  )}
                </GlassCard>
              </View>
            )}

          </KeyboardAwareScrollView>
        )}

        {!loading && !errorMessage && (
          <FixedGlassBar>
            <TouchableOpacity 
              style={[fixedBarStyles.pillSecondaryBtn, { backgroundColor: isDark ? 'rgba(239, 68, 68, 0.15)' : 'rgba(239, 68, 68, 0.08)', borderColor: isDark ? 'rgba(239, 68, 68, 0.35)' : 'rgba(239, 68, 68, 0.25)', flex: 1, flexBasis: 0 }]} 
              onPress={handleOpenDiscard}
              disabled={saving}
            >
              <Trash2 size={16} color="#EF4444" />
              <Text style={[fixedBarStyles.pillSecondaryText, { color: '#EF4444' }]}>Delete</Text>
            </TouchableOpacity>

            <TouchableOpacity 
              testID="save-correction-btn"
              style={[fixedBarStyles.pillPrimaryBtn, { flex: 1, flexBasis: 0 }]} 
              onPress={handleSave}
              disabled={saving}
            >
              {saving ? (
                <ActivityIndicator color="#fff" size="small" />
              ) : (
                <>
                  <Save size={18} color="#fff" />
                  <Text style={fixedBarStyles.pillPrimaryText}>Save Correction</Text>
                </>
              )}
            </TouchableOpacity>
          </FixedGlassBar>
        )}
      </View>

      {/* DELETE DRAFT MODAL (STEP 6.7.1 — Mandatory Reason) */}
      <Modal
        visible={showDeleteModal}
        transparent
        animationType="fade"
        onRequestClose={() => { if (!isDeleting) setShowDeleteModal(false); }}
      >
        <TouchableOpacity
          style={s.modalOverlayCenter}
          activeOpacity={1}
          onPress={() => !isDeleting && setShowDeleteModal(false)}
        >
          <TouchableOpacity
            activeOpacity={1}
            style={[
              s.successModalContent,
              {
                backgroundColor: isDark ? '#23181C' : colors.vjBg,
                borderColor: 'rgba(239, 68, 68, 0.35)',
              },
            ]}
          >
            <View style={[s.successIconContainer, { backgroundColor: 'rgba(239, 68, 68, 0.1)' }]}>
              <Trash2 size={36} color="#EF4444" />
            </View>
            <Text style={[s.successTitle, { color: '#DC2626' }]}>Delete Draft</Text>
            <Text style={[s.successSubtitle, { color: colors.vjText, marginBottom: 12 }]}>
              Permanently delete draft {sku}? This cannot be undone.
            </Text>

            <TextInput
              testID="edit-draft-delete-reason-input"
              value={deleteReason}
              onChangeText={setDeleteReason}
              placeholder="Enter reason for deletion..."
              placeholderTextColor={`${colors.vjText}55`}
              maxLength={200}
              multiline
              style={[
                s.reasonInput,
                {
                  color: colors.vjText,
                  borderColor: `${colors.vjAccent}35`,
                  backgroundColor: isDark ? 'rgba(255,255,255,0.06)' : '#ffffff',
                },
              ]}
            />

            <View style={{ width: '100%', marginTop: 16, flexDirection: 'row', gap: 12 }}>
              <View style={{ flex: 1 }}>
                <GlassButton
                  title="Cancel"
                  onPress={() => setShowDeleteModal(false)}
                  variant="secondary"
                  disabled={isDeleting}
                />
              </View>
              <View style={{ flex: 1 }}>
                <GlassButton
                  title={isDeleting ? 'Deleting...' : 'Delete'}
                  onPress={handleConfirmDelete}
                  disabled={isDeleting || deleteReason.trim().length === 0}
                />
              </View>
            </View>
          </TouchableOpacity>
        </TouchableOpacity>
      </Modal>

      {/* SUCCESS MODAL */}
      <Modal visible={!!successMessage} transparent animationType="fade">
        <TouchableOpacity 
          style={s.modalOverlayCenter}
          activeOpacity={1}
          onPress={() => {
            setSuccessMessage(null);
            router.back();
          }}
        >
          <TouchableOpacity 
            activeOpacity={1} 
            style={[
              s.successModalContent,
              {
                backgroundColor: isDark ? '#23181C' : colors.vjBg,
                borderColor: isDark ? 'rgba(212, 175, 55, 0.25)' : colors.border,
              }
            ]}
          >
            <View style={s.successIconContainer}>
              <CheckCircle size={56} color="#10B981" />
            </View>
            <Text style={[s.successTitle, { color: colors.vjText }]}>Success!</Text>
            <Text style={[s.successSubtitle, { color: colors.vjText }]}>{successMessage}</Text>
            
            <View style={{ width: '100%', marginTop: 16 }}>
              <GlassButton 
                title="Done" 
                onPress={() => {
                  setSuccessMessage(null);
                  router.back();
                }} 
              />
            </View>
          </TouchableOpacity>
        </TouchableOpacity>
      </Modal>

      {/* ERROR MODAL */}
      <Modal visible={!!errorMessage} transparent animationType="fade">
        <TouchableOpacity 
          style={s.modalOverlayCenter} 
          activeOpacity={1} 
          onPress={() => {
            setErrorMessage(null);
            if (errorMessage === 'Only DRAFT items can be edited here.' || errorMessage === 'Failed to load item details.') {
              router.back();
            }
          }}
        >
          <TouchableOpacity 
            activeOpacity={1} 
            style={[
              s.successModalContent,
              {
                backgroundColor: isDark ? '#23181C' : colors.vjBg,
                borderColor: isDark ? 'rgba(239, 68, 68, 0.35)' : colors.border,
              }
            ]}
          >
            <View style={[s.successIconContainer, { backgroundColor: 'rgba(239, 68, 68, 0.1)' }]}>
              <Text style={{ fontSize: 40 }}>⚠️</Text>
            </View>
            <Text style={[s.successTitle, { color: colors.vjText }]}>Error</Text>
            <Text style={[s.successSubtitle, { color: colors.vjText }]}>{errorMessage}</Text>
            
            <View style={{ width: '100%', marginTop: 16 }}>
              <GlassButton 
                title="Dismiss" 
                onPress={() => {
                  setErrorMessage(null);
                  if (errorMessage === 'Only DRAFT items can be edited here.' || errorMessage === 'Failed to load item details.') {
                    router.back();
                  }
                }} 
              />
            </View>
          </TouchableOpacity>
        </TouchableOpacity>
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
  center: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  itemBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 12,
    borderRadius: 16,
    borderWidth: 1,
    marginBottom: 16,
  },
  bannerSku: {
    fontSize: 16,
    fontWeight: '800',
    fontFamily: 'monospace',
  },
  bannerPurity: {
    fontSize: 12,
    marginTop: 2,
    fontWeight: '600',
  },
  metalBadge: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 6,
    borderWidth: 1,
  },
  metalBadgeText: {
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.5,
  },
  card: {
    backgroundColor: '#fff',
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    marginBottom: 16,
  },
  sectionTitle: {
    fontSize: 16,
    fontWeight: '700',
    marginBottom: 16,
  },
  inputGroup: { marginBottom: 12 },
  row: { flexDirection: 'row' },
  modalOverlayCenter: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.6)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  successModalContent: {
    width: '100%',
    maxWidth: 400,
    borderRadius: 24,
    padding: 32,
    alignItems: 'center',
    borderWidth: 1,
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
    opacity: 0.7,
  },
  reasonInput: {
    width: '100%',
    minHeight: 72,
    borderRadius: 12,
    borderWidth: 1,
    padding: 12,
    fontSize: 13.5,
    textAlignVertical: 'top',
  },
});