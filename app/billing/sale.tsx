// app/billing/sale.tsx — Phase 3 Canonical Sale Screen (v5.80)
// Section Order (LOCKED): Customer → Items → Old Metal → Summary → Payments
// Scroll-friendly, inline warnings only, manual rate explicit opt-in, preview gate before save.

import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  Alert,
  ActivityIndicator,
} from 'react-native';
import { KeyboardAwareScrollView } from 'react-native-keyboard-aware-scroll-view';
import { useRouter } from 'expo-router';
import {
  User,
  ShoppingBag,
  Coins,
  Receipt,
  CreditCard,
  Trash2,
  Check,
  AlertCircle,
  Eye,
  ArrowLeft,
  Sparkles,
  Phone,
  MapPin,
  Building2,
  ChevronRight,
  Edit2,
  RotateCcw,
  Search,
  Layers,
} from 'lucide-react-native';
import * as Haptics from 'expo-haptics';

import { useSession } from '@/hooks/useSession';
import { TwoToneWrapper } from '@/components/common/TwoToneWrapper';
import { useCustomerPickerStore } from '@/store/phase3/customerPickerStore';
import {
  useItemPickerStore,
  type LooseStockEntryPayload,
} from '@/store/phase3/itemPickerStore';
import { InvoiceGstSection } from '@/components/phase3/InvoiceGstSection';
import { InvoicePreviewModal } from '@/components/phase3/InvoicePreviewModal';

import { draftInvoiceService } from '@/services/phase3/draftInvoiceService';
import {
  invoicePreviewService,
  parseDraftOldMetalLines,
} from '@/services/phase3/invoicePreviewService';
import { invoicePostService } from '@/services/phase3/invoicePostService';
import { rateEngineService } from '@/services/phase3/rateEngineService';
import { paymentService } from '@/services/phase3/paymentService';
import { bankAccountService } from '@/services/phase3/bankAccountService';
import { formatPaiseToRupees, rupeesToPaise, getCurrencySymbol } from '@/utils/currency';
import { resolveFineWeightMg } from '@/utils/purity.constants';
import { getUserFriendlyErrorMessage } from '@/constants/errorMessageMap';

import type {
  BankAccount,
  Customer,
  ExcessSettlementInput,
  InvoiceCalculation,
  PaymentMode,
  SaleInvoiceWithItems,
} from '@/types/phase3/phase3.types';
import type { ItemSearchResult } from '@/types/phase2/phase2.types';
import { COLORS } from '@/constants/theme';

export default function SaleScreen() {
  const router = useRouter();
  const currencySymbol = getCurrencySymbol();
  const { firm, activeFY, isLoading: sessionLoading } = useSession();

  // Active Draft state
  const [draft, setDraft] = useState<SaleInvoiceWithItems | null>(null);
  const [isInitializing, setIsInitializing] = useState(true);

  // Section 1: Customer
  const [selectedCustomer, setSelectedCustomer] = useState<Customer | null>(null);
  const [customerError, setCustomerError] = useState<string | null>(null);
  const pickedCustomer = useCustomerPickerStore((st) => st.pickedCustomer);
  const pickedFor = useCustomerPickerStore((st) => st.pickedFor);
  const clearPickedCustomer = useCustomerPickerStore((st) => st.clearPickedCustomer);

  // Section 2: Items & Rates (FIX-RATE-PERLINE-1 + STEP 7A Manual Rate Opt-In)
  const [dailyRatePaise, setDailyRatePaise] = useState<number>(720000);
  const [dailySilverRatePaise, setDailySilverRatePaise] = useState<number | null>(null);
  const [activeRatePaise, setActiveRatePaise] = useState<number>(720000);
  const [isManualRate, setIsManualRate] = useState<number>(0);
  const [manualOverrideUnlocked, setManualOverrideUnlocked] = useState<boolean>(false);
  const [manualRateInputRupees, setManualRateInputRupees] = useState<string>('');
  const [rateError, setRateError] = useState<string | null>(null);
  const [itemsError, setItemsError] = useState<string | null>(null);
  const pickedItem = useItemPickerStore((st) => st.pickedItem);
  const clearPickedItem = useItemPickerStore((st) => st.clearPickedItem);

  // Single Whole-Value GST Group (FIX-GST-WHOLEVALUE-1)
  const [taxGroupId, setTaxGroupId] = useState<string | null>(null);
  const [gstError, setGstError] = useState<string | null>(null);

  // Section 3: Old Metal Line Builder (persisted via draftInvoiceService.addOldMetalToDraft)
  const [oldMetalMetal, setOldMetalMetal] = useState<'GOLD' | 'SILVER'>('GOLD');
  const [oldMetalGramsText, setOldMetalGramsText] = useState<string>('');
  const [oldMetalPurityText, setOldMetalPurityText] = useState<string>('91.6');
  const [oldMetalFineGrams, setOldMetalFineGrams] = useState<number>(0);
  const [oldMetalBhavText, setOldMetalBhavText] = useState<string>('');
  const [oldMetalNotes, setOldMetalNotes] = useState<string>('');
  const [oldMetalPreviewValuePaise, setOldMetalPreviewValuePaise] = useState<number>(0);
  const [oldMetalError, setOldMetalError] = useState<string | null>(null);

  // Section 4: Summary / Discount (Before GST — FIX-DISCOUNT-BEFORE-GST-1)
  const [discountRupeesText, setDiscountRupeesText] = useState<string>('');
  const [liveCalc, setLiveCalc] = useState<InvoiceCalculation | null>(null);

  // Section 5: Payments & Excess Settlement (STEP 11 / STEP 12)
  const [bankAccounts, setBankAccounts] = useState<BankAccount[]>([]);
  const [paymentMode, setPaymentMode] = useState<PaymentMode>('CASH');
  const [paymentBankAccountId, setPaymentBankAccountId] = useState<string | null>(null);
  const [amountPaidRupeesText, setAmountPaidRupeesText] = useState<string>('');
  const [excessChoice, setExcessChoice] = useState<'PAY_NOW' | 'PAY_LATER'>('PAY_LATER');
  const [excessPaymentMode, setExcessPaymentMode] = useState<PaymentMode>('CASH');
  const [excessBankAccountId, setExcessBankAccountId] = useState<string>('');

  // Preview Gate state
  const [previewVisible, setPreviewVisible] = useState(false);
  const [previewCalc, setPreviewCalc] = useState<InvoiceCalculation | null>(null);
  const [isPosting, setIsPosting] = useState(false);
  const [postSuccessMessage, setPostSuccessMessage] = useState<string | null>(null);

  const firmHasGstin = Boolean(firm?.gstin && firm.gstin.trim().length > 0);

  const refreshDraftAndCalc = useCallback(
    async (draftId: string, firmId: string) => {
      const fresh = await draftInvoiceService.getDraft(draftId, firmId);
      setDraft(fresh);
      if (fresh && fresh.items.length > 0 && (!firmHasGstin || fresh.taxGroupId)) {
        try {
          const calc = await invoicePreviewService.previewInvoice(draftId, firmId);
          setLiveCalc(calc);
          setItemsError(null);
        } catch (err) {
          setLiveCalc(null);
          setItemsError(getUserFriendlyErrorMessage(err));
        }
      } else {
        setLiveCalc(null);
      }
      return fresh;
    },
    [firmHasGstin]
  );

  // 1. Initial Draft Creation (customerId starts null; CUSTOMER_REQUIRED enforced at POST)
  useEffect(() => {
    async function initDraft() {
      if (!firm?.id || !activeFY?.id) return;
      setIsInitializing(true);
      try {
        const [rates, banks] = await Promise.all([
          rateEngineService.getCurrentRates(firm.id),
          bankAccountService.listBankAccounts(firm.id),
        ]);
        const defaultGoldRate =
          rates?.gold24BasePerGramPaise || rates?.gold22BasePerGramPaise || 720000;
        const defaultSilverRate = rates?.silverCashPerGramPaise ?? null;

        setDailyRatePaise(defaultGoldRate);
        setDailySilverRatePaise(defaultSilverRate);
        setActiveRatePaise(defaultGoldRate);
        setManualRateInputRupees((defaultGoldRate / 100).toFixed(0));

        setBankAccounts(banks);
        const defaultBank = banks.find((b) => b.isDefault === 1) ?? banks[0] ?? null;
        if (defaultBank) {
          setPaymentBankAccountId(defaultBank.id);
          setExcessBankAccountId(defaultBank.id);
        }

        const todayIso = new Date().toISOString().slice(0, 10);
        const newDraft = await draftInvoiceService.createDraftInvoice({
          firmId: firm.id,
          customerId: null,
          invoiceDate: todayIso,
          metalRatePaisePerGram: defaultGoldRate,
          silverRatePaisePerGram: defaultSilverRate,
          isManualRate: 0,
        });

        await refreshDraftAndCalc(newDraft.id, firm.id);
      } catch (err) {
        console.error('Failed to init draft:', err);
        setItemsError(getUserFriendlyErrorMessage(err));
      } finally {
        setIsInitializing(false);
      }
    }

    if (firm?.id && activeFY?.id) {
      void initDraft();
    }
  }, [firm?.id, activeFY?.id, refreshDraftAndCalc]);

  // Preview Old Metal Line Fine Weight & Value before adding to draft
  useEffect(() => {
    const grams = parseFloat(oldMetalGramsText.trim()) || 0;
    const purity = parseFloat(oldMetalPurityText.trim()) || 0;
    const bhavRupees = parseFloat(oldMetalBhavText.trim()) || 0;
    if (grams > 0 && purity > 0 && purity <= 100) {
      const grossWeightMg = Math.round(grams * 1000);
      const { fineWeightMg } = resolveFineWeightMg(grossWeightMg, purity, oldMetalMetal);
      setOldMetalFineGrams(fineWeightMg / 1000);
      if (bhavRupees > 0) {
        const bhavPaise = Math.round(bhavRupees * 100);
        setOldMetalPreviewValuePaise(Math.round((fineWeightMg / 1000) * bhavPaise));
      } else {
        setOldMetalPreviewValuePaise(0);
      }
    } else {
      setOldMetalFineGrams(0);
      setOldMetalPreviewValuePaise(0);
    }
  }, [oldMetalGramsText, oldMetalPurityText, oldMetalMetal, oldMetalBhavText]);

  // Persist customer selection onto draft header
  const handleSelectCustomer = useCallback(async (cust: Customer) => {
    setSelectedCustomer(cust);
    setCustomerError(null);
    if (draft?.id && firm?.id) {
      try {
        await draftInvoiceService.updateDraftHeader(draft.id, firm.id, {
          customerId: cust.id,
        });
        await refreshDraftAndCalc(draft.id, firm.id);
      } catch (err) {
        setCustomerError(getUserFriendlyErrorMessage(err));
      }
    }
  }, [draft?.id, firm?.id, refreshDraftAndCalc]);

  useEffect(() => {
    if (!pickedCustomer || pickedFor !== 'sale') return;
    clearPickedCustomer();
    void handleSelectCustomer(pickedCustomer);
  }, [pickedCustomer, pickedFor, clearPickedCustomer, handleSelectCustomer]);

  // Persist single Tax Group onto draft header (FIX-GST-WHOLEVALUE-1)
  const handleSelectTaxGroup = async (id: string) => {
    setTaxGroupId(id);
    setGstError(null);
    if (draft?.id && firm?.id) {
      try {
        await draftInvoiceService.updateDraftHeader(draft.id, firm.id, {
          taxGroupId: id,
        });
        await refreshDraftAndCalc(draft.id, firm.id);
      } catch (err) {
        setGstError(getUserFriendlyErrorMessage(err));
      }
    }
  };

  // Sync discount (Before GST) onto draft header
  const discountDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const handleDiscountChange = (text: string) => {
    setDiscountRupeesText(text);
    if (discountDebounceRef.current) clearTimeout(discountDebounceRef.current);
    if (!draft?.id || !firm?.id) return;

    discountDebounceRef.current = setTimeout(async () => {
      const parsed = parseFloat(text.trim());
      const discountPaise =
        text.trim() === '' || Number.isNaN(parsed) || parsed < 0
          ? 0
          : (rupeesToPaise(parsed) ?? 0);
      try {
        await draftInvoiceService.updateDraftHeader(draft.id, firm.id, {
          discountPaise,
        });
        await refreshDraftAndCalc(draft.id, firm.id);
      } catch (err) {
        setItemsError(getUserFriendlyErrorMessage(err));
      }
    }, 250);
  };

  const rateDebounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const flushRateUpdate = async (targetRatePaise: number) => {
    if (rateDebounceTimerRef.current) {
      clearTimeout(rateDebounceTimerRef.current);
      rateDebounceTimerRef.current = null;
    }
    if (!draft?.id || !firm?.id || targetRatePaise <= 0) return;
    try {
      const isManual = targetRatePaise !== dailyRatePaise;
      await draftInvoiceService.updateDraftHeader(draft.id, firm.id, {
        metalRatePaisePerGram: targetRatePaise,
        isManualRate: isManual ? 1 : 0,
      });
      await refreshDraftAndCalc(draft.id, firm.id);
    } catch (err) {
      setRateError(getUserFriendlyErrorMessage(err));
    }
  };

  useEffect(() => {
    return () => {
      if (rateDebounceTimerRef.current) clearTimeout(rateDebounceTimerRef.current);
      if (discountDebounceRef.current) clearTimeout(discountDebounceRef.current);
    };
  }, []);

  // STEP 7A LOCKED: Manual rate requires explicit opt-in confirmation
  const handleRequestManualOverride = () => {
    Alert.alert(
      'Override Daily Rate',
      'You are entering a custom rate. This will override the daily rate. Are you sure?',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Yes, Override Rate',
          onPress: () => setManualOverrideUnlocked(true),
        },
      ]
    );
  };

  const handleRateInputChange = (text: string) => {
    setManualRateInputRupees(text);
    if (rateDebounceTimerRef.current) {
      clearTimeout(rateDebounceTimerRef.current);
      rateDebounceTimerRef.current = null;
    }

    const rateRs = parseFloat(text.trim());
    if (!Number.isNaN(rateRs) && rateRs > 0) {
      const newRatePaise = Math.round(rateRs * 100);
      setActiveRatePaise(newRatePaise);
      setIsManualRate(newRatePaise !== dailyRatePaise ? 1 : 0);
      setRateError(null);

      if (draft?.id) {
        rateDebounceTimerRef.current = setTimeout(() => {
          void flushRateUpdate(newRatePaise);
        }, 200);
      }
    } else if (text.trim() === '') {
      setRateError(`Enter a valid metal rate in ${currencySymbol}/g`);
    }
  };

  const handleResetToDailyRate = async () => {
    try {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    } catch {}
    setActiveRatePaise(dailyRatePaise);
    setManualRateInputRupees((dailyRatePaise / 100).toFixed(0));
    setIsManualRate(0);
    setManualOverrideUnlocked(false);
    setRateError(null);
    await flushRateUpdate(dailyRatePaise);
  };

  // Add Serialized Item to Draft (FIX-DRAFT-ENGINE-1)
  const handleAddSerializedItem = useCallback(async (item: ItemSearchResult) => {
    if (!draft?.id || !firm?.id) return;
    setItemsError(null);
    try {
      await draftInvoiceService.addItemToDraft(draft.id, item.itemId, firm.id);
      await refreshDraftAndCalc(draft.id, firm.id);
    } catch (err) {
      setItemsError(getUserFriendlyErrorMessage(err));
    }
  }, [draft?.id, firm?.id, refreshDraftAndCalc]);

  // Add Loose Stock to Draft (FIX-LOOSE-SALE-COMPLETE-1)
  const handleAddLooseStockItem = useCallback(async (payload: LooseStockEntryPayload) => {
    if (!draft?.id || !firm?.id) return;
    setItemsError(null);
    try {
      await draftInvoiceService.addLooseLotToDraft(
        draft.id,
        payload.looseLotId,
        firm.id,
        payload.qtySold,
        payload.weightSoldMg
      );
      await refreshDraftAndCalc(draft.id, firm.id);
    } catch (err) {
      setItemsError(getUserFriendlyErrorMessage(err));
    }
  }, [draft?.id, firm?.id, refreshDraftAndCalc]);

  useEffect(() => {
    if (!pickedItem) return;
    clearPickedItem();
    if (pickedItem.kind === 'SERIALIZED') {
      void handleAddSerializedItem(pickedItem.item);
    } else {
      void handleAddLooseStockItem(pickedItem.payload);
    }
  }, [pickedItem, clearPickedItem, handleAddSerializedItem, handleAddLooseStockItem]);

  // Remove Item Line from Draft
  const handleRemoveItem = async (lineId: string) => {
    if (!draft?.id || !firm?.id) return;
    setItemsError(null);
    try {
      await draftInvoiceService.removeItemFromDraft(draft.id, lineId, firm.id);
      await refreshDraftAndCalc(draft.id, firm.id);
    } catch (err) {
      setItemsError(getUserFriendlyErrorMessage(err));
    }
  };

  // Persist Old Metal Exchange Line onto Draft (FIX-DRAFT-ENGINE-1 + FIX-P3-MGINPUT-1)
  const handleAddOldMetalLine = async () => {
    if (!draft?.id || !firm?.id) return;
    setOldMetalError(null);

    const grams = parseFloat(oldMetalGramsText.trim());
    const purity = parseFloat(oldMetalPurityText.trim());
    const bhavRupees = parseFloat(oldMetalBhavText.trim());
    const grossWeightMg = Number.isFinite(grams) ? Math.round(grams * 1000) : 0;
    const ratePaisePerGram = Number.isFinite(bhavRupees) ? Math.round(bhavRupees * 100) : 0;

    if (grossWeightMg <= 0 || !Number.isFinite(purity) || purity <= 0 || purity > 100 || ratePaisePerGram <= 0) {
      setOldMetalError('Enter valid gross weight (> 0), purity (0–100%), and bhav rate (> 0).');
      return;
    }

    try {
      await draftInvoiceService.addOldMetalToDraft(draft.id, firm.id, {
        metal: oldMetalMetal,
        description: oldMetalNotes.trim() || `Old ${oldMetalMetal} Exchange`,
        grossWeightMg,
        purityPct: purity,
        ratePaisePerGram,
      });
      setOldMetalGramsText('');
      setOldMetalBhavText('');
      setOldMetalNotes('');
      await refreshDraftAndCalc(draft.id, firm.id);
    } catch (err) {
      setOldMetalError(getUserFriendlyErrorMessage(err));
    }
  };

  const handleRemoveOldMetalLine = async (index: number) => {
    if (!draft?.id || !firm?.id) return;
    try {
      await draftInvoiceService.removeOldMetalFromDraft(draft.id, firm.id, index);
      await refreshDraftAndCalc(draft.id, firm.id);
    } catch (err) {
      setOldMetalError(getUserFriendlyErrorMessage(err));
    }
  };

  // Preview Gate Validation & Trigger (STEP 17 — identical calculateInvoice as POST)
  const handleOpenPreview = async () => {
    setCustomerError(null);
    setItemsError(null);
    setGstError(null);

    if (!selectedCustomer) {
      setCustomerError('Please select a customer before previewing invoice.');
      return;
    }

    if (firmHasGstin && !taxGroupId) {
      setGstError('Select a GST group to proceed.');
      return;
    }

    if (!draft || draft.items.length === 0) {
      setItemsError('Please add at least one item before previewing invoice.');
      return;
    }

    try {
      if (rateDebounceTimerRef.current) {
        await flushRateUpdate(activeRatePaise);
      }
      const calc = await invoicePreviewService.previewInvoice(draft.id, firm!.id);
      setPreviewCalc(calc);
      setLiveCalc(calc);
      setPreviewVisible(true);
    } catch (err) {
      setItemsError(getUserFriendlyErrorMessage(err));
    }
  };

  // Confirm & Post Invoice (STEP 9) + Optional Linked Receipt (STEP 11)
  const handleConfirmPost = async () => {
    if (!draft || !firm) return;
    const effectiveNet = previewCalc?.netPayablePaise ?? liveCalc?.netPayablePaise ?? 0;
    const isNegative = effectiveNet < 0;

    const paidRupees = parseFloat(amountPaidRupeesText.trim());
    const paidPaise =
      !isNegative && !Number.isNaN(paidRupees) && paidRupees > 0
        ? (rupeesToPaise(paidRupees) ?? 0)
        : 0;

    if (paidPaise > 0 && paymentMode !== 'CASH' && !paymentBankAccountId) {
      Alert.alert(
        'Bank Account Required',
        'Select a bank account for BANK / UPI receipt before posting.'
      );
      return;
    }

    setIsPosting(true);
    try {
      let excessSettlement: ExcessSettlementInput | undefined;
      if (isNegative) {
        excessSettlement = {
          choice: excessChoice,
          ...(excessChoice === 'PAY_NOW'
            ? {
                mode: excessPaymentMode,
                bankAccountId:
                  excessPaymentMode === 'CASH' ? null : excessBankAccountId.trim() || null,
              }
            : {}),
        };
      }

      const posted = await invoicePostService.postInvoice({
        invoiceId: draft.id,
        firmId: firm.id,
        ...(excessSettlement ? { excessSettlement } : {}),
      });

      if (paidPaise > 0 && posted.customerId) {
        await paymentService.recordPayment({
          firmId: firm.id,
          partyId: posted.customerId,
          partyType: 'CUSTOMER',
          amountPaise: paidPaise,
          mode: paymentMode,
          bankAccountId: paymentMode === 'CASH' ? null : paymentBankAccountId,
          paymentDate: posted.invoiceDate,
          linkedInvoiceId: posted.id,
          notes: `Receipt at billing for ${posted.invoiceNumber}`,
        });
      }

      setPostSuccessMessage(
        `Invoice ${posted.invoiceNumber || 'POSTED'} posted successfully! Stock updated.`
      );
      setPreviewVisible(false);
      setTimeout(() => {
        router.replace('/dashboard');
      }, 1500);
    } catch (err) {
      Alert.alert('Post Error', getUserFriendlyErrorMessage(err));
    } finally {
      setIsPosting(false);
    }
  };

  if (sessionLoading || isInitializing) {
    return (
      <TwoToneWrapper title="Billing & Sales">
        <View style={styles.centerContainer}>
          <ActivityIndicator size="large" color={COLORS.bullionGold} />
          <Text style={styles.loadingText}>Initializing Draft Invoice...</Text>
        </View>
      </TwoToneWrapper>
    );
  }

  const itemsCount = draft?.items?.length || 0;

  return (
    <TwoToneWrapper
      title="Sale Invoice (Draft)"
      headerContent={
        <View style={styles.headerRow}>
          <TouchableOpacity onPress={() => router.back()} style={styles.backBtn}>
            <ArrowLeft size={20} color="#FFFFFF" />
          </TouchableOpacity>
          <View style={styles.headerInfo}>
            <Text style={styles.headerFirmText}>{firm?.name || 'VJ Jewellers'}</Text>
            <Text style={styles.headerSubText}>
              FY: {activeFY?.label || 'Active FY'} | {firm?.gstin ? 'Tax Invoice' : 'Bill of Supply'}
            </Text>
          </View>
        </View>
      }
    >
      <KeyboardAwareScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={[styles.scrollContainer, { paddingBottom: 280 }]}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        enableOnAndroid={true}
        enableAutomaticScroll={true}
        extraScrollHeight={120}
        extraHeight={140}
      >
          {postSuccessMessage && (
          <View style={styles.successBanner}>
            <Text style={styles.successBannerText}>{postSuccessMessage}</Text>
          </View>
        )}

        {/* ========================================================================= */}
        {/* SECTION 1: CUSTOMER (LOCKED ORDER)                                        */}
        {/* ========================================================================= */}
        <View style={styles.section}>
          <View style={styles.sectionHeaderRow}>
            <User size={18} color={COLORS.bullionGold} />
            <Text style={styles.sectionTitle}>1. CUSTOMER DETAILS</Text>
          </View>

          {selectedCustomer ? (
            <View style={styles.customerCard}>
              <View style={styles.customerAvatar}>
                <Text style={styles.customerAvatarText}>
                  {selectedCustomer.name
                    ? selectedCustomer.name
                        .trim()
                        .split(/\s+/)
                        .map((p) => p[0])
                        .slice(0, 2)
                        .join('')
                        .toUpperCase()
                    : 'CU'}
                </Text>
              </View>

              <View style={styles.customerCardMain}>
                <View style={styles.customerNameRow}>
                  <Text style={styles.customerCardName} numberOfLines={1}>
                    {selectedCustomer.name}
                  </Text>
                  {selectedCustomer.gstin ? (
                    <View style={styles.b2bBadge}>
                      <Building2 size={10} color="#0284C7" />
                      <Text style={styles.b2bBadgeText}>B2B</Text>
                    </View>
                  ) : (
                    <View style={styles.retailBadge}>
                      <Text style={styles.retailBadgeText}>RETAIL</Text>
                    </View>
                  )}
                </View>

                <View style={styles.customerMetaRow}>
                  {selectedCustomer.mobile ? (
                    <View style={styles.metaPill}>
                      <Phone size={11} color="#64748B" />
                      <Text style={styles.metaPillText}>{selectedCustomer.mobile}</Text>
                    </View>
                  ) : null}

                  {selectedCustomer.address ? (
                    <View style={styles.metaPill}>
                      <MapPin size={11} color="#64748B" />
                      <Text style={styles.metaPillText} numberOfLines={1}>
                        {selectedCustomer.address}
                      </Text>
                    </View>
                  ) : null}

                  {selectedCustomer.gstin ? (
                    <View style={styles.metaPill}>
                      <Text style={[styles.metaPillText, { color: '#0284C7' }]}>
                        {selectedCustomer.gstin}
                      </Text>
                    </View>
                  ) : null}
                </View>
              </View>

              <TouchableOpacity
                onPress={() => {
                  try {
                    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                  } catch {}
                  router.push({
                    pathname: '/billing/select-customer',
                    params: { firmId: firm?.id || '', target: 'sale' },
                  });
                }}
                style={styles.changeBtn}
              >
                <Edit2 size={12} color="#059669" />
                <Text style={styles.changeBtnText}>Change</Text>
              </TouchableOpacity>
            </View>
          ) : (
            <TouchableOpacity
              style={[
                styles.selectCustomerBtn,
                customerError ? styles.selectCustomerBtnError : null,
              ]}
              onPress={() => {
                try {
                  Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                } catch {}
                router.push({
                  pathname: '/billing/select-customer',
                  params: { firmId: firm?.id || '', target: 'sale' },
                });
              }}
              activeOpacity={0.85}
            >
              <View style={styles.selectCustomerIconBox}>
                <User size={22} color="#FFFFFF" />
              </View>
              <View style={{ flex: 1, minWidth: 0 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  <Text style={styles.selectCustomerTitle}>Select or Search Customer</Text>
                  <View style={styles.fastCounterTag}>
                    <Text style={styles.fastCounterTagText}>COUNTER POS</Text>
                  </View>
                </View>
                <Text style={styles.selectCustomerSubtitle}>
                  Choose registered party or tap Counter Walk-in for instant sale
                </Text>
              </View>
              <View style={styles.selectCustomerArrowBox}>
                <ChevronRight size={18} color="#059669" />
              </View>
            </TouchableOpacity>
          )}

          {customerError && <Text style={styles.inlineWarning}>{customerError}</Text>}
        </View>

        {/* ========================================================================= */}
        {/* SECTION 2: ITEMS (LOCKED ORDER)                                           */}
        {/* ========================================================================= */}
        <View style={styles.section}>
          <View style={styles.sectionHeaderRow}>
            <ShoppingBag size={18} color={COLORS.bullionGold} />
            <Text style={styles.sectionTitle}>2. ITEMS & RATES</Text>
          </View>

          {/* Metal Rate Bar — Always Open & Direct Editable */}
          <View style={styles.rateCardContainer}>
            <View style={styles.rateCardHeader}>
              <View style={styles.rateCardHeaderLeft}>
                <View style={styles.rateIconBadge}>
                  <Coins size={18} color="#D97706" />
                </View>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={styles.rateCardTitle}>BILLING GOLD RATE (/g)</Text>
                  <Text style={styles.rateCardSubtitle} numberOfLines={1}>
                    {isManualRate === 1
                      ? 'Custom counter override active for this invoice'
                      : `Daily Market Bhav (${currencySymbol}${(dailyRatePaise / 100).toFixed(0)}/g)`}
                  </Text>
                </View>
              </View>

              <View style={styles.rateCardStatusBox}>
                {manualOverrideUnlocked ? (
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                    <View style={styles.manualRatePill}>
                      <View style={styles.manualDot} />
                      <Text style={styles.manualRatePillText}>CUSTOM</Text>
                    </View>
                    <TouchableOpacity
                      style={styles.resetRateChip}
                      onPress={handleResetToDailyRate}
                    >
                      <RotateCcw size={12} color="#059669" />
                      <Text style={styles.resetRateChipText}>Reset to Daily</Text>
                    </TouchableOpacity>
                  </View>
                ) : (
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                    <View style={styles.syncedRatePill}>
                      <Check size={12} color="#059669" />
                      <Text style={styles.syncedRatePillText}>DAILY BHAV</Text>
                    </View>
                    <TouchableOpacity
                      style={styles.resetRateChip}
                      onPress={handleRequestManualOverride}
                    >
                      <Text style={styles.resetRateChipText}>Override Rate</Text>
                    </TouchableOpacity>
                  </View>
                )}
              </View>
            </View>

            {/* Direct Editable Rate Input (STEP 7A Opt-In Lock) */}
            <View style={styles.rateInputRowWrapper}>
              <View
                style={[
                  styles.rateInputContainer,
                  isManualRate === 1 && styles.rateInputContainerOverridden,
                ]}
              >
                <View style={styles.currencyPrefixBox}>
                  <Text style={styles.currencyPrefixText}>{currencySymbol}</Text>
                </View>
                <TextInput
                  style={styles.rateOpenTextInput}
                  value={manualRateInputRupees}
                  editable={manualOverrideUnlocked}
                  onChangeText={handleRateInputChange}
                  onBlur={() => {
                    if (rateDebounceTimerRef.current && activeRatePaise > 0) {
                      void flushRateUpdate(activeRatePaise);
                    }
                  }}
                  keyboardType="numeric"
                  placeholder="0"
                  placeholderTextColor="#94A3B8"
                  selectTextOnFocus
                />
                <View style={styles.rateUnitBox}>
                  <Text style={styles.rateUnitText}>per gram</Text>
                </View>
              </View>
            </View>

            {dailySilverRatePaise !== null &&
              (draft?.items ?? []).some((it) => it.metal === 'SILVER') && (
                <Text style={styles.silverRateCaption}>
                  Silver Daily Rate: {currencySymbol}
                  {(dailySilverRatePaise / 100).toFixed(2)}/g
                </Text>
              )}
          </View>

          {rateError && <Text style={styles.inlineWarning}>{rateError}</Text>}

          {/* Tax Group Selector (FIX-GST-WHOLEVALUE-1) */}
          <InvoiceGstSection
            firmId={firm?.id || ''}
            hasGstin={firmHasGstin}
            taxGroupId={taxGroupId}
            onSelectTaxGroup={handleSelectTaxGroup}
            error={gstError}
          />

          {/* Dedicated Item Selection Triggers (Serialized / Barcode & Loose Stock) */}
          <TouchableOpacity
            style={styles.selectItemBtn}
            onPress={() => {
              try {
                Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
              } catch {}
              router.push({
                pathname: '/billing/select-item',
                params: { firmId: firm?.id || '', mode: 'SERIALIZED' },
              });
            }}
            activeOpacity={0.85}
          >
            <View style={styles.selectItemIconBox}>
              <Search size={20} color="#FFFFFF" />
            </View>
            <View style={{ flex: 1, minWidth: 0 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <Text style={styles.selectItemTitle}>Search or Scan Item</Text>
                <View style={styles.selectItemTag}>
                  <Text style={styles.selectItemTagText}>BARCODE / SKU</Text>
                </View>
              </View>
              <Text style={styles.selectItemSubtitle}>
                Search by Item Name, SKU, HUID or scan barcode
              </Text>
            </View>
            <View style={styles.selectItemArrowBox}>
              <ChevronRight size={18} color="#B45309" />
            </View>
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.looseEntryTriggerBtn}
            onPress={() => {
              try {
                Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
              } catch {}
              router.push({
                pathname: '/billing/select-item',
                params: { firmId: firm?.id || '', mode: 'LOOSE' },
              });
            }}
            activeOpacity={0.8}
          >
            <Layers size={16} color="#B45309" />
            <Text style={styles.looseEntryTriggerText}>Add Loose Stock Item (No Barcode)</Text>
            <ChevronRight size={16} color="#B45309" style={{ marginLeft: 'auto' }} />
          </TouchableOpacity>

          {itemsError && <Text style={styles.inlineWarning}>{itemsError}</Text>}

          {/* Line Items List */}
          <View style={styles.itemsTableCard}>
            <Text style={styles.itemsTableTitle}>Selected Invoice Items ({itemsCount})</Text>

            {itemsCount === 0 ? (
              <Text style={styles.noItemsText}>No items added yet. Search items or use loose stock mode.</Text>
            ) : (
              draft?.items.map((it, idx) => {
                const isLoose = it.lineType === 'LOOSE_LOT';
                const weightLabel = isLoose
                  ? `${it.qtySold} pcs (${((it.weightSoldMg || 0) / 1000).toFixed(3)} g)`
                  : `${((it.netWeightMg || it.grossWeightMg || 0) / 1000).toFixed(3)} g`;
                const lineCalc = liveCalc?.lines?.[idx];
                const displayMetal = lineCalc?.metalValuePaise ?? it.metalValuePaise;
                const displayMaking = lineCalc?.makingChargesPaise ?? it.makingChargesPaise;
                const displayTotal = lineCalc?.lineTotalPaise ?? it.lineTotalPaise;

                return (
                  <View key={it.id || idx} style={styles.tableRow}>
                    <View style={styles.rowDesc}>
                      <Text style={styles.rowItemName}>{it.itemName}</Text>
                      <Text style={styles.rowMeta}>
                        {weightLabel} | Metal: {formatPaiseToRupees(displayMetal)} | Making:{' '}
                        {formatPaiseToRupees(displayMaking)}
                      </Text>
                    </View>
                    <View style={styles.rowTotalCol}>
                      <Text style={styles.rowTotalText}>{formatPaiseToRupees(displayTotal)}</Text>
                      <TouchableOpacity
                        onPress={() => handleRemoveItem(it.id)}
                        style={styles.deleteLineBtn}
                      >
                        <Trash2 size={15} color="#DC2626" />
                      </TouchableOpacity>
                    </View>
                  </View>
                );
              })
            )}
          </View>
        </View>

        {/* ========================================================================= */}
        {/* SECTION 3: OLD METAL (EXCHANGE) (LOCKED ORDER)                            */}
        {/* ========================================================================= */}
        <View style={styles.section}>
          <View style={styles.sectionHeaderRow}>
            <Coins size={18} color={COLORS.bullionGold} />
            <Text style={styles.sectionTitle}>3. OLD METAL (EXCHANGE DEDUCTION)</Text>
          </View>

          <Text style={styles.subtext}>
            Customer old gold/silver exchanged against sale. Deduction applies strictly AFTER GST.
          </Text>

          <View style={styles.metalToggleRow}>
            <TouchableOpacity
              style={[styles.metalToggleBtn, oldMetalMetal === 'GOLD' && styles.metalToggleBtnActive]}
              onPress={() => setOldMetalMetal('GOLD')}
            >
              <Text style={[styles.metalToggleText, oldMetalMetal === 'GOLD' && styles.metalToggleTextActive]}>
                Gold Exchange
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.metalToggleBtn, oldMetalMetal === 'SILVER' && styles.metalToggleBtnActive]}
              onPress={() => setOldMetalMetal('SILVER')}
            >
              <Text style={[styles.metalToggleText, oldMetalMetal === 'SILVER' && styles.metalToggleTextActive]}>
                Silver Exchange
              </Text>
            </TouchableOpacity>
          </View>

          <View style={styles.rowInputs}>
            <View style={styles.flex1}>
              <Text style={styles.inputLabel}>Gross Wt (g)</Text>
              <TextInput
                style={styles.simpleInput}
                placeholder="0.000"
                keyboardType="decimal-pad"
                value={oldMetalGramsText}
                onChangeText={setOldMetalGramsText}
              />
            </View>
            <View style={styles.flex1}>
              <Text style={styles.inputLabel}>Purity (%)</Text>
              <TextInput
                style={styles.simpleInput}
                placeholder="91.6"
                keyboardType="decimal-pad"
                value={oldMetalPurityText}
                onChangeText={setOldMetalPurityText}
              />
            </View>
            <View style={styles.flex1}>
              <Text style={styles.inputLabel}>Bhav Rate ({currencySymbol}/g)</Text>
              <TextInput
                style={styles.simpleInput}
                placeholder={currencySymbol}
                keyboardType="numeric"
                value={oldMetalBhavText}
                onChangeText={setOldMetalBhavText}
              />
            </View>
          </View>

          {oldMetalFineGrams > 0 && (
            <View style={styles.fineWeightRow}>
              <Text style={styles.fineWeightText}>
                Fine Weight ({oldMetalMetal}): {oldMetalFineGrams.toFixed(3)} g
              </Text>
            </View>
          )}

          {oldMetalPreviewValuePaise > 0 && (
            <View style={styles.deductionResultRow}>
              <Text style={styles.deductionText}>
                Old Metal Trade-in Value: - {formatPaiseToRupees(oldMetalPreviewValuePaise)}
              </Text>
            </View>
          )}

          <Text style={styles.inputLabel}>Old Metal Description / Notes</Text>
          <TextInput
            style={styles.simpleInput}
            placeholder="e.g. 22K Old Bangles tested 91%"
            value={oldMetalNotes}
            onChangeText={setOldMetalNotes}
          />

          {oldMetalError && <Text style={styles.inlineWarning}>{oldMetalError}</Text>}

          <TouchableOpacity
            style={styles.addOldMetalBtn}
            onPress={handleAddOldMetalLine}
            activeOpacity={0.8}
          >
            <Text style={styles.addOldMetalBtnText}>+ Add Old Metal Line</Text>
          </TouchableOpacity>

          {parseDraftOldMetalLines(draft?.oldMetalLinesJson ?? null).length > 0 && (
            <View style={styles.oldMetalList}>
              {parseDraftOldMetalLines(draft?.oldMetalLinesJson ?? null).map((om, idx) => (
                <View key={`${om.metal}-${idx}`} style={styles.oldMetalRow}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.oldMetalRowText}>
                      {om.metal} • {(om.grossWeightMg / 1000).toFixed(3)}g @ {om.purityPct}% (Fine{' '}
                      {(om.fineWeightMg / 1000).toFixed(3)}g)
                    </Text>
                    {om.description ? (
                      <Text style={styles.rowMeta}>{om.description}</Text>
                    ) : null}
                  </View>
                  <View style={styles.rowTotalCol}>
                    <Text style={styles.oldMetalRowValue}>- {formatPaiseToRupees(om.valuePaise)}</Text>
                    <TouchableOpacity
                      onPress={() => handleRemoveOldMetalLine(idx)}
                      style={styles.deleteLineBtn}
                    >
                      <Trash2 size={15} color="#DC2626" />
                    </TouchableOpacity>
                  </View>
                </View>
              ))}
            </View>
          )}
        </View>

        {/* ========================================================================= */}
        {/* SECTION 4: SUMMARY (LOCKED ORDER)                                         */}
        {/* ========================================================================= */}
        <View style={styles.section}>
          <View style={styles.sectionHeaderRow}>
            <Receipt size={18} color={COLORS.bullionGold} />
            <Text style={styles.sectionTitle}>4. FINANCIAL SUMMARY</Text>
          </View>

          <View style={styles.summaryCard}>
            <View style={styles.summaryRow}>
              <Text style={styles.summaryLabel}>Metal Value</Text>
              <Text style={styles.summaryValue}>
                {formatPaiseToRupees(liveCalc?.metalValuePaise ?? 0)}
              </Text>
            </View>

            <View style={styles.summaryRow}>
              <Text style={styles.summaryLabel}>Making Charges</Text>
              <Text style={styles.summaryValue}>
                {formatPaiseToRupees(liveCalc?.makingChargesPaise ?? 0)}
              </Text>
            </View>

            {(liveCalc?.stoneAmtPaise ?? 0) > 0 && (
              <View style={styles.summaryRow}>
                <Text style={styles.summaryLabel}>Stone Charges (Taxable)</Text>
                <Text style={styles.summaryValue}>
                  {formatPaiseToRupees(liveCalc?.stoneAmtPaise ?? 0)}
                </Text>
              </View>
            )}

            <View style={[styles.summaryRow, styles.discountRow]}>
              <Text style={styles.summaryLabel}>Discount Before GST ({currencySymbol})</Text>
              <View style={styles.discountInputWrapper}>
                <Text style={styles.discountMinusPrefix}>- {currencySymbol}</Text>
                <TextInput
                  style={styles.discountTextInput}
                  placeholder="0"
                  placeholderTextColor="#94A3B8"
                  keyboardType="numeric"
                  value={discountRupeesText}
                  onChangeText={handleDiscountChange}
                  selectTextOnFocus
                />
              </View>
            </View>

            <View style={styles.summaryRow}>
              <Text style={styles.summaryLabel}>Taxable Value</Text>
              <Text style={styles.summaryValue}>
                {formatPaiseToRupees(liveCalc?.taxableValuePaise ?? 0)}
              </Text>
            </View>

            {firmHasGstin && (
              <>
                <View style={styles.summaryRow}>
                  <Text style={styles.summaryLabel}>CGST</Text>
                  <Text style={styles.summaryValue}>
                    {formatPaiseToRupees(liveCalc?.cgstPaise ?? 0)}
                  </Text>
                </View>
                <View style={styles.summaryRow}>
                  <Text style={styles.summaryLabel}>SGST</Text>
                  <Text style={styles.summaryValue}>
                    {formatPaiseToRupees(liveCalc?.sgstPaise ?? 0)}
                  </Text>
                </View>
              </>
            )}

            {(liveCalc?.oldMetalDeductionPaise ?? draft?.oldMetalDeductionPaise ?? 0) > 0 && (
              <View style={styles.summaryRow}>
                <Text style={[styles.summaryLabel, { color: '#059669' }]}>
                  Old Metal Deduction (After GST)
                </Text>
                <Text style={[styles.summaryValue, { color: '#059669' }]}>
                  -{' '}
                  {formatPaiseToRupees(
                    liveCalc?.oldMetalDeductionPaise ?? draft?.oldMetalDeductionPaise ?? 0
                  )}
                </Text>
              </View>
            )}

            {(liveCalc?.roundOffPaise ?? 0) !== 0 && (
              <View style={styles.summaryRow}>
                <Text style={styles.summaryLabel}>Round Off</Text>
                <Text style={styles.summaryValue}>
                  {(liveCalc?.roundOffPaise ?? 0) < 0 ? '- ' : '+ '}
                  {formatPaiseToRupees(Math.abs(liveCalc?.roundOffPaise ?? 0))}
                </Text>
              </View>
            )}

            <View style={[styles.summaryRow, styles.summaryTotalRow]}>
              <Text style={styles.netPayableLabel}>NET PAYABLE</Text>
              <Text style={styles.netPayableValue}>
                {formatPaiseToRupees(liveCalc?.netPayablePaise ?? 0)}
              </Text>
            </View>
          </View>
        </View>

        {/* ========================================================================= */}
        {/* SECTION 5: PAYMENTS / EXCESS SETTLEMENT (LOCKED ORDER)                    */}
        {/* ========================================================================= */}
        {(liveCalc?.netPayablePaise ?? 0) < 0 ? (
          <View style={styles.section}>
            <View style={styles.sectionHeaderRow}>
              <AlertCircle size={18} color="#DC2626" />
              <Text style={[styles.sectionTitle, { color: '#DC2626' }]}>
                5. EXCESS OLD METAL SETTLEMENT (REQUIRED)
              </Text>
            </View>

            <View style={styles.excessBox}>
              <Text style={styles.excessDesc}>
                Old metal trade-in value exceeds the invoice total. The shop owes the customer{' '}
                <Text style={{ fontWeight: '900', color: '#B91C1C' }}>
                  {formatPaiseToRupees(Math.abs(liveCalc?.netPayablePaise ?? 0))}
                </Text>
                . Please select how this will be settled before posting (LOCKED UX):
              </Text>

              <View style={styles.settlementChoiceRow}>
                <TouchableOpacity
                  style={[styles.choiceBtn, excessChoice === 'PAY_NOW' && styles.choiceBtnActive]}
                  onPress={() => setExcessChoice('PAY_NOW')}
                >
                  <Text style={[styles.choiceBtnText, excessChoice === 'PAY_NOW' && styles.choiceBtnTextActive]}>
                    (●) Pay Now (Refund to Customer)
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={[styles.choiceBtn, excessChoice === 'PAY_LATER' && styles.choiceBtnActive]}
                  onPress={() => setExcessChoice('PAY_LATER')}
                >
                  <Text style={[styles.choiceBtnText, excessChoice === 'PAY_LATER' && styles.choiceBtnTextActive]}>
                    (○) Pay Later (Show in Customer Ledger)
                  </Text>
                </TouchableOpacity>
              </View>

              {excessChoice === 'PAY_NOW' && (
                <View style={styles.payNowSection}>
                  <Text style={styles.inputLabel}>Refund Payment Mode</Text>
                  <View style={styles.chipsRow}>
                    {(['CASH', 'UPI', 'BANK'] as const).map((mode) => (
                      <TouchableOpacity
                        key={mode}
                        style={[styles.chip, excessPaymentMode === mode && styles.chipActive]}
                        onPress={() => setExcessPaymentMode(mode)}
                      >
                        <Text style={[styles.chipText, excessPaymentMode === mode && styles.chipTextActive]}>
                          {mode}
                        </Text>
                      </TouchableOpacity>
                    ))}
                  </View>

                  {(excessPaymentMode === 'BANK' || excessPaymentMode === 'UPI') && (
                    <View style={{ marginTop: 4 }}>
                      <Text style={styles.inputLabel}>Select Bank Account *</Text>
                      {bankAccounts.length > 0 ? (
                        <View style={styles.chipsRow}>
                          {bankAccounts.map((b) => (
                            <TouchableOpacity
                              key={b.id}
                              style={[
                                styles.chip,
                                excessBankAccountId === b.id && styles.chipActive,
                              ]}
                              onPress={() => setExcessBankAccountId(b.id)}
                            >
                              <Text
                                style={[
                                  styles.chipText,
                                  excessBankAccountId === b.id && styles.chipTextActive,
                                ]}
                              >
                                {b.bankName} ({b.accountNumber.slice(-4)})
                              </Text>
                            </TouchableOpacity>
                          ))}
                        </View>
                      ) : (
                        <Text style={styles.bankHintText}>
                          Add a bank account in Settings before selecting BANK/UPI refund.
                        </Text>
                      )}
                    </View>
                  )}
                </View>
              )}
            </View>
          </View>
        ) : (
          <View style={styles.section}>
            <View style={styles.sectionHeaderRow}>
              <CreditCard size={18} color={COLORS.bullionGold} />
              <Text style={styles.sectionTitle}>5. PAYMENT RECEIPT</Text>
            </View>

            <Text style={styles.inputLabel}>Payment Mode</Text>
            <View style={styles.chipsRow}>
              {(['CASH', 'BANK', 'UPI'] as const).map((mode) => (
                <TouchableOpacity
                  key={mode}
                  style={[styles.chip, paymentMode === mode && styles.chipActive]}
                  onPress={() => setPaymentMode(mode)}
                >
                  <Text style={[styles.chipText, paymentMode === mode && styles.chipTextActive]}>
                    {mode}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>

            {paymentMode !== 'CASH' && (
              <View style={{ marginBottom: 8 }}>
                <Text style={styles.inputLabel}>Bank Account *</Text>
                {bankAccounts.length > 0 ? (
                  <View style={styles.chipsRow}>
                    {bankAccounts.map((b) => (
                      <TouchableOpacity
                        key={b.id}
                        style={[
                          styles.chip,
                          paymentBankAccountId === b.id && styles.chipActive,
                        ]}
                        onPress={() => setPaymentBankAccountId(b.id)}
                      >
                        <Text
                          style={[
                            styles.chipText,
                            paymentBankAccountId === b.id && styles.chipTextActive,
                          ]}
                        >
                          {b.bankName} ({b.accountNumber.slice(-4)})
                        </Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                ) : (
                  <Text style={styles.bankHintText}>
                    Add a bank account in Settings to record BANK / UPI payments.
                  </Text>
                )}
              </View>
            )}

            <View style={styles.rowInputs}>
              <View style={styles.flex1}>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                  <Text style={styles.inputLabel}>Amount Received ({currencySymbol})</Text>
                  {(liveCalc?.netPayablePaise ?? 0) > 0 && (
                    <TouchableOpacity
                      style={styles.fullAmountChip}
                      onPress={() => {
                        try {
                          Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                        } catch {}
                        setAmountPaidRupeesText(((liveCalc?.netPayablePaise ?? 0) / 100).toFixed(2));
                      }}
                    >
                      <Sparkles size={11} color="#059669" />
                      <Text style={styles.fullAmountChipText}>
                        Fill Net Due ({currencySymbol}
                        {((liveCalc?.netPayablePaise ?? 0) / 100).toFixed(2)})
                      </Text>
                    </TouchableOpacity>
                  )}
                </View>
                <TextInput
                  style={styles.simpleInput}
                  placeholder={`${currencySymbol} 0.00`}
                  keyboardType="numeric"
                  value={amountPaidRupeesText}
                  onChangeText={setAmountPaidRupeesText}
                />
              </View>
            </View>
          </View>
        )}

        {/* ========================================================================= */}
        {/* PREVIEW GATE ACTION (MANDATORY BEFORE POST)                               */}
        {/* ========================================================================= */}
        <TouchableOpacity
          style={styles.previewGateButton}
          onPress={handleOpenPreview}
          activeOpacity={0.8}
        >
          <Eye size={20} color="#FFFFFF" style={{ marginRight: 8 }} />
          <Text style={styles.previewGateButtonText}>Preview Invoice (Mandatory Before Save)</Text>
        </TouchableOpacity>
      </KeyboardAwareScrollView>

      {/* Mandatory Invoice Preview Modal */}
      <InvoicePreviewModal
        visible={previewVisible}
        invoice={draft}
        customerName={selectedCustomer?.name}
        customerMobile={selectedCustomer?.mobile || undefined}
        calculation={previewCalc}
        onClose={() => setPreviewVisible(false)}
        onConfirmPost={handleConfirmPost}
        isPosting={isPosting}
      />
    </TwoToneWrapper>
  );
}

const styles = StyleSheet.create({
  centerContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  loadingText: {
    marginTop: 12,
    fontSize: 14,
    color: '#64748B',
    fontWeight: '600',
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 10,
    gap: 12,
  },
  backBtn: {
    padding: 6,
  },
  headerInfo: {
    flex: 1,
  },
  headerFirmText: {
    fontSize: 18,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  headerSubText: {
    fontSize: 12,
    color: 'rgba(255,255,255,0.8)',
    fontWeight: '500',
  },
  scrollContainer: {
    padding: 16,
    paddingBottom: 100,
  },
  section: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 16,
    marginBottom: 16,
    borderWidth: 1.5,
    borderColor: '#E2E8F0',
    shadowColor: '#000',
    shadowOpacity: 0.04,
    shadowOffset: { width: 0, height: 2 },
    shadowRadius: 6,
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
    paddingBottom: 8,
  },
  sectionTitle: {
    fontSize: 13,
    fontWeight: '800',
    color: '#0F172A',
    letterSpacing: 0.6,
  },
  subtext: {
    fontSize: 12,
    color: '#64748B',
    marginBottom: 10,
  },
  customerCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: 'rgba(5, 150, 105, 0.25)',
    borderRadius: 14,
    padding: 12,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.05,
    shadowRadius: 6,
    elevation: 2,
  },
  customerAvatar: {
    width: 44,
    height: 44,
    borderRadius: 12,
    backgroundColor: 'rgba(5, 150, 105, 0.12)',
    borderWidth: 1,
    borderColor: 'rgba(5, 150, 105, 0.25)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  customerAvatarText: {
    fontSize: 15,
    fontWeight: '900',
    color: '#059669',
    letterSpacing: 0.5,
  },
  customerCardMain: {
    flex: 1,
    minWidth: 0,
  },
  customerNameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 4,
    flexWrap: 'wrap',
  },
  customerCardName: {
    fontSize: 15.5,
    fontWeight: '800',
    color: '#0F172A',
  },
  b2bBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    backgroundColor: 'rgba(2, 132, 199, 0.12)',
    paddingHorizontal: 6,
    paddingVertical: 1.5,
    borderRadius: 4,
    borderWidth: 1,
    borderColor: 'rgba(2, 132, 199, 0.25)',
  },
  b2bBadgeText: {
    fontSize: 9,
    fontWeight: '800',
    color: '#0284C7',
    letterSpacing: 0.5,
  },
  retailBadge: {
    paddingHorizontal: 6,
    paddingVertical: 1.5,
    borderRadius: 4,
    backgroundColor: 'rgba(5, 150, 105, 0.1)',
    borderWidth: 1,
    borderColor: 'rgba(5, 150, 105, 0.2)',
  },
  retailBadgeText: {
    fontSize: 9,
    fontWeight: '800',
    color: '#059669',
    letterSpacing: 0.5,
  },
  customerMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexWrap: 'wrap',
  },
  metaPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  metaPillText: {
    fontSize: 11.5,
    fontWeight: '500',
    color: '#64748B',
  },
  changeBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 6,
    backgroundColor: 'rgba(5, 150, 105, 0.08)',
    borderRadius: 8,
    borderWidth: 1,
    borderColor: 'rgba(5, 150, 105, 0.2)',
  },
  changeBtnText: {
    fontSize: 11.5,
    fontWeight: '800',
    color: '#059669',
  },
  selectCustomerBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderWidth: 1,
    borderColor: 'rgba(5, 150, 105, 0.3)',
    borderRadius: 14,
    padding: 12,
    backgroundColor: 'rgba(236, 253, 245, 0.85)',
  },
  selectCustomerBtnError: {
    borderColor: '#DC2626',
    backgroundColor: '#FEF2F2',
  },
  selectCustomerIconBox: {
    width: 44,
    height: 44,
    borderRadius: 12,
    backgroundColor: '#059669',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#059669',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.25,
    shadowRadius: 4,
    elevation: 2,
  },
  selectCustomerTitle: {
    fontSize: 14.5,
    fontWeight: '800',
    color: '#064E3B',
  },
  selectCustomerSubtitle: {
    fontSize: 11,
    fontWeight: '500',
    color: '#047857',
    marginTop: 2,
  },
  fastCounterTag: {
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: 4,
    backgroundColor: 'rgba(5, 150, 105, 0.15)',
  },
  fastCounterTagText: {
    fontSize: 8.5,
    fontWeight: '900',
    color: '#047857',
    letterSpacing: 0.5,
  },
  selectCustomerArrowBox: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: 'rgba(5, 150, 105, 0.12)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  selectItemBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderWidth: 1.5,
    borderColor: '#FDE68A',
    borderRadius: 14,
    padding: 12,
    backgroundColor: '#FFFBEB',
    marginTop: 6,
  },
  selectItemIconBox: {
    width: 42,
    height: 42,
    borderRadius: 12,
    backgroundColor: '#D97706',
    alignItems: 'center',
    justifyContent: 'center',
  },
  selectItemTitle: {
    fontSize: 14.5,
    fontWeight: '800',
    color: '#92400E',
  },
  selectItemSubtitle: {
    fontSize: 11,
    fontWeight: '500',
    color: '#B45309',
    marginTop: 2,
  },
  selectItemTag: {
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: 4,
    backgroundColor: 'rgba(217, 119, 6, 0.15)',
  },
  selectItemTagText: {
    fontSize: 8.5,
    fontWeight: '900',
    color: '#B45309',
    letterSpacing: 0.5,
  },
  selectItemArrowBox: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: 'rgba(217, 119, 6, 0.12)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  looseEntryTriggerBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#FDE68A',
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 11,
    marginTop: 8,
    marginBottom: 4,
  },
  looseEntryTriggerText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: '#B45309',
  },
  rateCardContainer: {
    backgroundColor: '#FFFBEB',
    borderWidth: 1.5,
    borderColor: '#FDE68A',
    borderRadius: 14,
    padding: 14,
    marginBottom: 14,
  },
  rateCardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 10,
    gap: 8,
    flexWrap: 'wrap',
  },
  rateCardHeaderLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flex: 1,
    minWidth: 180,
  },
  rateIconBadge: {
    width: 36,
    height: 36,
    borderRadius: 10,
    backgroundColor: 'rgba(217, 119, 6, 0.15)',
    borderWidth: 1,
    borderColor: 'rgba(217, 119, 6, 0.25)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  rateCardTitle: {
    fontSize: 12.5,
    fontWeight: '900',
    color: '#92400E',
    letterSpacing: 0.5,
  },
  rateCardSubtitle: {
    fontSize: 11,
    fontWeight: '500',
    color: '#B45309',
    marginTop: 1,
  },
  rateCardStatusBox: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  syncedRatePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: 'rgba(5, 150, 105, 0.12)',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: 'rgba(5, 150, 105, 0.25)',
  },
  syncedRatePillText: {
    fontSize: 9.5,
    fontWeight: '800',
    color: '#059669',
    letterSpacing: 0.5,
  },
  manualRatePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: 'rgba(217, 119, 6, 0.15)',
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: 'rgba(217, 119, 6, 0.3)',
  },
  manualDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: '#D97706',
  },
  manualRatePillText: {
    fontSize: 9,
    fontWeight: '900',
    color: '#B45309',
    letterSpacing: 0.5,
  },
  resetRateChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: 'rgba(5, 150, 105, 0.3)',
  },
  resetRateChipText: {
    fontSize: 10.5,
    fontWeight: '700',
    color: '#059669',
  },
  rateInputRowWrapper: {
    marginTop: 4,
  },
  rateInputContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderWidth: 1.5,
    borderColor: '#FDE68A',
    borderRadius: 12,
    overflow: 'hidden',
    shadowColor: '#B45309',
    shadowOffset: { width: 0, height: 1.5 },
    shadowOpacity: 0.08,
    shadowRadius: 3,
    elevation: 1,
  },
  rateInputContainerOverridden: {
    borderColor: '#D97706',
    borderWidth: 2,
  },
  currencyPrefixBox: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    backgroundColor: 'rgba(217, 119, 6, 0.08)',
    borderRightWidth: 1,
    borderRightColor: 'rgba(217, 119, 6, 0.15)',
  },
  currencyPrefixText: {
    fontSize: 16,
    fontWeight: '900',
    color: '#92400E',
  },
  rateOpenTextInput: {
    flex: 1,
    paddingHorizontal: 12,
    paddingVertical: 8,
    fontSize: 18,
    fontWeight: '900',
    color: '#1E293B',
  },
  rateUnitBox: {
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  rateUnitText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#94A3B8',
  },
  fullAmountChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    backgroundColor: 'rgba(5, 150, 105, 0.1)',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: 'rgba(5, 150, 105, 0.25)',
  },
  fullAmountChipText: {
    fontSize: 10.5,
    fontWeight: '800',
    color: '#059669',
  },
  itemsTableCard: {
    marginTop: 14,
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
    paddingTop: 10,
  },
  itemsTableTitle: {
    fontSize: 12,
    fontWeight: '800',
    color: '#475569',
    marginBottom: 8,
  },
  noItemsText: {
    fontSize: 12,
    color: '#94A3B8',
    fontStyle: 'italic',
    paddingVertical: 6,
  },
  tableRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
  },
  rowDesc: {
    flex: 1,
    paddingRight: 8,
  },
  rowItemName: {
    fontSize: 13,
    fontWeight: '700',
    color: '#0F172A',
  },
  rowMeta: {
    fontSize: 11,
    color: '#64748B',
    marginTop: 1,
  },
  rowTotalCol: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  rowTotalText: {
    fontSize: 13,
    fontWeight: '800',
    color: '#0F172A',
  },
  deleteLineBtn: {
    padding: 4,
  },
  rowInputs: {
    flexDirection: 'row',
    gap: 12,
    marginBottom: 8,
  },
  flex1: {
    flex: 1,
  },
  inputLabel: {
    fontSize: 11,
    fontWeight: '700',
    color: '#475569',
    marginBottom: 4,
  },
  simpleInput: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1.5,
    borderColor: '#CBD5E1',
    borderRadius: 10,
    paddingHorizontal: 10,
    height: 40,
    fontSize: 13,
    color: '#0F172A',
    fontWeight: '600',
  },
  deductionResultRow: {
    backgroundColor: '#ECFDF5',
    padding: 8,
    borderRadius: 8,
    marginVertical: 6,
  },
  deductionText: {
    fontSize: 12,
    fontWeight: '800',
    color: '#047857',
  },
  summaryCard: {
    backgroundColor: '#F8FAFC',
    borderRadius: 12,
    padding: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  summaryRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 4,
  },
  discountRow: {
    paddingVertical: 3,
  },
  discountInputWrapper: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderWidth: 1.5,
    borderColor: '#CBD5E1',
    borderRadius: 8,
    paddingHorizontal: 8,
    height: 34,
    minWidth: 110,
    justifyContent: 'flex-end',
  },
  discountMinusPrefix: {
    fontSize: 12,
    fontWeight: '700',
    color: '#DC2626',
    marginRight: 4,
  },
  discountTextInput: {
    fontSize: 13,
    fontWeight: '800',
    color: '#0F172A',
    textAlign: 'right',
    minWidth: 50,
    padding: 0,
    margin: 0,
  },
  summaryLabel: {
    fontSize: 12,
    color: '#475569',
    fontWeight: '500',
  },
  summaryValue: {
    fontSize: 12,
    color: '#0F172A',
    fontWeight: '700',
  },
  summaryTotalRow: {
    borderTopWidth: 2,
    borderTopColor: '#CBD5E1',
    marginTop: 8,
    paddingTop: 8,
  },
  netPayableLabel: {
    fontSize: 14,
    fontWeight: '900',
    color: '#0F172A',
  },
  netPayableValue: {
    fontSize: 18,
    fontWeight: '900',
    color: '#D97706',
  },
  chipsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginBottom: 10,
  },
  chip: {
    backgroundColor: '#F1F5F9',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
  },
  chipActive: {
    backgroundColor: '#0F172A',
  },
  chipText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#475569',
  },
  chipTextActive: {
    color: '#FFFFFF',
  },
  previewGateButton: {
    flexDirection: 'row',
    backgroundColor: '#D97706',
    height: 52,
    borderRadius: 14,
    justifyContent: 'center',
    alignItems: 'center',
    marginTop: 8,
    marginBottom: 40,
    shadowColor: '#D97706',
    shadowOpacity: 0.35,
    shadowOffset: { width: 0, height: 6 },
    shadowRadius: 10,
  },
  previewGateButtonText: {
    fontSize: 15,
    fontWeight: '900',
    color: '#FFFFFF',
    letterSpacing: 0.4,
  },
  inlineWarning: {
    color: '#DC2626',
    fontSize: 12,
    fontWeight: '600',
    marginTop: 4,
  },
  successBanner: {
    backgroundColor: '#DCFCE7',
    borderWidth: 1,
    borderColor: '#86EFAC',
    borderRadius: 12,
    padding: 12,
    marginBottom: 14,
    alignItems: 'center',
  },
  successBannerText: {
    color: '#15803D',
    fontSize: 13,
    fontWeight: '800',
  },
  metalToggleRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 10,
  },
  metalToggleBtn: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#CBD5E1',
    alignItems: 'center',
    backgroundColor: '#F8FAFC',
  },
  metalToggleBtnActive: {
    backgroundColor: '#0F172A',
    borderColor: '#0F172A',
  },
  metalToggleText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#64748B',
  },
  metalToggleTextActive: {
    color: '#FFFFFF',
  },
  fineWeightRow: {
    backgroundColor: '#F0FDF4',
    borderWidth: 1,
    borderColor: '#BBF7D0',
    borderRadius: 8,
    paddingVertical: 6,
    paddingHorizontal: 10,
    marginBottom: 10,
  },
  fineWeightText: {
    color: '#16A34A',
    fontSize: 12,
    fontWeight: '700',
  },
  excessBox: {
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FCA5A5',
    borderRadius: 12,
    padding: 14,
  },
  excessDesc: {
    fontSize: 13,
    color: '#7F1D1D',
    lineHeight: 18,
    marginBottom: 12,
  },
  settlementChoiceRow: {
    gap: 8,
    marginBottom: 12,
  },
  choiceBtn: {
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#FCA5A5',
    backgroundColor: '#FFFFFF',
  },
  choiceBtnActive: {
    borderColor: '#DC2626',
    backgroundColor: '#FEF2F2',
  },
  choiceBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#7F1D1D',
  },
  choiceBtnTextActive: {
    color: '#991B1B',
  },
  payNowSection: {
    marginTop: 8,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: '#FECACA',
  },
  silverRateCaption: {
    marginTop: 8,
    fontSize: 11.5,
    fontWeight: '700',
    color: '#475569',
  },
  addOldMetalBtn: {
    marginTop: 10,
    backgroundColor: '#0F172A',
    borderRadius: 10,
    paddingVertical: 10,
    alignItems: 'center',
  },
  addOldMetalBtnText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '800',
  },
  oldMetalList: {
    marginTop: 10,
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
    paddingTop: 8,
    gap: 6,
  },
  oldMetalRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#F8FAFC',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  oldMetalRowText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#0F172A',
  },
  oldMetalRowValue: {
    fontSize: 12.5,
    fontWeight: '800',
    color: '#059669',
  },
  bankHintText: {
    fontSize: 12,
    color: '#DC2626',
    fontWeight: '600',
    marginTop: 4,
  },
});
