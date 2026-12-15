// app/inventory/add-gemstone.tsx — Phase 2 v2.59 Canonical Screen
// Aligned with Step 4.5 / GEMSTONE-1 (v1.21), FIX-V1-2 (v1.23), CURRENCY-DISPLAY-RULE,
// STEP EC error message mapping, and MastersSyncStore.

import React, { useState, useMemo, useCallback, useEffect } from 'react';
import { View, Text, Alert, Modal, StyleSheet, TouchableOpacity, ActivityIndicator, useWindowDimensions } from 'react-native';
import { KeyboardAwareScrollView } from 'react-native-keyboard-aware-scroll-view';
import { useRouter, useFocusEffect } from 'expo-router';
import * as Haptics from 'expo-haptics';
import { TwoToneWrapper } from '@/components/common/TwoToneWrapper';
import { GlassCard, GlassInput, GlassButton, GlassPickerInput, FixedGlassBar, fixedBarStyles } from '@/components/ui/Glass';
import { GlassPickerModal, GlassPickerOption } from '@/components/ui/GlassPickerModal';
import { useFirmStore } from '@/store/phase1/useFirmStore';
import { useMastersSyncStore } from '@/store/phase2/mastersSyncStore';
import { appSettingsStore } from '@/store/phase1/appSettingsStore';
import { gemstoneLotService } from '@/services/phase2/gemstoneLotService';
import { stoneRepository } from '@/repositories/phase2/stoneRepository';
import { getUserFriendlyErrorMessage } from '@/constants/errorMessageMap';
import {
  caratsToCaratX100,
  computeGemstoneTotalPaise,
  parseCleanFloat,
  getCurrencySymbol,
  rupeesToPaise,
  formatRupees,
} from '@/utils/calculations';
import { JewelryMonogramEmblem } from '@/utils/jewelryIcons';
import { Gem, Diamond, Banknote, CheckCircle, Plus, FileText } from 'lucide-react-native';
import type { Stone } from '@/types/phase2/phase2.types';
import { getThemeColors } from '@/constants/theme';

export default function AddGemstoneScreen() {
  const router = useRouter();
  const { width } = useWindowDimensions();
  const isTablet = width >= 768;
  const { activeFirmId } = useFirmStore();
  const activeTheme = appSettingsStore((s: any) => s.theme);
  const isDark = activeTheme === 'dark';
  const colors = getThemeColors(activeTheme);

  const [stones, setStones] = useState<Stone[]>([]);
  const [selectedStone, setSelectedStone] = useState<Stone | null>(null);

  const [lotName, setLotName] = useState('');
  const [carats, setCarats] = useState('');
  const [quantity, setQuantity] = useState('1');
  const [ratePerCarat, setRatePerCarat] = useState('');
  const [supplierName, setSupplierName] = useState('');
  const [certRef, setCertRef] = useState('');
  const [notes, setNotes] = useState('');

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

  const stoneVersion = useMastersSyncStore((s) => s.stoneVersion);

  const fetchStones = useCallback(async () => {
    if (!activeFirmId) return;
    try {
      const results = await stoneRepository.findByFirmId(activeFirmId);
      setStones((results || []).filter((s) => s.isActive === 1));
    } catch (e) {
      console.error('[AddGemstoneScreen] Failed to fetch stones:', e);
    }
  }, [activeFirmId]);

  useEffect(() => {
    fetchStones();
  }, [fetchStones, stoneVersion]);

  useFocusEffect(
    useCallback(() => {
      fetchStones();
    }, [fetchStones])
  );

  // Uses the exact integer-paise formula persisted to DB + 2-decimal G67 currency display
  const previewData = useMemo(() => {
    const c = Math.max(0, parseCleanFloat(carats));
    const r = Math.max(0, parseCleanFloat(ratePerCarat));
    const caratX100 = caratsToCaratX100(c);
    const ratePaise = rupeesToPaise(r);
    const totalPaise = computeGemstoneTotalPaise(caratX100, ratePaise) ?? 0;
    return { formattedTotal: formatRupees(totalPaise) };
  }, [carats, ratePerCarat]);

  const handleSubmit = async () => {
    try { Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium); } catch {}
    if (!activeFirmId) {
      Alert.alert('Error', 'No active firm selected.');
      return;
    }
    if (!selectedStone) { 
      Alert.alert('Validation Error', 'Please select a Stone Type.'); 
      return; 
    }
    if (!lotName.trim()) { 
      Alert.alert('Validation Error', 'Lot Description Name is required.'); 
      return; 
    }

    const caratVal = parseCleanFloat(carats);
    if (isNaN(caratVal) || caratVal <= 0) { 
      Alert.alert('Validation Error', 'Please enter a valid Carat Weight greater than 0.'); 
      return; 
    }

    const weightCaratX100 = caratsToCaratX100(caratVal);
    if (weightCaratX100 <= 0) {
      Alert.alert('Validation Error', 'Carat weight is too small. Minimum weight is 0.01 ct.');
      return;
    }

    if (!/^\d+$/.test(quantity.trim()) || parseInt(quantity.trim(), 10) <= 0) {
      Alert.alert('Validation Error', 'Quantity must be a valid whole number of at least 1.');
      return;
    }
    const qtyVal = parseInt(quantity.trim(), 10);

    let ratePaise: number | null = null;
    let totalPaise: number | null = null;

    if (ratePerCarat.trim()) {
      const parsedRate = parseCleanFloat(ratePerCarat);
      if (isNaN(parsedRate) || parsedRate < 0) {
        Alert.alert('Validation Error', 'Invalid Rate Per Carat.');
        return;
      }
      ratePaise = rupeesToPaise(parsedRate);
      totalPaise = computeGemstoneTotalPaise(weightCaratX100, ratePaise);
    }

    setLoading(true);
    try {
      await gemstoneLotService.createGemstoneLot(
        {
          stoneId: selectedStone.id,
          name: lotName.trim(),
          weightCaratX100,
          quantity: qtyVal,
          purchaseRatePaisePerCarat: ratePaise,
          totalPurchaseAmountPaise: totalPaise,
          supplierName: supplierName.trim() || null,
          certificationRef: certRef.trim() || null,
          notes: notes.trim() || null,
        },
        activeFirmId
      );

      setSuccessMessage('Gemstone lot added to inventory successfully.');
    } catch (e: unknown) {
      Alert.alert('Error', getUserFriendlyErrorMessage(e));
    } finally {
      setLoading(false);
    }
  };

  return (
    <TwoToneWrapper title="New Gemstone Lot" showBack>
      <KeyboardAwareScrollView
        contentContainerStyle={{ 
          paddingTop: 24, 
          paddingBottom: 190,
          paddingHorizontal: 16,
          ...(isTablet ? { maxWidth: 740, alignSelf: 'center', width: '100%' } : {})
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
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 16 }}>
            {selectedStone ? (
              <JewelryMonogramEmblem designName={selectedStone.name} categoryName="Stone" size={34} />
            ) : (
              <Gem size={22} color="#D4AF37" />
            )}
            <View>
              <Text style={{ fontSize: 18, fontWeight: '700', color: colors.vjText }}>Stone Definition</Text>
              <Text style={{ fontSize: 11, fontWeight: '600', color: `${colors.vjText}80` }}>
                {selectedStone ? `${selectedStone.name} · ${selectedStone.type}` : 'Precious & Semi-precious Gem Lot'}
              </Text>
            </View>
          </View>

          <GlassPickerInput
            label="Stone Master Type *"
            placeholder="Search stone type..."
            selectedLabel={selectedStone ? selectedStone.name : null}
            selectedSublabel={selectedStone ? selectedStone.type : null}
            onPress={() => {
              if (stones.length === 0) {
                Alert.alert('No Stones Configured', 'Please add stone definitions in Stone Masters first.');
                return;
              }
              setPickerModal({
                visible: true,
                title: 'Select Stone Master Type',
                placeholder: 'Search stone type...',
                selectedId: selectedStone?.id || null,
                options: stones.map((s) => ({
                  id: s.id,
                  label: s.name || 'Unnamed',
                  sublabel: s.type || '',
                })),
                onSelect: (opt) => {
                  if (!opt) return setSelectedStone(null);
                  const sel = stones.find((s) => s.id === opt.id);
                  if (sel) setSelectedStone(sel);
                },
              });
            }}
          />

          <GlassInput
            label="Lot Description Name *"
            placeholder="e.g. Round Brilliant 0.50ct"
            value={lotName}
            onChangeText={setLotName}
          />
          <GlassInput
            label="Supplier Name"
            placeholder="Optional vendor name"
            value={supplierName}
            onChangeText={setSupplierName}
          />
          <GlassInput
            label="Certification Ref"
            placeholder="GIA / IGI Report Number"
            autoCapitalize="characters"
            value={certRef}
            onChangeText={setCertRef}
          />
        </GlassCard>

        <GlassCard style={{ marginBottom: 16 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 16 }}>
            <Diamond size={20} color="#D4AF37" />
            <Text style={{ fontSize: 18, fontWeight: '700', color: colors.vjText }}>Physical Stock</Text>
          </View>

          <View style={{ flexDirection: 'row', gap: 12 }}>
            <View style={{ flex: 1 }}>
              <GlassInput
                label="Total Carats *"
                placeholder="0.00"
                keyboardType="decimal-pad"
                unit="ct"
                value={carats}
                onChangeText={setCarats}
              />
            </View>
            <View style={{ flex: 1 }}>
              <GlassInput
                label="Quantity / Pcs *"
                placeholder="1"
                keyboardType="number-pad"
                unit="pcs"
                value={quantity}
                onChangeText={setQuantity}
              />
            </View>
          </View>
        </GlassCard>

        <GlassCard style={{ marginBottom: 16 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 16 }}>
            <Banknote size={20} color="#D4AF37" />
            <Text style={{ fontSize: 18, fontWeight: '700', color: colors.vjText }}>Purchase Value (Optional)</Text>
          </View>

          <GlassInput
            label="Rate Per Carat"
            placeholder="e.g. 50000"
            keyboardType="decimal-pad"
            unit={`${getCurrencySymbol()}/ct`}
            value={ratePerCarat}
            onChangeText={setRatePerCarat}
          />

          <View style={{ 
            backgroundColor: isDark ? '#26151B' : colors.vjText, 
            padding: 16, 
            borderRadius: 14, 
            marginTop: 8,
            borderWidth: 1,
            borderColor: isDark ? 'rgba(212,175,55,0.3)' : 'transparent'
          }}>
            <Text style={{ fontSize: 12, color: 'rgba(255,255,255,0.7)', textTransform: 'uppercase', fontWeight: '700', marginBottom: 4 }}>
              Estimated Lot Value
            </Text>
            <Text style={{ fontSize: 28, fontWeight: '800', color: '#FCFBF8', fontFamily: 'monospace' }}>
              {previewData.formattedTotal}
            </Text>
          </View>
        </GlassCard>

        <GlassCard style={{ marginBottom: 24 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 16 }}>
            <FileText size={20} color="#D4AF37" />
            <Text style={{ fontSize: 18, fontWeight: '700', color: colors.vjText }}>Notes & Provenance (Optional)</Text>
          </View>

          <GlassInput
            label="Notes / Remarks"
            placeholder="Cut, color, clarity grades or tray location"
            value={notes}
            onChangeText={setNotes}
          />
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
              <Text style={fixedBarStyles.pillPrimaryText}>Add to Inventory</Text>
            </>
          )}
        </TouchableOpacity>
      </FixedGlassBar>

      <Modal visible={!!successMessage} transparent animationType="fade">
        <View style={s.modalOverlayCenter}>
          <View style={[s.successModalContent, isDark && { backgroundColor: '#1C1418', borderColor: 'rgba(212,175,55,0.3)' }]}>
            <View style={s.successIconContainer}>
              <CheckCircle size={56} color="#10B981" />
            </View>
            <Text style={[s.successTitle, { color: colors.vjText }]}>Success!</Text>
            <Text style={[s.successSubtitle, { color: `${colors.vjText}99` }]}>{successMessage}</Text>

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
    color: 'rgba(92,22,35,0.6)',
    textAlign: 'center',
    marginBottom: 24,
  },
});