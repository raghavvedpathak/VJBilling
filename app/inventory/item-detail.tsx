// app/inventory/item-detail.tsx — Phase 2 v2.59 Canonical Screen (Screen D)
// Implements FEAT-DRILL-DOWN-1 (v1.65), FEAT-ITEM-ID-CONFIRM-1 (v1.77), FEAT-SCREEN-D-EDIT-1 (v1.97),
// FEAT-SCREEN-D-DELETE-1 (v2.07), FIX-METALSOURCE-POSTPUBLISH-1 (v2.11), FIX-DATEFORMAT-1 (v1.97),
// FIX-ITEM-SALELINK-RENAME-1 (v2.17), FIX-ITEM-PURCHASELINK-1 (v2.16), FIX-OLDMETAL-VOID-1 (v2.33),
// FIX-P2-ITEMSOLD-1 (v2.39), FIX-UPDATEITEM-PURITY-1 (v2.41), and STEP EC error message mapping.

import React, { useState, useCallback, memo, useMemo } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ActivityIndicator,
  ScrollView,
  TouchableOpacity,
  Modal,
  TextInput,
  Alert,
  KeyboardAvoidingView,
  Platform,
  useWindowDimensions,
} from 'react-native';
import { KeyboardAwareScrollView } from 'react-native-keyboard-aware-scroll-view';
import { useLocalSearchParams, useRouter, useFocusEffect } from 'expo-router';
import * as Haptics from 'expo-haptics';
import { useStore } from 'zustand';
import { TwoToneWrapper } from '@/components/common/TwoToneWrapper';
import { useFirmStore } from '@/store/phase1/useFirmStore';
import { appSettingsStore } from '@/store/phase1/appSettingsStore';
import { GlassCard, FixedGlassBar } from '@/components/ui/Glass';
import { GlassDatePickerModal } from '@/components/ui/GlassDatePickerModal';
import { inventoryDrillDownService } from '@/services/phase2/inventoryDrillDownService';
import { itemService } from '@/services/phase2/itemService';
import { getUserFriendlyErrorMessage } from '@/constants/errorMessageMap';
import { formatSKUDisplay } from '@/utils/skuDisplay';
import { COLORS, getThemeColors } from '@/constants/theme';
import { JewelryMonogramEmblem } from '@/utils/jewelryIcons';
import {
  getDisplayPurity,
  percentToKarat,
  formatKaratBadge,
  computeEffectivePricePerGram,
  computeVaultTruthGrams,
  computeCostTruthGrams,
  computeWastageGoldGrams,
  computeAbsoluteTotalCostRupees,
  formatWeightMg as formatWeight,
  resolveFineWeightMg,
  computeFineGoldChargedMg,
  getPurityPresets,
  isPresetMatchingPurity,
  parseCleanFloat,
} from '@/utils/purity.constants';
import { format, parseISO } from 'date-fns';
import { formatDate } from '@/utils/formatDate';
import { getCurrencySymbol } from '@/utils/currency';
import {
  Tag,
  Scale,
  Gem,
  Clock,
  AlertTriangle,
  Info,
  AlertCircle,
  Shield,
  MapPin,
  Calculator,
  Trash2,
  Coins,
  Percent,
  Edit3,
  Check,
  X,
  ChevronDown,
  Calendar,
  Package,
  Sparkles,
  ShieldCheck,
  ShieldAlert,
  History,
  Printer,
  FileText,
  Hash,
} from 'lucide-react-native';
import type {
  ItemDetail,
  ItemTimelineEvent,
  UpdateableItemDraftFields,
  MetalSource,
} from '@/types/phase2/phase2.types';
import { TERMINAL_ITEM_STATUSES } from '@/types/phase2/phase2.types';

// Canonical 10-value MetalSource list (FIX-METALSOURCE-POSTPUBLISH-1, FIX-OLDMETAL-VOID-1: excludes retired CUSTOMER_OLD_GOLD)
const CANONICAL_METAL_SOURCES: ReadonlyArray<{ value: MetalSource; label: string; short: string }> =
  [
    { value: 'SUPPLIER_PURCHASE', label: 'Supplier Purchase', short: 'Supplier' },
    { value: 'CUSTOMER_OLD_ORNAMENTS', label: 'Customer Old Ornaments', short: 'Old Ornaments' },
    { value: 'CUSTOMER', label: 'Customer Scrap', short: 'Customer' },
    { value: 'KARIGAR', label: 'Karigar', short: 'Karigar' },
    { value: 'EXCHANGE', label: 'Exchange', short: 'Exchange' },
    { value: 'PURCHASE', label: 'Direct Purchase', short: 'Purchase' },
    { value: 'MELT_OUTPUT', label: 'Melt Output', short: 'Melt Output' },
    { value: 'REFINERY_OUTPUT', label: 'Refinery Output', short: 'Refined' },
    { value: 'JOB_WORK_RETURN', label: 'Job Work Return', short: 'Job Work' },
    { value: 'OPENING_BALANCE', label: 'Opening Balance', short: 'Opening Bal' },
  ];

const formatMetalSourceLabel = (source: string | null | undefined): string => {
  if (!source) return '—';
  const match = CANONICAL_METAL_SOURCES.find((m) => m.value === source);
  if (match) return match.label;
  if (source === 'CUSTOMER_OLD_GOLD') return 'Customer Old Ornaments';
  return String(source).replace(/_/g, ' ');
};

const formatCurrency = (paise: number | null): string => {
  if (paise === null || paise === undefined) return '—';
  return getCurrencySymbol() + (Math.round(paise) / 100).toFixed(2);
};

// STEP 16.4 + FIX-TIMELINE-LABELS-1 (v2.42) + FIX-P2-ITEMSOLD-1 (v2.39)
const getEventLabel = (event: ItemTimelineEvent): string => {
  switch (event.eventType) {
    case 'CREATED':
      return 'Item Created';
    case 'ITEM_STATUS_CHANGED':
      return `Status Changed → ${event.newValue || 'Unknown'}`;
    case 'ITEM_SOLD':
      return 'Item Sold';
    case 'ITEM_EDITED':
      return 'Details Updated';
    case 'WEIGHT_ADJUSTED':
      return 'Weight Adjusted';
    case 'HUID_ADDED':
      return 'HUID Assigned';
    case 'HUID_CORRECTED':
      return 'HUID Corrected';
    case 'METAL_SOURCE_CORRECTED':
      return 'Metal Source Corrected';
    case 'BARCODE_REPRINTED':
      return 'Barcode Reprinted';
    case 'ITEM_RETURNED':
      return 'Returned to Stock';
    case 'ITEM_SENT_TO_KARIGAR':
      return `Sent to Karigar · ${event.karigarName || 'Unknown'}`;
    case 'ITEM_RETURNED_FROM_KARIGAR': {
      let out = event.outcome || 'Unknown';
      if (out === 'REPAIRED') out = 'Repaired';
      else if (out === 'UNREPAIRABLE') out = 'Unrepairable';
      else if (out === 'PARTIALLY_REPAIRED') out = 'Partially Repaired';
      return `Returned from Karigar · ${out}`;
    }
    case 'PHANTOM_CREATED':
      return 'Phantom Created';
    case 'PHANTOM_RECONCILED':
      return 'Phantom Reconciled';
    case 'SKU_CHANGED':
      return 'SKU Regenerated';
    case 'ITEM_ENTRY_DATE_CORRECTED':
      return 'Entry Date Corrected';
    default:
      return String(event.eventType).replace(/_/g, ' ');
  }
};

function getSeverityIcon(severity: string) {
  switch (severity) {
    case 'WARNING':
      return <AlertTriangle size={14} color={COLORS.warning} />;
    case 'ERROR':
      return <AlertCircle size={14} color={COLORS.error} />;
    default:
      return <Info size={14} color={COLORS.info} />;
  }
}

function getSeverityColor(severity: string) {
  switch (severity) {
    case 'WARNING':
      return COLORS.warning;
    case 'ERROR':
      return COLORS.error;
    default:
      return COLORS.info;
  }
}

const TimelineRow = memo(
  ({
    event,
    isLast,
    dateFormatToken,
  }: {
    event: ItemTimelineEvent;
    isLast: boolean;
    dateFormatToken: string;
  }) => {
    const severityColor = getSeverityColor(event.severity);
    let dateStr = '';
    let timeStr = '';
    try {
      const d = parseISO(event.timestamp);
      dateStr = format(d, dateFormatToken || 'dd/MM/yyyy');
      timeStr = format(d, 'hh:mm a');
    } catch {
      dateStr = formatDate(event.timestamp);
    }

    return (
      <View style={s.timelineRow}>
        <View style={s.timelineLine}>
          <View style={[s.timelineDot, { backgroundColor: severityColor }]} />
          {!isLast && <View style={s.timelineConnector} />}
        </View>

        <View style={s.timelineCard}>
          <View style={s.timelineHeader}>
            {getSeverityIcon(event.severity)}
            <Text style={[s.timelineEventType, { color: severityColor }]}>
              {getEventLabel(event)}
            </Text>
          </View>

          {event.reason && (
            <Text style={s.timelineReason} numberOfLines={2}>
              {event.reason}
            </Text>
          )}

          <Text style={s.timelineDate}>
            {dateStr} • {timeStr}
          </Text>
        </View>
      </View>
    );
  }
);

function DetailRow({
  label,
  subLabel,
  value,
  icon,
  valueColor,
  style,
}: {
  label: string;
  subLabel?: string;
  value: string;
  icon?: React.ReactNode;
  valueColor?: string;
  style?: any;
}) {
  return (
    <View style={[s.detailRow, style]}>
      <View style={s.detailLabelRow}>
        {icon ? <View style={s.detailIcon}>{icon}</View> : null}
        <View>
          <Text style={s.detailLabel}>{label}</Text>
          {Boolean(subLabel) ? <Text style={s.detailSubLabel}>{subLabel}</Text> : null}
        </View>
      </View>
      <Text style={[s.detailValue, valueColor ? { color: valueColor } : undefined]} numberOfLines={1}>
        {value}
      </Text>
    </View>
  );
}

export default function ItemDetailScreen() {
  const router = useRouter();
  const { width } = useWindowDimensions();
  const isTablet = width >= 768;
  const params = useLocalSearchParams<{ itemId: string }>();
  const itemId = Array.isArray(params.itemId) ? params.itemId[0] : params.itemId;

  const { activeFirmId } = useFirmStore();
  const activeTheme = useStore(appSettingsStore, (st) => st.theme);
  const dateFormatToken = useStore(appSettingsStore, (st) => st.dateFormatToken) || 'dd/MM/yyyy';
  const colors = getThemeColors(activeTheme);
  const isDark = activeTheme === 'dark';

  const todayIso = useMemo(() => {
    const t = new Date();
    const y = t.getFullYear();
    const m = String(t.getMonth() + 1).padStart(2, '0');
    const d = String(t.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }, []);

  const [activeTab, setActiveTab] = useState<'SPECS' | 'COSTING' | 'TIMELINE'>('SPECS');
  const [item, setItem] = useState<ItemDetail | null>(null);

  const [isEditing, setIsEditing] = useState(false);
  const [editGrossGrams, setEditGrossGrams] = useState('');
  const [editStoneGrams, setEditStoneGrams] = useState('');
  const [editBeadsGrams, setEditBeadsGrams] = useState('');
  const [editPurityPercent, setEditPurityPercent] = useState('');
  const [editPurityKarat, setEditPurityKarat] = useState<number | null>(null);
  const [editWastagePercent, setEditWastagePercent] = useState('');
  const [editMetalSource, setEditMetalSource] = useState<MetalSource>('SUPPLIER_PURCHASE');
  const [editLocation, setEditLocation] = useState('');
  const [editMakingChargeRupees, setEditMakingChargeRupees] = useState('');
  const [editStoneCostRupees, setEditStoneCostRupees] = useState('');
  const [editPurchaseRateRupees, setEditPurchaseRateRupees] = useState('');
  const [editSizeValue, setEditSizeValue] = useState('');
  const [editSizeUnit, setEditSizeUnit] = useState<'INCH' | 'MM' | 'CM' | 'RING_SIZE' | ''>('');
  const [editDateIso, setEditDateIso] = useState<string>(todayIso);
  const [showDatePicker, setShowDatePicker] = useState(false);
  const [editHuid, setEditHuid] = useState('');
  const [editReason, setEditReason] = useState('');
  const [savingInline, setSavingInline] = useState(false);

  const [isDeleteModalVisible, setDeleteModalVisible] = useState(false);
  const [deleteReason, setDeleteReason] = useState('');
  const [deleting, setDeleting] = useState(false);

  const handleStartEditing = useCallback(() => {
    if (!item) return;
    try {
      Haptics.selectionAsync();
    } catch {}
    setEditGrossGrams((item.grossWeightMg / 1000).toString());
    setEditStoneGrams(item.stoneWeightMg ? (item.stoneWeightMg / 1000).toString() : '');
    setEditBeadsGrams(item.beadsWeightMg ? (item.beadsWeightMg / 1000).toString() : '');
    setEditPurityPercent(item.purityPercent ? item.purityPercent.toString() : '');
    setEditPurityKarat(item.purityKarat ?? null);
    setEditWastagePercent(item.wastagePercent ? item.wastagePercent.toString() : '');
    setEditMetalSource(
      item.metalSource === 'CUSTOMER_OLD_GOLD'
        ? 'CUSTOMER_OLD_ORNAMENTS'
        : (item.metalSource as MetalSource)
    );
    setEditLocation(item.location || '');
    setEditMakingChargeRupees(
      item.makingChargePaise !== null ? (item.makingChargePaise / 100).toString() : ''
    );
    setEditStoneCostRupees(
      item.stoneCostPaise !== null ? (item.stoneCostPaise / 100).toString() : ''
    );
    setEditPurchaseRateRupees(
      item.purchaseRatePaise !== null ? (item.purchaseRatePaise / 100).toString() : ''
    );
    setEditSizeValue(
      item.sizeValue !== null && item.sizeValue !== undefined ? item.sizeValue.toString() : ''
    );
    setEditSizeUnit((item.sizeUnit as 'INCH' | 'MM' | 'CM' | 'RING_SIZE') || '');
    setEditHuid(item.huid || '');
    setEditDateIso(item.createdAt ? item.createdAt.slice(0, 10) : todayIso);
    setEditReason('');
    setIsEditing(true);
  }, [item, todayIso]);

  const handleCancelEditing = useCallback(() => {
    try {
      Haptics.selectionAsync();
    } catch {}
    setIsEditing(false);
  }, []);

  const handleSaveInlineEditing = async () => {
    if (!item || !activeFirmId) return;

    const hasSizeValue = editSizeValue.trim() !== '';
    const hasSizeUnit = editSizeUnit !== '';
    if (hasSizeValue !== hasSizeUnit) {
      Alert.alert(
        'Invalid Size',
        'Size value and Size unit must either both be provided or both left blank.'
      );
      return;
    }

    const parsedSizeVal = hasSizeValue ? parseCleanFloat(editSizeValue) : null;
    if (parsedSizeVal !== null && parsedSizeVal <= 0) {
      Alert.alert('Invalid Size', 'Size value must be greater than 0.');
      return;
    }

    const purPct = parseCleanFloat(editPurityPercent);
    if (isNaN(purPct) || purPct <= 0 || purPct > 100) {
      Alert.alert('Invalid Purity', 'Purity percent must be greater than 0 and up to 100%.');
      return;
    }

    const grossG = parseCleanFloat(editGrossGrams);
    const stoneG = editStoneGrams.trim() !== '' ? parseCleanFloat(editStoneGrams) : 0;
    const beadsG = editBeadsGrams.trim() !== '' ? parseCleanFloat(editBeadsGrams) : 0;
    if (isNaN(grossG) || grossG <= 0) {
      Alert.alert('Invalid Weight', 'Gross weight must be greater than 0.');
      return;
    }
    const netG = grossG - stoneG - beadsG;
    if (netG <= 0) {
      Alert.alert('Invalid Net Weight', 'Net weight (Gross - Stone - Beads) must be greater than 0.');
      return;
    }

    const trimmedHuid = editHuid.trim().toUpperCase();
    if (item.huid !== null && trimmedHuid === '') {
      Alert.alert(
        'HUID Cannot Be Cleared',
        'Once assigned, HUID cannot be removed. Enter a valid 6-character HUID to correct it.'
      );
      return;
    }
    if (trimmedHuid !== '' && !/^[A-Z0-9]{6}$/.test(trimmedHuid)) {
      Alert.alert(
        'Invalid HUID',
        'HUID must be exactly 6 uppercase alphanumeric characters (or left blank).'
      );
      return;
    }

    if (editDateIso > todayIso) {
      Alert.alert('Invalid Date', 'Inward entry date cannot be in the future.');
      return;
    }

    const newGrossMg = Math.round(grossG * 1000);
    const newStoneMg = Math.round(stoneG * 1000);
    const newBeadsMg = Math.round(beadsG * 1000);
    const newWastage = editWastagePercent.trim() !== '' ? parseCleanFloat(editWastagePercent) : 0;

    const weightsChanged =
      newGrossMg !== item.grossWeightMg ||
      newStoneMg !== item.stoneWeightMg ||
      newBeadsMg !== item.beadsWeightMg ||
      newWastage !== (item.wastagePercent || 0);

    const purityChanged = purPct !== item.purityPercent;
    const metalSourceChanged = editMetalSource !== item.metalSource;
    const huidChanged = (item.huid || '') !== trimmedHuid;

    const oldDateIso = item.createdAt.slice(0, 10);
    const dateChanged = oldDateIso !== editDateIso;

    const criticalChanged =
      weightsChanged ||
      purityChanged ||
      metalSourceChanged ||
      (huidChanged && item.huid !== null);
    if (criticalChanged && !editReason.trim()) {
      Alert.alert(
        'Reason Required',
        'Please enter a reason for adjusting weights, purity, metal source, or HUID.'
      );
      return;
    }

    setSavingInline(true);
    try {
      const reasonText = editReason.trim() || 'Inline editing update';
      const parsedSizeUnit: 'INCH' | 'MM' | 'CM' | 'RING_SIZE' | null = editSizeUnit
        ? editSizeUnit
        : null;
      const newPurityKarat = item.metal === 'GOLD' ? percentToKarat(purPct) || 0 : 0;

      // 1. Update non-weight attributes (also recomputes purity-derived fields per FIX-UPDATEITEM-PURITY-1)
      const payload: UpdateableItemDraftFields = {
        purityPercent: purPct,
        purityKarat: newPurityKarat,
        location: editLocation.trim() || null,
        makingChargePaise:
          editMakingChargeRupees.trim() !== ''
            ? Math.round(parseCleanFloat(editMakingChargeRupees) * 100)
            : null,
        stoneCostPaise:
          editStoneCostRupees.trim() !== ''
            ? Math.round(parseCleanFloat(editStoneCostRupees) * 100)
            : null,
        purchaseRatePaise:
          editPurchaseRateRupees.trim() !== ''
            ? Math.round(parseCleanFloat(editPurchaseRateRupees) * 100)
            : null,
        sizeValue: parsedSizeVal,
        sizeUnit: parsedSizeUnit,
      };

      await itemService.updateItem(item.id, activeFirmId, payload, reasonText);

      // 2. Call adjustWeight() ONLY when physical weights or wastage changed
      if (weightsChanged) {
        await itemService.adjustWeight(
          item.id,
          activeFirmId,
          newGrossMg,
          newStoneMg,
          newBeadsMg,
          reasonText,
          newWastage
        );
      }

      // 3. Correct Metal Source if changed (FIX-METALSOURCE-POSTPUBLISH-1)
      if (metalSourceChanged) {
        await itemService.correctMetalSource(item.id, activeFirmId, editMetalSource, reasonText);
      }

      // 4. Update HUID if changed
      if (huidChanged && trimmedHuid) {
        if (item.huid === null) {
          await itemService.addHUID(item.id, activeFirmId, trimmedHuid);
        } else {
          await itemService.correctHUID(item.id, activeFirmId, trimmedHuid, reasonText);
        }
      }

      // 5. Correct Entry Date if changed
      if (dateChanged) {
        await itemService.correctItemEntryDate(item.id, editDateIso, activeFirmId);
      }

      const detail = await inventoryDrillDownService.getItemDetail(activeFirmId, item.id);
      setItem(detail);
      setIsEditing(false);
      try {
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      } catch {}
      Alert.alert('Success', 'Item details updated successfully.');
    } catch (e: unknown) {
      Alert.alert('Error', getUserFriendlyErrorMessage(e));
    } finally {
      setSavingInline(false);
    }
  };

  const handleOpenDeleteModal = useCallback(() => {
    setDeleteReason('');
    setDeleteModalVisible(true);
  }, []);

  const handleDeleteItem = async () => {
    if (!item || !activeFirmId) return;
    const reasonTrimmed = deleteReason.trim();
    if (!reasonTrimmed) {
      Alert.alert('Reason Required', 'Please enter a reason for deleting this item.');
      return;
    }
    setDeleting(true);
    try {
      await itemService.deleteItem(item.id, activeFirmId, reasonTrimmed);
      setDeleteModalVisible(false);
      Alert.alert('Success', 'Item deleted successfully.', [
        { text: 'OK', onPress: () => router.back() },
      ]);
    } catch (e: unknown) {
      Alert.alert('Error', getUserFriendlyErrorMessage(e));
    } finally {
      setDeleting(false);
    }
  };

  useFocusEffect(
    useCallback(() => {
      let isMounted = true;
      if (activeFirmId && itemId) {
        inventoryDrillDownService
          .getItemDetail(activeFirmId, itemId)
          .then((data) => {
            if (isMounted) setItem(data);
          })
          .catch((err) => {
            console.error('[ItemDetail] fetch failed:', err);
          });
      }
      return () => {
        isMounted = false;
      };
    }, [activeFirmId, itemId])
  );

  const liveCalculations = useMemo(() => {
    if (!item) return null;

    const gGrams = isEditing
      ? editGrossGrams.trim() !== ''
        ? parseCleanFloat(editGrossGrams)
        : 0
      : item.grossWeightMg / 1000;

    const sGrams = isEditing
      ? editStoneGrams.trim() !== ''
        ? parseCleanFloat(editStoneGrams)
        : 0
      : item.stoneWeightMg
        ? item.stoneWeightMg / 1000
        : 0;

    const bGrams = isEditing
      ? editBeadsGrams.trim() !== ''
        ? parseCleanFloat(editBeadsGrams)
        : 0
      : item.beadsWeightMg
        ? item.beadsWeightMg / 1000
        : 0;

    const netWeightMg = Math.max(0, Math.round((gGrams - sGrams - bGrams) * 1000));

    const livePurityPercent = isEditing
      ? editPurityPercent.trim() !== ''
        ? parseCleanFloat(editPurityPercent)
        : item.purityPercent
      : item.purityPercent;

    const livePurityKarat = isEditing ? editPurityKarat : item.purityKarat;

    const wastagePercent = isEditing
      ? editWastagePercent.trim() !== ''
        ? parseCleanFloat(editWastagePercent)
        : 0
      : item.wastagePercent || 0;

    const { fineWeightMg } = resolveFineWeightMg(netWeightMg, livePurityPercent, item.metal);
    const fineGoldChargedMg = computeFineGoldChargedMg(
      netWeightMg,
      livePurityPercent,
      wastagePercent,
      item.metal
    );

    const vaultTruth = computeVaultTruthGrams(fineWeightMg);
    const costTruth = computeCostTruthGrams(fineGoldChargedMg, fineWeightMg);
    const wastageGold = computeWastageGoldGrams(costTruth, vaultTruth);

    const rate = isEditing
      ? editPurchaseRateRupees.trim() !== ''
        ? parseCleanFloat(editPurchaseRateRupees)
        : 0
      : item.purchaseRatePaise
        ? item.purchaseRatePaise / 100
        : 0;

    const making = isEditing
      ? editMakingChargeRupees.trim() !== ''
        ? parseCleanFloat(editMakingChargeRupees)
        : 0
      : item.makingChargePaise
        ? item.makingChargePaise / 100
        : 0;

    const stoneC = isEditing
      ? editStoneCostRupees.trim() !== ''
        ? parseCleanFloat(editStoneCostRupees)
        : 0
      : item.stoneCostPaise
        ? item.stoneCostPaise / 100
        : 0;

    const effectivePricePerGram = computeEffectivePricePerGram(
      rate,
      livePurityPercent,
      wastagePercent,
      item.metal
    );
    const hasRateData = rate > 0 && netWeightMg > 0;
    const hasCostData = (rate > 0 || making > 0 || stoneC > 0) && netWeightMg > 0;
    const netWeightG = netWeightMg / 1000;
    const totalAmount = computeAbsoluteTotalCostRupees(
      netWeightG,
      effectivePricePerGram,
      making,
      stoneC
    );
    const metalCostRupees = netWeightG * effectivePricePerGram;

    const karatBadge = formatKaratBadge(livePurityPercent, item.metal);
    const purityDisplayStr =
      item.metal === 'GOLD' && karatBadge
        ? `${karatBadge} · ${livePurityPercent.toFixed(1)}%`
        : getDisplayPurity(livePurityPercent, livePurityKarat, item.metal);

    const finParts: string[] = [];
    if (rate > 0)
      finParts.push(
        `Metal: ${getCurrencySymbol()}${metalCostRupees.toLocaleString('en-IN', {
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
        })}`
      );
    if (making > 0)
      finParts.push(
        `Labour: ${getCurrencySymbol()}${making.toLocaleString('en-IN', {
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
        })}`
      );
    if (stoneC > 0)
      finParts.push(
        `Stone: ${getCurrencySymbol()}${stoneC.toLocaleString('en-IN', {
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
        })}`
      );
    const financialBreakdownText = finParts.length > 0 ? finParts.join(' + ') : 'Base Metal Cost';

    return {
      grossMg: Math.round(gGrams * 1000),
      grossGrams: gGrams,
      stoneMg: Math.round(sGrams * 1000),
      stoneGrams: sGrams,
      beadsMg: Math.round(bGrams * 1000),
      beadsGrams: bGrams,
      netMg: netWeightMg,
      netGrams: netWeightG,
      fineMg: fineWeightMg,
      purityPercent: livePurityPercent,
      purityKarat: livePurityKarat,
      purityDisplay: purityDisplayStr,
      wastagePercent,
      vaultTruth,
      costTruth,
      wastageGold,
      rate,
      making,
      stoneC,
      effectivePricePerGram,
      hasRateData,
      hasCostData,
      financialBreakdown: financialBreakdownText,
      totalAmount,
      isValid: netWeightG > 0 && livePurityPercent > 0,
    };
  }, [
    item,
    isEditing,
    editGrossGrams,
    editStoneGrams,
    editBeadsGrams,
    editPurityPercent,
    editPurityKarat,
    editWastagePercent,
    editPurchaseRateRupees,
    editMakingChargeRupees,
    editStoneCostRupees,
  ]);

  if (!item || !liveCalculations) {
    return (
      <TwoToneWrapper title="" showBack>
        <View style={s.loadingContainer}>
          <ActivityIndicator size="large" color={colors.vjAccent} />
          <Text style={[s.loadingText, { color: colors.vjText }]}>Loading item details...</Text>
        </View>
      </TwoToneWrapper>
    );
  }

  const metalColor = item.metal === 'GOLD' ? COLORS.bullionGold : COLORS.bullionSilver;
  const isEditable = !TERMINAL_ITEM_STATUSES.includes(item.status);
  const isReprintRequired = Boolean(item.barcodeReprintRequired);

  return (
    <TwoToneWrapper title="Item Detail" showBack>
      <View style={{ flex: 1 }}>
        <KeyboardAwareScrollView
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          enableOnAndroid={true}
          enableAutomaticScroll={true}
          extraScrollHeight={120}
          extraHeight={140}
          contentContainerStyle={{ paddingTop: 16, paddingBottom: 190 }}
        >
          <View style={[{ width: '100%' }, isTablet && { maxWidth: 780, alignSelf: 'center' }]}>
            {isReprintRequired && (
              <GlassCard style={s.reprintAmberBanner}>
                <View style={s.reprintBannerInner}>
                  <View style={s.reprintLeft}>
                    <AlertTriangle size={18} color="#B45309" />
                    <View>
                      <Text style={s.reprintBannerTitle}>Barcode Reprint Required</Text>
                      <Text style={s.reprintBannerSub}>
                        Item parameters changed. Print an updated tag.
                      </Text>
                    </View>
                  </View>
                  <TouchableOpacity
                    style={s.reprintActionBtn}
                    onPress={() =>
                      router.push({ pathname: '/inventory/barcode-print', params: { itemId: item.id } })
                    }
                    activeOpacity={0.8}
                  >
                    <Printer size={13} color="#ffffff" />
                    <Text style={s.reprintActionBtnText}>Print Tag</Text>
                  </TouchableOpacity>
                </View>
              </GlassCard>
            )}

            {isEditable && isEditing && (
              <GlassCard style={s.topEditingBannerCard}>
                <View style={s.topEditingBannerHeader}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                    <Edit3 size={16} color={colors.vjAccent} />
                    <Text style={[s.topEditingTitle, { color: colors.vjText }]}>
                      Editing All Fields &amp; HUID
                    </Text>
                  </View>
                  <Text style={{ fontSize: 11, fontWeight: '700', color: colors.vjAccent }}>
                    Tap Save at the bottom
                  </Text>
                </View>
              </GlassCard>
            )}

            {/* Luxury Hero Card */}
            <GlassCard style={[s.heroCard, { borderColor: `${metalColor}40` }]}>
              <View style={[s.heroStripe, { backgroundColor: metalColor }]} />

              <View style={s.heroCardInner}>
                <View style={s.heroTopRow}>
                  <View style={{ marginRight: 12 }}>
                    <JewelryMonogramEmblem
                      designName={item.designName}
                      categoryName={item.categoryName}
                      metal={item.metal}
                      size={42}
                    />
                  </View>
                  <View style={{ flex: 1, paddingRight: 8 }}>
                    <Text style={[s.heroDesignName, { color: colors.vjText }]} numberOfLines={2}>
                      {item.designName}
                    </Text>
                    <Text
                      style={[s.heroCategoryName, { color: colors.vjText, opacity: 0.65 }]}
                      numberOfLines={1}
                    >
                      {item.categoryName || 'Precious Jewelry'} •{' '}
                      {item.metal.charAt(0) + item.metal.slice(1).toLowerCase()}
                    </Text>
                  </View>

                  <View
                    style={[
                      s.heroPurityBadge,
                      {
                        backgroundColor: `${colors.vjHeaderBg}14`,
                        borderColor: `${colors.vjHeaderBg}35`,
                      },
                    ]}
                  >
                    <Sparkles size={12} color={colors.vjHeaderBg} style={{ marginRight: 4 }} />
                    <Text style={[s.heroPurityText, { color: colors.vjHeaderBg }]}>
                      {liveCalculations.purityDisplay}
                    </Text>
                  </View>
                </View>

                {/* Digital Swiss Scale Hero Box */}
                <View
                  style={[
                    s.heroScaleBox,
                    {
                      backgroundColor: isDark ? 'rgba(255, 255, 255, 0.05)' : '#ffffff',
                      borderColor: `${colors.vjAccent}25`,
                    },
                  ]}
                >
                  <View style={s.heroScaleTopRow}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                      <Scale size={15} color={colors.vjAccent} />
                      <Text style={[s.heroScaleLabel, { color: colors.vjText, opacity: 0.65 }]}>
                        NET PHYSICAL WEIGHT
                      </Text>
                    </View>
                    <Text style={[s.heroScaleDigits, { color: colors.vjAccent }]}>
                      {formatWeight(liveCalculations.netMg)}
                    </Text>
                  </View>

                  <View
                    style={[
                      s.heroFormulaDivider,
                      {
                        backgroundColor: isDark
                          ? 'rgba(255,255,255,0.08)'
                          : `${colors.vjAccent}15`,
                      },
                    ]}
                  />

                  <View style={s.heroFormulaRow}>
                    <View
                      style={[
                        s.formulaChip,
                        {
                          backgroundColor: isDark
                            ? 'rgba(255,255,255,0.06)'
                            : 'rgba(0,0,0,0.03)',
                          borderColor: isDark ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.08)',
                        },
                      ]}
                    >
                      <Text style={[s.formulaChipLabel, { color: `${colors.vjText}80` }]}>
                        GROSS
                      </Text>
                      <Text style={[s.formulaChipVal, { color: colors.vjText }]}>
                        {formatWeight(liveCalculations.grossMg)}
                      </Text>
                    </View>

                    <Text style={[s.formulaOp, { color: `${colors.vjText}60` }]}>−</Text>

                    <View
                      style={[
                        s.formulaChip,
                        {
                          backgroundColor: isDark
                            ? 'rgba(255,255,255,0.06)'
                            : 'rgba(0,0,0,0.03)',
                          borderColor: isDark ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.08)',
                        },
                      ]}
                    >
                      <Text style={[s.formulaChipLabel, { color: `${colors.vjText}80` }]}>
                        STONE
                      </Text>
                      <Text style={[s.formulaChipVal, { color: colors.vjText }]}>
                        {formatWeight(liveCalculations.stoneMg)}
                      </Text>
                    </View>

                    {liveCalculations.beadsMg > 0 ? (
                      <>
                        <Text style={[s.formulaOp, { color: `${colors.vjText}60` }]}>−</Text>
                        <View
                          style={[
                            s.formulaChip,
                            {
                              backgroundColor: isDark
                                ? 'rgba(255,255,255,0.06)'
                                : 'rgba(0,0,0,0.03)',
                              borderColor: isDark ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.08)',
                            },
                          ]}
                        >
                          <Text style={[s.formulaChipLabel, { color: `${colors.vjText}80` }]}>
                            BEADS
                          </Text>
                          <Text style={[s.formulaChipVal, { color: colors.vjText }]}>
                            {formatWeight(liveCalculations.beadsMg)}
                          </Text>
                        </View>
                      </>
                    ) : null}

                    <Text style={[s.formulaOp, { color: `${colors.vjText}60` }]}>=</Text>

                    <View
                      style={[
                        s.formulaChip,
                        {
                          backgroundColor: `${colors.vjAccent}15`,
                          borderColor: `${colors.vjAccent}40`,
                        },
                      ]}
                    >
                      <Text style={[s.formulaChipLabel, { color: colors.vjAccent }]}>NET WT</Text>
                      <Text
                        style={[
                          s.formulaChipVal,
                          { color: colors.vjAccent, fontWeight: '900' },
                        ]}
                      >
                        {formatWeight(liveCalculations.netMg)}
                      </Text>
                    </View>
                  </View>
                </View>

                {/* Identity Pills Row */}
                <View style={s.heroIdentityRow}>
                  <View
                    style={[
                      s.heroSkuCapsule,
                      {
                        backgroundColor: `${colors.vjAccent}10`,
                        borderColor: `${colors.vjAccent}25`,
                      },
                    ]}
                  >
                    <Tag size={11} color={colors.vjAccent} />
                    <Text style={[s.heroSkuText, { color: colors.vjAccent }]}>
                      {formatSKUDisplay(item.sku)}
                    </Text>
                  </View>

                  {item.huid?.trim() ? (
                    <View style={s.heroHuidVerified}>
                      <ShieldCheck size={12} color="#15803d" />
                      <Text style={s.heroHuidVerifiedText}>HUID: {item.huid.trim()}</Text>
                    </View>
                  ) : (
                    <View
                      style={[
                        s.heroHuidMissing,
                        {
                          backgroundColor: 'rgba(245, 158, 11, 0.12)',
                          borderColor: 'rgba(245, 158, 11, 0.35)',
                        },
                      ]}
                    >
                      <ShieldAlert size={12} color="#B45309" />
                      <Text style={[s.heroHuidMissingText, { color: '#B45309' }]}>No HUID</Text>
                    </View>
                  )}

                  <View
                    style={[
                      s.heroStatusCapsule,
                      item.status === 'AVAILABLE'
                        ? {
                            backgroundColor: 'rgba(16,185,129,0.12)',
                            borderColor: 'rgba(16,185,129,0.35)',
                          }
                        : item.status === 'SENT_TO_KARIGAR'
                          ? {
                              backgroundColor: 'rgba(124, 58, 237, 0.12)',
                              borderColor: 'rgba(124, 58, 237, 0.35)',
                            }
                          : item.status === 'DRAFT'
                            ? {
                                backgroundColor: 'rgba(245, 158, 11, 0.12)',
                                borderColor: 'rgba(245, 158, 11, 0.35)',
                              }
                            : {
                                backgroundColor: `${colors.vjText}08`,
                                borderColor: `${colors.vjText}18`,
                              },
                    ]}
                  >
                    <Text
                      style={[
                        s.heroStatusText,
                        item.status === 'AVAILABLE'
                          ? { color: '#047857' }
                          : item.status === 'SENT_TO_KARIGAR'
                            ? { color: '#6D28D9' }
                            : item.status === 'DRAFT'
                              ? { color: '#B45309' }
                              : { color: colors.vjText },
                      ]}
                    >
                      {item.status.replace(/_/g, ' ')}
                    </Text>
                  </View>

                  <TouchableOpacity
                    style={[s.printTagMiniBtn, { backgroundColor: `${colors.vjAccent}12` }]}
                    onPress={() =>
                      router.push({ pathname: '/inventory/barcode-print', params: { itemId: item.id } })
                    }
                    activeOpacity={0.7}
                  >
                    <Printer size={12} color={colors.vjAccent} />
                    <Text style={[s.printTagMiniText, { color: colors.vjAccent }]}>Tag</Text>
                  </TouchableOpacity>
                </View>
              </View>
            </GlassCard>

            {/* Three-Way Segmented Selector */}
            <View
              style={[
                s.tabContainer,
                {
                  backgroundColor: isDark ? 'rgba(255, 255, 255, 0.08)' : `${colors.vjAccent}14`,
                  borderColor: isDark ? 'rgba(212, 175, 55, 0.25)' : 'rgba(212, 175, 55, 0.20)',
                  borderWidth: 1,
                },
              ]}
            >
              <TouchableOpacity
                activeOpacity={0.8}
                onPress={() => {
                  try {
                    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                  } catch {}
                  setActiveTab('SPECS');
                }}
                style={[
                  s.tabButton,
                  activeTab === 'SPECS' && [
                    s.tabButtonActive,
                    { backgroundColor: isDark ? colors.vjText : '#ffffff' },
                  ],
                ]}
              >
                <Scale
                  size={14}
                  color={activeTab === 'SPECS' ? colors.vjAccent : colors.vjText}
                  style={{ opacity: activeTab === 'SPECS' ? 1 : 0.6 }}
                />
                <Text
                  style={[
                    s.tabText,
                    {
                      color:
                        activeTab === 'SPECS'
                          ? isDark
                            ? '#ffffff'
                            : colors.vjAccent
                          : colors.vjText,
                    },
                    activeTab === 'SPECS' && s.tabTextActive,
                  ]}
                >
                  Specifications
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                activeOpacity={0.8}
                onPress={() => {
                  try {
                    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                  } catch {}
                  setActiveTab('COSTING');
                }}
                style={[
                  s.tabButton,
                  activeTab === 'COSTING' && [
                    s.tabButtonActive,
                    { backgroundColor: isDark ? colors.vjText : '#ffffff' },
                  ],
                ]}
              >
                <Calculator
                  size={14}
                  color={activeTab === 'COSTING' ? colors.vjAccent : colors.vjText}
                  style={{ opacity: activeTab === 'COSTING' ? 1 : 0.6 }}
                />
                <Text
                  style={[
                    s.tabText,
                    {
                      color:
                        activeTab === 'COSTING'
                          ? isDark
                            ? '#ffffff'
                            : colors.vjAccent
                          : colors.vjText,
                    },
                    activeTab === 'COSTING' && s.tabTextActive,
                  ]}
                >
                  Valuation
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                activeOpacity={0.8}
                onPress={() => {
                  try {
                    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                  } catch {}
                  setActiveTab('TIMELINE');
                }}
                style={[
                  s.tabButton,
                  activeTab === 'TIMELINE' && [
                    s.tabButtonActive,
                    { backgroundColor: isDark ? colors.vjText : '#ffffff' },
                  ],
                ]}
              >
                <History
                  size={14}
                  color={activeTab === 'TIMELINE' ? colors.vjAccent : colors.vjText}
                  style={{ opacity: activeTab === 'TIMELINE' ? 1 : 0.6 }}
                />
                <Text
                  style={[
                    s.tabText,
                    {
                      color:
                        activeTab === 'TIMELINE'
                          ? isDark
                            ? '#ffffff'
                            : colors.vjAccent
                          : colors.vjText,
                    },
                    activeTab === 'TIMELINE' && s.tabTextActive,
                  ]}
                >
                  History ({item.timeline?.length || 0})
                </Text>
              </TouchableOpacity>
            </View>

            {/* TAB 1: SPECIFICATIONS */}
            {activeTab === 'SPECS' && (
              <View>
                <View style={s.specsGridRow}>
                  <View
                    style={[
                      s.specTile,
                      { backgroundColor: '#ffffff', borderColor: `${colors.vjAccent}22` },
                    ]}
                  >
                    <View style={s.specTileHeader}>
                      <Tag size={13} color={colors.vjAccent} />
                      <Text style={[s.specTileLabel, { color: `${colors.vjText}80` }]}>
                        SIZE / DIMENSION
                      </Text>
                    </View>
                    <Text style={[s.specTileValue, { color: colors.vjText }]} numberOfLines={1}>
                      {item.sizeValue !== null && item.sizeValue !== undefined
                        ? `${item.sizeValue} ${item.sizeUnit || ''}`
                        : 'Not Specified'}
                    </Text>
                  </View>

                  <View
                    style={[
                      s.specTile,
                      { backgroundColor: '#ffffff', borderColor: `${colors.vjAccent}22` },
                    ]}
                  >
                    <View style={s.specTileHeader}>
                      <MapPin size={13} color={colors.vjAccent} />
                      <Text style={[s.specTileLabel, { color: `${colors.vjText}80` }]}>
                        STORAGE LOCATION
                      </Text>
                    </View>
                    <Text style={[s.specTileValue, { color: colors.vjText }]} numberOfLines={1}>
                      {item.location ? item.location : 'No Location Assigned'}
                    </Text>
                  </View>
                </View>

                <View style={s.specsGridRow}>
                  <View
                    style={[
                      s.specTile,
                      { backgroundColor: '#ffffff', borderColor: `${colors.vjAccent}22` },
                    ]}
                  >
                    <View style={s.specTileHeader}>
                      <Coins size={13} color={colors.vjAccent} />
                      <Text style={[s.specTileLabel, { color: `${colors.vjText}80` }]}>
                        METAL SOURCE
                      </Text>
                    </View>
                    <Text style={[s.specTileValue, { color: colors.vjText }]} numberOfLines={1}>
                      {formatMetalSourceLabel(item.metalSource)}
                    </Text>
                  </View>

                  <View
                    style={[
                      s.specTile,
                      { backgroundColor: '#ffffff', borderColor: `${colors.vjAccent}22` },
                    ]}
                  >
                    <View style={s.specTileHeader}>
                      <Clock size={13} color={colors.vjAccent} />
                      <Text style={[s.specTileLabel, { color: `${colors.vjText}80` }]}>
                        INWARD DATE
                      </Text>
                    </View>
                    <Text style={[s.specTileValue, { color: colors.vjText }]} numberOfLines={1}>
                      {formatDate(item.createdAt)}
                    </Text>
                  </View>
                </View>

                <View style={s.section}>
                  <Text style={[s.sectionTitle, { color: `${colors.vjText}80` }]}>
                    System Identity &amp; Traceability
                  </Text>
                  <View style={[s.sectionCard, { borderColor: `${colors.vjAccent}25` }]}>
                    <DetailRow
                      label="Item ID (UUID)"
                      value={item.id}
                      icon={<Hash size={14} color={colors.vjAccent} />}
                    />
                    <View style={[s.divider, { backgroundColor: `${colors.vjText}10` }]} />
                    <DetailRow
                      label="GST HSN Code"
                      value={item.hsnCode}
                      icon={<FileText size={14} color={colors.vjAccent} />}
                    />
                    <View style={[s.divider, { backgroundColor: `${colors.vjText}10` }]} />
                    <DetailRow
                      label="Sale Invoice Link"
                      value={item.saleInvoiceId || '—'}
                      icon={<FileText size={14} color={colors.vjAccent} />}
                    />
                    <View style={[s.divider, { backgroundColor: `${colors.vjText}10` }]} />
                    <DetailRow
                      label="Purchase Invoice Link"
                      value={item.purchaseInvoiceId || '—'}
                      icon={<FileText size={14} color={colors.vjAccent} />}
                    />
                  </View>
                </View>

                <View style={s.section}>
                  <Text style={[s.sectionTitle, { color: `${colors.vjText}80` }]}>
                    Physical Weight &amp; Fineness
                  </Text>
                  <View style={[s.sectionCard, { borderColor: `${colors.vjAccent}25` }]}>
                    <View style={s.detailRow}>
                      <View style={s.detailLabelRow}>
                        <Scale size={14} color={colors.vjAccent} />
                        <Text style={s.detailLabel}>Gross Weight (g)</Text>
                      </View>
                      {isEditing ? (
                        <TextInput
                          style={[
                            s.inlineInput,
                            { color: colors.vjText, borderColor: `${colors.vjAccent}50` },
                          ]}
                          value={editGrossGrams}
                          onChangeText={setEditGrossGrams}
                          placeholder="0.000"
                          keyboardType="decimal-pad"
                          placeholderTextColor={
                            isDark ? 'rgba(255, 255, 255, 0.35)' : 'rgba(92, 22, 35, 0.35)'
                          }
                        />
                      ) : (
                        <Text style={[s.detailValue, { color: colors.vjText }]}>
                          {formatWeight(liveCalculations.grossMg)}
                        </Text>
                      )}
                    </View>

                    <View style={s.detailRow}>
                      <View style={s.detailLabelRow}>
                        <Gem size={14} color={colors.vjAccent} />
                        <Text style={s.detailLabel}>Stone Weight (g)</Text>
                      </View>
                      {isEditing ? (
                        <TextInput
                          style={[
                            s.inlineInput,
                            { color: colors.vjText, borderColor: `${colors.vjAccent}50` },
                          ]}
                          value={editStoneGrams}
                          onChangeText={setEditStoneGrams}
                          placeholder="0.000"
                          keyboardType="decimal-pad"
                          placeholderTextColor={
                            isDark ? 'rgba(255, 255, 255, 0.35)' : 'rgba(92, 22, 35, 0.35)'
                          }
                        />
                      ) : (
                        <Text style={[s.detailValue, { color: colors.vjText }]}>
                          {formatWeight(liveCalculations.stoneMg)}
                        </Text>
                      )}
                    </View>

                    <View style={s.detailRow}>
                      <View style={s.detailLabelRow}>
                        <Package size={14} color={colors.vjAccent} />
                        <Text style={s.detailLabel}>Beads Weight (g)</Text>
                      </View>
                      {isEditing ? (
                        <TextInput
                          style={[
                            s.inlineInput,
                            { color: colors.vjText, borderColor: `${colors.vjAccent}50` },
                          ]}
                          value={editBeadsGrams}
                          onChangeText={setEditBeadsGrams}
                          placeholder="0.000"
                          keyboardType="decimal-pad"
                          placeholderTextColor={
                            isDark ? 'rgba(255, 255, 255, 0.35)' : 'rgba(92, 22, 35, 0.35)'
                          }
                        />
                      ) : (
                        <Text style={[s.detailValue, { color: colors.vjText }]}>
                          {formatWeight(liveCalculations.beadsMg)}
                        </Text>
                      )}
                    </View>

                    <DetailRow
                      label="Net Weight"
                      value={formatWeight(liveCalculations.netMg)}
                      icon={<Scale size={14} color={colors.vjAccent} />}
                    />

                    <View style={[s.divider, { backgroundColor: `${colors.vjText}10` }]} />

                    <View
                      style={[
                        s.detailRow,
                        isEditing && { flexDirection: 'column', alignItems: 'flex-start', gap: 8 },
                      ]}
                    >
                      <View style={s.detailLabelRow}>
                        <Percent size={14} color={colors.vjAccent} />
                        <Text style={s.detailLabel}>Purity Grade</Text>
                        {isEditing && formatKaratBadge(editPurityPercent, item.metal) ? (
                          <View
                            style={{
                              backgroundColor: 'rgba(212,175,55,0.2)',
                              paddingHorizontal: 6,
                              paddingVertical: 2,
                              borderRadius: 4,
                              marginLeft: 8,
                            }}
                          >
                            <Text style={{ fontSize: 11, fontWeight: '800', color: '#D4AF37' }}>
                              {formatKaratBadge(editPurityPercent, item.metal)}
                            </Text>
                          </View>
                        ) : null}
                      </View>
                      {isEditing ? (
                        <View style={{ width: '100%', gap: 8 }}>
                          <TextInput
                            style={[
                              s.inlineInputFull,
                              { color: colors.vjText, borderColor: `${colors.vjAccent}50` },
                            ]}
                            value={editPurityPercent}
                            onChangeText={(val) => {
                              setEditPurityPercent(val);
                              const num = parseCleanFloat(val);
                              if (!isNaN(num) && num > 0) {
                                setEditPurityKarat(
                                  item.metal === 'GOLD' ? percentToKarat(num) || 0 : null
                                );
                              }
                            }}
                            placeholder="Purity %"
                            keyboardType="decimal-pad"
                            placeholderTextColor={
                              isDark ? 'rgba(255, 255, 255, 0.35)' : 'rgba(92, 22, 35, 0.35)'
                            }
                          />
                          <View style={s.unitSelectorRow}>
                            {getPurityPresets(item.metal || 'GOLD').map((preset) => {
                              const isSelected = isPresetMatchingPurity(
                                editPurityPercent,
                                preset.val
                              );
                              return (
                                <TouchableOpacity
                                  key={preset.id}
                                  style={[s.unitChip, isSelected && s.unitChipSelected]}
                                  onPress={() => {
                                    setEditPurityPercent(preset.val);
                                    setEditPurityKarat(item.metal === 'GOLD' ? preset.karat : null);
                                  }}
                                >
                                  <Text
                                    style={[s.unitChipText, isSelected && s.unitChipTextSelected]}
                                  >
                                    {preset.label}
                                  </Text>
                                </TouchableOpacity>
                              );
                            })}
                          </View>
                        </View>
                      ) : (
                        <Text style={[s.detailValue, { color: colors.vjText }]}>
                          {liveCalculations.purityDisplay}
                        </Text>
                      )}
                    </View>

                    <View style={s.detailRow}>
                      <View style={s.detailLabelRow}>
                        <Percent size={14} color={colors.vjAccent} />
                        <Text style={s.detailLabel}>Wastage %</Text>
                      </View>
                      {isEditing ? (
                        <TextInput
                          style={[
                            s.inlineInput,
                            { color: colors.vjText, borderColor: `${colors.vjAccent}50` },
                          ]}
                          value={editWastagePercent}
                          onChangeText={setEditWastagePercent}
                          placeholder="0.00"
                          keyboardType="decimal-pad"
                          placeholderTextColor={
                            isDark ? 'rgba(255, 255, 255, 0.35)' : 'rgba(92, 22, 35, 0.35)'
                          }
                        />
                      ) : (
                        <Text style={[s.detailValue, { color: colors.vjText }]}>
                          {liveCalculations.wastagePercent.toFixed(2) + '%'}
                        </Text>
                      )}
                    </View>
                  </View>
                </View>

                {/* Editing Attributes Card */}
                {isEditing && (
                  <View style={s.section}>
                    <Text style={[s.sectionTitle, { color: `${colors.vjText}80` }]}>
                      Editable Identification &amp; Audit
                    </Text>
                    <View style={[s.sectionCard, { borderColor: `${colors.vjAccent}25` }]}>
                      <View
                        style={[
                          s.detailRow,
                          { flexDirection: 'column', alignItems: 'flex-start', gap: 8 },
                        ]}
                      >
                        <View style={s.detailLabelRow}>
                          <Tag size={14} color={colors.vjAccent} />
                          <Text style={s.detailLabel}>Size &amp; Unit</Text>
                        </View>
                        <View style={{ width: '100%', gap: 8 }}>
                          <TextInput
                            style={[
                              s.inlineInputFull,
                              { color: colors.vjText, borderColor: `${colors.vjAccent}50` },
                            ]}
                            value={editSizeValue}
                            onChangeText={setEditSizeValue}
                            placeholder="Size (e.g. 16, 2.4)"
                            keyboardType="decimal-pad"
                            placeholderTextColor={
                              isDark ? 'rgba(255, 255, 255, 0.35)' : 'rgba(92, 22, 35, 0.35)'
                            }
                          />
                          <View style={s.unitSelectorRow}>
                            {(['INCH', 'MM', 'CM', 'RING_SIZE', ''] as const).map((unit) => (
                              <TouchableOpacity
                                key={unit}
                                style={[s.unitChip, editSizeUnit === unit && s.unitChipSelected]}
                                onPress={() => setEditSizeUnit(unit)}
                              >
                                <Text
                                  style={[
                                    s.unitChipText,
                                    editSizeUnit === unit && s.unitChipTextSelected,
                                  ]}
                                >
                                  {unit === '' ? 'None' : unit}
                                </Text>
                              </TouchableOpacity>
                            ))}
                          </View>
                        </View>
                      </View>

                      <View
                        style={[
                          s.detailRow,
                          { flexDirection: 'column', alignItems: 'flex-start', gap: 8 },
                        ]}
                      >
                        <View style={s.detailLabelRow}>
                          <Shield size={14} color={colors.vjAccent} />
                          <Text style={s.detailLabel}>BIS HUID (6 Alphanumeric)</Text>
                        </View>
                        <TextInput
                          style={[
                            s.inlineInputFull,
                            { color: colors.vjText, borderColor: `${colors.vjAccent}50` },
                          ]}
                          value={editHuid}
                          onChangeText={(val) => setEditHuid(val.toUpperCase())}
                          placeholder="6-char HUID"
                          maxLength={6}
                          autoCapitalize="characters"
                          autoCorrect={false}
                          placeholderTextColor={
                            isDark ? 'rgba(255, 255, 255, 0.35)' : 'rgba(92, 22, 35, 0.35)'
                          }
                        />
                      </View>

                      <View
                        style={[
                          s.detailRow,
                          { flexDirection: 'column', alignItems: 'flex-start', gap: 8 },
                        ]}
                      >
                        <View style={s.detailLabelRow}>
                          <Coins size={14} color={colors.vjAccent} />
                          <Text style={s.detailLabel}>Metal Source</Text>
                        </View>
                        <View style={s.unitSelectorRow}>
                          {CANONICAL_METAL_SOURCES.map((src) => (
                            <TouchableOpacity
                              key={src.value}
                              style={[
                                s.unitChip,
                                editMetalSource === src.value && s.unitChipSelected,
                              ]}
                              onPress={() => setEditMetalSource(src.value)}
                            >
                              <Text
                                style={[
                                  s.unitChipText,
                                  editMetalSource === src.value && s.unitChipTextSelected,
                                ]}
                              >
                                {src.short}
                              </Text>
                            </TouchableOpacity>
                          ))}
                        </View>
                      </View>

                      <View style={s.detailRow}>
                        <View style={s.detailLabelRow}>
                          <MapPin size={14} color={colors.vjAccent} />
                          <Text style={s.detailLabel}>Storage Location</Text>
                        </View>
                        <TextInput
                          style={[
                            s.inlineInput,
                            { color: colors.vjText, borderColor: `${colors.vjAccent}50` },
                          ]}
                          value={editLocation}
                          onChangeText={setEditLocation}
                          placeholder="Location / Tray"
                          placeholderTextColor={
                            isDark ? 'rgba(255, 255, 255, 0.35)' : 'rgba(92, 22, 35, 0.35)'
                          }
                        />
                      </View>

                      <View style={s.detailRow}>
                        <View style={s.detailLabelRow}>
                          <Clock size={14} color={colors.vjAccent} />
                          <Text style={s.detailLabel}>Entry Date</Text>
                        </View>
                        <TouchableOpacity
                          onPress={() => setShowDatePicker(true)}
                          style={[s.inlineDateBtn, { borderColor: `${colors.vjAccent}50` }]}
                          activeOpacity={0.75}
                        >
                          <Calendar size={15} color={colors.vjAccent} />
                          <Text style={[s.inlineDateBtnText, { color: colors.vjText }]}>
                            {formatDate(editDateIso)}
                          </Text>
                          <ChevronDown size={14} color={colors.vjText} style={{ opacity: 0.6 }} />
                        </TouchableOpacity>
                      </View>

                      <View style={[s.inlineReasonContainer, { borderColor: `${colors.vjAccent}35` }]}>
                        <Text style={[s.inlineReasonLabel, { color: colors.vjText }]}>
                          Audit Reason for Changes (Required for Weights/Purity/Metal Source/HUID)
                        </Text>
                        <TextInput
                          style={[
                            s.inlineReasonInput,
                            { color: colors.vjText, borderColor: `${colors.vjAccent}40` },
                          ]}
                          value={editReason}
                          onChangeText={setEditReason}
                          placeholder="Reason for change..."
                          placeholderTextColor={
                            isDark ? 'rgba(255, 255, 255, 0.35)' : 'rgba(92, 22, 35, 0.35)'
                          }
                        />
                      </View>
                    </View>
                  </View>
                )}
              </View>
            )}

            {/* TAB 2: COSTING & VALUATION */}
            {activeTab === 'COSTING' && (
              <View>
                {liveCalculations.isValid && (
                  <GlassCard
                    style={[s.valuationHeroCard, { borderColor: `${COLORS.bullionGold}50` }]}
                  >
                    <View style={s.valuationHeader}>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                        <View
                          style={[
                            s.valuationIconBox,
                            { backgroundColor: `${colors.vjAccent}18` },
                          ]}
                        >
                          <Calculator size={18} color={colors.vjAccent} />
                        </View>
                        <View>
                          <Text style={[s.valuationHeaderTitle, { color: colors.vjAccent }]}>
                            LIVE COST ACCOUNTING
                          </Text>
                          <Text
                            style={[s.valuationHeaderSub, { color: colors.vjText, opacity: 0.55 }]}
                          >
                            Real-Time Vault &amp; Payout Truth
                          </Text>
                        </View>
                      </View>
                      <View style={s.valuationLiveChip}>
                        <View style={s.liveGreenDot} />
                        <Text style={s.liveGreenText}>ACTIVE</Text>
                      </View>
                    </View>

                    {/* FEAT-EFFECTIVE-PRICE-1 / FIX-EFFPRICE-GATE-1: show rupee preview only when cost data exists */}
                    {liveCalculations.hasCostData && (
                      <View
                        style={[
                          s.valuationAmountBox,
                          { backgroundColor: '#ffffff', borderColor: 'rgba(212,175,55,0.25)' },
                        ]}
                      >
                        <Text
                          style={[
                            s.valuationAmountLabel,
                            { color: colors.vjText, opacity: 0.6 },
                          ]}
                        >
                          ESTIMATED TOTAL INVENTORY VALUE
                        </Text>
                        <Text style={[s.valuationAmountDigits, { color: colors.vjText }]}>
                          {getCurrencySymbol()}
                          {liveCalculations.totalAmount.toLocaleString('en-IN', {
                            minimumFractionDigits: 2,
                            maximumFractionDigits: 2,
                          })}
                        </Text>
                        <Text
                          style={[
                            s.valuationFormulaText,
                            { color: colors.vjText, opacity: 0.65 },
                          ]}
                          numberOfLines={1}
                        >
                          {liveCalculations.financialBreakdown}
                        </Text>
                      </View>
                    )}

                    {liveCalculations.hasRateData && (
                      <View
                        style={[
                          s.effectiveRateRow,
                          { borderBottomColor: `${colors.vjText}14` },
                        ]}
                      >
                        <Text
                          style={[s.effectiveRateLabel, { color: colors.vjText, opacity: 0.7 }]}
                        >
                          Effective Price per Gram:
                        </Text>
                        <Text style={[s.effectiveRateVal, { color: colors.vjAccent }]}>
                          {getCurrencySymbol()}
                          {liveCalculations.effectivePricePerGram.toLocaleString('en-IN', {
                            minimumFractionDigits: 2,
                            maximumFractionDigits: 2,
                          })}{' '}
                          / g
                        </Text>
                      </View>
                    )}

                    <View style={s.metalAccountingContainer}>
                      <Text
                        style={[s.metalAccountingTitle, { color: colors.vjText, opacity: 0.7 }]}
                      >
                        FINE METAL ACCOUNTING ({item.metal || 'GOLD'})
                      </Text>

                      <View style={s.reconciliationRow}>
                        <View
                          style={[
                            s.reconCol,
                            {
                              backgroundColor: 'rgba(16,185,129,0.1)',
                              borderColor: 'rgba(16,185,129,0.25)',
                            },
                          ]}
                        >
                          <Text style={[s.reconLabel, { color: '#047857' }]}>VAULT FINE</Text>
                          <Text style={[s.reconVal, { color: '#047857' }]}>
                            {liveCalculations.vaultTruth.toFixed(3)} g
                          </Text>
                          <Text style={[s.reconSub, { color: '#047857', opacity: 0.75 }]}>
                            Physical Vault
                          </Text>
                        </View>

                        <Text style={[s.reconOp, { color: `${colors.vjText}50` }]}>+</Text>

                        <View
                          style={[
                            s.reconCol,
                            {
                              backgroundColor: 'rgba(239,68,68,0.1)',
                              borderColor: 'rgba(239,68,68,0.25)',
                            },
                          ]}
                        >
                          <Text style={[s.reconLabel, { color: '#DC2626' }]}>WASTAGE</Text>
                          <Text style={[s.reconVal, { color: '#DC2626' }]}>
                            {liveCalculations.wastageGold.toFixed(3)} g
                          </Text>
                          <Text style={[s.reconSub, { color: '#DC2626', opacity: 0.75 }]}>
                            Supplier Cut
                          </Text>
                        </View>

                        <Text style={[s.reconOp, { color: `${colors.vjText}50` }]}>=</Text>

                        <View
                          style={[
                            s.reconCol,
                            {
                              backgroundColor: 'rgba(212,175,55,0.14)',
                              borderColor: 'rgba(212,175,55,0.35)',
                            },
                          ]}
                        >
                          <Text style={[s.reconLabel, { color: '#B45309' }]}>BILLED FINE</Text>
                          <Text style={[s.reconVal, { color: '#B45309' }]}>
                            {liveCalculations.costTruth.toFixed(3)} g
                          </Text>
                          <Text style={[s.reconSub, { color: '#B45309', opacity: 0.75 }]}>
                            Cost Truth
                          </Text>
                        </View>
                      </View>
                    </View>
                  </GlassCard>
                )}

                <View style={s.section}>
                  <Text style={[s.sectionTitle, { color: `${colors.vjText}80` }]}>
                    Commercial &amp; Labor Costs
                  </Text>
                  <View style={[s.sectionCard, { borderColor: `${colors.vjAccent}25` }]}>
                    <View style={s.detailRow}>
                      <View style={s.detailLabelRow}>
                        <Coins size={14} color={colors.vjAccent} />
                        <Text style={s.detailLabel}>{`Purchase Rate (${getCurrencySymbol()}/g)`}</Text>
                      </View>
                      {isEditing ? (
                        <TextInput
                          style={[
                            s.inlineInput,
                            { color: colors.vjText, borderColor: `${colors.vjAccent}50` },
                          ]}
                          value={editPurchaseRateRupees}
                          onChangeText={setEditPurchaseRateRupees}
                          placeholder="0.00"
                          keyboardType="decimal-pad"
                          placeholderTextColor={
                            isDark ? 'rgba(255, 255, 255, 0.35)' : 'rgba(92, 22, 35, 0.35)'
                          }
                        />
                      ) : (
                        <Text style={[s.detailValue, { color: colors.vjText }]}>
                          {item.purchaseRatePaise
                            ? `${formatCurrency(item.purchaseRatePaise)}/g`
                            : '—'}
                        </Text>
                      )}
                    </View>

                    <View style={s.detailRow}>
                      <View style={s.detailLabelRow}>
                        <Coins size={14} color={colors.vjAccent} />
                        <Text style={s.detailLabel}>{`Making Charges (${getCurrencySymbol()})`}</Text>
                      </View>
                      {isEditing ? (
                        <TextInput
                          style={[
                            s.inlineInput,
                            { color: colors.vjText, borderColor: `${colors.vjAccent}50` },
                          ]}
                          value={editMakingChargeRupees}
                          onChangeText={setEditMakingChargeRupees}
                          placeholder="0.00"
                          keyboardType="decimal-pad"
                          placeholderTextColor={
                            isDark ? 'rgba(255, 255, 255, 0.35)' : 'rgba(92, 22, 35, 0.35)'
                          }
                        />
                      ) : (
                        <Text style={[s.detailValue, { color: colors.vjText }]}>
                          {formatCurrency(item.makingChargePaise)}
                        </Text>
                      )}
                    </View>

                    <View style={s.detailRow}>
                      <View style={s.detailLabelRow}>
                        <Gem size={14} color={colors.vjAccent} />
                        <Text style={s.detailLabel}>{`Stone Cost (${getCurrencySymbol()})`}</Text>
                      </View>
                      {isEditing ? (
                        <TextInput
                          style={[
                            s.inlineInput,
                            { color: colors.vjText, borderColor: `${colors.vjAccent}50` },
                          ]}
                          value={editStoneCostRupees}
                          onChangeText={setEditStoneCostRupees}
                          placeholder="0.00"
                          keyboardType="decimal-pad"
                          placeholderTextColor={
                            isDark ? 'rgba(255, 255, 255, 0.35)' : 'rgba(92, 22, 35, 0.35)'
                          }
                        />
                      ) : (
                        <Text style={[s.detailValue, { color: colors.vjText }]}>
                          {formatCurrency(item.stoneCostPaise)}
                        </Text>
                      )}
                    </View>
                  </View>
                </View>
              </View>
            )}

            {/* TAB 3: TIMELINE & AUDIT TRAIL */}
            {activeTab === 'TIMELINE' && (
              <View style={s.section}>
                <View style={s.timelineTitleRow}>
                  <Text style={[s.sectionTitle, { color: `${colors.vjText}80` }]}>
                    Chronological Lifecycle History
                  </Text>
                  <View style={[s.timelineCountBadge, { backgroundColor: `${colors.vjAccent}15` }]}>
                    <Text style={[s.timelineCountText, { color: colors.vjAccent }]}>
                      {item.timeline?.length || 0} Events
                    </Text>
                  </View>
                </View>

                {!item.timeline || item.timeline.length === 0 ? (
                  <View style={s.timelineEmpty}>
                    <Clock size={28} color={`${colors.vjText}33`} />
                    <Text style={[s.timelineEmptyText, { color: `${colors.vjText}66` }]}>
                      No timeline events recorded yet
                    </Text>
                  </View>
                ) : (
                  <View style={{ marginTop: 8 }}>
                    {item.timeline.map((event, index) => (
                      <TimelineRow
                        key={event.id}
                        event={event}
                        isLast={index === item.timeline.length - 1}
                        dateFormatToken={dateFormatToken}
                      />
                    ))}
                  </View>
                )}
              </View>
            )}
          </View>
        </KeyboardAwareScrollView>

        {/* Fixed Action Bar */}
        {isEditable && (
          <FixedGlassBar>
            {isEditing ? (
              <View
                style={[
                  { width: '100%', flexDirection: 'row', gap: 12 },
                  isTablet && { maxWidth: 680, alignSelf: 'center' },
                ]}
              >
                <TouchableOpacity
                  testID="cancel-inline-item-btn"
                  style={[s.bottomCancelBtn, { flex: 1 }]}
                  onPress={handleCancelEditing}
                  disabled={savingInline}
                  activeOpacity={0.7}
                >
                  <X size={18} color={colors.vjText} />
                  <Text style={[s.bottomCancelText, { color: colors.vjText }]}>Cancel</Text>
                </TouchableOpacity>

                <TouchableOpacity
                  testID="save-inline-item-btn"
                  style={[s.bottomSaveBtn, { flex: 1 }]}
                  onPress={handleSaveInlineEditing}
                  disabled={savingInline}
                  activeOpacity={0.8}
                >
                  {savingInline ? (
                    <ActivityIndicator size="small" color="#fff" />
                  ) : (
                    <>
                      <Check size={18} color="#fff" />
                      <Text style={s.bottomSaveText}>Save Changes</Text>
                    </>
                  )}
                </TouchableOpacity>
              </View>
            ) : (
              <View
                style={[
                  { width: '100%', flexDirection: 'row', gap: 12 },
                  isTablet && { maxWidth: 680, alignSelf: 'center' },
                ]}
              >
                <TouchableOpacity
                  testID="edit-item-details-btn"
                  style={[s.bottomEditBtn, { flex: 1, backgroundColor: colors.vjAccent }]}
                  onPress={handleStartEditing}
                  activeOpacity={0.8}
                >
                  <Edit3 size={18} color="#ffffff" />
                  <Text style={s.bottomEditText}>Edit Item Details</Text>
                </TouchableOpacity>

                <TouchableOpacity
                  testID="delete-item-btn"
                  style={s.bottomDeleteBtn}
                  onPress={handleOpenDeleteModal}
                  activeOpacity={0.7}
                >
                  <Trash2 size={18} color={COLORS.error} />
                </TouchableOpacity>
              </View>
            )}
          </FixedGlassBar>
        )}
      </View>

      {/* Delete Item Modal */}
      <Modal visible={isDeleteModalVisible} transparent animationType="fade">
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
          style={s.modalOverlay}
        >
          <ScrollView contentContainerStyle={s.modalScrollContent} keyboardShouldPersistTaps="handled">
            <View style={[s.modalContent, { backgroundColor: colors.vjBg }]}>
              <Text style={[s.modalTitle, { color: COLORS.error }]}>Delete Item</Text>

              <Text style={{ fontSize: 13, color: colors.vjText, opacity: 0.8, marginBottom: 16 }}>
                Are you sure you want to delete SKU{' '}
                <Text style={{ fontWeight: 'bold' }}>{formatSKUDisplay(item.sku)}</Text>? This
                action is permanent and will remove the item from inventory.
              </Text>

              <Text style={[s.modalLabel, { color: `${colors.vjText}99` }]}>
                Reason for Deletion *
              </Text>
              <TextInput
                style={[
                  s.modalInput,
                  { color: colors.vjText, borderColor: `${colors.vjAccent}35` },
                ]}
                value={deleteReason}
                onChangeText={setDeleteReason}
                placeholder="Reason for deletion..."
                placeholderTextColor={
                  isDark ? 'rgba(255, 255, 255, 0.35)' : 'rgba(92, 22, 35, 0.35)'
                }
                editable={!deleting}
              />

              <View style={s.modalActions}>
                <TouchableOpacity
                  style={s.modalBtnSecondary}
                  onPress={() => setDeleteModalVisible(false)}
                  disabled={deleting}
                >
                  <Text style={s.modalBtnTextSecondary}>Cancel</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[s.modalBtnPrimary, { backgroundColor: COLORS.error }]}
                  onPress={handleDeleteItem}
                  disabled={deleting}
                >
                  {deleting ? (
                    <ActivityIndicator color="#fff" />
                  ) : (
                    <Text style={s.modalBtnTextPrimary}>Delete</Text>
                  )}
                </TouchableOpacity>
              </View>
            </View>
          </ScrollView>
        </KeyboardAvoidingView>
      </Modal>

      <GlassDatePickerModal
        visible={showDatePicker}
        title="Correct Entry Date"
        value={editDateIso}
        maxDate={todayIso}
        onClose={() => setShowDatePicker(false)}
        onSelect={(d) => setEditDateIso(d)}
      />
    </TwoToneWrapper>
  );
}

const s = StyleSheet.create({
  loadingContainer: { flex: 1, justifyContent: 'center', alignItems: 'center', gap: 12 },
  loadingText: { fontSize: 14, fontWeight: '600' },

  reprintAmberBanner: {
    backgroundColor: 'rgba(254, 243, 199, 0.98)',
    borderColor: '#F59E0B',
    borderWidth: 1.5,
    padding: 12,
    borderRadius: 16,
    marginBottom: 14,
  },
  reprintBannerInner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  reprintLeft: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  reprintBannerTitle: {
    fontSize: 12.5,
    fontWeight: '800',
    color: '#92400E',
  },
  reprintBannerSub: {
    fontSize: 10.5,
    fontWeight: '600',
    color: '#B45309',
    marginTop: 1,
  },
  reprintActionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#D97706',
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 10,
  },
  reprintActionBtnText: {
    color: '#ffffff',
    fontSize: 11.5,
    fontWeight: '800',
  },

  heroCard: {
    padding: 0,
    borderRadius: 22,
    overflow: 'hidden',
    marginBottom: 16,
    borderWidth: 1.5,
  },
  heroStripe: {
    height: 5,
    width: '100%',
  },
  heroCardInner: {
    padding: 16,
  },
  heroTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: 12,
  },
  heroDesignName: {
    fontSize: 20,
    fontWeight: '900',
    lineHeight: 25,
  },
  heroCategoryName: {
    fontSize: 12.5,
    fontWeight: '600',
    marginTop: 2,
  },
  heroPurityBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 10,
    borderWidth: 1,
  },
  heroPurityText: {
    fontSize: 12,
    fontWeight: '900',
    letterSpacing: 0.3,
  },
  heroScaleBox: {
    padding: 12,
    borderRadius: 16,
    borderWidth: 1.2,
    marginBottom: 12,
  },
  heroScaleTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 2,
    marginBottom: 8,
  },
  heroScaleLabel: {
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.8,
  },
  heroScaleDigits: {
    fontSize: 22,
    fontWeight: '900',
    letterSpacing: 0.4,
  },
  heroFormulaDivider: {
    height: 1,
    width: '100%',
    marginBottom: 8,
  },
  heroFormulaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 4,
  },
  formulaChip: {
    flex: 1,
    paddingVertical: 5,
    paddingHorizontal: 4,
    borderRadius: 8,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  formulaChipLabel: {
    fontSize: 8.5,
    fontWeight: '800',
    letterSpacing: 0.5,
    marginBottom: 1,
  },
  formulaChipVal: {
    fontSize: 11,
    fontWeight: '700',
  },
  formulaOp: {
    fontSize: 13,
    fontWeight: '900',
    marginHorizontal: 1,
  },
  heroIdentityRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexWrap: 'wrap',
  },
  heroSkuCapsule: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
    borderWidth: 1,
  },
  heroSkuText: {
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.3,
  },
  heroHuidVerified: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: 'rgba(22, 163, 74, 0.12)',
    borderColor: 'rgba(22, 163, 74, 0.3)',
    borderWidth: 1,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
  },
  heroHuidVerifiedText: {
    fontSize: 10.5,
    fontWeight: '800',
    color: '#15803d',
    letterSpacing: 0.3,
  },
  heroHuidMissing: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    borderWidth: 1,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
  },
  heroHuidMissingText: {
    fontSize: 10.5,
    fontWeight: '700',
  },
  heroStatusCapsule: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
    borderWidth: 1,
  },
  heroStatusText: {
    fontSize: 10.5,
    fontWeight: '800',
    letterSpacing: 0.5,
  },
  printTagMiniBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 8,
  },
  printTagMiniText: {
    fontSize: 10.5,
    fontWeight: '800',
  },

  tabContainer: {
    flexDirection: 'row',
    borderRadius: 14,
    padding: 3,
    marginBottom: 16,
  },
  tabButton: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 9,
    borderRadius: 11,
  },
  tabButtonActive: {
    backgroundColor: '#ffffff',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.08,
    shadowRadius: 4,
    elevation: 2,
  },
  tabText: {
    fontSize: 12,
    fontWeight: '700',
    opacity: 0.7,
  },
  tabTextActive: {
    fontWeight: '900',
    opacity: 1,
  },

  specsGridRow: {
    flexDirection: 'row',
    gap: 10,
    marginBottom: 10,
  },
  specTile: {
    flex: 1,
    padding: 12,
    borderRadius: 14,
    borderWidth: 1,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.04,
    shadowRadius: 3,
    elevation: 1,
  },
  specTileHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    marginBottom: 4,
  },
  specTileLabel: {
    fontSize: 9.5,
    fontWeight: '800',
    letterSpacing: 0.5,
  },
  specTileValue: {
    fontSize: 13,
    fontWeight: '800',
  },

  valuationHeroCard: {
    padding: 16,
    borderRadius: 20,
    borderWidth: 1.5,
    marginBottom: 18,
  },
  valuationHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  valuationIconBox: {
    width: 32,
    height: 32,
    borderRadius: 10,
    justifyContent: 'center',
    alignItems: 'center',
  },
  valuationHeaderTitle: {
    fontSize: 11.5,
    fontWeight: '900',
    letterSpacing: 0.8,
  },
  valuationHeaderSub: {
    fontSize: 10,
    fontWeight: '600',
  },
  valuationLiveChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: 'rgba(16,185,129,0.12)',
    borderColor: 'rgba(16,185,129,0.3)',
    borderWidth: 1,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 12,
  },
  liveGreenDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: '#10B981',
  },
  liveGreenText: {
    fontSize: 9,
    fontWeight: '900',
    color: '#047857',
    letterSpacing: 0.8,
  },
  valuationAmountBox: {
    padding: 14,
    borderRadius: 14,
    borderWidth: 1,
    alignItems: 'center',
    marginBottom: 12,
  },
  valuationAmountLabel: {
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.8,
    marginBottom: 4,
  },
  valuationAmountDigits: {
    fontSize: 26,
    fontWeight: '900',
    letterSpacing: 0.5,
  },
  valuationFormulaText: {
    fontSize: 11,
    fontWeight: '600',
    marginTop: 4,
  },
  effectiveRateRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 8,
    paddingHorizontal: 4,
    borderBottomWidth: 1,
    marginBottom: 12,
  },
  effectiveRateLabel: {
    fontSize: 12,
    fontWeight: '700',
  },
  effectiveRateVal: {
    fontSize: 13,
    fontWeight: '900',
  },
  metalAccountingContainer: {
    padding: 10,
    borderRadius: 12,
    backgroundColor: 'rgba(255,255,255,0.7)',
  },
  metalAccountingTitle: {
    fontSize: 10,
    fontWeight: '900',
    letterSpacing: 0.6,
    marginBottom: 8,
    textAlign: 'center',
  },
  reconciliationRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 4,
  },
  reconCol: {
    flex: 1,
    paddingVertical: 8,
    paddingHorizontal: 4,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
  },
  reconLabel: {
    fontSize: 8.5,
    fontWeight: '900',
    letterSpacing: 0.4,
  },
  reconVal: {
    fontSize: 12,
    fontWeight: '900',
    marginTop: 2,
  },
  reconSub: {
    fontSize: 8,
    fontWeight: '600',
    marginTop: 1,
  },
  reconOp: {
    fontSize: 14,
    fontWeight: '900',
  },

  topEditingBannerCard: {
    backgroundColor: 'rgba(255, 253, 249, 0.98)',
    borderWidth: 1.5,
    padding: 12,
    borderRadius: 14,
    marginBottom: 14,
  },
  topEditingBannerHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  topEditingTitle: {
    fontSize: 14,
    fontWeight: '800',
  },

  bottomEditBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 14,
    borderRadius: 28,
  },
  bottomEditText: {
    color: '#ffffff',
    fontSize: 15,
    fontWeight: '800',
    letterSpacing: 0.3,
  },
  bottomDeleteBtn: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: 'rgba(239, 68, 68, 0.1)',
    borderWidth: 1,
    borderColor: 'rgba(239, 68, 68, 0.25)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  bottomCancelBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: 'rgba(92, 22, 35, 0.06)',
    borderWidth: 1,
    borderColor: 'rgba(92, 22, 35, 0.15)',
    paddingVertical: 14,
    borderRadius: 28,
  },
  bottomCancelText: {
    fontSize: 14,
    fontWeight: '700',
  },
  bottomSaveBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: '#059669',
    paddingVertical: 14,
    borderRadius: 28,
  },
  bottomSaveText: {
    color: '#ffffff',
    fontSize: 15,
    fontWeight: '800',
    letterSpacing: 0.3,
  },

  inlineInput: {
    backgroundColor: '#ffffff',
    borderWidth: 1,
    borderRadius: 8,
    paddingVertical: 6,
    paddingHorizontal: 10,
    fontSize: 13,
    fontWeight: '700',
    minWidth: 120,
    textAlign: 'right',
  },
  inlineInputFull: {
    backgroundColor: '#ffffff',
    borderWidth: 1,
    borderRadius: 8,
    paddingVertical: 6,
    paddingHorizontal: 10,
    fontSize: 13,
    fontWeight: '700',
    width: '100%',
  },
  inlineDateBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#ffffff',
    borderWidth: 1,
    borderRadius: 8,
    paddingVertical: 6,
    paddingHorizontal: 10,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.05,
    shadowRadius: 2,
    elevation: 1,
  },
  inlineDateBtnText: {
    fontSize: 13,
    fontWeight: '700',
  },
  inlineReasonContainer: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    backgroundColor: 'rgba(212,175,55,0.05)',
    borderRadius: 10,
    marginHorizontal: 10,
    marginTop: 10,
    marginBottom: 6,
    borderWidth: 1,
  },
  inlineReasonLabel: {
    fontSize: 12,
    fontWeight: '700',
    marginBottom: 4,
  },
  inlineReasonInput: {
    backgroundColor: '#ffffff',
    borderWidth: 1,
    borderRadius: 8,
    paddingVertical: 8,
    paddingHorizontal: 10,
    fontSize: 13,
  },

  section: { marginBottom: 20 },
  sectionTitle: {
    fontSize: 11,
    fontWeight: '800',
    textTransform: 'uppercase',
    letterSpacing: 1,
    marginBottom: 10,
    marginLeft: 2,
  },
  sectionCard: {
    backgroundColor: 'rgba(255,255,255,0.6)',
    borderRadius: 16,
    padding: 4,
    borderWidth: 1,
  },

  detailRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 12,
    paddingHorizontal: 14,
  },
  divider: { height: 1, marginHorizontal: 14 },
  detailLabelRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  detailIcon: { opacity: 0.7 },
  detailLabel: { fontSize: 13, fontWeight: '600', opacity: 0.6 },
  detailValue: { fontSize: 14, fontWeight: '700', maxWidth: '60%', textAlign: 'right' },
  detailSubLabel: {
    fontSize: 10,
    fontWeight: '500',
    marginTop: 2,
    opacity: 0.5,
  },

  unitSelectorRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 4,
  },
  unitChip: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
    backgroundColor: 'rgba(92,22,35,0.05)',
    borderWidth: 1,
    borderColor: 'rgba(92,22,35,0.1)',
  },
  unitChipSelected: {
    backgroundColor: '#D4AF37',
    borderColor: '#D4AF37',
  },
  unitChipText: {
    fontSize: 11,
    fontWeight: '700',
  },
  unitChipTextSelected: {
    color: '#ffffff',
  },

  timelineTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 14,
    marginLeft: 2,
  },
  timelineCountBadge: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: 8 },
  timelineCountText: { fontSize: 11, fontWeight: '800' },
  timelineRow: { flexDirection: 'row', gap: 12, marginBottom: 4 },
  timelineLine: { width: 24, alignItems: 'center' },
  timelineDot: { width: 10, height: 10, borderRadius: 5, marginTop: 4 },
  timelineConnector: { width: 2, flex: 1, backgroundColor: 'rgba(92,22,35,0.08)', marginTop: 4 },
  timelineCard: {
    flex: 1,
    backgroundColor: 'rgba(255,255,255,0.6)',
    borderRadius: 12,
    padding: 12,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.5)',
    marginBottom: 8,
  },
  timelineHeader: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 4 },
  timelineEventType: { fontSize: 13, fontWeight: '700' },
  timelineReason: { fontSize: 12, marginBottom: 4, opacity: 0.6 },
  timelineDate: { fontSize: 10, fontWeight: '600', marginTop: 4, opacity: 0.45 },
  timelineEmpty: { alignItems: 'center', paddingVertical: 30, gap: 8 },
  timelineEmptyText: { fontSize: 13 },

  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.5)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  modalScrollContent: {
    flexGrow: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingVertical: 40,
    width: '100%',
  },
  modalContent: { width: '85%', maxWidth: 440, borderRadius: 16, padding: 24 },
  modalTitle: { fontSize: 18, fontWeight: '700', marginBottom: 16 },
  modalLabel: { fontSize: 13, fontWeight: '600', marginBottom: 6 },
  modalInput: { borderWidth: 1, borderRadius: 8, padding: 12, marginBottom: 16, fontSize: 15 },
  modalActions: { flexDirection: 'row', justifyContent: 'flex-end', gap: 12, marginTop: 8 },
  modalBtnSecondary: {
    paddingVertical: 10,
    paddingHorizontal: 16,
    borderRadius: 8,
    backgroundColor: '#f3f4f6',
  },
  modalBtnTextSecondary: { color: '#4b5563', fontWeight: '600' },
  modalBtnPrimary: {
    paddingVertical: 10,
    paddingHorizontal: 16,
    borderRadius: 8,
    minWidth: 80,
    alignItems: 'center',
  },
  modalBtnTextPrimary: { color: '#fff', fontWeight: '600' },
});
