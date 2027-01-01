// app/vault/melt.tsx — Phase 4 v1.38: Melt Batches Operation Screen
// Unassayed melt consolidation (D20): weighted as-bought purity & pooled cost carry to refinery.
// Whole-mg conversion at UI boundary (FIX-P4-MGINPUT-1) + batch cancellation (FIX-P4-BATCHCANCEL-1).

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
import { meltBatchService } from '@/services/phase4/meltBatchService';
import { oldMetalLotRepository } from '@/repositories/phase2/oldMetalLotRepository';
import { formatWeightMg, formatKaratBadge } from '@/utils/calculations';
import { JewelryMonogramEmblem } from '@/utils/jewelryIcons';
import { formatDate } from '@/utils/formatDate';
import { now } from '@/utils/now';
import type { MeltBatch, Phase4Metal } from '@/types/phase4/phase4.types';
import type { OldMetalLot } from '@/types/phase2/phase2.types';
import {
  Flame,
  Plus,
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

interface BatchInputLotItem {
  lotId: string;
  inputNetWeightMg: number;
  inputFineMg: number;
  customerName: string;
  purityPercent: number;
  metal: Phase4Metal;
}

interface BatchInputSummary {
  count: number;
  totalInputNetMg: number;
  totalInputFineMg: number;
  lots: BatchInputLotItem[];
}

export default function MeltBatchesScreen() {
  const insets = useSafeAreaInsets();
  const { activeFirmId } = useFirmStore();
  const activeTheme = appSettingsStore((s: any) => s.theme);
  const colors = getThemeColors(activeTheme);
  const isDark = activeTheme === 'dark';

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [batches, setBatches] = useState<MeltBatch[]>([]);
  const [activeTab, setActiveTab] = useState<'ALL' | 'ACTIVE' | 'CLOSED' | 'CANCELLED'>('ALL');
  const [batchInputsMap, setBatchInputsMap] = useState<Record<string, BatchInputSummary>>({});
  const [expandedBatchId, setExpandedBatchId] = useState<string | null>(null);

  // Create Modal State
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [createMetal, setCreateMetal] = useState<Phase4Metal>('GOLD');
  const [allRawLots, setAllRawLots] = useState<OldMetalLot[]>([]);
  const [selectedLotIds, setSelectedLotIds] = useState<string[]>([]);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Close Modal State (D20: net weight only — NO purity input)
  const [showCloseModal, setShowCloseModal] = useState(false);
  const [selectedBatch, setSelectedBatch] = useState<MeltBatch | null>(null);
  const [outputWeightGrams, setOutputWeightGrams] = useState('');

  // Cancel Modal State (FIX-P4-BATCHCANCEL-1)
  const [showCancelModal, setShowCancelModal] = useState(false);
  const [cancelReason, setCancelReason] = useState('');

  const loadBatches = useCallback(async () => {
    if (!activeFirmId) return;
    try {
      const [batchData, allLots] = await Promise.all([
        meltBatchService.listBatches(activeFirmId),
        oldMetalLotRepository.findByFirmId(activeFirmId).catch(() => [] as OldMetalLot[]),
      ]);
      setBatches(batchData || []);

      const lotLookup = new Map<string, OldMetalLot>();
      for (const l of allLots || []) {
        lotLookup.set(l.id, l);
      }

      const inputsMap: Record<string, BatchInputSummary> = {};
      for (const b of batchData || []) {
        const inputs = await meltBatchService.getBatchInputs(b.id).catch(() => []);
        const items: BatchInputLotItem[] = (inputs || []).map((inp) => {
          const lot = lotLookup.get(inp.lotId);
          return {
            lotId: inp.lotId,
            inputNetWeightMg: inp.inputNetWeightMg ?? lot?.grossWeightMg ?? 0,
            inputFineMg: inp.inputFineMg ?? 0,
            customerName: lot?.receivedFrom || 'Old Metal Lot',
            purityPercent: lot?.purityPercent ?? 0,
            metal: (lot?.metal || b.metal || 'GOLD') as Phase4Metal,
          };
        });
        inputsMap[b.id] = {
          count: items.length,
          totalInputNetMg: items.reduce((sum, item) => sum + item.inputNetWeightMg, 0),
          totalInputFineMg: items.reduce((sum, item) => sum + item.inputFineMg, 0),
          lots: items,
        };
      }
      setBatchInputsMap(inputsMap);
    } catch (e) {
      console.warn('[MeltBatchesScreen] Error loading batches:', e);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [activeFirmId]);

  useFocusEffect(
    useCallback(() => {
      loadBatches();
    }, [loadBatches])
  );

  const onRefresh = () => {
    setRefreshing(true);
    loadBatches();
  };

  const openCreateModal = async () => {
    if (!activeFirmId) return;
    try {
      try {
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      } catch {}
      const firmLots = (await Promise.resolve(
        oldMetalLotRepository.findByFirmId(activeFirmId)
      )) as OldMetalLot[];
      const eligibleRaw = (firmLots || []).filter(
        (l) =>
          l.status === 'RECEIVED' &&
          l.metalSource !== 'MELT_OUTPUT' &&
          l.metalSource !== 'REFINERY_OUTPUT'
      );
      setAllRawLots(eligibleRaw);
      setCreateMetal('GOLD');
      setSelectedLotIds([]);
      setShowCreateModal(true);
    } catch (e: unknown) {
      Alert.alert('Load Error', getUserFriendlyErrorMessage(e));
    }
  };

  const availableLots = useMemo(
    () => allRawLots.filter((l) => l.metal === createMetal),
    [allRawLots, createMetal]
  );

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
    if (selectedLotIds.length === 0) {
      Alert.alert('Selection Required', 'Please select at least one raw old metal lot to melt.');
      return;
    }

    setIsSubmitting(true);
    try {
      try {
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
      } catch {}
      const meltDate = now().slice(0, 10);
      await meltBatchService.createMeltBatch({ lotIds: selectedLotIds, meltDate }, activeFirmId);
      setShowCreateModal(false);
      Alert.alert('Melt Batch Created', 'Selected lots have been grouped into a new melt batch.');
      loadBatches();
    } catch (e: unknown) {
      Alert.alert('Creation Failed', getUserFriendlyErrorMessage(e));
    } finally {
      setIsSubmitting(false);
    }
  };

  const openCloseModal = (batch: MeltBatch) => {
    setSelectedBatch(batch);
    setOutputWeightGrams('');
    setShowCloseModal(true);
  };

  const handleCloseBatch = async () => {
    if (!activeFirmId || !selectedBatch) return;

    const parsedGrams = parseFloat(outputWeightGrams);
    if (Number.isNaN(parsedGrams) || parsedGrams <= 0) {
      Alert.alert('Invalid Weight', 'Please enter a valid output net weight in grams.');
      return;
    }

    // FIX-P4-MGINPUT-1 (v1.37): convert grams to whole milligrams before calling service
    const outputNetWeightMg = Math.round(parsedGrams * 1000);
    if (outputNetWeightMg <= 0) {
      Alert.alert('Invalid Weight', 'Output net weight must be at least 1 mg.');
      return;
    }

    setIsSubmitting(true);
    try {
      try {
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      } catch {}
      const closedDate = now().slice(0, 10);
      await meltBatchService.closeMeltBatch(
        selectedBatch.id,
        outputNetWeightMg,
        closedDate,
        activeFirmId
      );
      setShowCloseModal(false);
      Alert.alert(
        'Melt Completed',
        `Melted lot stored (${formatWeightMg(outputNetWeightMg)} net). Weighted as-bought purity and pooled cost carried forward for refinery assay.`
      );
      loadBatches();
    } catch (e: unknown) {
      Alert.alert('Close Failed', getUserFriendlyErrorMessage(e));
    } finally {
      setIsSubmitting(false);
    }
  };

  const openCancelModal = (batch: MeltBatch) => {
    setSelectedBatch(batch);
    setCancelReason('');
    setShowCancelModal(true);
  };

  const handleCancelBatch = async () => {
    if (!activeFirmId || !selectedBatch) return;
    if (!cancelReason.trim()) {
      Alert.alert('Reason Required', 'Please enter a reason to cancel this melt batch.');
      return;
    }

    setIsSubmitting(true);
    try {
      await meltBatchService.cancelMeltBatch(selectedBatch.id, cancelReason.trim(), activeFirmId);
      setShowCancelModal(false);
      Alert.alert('Melt Cancelled', 'All input lots have been returned to RECEIVED status.');
      loadBatches();
    } catch (e: unknown) {
      Alert.alert('Cancel Failed', getUserFriendlyErrorMessage(e));
    } finally {
      setIsSubmitting(false);
    }
  };

  const filteredBatches = useMemo(() => {
    if (activeTab === 'ACTIVE') return batches.filter((b) => b.status === 'CREATED');
    if (activeTab === 'CLOSED') return batches.filter((b) => b.status === 'CLOSED');
    if (activeTab === 'CANCELLED') return batches.filter((b) => b.status === 'CANCELLED');
    return batches;
  }, [batches, activeTab]);

  const activeCount = batches.filter((b) => b.status === 'CREATED').length;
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
      title="Melt Batches"
      showBack
      headerContent={
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 4 }}>
          <HeaderPill icon={<Flame size={12} color="#EA580C" />} label={`${activeCount} Active`} />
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
            {(['ALL', 'ACTIVE', 'CLOSED', 'CANCELLED'] as const).map((tab) => {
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
                    {tab === 'ACTIVE'
                      ? `Active (${activeCount})`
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
            testID="start-melt-run-btn"
            onPress={openCreateModal}
            style={[s.newBtn, { backgroundColor: colors.vjAccent, marginLeft: 8 }]}
          >
            <Plus size={16} color={colors.vjBg} />
            <Text style={[s.newBtnText, { color: colors.vjBg }]}>New Melt</Text>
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
              <Text style={[s.loadingText, { color: colors.vjText }]}>Loading melt batches...</Text>
            </View>
          ) : filteredBatches.length === 0 ? (
            <View style={s.emptyBox}>
              <Flame size={40} color={colors.vjAccent} style={{ opacity: 0.4, marginBottom: 12 }} />
              <Text style={[s.emptyTitle, { color: colors.vjText }]}>No Melt Batches Found</Text>
              <Text style={[s.emptySubtitle, { color: colors.vjText }]}>
                {activeTab === 'ACTIVE'
                  ? 'There are currently no active melt runs.'
                  : 'Start a new melt run to consolidate raw old metal lots before refining.'}
              </Text>
            </View>
          ) : (
            filteredBatches.map((batch) => {
              const isClosed = batch.status === 'CLOSED';
              const isCancelled = batch.status === 'CANCELLED';
              const inputSummary = batchInputsMap[batch.id];
              const isExpanded = expandedBatchId === batch.id;
              const accentColor = isClosed ? '#10B981' : isCancelled ? '#9CA3AF' : '#EA580C';

              return (
                <GlassCard
                  key={batch.id}
                  style={{
                    borderColor: isClosed
                      ? 'rgba(16, 185, 129, 0.28)'
                      : isCancelled
                        ? 'rgba(156, 163, 175, 0.28)'
                        : 'rgba(234, 88, 12, 0.35)',
                    padding: 16,
                    marginBottom: 12,
                  }}
                >
                  <View style={s.cardHeader}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                      <View
                        style={[
                          s.batchIconBox,
                          {
                            backgroundColor: `${accentColor}1F`,
                            borderColor: `${accentColor}4D`,
                          },
                        ]}
                      >
                        <Flame size={18} color={accentColor} />
                      </View>
                      <View>
                        <Text style={[s.batchTitle, { color: colors.vjText }]}>
                          {batch.metal} Melt #{batch.id.slice(0, 8).toUpperCase()}
                        </Text>
                        <Text style={[s.batchDate, { color: colors.vjText }]}>
                          Melt Date: {formatDate(batch.meltDate || batch.createdAt)}
                        </Text>
                      </View>
                    </View>

                    <View
                      style={[
                        s.statusPill,
                        {
                          backgroundColor: `${accentColor}1F`,
                          borderColor: `${accentColor}4D`,
                        },
                      ]}
                    >
                      {isClosed ? (
                        <CheckCircle2 size={11} color="#10B981" />
                      ) : isCancelled ? (
                        <Ban size={11} color="#9CA3AF" />
                      ) : (
                        <Clock size={11} color="#EA580C" />
                      )}
                      <Text style={[s.statusText, { color: accentColor }]}>{batch.status}</Text>
                    </View>
                  </View>

                  {/* Body stats */}
                  <View
                    style={[
                      s.cardBody,
                      { borderTopColor: isDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(0, 0, 0, 0.06)' },
                    ]}
                  >
                    {isClosed ? (
                      <View>
                        <View style={s.metricsRow}>
                          <View style={s.metricCol}>
                            <Text style={[s.metricLabel, { color: colors.vjText }]}>Input Net / Fine</Text>
                            <Text style={[s.metricVal, { color: colors.vjText }]}>
                              {formatWeightMg(batch.totalInputNetWeightMg)}
                            </Text>
                            <Text style={{ fontSize: 10, color: `${colors.vjText}80`, fontWeight: '600', marginTop: 2 }}>
                              Fine: {formatWeightMg(batch.totalInputFineMg)}
                            </Text>
                          </View>
                          <View style={s.metricCol}>
                            <Text style={[s.metricLabel, { color: colors.vjText }]}>Output Net</Text>
                            <Text style={[s.metricVal, { color: colors.vjText }]}>
                              {formatWeightMg(batch.outputGrossWeightMg ?? 0)}
                            </Text>
                            <Text style={{ fontSize: 10, color: colors.vjAccent, fontWeight: '700', marginTop: 2 }}>
                              {batch.outputPurityPct ? `${batch.outputPurityPct}% (As-Bought)` : '—'}
                            </Text>
                          </View>
                          <View style={s.metricCol}>
                            <Text style={[s.metricLabel, { color: colors.vjText }]}>Net Loss / Gain</Text>
                            <Text
                              style={[
                                s.metricVal,
                                { color: (batch.meltLossNetMg ?? 0) <= 0 ? '#10B981' : '#EF4444' },
                              ]}
                            >
                              {(batch.meltLossNetMg ?? 0) < 0 ? '+' : (batch.meltLossNetMg ?? 0) > 0 ? '-' : ''}
                              {formatWeightMg(Math.abs(batch.meltLossNetMg ?? 0))}
                            </Text>
                            <Text style={{ fontSize: 10, color: '#10B981', fontWeight: '700', marginTop: 2 }}>
                              Fine: {formatWeightMg(batch.outputFineWeightMg ?? 0)}
                            </Text>
                          </View>
                        </View>

                        {inputSummary && inputSummary.lots.length > 0 && (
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
                                {isExpanded ? 'Hide Input Lots' : `View Input Lots (${inputSummary.count})`}
                              </Text>
                            </View>
                            {isExpanded ? (
                              <ChevronUp size={13} color={colors.vjAccent} />
                            ) : (
                              <ChevronDown size={13} color={colors.vjAccent} />
                            )}
                          </TouchableOpacity>
                        )}

                        {isExpanded && inputSummary && (
                          <View
                            style={[
                              s.feedstockBox,
                              {
                                borderColor: `${colors.vjAccent}20`,
                                backgroundColor: isDark ? 'rgba(255,255,255,0.03)' : 'rgba(0,0,0,0.02)',
                              },
                            ]}
                          >
                            {inputSummary.lots.map((item, idx) => (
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
                                    {formatKaratBadge(item.purityPercent, item.metal)} ({item.purityPercent}%) · Net:{' '}
                                    {formatWeightMg(item.inputNetWeightMg)}
                                  </Text>
                                </View>
                                <Text style={[s.feedstockFine, { color: colors.vjAccent }]}>
                                  {formatWeightMg(item.inputFineMg)} Fine
                                </Text>
                              </View>
                            ))}
                          </View>
                        )}
                      </View>
                    ) : (
                      <View>
                        <View style={s.metricsRow}>
                          <View style={s.metricCol}>
                            <Text style={[s.metricLabel, { color: colors.vjText }]}>Input Net</Text>
                            <Text style={[s.metricVal, { color: colors.vjText }]}>
                              {formatWeightMg(batch.totalInputNetWeightMg)}
                            </Text>
                          </View>
                          <View style={s.metricCol}>
                            <Text style={[s.metricLabel, { color: colors.vjText }]}>Input Fine</Text>
                            <Text style={[s.metricVal, { color: colors.vjAccent }]}>
                              {formatWeightMg(batch.totalInputFineMg)}
                            </Text>
                          </View>
                          <View style={s.metricCol}>
                            <Text style={[s.metricLabel, { color: colors.vjText }]}>Lots</Text>
                            <Text style={[s.metricVal, { color: colors.vjText }]}>
                              {inputSummary?.count ?? 0}
                            </Text>
                          </View>
                        </View>

                        {!isCancelled && (
                          <View style={s.activeActionRow}>
                            <TouchableOpacity
                              onPress={() => openCancelModal(batch)}
                              style={[s.cancelBtn, { borderColor: 'rgba(239, 68, 68, 0.4)' }]}
                            >
                              <Ban size={13} color="#EF4444" />
                              <Text style={{ fontSize: 12, fontWeight: '800', color: '#EF4444' }}>
                                Cancel Batch
                              </Text>
                            </TouchableOpacity>

                            <TouchableOpacity
                              testID={`complete-melt-btn-${batch.id}`}
                              onPress={() => openCloseModal(batch)}
                              style={[s.completeBtn, { backgroundColor: colors.vjAccent }]}
                            >
                              <Sparkles size={14} color={colors.vjBg} />
                              <Text style={[s.completeBtnText, { color: colors.vjBg }]}>
                                Record Melt Output
                              </Text>
                            </TouchableOpacity>
                          </View>
                        )}
                      </View>
                    )}
                  </View>
                </GlassCard>
              );
            })
          )}
        </ScrollView>

        {/* MODAL: START NEW MELT RUN */}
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
                  <Flame size={20} color="#EA580C" />
                  <Text style={[s.modalTitle, { color: colors.vjText }]}>Select Raw Lots to Melt</Text>
                </View>
                <TouchableOpacity onPress={() => setShowCreateModal(false)}>
                  <X size={20} color={colors.vjText} />
                </TouchableOpacity>
              </View>

              <Text style={[s.modalHint, { color: colors.vjText }]}>
                One melt batch carries one metal (GOLD or SILVER). Only raw RECEIVED old metal lots are eligible.
              </Text>

              {/* Metal selector */}
              <View style={{ flexDirection: 'row', gap: 8, marginTop: 10 }}>
                {(['GOLD', 'SILVER'] as const).map((m) => {
                  const active = createMetal === m;
                  return (
                    <TouchableOpacity
                      key={m}
                      onPress={() => {
                        setCreateMetal(m);
                        setSelectedLotIds([]);
                      }}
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

              {availableLots.length === 0 ? (
                <View style={{ padding: 24, alignItems: 'center' }}>
                  <Text style={{ color: colors.vjText, opacity: 0.6 }}>
                    No eligible raw {createMetal} lots available.
                  </Text>
                </View>
              ) : (
                <ScrollView style={{ maxHeight: 280, marginVertical: 12 }}>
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
                  Fine: {formatWeightMg(totalInputFineSelected)}
                </Text>
              </View>

              <TouchableOpacity
                onPress={handleCreateBatch}
                disabled={isSubmitting || selectedLotIds.length === 0}
                style={[
                  s.submitBtn,
                  {
                    backgroundColor: colors.vjAccent,
                    opacity: isSubmitting || selectedLotIds.length === 0 ? 0.5 : 1,
                  },
                ]}
              >
                {isSubmitting ? (
                  <ActivityIndicator size="small" color={colors.vjBg} />
                ) : (
                  <Text style={[s.submitBtnText, { color: colors.vjBg }]}>Initiate Melt Run</Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </Modal>

        {/* MODAL: CLOSE MELT BATCH (D20 — NET WEIGHT ONLY, NO PURITY INPUT) */}
        <Modal
          visible={showCloseModal}
          animationType="slide"
          transparent
          onRequestClose={() => setShowCloseModal(false)}
        >
          <KeyboardAvoidingView
            behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
            style={s.modalOverlay}
          >
            <View style={[s.modalBox, { backgroundColor: isDark ? '#1C1418' : '#FFFFFF' }]}>
              <View style={s.modalHeader}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <Sparkles size={20} color="#10B981" />
                  <Text style={[s.modalTitle, { color: colors.vjText }]}>Record Melt Output</Text>
                </View>
                <TouchableOpacity onPress={() => setShowCloseModal(false)}>
                  <X size={20} color={colors.vjText} />
                </TouchableOpacity>
              </View>

              <Text style={[s.modalHint, { color: colors.vjText }]}>
                Enter the net weight of the melted metal. Purity is not tested here — the weighted as-bought purity and pooled input cost carry automatically to the refinery batch.
              </Text>

              <View style={{ marginVertical: 14 }}>
                <Text style={[s.inputLabel, { color: colors.vjText }]}>Output Net Weight (Grams)</Text>
                <TextInput
                  value={outputWeightGrams}
                  onChangeText={setOutputWeightGrams}
                  placeholder="e.g. 50.420"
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

              <TouchableOpacity
                onPress={handleCloseBatch}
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
                    Close Melt & Store Lot
                  </Text>
                )}
              </TouchableOpacity>
            </View>
          </KeyboardAvoidingView>
        </Modal>

        {/* MODAL: CANCEL MELT BATCH (FIX-P4-BATCHCANCEL-1) */}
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
                  <Text style={[s.modalTitle, { color: colors.vjText }]}>Cancel Melt Batch</Text>
                </View>
                <TouchableOpacity onPress={() => setShowCancelModal(false)}>
                  <X size={20} color={colors.vjText} />
                </TouchableOpacity>
              </View>

              <Text style={[s.modalHint, { color: colors.vjText }]}>
                Cancelling returns all input lots to RECEIVED status. Enter a reason for the audit log.
              </Text>

              <View style={{ marginVertical: 14 }}>
                <Text style={[s.inputLabel, { color: colors.vjText }]}>Cancellation Reason</Text>
                <TextInput
                  value={cancelReason}
                  onChangeText={setCancelReason}
                  placeholder="e.g. Wrong lot selected"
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
  activeActionRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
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
  completeBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 8,
  },
  completeBtnText: { fontSize: 12, fontWeight: '900' },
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
