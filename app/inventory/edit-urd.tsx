// app/inventory/edit-urd.tsx — Phase 2 v2.59 Canonical Screen
// Aligned with Step 12.9–12.11A, FIX-URD-AMOUNTCAP-SYNC-1 (v2.53: 99999999999 paise),
// FIX-URD-CANCEL-1 (v2.57: cancelURDPurchase with mandatory reason), and STEP EC error mapping.

import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  View,
  Text,
  TextInput,
  Alert,
  TouchableOpacity,
  Modal,
  ActivityIndicator,
  StyleSheet,
  useWindowDimensions,
} from 'react-native';
import { KeyboardAwareScrollView } from 'react-native-keyboard-aware-scroll-view';
import { useRouter, useLocalSearchParams } from 'expo-router';
import * as Haptics from 'expo-haptics';
import { TwoToneWrapper } from '@/components/common/TwoToneWrapper';
import { GlassCard, GlassInput, GlassButton, GlassPickerInput, FixedGlassBar, fixedBarStyles } from '@/components/ui/Glass';
import { GlassDatePickerModal } from '@/components/ui/GlassDatePickerModal';
import { useFirmStore } from '@/store/phase1/useFirmStore';
import { urdPurchaseService, URD_MAX_TOTAL_PAISE } from '@/services/phase2/urdPurchaseService';
import { getUserFriendlyErrorMessage } from '@/constants/errorMessageMap';
import { 
  getCurrencySymbol, 
  formatRupees, 
  computeURDCostBreakdown, 
  parseCleanFloat, 
  formatKaratBadge,
  getPurityPresets,
  isPresetMatchingPurity,
  rupeesToPaise 
} from '@/utils/calculations';
import { JewelryMonogramEmblem } from '@/utils/jewelryIcons';
import {
  User,
  Banknote,
  CheckCircle,
  Save,
  X,
  Building2,
  Ban,
  Calendar as CalendarIcon,
} from 'lucide-react-native';
import { formatDate } from '@/utils/formatDate';
import type { URDMetalType } from '@/types/phase2/phase2.types';
import { appSettingsStore } from '@/store/phase1/appSettingsStore';
import { getThemeColors } from '@/constants/theme';

export default function EditURDScreen() {
  const router = useRouter();
  const { width } = useWindowDimensions();
  const isTablet = width >= 768;
  const { activeFirmId } = useFirmStore();
  const params = useLocalSearchParams<{ urdId: string }>();
  const urdId = Array.isArray(params.urdId) ? params.urdId[0] : params.urdId;

  const todayIso = useMemo(() => {
    const t = new Date();
    const y = t.getFullYear();
    const m = String(t.getMonth() + 1).padStart(2, '0');
    const d = String(t.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }, []);

  const [initialLoading, setInitialLoading] = useState(true);

  const [purchaseDate, setPurchaseDate] = useState(todayIso);
  const [showDatePicker, setShowDatePicker] = useState(false);

  const [customerName, setCustomerName] = useState('');
  const [customerMobile, setCustomerMobile] = useState('');
  const [customerAddress, setCustomerAddress] = useState('');
  const [customerAadhaar, setCustomerAadhaar] = useState('');
  const [customerPAN, setCustomerPAN] = useState('');

  const [metalType, setMetalType] = useState<URDMetalType>('GOLD');
  const [grossWeight, setGrossWeight] = useState('');
  const [purityPercent, setPurityPercent] = useState('');
  const [ratePerGram, setRatePerGram] = useState('');
  const [adjustmentType, setAdjustmentType] = useState<'+' | '-'>('+');
  const [discount, setDiscount] = useState('');
  const [paymentMode, setPaymentMode] = useState<'CASH' | 'BANK' | 'UPI'>('CASH');
  const [bankAccountId, setBankAccountId] = useState('');

  const [loading, setLoading] = useState(false);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  const [showCancelModal, setShowCancelModal] = useState(false);
  const [cancelReason, setCancelReason] = useState('');
  const [isCancelling, setIsCancelling] = useState(false);

  const activeTheme = appSettingsStore((s: any) => s.theme);
  const isDark = activeTheme === 'dark';
  const colors = getThemeColors(activeTheme);

  // Load existing URD Purchase data
  useEffect(() => {
    let active = true;
    const fetchURD = async () => {
      if (!activeFirmId || !urdId) return;
      try {
        const urd = await urdPurchaseService.getById(urdId, activeFirmId);
        if (!active) return;
        if (!urd) {
          Alert.alert('Error', 'URD Purchase draft not found.');
          router.back();
          return;
        }

        if (urd.status !== 'DRAFT') {
          Alert.alert(
            'Record Locked',
            'Only DRAFT URD purchases can be edited. Confirmed and cancelled vouchers are immutable.'
          );
          router.back();
          return;
        }

        setPurchaseDate(urd.purchaseDate || todayIso);
        setCustomerName(urd.customerName || '');
        setCustomerMobile(urd.customerMobile || '');
        setCustomerAddress(urd.customerAddress || '');
        setCustomerAadhaar(urd.customerAadhaar || '');
        setCustomerPAN(urd.customerPAN || '');

        setMetalType((urd.metalType as URDMetalType) || 'GOLD');
        setGrossWeight((urd.grossWeightMg / 1000).toString());
        setPurityPercent(urd.purityPercent.toString());
        setRatePerGram((urd.ratePerGramPaise / 100).toString());

        const grossValPaise = Math.round((urd.fineWeightMg / 1000) * urd.ratePerGramPaise);
        const adjPaise = urd.totalValuePaise - grossValPaise;
        if (adjPaise < 0) {
          setAdjustmentType('-');
          setDiscount((Math.abs(adjPaise) / 100).toString());
        } else if (adjPaise > 0) {
          setAdjustmentType('+');
          setDiscount((adjPaise / 100).toString());
        } else {
          setAdjustmentType('+');
          setDiscount('');
        }

        setPaymentMode(
          urd.paymentMode === 'BANK_TRANSFER' || urd.paymentMode === 'NEFT'
            ? 'BANK'
            : (urd.paymentMode as any) || 'CASH'
        );
        setBankAccountId(urd.bankAccountId || '');
      } catch (e: unknown) {
        Alert.alert('Error loading draft', getUserFriendlyErrorMessage(e));
      } finally {
        if (active) setInitialLoading(false);
      }
    };

    void fetchURD();
    return () => { active = false; };
  }, [activeFirmId, urdId, router, todayIso]);

  // Live Item Calculation
  const calculation = useMemo(() => {
    const grossMg = Math.round((parseCleanFloat(grossWeight) || 0) * 1000);
    const purity = parseCleanFloat(purityPercent) || 0;
    const ratePaise = rupeesToPaise(parseCleanFloat(ratePerGram)) || 0;
    const rawAdj = parseCleanFloat(discount);
    const signedAdj = adjustmentType === '-' ? -Math.abs(rawAdj) : Math.abs(rawAdj);
    const adjustmentPaise = rupeesToPaise(signedAdj) || 0;

    const breakdown = computeURDCostBreakdown(grossMg, purity, ratePaise, adjustmentPaise, metalType);
    return {
      ...breakdown,
      isValid: grossMg > 0 && purity > 0 && ratePaise > 0,
      formattedFineGrams: (breakdown.fineWeightMg / 1000).toFixed(3) + ' g',
      formattedTotalPayout: formatRupees(breakdown.totalValuePaise),
    };
  }, [grossWeight, purityPercent, ratePerGram, discount, adjustmentType, metalType]);

  // FIX-URD-CANCEL-1 (v2.57): Discard DRAFT URD via audited cancelURDPurchase() (voids lot)
  const handleOpenDiscard = useCallback(() => {
    setCancelReason('');
    setShowCancelModal(true);
  }, []);

  const handleConfirmDiscard = useCallback(async () => {
    if (!activeFirmId || !urdId) return;
    const trimmed = cancelReason.trim();
    if (trimmed.length < 1 || trimmed.length > 200) {
      Alert.alert('Reason Required', 'Please enter a cancellation reason (1 to 200 characters).');
      return;
    }

    setIsCancelling(true);
    try {
      try {
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
      } catch {}
      await urdPurchaseService.cancelURDPurchase(urdId, activeFirmId, trimmed);
      setShowCancelModal(false);
      router.back();
    } catch (err: unknown) {
      Alert.alert('Discard Failed', getUserFriendlyErrorMessage(err));
    } finally {
      setIsCancelling(false);
    }
  }, [activeFirmId, urdId, cancelReason, router]);

  const handleSubmit = async () => {
    try { Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium); } catch {}
    if (!activeFirmId || !urdId) return;
    if (!customerName.trim()) { 
      Alert.alert('Validation Error', 'Seller/Customer Name is required.'); 
      return; 
    }

    if (purchaseDate > todayIso) {
      Alert.alert('Invalid Date', 'Purchase date cannot be in the future.');
      return;
    }

    if (paymentMode !== 'CASH' && !bankAccountId.trim()) {
      Alert.alert('Validation Error', `Please provide the Bank Account ID or reference for ${paymentMode} payment.`);
      return;
    }

    const cleanedAadhaar = customerAadhaar.replace(/[^0-9]/g, '');
    if (cleanedAadhaar && cleanedAadhaar.length !== 12) {
      Alert.alert('Invalid Aadhaar', 'Aadhaar Number must be exactly 12 digits.');
      return;
    }

    const cleanedPan = customerPAN.trim().toUpperCase();
    if (cleanedPan && !/^[A-Z]{5}[0-9]{4}[A-Z]{1}$/.test(cleanedPan)) {
      Alert.alert('Invalid PAN', 'PAN must follow standard format (e.g. ABCDE1234F).');
      return;
    }

    const grossMg = Math.round((parseCleanFloat(grossWeight) || 0) * 1000);
    const purity = parseCleanFloat(purityPercent) || 0;
    const ratePaise = rupeesToPaise(parseCleanFloat(ratePerGram));

    if (isNaN(grossMg) || grossMg <= 0) { 
      Alert.alert('Validation Error', 'Net weight must be greater than 0.'); 
      return; 
    }
    if (isNaN(purity) || purity <= 0 || purity > 100) { 
      Alert.alert('Validation Error', 'Purity must be between 0.01% and 100%.'); 
      return; 
    }
    if (!ratePaise || ratePaise <= 0) { 
      Alert.alert('Validation Error', 'Please enter a valid Rate Per Gram.'); 
      return; 
    }

    if (calculation.totalValuePaise <= 0) {
      Alert.alert('Validation Error', 'Net valuation must be greater than zero. Deductions cannot exceed metal value.');
      return;
    }

    // FIX-URD-AMOUNTCAP-SYNC-1 (v2.53): 99999999999 paise (₹99,99,99,999.99)
    if (calculation.totalValuePaise > URD_MAX_TOTAL_PAISE) {
      Alert.alert(
        'Limit Exceeded',
        `URD Purchase valuation cannot exceed ${formatRupees(URD_MAX_TOTAL_PAISE)}`
      );
      return;
    }

    setLoading(true);
    try {
      const cName = customerName.trim();
      const cAddr = customerAddress.trim() || null;
      const cMob = customerMobile.trim() || null;
      const cAadhaar = cleanedAadhaar || null;
      const cPan = cleanedPan || null;
      const resolvedBankId = paymentMode !== 'CASH' ? bankAccountId.trim() : null;

      await urdPurchaseService.updateURDPurchase(
        urdId,
        activeFirmId,
        {
          purchaseDate,
          customerName: cName,
          customerAddress: cAddr,
          customerMobile: cMob,
          customerAadhaar: cAadhaar,
          customerPAN: cPan,
          metalType,
          grossWeightMg: calculation.grossWeightMg,
          purityPercent: calculation.purityPercent,
          ratePerGramPaise: calculation.ratePerGramPaise,
          adjustmentPaise: calculation.adjustmentPaise,
          totalValuePaise: calculation.totalValuePaise,
          paymentMode,
          bankAccountId: resolvedBankId,
        }
      );

      setSuccessMessage('URD Purchase Draft updated successfully.');
    } catch (e: unknown) {
      Alert.alert('Error', getUserFriendlyErrorMessage(e));
    } finally {
      setLoading(false);
    }
  };

  if (initialLoading) {
    return (
      <TwoToneWrapper title="Edit URD Draft" showBack>
        <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', marginTop: 80 }}>
          <ActivityIndicator size="large" color={colors.vjAccent} />
          <Text style={{ color: colors.vjText, marginTop: 12, fontWeight: '700' }}>Loading URD Draft Details...</Text>
        </View>
      </TwoToneWrapper>
    );
  }

  return (
    <TwoToneWrapper title="Edit URD Purchase" showBack>
      <View style={{ flex: 1 }}>
        <KeyboardAwareScrollView
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          enableOnAndroid={true}
          enableAutomaticScroll={true}
          extraScrollHeight={120}
          extraHeight={140}
          contentContainerStyle={{ 
            paddingTop: 16, 
            paddingBottom: 190, 
            paddingHorizontal: 16,
            ...(isTablet ? { maxWidth: 740, alignSelf: 'center', width: '100%' } : {})
          }}
        >
          {/* Seller / Customer Details */}
          <GlassCard style={{ marginBottom: 16 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 16 }}>
              <User size={20} color="#D4AF37" />
              <Text style={{ fontSize: 18, fontWeight: '700', color: colors.vjText }}>Seller Details</Text>
            </View>

            <View style={{ marginBottom: 12 }}>
              <GlassPickerInput
                label="Purchase Date"
                placeholder="Select date..."
                selectedLabel={formatDate(purchaseDate)}
                selectedSublabel={purchaseDate === todayIso ? 'Today' : undefined}
                onPress={() => setShowDatePicker(true)}
                icon={<CalendarIcon size={18} color="#D4AF37" />}
              />
            </View>

            <GlassInput 
              label="Full Name *" 
              placeholder="Enter customer name" 
              value={customerName} 
              onChangeText={setCustomerName} 
            />
            <GlassInput 
              label="Mobile Number" 
              placeholder="10-digit mobile" 
              keyboardType="phone-pad" 
              maxLength={10} 
              value={customerMobile} 
              onChangeText={setCustomerMobile} 
            />
            <GlassInput 
              label="Address" 
              placeholder="City/Area" 
              value={customerAddress} 
              onChangeText={setCustomerAddress} 
            />
            <View style={{ flexDirection: 'row', gap: 12 }}>
              <View style={{ flex: 1 }}>
                <GlassInput 
                  label="Aadhaar No (Optional)" 
                  placeholder="12-digit number" 
                  keyboardType="number-pad" 
                  maxLength={12} 
                  value={customerAadhaar} 
                  onChangeText={setCustomerAadhaar} 
                />
              </View>
              <View style={{ flex: 1 }}>
                <GlassInput 
                  label="PAN (Optional)" 
                  placeholder="ABCDE1234F" 
                  autoCapitalize="characters" 
                  maxLength={10} 
                  value={customerPAN} 
                  onChangeText={setCustomerPAN} 
                />
              </View>
            </View>
          </GlassCard>

          {/* Item Specification */}
          <GlassCard style={{ marginBottom: 16 }}>
            <View style={{ 
              flexDirection: 'row', 
              alignItems: 'center', 
              gap: 10, 
              marginBottom: 16,
              borderBottomWidth: 1,
              borderBottomColor: isDark ? 'rgba(255,255,255,0.08)' : 'rgba(92,22,35,0.08)',
              paddingBottom: 10
            }}>
              <JewelryMonogramEmblem metal={metalType} size={34} />
              <View>
                <Text style={{ fontSize: 18, fontWeight: '700', color: colors.vjText }}>Item Details</Text>
                <Text style={{ fontSize: 11, fontWeight: '600', color: `${colors.vjText}80` }}>
                  Old {metalType.charAt(0) + metalType.slice(1).toLowerCase()} Intake Breakdown
                </Text>
              </View>
            </View>

            <Text style={{ fontSize: 12, fontWeight: '700', color: `${colors.vjText}99`, textTransform: 'uppercase', marginBottom: 6 }}>Metal Type *</Text>
            <View style={{ flexDirection: 'row', gap: 12, marginBottom: 16 }}>
              {(['GOLD', 'SILVER'] as URDMetalType[]).map((m) => (
                <TouchableOpacity
                  key={m}
                  style={[
                    { 
                      flex: 1, 
                      padding: 10, 
                      borderRadius: 10, 
                      borderWidth: 1, 
                      borderColor: isDark ? 'rgba(255,255,255,0.15)' : 'rgba(92,22,35,0.2)', 
                      backgroundColor: isDark ? 'rgba(255,255,255,0.04)' : 'rgba(92,22,35,0.03)',
                      alignItems: 'center' 
                    },
                    metalType === m && { backgroundColor: m === 'GOLD' ? '#C8860A' : '#6B7280', borderColor: m === 'GOLD' ? '#C8860A' : '#6B7280' },
                  ]}
                  onPress={() => {
                    if (metalType !== m) {
                      setMetalType(m);
                      setPurityPercent('');
                    }
                  }}
                >
                  <Text style={[{ fontSize: 13, fontWeight: '700', color: `${colors.vjText}99` }, metalType === m && { color: '#fff' }]}>{m}</Text>
                </TouchableOpacity>
              ))}
            </View>

            <GlassInput
              label="Net Weight (Grams) *"
              placeholder="0.000"
              keyboardType="decimal-pad"
              unit="g"
              value={grossWeight}
              onChangeText={setGrossWeight}
            />

            <View style={{ marginBottom: 12 }}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                <Text style={{ fontSize: 12, fontWeight: '700', color: `${colors.vjText}99`, textTransform: 'uppercase' }}>Purity (%) *</Text>
                {formatKaratBadge(purityPercent, metalType) ? (
                  <View style={{ backgroundColor: 'rgba(212,175,55,0.2)', paddingHorizontal: 6, paddingVertical: 2, borderRadius: 4 }}>
                    <Text style={{ fontSize: 11, fontWeight: '800', color: '#D4AF37' }}>
                      {formatKaratBadge(purityPercent, metalType)}
                    </Text>
                  </View>
                ) : null}
              </View>
              <GlassInput
                placeholder={metalType === 'SILVER' ? '92.5' : '91.6'}
                keyboardType="decimal-pad"
                unit="%"
                value={purityPercent}
                onChangeText={setPurityPercent}
              />
            </View>

            {/* Quick Purity Preset Chips */}
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 12, marginTop: -4 }}>
              {getPurityPresets(metalType || 'GOLD').map((preset) => {
                const isSelected = isPresetMatchingPurity(purityPercent, preset.val);
                return (
                  <TouchableOpacity
                    key={preset.id}
                    onPress={() => setPurityPercent(preset.val)}
                    style={{
                      backgroundColor: isSelected ? '#D4AF37' : isDark ? 'rgba(212,175,55,0.18)' : 'rgba(212,175,55,0.12)',
                      paddingHorizontal: 8,
                      paddingVertical: 4,
                      borderRadius: 6,
                      borderWidth: 1,
                      borderColor: isSelected ? '#D4AF37' : 'rgba(212,175,55,0.25)',
                    }}
                  >
                    <Text style={{ fontSize: 11, fontWeight: '700', color: isSelected ? '#FFF' : colors.vjText }}>
                      {preset.label}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            <GlassInput
              label={`Rate Per Gram (${getCurrencySymbol()}) *`}
              placeholder="0.00"
              keyboardType="decimal-pad"
              unit={`${getCurrencySymbol()}/g`}
              value={ratePerGram}
              onChangeText={setRatePerGram}
            />

            <View style={{ marginBottom: 12 }}>
              <Text style={{ fontSize: 12, fontWeight: '600', color: colors.vjText, marginBottom: 6 }}>
                Adjustment Type:
              </Text>
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <TouchableOpacity 
                  style={{
                    flex: 1, 
                    paddingVertical: 8, 
                    borderRadius: 8, 
                    alignItems: 'center',
                    backgroundColor: adjustmentType === '+' 
                      ? (isDark ? '#3E242B' : colors.vjText) 
                      : (isDark ? 'rgba(255,255,255,0.06)' : 'rgba(255,255,255,0.5)'),
                    borderWidth: 1, 
                    borderColor: adjustmentType === '+' 
                      ? '#D4AF37' 
                      : (isDark ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.1)')
                  }}
                  onPress={() => setAdjustmentType('+')}
                >
                  <Text style={{ 
                    fontSize: 12, 
                    fontWeight: 'bold', 
                    color: adjustmentType === '+' ? (isDark ? '#F7D273' : '#fff') : colors.vjText 
                  }}>
                    + Addition (Round-Up)
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity 
                  style={{
                    flex: 1, 
                    paddingVertical: 8, 
                    borderRadius: 8, 
                    alignItems: 'center',
                    backgroundColor: adjustmentType === '-' 
                      ? '#EF4444' 
                      : (isDark ? 'rgba(255,255,255,0.06)' : 'rgba(255,255,255,0.5)'),
                    borderWidth: 1, 
                    borderColor: adjustmentType === '-' 
                      ? '#EF4444' 
                      : (isDark ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.1)')
                  }}
                  onPress={() => setAdjustmentType('-')}
                >
                  <Text style={{ 
                    fontSize: 12, 
                    fontWeight: 'bold', 
                    color: adjustmentType === '-' ? '#fff' : colors.vjText 
                  }}>
                    - Deduction (Round-Down)
                  </Text>
                </TouchableOpacity>
              </View>
            </View>

            <GlassInput
              label="Adjustment Amount"
              placeholder="0.00"
              keyboardType="decimal-pad"
              unit={getCurrencySymbol()}
              value={discount}
              onChangeText={setDiscount}
            />
          </GlassCard>

          {/* Valuation & Payout Summary */}
          <GlassCard style={{ marginBottom: 24 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 16 }}>
              <Banknote size={20} color="#D4AF37" />
              <Text style={{ fontSize: 18, fontWeight: '700', color: colors.vjText }}>Payout & Valuation Summary</Text>
            </View>

            <Text style={{ fontSize: 12, fontWeight: '700', color: `${colors.vjText}99`, textTransform: 'uppercase', marginBottom: 8 }}>Payout Mode *</Text>
            <View style={{ flexDirection: 'row', gap: 8, marginBottom: 16 }}>
              {(['CASH', 'UPI', 'BANK'] as const).map((mode) => (
                <TouchableOpacity
                  key={mode}
                  style={[
                    { 
                      flex: 1, 
                      padding: 10, 
                      borderRadius: 8, 
                      borderWidth: 1, 
                      borderColor: isDark ? 'rgba(255,255,255,0.15)' : 'rgba(92,22,35,0.3)', 
                      backgroundColor: isDark ? 'rgba(255,255,255,0.04)' : 'transparent',
                      alignItems: 'center' 
                    },
                    paymentMode === mode && { backgroundColor: '#D4AF37', borderColor: '#D4AF37' },
                  ]}
                  onPress={() => setPaymentMode(mode)}
                >
                  <Text style={[{ fontSize: 12, fontWeight: '700', color: `${colors.vjText}99` }, paymentMode === mode && { color: '#fff' }]}>{mode}</Text>
                </TouchableOpacity>
              ))}
            </View>

            {paymentMode !== 'CASH' && (
              <View style={{ marginBottom: 12 }}>
                <GlassInput
                  label={`${paymentMode} Account / Reference No *`}
                  placeholder={paymentMode === 'UPI' ? 'UPI ID / Mobile' : 'Bank Account Number'}
                  value={bankAccountId}
                  onChangeText={setBankAccountId}
                  icon={<Building2 size={18} color="#D4AF37" />}
                />
              </View>
            )}

            {calculation.isValid && (
              <View style={{ 
                backgroundColor: isDark ? '#26151B' : colors.vjText, 
                padding: 16, 
                borderRadius: 14, 
                marginTop: 4,
                borderWidth: 1,
                borderColor: isDark ? 'rgba(212,175,55,0.3)' : 'transparent'
              }}>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginBottom: 4 }}>
                  <Text style={{ fontSize: 12, color: 'rgba(255,255,255,0.7)', fontWeight: '600' }}>Calculated Fine Weight</Text>
                  <Text style={{ fontSize: 12, color: '#F7D273', fontWeight: 'bold', fontFamily: 'monospace' }}>{calculation.formattedFineGrams}</Text>
                </View>

                <View style={{ borderTopWidth: 1, borderTopColor: 'rgba(255,255,255,0.2)', paddingTop: 8, marginTop: 4 }}>
                  <Text style={{ fontSize: 11, color: 'rgba(255,255,255,0.7)', textTransform: 'uppercase', fontWeight: '700', marginBottom: 2 }}>Updated Total Payout Amount</Text>
                  <Text style={{ fontSize: 26, fontWeight: '800', color: '#FCFBF8', fontFamily: 'monospace' }}>{calculation.formattedTotalPayout}</Text>
                </View>
              </View>
            )}
          </GlassCard>
        </KeyboardAwareScrollView>

        {/* Fixed Action Bar with Cancel, Discard, and Save */}
        <FixedGlassBar>
          <TouchableOpacity
            style={fixedBarStyles.pillSecondaryBtn}
            onPress={() => {
              try { Haptics.selectionAsync(); } catch {}
              router.back();
            }}
            disabled={loading}
            activeOpacity={0.7}
          >
            <X size={16} color={colors.vjText} />
            <Text style={fixedBarStyles.pillSecondaryText}>Cancel</Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[fixedBarStyles.pillSecondaryBtn, { borderColor: 'rgba(239, 68, 68, 0.3)', backgroundColor: 'rgba(239, 68, 68, 0.08)' }]}
            onPress={handleOpenDiscard}
            disabled={loading}
            activeOpacity={0.7}
          >
            <Ban size={16} color="#EF4444" />
            <Text style={[fixedBarStyles.pillSecondaryText, { color: '#EF4444' }]}>Discard</Text>
          </TouchableOpacity>

          <TouchableOpacity
            testID="save-urd-changes-btn"
            style={fixedBarStyles.pillPrimaryBtn}
            onPress={handleSubmit}
            disabled={loading}
            activeOpacity={0.8}
          >
            {loading ? (
              <ActivityIndicator size="small" color="#fff" />
            ) : (
              <>
                <Save size={18} color="#fff" />
                <Text style={fixedBarStyles.pillPrimaryText}>Save Changes</Text>
              </>
            )}
          </TouchableOpacity>
        </FixedGlassBar>
      </View>

      {/* Discard / Cancel Draft URD Modal (STEP 12.11A — FIX-URD-CANCEL-1) */}
      <Modal
        visible={showCancelModal}
        transparent
        animationType="fade"
        onRequestClose={() => { if (!isCancelling) setShowCancelModal(false); }}
      >
        <TouchableOpacity
          style={s.modalOverlayCenter}
          activeOpacity={1}
          onPress={() => !isCancelling && setShowCancelModal(false)}
        >
          <TouchableOpacity
            activeOpacity={1}
            style={[
              s.successModalContent,
              {
                backgroundColor: isDark ? '#1C1418' : colors.vjBg,
                borderColor: 'rgba(239,68,68,0.35)',
              },
            ]}
          >
            <Text style={[s.successTitle, { color: '#DC2626' }]}>Discard Draft URD</Text>
            <Text
              style={[s.successSubtitle, { color: `${colors.vjText}99`, marginBottom: 12 }]}
            >
              Cancelling this draft URD for {customerName || 'customer'} voids its linked old metal
              lot and preserves the audit trail.
            </Text>

            <TextInput
              testID="edit-urd-cancel-reason-input"
              value={cancelReason}
              onChangeText={setCancelReason}
              placeholder="Enter cancellation reason (1–200 chars)..."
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

            <View style={{ width: '100%', flexDirection: 'row', gap: 10, marginTop: 16 }}>
              <View style={{ flex: 1 }}>
                <GlassButton
                  title="Keep Draft"
                  variant="secondary"
                  onPress={() => setShowCancelModal(false)}
                  disabled={isCancelling}
                />
              </View>
              <View style={{ flex: 1 }}>
                <GlassButton
                  title={isCancelling ? 'Discarding...' : 'Discard'}
                  onPress={handleConfirmDiscard}
                  disabled={isCancelling || cancelReason.trim().length === 0}
                />
              </View>
            </View>
          </TouchableOpacity>
        </TouchableOpacity>
      </Modal>

      {/* Success Modal */}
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
            style={[s.successModalContent, isDark && { backgroundColor: '#1C1418', borderColor: 'rgba(212,175,55,0.3)' }]}
          >
            <View style={s.successIconContainer}>
              <CheckCircle size={56} color="#10B981" />
            </View>
            <Text style={[s.successTitle, { color: colors.vjText }]}>Draft Updated!</Text>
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
          </TouchableOpacity>
        </TouchableOpacity>
      </Modal>

      <GlassDatePickerModal
        visible={showDatePicker}
        title="Purchase Date"
        value={purchaseDate}
        maxDate={todayIso}
        onClose={() => setShowDatePicker(false)}
        onSelect={(d) => setPurchaseDate(d)}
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
