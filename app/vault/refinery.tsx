// app/vault/refinery.tsx — Phase 4 v1.38: Refinery Batches Operation Screen
// Two-step lot selection (findAvailableForRefinery), CASH/METAL/BOTH settlement (D21),
// whole-mg UI conversion (FIX-P4-MGINPUT-1), cancel CREATED batch (FIX-P4-BATCHCANCEL-1).

import React, { useState, useCallback, useMemo } from 'react';
import {
  View,
  Text,
  ScrollView,
  TouchableOpacity,
  Modal,
  Alert,
  ActivityIndicator,
  TextInput,
  RefreshControl,
  StyleSheet,
  KeyboardAvoidingView,
  Platform,
} from 'react-native';
import { useFocusEffect } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Haptics from 'expo-haptics';
import { TwoToneWrapper } from '@/components/common/TwoToneWrapper';
import { GlassCard, HeaderPill } from '@/components/ui/Glass';
import { useFirmStore } from '@/store/phase1/useFirmStore';
import { appSettingsStore } from '@/store/phase1/appSettingsStore';
import { getThemeColors } from '@/constants/theme';
import { getUserFriendlyErrorMessage } from '@/constants/errorMessageMap';
import { refineryBatchService } from '@/services/phase4/refineryBatchService';
import { supplierService } from '@/services/phase3/supplierService';
import { bankAccountService } from '@/services/phase3/bankAccountService';
import { oldMetalLotRepository } from '@/repositories/phase2/oldMetalLotRepository';
import { formatWeightMg, formatKaratBadge } from '@/utils/calculations';
import { formatRupees, getCurrencySymbol } from '@/utils/currency';
import { JewelryMonogramEmblem } from '@/utils/jewelryIcons';
import { formatDate } from '@/utils/formatDate';
import { now } from '@/utils/now';
import type {
  RefineryBatch,
  Phase4Metal,
  RefinerySettlementMode,
  RefineryPaymentMode,
} from '@/types/phase4/phase4.types';
import type { Supplier, BankAccount } from '@/types/phase3/phase3.types';
import type { OldMetalLot } from '@/types/phase2/phase2.types';
import {
  Factory,
  Plus,
  Send,
  CheckCircle2,
  Clock,
  Coins,
  Sparkles,
  X,
  CheckSquare,
  Square,
  ChevronDown,
  ChevronUp,
  Ban,
} from 'lucide-react-native';

interface RefineryBatchLotItem {
  lotId: string;
  inputNetWeightMg: number;
  inputFineMg: number;
  outputFineMg: number | null;
  shareRatio: number;
  settled: number;
  customerName: string;
  purityPercent: number;
  metal: Phase4Metal;
}

interface RefineryBatchSummary {
  count: number;
  totalInputFineMg: number;
  lots: RefineryBatchLotItem[];
}

export default function RefineryBatchesScreen() {
  const insets = useSafeAreaInsets();
  const { activeFirmId } = useFirmStore();
  const activeTheme = appSettingsStore((s: any) => s.theme);
  const colors = getThemeColors(activeTheme);
  const isDark = activeTheme === 'dark';

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [batches, setBatches] = useState<RefineryBatch[]>([]);
  const [refinerySuppliers, setRefinerySuppliers] = useState<Supplier[]>([]);
  const [bankAccounts, setBankAccounts] = useState<BankAccount[]>([]);
  const [activeTab, setActiveTab] = useState<'ALL' | 'IN_TRANSIT' | 'CLOSED' | 'CANCELLED'>('ALL');
  const [batchLotsMap, setBatchLotsMap] = useState<Record<string, RefineryBatchSummary>>({});
  const [expandedBatchId, setExpandedBatchId] = useState<string | null>(null);

  // Create Modal State
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [createMetal, setCreateMetal] = useState<Phase4Metal>('GOLD');
  const [availableLots, setAvailableLots] = useState<OldMetalLot[]>([]);
  const [selectedLotIds, setSelectedLotIds] = useState<string[]>([]);
  const [selectedSupplierId, setSelectedSupplierId] = useState<string>('');
  const [createNotes, setCreateNotes] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Receive Output Modal State (v1.38 CASH / METAL / BOTH)
  const [showReceiveModal, setShowReceiveModal] = useState(false);
  const [selectedBatch, setSelectedBatch] = useState<RefineryBatch | null>(null);
  const [settlementMode, setSettlementMode] = useState<RefinerySettlementMode>('METAL');
  const [outputWeightGrams, setOutputWeightGrams] = useState('');
  const [testedPurityPct, setTestedPurityPct] = useState('99.90');
  const [metalPartGrams, setMetalPartGrams] = useState('');
  const [metalPartPurityPct, setMetalPartPurityPct] = useState('99.90');
  const [ratePerGramRupees, setRatePerGramRupees] = useState('');
  const [paymentMode, setPaymentMode] = useState<RefineryPaymentMode>('CASH');
  const [selectedBankAccountId, setSelectedBankAccountId] = useState<string>('');

  // Cancel Modal State (FIX-P4-BATCHCANCEL-1)
  const [showCancelModal, setShowCancelModal] = useState(false);
  const [cancelReason, setCancelReason] = useState('');

  const loadData = useCallback(async () => {
    if (!activeFirmId) return;
    try {
      const [batchList, suppList, banks, allLots] = await Promise.all([
        refineryBatchService.listBatches(activeFirmId).catch(() => []),
        supplierService.listSuppliers(activeFirmId).catch(() => []),
        bankAccountService.listBankAccounts(activeFirmId, false).catch(() => []),
        oldMetalLotRepository.findByFirmId(activeFirmId).catch(() => [] as OldMetalLot[]),
      ]);
      setBatches(batchList || []);
      setRefinerySuppliers((suppList || []).filter((s) => s.type === 'REFINERY'));
      setBankAccounts(banks || []);

      const lotLookup = new Map<string, OldMetalLot>();
      for (const l of allLots || []) {
        lotLookup.set(l.id, l);
      }

      const lotsMap: Record<string, RefineryBatchSummary> = {};
      for (const b of batchList || []) {
        const bLots = await refineryBatchService.getBatchLots(b.id).catch(() => []);
        const items: RefineryBatchLotItem[] = (bLots || []).map((bl) => {
          const lot = lotLookup.get(bl.lotId);
          return {
            lotId: bl.lotId,
            inputNetWeightMg: bl.inputNetWeightMg ?? lot?.grossWeightMg ?? 0,
            inputFineMg: bl.inputFineMg ?? 0,
            outputFineMg: bl.outputFineMg ?? null,
            shareRatio: bl.shareRatio ?? 0,
            settled: bl.settled ?? 0,
            customerName: lot?.receivedFrom || 'Old Metal Lot',
            purityPercent: lot?.purityPercent ?? 0,
            metal: (lot?.metal || b.metal || 'GOLD') as Phase4Metal,
          };
        });
        lotsMap[b.id] = {
          count: items.length,
          totalInputFineMg: items.reduce((sum, item) => sum + item.inputFineMg, 0),
          lots: items,
        };
      }
      setBatchLotsMap(lotsMap);
    } catch (e) {
      console.warn('[RefineryBatchesScreen] Error loading data:', e);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [activeFirmId]);

  useFocusEffect(
    useCallback(() => {
      loadData();
    }, [loadData])
  );

  const onRefresh = () => {
    setRefreshing(true);
    loadData();
  };

  const supplierMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const supp of refinerySuppliers) {
      map.set(supp.id, supp.name);
    }
    return map;
  }, [refinerySuppliers]);

  // STEP 5 / D8 / D9: Use Phase 2 findAvailableForRefinery(firmId, metal)
  const loadEligibleForMetal = useCallback(
    async (metal: Phase4Metal) => {
      if (!activeFirmId) return;
      const lots = (await Promise.resolve(
        oldMetalLotRepository.findAvailableForRefinery(activeFirmId, metal)
      )) as OldMetalLot[];
      setAvailableLots(lots || []);
    },
    [activeFirmId]
  );

  const openCreateModal = async () => {
    if (!activeFirmId) return;
    try {
      try {
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      } catch {}
      setCreateMetal('GOLD');
      await loadEligibleForMetal('GOLD');
      setSelectedLotIds([]);
      setSelectedSupplierId(refinerySuppliers[0]?.id || '');
      setCreateNotes('');
      setShowCreateModal(true);
    } catch (e: unknown) {
      Alert.alert('Load Error', getUserFriendlyErrorMessage(e));
    }
  };

  const handleCreateMetalChange = async (metal: Phase4Metal) => {
    setCreateMetal(metal);
    setSelectedLotIds([]);
    try {
      await loadEligibleForMetal(metal);
    } catch (e: unknown) {
      Alert.alert('Load Error', getUserFriendlyErrorMessage(e));
    }
  };

  const toggleSelectLot = (id: string) => {
    try {
      Haptics.selectionAsync();
    } catch {}
    setSelectedLotIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const handleCreateBatch = async () => {
    if (!activeFirmId) return;
    if (!selectedSupplierId) {
      Alert.alert('Refinery Required', 'Please select a REFINERY supplier.');
      return;
    }
    if (selectedLotIds.length === 0) {
      Alert.alert('Selection Required', 'Please select at least one eligible lot.');
      return;
    }

    setIsSubmitting(true);
    try {
      try {
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
      } catch {}
      await refineryBatchService.createRefineryBatch(
        {
          supplierId: selectedSupplierId,
          metal: createMetal,
          lotIds: selectedLotIds,
          ...(createNotes.trim() ? { notes: createNotes.trim() } : {}),
        },
        activeFirmId
      );
      setShowCreateModal(false);
      Alert.alert('Refinery Batch Created', 'Selected lots have been grouped into a new batch.');
      loadData();
    } catch (e: unknown) {
      Alert.alert('Creation Failed', getUserFriendlyErrorMessage(e));
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDispatchBatch = async (batchId: string) => {
    if (!activeFirmId) return;
    Alert.alert(
      'Dispatch to Refinery',
      'Confirm physical dispatch of this batch to the refinery house?',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Confirm Dispatch',
          onPress: async () => {
            try {
              const sentDate = now().slice(0, 10);
              await refineryBatchService.sendRefineryBatch(batchId, sentDate, activeFirmId);
              Alert.alert('Dispatched', 'Batch marked as SENT to refinery.');
              loadData();
            } catch (e: unknown) {
              Alert.alert('Dispatch Failed', getUserFriendlyErrorMessage(e));
            }
          },
        },
      ]
    );
  };

  const settleAndCloseBatch = async (batchId: string): Promise<string[]> => {
    if (!activeFirmId) return [];
    const batchLots = await refineryBatchService.getBatchLots(batchId);
    const warnings: string[] = [];
    for (const bl of batchLots) {
      if (bl.settled !== 1) {
        const res = await refineryBatchService.settleRefineryBatchLot(
          batchId,
          bl.lotId,
          undefined,
          activeFirmId
        );
        if (res.varianceWarning && res.variancePct !== null) {
          warnings.push(`Lot ${bl.lotId.slice(0, 8)} variance: ${res.variancePct}%`);
        }
      }
    }
    await refineryBatchService.closeRefineryBatch(batchId, activeFirmId);
    return warnings;
  };

  const handleSettleReceivedBatch = async (batch: RefineryBatch) => {
    if (!activeFirmId) return;
    setIsSubmitting(true);
    try {
      const warnings = await settleAndCloseBatch(batch.id);
      Alert.alert(
        'Batch Closed',
        warnings.length > 0
          ? `Batch settled and closed with variance advisory:\n${warnings.join('\n')}`
          : 'All lots settled and refinery batch closed.'
      );
      loadData();
    } catch (e: unknown) {
      Alert.alert('Settlement Failed', getUserFriendlyErrorMessage(e));
    } finally {
      setIsSubmitting(false);
    }
  };

  const openReceiveModal = (batch: RefineryBatch) => {
    setSelectedBatch(batch);
    setSettlementMode('METAL');
    setOutputWeightGrams('');
    setTestedPurityPct('99.90');
    setMetalPartGrams('');
    setMetalPartPurityPct('99.90');
    setRatePerGramRupees('');
    setPaymentMode('CASH');
    setSelectedBankAccountId(bankAccounts[0]?.id || '');
    setShowReceiveModal(true);
  };

  const handleReceiveAndSettle = async () => {
    if (!activeFirmId || !selectedBatch) return;

    const parsedGrams = parseFloat(outputWeightGrams);
    const parsedPurity = parseFloat(testedPurityPct);

    if (Number.isNaN(parsedGrams) || parsedGrams <= 0) {
      Alert.alert('Invalid Weight', 'Enter a valid output net weight in grams.');
      return;
    }
    if (Number.isNaN(parsedPurity) || parsedPurity <= 0 || parsedPurity > 100) {
      Alert.alert('Invalid Purity', 'Tested purity must be greater than 0 and at most 100.');
      return;
    }

    // FIX-P4-MGINPUT-1 (v1.37): convert grams to whole milligrams at UI boundary
    const outputNetWeightMg = Math.round(parsedGrams * 1000);
    if (outputNetWeightMg <= 0) {
      Alert.alert('Invalid Weight', 'Output net weight must be at least 1 mg.');
      return;
    }

    let metalPart: { netWeightMg: number; purityPct: number } | undefined;
    if (settlementMode === 'BOTH') {
      const mGrams = parseFloat(metalPartGrams);
      const mPurity = parseFloat(metalPartPurityPct);
      if (Number.isNaN(mGrams) || mGrams <= 0 || Number.isNaN(mPurity) || mPurity <= 0 || mPurity > 100) {
        Alert.alert('Invalid Metal Part', 'Enter valid net weight and purity for the metal part.');
        return;
      }
      metalPart = { netWeightMg: Math.round(mGrams * 1000), purityPct: mPurity };
    }

    const rateVal = ratePerGramRupees.trim() ? parseFloat(ratePerGramRupees) : undefined;
    const ratePerGramPaise =
      rateVal !== undefined && !Number.isNaN(rateVal) && rateVal > 0
        ? Math.round(rateVal * 100)
        : undefined;

    if ((settlementMode === 'CASH' || settlementMode === 'BOTH') && !ratePerGramPaise) {
      Alert.alert('Rate Required', 'Enter a valid rate per gram for cash settlement.');
      return;
    }

    setIsSubmitting(true);
    try {
      try {
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      } catch {}
      const receivedDate = now().slice(0, 10);

      await refineryBatchService.receiveRefineryOutput(
        selectedBatch.id,
        {
          receivedDate,
          outputNetWeightMg,
          testedPurityPct: parsedPurity,
          settlementMode,
          ...(metalPart ? { metal: metalPart } : {}),
          ...(ratePerGramPaise !== undefined ? { ratePerGramPaise } : {}),
          ...(settlementMode !== 'METAL'
            ? {
                paymentMode,
                ...(paymentMode !== 'CASH' && selectedBankAccountId
                  ? { bankAccountId: selectedBankAccountId }
                  : {}),
              }
            : {}),
        },
        activeFirmId
      );

      const warnings = await settleAndCloseBatch(selectedBatch.id);

      setShowReceiveModal(false);
      Alert.alert(
        'Settlement Complete',
        warnings.length > 0
          ? `Refinery output recorded and batch closed.\nAdvisory:\n${warnings.join('\n')}`
          : `Refinery output recorded (${settlementMode}) and batch #${selectedBatch.id.slice(0, 8)} closed.`
      );
      loadData();
    } catch (e: unknown) {
      Alert.alert('Settlement Failed', getUserFriendlyErrorMessage(e));
    } finally {
      setIsSubmitting(false);
    }
  };

  const openCancelModal = (batch: RefineryBatch) => {
    setSelectedBatch(batch);
    setCancelReason('');
    setShowCancelModal(true);
  };

  const handleCancelBatch = async () => {
    if (!activeFirmId || !selectedBatch) return;
    if (!cancelReason.trim()) {
      Alert.alert('Reason Required', 'Please enter a reason to cancel this batch.');
      return;
    }

    setIsSubmitting(true);
    try {
      await refineryBatchService.cancelRefineryBatch(
        selectedBatch.id,
        cancelReason.trim(),
        activeFirmId
      );
      setShowCancelModal(false);
      Alert.alert('Batch Cancelled', 'All lots returned to RECEIVED status.');
      loadData();
    } catch (e: unknown) {
      Alert.alert('Cancel Failed', getUserFriendlyErrorMessage(e));
    } finally {
      setIsSubmitting(false);
    }
  };

  const filteredBatches = useMemo(() => {
    if (activeTab === 'IN_TRANSIT') {
      return batches.filter(
        (b) => b.status === 'CREATED' || b.status === 'SENT' || b.status === 'RECEIVED'
      );
    }
    if (activeTab === 'CLOSED') return batches.filter((b) => b.status === 'CLOSED');
    if (activeTab === 'CANCELLED') return batches.filter((b) => b.status === 'CANCELLED');
    return batches;
  }, [batches, activeTab]);

  const inTransitCount = batches.filter(
    (b) => b.status === 'CREATED' || b.status === 'SENT' || b.status === 'RECEIVED'
  ).length;
  const closedCount = batches.filter((b) => b.status === 'CLOSED').length;

  const totalInputFineSelected = useMemo(
    () =>
      availableLots
        .filter((l) => selectedLotIds.includes(l.id))
        .reduce((acc, curr) => acc + (curr.fineWeightMg ?? 0), 0),
    [availableLots, selectedLotIds]
  );

  return (
    <TwoToneWrapper
      title="Refinery Batches"
      showBack
      headerContent={
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 4 }}>
          <HeaderPill icon={<Clock size={12} color="#D97706" />} label={`${inTransitCount} Open`} />
          <HeaderPill
            icon={<CheckCircle2 size={12} color="#4ADE80" />}
            label={`${closedCount} Closed`}
            variant="success"
          />
        </View>
      }
    >
      <View style={s.container}>
        {/* TOP TAB CONTROLS + NEW BUTTON */}
        <View style={s.topBar}>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.tabGroup}>
            {(['ALL', 'IN_TRANSIT', 'CLOSED', 'CANCELLED'] as const).map((tab) => {
              const isSelected = activeTab === tab;
              return (
                <TouchableOpacity
                  key={tab}
                  onPress={() => {
                    try {
                      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                    } catch {}
                    setActiveTab(tab);
                  }}
                  style={[
                    s.tabBtn,
                    isSelected && {
                      backgroundColor: colors.vjAccent,
                      borderColor: colors.vjAccent,
                    },
                  ]}
                >
                  <Text
                    style={[
                      s.tabText,
                      { color: isSelected ? colors.vjBg : colors.vjText },
                    ]}
                  >
                    {tab === 'IN_TRANSIT'
                      ? `Open (${inTransitCount})`
                      : tab === 'CLOSED'
                        ? `Closed (${closedCount})`
                        : tab === 'CANCELLED'
                          ? 'Cancelled'
                          : 'All'}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </ScrollView>

          <TouchableOpacity
            testID="new-refinery-batch-btn"
            onPress={openCreateModal}
            style={[s.newBtn, { backgroundColor: colors.vjAccent, marginLeft: 8 }]}
          >
            <Plus size={16} color={colors.vjBg} />
            <Text style={[s.newBtnText, { color: colors.vjBg }]}>New Batch</Text>
          </TouchableOpacity>
        </View>

        {/* BATCHES LIST */}
        <ScrollView
          showsVerticalScrollIndicator={false}
          contentContainerStyle={{ paddingBottom: Math.max(insets.bottom + 24, 60) }}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={onRefresh}
              tintColor={colors.vjAccent}
              colors={[colors.vjAccent]}
            />
          }
        >
          {loading && batches.length === 0 ? (
            <View style={s.loadingBox}>
              <ActivityIndicator size="large" color={colors.vjAccent} />
              <Text style={[s.loadingText, { color: colors.vjText }]}>
                Loading refinery batches...
              </Text>
            </View>
          ) : filteredBatches.length === 0 ? (
            <View style={s.emptyBox}>
              <Factory size={40} color={colors.vjAccent} style={{ opacity: 0.4, marginBottom: 12 }} />
              <Text style={[s.emptyTitle, { color: colors.vjText }]}>No Refinery Batches</Text>
              <Text style={[s.emptySubtitle, { color: colors.vjText }]}>
                Create a batch to send raw or melted old metal lots for purity assay and settlement.
              </Text>
            </View>
          ) : (
            filteredBatches.map((batch) => {
              const isClosed = batch.status === 'CLOSED';
              const isSent = batch.status === 'SENT';
              const isCreated = batch.status === 'CREATED';
              const isReceived = batch.status === 'RECEIVED';
              const isCancelled = batch.status === 'CANCELLED';
              const supplierName = supplierMap.get(batch.supplierId) || 'Refinery House';
              const summary = batchLotsMap[batch.id];
              const effectiveInputFineMg = batch.totalInputFineMg ?? summary?.totalInputFineMg ?? 0;
              const isExpanded = expandedBatchId === batch.id;

              const statusColor = isClosed
                ? '#10B981'
                : isCancelled
                  ? '#9CA3AF'
                  : isSent || isReceived
                    ? '#D97706'
                    : '#3B82F6';

              return (
                <GlassCard
                  key={batch.id}
                  style={{
                    borderColor: `${statusColor}4D`,
                    padding: 16,
                    marginBottom: 12,
                  }}
                >
                  <View style={s.cardHeader}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                      <View
                        style={[
                          s.batchIconBox,
                          { backgroundColor: `${statusColor}1F`, borderColor: `${statusColor}4D` },
                        ]}
                      >
                        <Factory size={18} color={statusColor} />
                      </View>
                      <View>
                        <Text style={[s.batchTitle, { color: colors.vjText }]}>
                          {supplierName} ({batch.metal})
                        </Text>
                        <Text style={[s.batchDate, { color: colors.vjText }]}>
                          Batch #{batch.id.slice(0, 8).toUpperCase()} · {formatDate(batch.createdAt)}
                          {batch.settlementMode ? ` · ${batch.settlementMode}` : ''}
                        </Text>
                      </View>
                    </View>

                    <View
                      style={[
                        s.statusPill,
                        { backgroundColor: `${statusColor}1F`, borderColor: `${statusColor}4D` },
                      ]}
                    >
                      {isClosed ? (
                        <CheckCircle2 size={11} color="#10B981" />
                      ) : isCancelled ? (
                        <Ban size={11} color="#9CA3AF" />
                      ) : isSent ? (
                        <Send size={11} color="#D97706" />
                      ) : (
                        <Clock size={11} color={statusColor} />
                      )}
                      <Text style={[s.statusText, { color: statusColor }]}>{batch.status}</Text>
                    </View>
                  </View>

                  <View
                    style={[
                      s.cardBody,
                      { borderTopColor: isDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(0, 0, 0, 0.06)' },
                    ]}
                  >
                    <View style={s.metricsRow}>
                      <View style={s.metricCol}>
                        <Text style={[s.metricLabel, { color: colors.vjText }]}>Input Fine</Text>
                        <Text style={[s.metricVal, { color: colors.vjText }]}>
                          {formatWeightMg(effectiveInputFineMg)}
                        </Text>
                        <Text style={{ fontSize: 10, color: `${colors.vjText}80`, fontWeight: '600', marginTop: 2 }}>
                          {summary?.count ?? 0} Lots
                        </Text>
                      </View>

                      <View style={s.metricCol}>
                        <Text style={[s.metricLabel, { color: colors.vjText }]}>Output Fine</Text>
                        <Text style={[s.metricVal, { color: isClosed ? '#10B981' : colors.vjAccent }]}>
                          {batch.totalOutputFineMg !== null
                            ? formatWeightMg(batch.totalOutputFineMg)
                            : 'Awaiting'}
                        </Text>
                        <Text style={{ fontSize: 10, color: `${colors.vjText}80`, fontWeight: '600', marginTop: 2 }}>
                          {batch.testedPurityPct ? `Tested ${batch.testedPurityPct}%` : 'Pending Assay'}
                        </Text>
                      </View>

                      {isClosed ? (
                        <View style={s.metricCol}>
                          <Text style={[s.metricLabel, { color: colors.vjText }]}>Gain / Loss</Text>
                          <Text
                            style={[
                              s.metricVal,
                              { color: (batch.gainLossMg ?? 0) >= 0 ? '#10B981' : '#EF4444' },
                            ]}
                          >
                            {(batch.gainLossMg ?? 0) > 0 ? '+' : ''}
                            {formatWeightMg(batch.gainLossMg ?? 0)}
                          </Text>
                          <Text style={{ fontSize: 10, color: colors.vjAccent, fontWeight: '700', marginTop: 2 }}>
                            {batch.profitPaise !== null
                              ? `Profit: ${formatRupees(batch.profitPaise)}`
                              : batch.totalInputCostPaise === null
                                ? 'Cost not recorded'
                                : 'Weight only'}
                          </Text>
                        </View>
                      ) : (
                        <View style={s.metricCol}>
                          <Text style={[s.metricLabel, { color: colors.vjText }]}>Stage</Text>
                          <Text style={[s.metricVal, { color: statusColor }]}>
                            {isCreated
                              ? 'Ready to Send'
                              : isSent
                                ? 'At Refinery'
                                : isReceived
                                  ? 'Needs Settle'
                                  : 'Cancelled'}
                          </Text>
                        </View>
                      )}
                    </View>

                    {summary && summary.lots.length > 0 && (
                      <TouchableOpacity
                        onPress={() => setExpandedBatchId(isExpanded ? null : batch.id)}
                        style={[
                          s.expandLotsToggle,
                          { borderColor: `${colors.vjAccent}25`, backgroundColor: `${colors.vjAccent}06` },
                        ]}
                        activeOpacity={0.7}
                      >
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                          <Coins size={12} color={colors.vjAccent} />
                          <Text style={{ fontSize: 11, fontWeight: '700', color: colors.vjAccent }}>
                            {isExpanded ? 'Hide Lots' : `View Lots (${summary.count})`}
                          </Text>
                        </View>
                        {isExpanded ? (
                          <ChevronUp size={13} color={colors.vjAccent} />
                        ) : (
                          <ChevronDown size={13} color={colors.vjAccent} />
                        )}
                      </TouchableOpacity>
                    )}

                    {isExpanded && summary && (
                      <View
                        style={[
                          s.feedstockBox,
                          {
                            borderColor: `${colors.vjAccent}20`,
                            backgroundColor: isDark ? 'rgba(255,255,255,0.03)' : 'rgba(0,0,0,0.02)',
                          },
                        ]}
                      >
                        {summary.lots.map((item, idx) => (
                          <View
                            key={`${item.lotId}-${idx}`}
                            style={[
                              s.feedstockRow,
                              idx > 0 && { borderTopWidth: 1, borderTopColor: `${colors.vjAccent}10` },
                            ]}
                          >
                            <View style={{ flex: 1, paddingRight: 8 }}>
                              <Text style={[s.feedstockCustomer, { color: colors.vjText }]} numberOfLines={1}>
                                {item.customerName}
                              </Text>
                              <Text style={{ fontSize: 10.5, color: `${colors.vjText}80`, fontWeight: '600' }}>
                                {formatKaratBadge(item.purityPercent, item.metal)} ({item.purityPercent}%) · Share:{' '}
                                {(item.shareRatio * 100).toFixed(1)}%
                              </Text>
                            </View>
                            <Text style={[s.feedstockFine, { color: colors.vjAccent }]}>
                              {formatWeightMg(item.inputFineMg)} Fine
                            </Text>
                          </View>
                        ))}
                      </View>
                    )}

                    {!isClosed && !isCancelled && (
                      <View style={s.actionRow}>
                        {isCreated && (
                          <TouchableOpacity
                            onPress={() => openCancelModal(batch)}
                            style={[s.cancelBtn, { borderColor: 'rgba(239, 68, 68, 0.4)' }]}
                          >
                            <Ban size={13} color="#EF4444" />
                            <Text style={{ fontSize: 12, fontWeight: '800', color: '#EF4444' }}>
                              Cancel
                            </Text>
                          </TouchableOpacity>
                        )}

                        {isCreated && (
                          <TouchableOpacity
                            onPress={() => handleDispatchBatch(batch.id)}
                            style={[s.actionBtn, { backgroundColor: '#D97706' }]}
                          >
                            <Send size={13} color="#FFFFFF" />
                            <Text style={s.actionBtnText}>Mark Dispatched (SENT)</Text>
                          </TouchableOpacity>
                        )}

                        {isSent && (
                          <TouchableOpacity
                            testID={`receive-refinery-btn-${batch.id}`}
                            onPress={() => openReceiveModal(batch)}
                            style={[s.actionBtn, { backgroundColor: colors.vjAccent }]}
                          >
                            <Sparkles size={13} color={colors.vjBg} />
                            <Text style={[s.actionBtnText, { color: colors.vjBg }]}>
                              Receive Output & Settle
                            </Text>
                          </TouchableOpacity>
                        )}

                        {isReceived && (
                          <TouchableOpacity
                            onPress={() => handleSettleReceivedBatch(batch)}
                            disabled={isSubmitting}
                            style={[s.actionBtn, { backgroundColor: '#10B981' }]}
                          >
                            <CheckCircle2 size={13} color="#FFFFFF" />
                            <Text style={s.actionBtnText}>Settle & Close Batch</Text>
                          </TouchableOpacity>
                        )}
                      </View>
                    )}
                  </View>
                </GlassCard>
              );
            })
          )}
        </ScrollView>

        {/* MODAL: CREATE REFINERY BATCH */}
        <Modal
          visible={showCreateModal}
          animationType="slide"
          transparent
          onRequestClose={() => setShowCreateModal(false)}
        >
          <View style={s.modalOverlay}>
            <View style={[s.modalBox, { backgroundColor: isDark ? '#1C1418' : '#FFFFFF' }]}>
              <View style={s.modalHeader}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <Factory size={20} color="#D97706" />
                  <Text style={[s.modalTitle, { color: colors.vjText }]}>Create Refinery Batch</Text>
                </View>
                <TouchableOpacity onPress={() => setShowCreateModal(false)}>
                  <X size={20} color={colors.vjText} />
                </TouchableOpacity>
              </View>

              <Text style={[s.modalHint, { color: colors.vjText }]}>
                One batch carries one metal. Both raw old metal lots and MELT_OUTPUT lots are eligible.
              </Text>

              {/* Metal Selector */}
              <View style={{ flexDirection: 'row', gap: 8, marginTop: 10 }}>
                {(['GOLD', 'SILVER'] as const).map((m) => {
                  const active = createMetal === m;
                  return (
                    <TouchableOpacity
                      key={m}
                      onPress={() => handleCreateMetalChange(m)}
                      style={[
                        s.tabBtn,
                        { flex: 1, alignItems: 'center' },
                        active && { backgroundColor: colors.vjAccent, borderColor: colors.vjAccent },
                      ]}
                    >
                      <Text style={[s.tabText, { color: active ? colors.vjBg : colors.vjText }]}>
                        {m}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>

              {/* Refinery Vendor Selector (type === 'REFINERY' only) */}
              <View style={{ marginTop: 12 }}>
                <Text style={[s.inputLabel, { color: colors.vjText }]}>Refinery Vendor</Text>
                {refinerySuppliers.length === 0 ? (
                  <Text style={{ fontSize: 12, color: '#EF4444', marginVertical: 6 }}>
                    No REFINERY supplier configured. Add one in Suppliers first.
                  </Text>
                ) : (
                  <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginVertical: 4 }}>
                    {refinerySuppliers.map((supp) => {
                      const isSelected = selectedSupplierId === supp.id;
                      return (
                        <TouchableOpacity
                          key={supp.id}
                          onPress={() => setSelectedSupplierId(supp.id)}
                          style={[
                            s.suppChip,
                            {
                              backgroundColor: isSelected
                                ? colors.vjAccent
                                : isDark
                                  ? 'rgba(255,255,255,0.06)'
                                  : 'rgba(0,0,0,0.05)',
                              borderColor: isSelected
                                ? colors.vjAccent
                                : isDark
                                  ? 'rgba(255,255,255,0.1)'
                                  : 'rgba(0,0,0,0.1)',
                            },
                          ]}
                        >
                          <Text style={[s.suppChipText, { color: isSelected ? colors.vjBg : colors.vjText }]}>
                            {supp.name}
                          </Text>
                        </TouchableOpacity>
                      );
                    })}
                  </ScrollView>
                )}
              </View>

              {/* Eligible Lots Selector */}
              <Text style={[s.inputLabel, { color: colors.vjText, marginTop: 10 }]}>
                Select {createMetal} Lots
              </Text>
              {availableLots.length === 0 ? (
                <View style={{ padding: 18, alignItems: 'center' }}>
                  <Text style={{ color: colors.vjText, opacity: 0.6 }}>
                    No eligible {createMetal} lots available for refinery.
                  </Text>
                </View>
              ) : (
                <ScrollView style={{ maxHeight: 190, marginVertical: 6 }}>
                  {availableLots.map((lot) => {
                    const isSelected = selectedLotIds.includes(lot.id);
                    return (
                      <TouchableOpacity
                        key={lot.id}
                        onPress={() => toggleSelectLot(lot.id)}
                        style={[
                          s.lotPickRow,
                          {
                            backgroundColor: isSelected
                              ? isDark
                                ? 'rgba(212, 175, 55, 0.15)'
                                : 'rgba(217, 119, 6, 0.08)'
                              : 'transparent',
                            borderColor: isSelected
                              ? colors.vjAccent
                              : isDark
                                ? 'rgba(255,255,255,0.08)'
                                : 'rgba(0,0,0,0.08)',
                          },
                        ]}
                      >
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1, paddingRight: 8 }}>
                          {isSelected ? (
                            <CheckSquare size={18} color={colors.vjAccent} />
                          ) : (
                            <Square size={18} color={colors.vjText} style={{ opacity: 0.4 }} />
                          )}
                          <JewelryMonogramEmblem metal={lot.metal} size={28} />
                          <View style={{ flex: 1 }}>
                            <Text style={[s.lotCustomerText, { color: colors.vjText }]} numberOfLines={1}>
                              {lot.receivedFrom}
                            </Text>
                            <Text style={[s.lotPurityText, { color: colors.vjText }]}>
                              {formatKaratBadge(lot.purityPercent, lot.metal)} ({lot.purityPercent}%) · Net:{' '}
                              {formatWeightMg(lot.grossWeightMg)}
                            </Text>
                          </View>
                        </View>
                        <Text style={[s.lotFineText, { color: colors.vjAccent }]}>
                          Fine: {formatWeightMg(lot.fineWeightMg)}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </ScrollView>
              )}

              <View
                style={[
                  s.summaryBar,
                  { backgroundColor: isDark ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.04)' },
                ]}
              >
                <Text style={[s.summaryLabel, { color: colors.vjText }]}>
                  Selected: {selectedLotIds.length} Lots
                </Text>
                <Text style={[s.summaryValue, { color: colors.vjAccent }]}>
                  Input Fine: {formatWeightMg(totalInputFineSelected)}
                </Text>
              </View>

              <TouchableOpacity
                onPress={handleCreateBatch}
                disabled={isSubmitting || selectedLotIds.length === 0 || !selectedSupplierId}
                style={[
                  s.submitBtn,
                  {
                    backgroundColor: colors.vjAccent,
                    opacity: isSubmitting || selectedLotIds.length === 0 || !selectedSupplierId ? 0.5 : 1,
                  },
                ]}
              >
                {isSubmitting ? (
                  <ActivityIndicator size="small" color={colors.vjBg} />
                ) : (
                  <Text style={[s.submitBtnText, { color: colors.vjBg }]}>Create Batch</Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </Modal>

        {/* MODAL: RECEIVE OUTPUT (CASH / METAL / BOTH — D21) */}
        <Modal
          visible={showReceiveModal}
          animationType="slide"
          transparent
          onRequestClose={() => setShowReceiveModal(false)}
        >
          <KeyboardAvoidingView
            behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
            style={s.modalOverlay}
          >
            <View style={[s.modalBox, { backgroundColor: isDark ? '#1C1418' : '#FFFFFF', maxHeight: '88%' }]}>
              <View style={s.modalHeader}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <Sparkles size={20} color="#10B981" />
                  <Text style={[s.modalTitle, { color: colors.vjText }]}>Receive Refinery Output</Text>
                </View>
                <TouchableOpacity onPress={() => setShowReceiveModal(false)}>
                  <X size={20} color={colors.vjText} />
                </TouchableOpacity>
              </View>

              <ScrollView showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
                <Text style={[s.modalHint, { color: colors.vjText }]}>
                  Record the refinery tested net weight & purity. Refined metal enters Fine Stock; cash settles immediately.
                </Text>

                {/* Settlement Mode */}
                <View style={{ flexDirection: 'row', gap: 6, marginTop: 12 }}>
                  {(['METAL', 'CASH', 'BOTH'] as const).map((mode) => {
                    const active = settlementMode === mode;
                    return (
                      <TouchableOpacity
                        key={mode}
                        onPress={() => setSettlementMode(mode)}
                        style={[
                          s.tabBtn,
                          { flex: 1, alignItems: 'center' },
                          active && { backgroundColor: colors.vjAccent, borderColor: colors.vjAccent },
                        ]}
                      >
                        <Text style={[s.tabText, { color: active ? colors.vjBg : colors.vjText }]}>
                          {mode}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>

                <View style={{ marginVertical: 12, gap: 10 }}>
                  <View>
                    <Text style={[s.inputLabel, { color: colors.vjText }]}>
                      Total Output Net Weight (Grams)
                    </Text>
                    <TextInput
                      value={outputWeightGrams}
                      onChangeText={setOutputWeightGrams}
                      placeholder="e.g. 99.500"
                      placeholderTextColor="rgba(150, 150, 150, 0.6)"
                      keyboardType="decimal-pad"
                      style={[
                        s.textInput,
                        {
                          color: colors.vjText,
                          borderColor: isDark ? 'rgba(255,255,255,0.15)' : 'rgba(0,0,0,0.15)',
                        },
                      ]}
                    />
                  </View>

                  <View>
                    <Text style={[s.inputLabel, { color: colors.vjText }]}>
                      Tested Purity (%)
                    </Text>
                    <TextInput
                      value={testedPurityPct}
                      onChangeText={setTestedPurityPct}
                      placeholder="e.g. 99.90"
                      placeholderTextColor="rgba(150, 150, 150, 0.6)"
                      keyboardType="decimal-pad"
                      style={[
                        s.textInput,
                        {
                          color: colors.vjText,
                          borderColor: isDark ? 'rgba(255,255,255,0.15)' : 'rgba(0,0,0,0.15)',
                        },
                      ]}
                    />
                  </View>

                  {settlementMode === 'BOTH' && (
                    <>
                      <View>
                        <Text style={[s.inputLabel, { color: colors.vjText }]}>
                          Metal Taken Net Weight (Grams)
                        </Text>
                        <TextInput
                          value={metalPartGrams}
                          onChangeText={setMetalPartGrams}
                          placeholder="e.g. 50.000"
                          placeholderTextColor="rgba(150, 150, 150, 0.6)"
                          keyboardType="decimal-pad"
                          style={[
                            s.textInput,
                            {
                              color: colors.vjText,
                              borderColor: isDark ? 'rgba(255,255,255,0.15)' : 'rgba(0,0,0,0.15)',
                            },
                          ]}
                        />
                      </View>
                      <View>
                        <Text style={[s.inputLabel, { color: colors.vjText }]}>
                          Metal Taken Purity (%)
                        </Text>
                        <TextInput
                          value={metalPartPurityPct}
                          onChangeText={setMetalPartPurityPct}
                          placeholder="e.g. 99.90"
                          placeholderTextColor="rgba(150, 150, 150, 0.6)"
                          keyboardType="decimal-pad"
                          style={[
                            s.textInput,
                            {
                              color: colors.vjText,
                              borderColor: isDark ? 'rgba(255,255,255,0.15)' : 'rgba(0,0,0,0.15)',
                            },
                          ]}
                        />
                      </View>
                    </>
                  )}

                  <View>
                    <Text style={[s.inputLabel, { color: colors.vjText }]}>
                      Rate per Gram ({getCurrencySymbol()}/g)
                      {settlementMode === 'METAL' ? ' (Optional for valuation)' : ' *'}
                    </Text>
                    <TextInput
                      value={ratePerGramRupees}
                      onChangeText={setRatePerGramRupees}
                      placeholder="e.g. 7500"
                      placeholderTextColor="rgba(150, 150, 150, 0.6)"
                      keyboardType="decimal-pad"
                      style={[
                        s.textInput,
                        {
                          color: colors.vjText,
                          borderColor: isDark ? 'rgba(255,255,255,0.15)' : 'rgba(0,0,0,0.15)',
                        },
                      ]}
                    />
                  </View>

                  {settlementMode !== 'METAL' && (
                    <>
                      <View>
                        <Text style={[s.inputLabel, { color: colors.vjText }]}>Payment Mode</Text>
                        <View style={{ flexDirection: 'row', gap: 6 }}>
                          {(['CASH', 'BANK', 'UPI'] as const).map((pm) => {
                            const active = paymentMode === pm;
                            return (
                              <TouchableOpacity
                                key={pm}
                                onPress={() => setPaymentMode(pm)}
                                style={[
                                  s.tabBtn,
                                  { flex: 1, alignItems: 'center' },
                                  active && {
                                    backgroundColor: colors.vjAccent,
                                    borderColor: colors.vjAccent,
                                  },
                                ]}
                              >
                                <Text
                                  style={[
                                    s.tabText,
                                    { color: active ? colors.vjBg : colors.vjText },
                                  ]}
                                >
                                  {pm}
                                </Text>
                              </TouchableOpacity>
                            );
                          })}
                        </View>
                      </View>

                      {paymentMode !== 'CASH' && (
                        <View>
                          <Text style={[s.inputLabel, { color: colors.vjText }]}>
                            Receiving Bank Account
                          </Text>
                          <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                            {bankAccounts.map((acc) => {
                              const active = selectedBankAccountId === acc.id;
                              return (
                                <TouchableOpacity
                                  key={acc.id}
                                  onPress={() => setSelectedBankAccountId(acc.id)}
                                  style={[
                                    s.suppChip,
                                    {
                                      backgroundColor: active
                                        ? colors.vjAccent
                                        : isDark
                                          ? 'rgba(255,255,255,0.06)'
                                          : 'rgba(0,0,0,0.05)',
                                      borderColor: active
                                        ? colors.vjAccent
                                        : isDark
                                          ? 'rgba(255,255,255,0.1)'
                                          : 'rgba(0,0,0,0.1)',
                                    },
                                  ]}
                                >
                                  <Text
                                    style={[
                                      s.suppChipText,
                                      { color: active ? colors.vjBg : colors.vjText },
                                    ]}
                                  >
                                    {acc.bankName}
                                  </Text>
                                </TouchableOpacity>
                              );
                            })}
                          </ScrollView>
                        </View>
                      )}
                    </>
                  )}
                </View>

                <TouchableOpacity
                  onPress={handleReceiveAndSettle}
                  disabled={isSubmitting}
                  style={[
                    s.submitBtn,
                    { backgroundColor: colors.vjAccent, opacity: isSubmitting ? 0.6 : 1 },
                  ]}
                >
                  {isSubmitting ? (
                    <ActivityIndicator size="small" color={colors.vjBg} />
                  ) : (
                    <Text style={[s.submitBtnText, { color: colors.vjBg }]}>
                      Receive, Settle & Close
                    </Text>
                  )}
                </TouchableOpacity>
              </ScrollView>
            </View>
          </KeyboardAvoidingView>
        </Modal>

        {/* MODAL: CANCEL REFINERY BATCH (FIX-P4-BATCHCANCEL-1) */}
        <Modal
          visible={showCancelModal}
          animationType="fade"
          transparent
          onRequestClose={() => setShowCancelModal(false)}
        >
          <KeyboardAvoidingView
            behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
            style={s.modalOverlay}
          >
            <View style={[s.modalBox, { backgroundColor: isDark ? '#1C1418' : '#FFFFFF' }]}>
              <View style={s.modalHeader}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <Ban size={20} color="#EF4444" />
                  <Text style={[s.modalTitle, { color: colors.vjText }]}>
                    Cancel Refinery Batch
                  </Text>
                </View>
                <TouchableOpacity onPress={() => setShowCancelModal(false)}>
                  <X size={20} color={colors.vjText} />
                </TouchableOpacity>
              </View>

              <Text style={[s.modalHint, { color: colors.vjText }]}>
                Cancelling a CREATED batch returns all lots to RECEIVED status. Enter a reason for the audit log.
              </Text>

              <View style={{ marginVertical: 14 }}>
                <Text style={[s.inputLabel, { color: colors.vjText }]}>Cancellation Reason</Text>
                <TextInput
                  value={cancelReason}
                  onChangeText={setCancelReason}
                  placeholder="e.g. Wrong refinery selected"
                  placeholderTextColor="rgba(150, 150, 150, 0.6)"
                  style={[
                    s.textInput,
                    {
                      color: colors.vjText,
                      borderColor: isDark ? 'rgba(255,255,255,0.15)' : 'rgba(0,0,0,0.15)',
                    },
                  ]}
                />
              </View>

              <TouchableOpacity
                onPress={handleCancelBatch}
                disabled={isSubmitting}
                style={[
                  s.submitBtn,
                  { backgroundColor: '#EF4444', opacity: isSubmitting ? 0.6 : 1 },
                ]}
              >
                {isSubmitting ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <Text style={[s.submitBtnText, { color: '#FFFFFF' }]}>Confirm Cancel</Text>
                )}
              </TouchableOpacity>
            </View>
          </KeyboardAvoidingView>
        </Modal>
      </View>
    </TwoToneWrapper>
  );
}

const s = StyleSheet.create({
  container: { flex: 1, paddingTop: 8 },
  topBar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 16,
  },
  tabGroup: { flexDirection: 'row', gap: 6 },
  tabBtn: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: 'rgba(212, 175, 55, 0.25)',
  },
  tabText: { fontSize: 12, fontWeight: '700' },
  newBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 10,
  },
  newBtnText: { fontSize: 12, fontWeight: '900' },
  loadingBox: { paddingVertical: 40, alignItems: 'center' },
  loadingText: { marginTop: 8, fontSize: 12, fontWeight: '600', opacity: 0.6 },
  emptyBox: { paddingVertical: 48, alignItems: 'center' },
  emptyTitle: { fontSize: 16, fontWeight: '900', marginBottom: 4 },
  emptySubtitle: {
    fontSize: 12,
    fontWeight: '600',
    opacity: 0.6,
    textAlign: 'center',
    maxWidth: 260,
  },
  cardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  batchIconBox: {
    width: 36,
    height: 36,
    borderRadius: 10,
    borderWidth: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  batchTitle: { fontSize: 14, fontWeight: '900' },
  batchDate: { fontSize: 11, fontWeight: '600', opacity: 0.6, marginTop: 1 },
  statusPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    borderWidth: 1,
  },
  statusText: { fontSize: 10, fontWeight: '900' },
  cardBody: { borderTopWidth: 1, paddingTop: 10 },
  metricsRow: { flexDirection: 'row', justifyContent: 'space-between' },
  metricCol: { flex: 1 },
  metricLabel: { fontSize: 10.5, fontWeight: '700', opacity: 0.6, marginBottom: 2 },
  metricVal: { fontSize: 13, fontWeight: '900' },
  actionRow: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    alignItems: 'center',
    gap: 8,
    marginTop: 12,
  },
  cancelBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 8,
    borderWidth: 1,
  },
  actionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 8,
  },
  actionBtnText: { fontSize: 12, fontWeight: '900', color: '#FFFFFF' },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.65)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  modalBox: {
    width: '100%',
    maxWidth: 500,
    borderRadius: 20,
    padding: 20,
    borderWidth: 1,
    borderColor: 'rgba(212, 175, 55, 0.35)',
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  modalTitle: { fontSize: 16, fontWeight: '900' },
  modalHint: { fontSize: 11.5, fontWeight: '600', opacity: 0.65, lineHeight: 16 },
  suppChip: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 8,
    borderWidth: 1,
    marginRight: 8,
  },
  suppChipText: { fontSize: 12, fontWeight: '800' },
  lotPickRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: 10,
    borderRadius: 10,
    borderWidth: 1,
    marginBottom: 6,
  },
  lotCustomerText: { fontSize: 13, fontWeight: '800' },
  lotPurityText: { fontSize: 11, fontWeight: '600', opacity: 0.6, marginTop: 1 },
  lotFineText: { fontSize: 12, fontWeight: '900' },
  summaryBar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: 12,
    borderRadius: 10,
    marginTop: 6,
    marginBottom: 14,
  },
  summaryLabel: { fontSize: 12, fontWeight: '700', opacity: 0.7 },
  summaryValue: { fontSize: 13, fontWeight: '900' },
  inputLabel: { fontSize: 12, fontWeight: '700', opacity: 0.8, marginBottom: 4 },
  textInput: {
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
    fontSize: 14,
    fontWeight: '700',
  },
  submitBtn: {
    paddingVertical: 12,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 4,
  },
  submitBtnText: { fontSize: 14, fontWeight: '900' },
  expandLotsToggle: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 8,
    borderWidth: 1,
    marginTop: 10,
  },
  feedstockBox: { borderRadius: 10, borderWidth: 1, padding: 10, marginTop: 8 },
  feedstockRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 6,
  },
  feedstockCustomer: { fontSize: 12, fontWeight: '800' },
  feedstockFine: { fontSize: 11.5, fontWeight: '800' },
});
